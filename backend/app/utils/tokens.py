"""Token 估算与字符预算工具。

朴素实现：按「4 字符 ≈ 1 token」做粗估，避免引入 `tiktoken` 等额外依赖。
该估算偏向「低估」（使用整除而非向上取整），以便在拼装上下文时
更早触发截断、留出安全余量。

模块约定：
- ``estimate_tokens`` / ``char_budget`` 为纯函数（不读时间 / 随机数 / IO）。
- ``truncate_to_budget`` 仅做字符层面的切片，不做 token 边界对齐。
"""

from __future__ import annotations


def estimate_tokens(text: str) -> int:
    """按 4 字符 ≈ 1 token 估算。空串返回 0。

    使用整除（``len(text) // 4``），相比向上取整更倾向于「低估」，
    与 design 中「err on the side of leaving space」的策略一致。
    """
    if not text:
        return 0
    return len(text) // 4


def char_budget(max_tokens: int, ratio: float = 0.6) -> int:
    """把 token 预算换算成「可安全注入的字符数」。

    返回 ``floor(max_tokens * ratio * 4)``。其中：
    - ``ratio`` 默认 0.6，对应 design 「若文本超过 ``max_context_tokens * 0.6``，
      按字符截断」的安全比例。
    - 末尾 ``* 4`` 来自 ``estimate_tokens`` 的反推（4 字符 ≈ 1 token）。
    """
    return int(max_tokens * ratio * 4)


def fits(text: str, max_tokens: int) -> bool:
    """``estimate_tokens(text) <= max_tokens`` 时返回 True。"""
    return estimate_tokens(text) <= max_tokens


def truncate_to_budget(text: str, max_tokens: int, ratio: float = 0.6) -> str:
    """按 ``char_budget(max_tokens, ratio)`` 截断 ``text``。

    - 若已在预算内，原样返回，不追加省略号。
    - 否则切片到字符上界并追加单个 ``…``（U+2026）。

    注意：该函数只在字符维度操作，不保证 token 数严格 ≤ ``max_tokens * ratio``，
    但与 ``estimate_tokens`` 同源（4 字符 / token）使两者口径一致。
    """
    budget = char_budget(max_tokens, ratio)
    # 与 char_budget 同源比较：超过预算才截断。
    if len(text) <= budget:
        return text
    return text[:budget] + "\u2026"
