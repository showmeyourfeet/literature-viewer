# Literature Viewer

[English](./README.md) · **简体中文**

可换布局、可换模型的本地论文阅读 + AI 对话工具。

> 当前状态：**MVP 可用**。FastAPI 后端与 React + Vite 前端已全量接通：上传 / 浏览 / 划词 / 对话 / 多模型切换均走真实 API；前端 `npm run lint`（即 `tsc --noEmit`）零错误，后端 `python -m compileall app` 通过。

## Electron 桌面版

[v0.0.1](https://github.com/showmeyourfeet/literature-viewer/releases/tag/v0.0.1) 是首个自包含
Electron 版本。桌面程序会启动内置的 FastAPI 后端、等待健康检查通过，再打开原有 React
界面；最终用户无需另装 Python、Node.js 或 `uv`。PDF 阅读、Markdown/MinerU、划词操作、
流式聊天、多模型、会话归档、本地仓库上下文和悬浮对照等功能均继续使用原有前后端实现。

| 产物 | 下载 | 运行 / 安装 |
| --- | --- | --- |
| Windows x86_64 便携版 | [`literature-viewer-x86_64.exe`](https://github.com/showmeyourfeet/literature-viewer/releases/download/v0.0.1/literature-viewer-x86_64.exe) | 直接运行下载的可执行文件。 |
| Debian/Ubuntu amd64 安装包 | [`literature-viewer-amd64.deb`](https://github.com/showmeyourfeet/literature-viewer/releases/download/v0.0.1/literature-viewer-amd64.deb) | `sudo apt install ./literature-viewer-amd64.deb` |
| 标签源码 | [Source code.zip](https://github.com/showmeyourfeet/literature-viewer/archive/refs/tags/v0.0.1.zip) · [Source code.tar.gz](https://github.com/showmeyourfeet/literature-viewer/archive/refs/tags/v0.0.1.tar.gz) | 按下方开发与打包说明自行构建。 |

已打包应用的 SHA-256 校验值：

```text
7A628539206EE41F5490C5C370E439951A5AF701F20EC4D7C743162C44034836  literature-viewer-x86_64.exe
BD490FBB626761EAA7089521811EC2DC82B5C376F86631470228944239738B1B  literature-viewer-amd64.deb
```

Windows 可执行文件尚未进行代码签名，因此首次启动时 SmartScreen 可能弹出警告；请核对
发布来源后，选择“更多信息 → 仍要运行”。

桌面数据写入 Electron 用户数据目录，不写入只读安装目录。PDF 与解析缓存位于
`storage`，对话归档位于 `archives`，模型配置写入该目录的 `.env`。浏览器开发模式及其
仓库内数据目录仍保持兼容。

从源码运行或打包桌面版，见下文 [Electron 桌面版（源码构建）](#electron-桌面版源码构建)。

## 仓库结构

```
backend/      FastAPI 应用（Python 3.10+）
frontend/     React + Vite + Tailwind 前端
electron/     Electron 主进程、preload 与 PyInstaller 配置
scripts/      一键启动 / 停止脚本（dev.sh / stop-dev.sh）
.kiro/specs/  需求 / 设计 / 任务文档
references/   早期蓝图与参考实现
```

## 开发命令

约定端口：后端 `127.0.0.1:8000`，前端 `127.0.0.1:5173`。

### 安装

前置依赖：[`uv`](https://docs.astral.sh/uv/)（Python 环境管理）、Node.js + `npm`，以及 `setsid`（来自 `util-linux`，启动脚本会用到）。

如未安装 `uv`：`pipx install uv` 或参考 [安装指南](https://docs.astral.sh/uv/getting-started/installation/)。

安装前后端依赖（首次执行一次，依赖变动后再执行）：

```bash
cd backend && uv sync          # 创建 .venv 并安装后端依赖
cd ../frontend && npm install  # 安装前端依赖
```

`backend/pyproject.toml` 是 Python 依赖的单一来源（`backend/.python-version` 锁定 3.11；若偏好 `pip`，`requirements.txt` 为其镜像）。

### 启动

用仓库自带脚本在后台同时拉起前后端（日志写到 `.dev/logs/`）：

```bash
./scripts/dev.sh        # 启动前后端
./scripts/stop-dev.sh   # 停止由脚本拉起的服务
```

然后打开 `http://127.0.0.1:5173/`。健康检查：`curl http://127.0.0.1:8000/api/health` 应返回 `{"ok": true}`。

## Electron 桌面版（源码构建）

Electron 桌面版保留原有 React 前端和 FastAPI 后端。开发时 Electron 自动启动一个独立后端；打包时 PyInstaller 会把后端及 Python 运行时冻结为可执行文件，因此最终用户无需另装 Python、Node.js 或 `uv`。

在仓库根目录安装并启动桌面开发版：

```bash
npm install
npm --prefix frontend install
npm run electron:dev
```

构建当前操作系统的完整安装包：

```bash
npm run electron:dist       # 当前平台默认安装包
npm run electron:dist:win   # Windows NSIS 安装器
npm run electron:dist:linux # Linux AppImage
```

构建产物位于 `release/`。`electron:pack` 只生成未安装目录，适合快速验收。PyInstaller 不能跨系统冻结 Python 后端，因此 Windows 安装包应在 Windows 构建，Linux AppImage 应在 Linux 构建。

若从 Windows 直接操作 `\\wsl.localhost\...` 下的仓库，`cmd.exe` 不支持 UNC 当前目录，请先映射临时盘符再运行 npm：

```bat
pushd \\wsl.localhost\Ubuntu-24.04\home\beta\projs\sws\literature-viewer
npm run electron:dist:win
popd
```

Chromium 不支持从 `\\wsl.localhost\...` 网络路径可靠启动子进程，因此不要直接运行该路径下 `release/win-unpacked/` 里的程序；请运行 NSIS 安装器，或先把未安装目录复制到 Windows 本地磁盘。

桌面版只监听 `127.0.0.1`，优先使用端口 `43127`，冲突时自动尝试后续端口。PDF、解析缓存、归档、模型 `.env` 和后端日志写入 Electron 的系统用户数据目录；可从应用菜单“文件 → 打开应用数据目录”访问。源码浏览器模式仍沿用仓库里的 `backend/storage`、`backend/archives` 和根目录 `.env`。

生产静态服务器会显式把 `.mjs` / `.wasm` 注册为浏览器可执行 MIME，确保 PDF.js module worker 在 Windows 安装版中正常加载。

执行 `npm run build:backend` 后，可用 `npm run smoke:backend` 检查冻结后端的健康检查、模型 profile、本地仓库、PDF 上传/文本/Range 与删除接口。推送 `v*` 标签会在 GitHub Actions 中构建 Windows 与 Linux 产物、运行该冒烟测试，并创建对应 Release。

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
- 后端仅绑定回环地址，不暴露到局域网（浏览器模式 `127.0.0.1:8000`，桌面版 `127.0.0.1:43127` 或其后的空闲端口）；CORS 仅放行 `http://localhost:5173` 与 `http://127.0.0.1:5173`。桌面安装版的界面与 API 同源，无需额外 CORS 来源。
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
- **多对话 Tab**：同一文档下可开多条互相独立的对话 tab（`ChatTabs`），各自独立的历史与上下文；新建 / 关闭 / 重命名，持久化到 `lv:chat`
- **MinerU 全文**：`full` 模式优先使用 MinerU 解析出的 Markdown（保留 LaTeX 公式与结构），并剔除 References 章节省 token，缺失时回落到 PyMuPDF 文本
- **Codex / Responses API**：profile 可走 Responses API，带 reasoning-effort / summary 控制；流式思考摘要以可折叠的「思考过程」块展示
- **重新生成 / 编辑重发**：可重生成任意 assistant 回复，或修改某条历史 user 消息后重发；上下文用量条按模型窗口估算 prompt token
- **公式源码内联**：点击渲染后的公式即可就地展开其 LaTeX 源
- **图片保留轮数**：可设置图片在上下文中保留几轮，超过后自动替换为文字占位（省 token）
- **对话归档**：一键「归档」把当前 thread 发给 LLM，生成一份详尽的 Markdown 复盘笔记；浏览器源码模式落盘到 `backend/archives/`，桌面版落盘到系统用户数据目录
- **本地代码上下文**：通过合并后的「+」附加菜单，把本地仓库和/或散落文件作为对话上下文——目录树可折叠、支持整目录勾选，多个来源可并存（多 slot），带 token 估算与开关（占位模式）
- **悬浮对照窗**：把任意 assistant 回答弹出为可拖拽、可缩放的悬浮卡片（实时读取消息，消息被删自动关闭），免去来回滚动即可并排对照多个回答
- **后端安全**：仅绑定回环地址、CORS 仅放行 `localhost:5173 / 127.0.0.1:5173`、`api_key` 不落盘 / 不进日志（仅记录 `base_url` 主机名 + `model` 名）

## 功能时间线

- **2026-06-16** — 悬浮对照窗（弹出回答并排比较）；多 slot 仓库/文件上下文 + 合并的「+」附加菜单；仓库选择器支持目录树折叠与整目录勾选。
- **2026-06-09** — 支持把本地代码仓库作为对话上下文。
- **2026-06-08** — 点击公式就地展开 LaTeX 源。
- **2026-06-04** — 一键把对话归档为 AI 撰写的 Markdown 复盘笔记。
- **2026-06-03** — 消息重新生成 / 编辑重发；上下文用量条。
- **2026-06-01** — 划词「翻译」结果不再进入后续对话上下文。
- **2026-05-31** — 图片按轮数保留控制；「发送到对话」把摘录粘贴进输入框。
- **2026-05-30** — 图像输入打通两条 LLM 路径 + UI 刷新；顶栏可展开模型选择器；单 profile 容纳多模型并支持快速调 reasoning-effort。
- **2026-05-29** — Codex（Responses API）profile 支持；英文 README 提升为主入口。
- **2026-05-28** — 初始 MVP：上传 / 阅读 / 划词 / 流式对话 / 多模型切换 / 可换布局 / 主题，外加 Markdown 阅读视图（TOC + 源码导航）、多对话 tab 与 MinerU 全文解析。

## 已知限制

- 双栏论文文本顺序依赖 PyMuPDF 默认行为，复杂版式可能错行。
- PDF.js 文本层对部分公式 / 字形（缺 ToUnicode CMap）映射不全，划词时会显示「选区不可识别」。
- `full` 模式按字符长度估算 token（`len // 4`），上限触发后用 `current_page ± 2` 页窗口回落，可能丢失精度。

## 路线图（MVP 之外的非目标）

- ChromaDB RAG（替换 `full` 模式的字符截断实现）
- 截图询问（一键「框选发送到对话」；手动附加图片已实现）
- Marker / Nougat 双栏与公式增强
- 缩略图侧栏
- macOS 打包与代码签名

详见 `.kiro/specs/literature-viewer/` 下的需求、设计与任务文档。
