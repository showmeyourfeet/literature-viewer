"""本地代码仓库上下文路由。

挂载前缀：``/repo``（由 ``app.main`` 在 ``/api`` 之下挂载）。

提供一个端点：

- ``GET /repo/tree?path=<abs_path>`` —— 列出某本地目录（或单文件）下可读的
  文本/代码文件清单，供前端勾选后随 ``/chat/stream`` 一并发送。

实际的文件读取发生在 ``/chat/stream``（见 ``prompt_service.build_repo_context``），
本路由只负责「列树」这一步。

安全：所有路径都经 ``repo_service`` 校验落在 ``config.REPO_ROOTS`` 白名单之下；
越界路径抛 ``ValueError``，由 ``app.main`` 的全局处理器翻成 400。
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from ..models.schemas import RepoTreeResponse
from ..services import repo_service

router = APIRouter(prefix="/repo", tags=["repo"])


@router.get("/tree", response_model=RepoTreeResponse)
def repo_tree(path: str = Query(..., description="本地目录或文件的绝对路径")) -> dict:
    """列出 ``path`` 下可读的文本/代码文件（相对路径 + 体积）。"""
    return repo_service.list_files(path)
