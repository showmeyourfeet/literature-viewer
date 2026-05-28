"""MinerU 文档解析集成服务。

把 PDF 异步送到 MinerU Precision Extract API（v4），拿回带 LaTeX 公式的
结构化 Markdown，缓存到 ``storage/<doc_id>/paper.md``。

流程：
1. ``submit(doc_id, token)``：申请上传 URL → PUT 上传 PDF → 写 ``mineru.json``
   状态为 ``pending``。
2. ``poll_until_done(doc_id, token)``：轮询批次结果，落地 markdown 后状态 ``done``；
   失败时状态 ``failed``，错误信息写在 ``mineru.json`` 里。

设计点：
- token 不缓存，仅用于本次调用链；调用方（路由层）负责把它从请求体读出来。
- 状态机以文件为准（``mineru.json``），进程重启后可继续轮询同一个 batch_id。
- 仅记录 MinerU 主机名 + batch_id 到日志，不打印 token / URL 签名。
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import shutil
import zipfile
from pathlib import Path
from typing import Literal

import httpx

from . import storage

logger = logging.getLogger(__name__)


_API_BASE = "https://mineru.net/api/v4"
# MinerU 单文件上限 200MB / 200 页；这里再加一个轮询超时，避免无限等待。
_POLL_INTERVAL_SECONDS = 5
_POLL_TIMEOUT_SECONDS = 600  # 10 分钟，覆盖 200 页的最坏情况

# 模型版本：pipeline 比 vlm 便宜 + 稳。
# vlm 会用多模态模型把图（架构图 / 流程图）"还原"成 mermaid，但还原质量
# 经常不准（节点关系凭空脑补），论文阅读场景下原图已经在 ``images/`` 里
# 单独抠出来了，没必要再要 mermaid。pipeline 只做文字 / 表格 / 公式提取。
_MODEL_VERSION = "pipeline"

# 内容寻址缓存：以 PDF 的 sha256 为 key 缓存 paper.md + images/，
# 重复上传同一份 PDF（哪怕新 doc_id 或换设备恢复 storage）都能命中、
# 不再消耗 MinerU 配额。
_MD_CACHE_DIRNAME = "_md_cache"


MinerUState = Literal["pending", "uploading", "running", "converting", "done", "failed"]


class MinerUError(Exception):
    """MinerU 调用失败的可序列化异常。"""


def _state_path(doc_id: str) -> Path:
    return storage.doc_dir(doc_id) / "mineru.json"


def _markdown_path(doc_id: str) -> Path:
    return storage.doc_dir(doc_id) / "paper.md"


def read_state(doc_id: str) -> dict:
    """读取 ``mineru.json``；不存在时返回 ``{state: 'idle'}``。

    返回字段：``state`` / ``batch_id?`` / ``error?`` / ``updated_at?``。
    ``state`` 取值见 :data:`MinerUState` 加上 ``idle``（从未触发）。
    """
    p = _state_path(doc_id)
    if not p.exists():
        return {"state": "idle"}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"state": "idle"}


def _write_state(doc_id: str, **fields) -> None:
    """合并写状态文件（原子写）。"""
    cur = read_state(doc_id)
    cur.update(fields)
    text = json.dumps(cur, ensure_ascii=False, indent=2)
    p = _state_path(doc_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(p)


def has_markdown(doc_id: str) -> bool:
    return _markdown_path(doc_id).exists()


def has_images(doc_id: str) -> bool:
    """判断该文档是否已经有解出的图片资源。"""
    images_dir = storage.doc_dir(doc_id) / "images"
    if not images_dir.is_dir():
        return False
    # 至少有一个文件就算「有」；纯空目录视为没有，触发自动补抽。
    try:
        return any(p.is_file() for p in images_dir.iterdir())
    except OSError:
        return False


def read_markdown(doc_id: str) -> str | None:
    p = _markdown_path(doc_id)
    if not p.exists():
        return None
    return p.read_text(encoding="utf-8")


# --- 内容寻址缓存 ----------------------------------------------------------


def _cache_dir(sha256: str) -> Path:
    """返回 ``storage/_md_cache/<sha256>/``。"""
    return storage.config.STORAGE_DIR / _MD_CACHE_DIRNAME / sha256


def _has_cache(sha256: str) -> bool:
    """缓存是否齐全（至少有 paper.md；images 可能为空）。"""
    return (_cache_dir(sha256) / "paper.md").exists()


def _restore_from_cache(sha256: str, doc_dir: Path) -> bool:
    """把缓存里的 paper.md / images/ 复制到 doc 目录；不存在返回 False。"""
    src = _cache_dir(sha256)
    if not (src / "paper.md").exists():
        return False
    doc_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src / "paper.md", doc_dir / "paper.md")
    src_images = src / "images"
    dst_images = doc_dir / "images"
    if src_images.is_dir():
        if dst_images.exists():
            shutil.rmtree(dst_images, ignore_errors=True)
        shutil.copytree(src_images, dst_images)
    logger.info("mineru.cache_hit sha256=%s", sha256[:12])
    return True


def _save_to_cache(sha256: str, doc_dir: Path) -> None:
    """把当前 doc 目录的 paper.md / images/ 拷一份到缓存。失败仅记日志，不抛。"""
    try:
        dst = _cache_dir(sha256)
        dst.mkdir(parents=True, exist_ok=True)
        src_md = doc_dir / "paper.md"
        if src_md.exists():
            shutil.copy2(src_md, dst / "paper.md")
        src_images = doc_dir / "images"
        if src_images.is_dir():
            dst_images = dst / "images"
            if dst_images.exists():
                shutil.rmtree(dst_images, ignore_errors=True)
            shutil.copytree(src_images, dst_images)
        logger.info("mineru.cache_save sha256=%s", sha256[:12])
    except OSError as e:
        logger.warning("mineru.cache_save failed sha256=%s err=%s", sha256[:12], e)


# --- MinerU API 包装 --------------------------------------------------------


async def _request_upload_url(
    client: httpx.AsyncClient, token: str, file_name: str
) -> tuple[str, str]:
    """向 MinerU 申请单文件上传 URL；返回 ``(batch_id, file_url)``。"""
    resp = await client.post(
        f"{_API_BASE}/file-urls/batch",
        headers={"Authorization": f"Bearer {token}"},
        json={"files": [{"name": file_name}], "model_version": _MODEL_VERSION},
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    if data.get("code") != 0:
        raise MinerUError(f"file-urls/batch failed: {data.get('msg')}")
    payload = data["data"]
    return payload["batch_id"], payload["file_urls"][0]


async def _put_file(client: httpx.AsyncClient, file_url: str, pdf_path: Path) -> None:
    """PUT 上传 PDF 到 OSS 签名 URL；不带任何 Content-Type。"""
    with pdf_path.open("rb") as f:
        # MinerU 文档明确要求不要带 Content-Type，否则 OSS 会签名校验失败。
        resp = await client.put(file_url, content=f.read(), timeout=120)
    if resp.status_code not in (200, 201):
        raise MinerUError(f"PUT upload failed: HTTP {resp.status_code}")


async def _poll_batch(
    client: httpx.AsyncClient, token: str, batch_id: str
) -> dict:
    """轮询批次结果，返回最终的单条 ``extract_result`` 字典。"""
    deadline = asyncio.get_event_loop().time() + _POLL_TIMEOUT_SECONDS
    while True:
        resp = await client.get(
            f"{_API_BASE}/extract-results/batch/{batch_id}",
            headers={"Authorization": f"Bearer {token}"},
            timeout=30,
        )
        resp.raise_for_status()
        data = resp.json()
        if data.get("code") != 0:
            raise MinerUError(f"poll failed: {data.get('msg')}")
        results = data["data"].get("extract_result", [])
        if not results:
            # 上传刚完成、批次还在排队的早期状态
            r = {"state": "pending"}
        else:
            r = results[0]
        state = r.get("state")
        if state == "done":
            return r
        if state == "failed":
            raise MinerUError(r.get("err_msg") or "MinerU extract failed")
        if asyncio.get_event_loop().time() > deadline:
            raise MinerUError("MinerU polling timeout")
        await asyncio.sleep(_POLL_INTERVAL_SECONDS)


async def _download_and_extract_md(
    client: httpx.AsyncClient, zip_url: str, doc_dir: Path
) -> None:
    """下载 MinerU zip，解出 ``full.md`` 与 ``images/*``。

    - ``full.md`` → ``<doc_dir>/paper.md``
    - ``images/<file>`` → ``<doc_dir>/images/<file>``（保持原始相对路径，便于 markdown 内引用）

    其它 layout.json / content_list.json / model.json 暂时丢弃；以后需要时再扩展。
    """
    resp = await client.get(zip_url, timeout=120)
    resp.raise_for_status()
    md_out = doc_dir / "paper.md"
    images_dir = doc_dir / "images"
    md_out.parent.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
        names = zf.namelist()
        # 1) markdown 主体
        md_name = next((n for n in names if n.endswith("full.md")), None)
        if md_name is None:
            raise MinerUError("zip does not contain full.md")
        md_out.write_bytes(zf.read(md_name))

        # 2) 图片资源：识别任意层级的 ``images/`` 目录，落到 ``<doc_dir>/images/<basename>``。
        #   MinerU 的 zip 结构里 markdown 里引用为 ``images/<hash>.jpg``；解到平铺目录正好对应。
        if images_dir.exists():
            shutil.rmtree(images_dir, ignore_errors=True)
        images_dir.mkdir(parents=True, exist_ok=True)
        for n in names:
            # 跳过目录条目与非 images/ 路径
            if n.endswith("/"):
                continue
            parts = n.split("/")
            if "images" not in parts:
                continue
            # 取 ``images/`` 之后的相对路径作为输出文件名（通常是单层 hash 文件名）
            try:
                idx = parts.index("images")
            except ValueError:
                continue
            sub_parts = parts[idx + 1 :]
            if not sub_parts:
                continue
            target = images_dir.joinpath(*sub_parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(zf.read(n))


# --- 高阶接口（路由层调用） ------------------------------------------------


async def submit_and_convert(doc_id: str, token: str) -> None:
    """完整流程：尝试缓存 → 申请上传 URL → PUT → 轮询 → 下载 zip → 落 paper.md。

    缓存：以 PDF 的 sha256 为 key，命中则直接复制 paper.md / images/，跳过 MinerU。
    设计为长任务（数十秒到几分钟），由路由层用 ``BackgroundTasks`` 调起，
    所有错误都最终写到 ``mineru.json`` 的 ``error`` 字段，不向上抛。
    """
    pdf_path = storage.pdf_path(doc_id)
    if not pdf_path.exists():
        _write_state(doc_id, state="failed", error="source.pdf not found")
        return

    # 0) 算 sha256 + 命中本地缓存检查
    sha256 = storage.read_sha256(doc_id)
    if sha256 is None:
        sha256 = storage.compute_sha256_of_file(pdf_path)
        storage.write_sha256(doc_id, sha256)

    if _has_cache(sha256):
        _write_state(doc_id, state="converting", error=None)
        if _restore_from_cache(sha256, storage.doc_dir(doc_id)):
            _write_state(doc_id, state="done", error=None)
            return
        # 极少见：缓存目录存在但复制失败，继续走 API 流程兜底。

    file_name = pdf_path.name  # 固定为 source.pdf

    try:
        async with httpx.AsyncClient() as client:
            _write_state(doc_id, state="uploading", error=None)
            batch_id, file_url = await _request_upload_url(client, token, file_name)
            logger.info("mineru.submit doc_id=%s batch_id=%s", doc_id, batch_id)
            _write_state(doc_id, state="uploading", batch_id=batch_id)

            await _put_file(client, file_url, pdf_path)

            _write_state(doc_id, state="running", batch_id=batch_id)
            result = await _poll_batch(client, token, batch_id)

            zip_url = result.get("full_zip_url")
            if not zip_url:
                raise MinerUError("done state missing full_zip_url")

            _write_state(doc_id, state="converting", batch_id=batch_id)
            await _download_and_extract_md(client, zip_url, storage.doc_dir(doc_id))

            # 成功后写入内容寻址缓存，让下次同一份 PDF 直接命中。
            _save_to_cache(sha256, storage.doc_dir(doc_id))

            _write_state(doc_id, state="done", batch_id=batch_id, error=None)
            logger.info("mineru.done doc_id=%s", doc_id)
    except MinerUError as e:
        _write_state(doc_id, state="failed", error=str(e))
        logger.warning("mineru.failed doc_id=%s reason=%s", doc_id, e)
    except httpx.HTTPError as e:
        _write_state(doc_id, state="failed", error=f"network error: {e}")
        logger.warning("mineru.failed doc_id=%s reason=%s", doc_id, e)
    except Exception as e:  # noqa: BLE001 — 兜底，避免后台任务静默吞错
        _write_state(doc_id, state="failed", error=f"{type(e).__name__}: {e}")
        logger.exception("mineru.failed doc_id=%s", doc_id)


async def refetch_assets(doc_id: str, token: str) -> bool:
    """已存在 ``batch_id`` 的文档：仅重新下载 zip 抽 images/，不重跑 vlm。

    用途：旧版只抽了 paper.md 的文档，现在需要补图片。
    优先尝试本地内容寻址缓存；缓存缺失时才走 MinerU。

    Returns:
        True 表示成功补抽；False 表示既无缓存也无可复用 batch_id（需走 ``submit_and_convert``）。
    """
    # 0) 优先用本地缓存（同一篇 PDF 之前在别的 doc_id 跑过就有缓存）
    sha256 = storage.read_sha256(doc_id)
    if sha256 is None and storage.pdf_path(doc_id).exists():
        sha256 = storage.compute_sha256_of_file(storage.pdf_path(doc_id))
        storage.write_sha256(doc_id, sha256)
    if sha256 and _has_cache(sha256):
        if _restore_from_cache(sha256, storage.doc_dir(doc_id)):
            return True

    state = read_state(doc_id)
    batch_id = state.get("batch_id")
    if not batch_id:
        return False

    try:
        async with httpx.AsyncClient() as client:
            # 直接查批次结果，命中即拿 zip URL
            resp = await client.get(
                f"{_API_BASE}/extract-results/batch/{batch_id}",
                headers={"Authorization": f"Bearer {token}"},
                timeout=30,
            )
            resp.raise_for_status()
            data = resp.json()
            if data.get("code") != 0:
                raise MinerUError(f"refetch query failed: {data.get('msg')}")
            results = data["data"].get("extract_result", [])
            if not results:
                raise MinerUError("batch has no result; please re-submit")
            r = results[0]
            if r.get("state") != "done":
                raise MinerUError(f"batch not done: {r.get('state')}")
            zip_url = r.get("full_zip_url")
            if not zip_url:
                raise MinerUError("done state missing full_zip_url")
            await _download_and_extract_md(client, zip_url, storage.doc_dir(doc_id))
            # 拿到完整资源后写入缓存，下次（或别的同 sha PDF）就能直接命中
            if sha256:
                _save_to_cache(sha256, storage.doc_dir(doc_id))
        logger.info("mineru.refetch_assets doc_id=%s OK", doc_id)
        return True
    except (MinerUError, httpx.HTTPError) as e:
        logger.warning("mineru.refetch_assets doc_id=%s failed=%s", doc_id, e)
        # 不写状态文件：refetch 失败不应该污染 state=done。让调用方自己 toast。
        raise
    except Exception as e:  # noqa: BLE001
        logger.exception("mineru.refetch_assets doc_id=%s", doc_id)
        raise MinerUError(f"{type(e).__name__}: {e}") from e
