"""Codex（OpenAI "Responses API"）流式客户端封装。

复刻 ``mini_codex.py`` 中 codex-rs 真正发给模型的那一个 HTTP 请求：

    POST {base_url}/responses        (流式 SSE)
    Authorization: Bearer {api_key}
    body = { model, instructions, input, reasoning:{effort,summary}, stream:true, ... }

对外暴露两个最小接口，与 :mod:`app.services.llm_service` 的形状对齐：

- :func:`stream_chat` —— 同步生成器，逐增量产出 ``(kind, text)``，
  其中 ``kind ∈ {"reasoning", "output"}``。
- :func:`probe`       —— 1-token Responses API 探测，永不抛出，返回
  ``{ok, latency_ms, model, message}``。

设计要点（与 :mod:`app.services.llm_service` 保持一致）：

* 不缓存客户端 / 不持久化 ``cfg``：每次调用现造现弃。
* 日志只打 ``base_url`` 主机名与 ``model`` 字段，绝不输出 ``api_key`` /
  完整 ``base_url`` / 请求头 / 请求体。
* :func:`stream_chat` 不吞异常：由路由层翻译为 SSE ``event: error``。
* :func:`probe` 捕获所有异常并返回字典；错误消息中若意外含 ``api_key``，
  会被替换为 ``***`` 兜底防泄漏。

消息映射约定（assistant 历史回合的 content item 类型）：
    user 回合的 content 用 ``input_text`` / ``input_image``；
    assistant 历史回合的 content 用 ``output_text``（Responses API 对
    "回显历史输出" 期望 output_text）。若个别网关拒绝 input 中出现
    output_text，属模型侧约束，与本封装无关。
"""

from __future__ import annotations

import base64
import json
import logging
import mimetypes
import os
import re
import time
from typing import Iterator
from urllib.parse import urlparse

import httpx

from ..models.schemas import ChatMessage, LlmConfig

logger = logging.getLogger(__name__)


# codex 每个请求都带的两个"身份"头；很多中转网关（Cloudflare WAF）会按这两个值
# 做白名单，缺了会被拒（HTTP 403 / Error 1010）。允许用环境变量覆盖。
CODEX_ORIGINATOR = "codex_cli_rs"
CODEX_USER_AGENT = "codex_cli_rs/0.0.0 (Linux 6.6; x86_64) bash"

# codex input_image.detail 默认值
DEFAULT_IMAGE_DETAIL = "high"

# 折叠 system 消息 / cfg.instructions 为空时使用的通用默认人格
DEFAULT_INSTRUCTIONS = "You are a helpful assistant."


# --- 私有工具 ---------------------------------------------------------------


def _host_of(base_url: str) -> str | None:
    """返回 ``base_url`` 的主机名；解析失败时返回 ``None``。"""
    try:
        return urlparse(base_url).hostname
    except Exception:
        return None


def _scrub(text: str, secret: str | None) -> str:
    """从 ``text`` 中剥离 ``secret`` 子串（防御式日志/错误处理用）。"""
    if not secret:
        return text
    return text.replace(secret, "***")


def _usage_to_dict(usage: dict) -> dict:
    """把 Responses API 的 usage 归一化为统一形状。

    Responses API 用 ``input_tokens`` / ``output_tokens`` / ``total_tokens``，
    缓存命中走 ``input_tokens_details.cached_tokens``（见 mini_codex.py 的
    ``extract_token_usage``）。这里映射为与 Chat Completions 一致的字段名，
    便于前端统一消费：``{prompt_tokens, completion_tokens, total_tokens,
    cached_tokens}``。
    """
    def _get(name: str) -> int:
        value = usage.get(name)
        try:
            return int(value) if value is not None else 0
        except (TypeError, ValueError):
            return 0

    prompt = _get("input_tokens")
    completion = _get("output_tokens")
    total = _get("total_tokens") or (prompt + completion)

    cached_tokens: int | None = None
    details = usage.get("input_tokens_details")
    if isinstance(details, dict) and details.get("cached_tokens") is not None:
        try:
            cached_tokens = int(details["cached_tokens"])
        except (TypeError, ValueError):
            cached_tokens = None

    return {
        "prompt_tokens": prompt,
        "completion_tokens": completion,
        "total_tokens": total,
        "cached_tokens": cached_tokens,
    }


# 常见网关 5xx 状态码的简短中文描述；其它码回退到通用文案。
_STATUS_HINTS = {
    502: "上游网关错误（Bad Gateway）",
    503: "上游服务不可用（Service Unavailable）",
    504: "上游网关超时（Gateway Timeout）",
}


