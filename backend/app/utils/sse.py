"""Server-Sent Events 工具。

按 ``text/event-stream`` 规范封装事件，并提供一个能感知客户端断开的
转发生成器，供 FastAPI 的流式响应使用。``iter_sse`` 同时兼容异步迭代器
（``async def`` 生成器）与同步可迭代对象（如 ``openai`` Python SDK 返回
的同步 ``Generator``），便于上游服务无差别接入。
"""

from __future__ import annotations

import inspect
import json
from typing import TYPE_CHECKING, AsyncIterator, Iterable

if TYPE_CHECKING:
    from fastapi import Request


def sse_event(event: str, data: dict) -> bytes:
    """按 SSE 规范编码单个事件为 UTF-8 字节。

    输出形如::

        event: <event>\\n
        data: <json>\\n
        \\n

    ``<json>`` 使用 ``ensure_ascii=False`` 与紧凑分隔符 ``(",", ":")``，
    既保留非 ASCII 字符的可读性，又最小化传输字节数。
    """
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return f"event: {event}\ndata: {payload}\n\n".encode("utf-8")


async def iter_sse(
    gen: AsyncIterator[bytes] | Iterable[bytes],
    request: "Request",
) -> AsyncIterator[bytes]:
    """逐块转发 ``gen`` 产生的字节，在客户端断开后立即退出。

    在每个 chunk 之间调用 ``request.is_disconnected()`` 检查连接状态，
    命中即结束生成；异步与同步两种上游分支结构相同，仅遍历方式不同。

    备注：同步分支的 ``for`` 循环在等待上游产出时会阻塞当前事件循环；
    对于 LLM 流式接口而言，单 chunk 时延有限，MVP 阶段接受该折衷以
    保持实现简单与正确。
    """
    if inspect.isasyncgen(gen) or hasattr(gen, "__aiter__"):
        async for chunk in gen:  # type: ignore[union-attr]
            yield chunk
            if await request.is_disconnected():
                break
    else:
        for chunk in gen:  # type: ignore[union-attr]
            yield chunk
            if await request.is_disconnected():
                break
