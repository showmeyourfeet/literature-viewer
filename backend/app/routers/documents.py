"""文档相关 HTTP 路由。

挂载前缀：``/documents``（由 ``app.main`` 在 ``/api`` 之下挂载）。

包含七个端点：

- ``POST   /upload``                          —— 上传 PDF，落盘并解析
- ``GET    /``                                —— 列出全部 ``DocumentMeta``
- ``GET    /{doc_id}``                        —— 单条 ``DocumentMeta``
- ``DELETE /{doc_id}``                        —— 幂等删除
- ``GET    /{doc_id}/file``                   —— 下载 / 流式范围请求 PDF
- ``GET    /{doc_id}/pages/{page}/text``      —— 单页纯文本
- ``GET    /{doc_id}/text``                   —— 多页纯文本（可选区间）

设计要点：

* 上传路径使用流式落盘 + 体积上限即时熔断，杜绝整个请求体读入内存。
* ``Range`` 请求按 ``bytes=START-END`` 解析，缺省 ``END`` 视作文件末尾，
  非法格式回 ``416``；命中时以 ``206`` + ``Content-Range`` 头返回。
* 所有 ``doc_id`` 路径参数通过 ``storage`` 内部的 ``_validate_doc_id``
  校验，``ValueError`` 统一翻译为 ``400``。
"""

from __future__ import annotations

import os
import uuid
from pathlib import Path
from typing import Iterator

from fastapi import (
    APIRouter,
    File,
    Header,
    HTTPException,
    Query,
    UploadFile,
)
from fastapi.responses import StreamingResponse

from .. import config
from ..services import pdf_service, storage

router = APIRouter(prefix="/documents", tags=["documents"])


# --- 内部工具 ---------------------------------------------------------------


_TMP_DIRNAME = "_tmp"
_UPLOAD_CHUNK = 1024 * 1024  # 1 MiB：上传流式落盘块大小
_RANGE_CHUNK = 64 * 1024  # 64 KiB：Range 响应分块大小


def _tmp_dir() -> Path:
    """返回 ``STORAGE_DIR/_tmp/``，按需创建。"""
    p = config.STORAGE_DIR / _TMP_DIRNAME
    p.mkdir(parents=True, exist_ok=True)
    return p


def _is_pdf_upload(file: UploadFile) -> bool:
    """根据 MIME / 文件名后缀判断上传是否为 PDF（任一命中即可）。"""
    ctype = (file.content_type or "").lower()
    if "pdf" in ctype:
        return True
    name = (file.filename or "").lower()
    return name.endswith(".pdf")


def _safe_unlink(path: Path) -> None:
    """尽力删除文件；不存在或权限错误均静默忽略。"""
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        pass


def _parse_range(header: str, size: int) -> tuple[int, int]:
    """解析 ``Range: bytes=START-END`` 头，返回闭区间 ``(start, end)``。

    仅支持单段 ``bytes=`` 表达式（``START`` 必填，``END`` 可选）；
    任何不符合 RFC 7233 单段语法或越界的输入都抛出 ``ValueError``，
    由调用方翻译为 416。
    """
    if not header:
        raise ValueError("empty range header")

    raw = header.strip()
    if not raw.lower().startswith("bytes="):
        raise ValueError("range unit must be bytes")
    spec = raw[len("bytes=") :].strip()
    if "," in spec:
        # MVP 不支持多段范围
        raise ValueError("multi-range not supported")
    if "-" not in spec:
        raise ValueError("missing '-' in range spec")

    start_s, end_s = spec.split("-", 1)
    start_s = start_s.strip()
    end_s = end_s.strip()

    if not start_s:
        # ``bytes=-N`` 的 suffix-length 形式：MVP 不支持
        raise ValueError("suffix-length range not supported")

    try:
        start = int(start_s)
    except ValueError as e:
        raise ValueError(f"invalid range start: {start_s!r}") from e

    if end_s == "":
        end = size - 1
    else:
        try:
            end = int(end_s)
        except ValueError as e:
            raise ValueError(f"invalid range end: {end_s!r}") from e

    if start < 0 or end < 0 or start > end or start >= size:
        raise ValueError(f"unsatisfiable range {start}-{end}/{size}")
    if end >= size:
        end = size - 1
    return start, end


