"""PDF 解析与逐页文本缓存服务。

本模块包装 PyMuPDF（``fitz``），对外提供三个核心入口：

- :func:`parse`         —— 首次入库：打开 PDF、提取逐页文本、写 ``pages.json``、
  返回 ``(DocumentMeta, list[str])``。**不**移动 PDF 文件本身（由调用方负责）。
- :func:`get_page_text` —— 读取单页文本，命中缓存时零次解析；缓存缺失时打开
  PDF 现取并回写完整 ``pages.json``。
- :func:`get_full_text` —— 读取连续区间的页文本，区间默认覆盖整篇。

解析失败统一抛出 :class:`PdfParseError`（一个仅携带字符串 message 的可序列化
异常），由路由层翻译成 4xx 响应。

设计文档对应：``Backend PDF Service`` 与 *Property 11: round-trip 一致性*。
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import TYPE_CHECKING

from . import storage

# ``fitz`` (PyMuPDF) 仅在真正需要解析 PDF 时按需导入；这样即使运行环境缺失
# 该原生依赖，本模块的纯 Python 部分（缓存读写、签名探测）仍可被加载。

if TYPE_CHECKING:  # 仅供类型检查；运行时按需延迟导入，避免对 task 5 的强耦合
    from ..models.schemas import DocumentMeta


__all__ = [
    "PdfParseError",
    "parse",
    "get_page_text",
    "get_full_text",
]


class PdfParseError(Exception):
    """PDF 解析失败：损坏 / 加密 / 空文档等。

    仅携带字符串 message，便于路由层直接序列化为 ``{"detail": str(e)}`` 4xx 响应。
    """


def _load_fitz():
    """按需导入 PyMuPDF，缺失时抛出 :class:`PdfParseError`。"""
    try:
        import fitz  # PyMuPDF
    except ImportError as e:  # pragma: no cover — 仅运行时缺依赖才会触发
        raise PdfParseError(f"PyMuPDF (fitz) is not installed: {e}") from e
    # 静默 mupdf 底层的 ICC / cms / 字体解码 warning（写到 stderr 的噪音），
    # 这些告警对文本提取无影响，但会污染 uvicorn 控制台。
    try:
        fitz.TOOLS.mupdf_display_errors(False)
    except (AttributeError, Exception):  # noqa: BLE001 — 不同版本 API 略有差异
        pass
    return fitz


# --- 内部工具 ---------------------------------------------------------------


def _atomic_write_text(path: Path, text: str) -> None:
    """原子写文本：先写同目录临时文件，再 ``os.replace``。

    与 :mod:`storage` 中的同名私有助手重复实现一份，刻意避免跨模块依赖私有符号。
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def _extract_pages(path: Path) -> list[str]:
    """打开 PDF 并按页提取纯文本；任何异常翻译为 :class:`PdfParseError`。"""
    fitz = _load_fitz()
    try:
        with fitz.open(path) as doc:
            return [doc[i].get_text("text") for i in range(len(doc))]
    except PdfParseError:
        raise
    except Exception as e:  # noqa: BLE001 — fitz 抛多种内部类型，统一收敛
        raise PdfParseError(f"failed to parse pdf: {e}") from e


def _load_pages_cache(doc_id: str) -> list[str] | None:
    """读取 ``pages.json`` 并按页码升序返回文本列表；缺失或损坏返回 ``None``。"""
    cache_path = storage.pages_path(doc_id)
    if not cache_path.exists():
        return None
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        entries = data["pages"]
        # 文件由本模块写出，顺序天然 1..N；但仍按 page 字段重排以容错
        ordered = sorted(entries, key=lambda e: int(e["page"]))
        return [str(e["text"]) for e in ordered]
    except (OSError, json.JSONDecodeError, KeyError, TypeError, ValueError):
        return None


def _save_pages_cache(doc_id: str, pages: list[str]) -> None:
    """把逐页文本以 ``{"pages":[{"page":i,"text":...}]}`` 形式原子写入缓存。"""
    payload = {"pages": [{"page": i + 1, "text": t} for i, t in enumerate(pages)]}
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    _atomic_write_text(storage.pages_path(doc_id), text)


def _ensure_cache(doc_id: str) -> list[str]:
    """返回逐页文本：优先缓存，缺失时打开 PDF 重建缓存。"""
    cached = _load_pages_cache(doc_id)
    if cached is not None:
        return cached
    pdf_file = storage.pdf_path(doc_id)
    if not pdf_file.exists():
        raise FileNotFoundError(f"pdf not found for doc_id {doc_id!r}")
    texts = _extract_pages(pdf_file)
    _save_pages_cache(doc_id, texts)
    return texts


