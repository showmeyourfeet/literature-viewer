"""文档存储工具：目录布局、元数据读写与清理。

所有持久化路径都根植于 :data:`config.STORAGE_DIR`；单文档以 ``<doc_id>/`` 子目录隔离：

- ``source.pdf``  —— 原始 PDF 二进制（由 ``documents`` 路由上传时落盘）
- ``meta.json``   —— ``DocumentMeta`` 序列化结果
- ``pages.json``  —— 逐页文本缓存（由 ``pdf_service`` 写入）

凡接受 ``doc_id`` 的接口都会强制校验其形如 uuid4 hex（``^[a-f0-9]{32}$``），
这样即使外部传入 ``"../../etc"`` 之类的字符串也会被立即拒绝，避免路径穿越。
"""

from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import uuid
from pathlib import Path
from typing import TYPE_CHECKING

from .. import config

if TYPE_CHECKING:  # 仅在类型检查阶段引入，避免运行时强依赖 task 5 的 schemas
    from ..models.schemas import DocumentMeta


# ``uuid4().hex`` 由 32 位小写十六进制组成
_DOC_ID_RE = re.compile(r"^[a-f0-9]{32}$")


def _validate_doc_id(doc_id: str) -> str:
    """校验 ``doc_id`` 形如 uuid4 hex，非法时抛出 ``ValueError``。"""
    if not isinstance(doc_id, str) or not _DOC_ID_RE.fullmatch(doc_id):
        raise ValueError(f"invalid doc_id: {doc_id!r}")
    return doc_id


def new_doc_id() -> str:
    """生成一个新的文档 id（uuid4 的 32 位 hex 表示）。"""
    return uuid.uuid4().hex


def doc_dir(doc_id: str) -> Path:
    """返回 ``STORAGE_DIR/<doc_id>/`` 的绝对路径。"""
    return config.STORAGE_DIR / _validate_doc_id(doc_id)


def pdf_path(doc_id: str) -> Path:
    """返回该文档的 PDF 二进制路径。"""
    return doc_dir(doc_id) / "source.pdf"


def meta_path(doc_id: str) -> Path:
    """返回该文档的元数据 JSON 路径。"""
    return doc_dir(doc_id) / "meta.json"


def pages_path(doc_id: str) -> Path:
    """返回该文档的逐页文本缓存 JSON 路径。"""
    return doc_dir(doc_id) / "pages.json"


def sha256_path(doc_id: str) -> Path:
    """返回该文档 PDF 的 sha256 摘要 sidecar 文件路径。"""
    return doc_dir(doc_id) / "sha256"


def read_sha256(doc_id: str) -> str | None:
    """读取已缓存的 PDF sha256；不存在返回 ``None``。"""
    p = sha256_path(doc_id)
    if not p.exists():
        return None
    try:
        return p.read_text(encoding="utf-8").strip() or None
    except OSError:
        return None


def write_sha256(doc_id: str, sha256: str) -> None:
    """把 PDF sha256 写到 sidecar 文件（原子写）。"""
    _atomic_write_text(sha256_path(doc_id), sha256.strip() + "\n")


def compute_sha256_of_file(path: Path, chunk_size: int = 1024 * 1024) -> str:
    """流式计算文件 sha256，返回小写 hex 字符串。"""
    import hashlib

    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(chunk_size)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _atomic_write_text(path: Path, text: str) -> None:
    """原子写文本：先写同目录的临时文件，再 ``os.replace`` 到目标位置。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=path.name + ".", suffix=".tmp", dir=str(path.parent)
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp_name, path)
    except Exception:
        # 失败时尽量清理临时文件，但不要掩盖原异常
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def save_meta(meta: "DocumentMeta") -> None:
    """把 ``DocumentMeta`` 序列化到 ``meta.json``（原子写）。"""
    payload = json.dumps(meta.model_dump(), ensure_ascii=False, indent=2)
    _atomic_write_text(meta_path(meta.id), payload)


def load_meta(doc_id: str) -> "DocumentMeta":
    """读取并反序列化 ``meta.json``；文件缺失时抛出 ``FileNotFoundError``。"""
    # 延迟导入：本任务（6）与 schemas（task 5）并行；即便 schemas 暂时缺席，
    # 模块本身依然可以被加载与编译，只在真正用到时才触发导入。
    from ..models.schemas import DocumentMeta

    raw = meta_path(doc_id).read_text(encoding="utf-8")
    return DocumentMeta.model_validate(json.loads(raw))


def list_metas() -> list["DocumentMeta"]:
    """列出 ``STORAGE_DIR`` 下所有 ``meta.json`` 完好的文档，按 ``created_at`` 倒序。

    无法解析或缺失元数据的目录会被静默跳过，避免单条脏数据阻塞列表。
    """
    if not config.STORAGE_DIR.exists():
        return []

    metas: list[DocumentMeta] = []
    for entry in config.STORAGE_DIR.iterdir():
        if not entry.is_dir() or not _DOC_ID_RE.fullmatch(entry.name):
            continue
        try:
            metas.append(load_meta(entry.name))
        except (FileNotFoundError, ValueError, json.JSONDecodeError):
            # 缺 meta.json / id 非法 / JSON 损坏 —— 都视作无效条目
            continue
        except Exception:
            # 兜底：例如 pydantic.ValidationError；保持列表整体可用
            continue

    metas.sort(key=lambda m: m.created_at, reverse=True)
    return metas


def delete_doc(doc_id: str) -> bool:
    """幂等删除文档目录。

    Returns:
        发生删除时返回 ``True``；目录原本就不存在时返回 ``False``。
    """
    target = doc_dir(doc_id)
    if not target.exists():
        return False
    shutil.rmtree(target, ignore_errors=True)
    return True


# --- 归档（一键归档生成的对话复盘 Markdown） --------------------------------

# 文件名里禁止出现的字符（路径分隔符、控制字符与各操作系统保留符号）。
_FILENAME_UNSAFE_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def sanitize_filename_stem(stem: str, fallback: str = "conversation") -> str:
    """把任意字符串清洗成安全的文件名主干（不含扩展名、不含路径分隔符）。

    去掉路径分隔符与保留字符、压缩空白、裁剪长度；清洗后为空时回落到
    ``fallback``。仅返回「主干」，扩展名由调用方拼接，从根本上杜绝路径穿越。
    """
    cleaned = _FILENAME_UNSAFE_RE.sub("", stem).strip().strip(".")
    cleaned = re.sub(r"\s+", " ", cleaned)
    if len(cleaned) > 80:
        cleaned = cleaned[:80].rstrip()
    return cleaned or fallback


def save_archive(filename_stem: str, text: str) -> Path:
    """把归档 Markdown 写入 ``ARCHIVE_DIR/<stem>.md``（原子写），返回最终路径。

    ``filename_stem`` 会先经 :func:`sanitize_filename_stem` 清洗；若清洗后的
    目标文件已存在，自动追加 ``-2`` / ``-3`` … 后缀避免覆盖既有归档。
    """
    stem = sanitize_filename_stem(filename_stem)
    target = config.ARCHIVE_DIR / f"{stem}.md"
    counter = 2
    while target.exists():
        target = config.ARCHIVE_DIR / f"{stem}-{counter}.md"
        counter += 1
    _atomic_write_text(target, text)
    return target
