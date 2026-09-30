# Literature Viewer

**English** · [简体中文](./README_zh.md)

A local paper-reading + AI-chat tool with switchable layouts and switchable models.

> Status: **MVP ready**. The FastAPI backend and React + Vite frontend are fully wired together: upload / browse / text-selection / chat / multi-model switching all run against real APIs. The frontend passes `npm run lint` (i.e. `tsc --noEmit`) with zero errors, and the backend passes `python -m compileall app`.

## Desktop app

[v0.0.1](https://github.com/showmeyourfeet/literature-viewer/releases/tag/v0.0.1) is the first
self-contained Electron release. It starts the bundled FastAPI backend on an available loopback
port, waits for the health check, and then opens the existing React interface. End users do not need
to install Python, Node.js, or `uv`.

| Package | Download | Run / install |
| --- | --- | --- |
| Windows x86_64 portable app | [`literature-viewer-x86_64.exe`](https://github.com/showmeyourfeet/literature-viewer/releases/download/v0.0.1/literature-viewer-x86_64.exe) | Run the downloaded executable. |
| Debian/Ubuntu amd64 package | [`literature-viewer-amd64.deb`](https://github.com/showmeyourfeet/literature-viewer/releases/download/v0.0.1/literature-viewer-amd64.deb) | `sudo apt install ./literature-viewer-amd64.deb` |
| Tagged source | [Source code.zip](https://github.com/showmeyourfeet/literature-viewer/archive/refs/tags/v0.0.1.zip) · [Source code.tar.gz](https://github.com/showmeyourfeet/literature-viewer/archive/refs/tags/v0.0.1.tar.gz) | Follow the development and packaging instructions below. |

SHA-256 checksums for the packaged applications:

```text
7A628539206EE41F5490C5C370E439951A5AF701F20EC4D7C743162C44034836  literature-viewer-x86_64.exe
BD490FBB626761EAA7089521811EC2DC82B5C376F86631470228944239738B1B  literature-viewer-amd64.deb
```

The Windows executable is not code-signed. Windows SmartScreen may therefore show a warning on the
first launch; review the publisher information before choosing **More info → Run anyway**.

Desktop data is kept outside the installation directory. PDFs and parse caches live under the
Electron user-data directory, conversation archives live in its `archives` folder, and saved model
profiles live in its `.env` file. The browser development workflow and its repository-local storage
remain supported.

To run or package the desktop app from source, see [Electron desktop app](#electron-desktop-app) below.

## Repository structure

```
backend/      FastAPI app (Python 3.10+)
frontend/     React + Vite + Tailwind frontend
electron/     Electron main process, preload, and PyInstaller configuration
scripts/      One-shot start / stop scripts (dev.sh / stop-dev.sh)
.kiro/specs/  Requirements / design / task documents
references/   Early blueprint and reference implementation
```

## Development commands

Conventional ports: backend `127.0.0.1:8000`, frontend `127.0.0.1:5173`.

### Install

Prerequisites: [`uv`](https://docs.astral.sh/uv/) (Python env manager), Node.js + `npm`, and `setsid` (from `util-linux`, used by the start script).

If `uv` is missing: `pipx install uv`, or see the [installation guide](https://docs.astral.sh/uv/getting-started/installation/).

Install dependencies for both sides (run once, and again after dependencies change):

```bash
cd backend && uv sync          # create .venv and install backend deps
cd ../frontend && npm install  # install frontend deps
```

`backend/pyproject.toml` is the single source of truth for Python dependencies (`backend/.python-version` pins 3.11; `requirements.txt` mirrors them for the `pip` path if you prefer it).

### Start

Use the bundled script to launch backend and frontend together in the background (logs go to `.dev/logs/`):

```bash
./scripts/dev.sh        # start backend + frontend
./scripts/stop-dev.sh   # stop services launched by the script
```

Then open `http://127.0.0.1:5173/`. Health check: `curl http://127.0.0.1:8000/api/health` should return `{"ok": true}`.

## Electron desktop app

The desktop app keeps the existing React frontend and FastAPI backend. Electron starts an isolated backend in development; for releases, PyInstaller freezes the backend and its Python runtime into an executable, so end users do not need Python, Node.js, or `uv`.

Install and start desktop development from the repository root:

```bash
npm install
npm --prefix frontend install
npm run electron:dev
```

Build a complete package for the current operating system:

```bash
npm run electron:dist       # default package for the current platform
npm run electron:dist:win   # Windows NSIS installer
npm run electron:dist:linux # Linux AppImage
```

Artifacts are written to `release/`. `electron:pack` creates an unpacked application for quick validation. PyInstaller cannot freeze the Python backend across operating systems, so build the Windows installer on Windows and the Linux AppImage on Linux.

When invoking Windows tooling directly in a repository under `\\wsl.localhost\...`, map the UNC path to a temporary drive first because `cmd.exe` cannot use a UNC working directory:

```bat
pushd \\wsl.localhost\Ubuntu-24.04\home\beta\projs\sws\literature-viewer
npm run electron:dist:win
popd
```

Chromium cannot reliably launch child processes from a `\\wsl.localhost\...` network path. Do not run the application directly from `release/win-unpacked/` there; use the NSIS installer or copy the unpacked directory to a local Windows drive first.

The desktop backend only listens on `127.0.0.1`, preferring port `43127` and automatically trying subsequent ports on conflict. PDFs, parse caches, archives, the model `.env`, and backend logs live in Electron's system user-data directory; open it from “File → Open application data directory”. Browser/source development continues to use `backend/storage`, `backend/archives`, and the repository-root `.env`.

The production static server explicitly registers executable MIME types for `.mjs` and `.wasm`, allowing the PDF.js module worker to load correctly in packaged Windows builds.

After `npm run build:backend`, `npm run smoke:backend` exercises the frozen backend's health, model-profile, local-repository, PDF upload/text/range, and delete endpoints. Pushing a `v*` tag runs the Windows and Linux builds plus this smoke test in GitHub Actions and creates the matching GitHub Release.

### Local model configuration

You can put model profiles in the repository-root `.env` (`backend/.env` is also supported). The backend reads `.env` on startup, and the frontend syncs automatically when opened; if you already have other profiles, it won't force a switch.

When you save a profile from the frontend, it is also written back to `LV_LLM_PROFILES_JSON` in `.env`. A profile with the same name (case-insensitive, trimmed) overwrites the existing one, otherwise it is appended; switching the current model syncs `LV_LLM_ACTIVE_PROFILE_ID`.

Create a `.env` in the repository root. The simplest single-profile starter variables:

```bash
LV_LLM_NAME=DeepSeek
LV_LLM_BASE_URL=https://api.deepseek.com/v1
LV_LLM_API_KEY=sk-your-api-key
LV_LLM_MODEL=deepseek-chat
LV_LLM_TEMPERATURE=0.3
# LV_LLM_MAX_TOKENS=4096
# LV_LLM_EXTRA_HEADERS={"X-Custom-Header":"value"}
```

`OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL` are also supported.

After the frontend writes back, it produces multi-profile variables:

```bash
LV_LLM_PROFILES_JSON=[{"id":"env-deepseek","name":"DeepSeek","base_url":"https://api.deepseek.com/v1","api_key":"sk-your-api-key","model":"deepseek-chat","temperature":0.3,"max_tokens":null,"extra_headers":null}]
LV_LLM_ACTIVE_PROFILE_ID=env-deepseek
```

## Security & positioning notes

- This is a **tool for local use**, not intended for multi-user deployment.
- The backend binds to loopback only and is not exposed to the LAN (browser mode `127.0.0.1:8000`, desktop app `127.0.0.1:43127` or the next free port); CORS only allows `http://localhost:5173` and `http://127.0.0.1:5173`. The packaged desktop app serves the UI from the same origin as the API, so it needs no extra CORS origin.
- The LLM `api_key` can live in a local `.env`; the frontend syncs it to the browser's `localStorage["lv:settings"]` so the local page can make requests. The backend discards `cfg` immediately after `/api/models/test` and `/api/chat/*` calls finish, and logs only the `base_url` hostname + `model` name.

## Implemented

- **Document management**: upload / list / switch / delete (backend persistence + frontend `sonner` toasts; oversized / non-PDF files also get toast prompts)
- **PDF reading**: real rendering based on `react-pdf` with a selectable text layer; previous / next page, page jump (out-of-range rejected), zoom 25%–400%, Fit Width / Fit Page
- **Selection popover**: explain / translate / summarize (SSE streaming) + copy + send to chat; empty selection or unrecognizable characters → "selection unrecognizable" toast; close with `Esc` or by clicking outside
- **Chat**: streaming SSE + Markdown + LaTeX (KaTeX) + code highlighting (`prism-react-renderer`) + `Ctrl/Cmd+Enter` to send + `Shift+Enter` for newline + "Stop" during streaming triggers `AbortController`
- **Image input**: attach images to a chat message via the picker or by pasting from the clipboard (thumbnail strip with per-image removal, up to 6 images / 10MB each). Images flow through both the OpenAI-compatible path (multimodal `content` array) and the Codex / Responses API path (`input_image`); requires a vision-capable model on the active profile
- **Context modes**: `none / current page / selection / full text`; the backend truncates by a character budget and, when over the limit, falls back to a `current_page ± 2` page window with `warning="truncated"`
- **Multi-LLM profiles**: add / edit / delete, one-click presets (OpenAI → DeepSeek → Ollama → SiliconFlow → Together), test connection (1-token probe + latency readout), one-click switch in the top bar
- **Layout**: left/right, top/bottom, swap, drag to resize, reset, persisted to `lv:layout`
- **Themes**: 6 built-in themes (Paper / Solarized Light / Sepia / Solarized Dark / Slate / Nord) + persistence
- **Shortcuts**: `Ctrl/Cmd+\`, `Ctrl/Cmd+Shift+X`, `Ctrl/Cmd+,`, `Ctrl/Cmd+O`, `Esc`
- **Multi-thread conversations**: multiple independent chat tabs per document (`ChatTabs`), each with its own history and context; new / close / rename, persisted to `lv:chat`
- **MinerU full text**: `full` mode prefers MinerU-parsed Markdown (keeps LaTeX formulas + structure) and strips References sections to save tokens, falling back to PyMuPDF text
- **Codex / Responses API**: profiles can target the Responses API with reasoning-effort / summary controls; streamed reasoning is shown as a collapsible "thinking" block
- **Regenerate / edit & resend**: regenerate any assistant reply, or edit a past user message and resend; a context-usage meter estimates prompt tokens against the model window
- **Inline formula source**: click a rendered formula to expand its LaTeX source in place
- **Image retention turns**: choose how many turns images stay in context before being replaced by a text placeholder (saves tokens)
- **Conversation archive**: one-click "archive" sends the current thread to the LLM to generate a thorough Markdown review note; browser/source mode saves it under `backend/archives/`, while the desktop app uses the system user-data directory
- **Local code context**: attach local repositories and/or individual files as chat context through a merged "+" attach menu — collapsible directory tree with folder-level select, multiple coexisting sources (multi-slot), token estimate, and an on/off toggle (placeholder mode)
- **Pop-out compare**: pop any assistant answer into a draggable, resizable floating card (reads the message live, auto-closes if the message is deleted) to compare answers side by side without scrolling back and forth
- **Backend security**: loopback-only binding, CORS only allows `localhost:5173 / 127.0.0.1:5173`, and `api_key` is never persisted / never logged (only the `base_url` hostname + `model` name are recorded)
- **Electron desktop app**: bundled cross-platform backend, automatic lifecycle/health management, loopback port `43127` with automatic fallback, writable per-user data directories, native file/folder pickers, sandboxed preload bridge, and external-link isolation

## Feature timeline

- **2026-06-16** — Pop-out floating cards for side-by-side answer comparison; multi-slot repo/file context with a merged "+" attach menu; collapsible directory tree with folder-level selection in the repo picker.
- **2026-06-09** — Attach a local code repository as chat context.
- **2026-06-08** — Click a formula to expand its LaTeX source inline.
- **2026-06-04** — One-click archive of a conversation into an AI-written Markdown review note.
- **2026-06-03** — Message regenerate / edit-and-resend; context-usage meter.
- **2026-06-01** — Translate quick-action kept out of the ongoing chat context.
- **2026-05-31** — Image retention-by-turns control; "send to chat" pastes the excerpt into the input box.
- **2026-05-30** — Image input wired across both LLM paths + UI refresh; expandable top-bar model picker; one profile holds many models with quick reasoning-effort control.
- **2026-05-29** — Codex (Responses API) profile support; English README promoted to the main entry.
- **2026-05-28** — Initial MVP: upload / read / text-selection / streaming chat / multi-model switching / switchable layouts / themes, plus the Markdown reader view (TOC + source navigation), multi-thread conversations, and MinerU full-text parsing.

## Known limitations

- Two-column paper text order relies on PyMuPDF's default behavior; complex layouts may produce misordered lines.
- The PDF.js text layer maps some formulas / glyphs incompletely (missing ToUnicode CMap), so selection shows "selection unrecognizable".
- `full` mode estimates tokens by character length (`len // 4`); once the limit is hit it falls back to a `current_page ± 2` page window, which may lose precision.

## Roadmap (non-goals beyond the MVP)

- ChromaDB RAG (to replace the character-truncation implementation of `full` mode)
- Screenshot questions (one-click "send region to chat"; manual image attachment already shipped)
- Marker / Nougat two-column and formula enhancements
- Thumbnail sidebar
- macOS packaging and code signing

See the requirements, design, and task documents under `.kiro/specs/literature-viewer/` for details.