# --- 对外 API ---------------------------------------------------------------


def parse(
    path: str | Path,
    doc_id: str | None = None,
    original_name: str | None = None,
) -> tuple["DocumentMeta", list[str]]:
    """打开 PDF、提取逐页文本、写 ``pages.json``，返回 ``(meta, texts)``。

    本函数**不**移动 PDF 二进制文件，也不调用 :func:`storage.save_meta`；那是
    上传路由（task 12）的责任。这里只完成「解析 + 文本缓存」这一段。

    Args:
        path:           磁盘上的 PDF 路径（已落盘的临时文件或最终位置均可）。
        doc_id:         可选；缺省时调用 :func:`storage.new_doc_id` 生成。
        original_name:  可选；缺省时取 ``Path(path).name``。

    Raises:
        PdfParseError: PDF 损坏、加密、零页或任何 fitz 内部错误。
    """
    # 延迟导入 schemas，避免在 task 5 尚未交付时就让本模块报错
    from ..models.schemas import DocumentMeta

    src = Path(path)
    fitz = _load_fitz()

    try:
        with fitz.open(src) as doc:
            page_count = len(doc)
            texts = [doc[i].get_text("text") for i in range(page_count)]
            md = doc.metadata or {}
    except PdfParseError:
        raise
    except Exception as e:  # noqa: BLE001
        raise PdfParseError(f"failed to parse pdf: {e}") from e

    if page_count < 1:
        raise PdfParseError("pdf contains zero pages")

    final_doc_id = doc_id if doc_id is not None else storage.new_doc_id()
    name = original_name if original_name is not None else src.name
    size_bytes = src.stat().st_size
    created_at = (
        datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    )

    # PyMuPDF 对缺失字段返回空串而非 None，这里统一归一化
    raw_title = md.get("title") if isinstance(md, dict) else None
    raw_authors = md.get("author") if isinstance(md, dict) else None
    title = raw_title if raw_title else None
    authors = raw_authors if raw_authors else None

    meta = DocumentMeta(
        id=final_doc_id,
        name=name,
        pages=page_count,
        size_bytes=size_bytes,
        created_at=created_at,
        title=title,
        authors=authors,
    )

    _save_pages_cache(final_doc_id, texts)
    return meta, texts


def get_page_text(doc_id: str, page: int) -> str:
    """返回指定页的纯文本；优先读 ``pages.json`` 缓存。

    缓存缺失时打开 PDF 现取，并把整篇文本回写到 ``pages.json``，以保证后续
    调用 ``O(1)`` 命中（满足 *Property 11* 的 round-trip 一致性）。

    Raises:
        ValueError:        ``page < 1``。
        IndexError:        ``page`` 超过该文档的总页数。
        FileNotFoundError: 缓存缺失且 ``source.pdf`` 也不存在。
        PdfParseError:     需要现场解析却失败。
    """
    if not isinstance(page, int) or page < 1:
        raise ValueError(f"page must be a positive integer, got {page!r}")

    texts = _ensure_cache(doc_id)
    if page > len(texts):
        raise IndexError(
            f"page {page} out of range (document has {len(texts)} pages)"
        )
    return texts[page - 1]


def get_full_text(
    doc_id: str,
    page_from: int | None = None,
    page_to: int | None = None,
) -> list[tuple[int, str]]:
    """返回 ``[page_from, page_to]`` 闭区间内的 ``(page_no, text)`` 列表。

    ``page_from`` / ``page_to`` 为 ``None`` 时分别取 ``1`` 与总页数。

    Raises:
        ValueError:        区间非法（非正、越界、或 ``page_from > page_to``）。
        FileNotFoundError: 缓存缺失且 ``source.pdf`` 也不存在。
        PdfParseError:     需要现场解析却失败。
    """
    texts = _ensure_cache(doc_id)
    total = len(texts)

    p_from = 1 if page_from is None else page_from
    p_to = total if page_to is None else page_to

    if not isinstance(p_from, int) or not isinstance(p_to, int):
        raise ValueError(
            f"page_from / page_to must be int, got {type(page_from).__name__}"
            f" and {type(page_to).__name__}"
        )
    if p_from < 1 or p_to > total or p_from > p_to:
        raise ValueError(
            f"invalid page range [{p_from}, {p_to}] for document with"
            f" {total} pages"
        )

    return [(i, texts[i - 1]) for i in range(p_from, p_to + 1)]
