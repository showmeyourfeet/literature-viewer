"""FastAPI 应用入口：CORS、路由注册与全局异常处理。

装配顺序与 ``design.md``「Backend Security & Deployment」一节对齐：

* 仅放行白名单内的本地前端来源（``CORS_ALLOWED_ORIGINS``）。
* 把 ``documents`` / ``chat`` / ``models`` 三个 router 统一挂载到 ``/api``
  前缀之下；其中 ``models`` router 同时承担 ``/health`` 探针。
* 全局兜底两类异常：
    - :class:`openai.APIError` → 502，仅回包 ``str(exc)``，避免把 ``cfg``
      或 ``api_key`` 泄漏进响应。
    - :class:`ValueError` → 400，作为路由层 ``HTTPException`` 之外的
      安全网（如 ``storage._validate_doc_id`` 抛出的非法 ID）。
"""

from __future__ import annotations

import mimetypes
import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import CORS_ALLOWED_ORIGINS
from .routers import archive as archive_router
from .routers import chat as chat_router
from .routers import documents as documents_router
from .routers import mineru as mineru_router
from .routers import models as models_router
from .routers import repo as repo_router

try:  # 运行环境若未安装 openai SDK，则退化为通用 Exception，仍能启动应用
    from openai import APIError
except ImportError:  # pragma: no cover - 仅在缺失依赖时触发
    APIError = Exception  # type: ignore[assignment, misc]


app = FastAPI(title="literature-viewer backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOWED_ORIGINS,
    # 本机开发场景：放行任意 localhost / 127.0.0.1 端口（覆盖 Vite 5174、随机端口等）。
    # 生产部署时收紧到固定来源即可。
    allow_origin_regex=r"^http://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length"],
)

# Routers under /api prefix.
# Note: models_router includes both /health and /models/test; mount once.
app.include_router(documents_router.router, prefix="/api")
app.include_router(chat_router.router, prefix="/api")
app.include_router(mineru_router.router, prefix="/api")
app.include_router(models_router.router, prefix="/api")
app.include_router(repo_router.router, prefix="/api")
app.include_router(archive_router.router, prefix="/api")

# Electron 生产版把 Vite 产物放在 resources/renderer，并通过环境变量传入。
# 挂载顺序必须在所有 /api 路由之后，避免静态站点吞掉 API 请求。
_frontend_dir_raw = os.environ.get("LV_FRONTEND_DIR")
if _frontend_dir_raw:
    _frontend_dir = Path(_frontend_dir_raw).expanduser().resolve()
    if (_frontend_dir / "index.html").is_file():
        # Windows 的 mimetypes 注册表通常不知道 .mjs，Starlette 会退化为
        # text/plain；Chromium 随后会以 MIME 不合法为由拒绝 PDF.js module
        # worker。显式注册桌面前端可能加载的模块类型。
        mimetypes.add_type("text/javascript", ".mjs")
        mimetypes.add_type("application/wasm", ".wasm")
        app.mount("/", StaticFiles(directory=str(_frontend_dir), html=True), name="frontend")


@app.exception_handler(APIError)
async def _handle_openai_api_error(request: Request, exc: APIError) -> JSONResponse:
    """把 LLM 上游异常翻译成 502；仅回 ``str(exc)``，不带 cfg / api_key。"""
    return JSONResponse(status_code=502, content={"detail": str(exc)})


@app.exception_handler(ValueError)
async def _handle_value_error(request: Request, exc: ValueError) -> JSONResponse:
    """非法入参兜底：路由层未显式拦截的 ``ValueError`` 统一返回 400。"""
    return JSONResponse(status_code=400, content={"detail": str(exc)})
