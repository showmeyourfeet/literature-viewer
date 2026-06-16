"""Pydantic v2 schemas: 后端请求/响应模型.

所有 BaseModel 子类设置 `extra="forbid"`，以便在开发期及早暴露未声明字段。
字段形状与 `design.md` 中 "Backend pydantic v2 Schemas" 一节对齐。
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

# --- Type aliases (供请求体复用，也便于路由层标注) ----------------------------

ContextMode = Literal["none", "page", "selection", "full"]
QuickAction = Literal["explain", "translate", "summarize", "rewrite"]


# --- Schemas ----------------------------------------------------------------


class LlmConfig(BaseModel):
    """LLM endpoint 配置: 每次请求随包发送，后端用完即弃，不持久化."""

    model_config = ConfigDict(extra="forbid")

    base_url: str
    api_key: str
    model: str
    temperature: float = Field(default=0.3, ge=0, le=2)
    max_tokens: int | None = None
    extra_headers: dict[str, str] | None = None
    # 可选：该 profile 下可快速切换的候选模型名列表（应含当前 model）。
    # 仅供前端模型选择器与 .env 持久化使用；chat/codex 调用忽略此字段。
    models: list[str] | None = None
    # 可选：模型上下文窗口大小（tokens）。仅供前端「上下文用量」估算条使用，
    # chat/codex 调用忽略此字段。
    context_window: int | None = None
    # --- Codex (Responses API) 扩展字段 ---
    # 全部可选且带默认值，确保既有 openai profile 不受影响（向后兼容）。
    api_type: Literal["openai", "codex"] = "openai"
    # 思考强度 / 思考摘要详细度；仅 codex 生效。effort 为 None 或 "none" 时不发 reasoning 块。
    reasoning_effort: Literal["none", "minimal", "low", "medium", "high", "xhigh"] | None = None
    reasoning_summary: Literal["auto", "concise", "detailed", "none"] | None = None
    # codex 的 instructions（人格/基础指令）；为 None 时调用方使用通用默认提示。
    instructions: str | None = None

    @field_validator("base_url")
    @classmethod
    def _normalize_base_url(cls, v: str) -> str:
        # 去掉尾部 `/` 以便后续与 `/v1` 等路径拼接时不产生重复斜杠。
        v = v.rstrip("/")
        assert v.startswith("http://") or v.startswith("https://"), (
            "base_url must start with http:// or https://"
        )
        return v


class LlmProfile(LlmConfig):
    """前端可直接导入的一条 LLM profile。"""

    id: str
    name: str


class DefaultLlmProfileResponse(BaseModel):
    """GET /api/models/default 的响应。"""

    model_config = ConfigDict(extra="forbid")

    profile: LlmProfile | None
    profiles: list[LlmProfile] = Field(default_factory=list)
    active_profile_id: str | None = None


class ActiveLlmProfileRequest(BaseModel):
    """POST /api/models/active-profile 的请求体。"""

    model_config = ConfigDict(extra="forbid")

    profile_id: str | None = None


class ChatMessage(BaseModel):
    """对话历史中的一条消息."""

    model_config = ConfigDict(extra="forbid")

    role: Literal["system", "user", "assistant"]
    content: str
    # 可选：user 消息携带的图片（http(s) URL / data URL / 本地文件路径）。
    # 仅 codex 路径会消费；openai 路径忽略。
    images: list[str] | None = None


class RepoSelection(BaseModel):
    """本地仓库上下文选区：根目录 + 选中的相对文件路径列表。"""

    model_config = ConfigDict(extra="forbid")

    root: str
    files: list[str] = Field(default_factory=list)
    # False 时不发送文件内容，仅注入一条「仓库已附加但本轮省略内容」的占位说明。
    include_content: bool = True


class ChatRequest(BaseModel):
    """POST /api/chat/stream 的请求体."""

    model_config = ConfigDict(extra="forbid")

    llm: LlmConfig
    messages: list[ChatMessage]
    doc_id: str | None = None
    context_mode: ContextMode = "none"
    # 当提供时必须 >= 1；为 None 表示尚未确定当前页。
    current_page: int | None = Field(default=None, ge=1)
    selection: str | None = None
    # 默认 1M：覆盖 DeepSeek-V4（1M）、Gemini 1.5 Pro（1M / 2M）等长上下文模型；
    # 本地小模型（context < 32K）调用方传更小的值即可。
    max_context_tokens: int = 1_000_000
    # 可选：本地代码仓库 / 文件上下文（与 context_mode 正交，叠加注入为额外 system 消息）。
    # 支持多个来源并存，后端逐个读取后合并为一条 system 消息。
    repos: list[RepoSelection] = Field(default_factory=list)


class QuickActionRequest(BaseModel):
    """POST /api/chat/quick-action 的请求体（划词快捷操作）."""

    model_config = ConfigDict(extra="forbid")

    llm: LlmConfig
    action: QuickAction
    text: str
    doc_id: str | None = None
    current_page: int | None = None
    target_lang: str | None = None

    @field_validator("text")
    @classmethod
    def _text_non_empty(cls, v: str) -> str:
        assert v.strip(), "text must be non-empty after strip"
        return v


class DocumentMeta(BaseModel):
    """已上传 PDF 的元数据，落盘到 `storage/<doc_id>/meta.json`."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    pages: int = Field(ge=1)
    size_bytes: int = Field(ge=0)
    created_at: str  # ISO 8601 字符串
    title: str | None = None
    authors: str | None = None


class ArchiveRequest(BaseModel):
    """POST /api/archive/conversation 的请求体（一键归档当前对话）。

    前端把当前激活 thread 的消息原样发来；后端组装「复盘总结」prompt，调用
    LLM 生成一份详尽的 Markdown 笔记并落盘。``llm`` 用完即弃、不持久化（与
    chat 路径一致）。
    """

    model_config = ConfigDict(extra="forbid")

    llm: LlmConfig
    messages: list[ChatMessage]
    # 可选：用于生成笔记标题与文件名前缀；缺省时回落到通用占位。
    doc_title: str | None = None
    # 可选：对话标题（thread title），写进 frontmatter 便于检索。
    thread_title: str | None = None

    @field_validator("messages")
    @classmethod
    def _has_real_turn(cls, v: list[ChatMessage]) -> list[ChatMessage]:
        if not any(m.role in ("user", "assistant") and m.content.strip() for m in v):
            raise ValueError("messages must contain at least one non-empty turn")
        return v


class ArchiveResponse(BaseModel):
    """POST /api/archive/conversation 的响应：落盘文件信息。"""

    model_config = ConfigDict(extra="forbid")

    path: str  # 归档 Markdown 的绝对路径
    filename: str


class RepoFileEntry(BaseModel):
    """仓库文件树中的一个文件项。"""

    model_config = ConfigDict(extra="forbid")

    path: str  # 相对 root 的 POSIX 风格路径
    size: int = Field(ge=0)


class RepoTreeResponse(BaseModel):
    """GET /api/repo/tree 的响应：可读文本文件清单。"""

    model_config = ConfigDict(extra="forbid")

    root: str  # 解析后的绝对根目录
    is_file: bool  # raw_path 指向单个文件时为 True
    files: list[RepoFileEntry] = Field(default_factory=list)
    truncated: bool = False  # 文件数超过上限被截断
