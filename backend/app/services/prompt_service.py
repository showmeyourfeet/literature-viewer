"""上下文 / Prompt 拼装服务（纯函数）。

本模块负责把 ``ChatRequest`` 与 ``QuickActionRequest`` 翻译成最终发给 LLM 的
``messages: list[ChatMessage]``，并附带一份 ``metadata`` dict（用于 SSE
``done`` 事件透传 ``warning`` 等信号）。

设计文档对应：``Backend Context Assembly`` 与 ``Quick Action prompts`` 两节。

**纯函数约束**：

- 不读时间（``time.*`` / ``datetime.*``）、不读随机数、不读环境变量、不写日志。
- 唯一的 IO escape hatch 是参数注入的 ``get_page_text`` / ``get_full_text``；
  调用方可以在测试里用闭包替换为内存版本。
"""

from __future__ import annotations

import re
from typing import Callable

from ..models.schemas import ChatMessage, ChatRequest, QuickActionRequest
from ..utils.tokens import estimate_tokens, truncate_to_budget

# --- 类型别名 ---------------------------------------------------------------

PageGetter = Callable[[str, int], str]
"""``(doc_id, page) -> text``。``page`` 为 1-based。"""

FullGetter = Callable[[str, "int | None", "int | None"], list[tuple[int, str]]]
"""``(doc_id, page_from, page_to) -> [(page_no, text), ...]``，闭区间。"""

MarkdownGetter = Callable[[str], "str | None"]
"""``(doc_id) -> markdown_text | None``。``None`` 表示该文档尚无 markdown 缓存。"""


# MVP 阶段后端不做 doc-meta 反查，统一用通用占位符。
_DEFAULT_TITLE = "this document"

# References / Bibliography 章节标题（不区分大小写）。
# 命中即把从该 heading 起到下一个同级 / 更高级 heading 前的所有内容剔除。
_REFERENCES_HEADING_RE = re.compile(
    r"^\s*(?:references|reference|bibliography|参考文献|引用文献|works\s+cited)\s*$",
    re.IGNORECASE,
)
# markdown heading 行：``# Title`` / ``## Title`` 等。
_HEADING_LINE_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")


def _strip_references_plaintext(text: str) -> tuple[str, bool]:
    """PyMuPDF 输出版的 References 剔除：纯文本启发式。

    PyMuPDF 抽出的文字没有 markdown heading 标记，但论文末尾通常有一行
    单独的 ``References`` / ``参考文献``。匹配到这样的行后，把它和后面所有
    内容一并删掉（PyMuPDF 输出里不会再有正经章节，附录也常被吞掉，但作为
    PyMuPDF 路径的兜底已经够好）。

    Returns:
        ``(new_text, stripped)``。
    """
    if not text:
        return text, False
    lines = text.split("\n")
    cut: int | None = None
    for i, raw in enumerate(lines):
        line = raw.strip()
        if not line:
            continue
        # 只接受短行（避免命中正文里包含 "References" 单词的句子）
        if len(line) > 32:
            continue
        # 去掉前导编号 / 罗马数字（"6 References"、"VI. References"）
        cleaned = re.sub(
            r"^(?:\d+\.?|[ivxlcdm]+\.?)\s*", "", line, flags=re.IGNORECASE
        ).strip()
        if _REFERENCES_HEADING_RE.match(cleaned):
            cut = i
            break
    if cut is None:
        return text, False
    return "\n".join(lines[:cut]).rstrip() + "\n", True


def strip_references_section(md: str) -> tuple[str, bool]:
    """从 markdown 中剔除 References 章节（含其下一切，直到同级或更高级的下一节）。

    论文末尾的 ``[12] Smith et al., ...`` 这类引用列表对 LLM 回答问题没什么帮助，
    却经常占 30%+ 的 token。规则匹配虽简单但对学术论文足够稳：
    标题命中常见关键词（中英文）即视为 References。

    Returns:
        ``(new_md, stripped)``。``stripped=True`` 表示确实删掉了一节。
    """
    if not md:
        return md, False
    lines = md.split("\n")
    start_idx: int | None = None
    start_level = 0
    fence: str | None = None

    for i, raw in enumerate(lines):
        line = raw.rstrip()
        # 跳过围栏代码块，避免代码里出现 ``# References`` 被误判
        if fence is None:
            if line.startswith("```") or line.startswith("~~~"):
                fence = line[:3]
                continue
        else:
            if line.startswith(fence):
                fence = None
            continue

        m = _HEADING_LINE_RE.match(line)
        if not m:
            continue
        level = len(m.group(1))
        title = m.group(2).strip()
        if _REFERENCES_HEADING_RE.match(title):
            start_idx = i
            start_level = level
            break

    if start_idx is None:
        return md, False

    # 从 start_idx 开始往下扫，找下一个 level <= start_level 的 heading 作为终点
    end_idx = len(lines)  # 默认删到文末
    fence = None
    for j in range(start_idx + 1, len(lines)):
        line = lines[j].rstrip()
        if fence is None:
            if line.startswith("```") or line.startswith("~~~"):
                fence = line[:3]
                continue
        else:
            if line.startswith(fence):
                fence = None
            continue
        m = _HEADING_LINE_RE.match(line)
        if m and len(m.group(1)) <= start_level:
            end_idx = j
            break

    new_md = "\n".join(lines[:start_idx] + lines[end_idx:]).rstrip() + "\n"
    return new_md, True