def _summarize_http_error(status_code: int, raw_body: str) -> str:
    """把上游错误响应压缩成一行简短描述，不带整页 HTML。

    - HTML 响应（如 Cloudflare 502 错误页）只保留状态码 + 中文说明；
    - JSON / 纯文本响应保留首段非空文本（截断到 200 字符）。
    """
    body = raw_body.strip()
    looks_like_html = body[:1].startswith("<") or "<!doctype html" in body[:64].lower()

    if looks_like_html or not body:
        hint = _STATUS_HINTS.get(status_code, "上游返回错误")
        return f"HTTP {status_code}: {hint}"

    # JSON：优先取 error.message / message 字段
    try:
        parsed = json.loads(body)
        if isinstance(parsed, dict):
            err = parsed.get("error")
            message = (
                err.get("message") if isinstance(err, dict) else None
            ) or parsed.get("message")
            if message:
                return f"HTTP {status_code}: {str(message)[:200]}"
    except json.JSONDecodeError:
        pass

    snippet = re.sub(r"\s+", " ", body)[:200]
    return f"HTTP {status_code}: {snippet}"


def _to_dict(m: dict | ChatMessage) -> dict:
    """把 ``ChatMessage`` 或原生 dict 归一化为 dict。"""
    if isinstance(m, ChatMessage):
        return m.model_dump()
    return dict(m)


def _make_image_content_item(src: str, detail: str = DEFAULT_IMAGE_DETAIL) -> dict:
    """把一张图片转成 codex 的 ``input_image`` content item。

    - http(s):// 或 data: 开头 -> 直接当 image_url 透传；
    - 本地路径               -> 读字节并 base64 编成 data URL。
    """
    if src.startswith(("http://", "https://", "data:")):
        image_url = src
    else:
        with open(src, "rb") as f:
            raw = f.read()
        mime = mimetypes.guess_type(src)[0] or "image/png"
        encoded = base64.standard_b64encode(raw).decode("ascii")
        image_url = f"data:{mime};base64,{encoded}"
    return {"type": "input_image", "image_url": image_url, "detail": detail}


def _build_input_and_instructions(
    cfg: LlmConfig,
    messages: list[dict] | list[ChatMessage],
) -> tuple[list[dict], str]:
    """把 chat 风格的 messages 拆成 Responses API 的 ``(input, instructions)``。

    - 所有 ``system`` 角色消息折叠进 ``instructions``（以 ``\\n\\n`` 连接，
      并前置 ``cfg.instructions`` 或默认人格）；
    - ``user`` / ``assistant`` 消息映射为 ``message`` item，content 类型按上面
      的约定选择 ``input_text`` / ``output_text``；
    - 若消息 dict 带 ``images``，追加 ``input_image`` content item。
    """
    base = cfg.instructions if cfg.instructions else DEFAULT_INSTRUCTIONS
    system_parts: list[str] = []
    input_items: list[dict] = []

    for raw in messages:
        msg = _to_dict(raw)
        role = msg.get("role")
        text = msg.get("content") or ""

        if role == "system":
            if text:
                system_parts.append(text)
            continue

        # user -> input_text；assistant -> output_text（见模块 docstring 约定）
        text_type = "output_text" if role == "assistant" else "input_text"
        content: list[dict] = [{"type": text_type, "text": text}]
        for src in msg.get("images") or []:
            content.append(_make_image_content_item(src))

        input_items.append({"type": "message", "role": role, "content": content})

    instructions = "\n\n".join([base, *system_parts]) if system_parts else base
    return input_items, instructions


def _build_request_body(
    cfg: LlmConfig,
    input_items: list[dict],
    instructions: str,
) -> dict:
    """复刻 codex 的 ResponsesApiRequest 关键字段。"""
    body: dict = {
        "model": cfg.model,
        "instructions": instructions,
        "input": input_items,
        "tools": [],
        "tool_choice": "auto",
        "parallel_tool_calls": False,
        "store": False,
        "stream": True,
        "include": [],
    }

    effort = cfg.reasoning_effort
    if effort and effort != "none":
        reasoning: dict = {"effort": effort}
        summary = cfg.reasoning_summary
        if summary and summary != "none":
            reasoning["summary"] = summary
        body["reasoning"] = reasoning
        # 带 reasoning 时 codex 会要求返回加密的思考内容
        body["include"] = ["reasoning.encrypted_content"]

    return body


def _headers(cfg: LlmConfig) -> dict[str, str]:
    """构造 Responses API 请求头（含 codex 身份头）。"""
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {cfg.api_key}",
        "Accept": "text/event-stream",
        "User-Agent": os.environ.get("CODEX_USER_AGENT", CODEX_USER_AGENT),
        "originator": os.environ.get("CODEX_ORIGINATOR", CODEX_ORIGINATOR),
    }
    if cfg.extra_headers:
        headers.update(cfg.extra_headers)
    return headers


# --- 公共 API ---------------------------------------------------------------


