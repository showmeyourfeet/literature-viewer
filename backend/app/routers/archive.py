"""一键归档路由：把当前对话交给 LLM 整理成详尽的复盘笔记并落盘。

挂载前缀：``/archive``（由 ``app.main`` 在 ``/api`` 之下挂载）。

提供一个端点：

- ``POST /archive/conversation`` —— 消费 :class:`ArchiveRequest`，组装「复盘
  总结」prompt，调用 LLM 生成 Markdown 笔记，写入 :data:`config.ARCHIVE_DIR`，
  返回 :class:`ArchiveResponse`（落盘文件的绝对路径与文件名）。

与 chat 路由的区别：归档**不流式**——一次性把总结收齐再落盘。因此处理函数声明
为同步 ``def``，由 FastAPI 自动放进线程池执行，避免阻塞事件循环。LLM 分派逻辑
（openai / codex）与 chat 路径保持一致，只是把增量拼成完整字符串。
"""

from __future__ import annotations

import datetime as _dt

from fastapi import APIRouter, HTTPException

from ..models.schemas import ArchiveRequest, ArchiveResponse, LlmConfig
from ..services import codex_service, llm_service, prompt_service, storage

router = APIRouter(prefix="/archive", tags=["archive"])


_DEFAULT_DOC_TITLE = "未命名文档"


def _generate_summary(llm: LlmConfig, messages: list) -> str:
    """按 ``llm.api_type`` 分派，收齐完整的归档总结文本。

    复用 chat 路径同款的流式生成器，但把增量拼成一整段（归档不需要流式）。
    codex 路径只取 ``output`` 增量，忽略 ``reasoning`` 思考摘要。
    """
    if getattr(llm, "api_type", "openai") == "codex":
        parts = [
            text
            for kind, text in codex_service.stream_chat(llm, messages)
            if kind == "output"
        ]
    else:
        parts = list(llm_service.stream_chat(llm, messages))
    return "".join(parts).strip()


def _render_markdown(req: ArchiveRequest, summary: str, created_at: _dt.datetime) -> str:
    """组装最终落盘的 Markdown：YAML frontmatter + LLM 生成的总结正文。"""
    doc_title = (req.doc_title or "").strip() or _DEFAULT_DOC_TITLE
    thread_title = (req.thread_title or "").strip()
    stamp = created_at.strftime("%Y-%m-%d %H:%M:%S")

    front_lines = [
        "---",
        f'doc_title: "{doc_title}"',
    ]
    if thread_title:
        front_lines.append(f'thread_title: "{thread_title}"')
    front_lines += [
        f'archived_at: "{stamp}"',
        f'model: "{req.llm.model}"',
        "---",
        "",
    ]
    heading = f"# 对话归档 · {doc_title}"
    if thread_title:
        heading += f" · {thread_title}"
    return "\n".join(front_lines) + f"{heading}\n\n{summary}\n"


@router.post("/conversation", response_model=ArchiveResponse)
def archive_conversation(req: ArchiveRequest) -> ArchiveResponse:
    """归档当前对话：生成详尽复盘笔记并写入归档目录。"""
    messages = prompt_service.build_archive(
        req.messages, doc_title=req.doc_title, thread_title=req.thread_title
    )

    try:
        summary = _generate_summary(req.llm, messages)
    except Exception as e:  # 网络 / API / 解析等：翻译为 502，并剥离 api_key
        detail = str(e).replace(req.llm.api_key, "***") if req.llm.api_key else str(e)
        raise HTTPException(status_code=502, detail=detail) from e

    if not summary:
        raise HTTPException(status_code=502, detail="LLM 未返回任何内容")

    created_at = _dt.datetime.now()
    markdown = _render_markdown(req, summary, created_at)

    # 文件名：<时间戳>-<文档标题>，便于按时间排序与检索。
    stem = f"{created_at.strftime('%Y%m%d-%H%M%S')}-{req.doc_title or 'conversation'}"
    path = storage.save_archive(stem, markdown)

    return ArchiveResponse(path=str(path), filename=path.name)