# 系统提示模板（quick-action 中常量分支共用一份字典）。
_QUICK_ACTION_SYSTEM: dict[str, str] = {
    "explain": (
        "You are a careful research assistant. Explain the following academic excerpt "
        "clearly in 中文 (Simplified Chinese). Preserve any LaTeX expressions verbatim "
        "using $...$ or $$...$$ delimiters."
    ),
    "summarize": (
        "Summarize the following academic excerpt as 3-5 bullet points in 中文 "
        "(Simplified Chinese)."
    ),
    "rewrite": (
        "Rewrite the following academic excerpt in clearer, more fluent prose, "
        "preserving meaning and any LaTeX expressions."
    ),
}


# --- 内部工具 ---------------------------------------------------------------


def _passthrough(req: ChatRequest) -> list[ChatMessage]:
    """复制 ``req.messages``，避免上层注入修改了原列表中的对象。"""
    return [m.model_copy() for m in req.messages]


def _last_user_index(messages: list[ChatMessage]) -> int | None:
    """返回最后一条 ``role=='user'`` 的下标；找不到返回 ``None``。"""
    for i in range(len(messages) - 1, -1, -1):
        if messages[i].role == "user":
            return i
    return None


# --- 对外 API ---------------------------------------------------------------


def build(
    req: ChatRequest,
    get_page_text: PageGetter,
    get_full_text: FullGetter,
    get_markdown: MarkdownGetter | None = None,
) -> tuple[list[ChatMessage], dict]:
    """根据 ``req.context_mode`` 拼装最终 messages，并返回 ``(messages, metadata)``。

    metadata 可能携带：

    - ``{}``：成功且无降级。
    - ``{"warning": "page_truncated"}``：``page`` 模式下页文本被字符截断。
    - ``{"warning": "page_unavailable"}``：``page`` 模式缺 ``doc_id`` / ``current_page``，已回落到 ``none``。
    - ``{"warning": "selection_unavailable"}``：``selection`` 模式缺选区或 ``current_page``，已回落到 ``none``。
    - ``{"warning": "full_unavailable"}``：``full`` 模式缺 ``doc_id``，已回落到 ``none``。
    - ``{"warning": "truncated", "context_pages": (lo, hi)}``：``full`` 超限，
      已退化为 ``current_page ± 2`` 页窗口。
    - ``{"source": "markdown"}``：``full`` 模式命中了 markdown 缓存。

    Args:
        get_markdown: 可选；若提供且对当前 doc 返回非 ``None`` 的 markdown，``full``
            分支会优先使用它（保留公式、结构）；否则退回到 PyMuPDF 文本。
    """
    mode = req.context_mode

    # --- none：原样转发 ----------------------------------------------------
    if mode == "none":
        return _passthrough(req), {}

    # --- page：在 system 里注入当前页文本（可能截断） ----------------------
    if mode == "page":
        if req.doc_id is None or req.current_page is None:
            return _passthrough(req), {"warning": "page_unavailable"}

        page_text = get_page_text(req.doc_id, req.current_page)
        snippet = truncate_to_budget(page_text, req.max_context_tokens, ratio=0.6)
        meta: dict = {}
        # 用「与原文不等」判定是否真的发生了字符截断，避免原文恰好以 … 结尾的伪阳性。
        if snippet != page_text:
            meta["warning"] = "page_truncated"

        sys_content = (
            f'The user is currently reading page {req.current_page} of '
            f'"{_DEFAULT_TITLE}". Page text:\n\n{snippet}'
        )
        messages = [ChatMessage(role="system", content=sys_content), *_passthrough(req)]
        return messages, meta

    # --- selection：把选区拼到「最后一条 user 消息」前 ---------------------
    if mode == "selection":
        if not req.selection or req.current_page is None:
            return _passthrough(req), {"warning": "selection_unavailable"}

        out = _passthrough(req)
        idx = _last_user_index(out)
        if idx is None:
            return _passthrough(req), {"warning": "selection_unavailable"}

        prefix = (
            f"Selected text from page {req.current_page}:\n\n{req.selection}\n\n"
        )
        original = out[idx]
        out[idx] = ChatMessage(
            role="user",
            content=prefix + original.content,
            images=original.images,
        )
        return out, {}

    # --- full：尝试整篇贴入；超限退化为 current_page ± 2 ------------------
    if mode == "full":
        if req.doc_id is None:
            return _passthrough(req), {"warning": "full_unavailable"}

        # 优先使用 MinerU 转出的 markdown：保留 LaTeX 公式与结构（标题、表格）。
        markdown = get_markdown(req.doc_id) if get_markdown else None
        if markdown is not None:
            # 剔除 References / 参考文献 章节，省掉大量 token。
            markdown, stripped = strip_references_section(markdown)
            extra_meta: dict = {"source": "markdown"}
            if stripped:
                extra_meta["stripped_references"] = True

            if estimate_tokens(markdown) <= req.max_context_tokens:
                sys_content = (
                    f'Full markdown of "{_DEFAULT_TITLE}" '
                    f"(parsed by MinerU, formulas in LaTeX):\n\n{markdown}"
                )
                messages = [
                    ChatMessage(role="system", content=sys_content),
                    *_passthrough(req),
                ]
                return messages, extra_meta
            # markdown 太长：按字符截断，仍优于退化为 PyMuPDF 文本。
            snippet = truncate_to_budget(markdown, req.max_context_tokens, ratio=0.85)
            sys_content = (
                f'Full markdown (truncated) of "{_DEFAULT_TITLE}":\n\n{snippet}'
            )
            messages = [
                ChatMessage(role="system", content=sys_content),
                *_passthrough(req),
            ]
            return messages, {**extra_meta, "warning": "truncated"}

        # 退回到 PyMuPDF 文本路径（既有逻辑）。
        full_pages = get_full_text(req.doc_id, None, None)
        full_concat = "\n\n".join(text for _, text in full_pages)
        # 同样剔除 References：PyMuPDF 输出里 heading 可能没 `#`，所以用更宽松
        # 的纯文本检测。
        full_concat, stripped_pdf = _strip_references_plaintext(full_concat)
        meta_pdf: dict = {"stripped_references": True} if stripped_pdf else {}

        if estimate_tokens(full_concat) <= req.max_context_tokens:
            sys_content = f'Full text of "{_DEFAULT_TITLE}":\n\n{full_concat}'
            messages = [
                ChatMessage(role="system", content=sys_content),
                *_passthrough(req),
            ]
            return messages, meta_pdf

        # 超限：退化为 current_page ± 2 页窗口。
        cp = req.current_page
        window: list[tuple[int, str]]
        if cp is None:
            # 无当前页：直接复用已取的整篇结果（仍然带 truncated 警告）。
            window = full_pages
        else:
            try:
                window = get_full_text(req.doc_id, max(1, cp - 2), cp + 2)
            except Exception:
                # cp 越界（如最后一页 +2 越界）→ 退回到整篇结果。
                window = full_pages

        if window:
            lo, hi = window[0][0], window[-1][0]
        else:
            lo, hi = 1, 1
        window_concat = "\n\n".join(text for _, text in window)

        sys_content = (
            f'Excerpt from "{_DEFAULT_TITLE}" (pages {lo}-{hi}):\n\n{window_concat}'
        )
        messages = [
            ChatMessage(role="system", content=sys_content),
            *_passthrough(req),
        ]
        return messages, {"warning": "truncated", "context_pages": (lo, hi)}

    # pydantic 已通过 ContextMode 字面量约束 mode；理论上不可达。
    return _passthrough(req), {}  # pragma: no cover


def build_quick_action(
    req: QuickActionRequest,
    get_page_text: PageGetter,  # noqa: ARG001 — 预留：未来若 quick-action 需要拉取页文本可用
) -> tuple[list[ChatMessage], dict]:
    """构造 quick-action 用的两条消息（system + user）。

    - system prompt 由 ``req.action`` 决定；``translate`` 模式额外读取 ``req.target_lang``
      （默认 ``zh-CN``）。
    - user 消息体在 ``req.current_page`` 已知时前置 ``[Page N]\\n``。
    - metadata 固定为 ``{"action": req.action}``。
    """
    if req.action == "translate":
        target_lang = req.target_lang or "zh-CN"
        system_prompt = (
            f"Translate the following academic excerpt into {target_lang}. "
            "Preserve any LaTeX verbatim."
        )
    else:
        system_prompt = _QUICK_ACTION_SYSTEM[req.action]

    if req.current_page is not None:
        user_content = f"[Page {req.current_page}]\n{req.text}"
    else:
        user_content = req.text

    messages = [
        ChatMessage(role="system", content=system_prompt),
        ChatMessage(role="user", content=user_content),
    ]
    return messages, {"action": req.action}