def stream_chat(
    cfg: LlmConfig,
    messages: list[dict] | list[ChatMessage],
    usage_sink: dict | None = None,
) -> Iterator[tuple[str, str]]:
    """同步生成器：流式调用 Responses API，逐增量 yield ``(kind, text)``。

    ``kind`` 取值：

    - ``"reasoning"`` —— 思考摘要增量（``response.reasoning_summary_text.delta``）；
    - ``"output"``    —— 正文回答增量（``response.output_text.delta``）。

    不在此处捕获异常：网络/HTTP/解析错误向上抛，由路由层翻译为
    SSE ``event: error``。``response.failed`` / ``response.incomplete`` 会被
    翻译为 :class:`RuntimeError`。

    若传入 ``usage_sink``，从 ``response.completed`` 事件里提取 token 用量并
    归一化写入（Responses API 用 ``input_tokens`` / ``output_tokens``）。
    """
    input_items, instructions = _build_input_and_instructions(cfg, messages)
    body = _build_request_body(cfg, input_items, instructions)
    url = cfg.base_url.rstrip("/") + "/responses"

    logger.info(
        "codex.stream_chat host=%s model=%s",
        _host_of(cfg.base_url),
        cfg.model,
    )

    with httpx.Client(timeout=httpx.Timeout(60.0, read=None)) as client:
        with client.stream("POST", url, json=body, headers=_headers(cfg)) as resp:
            if resp.status_code >= 400:
                detail = resp.read().decode("utf-8", "replace")
                raise RuntimeError(_summarize_http_error(resp.status_code, detail))

            for raw in resp.iter_lines():
                line = raw.rstrip("\n") if isinstance(raw, str) else raw
                if not line or not line.startswith("data:"):
                    continue
                payload = line[len("data:"):].strip()
                if payload == "[DONE]":
                    break
                try:
                    event = json.loads(payload)
                except json.JSONDecodeError:
                    continue

                kind = event.get("type", "")
                if kind == "response.reasoning_summary_text.delta":
                    delta = event.get("delta", "")
                    if delta:
                        yield ("reasoning", delta)
                elif kind == "response.output_text.delta":
                    delta = event.get("delta", "")
                    if delta:
                        yield ("output", delta)
                elif kind == "response.completed":
                    if usage_sink is not None:
                        usage = (event.get("response") or {}).get("usage")
                        if usage:
                            usage_sink.update(_usage_to_dict(usage))
                    break
                elif kind in ("response.failed", "response.incomplete"):
                    raise RuntimeError(
                        f"{kind}: {json.dumps(event, ensure_ascii=False)}"
                    )


def probe(cfg: LlmConfig) -> dict:
    """1-token Responses API 探测，永不抛出。

    发送一条最小 ``"ping"`` 输入、不带 reasoning，读到首个 delta 或
    ``response.completed`` 即认为连通。返回
    ``{ok, latency_ms, model, message}``，形状与 :func:`llm_service.probe` 一致。
    """
    host = _host_of(cfg.base_url)
    logger.info("codex.probe host=%s model=%s", host, cfg.model)

    started = time.monotonic()

    def _elapsed_ms() -> int:
        return int((time.monotonic() - started) * 1000)

    # 探测请求：忽略 cfg 的 reasoning 配置，只发最小 input。
    body = {
        "model": cfg.model,
        "instructions": DEFAULT_INSTRUCTIONS,
        "input": [
            {
                "type": "message",
                "role": "user",
                "content": [{"type": "input_text", "text": "ping"}],
            }
        ],
        "tools": [],
        "tool_choice": "auto",
        "parallel_tool_calls": False,
        "store": False,
        "stream": True,
        "include": [],
    }
    url = cfg.base_url.rstrip("/") + "/responses"

    try:
        with httpx.Client(timeout=httpx.Timeout(30.0, read=None)) as client:
            with client.stream("POST", url, json=body, headers=_headers(cfg)) as resp:
                if resp.status_code >= 400:
                    detail = resp.read().decode("utf-8", "replace")
                    raise RuntimeError(_summarize_http_error(resp.status_code, detail))

                for raw in resp.iter_lines():
                    line = raw.rstrip("\n") if isinstance(raw, str) else raw
                    if not line or not line.startswith("data:"):
                        continue
                    payload = line[len("data:"):].strip()
                    if payload == "[DONE]":
                        break
                    try:
                        event = json.loads(payload)
                    except json.JSONDecodeError:
                        continue
                    kind = event.get("type", "")
                    if kind in ("response.failed", "response.incomplete"):
                        raise RuntimeError(
                            f"{kind}: {json.dumps(event, ensure_ascii=False)}"
                        )
                    if kind in (
                        "response.output_text.delta",
                        "response.reasoning_summary_text.delta",
                        "response.completed",
                    ):
                        break
    except Exception as e:  # 网络 / 配置 / 解析 / HTTP 等所有异常
        message = f"{type(e).__name__}: {e}"
        return {
            "ok": False,
            "latency_ms": _elapsed_ms(),
            "model": cfg.model,
            "message": _scrub(message, cfg.api_key),
        }

    return {
        "ok": True,
        "latency_ms": _elapsed_ms(),
        "model": cfg.model,
        "message": None,
    }
