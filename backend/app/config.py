"""应用级配置常量。

集中暴露后端运行所需的常量：存储目录、CORS 白名单、上传与上下文上限。
所有数值常量允许通过环境变量覆盖，便于本地调试与运维注入；默认值与
设计文档「Backend Security & Deployment」一节保持一致。
"""

from __future__ import annotations

import os
from pathlib import Path


def _parse_positive_int(value: str | None, default: int) -> int:
    """安全解析正整数环境变量，非法或非正值时回退到默认值。"""
    if value is None:
        return default
    try:
        parsed = int(value)
    except ValueError:
        return default
    return parsed if parsed > 0 else default


def _resolve_storage_dir() -> Path:
    """解析存储根目录：优先使用 ``LV_STORAGE_DIR`` 环境变量，否则取 ``backend/storage/``。"""
    override = os.environ.get("LV_STORAGE_DIR")
    if override:
        return Path(override).expanduser().resolve()
    # ``__file__`` 指向 backend/app/config.py，向上两级即 backend/
    return (Path(__file__).resolve().parent.parent / "storage").resolve()


#: 存储根目录（绝对路径），用于持久化 PDF 二进制与解析缓存。
STORAGE_DIR: Path = _resolve_storage_dir()
STORAGE_DIR.mkdir(parents=True, exist_ok=True)

#: CORS 允许的来源白名单：仅本地开发服务器。
CORS_ALLOWED_ORIGINS: list[str] = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]

#: 单文件上传体积上限（MB）。
MAX_UPLOAD_MB: int = _parse_positive_int(os.environ.get("LV_MAX_UPLOAD_MB"), 100)

#: 上下文拼装时允许的最大 token 估算值。
#: 默认 1M：覆盖 DeepSeek-V4 / Gemini 等 1M 上下文模型；本地小模型可通过
#: ``LV_MAX_CONTEXT_TOKENS`` 调小。
MAX_CONTEXT_TOKENS: int = _parse_positive_int(
    os.environ.get("LV_MAX_CONTEXT_TOKENS"), 1_000_000
)
