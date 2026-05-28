"""模型连通性测试与服务健康路由。

提供两个端点：

- ``POST /models/test``：消费 :class:`LlmConfig`，调用 :func:`llm_service.probe`
  做一次 1-token 探测；处理完成后立即丢弃 ``cfg``，不做任何缓存或落盘。
- ``GET /health``：极简健康检查，返回 ``{"ok": True}``。

设计要点（与 ``design.md`` REST contracts / Security 一节对齐）：

* ``cfg`` 仅存活于本次请求处理期；返回前显式 ``del`` 以解除局部引用，
  其后由 GC 回收背后的密钥字符串。
* ``probe`` 自身已经把异常归一化为 ``{ok, latency_ms, model, message}``，
  这里直接透传，不再二次包装。
"""

from __future__ import annotations

from fastapi import APIRouter

from ..models.schemas import LlmConfig
from ..services import llm_service

router = APIRouter()


@router.get("/health")
def health() -> dict[str, bool]:
    """服务存活探针。"""
    return {"ok": True}


@router.post("/models/test")
def test_model(cfg: LlmConfig) -> dict:
    """1-token 连通性探测；``cfg`` 用完即弃，不缓存。"""
    result = llm_service.probe(cfg)
    del cfg  # 显式解除引用；底层密钥字符串交给 GC 回收
    return result
