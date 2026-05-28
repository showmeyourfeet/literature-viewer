"""FastAPI 依赖注入工厂。

仅暴露纯函数依赖，便于单元测试时直接调用而无需启动 FastAPI 应用。
"""

from __future__ import annotations

from pathlib import Path

from .config import STORAGE_DIR


def get_storage_dir() -> Path:
    """返回存储根目录，供路由通过 ``Depends(get_storage_dir)`` 使用。"""
    return STORAGE_DIR