def _iter_file_range(path: Path, start: int, end: int) -> Iterator[bytes]:
    """生成 ``[start, end]`` 闭区间内的字节流，按 ``_RANGE_CHUNK`` 切块。"""
    remaining = end - start + 1
    with path.open("rb") as f:
        f.seek(start)
        while remaining > 0:
            chunk = f.read(min(_RANGE_CHUNK, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _iter_file_full(path: Path) -> Iterator[bytes]:
    """整文件流式生成器，按 ``_RANGE_CHUNK`` 切块。"""
    with path.open("rb") as f:
        while True:
            chunk = f.read(_RANGE_CHUNK)
            if not chunk:
                break
            yield chunk


# --- 路由 -------------------------------------------------------------------


@router.post("/upload")
async def upload_document(file: UploadFile = File(...)) -> dict:
    """上传 PDF：流式落盘到临时文件，校验后调用 ``pdf_service.parse``。

    成功路径：``temp file -> parse -> os.replace -> save_meta`` → 返回
    ``DocumentMeta`` 的 JSON 字典。
    """
    if not _is_pdf_upload(file):
        raise HTTPException(status_code=400, detail="Invalid file type")

    max_bytes = config.MAX_UPLOAD_MB * 1024 * 1024
    tmp_path = _tmp_dir() / f"{uuid.uuid4().hex}.pdf"

    written = 0
    try:
        # 1) 流式落盘并即时熔断超大文件
        try:
            with tmp_path.open("wb") as out:
                while True:
                    chunk = await file.read(_UPLOAD_CHUNK)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > max_bytes:
                        out.close()
                        _safe_unlink(tmp_path)
                        raise HTTPException(
                            status_code=413, detail="File too large"
                        )
                    out.write(chunk)
        finally:
            await file.close()

        # 2) 解析 PDF；解析失败属于客户端错误（损坏 / 加密）
        doc_id = storage.new_doc_id()
        try:
            meta, _texts = pdf_service.parse(
                tmp_path, doc_id=doc_id, original_name=file.filename
            )
        except pdf_service.PdfParseError as e:
            _safe_unlink(tmp_path)
            raise HTTPException(status_code=400, detail=str(e)) from e

        # 3) 把临时文件移动到最终位置（同盘 ``os.replace`` 是原子的）
        final_path = storage.pdf_path(meta.id)
        final_path.parent.mkdir(parents=True, exist_ok=True)
        os.replace(tmp_path, final_path)

        # 4) 持久化元数据 + sha256 sidecar（mineru 缓存命中靠它）
        storage.save_meta(meta)
        storage.write_sha256(meta.id, storage.compute_sha256_of_file(final_path))
        return meta.model_dump()
    except HTTPException:
        raise
    except Exception:
        # 任何意外失败都清理临时文件，避免堆积
        _safe_unlink(tmp_path)
        raise


@router.get("")
@router.get("/")
def list_documents() -> list[dict]:
    """列出全部已入库文档。"""
    return [m.model_dump() for m in storage.list_metas()]


@router.get("/{doc_id}")
def get_document(doc_id: str) -> dict:
    """读取单条 ``DocumentMeta``。"""
    try:
        meta = storage.load_meta(doc_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail="document not found") from e
    return meta.model_dump()


@router.delete("/{doc_id}")
def delete_document(doc_id: str) -> dict:
    """幂等删除：无论目录是否存在都返回 ``{"ok": True}``。"""
    try:
        storage.delete_doc(doc_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return {"ok": True}


@router.get("/{doc_id}/file")
def get_document_file(
    doc_id: str,
    range_header: str | None = Header(default=None, alias="Range"),
) -> StreamingResponse:
    """下载 PDF；支持 ``Range`` 请求返回 206。"""
    try:
        path = storage.pdf_path(doc_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not path.exists():
        raise HTTPException(status_code=404, detail="document file not found")

    size = path.stat().st_size

    if range_header is None:
        return StreamingResponse(
            _iter_file_full(path),
            media_type="application/pdf",
            headers={
                "Content-Length": str(size),
                "Accept-Ranges": "bytes",
            },
        )

    try:
        start, end = _parse_range(range_header, size)
    except ValueError as e:
        raise HTTPException(
            status_code=416,
            detail="Requested Range Not Satisfiable",
            headers={"Content-Range": f"bytes */{size}"},
        ) from e

    length = end - start + 1
    return StreamingResponse(
        _iter_file_range(path, start, end),
        status_code=206,
        media_type="application/pdf",
        headers={
            "Content-Range": f"bytes {start}-{end}/{size}",
            "Content-Length": str(length),
            "Accept-Ranges": "bytes",
        },
    )


@router.get("/{doc_id}/pages/{page}/text")
def get_page_text(doc_id: str, page: int) -> dict:
    """读取指定页的纯文本（命中 ``pages.json`` 缓存）。"""
    try:
        text = pdf_service.get_page_text(doc_id, page)
    except ValueError as e:
        # 非正整数 / doc_id 非法
        raise HTTPException(status_code=400, detail=str(e)) from e
    except IndexError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except pdf_service.PdfParseError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return {"page": page, "text": text}


@router.get("/{doc_id}/text")
def get_full_text(
    doc_id: str,
    page_from: int | None = Query(default=None, alias="from", ge=1),
    page_to: int | None = Query(default=None, alias="to", ge=1),
) -> dict:
    """读取连续区间的逐页文本；区间缺省时覆盖整篇。"""
    try:
        pairs = pdf_service.get_full_text(doc_id, page_from, page_to)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except pdf_service.PdfParseError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return {"pages": [{"page": p, "text": t} for p, t in pairs]}
