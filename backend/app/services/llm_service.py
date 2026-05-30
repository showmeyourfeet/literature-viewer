"""LLM 客户端工厂与流式封装。

围绕官方 ``openai`` Python SDK 暴露三个最小接口：

- :func:`make_client` —— 用 :class:`LlmConfig` 构造一个新的 ``OpenAI`` 客户端；
- :func:`stream_chat` —— 同步生成器，逐 chunk 产出 ``delta.content`` 字符串；
- :func:`probe`     —— 1-token 探测，永不抛出，返回 ``{ok, latency_ms, model, message?}``。

设计要点（与 ``design.md`` Backend LLM Client Factory 一节对齐）：

* 不缓存客户端，每次调用现造现弃；上层路由处理完同样不会保留 ``cfg``。
* 日志只打 ``base_url`` 主机名与 ``model`` 字段，绝不输出 ``api_key`` /
  完整 ``base_url`` / ``extra_headers`` / 请求体。
* :func:`stream_chat` 不吞 ``APIError``：由路由层翻译为 SSE ``event: error``。
* :func:`probe` 捕获所有异常并返回字典；任何错误消息中若意外含 ``api_key``，
  会被替换为 ``***`` 以兜底防泄漏。
"""

from __future__ import annotations

import base64
import logging
import mimetypes
import time
from typing import TYPE_CHECKING, Iterable, Iterator
from urllib.parse import urlparse

try:  # 允许在未安装 openai 时仍能编译 / 通过静态扫描
    from openai import OpenAI, APIError
except ImportError:  # pragma: no cover - 仅在缺包环境下走到
    OpenAI = None  # type: ignore[assignment,misc]
    APIError = Exception  # type: ignore[assignment,misc]

from ..models.schemas import ChatMessage, LlmConfig

if TYPE_CHECKING:  # 仅供类型注解；运行时无需真实导入
    from openai import OpenAI as _OpenAIType  # noqa: F401


logger = logging.getLogger(__name__)


# --- 私有工具 ---------------------------------------------------------------


def _host_of(base_url: str) -> str | None:
    """返回 ``base_url`` 的主机名；解析失败时返回 ``None``。"""
    try:
        return urlparse(base_url).hostname
    except Exception:
        return None


def _image_to_url(src: str) -> str:
    """把一张图片归一化为 OpenAI ``image_url`` 可用的 URL。

    - http(s):// 或 data: 开头 -> 直接透传；
    - 本地路径               -> 读字节并 base64 编成 data URL。
    """
    if src.startswith(("http://", "https://", "data:")):
        return src
    with open(src, "rb") as f:
        raw = f.read()
    mime = mimetypes.guess_type(src)[0] or "image/png"
    encoded = base64.standard_b64encode(raw).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def _normalize_messages(
    messages: list[dict] | list[ChatMessage] | Iterable[dict | ChatMessage],
) -> list[dict]:
    """把 ``ChatMessage`` 与原生 dict 混合的列表归一化为 OpenAI chat 消息。

    - 普通消息归一化为 ``{role, content}``（``content`` 为字符串）。
    - 带 ``images`` 的消息按 OpenAI 多模态约定展开为
      ``content: [{type:"text",...}, {type:"image_url",...}, ...]``。
      仅 ``user`` 消息会携带图片；其它角色的 ``images`` 字段被忽略。
    - ``images`` 这个自定义键绝不直接透传给 SDK（OpenAI 会拒绝未知字段）。
    """
    out: list[dict] = []
    for m in messages:
        raw = m.model_dump() if isinstance(m, ChatMessage) else dict(m)
        images = raw.pop("images", None)
        role = raw.get("role")
        text = raw.get("content") or ""

        if images and role == "user":
            parts: list[dict] = []
            if text:
                parts.append({"type": "text", "text": text})
            for src in images:
                parts.append(
                    {"type": "image_url", "image_url": {"url": _image_to_url(src)}}
                )
            out.append({"role": role, "content": parts})
        else:
            out.append({"role": role, "content": text})
    return out


def _scrub(text: str, secret: str | None) -> str:
    """从 ``text`` 中剥离 ``secret`` 子串（防御式日志/错误处理用）。"""
    if not secret:
        return text
    return text.replace(secret, "***")


# --- 公共 API ---------------------------------------------------------------


def make_client(cfg: LlmConfig) -> "OpenAI":
    """根据 ``cfg`` 构造一个新的 ``OpenAI`` 客户端。

    不做缓存：每次调用都返回全新实例，调用方用完即弃。
    """
    if OpenAI is None:  # pragma: no cover - 仅在缺包环境下走到
        raise RuntimeError("openai SDK is not installed")
    return OpenAI(
        base_url=cfg.base_url,
        api_key=cfg.api_key,
        default_headers=cfg.extra_headers or {},
    )


def stream_chat(
    cfg: LlmConfig,
    messages: list[dict] | list[ChatMessage],
) -> Iterator[str]:
    """同步生成器：流式调用 chat completions，逐 chunk yield ``delta.content``。

    - 空 delta（如首块的 role 标记、心跳）会被略过；
    - 不在此处捕获 ``APIError``：路由层负责翻译为 SSE ``event: error``。
    """
    client = make_client(cfg)
    payload = _normalize_messages(messages)

    logger.info(
        "llm.stream_chat host=%s model=%s",
        _host_of(cfg.base_url),
        cfg.model,
    )

    create_kwargs: dict = {
        "model": cfg.model,
        "messages": payload,
        "temperature": cfg.temperature,
        "stream": True,
    }
    if cfg.max_tokens is not None:
        create_kwargs["max_tokens"] = cfg.max_tokens

    stream = client.chat.completions.create(**create_kwargs)
    for chunk in stream:
        try:
            delta = chunk.choices[0].delta.content
        except (AttributeError, IndexError):
            continue
        if delta:
            yield delta


def probe(cfg: LlmConfig) -> dict:
    """1-token 探测，永不抛出。

    返回 ``{ok, latency_ms, model, message}``。``ok`` 为 ``True`` 时
    ``message`` 为 ``None``；失败时 ``message`` 为可读错误说明（已剥离 ``api_key``）。
    """
    host = _host_of(cfg.base_url)
    logger.info("llm.probe host=%s model=%s", host, cfg.model)

    started = time.monotonic()

    def _elapsed_ms() -> int:
        return int((time.monotonic() - started) * 1000)

    try:
        client = make_client(cfg)
        client.chat.completions.create(
            model=cfg.model,
            messages=[{"role": "user", "content": "ping"}],
            temperature=0,
            max_tokens=1,
            stream=False,
        )
    except APIError as e:  # 由 SDK 抛出的 API 层错误
        return {
            "ok": False,
            "latency_ms": _elapsed_ms(),
            "model": cfg.model,
            "message": _scrub(str(e), cfg.api_key),
        }
    except Exception as e:  # 网络 / 配置 / 解析等所有其它异常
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
