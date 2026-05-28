"""MinerU 文档解析路由：触发 / 状态查询 / 取 markdown / 取图片。

挂载前缀：``/documents/{doc_id}/markdown``（由 ``app.main`` 在 ``/api`` 之下挂载）。

设计要点：
- token 仅来自请求体；用完即弃，绝不落盘 / 进日志。
- 触发是非阻塞的：路由立即返回，真正的转换跑在 ``BackgroundTasks`` 里。
- 前端通过轮询 ``/status`` 拿进度；状态机源是 ``storage/<doc_id>/mineru.json``。
- 图片资源走 ``/images/{filename}``：仅允许文件名 basename 形式，杜绝路径穿越。
"""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.responses import FileResponse, PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field

from ..services import mineru_service, storage

router = APIRouter(prefix="/documents/{doc_id}/markdown", tags=["mineru"])


class MarkdownTriggerRequest(BaseModel):
    """触发 MinerU 转换的请求体；仅携带 token，不接受其它字段。"""

    model_config = ConfigDict(extra="forbid")

    token: str = Field(min_length=1)


@router.post("")
async def trigger_markdown(
    doc_id: str, body: MarkdownTriggerRequest, background: BackgroundTasks
) -> dict:
    """触发 MinerU 解析；立即返回，转换在后台执行。

    幂等性：若已有任务在 ``uploading / running / converting`` 状态，拒绝重复触发；
    其它状态（``idle / done / failed``）允许重新触发覆盖。
    """
    try:
        pdf_path = storage.pdf_path(doc_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not pdf_path.exists():
        raise HTTPException(status_code=404, detail="document not found")

    state = mineru_service.read_state(doc_id)
    if state.get("state") in {"uploading", "running", "converting"}:
        raise HTTPException(
            status_code=409,
            detail=f"markdown conversion already in progress: {state['state']}",
        )

    # 立即把状态写为 pending，前端下次轮询就能看到任务已接受。
    # 真正的网络 IO 在后台 task 里跑，不阻塞这个 HTTP 响应。
    background.add_task(mineru_service.submit_and_convert, doc_id, body.token)
    return {"state": "pending"}


@router.get("/status")
def get_status(doc_id: str) -> dict:
    """查询当前转换状态。

    返回 ``{state, batch_id?, error?, has_markdown}``；其中 ``has_markdown``
    用于前端区分「曾经转换过」与「转换好了但状态文件丢了」的边界场景。
    """
    try:
        storage.doc_dir(doc_id)  # 仅做 doc_id 合法性校验
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    state = mineru_service.read_state(doc_id)
    state["has_markdown"] = mineru_service.has_markdown(doc_id)
    state["has_images"] = mineru_service.has_images(doc_id)
    return state


@router.post("/refetch")
async def refetch_assets(doc_id: str, body: MarkdownTriggerRequest) -> dict:
    """补下载 ``paper.md`` 与 ``images/``，不重跑 vlm。

    适用于：旧版本只抽了 paper.md 没抽 images 的文档；MinerU 端的 batch zip
    通常仍可在缓存期内拿到，能命中就不用消耗新的 vlm 配额。
    """
    try:
        doc_dir = storage.doc_dir(doc_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not doc_dir.exists():
        raise HTTPException(status_code=404, detail="document not found")

    try:
        ok = await mineru_service.refetch_assets(doc_id, body.token)
    except mineru_service.MinerUError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    if not ok:
        raise HTTPException(
            status_code=409, detail="no batch_id on record; please trigger a fresh conversion"
        )
    return {"ok": True}


@router.get("", response_class=PlainTextResponse)
def get_markdown(doc_id: str) -> str:
    """取 ``paper.md`` 的全文（``text/plain``）。"""
    try:
        storage.doc_dir(doc_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    md = mineru_service.read_markdown(doc_id)
    if md is None:
        raise HTTPException(status_code=404, detail="markdown not available")
    return md


@router.get("/images/{filename}")
def get_markdown_image(doc_id: str, filename: str) -> FileResponse:
    """取 MinerU 解出的图片资源。

    安全：``filename`` 强制走 basename（拒绝包含 ``/`` 或 ``..``），杜绝路径穿越。
    """
    try:
        doc_dir = storage.doc_dir(doc_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    if "/" in filename or "\\" in filename or filename.startswith(".."):
        raise HTTPException(status_code=400, detail="invalid filename")

    target = doc_dir / "images" / filename
    if not target.is_file():
        raise HTTPException(status_code=404, detail="image not found")

    # FileResponse 会自动按扩展名设置 Content-Type；浏览器直接 <img src> 引用。
    return FileResponse(target)


@router.get("/images/{filename}/path")
def get_markdown_image_path(doc_id: str, filename: str) -> dict:
    """返回图片在本机的绝对路径。

    用途：用户想把图片路径丢给本地的多模态 AI（例如 Claude Code / Cursor）让它
    打开图片做分析。这是个本机工具，仅监听 127.0.0.1，不存在路径泄漏到公网的风险。
    """
    try:
        doc_dir = storage.doc_dir(doc_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    if "/" in filename or "\\" in filename or filename.startswith(".."):
        raise HTTPException(status_code=400, detail="invalid filename")

    target = doc_dir / "images" / filename
    if not target.is_file():
        raise HTTPException(status_code=404, detail="image not found")

    return {"path": str(target.resolve())}
