"""对话相关 HTTP 路由（SSE 流式响应）。

挂载前缀：``/chat``（由 ``app.main`` 在 ``/api`` 之下挂载）。

提供两个端点：

- ``POST /chat/stream``        —— 多轮对话，消费 :class:`ChatRequest`。
- ``POST /chat/quick-action``  —— 划词快捷动作，消费 :class:`QuickActionRequest`。

两者响应均为 ``text/event-stream``，事件序列与 ``design.md`` 中
*REST/SSE Contracts* 一节对齐::

    event: delta
    data: {"content":"..."}
    ...
    event: done
    data: {"finish_reason":"stop", ...meta}

LLM 报错或上游异常时，发送::

    event: error
    data: {"message":"..."}

并提前结束流。

设计要点：

* 客户端断开（``request.is_disconnected()``）在每个 delta 前检查命中即退出，
  避免向已死的连接继续生成内容；不再补 ``done`` 事件。
* 任何写入 ``event: error`` 的字符串都会先 ``.replace(req.llm.api_key, "***")``
  以兜底防泄漏（即使上游异常意外把它印进 traceback 也覆盖得到）。
* 不缓存 ``cfg``：``StreamingResponse`` 关闭即解除生成器闭包对它的引用。
"""

from __future__ import annotations

from typing import AsyncIterator

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

try:  # 允许在未安装 openai 时仍能编译 / 通过静态扫描
    from openai import APIError
except ImportError:  # pragma: no cover - 仅在缺包环境下走到
    APIError = Exception  # type: ignore[assignment,misc]

from ..models.schemas import ChatRequest, QuickActionRequest
from ..services import (
    codex_service,
    llm_service,
    mineru_service,
    pdf_service,
    prompt_service,
    repo_service,
)
from ..utils.sse import sse_event

router = APIRouter(prefix="/chat", tags=["chat"])


# --- 内部工具 ---------------------------------------------------------------


def _make_scrubber(api_key: str | None):
    """返回 ``str -> str`` 的剥离函数；空 key 时为恒等函数。"""
    if not api_key:
        return lambda s: s
    return lambda s: s.replace(api_key, "***")


async def _stream_messages(
    llm_cfg,
    messages: list,
    meta: dict,
    request: Request,
) -> AsyncIterator[bytes]:
    """把已构造好的 messages 喂进 LLM 流式接口，按 SSE 事件序列吐出。

    按 ``llm_cfg.api_type`` 分派：

    - ``"openai"``（默认）：调用 :func:`llm_service.stream_chat`，每个增量发
      ``event: delta``；
    - ``"codex"``：调用 :func:`codex_service.stream_chat`，按 ``kind`` 分流，
      ``reasoning`` -> ``event: reasoning``，``output`` -> ``event: delta``。

    两条路径的 ``event: done`` / ``event: error`` 信封完全一致：

    - 每个增量前检查 ``is_disconnected``，命中即静默退出（不补 ``done``）。
    - ``APIError`` 与其它异常一律翻译为 ``event: error``。
    """
    scrub = _make_scrubber(llm_cfg.api_key)
    usage: dict = {}
    try:
        disconnected = False
        if getattr(llm_cfg, "api_type", "openai") == "codex":
            for kind, text in codex_service.stream_chat(llm_cfg, messages, usage):
                if await request.is_disconnected():
                    disconnected = True
                    break
                if kind == "reasoning":
                    yield sse_event("reasoning", {"content": text})
                else:  # "output"
                    yield sse_event("delta", {"content": text})
        else:
            for delta in llm_service.stream_chat(llm_cfg, messages, usage):
                if await request.is_disconnected():
                    disconnected = True
                    break
                yield sse_event("delta", {"content": delta})
        if not disconnected:
            done_payload = {"finish_reason": "stop", **meta}
            if usage:
                done_payload["usage"] = usage
            yield sse_event("done", done_payload)
    except APIError as e:  # SDK 抛出的 API 层错误
        yield sse_event("error", {"message": scrub(str(e))})
    except Exception as e:  # 网络 / 解析 / 配置 等其它异常
        yield sse_event("error", {"message": scrub(f"{type(e).__name__}: {e}")})


async def _event_stream(req: ChatRequest, request: Request) -> AsyncIterator[bytes]:
    """``/chat/stream`` 的事件流生成器：先组 prompt，再流式调用 LLM。"""
    scrub = _make_scrubber(req.llm.api_key)
    try:
        messages, meta = prompt_service.build(
            req,
            pdf_service.get_page_text,
            pdf_service.get_full_text,
            mineru_service.read_markdown,
        )
        # 本地仓库上下文（与 context_mode 正交）：前置为额外 system 消息。
        repo_msg, repo_meta = prompt_service.build_repo_context(
            req, repo_service.read_selection
        )
        if repo_msg is not None:
            messages = [repo_msg, *messages]
        if repo_meta:
            meta = {**meta, **repo_meta}
    except (pdf_service.PdfParseError, FileNotFoundError, ValueError) as e:
        yield sse_event("error", {"message": scrub(str(e))})
        return

    async for chunk in _stream_messages(req.llm, messages, meta, request):
        yield chunk


async def _event_stream_quick(
    req: QuickActionRequest, request: Request
) -> AsyncIterator[bytes]:
    """``/chat/quick-action`` 的事件流生成器：复用 ``_stream_messages``。"""
    scrub = _make_scrubber(req.llm.api_key)
    try:
        messages, meta = prompt_service.build_quick_action(
            req, pdf_service.get_page_text
        )
    except (pdf_service.PdfParseError, FileNotFoundError, ValueError) as e:
        yield sse_event("error", {"message": scrub(str(e))})
        return

    async for chunk in _stream_messages(req.llm, messages, meta, request):
        yield chunk


# --- 路由 -------------------------------------------------------------------


_SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "X-Accel-Buffering": "no",
}


@router.post("/stream")
async def chat_stream(req: ChatRequest, request: Request) -> StreamingResponse:
    """多轮对话流式接口。"""
    gen = _event_stream(req, request)
    return StreamingResponse(
        gen, media_type="text/event-stream", headers=_SSE_HEADERS
    )


@router.post("/quick-action")
async def chat_quick_action(
    req: QuickActionRequest, request: Request
) -> StreamingResponse:
    """划词快捷动作流式接口（解释 / 翻译 / 总结 / 改写）。"""
    gen = _event_stream_quick(req, request)
    return StreamingResponse(
        gen, media_type="text/event-stream", headers=_SSE_HEADERS
    )
