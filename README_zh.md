# Literature Viewer

[English](./README.md) · **简体中文**

可换布局、可换模型的本地论文阅读 + AI 对话工具。

> 当前状态：**MVP 可用**。FastAPI 后端与 React + Vite 前端已全量接通：上传 / 浏览 / 划词 / 对话 / 多模型切换均走真实 API；前端 `npm run lint`（即 `tsc --noEmit`）零错误，后端 `python -m compileall app` 通过。

## 仓库结构

```
backend/      FastAPI 应用（Python 3.10+）
frontend/     React + Vite + Tailwind 前端
scripts/      一键启动 / 停止脚本（dev.sh / stop-dev.sh）
.kiro/specs/  需求 / 设计 / 任务文档
references/   早期蓝图与参考实现
```

## 开发命令

约定端口：后端 `127.0.0.1:8000`，前端 `127.0.0.1:5173`。

### 后端启动

推荐使用 [`uv`](https://docs.astral.sh/uv/) 管理 Python 环境（速度更快、依赖解析更稳）。`backend/pyproject.toml` 是依赖的单一来源；`backend/.python-version` 锁定 3.11。

```bash
cd backend
uv sync                                                       # 创建 .venv 并安装依赖
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

如未安装 uv：`pipx install uv` 或参考 [安装指南](https://docs.astral.sh/uv/getting-started/installation/)。

也可以走传统 `pip` 路径（依赖以 `requirements.txt` 为镜像）：

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

健康检查：`curl http://127.0.0.1:8000/api/health` 应返回 `{"ok": true}`。

### 前端启动

```bash
cd frontend
npm install
npm run dev
```

打开 `http://127.0.0.1:5173/`。

### 同时启动

最省事的方式是用仓库自带脚本，会在后台同时拉起前后端，并把日志写到 `.dev/logs/`：

```bash
./scripts/dev.sh        # 启动前后端（需要 uv、npm、setsid）
./scripts/stop-dev.sh   # 停止由脚本拉起的服务
```

如需观察输出，也可以在两个终端窗口分别按上面的「后端启动」「前端启动」执行。当前不强制使用 `docker-compose`，本机直跑即可。

### 本地模型配置

可以把模型 profile 写在仓库根目录 `.env`（也兼容 `backend/.env`）。后端启动时会读取 `.env`，前端打开时自动同步；如果你已有其它 profile，不会强制切换。

在前端页面保存 profile 时，也会回写到 `.env` 的 `LV_LLM_PROFILES_JSON`。同名 profile（忽略大小写和首尾空格）会覆写，不同名则追加；切换当前模型会同步 `LV_LLM_ACTIVE_PROFILE_ID`。

在仓库根目录新建 `.env`，最简单的单 profile 起步变量：

```bash
LV_LLM_NAME=DeepSeek
LV_LLM_BASE_URL=https://api.deepseek.com/v1
LV_LLM_API_KEY=sk-your-api-key
LV_LLM_MODEL=deepseek-chat
LV_LLM_TEMPERATURE=0.3
# LV_LLM_MAX_TOKENS=4096
# LV_LLM_EXTRA_HEADERS={"X-Custom-Header":"value"}
```

同时兼容 `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`。

前端回写后会生成多 profile 变量：

```bash
LV_LLM_PROFILES_JSON=[{"id":"env-deepseek","name":"DeepSeek","base_url":"https://api.deepseek.com/v1","api_key":"sk-your-api-key","model":"deepseek-chat","temperature":0.3,"max_tokens":null,"extra_headers":null}]
LV_LLM_ACTIVE_PROFILE_ID=env-deepseek
```

## 安全与定位说明

- 这是一个**本机使用的工具**，不面向多用户部署。
- 后端默认绑定 `127.0.0.1:8000`，不暴露到局域网；CORS 仅放行 `http://localhost:5173` 与 `http://127.0.0.1:5173`。
- LLM 的 `api_key` 可放在本地 `.env`，前端会同步到浏览器 `localStorage["lv:settings"]` 供本机页面发起请求；后端在 `/api/models/test` 与 `/api/chat/*` 调用结束后立即丢弃 `cfg`，日志只记录 `base_url` 主机名 + `model` 名。

## 已实现

- **文档管理**：上传 / 列表 / 切换 / 删除（后端落盘 + 前端 `sonner` toast 反馈，体积超限 / 非 PDF 同样有 toast 提示）
- **PDF 阅读**：基于 `react-pdf` 的真实渲染，文本层划词；上一页 / 下一页 / 页码跳转（越界拒绝）/ 缩放 25%–400% / Fit Width / Fit Page
- **划词浮窗**：解释 / 翻译 / 总结（SSE 流式）+ 复制 + 发送到对话；空选区或不可识别字符 → toast「选区不可识别」；`Esc` 或点击外部关闭
- **Chat**：流式 SSE + Markdown + LaTeX（KaTeX）+ 代码高亮（`prism-react-renderer`）+ `Ctrl/Cmd+Enter` 发送 + `Shift+Enter` 换行 + 流式中点击「停止」触发 `AbortController`
- **图像输入**：可通过附加按钮或剪贴板粘贴给消息附带图片（缩略图条 + 单张移除，最多 6 张 / 单张 10MB）。图像在 OpenAI 兼容路径（多模态 `content` 数组）与 Codex / Responses API 路径（`input_image`）下均已打通；需要当前 profile 使用支持视觉的模型
- **上下文模式**：`none / 当前页 / 选中 / 全文`；后端按字符预算截断，超限时退化为 `current_page ± 2` 页并下发 `warning="truncated"`
- **多 LLM Profile**：增删改 / 一键预设（OpenAI → DeepSeek → Ollama → SiliconFlow → Together）/ 测试连接（1-token 探测 + 延迟回显）/ 顶栏一键切换
- **布局**：左右 / 上下 / 对调 / 拖拽改比例 / 重置 / 持久化到 `lv:layout`
- **主题**：6 种内置主题（Paper / Solarized Light / Sepia / Solarized Dark / Slate / Nord）+ 持久化
- **快捷键**：`Ctrl/Cmd+\`、`Ctrl/Cmd+Shift+X`、`Ctrl/Cmd+,`、`Ctrl/Cmd+O`、`Esc`
- **后端安全**：默认 `127.0.0.1:8000`、CORS 仅放行 `localhost:5173 / 127.0.0.1:5173`、`api_key` 不落盘 / 不进日志（仅记录 `base_url` 主机名 + `model` 名）

## 已知限制

- 双栏论文文本顺序依赖 PyMuPDF 默认行为，复杂版式可能错行。
- PDF.js 文本层对部分公式 / 字形（缺 ToUnicode CMap）映射不全，划词时会显示「选区不可识别」。
- `full` 模式按字符长度估算 token（`len // 4`），上限触发后用 `current_page ± 2` 页窗口回落，可能丢失精度。

## 路线图（MVP 之外的非目标）

- ChromaDB RAG（替换 `full` 模式的字符截断实现）
- 截图询问（一键「框选发送到对话」；手动附加图片已实现）
- Marker / Nougat 双栏与公式增强
- 同一文档下多对话分支
- 缩略图侧栏
- Tauri 桌面打包

详见 `.kiro/specs/literature-viewer/` 下的需求、设计与任务文档。
