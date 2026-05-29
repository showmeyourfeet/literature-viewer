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

from ..config import (
    delete_default_llm_profile,
    get_default_llm_profiles,
    set_default_llm_active_profile,
    upsert_default_llm_profile,
)
from ..models.schemas import (
    ActiveLlmProfileRequest,
    DefaultLlmProfileResponse,
    LlmConfig,
    LlmProfile,
)
from ..services import codex_service, llm_service

router = APIRouter()


@router.get("/health")
def health() -> dict[str, bool]:
    """服务存活探针。"""
    return {"ok": True}


@router.post("/models/test")
def test_model(cfg: LlmConfig) -> dict:
    """1-token 连通性探测；``cfg`` 用完即弃，不缓存。

    按 ``cfg.api_type`` 分派：``codex`` 走 Responses API 探测，其余走
    Chat Completions 探测。
    """
    if cfg.api_type == "codex":
        result = codex_service.probe(cfg)
    else:
        result = llm_service.probe(cfg)
    del cfg  # 显式解除引用；底层密钥字符串交给 GC 回收
    return result


@router.get("/models/default", response_model=DefaultLlmProfileResponse)
def default_model() -> DefaultLlmProfileResponse:
    """返回从本地 .env 读取的模型 profiles；未配置时返回空列表。"""
    profiles, active_profile_id = get_default_llm_profiles()
    validated = [LlmProfile.model_validate(p) for p in profiles]
    return DefaultLlmProfileResponse(
        profile=validated[0] if validated else None,
        profiles=validated,
        active_profile_id=active_profile_id,
    )


@router.post("/models/profiles", response_model=DefaultLlmProfileResponse)
def save_model_profile(profile: LlmProfile) -> DefaultLlmProfileResponse:
    """把前端保存的 profile 回写到本地 .env；同名 profile 直接覆写。"""
    profiles, active_profile_id = upsert_default_llm_profile(profile.model_dump())
    validated = [LlmProfile.model_validate(p) for p in profiles]
    return DefaultLlmProfileResponse(
        profile=validated[0] if validated else None,
        profiles=validated,
        active_profile_id=active_profile_id,
    )


@router.post("/models/active-profile", response_model=DefaultLlmProfileResponse)
def save_active_model_profile(req: ActiveLlmProfileRequest) -> DefaultLlmProfileResponse:
    """把当前选中的 profile id 回写到本地 .env。"""
    profiles, active_profile_id = set_default_llm_active_profile(req.profile_id)
    validated = [LlmProfile.model_validate(p) for p in profiles]
    return DefaultLlmProfileResponse(
        profile=validated[0] if validated else None,
        profiles=validated,
        active_profile_id=active_profile_id,
    )


@router.delete("/models/profiles/{profile_id}", response_model=DefaultLlmProfileResponse)
def delete_model_profile(profile_id: str) -> DefaultLlmProfileResponse:
    """从本地 .env 中删除指定 profile。"""
    profiles, active_profile_id = delete_default_llm_profile(profile_id)
    validated = [LlmProfile.model_validate(p) for p in profiles]
    return DefaultLlmProfileResponse(
        profile=validated[0] if validated else None,
        profiles=validated,
        active_profile_id=active_profile_id,
    )
