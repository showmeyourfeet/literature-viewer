# Literature Viewer

**English** · [简体中文](./README_zh.md)

A local paper-reading + AI-chat tool with switchable layouts and switchable models.

> Status: **MVP ready**. The FastAPI backend and React + Vite frontend are fully wired together: upload / browse / text-selection / chat / multi-model switching all run against real APIs. The frontend passes `npm run lint` (i.e. `tsc --noEmit`) with zero errors, and the backend passes `python -m compileall app`.

## Repository structure

```
backend/      FastAPI app (Python 3.10+)
frontend/     React + Vite + Tailwind frontend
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
- The backend binds to `127.0.0.1:8000` by default and is not exposed to the LAN; CORS only allows `http://localhost:5173` and `http://127.0.0.1:5173`.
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
- **Backend security**: default `127.0.0.1:8000`, CORS only allows `localhost:5173 / 127.0.0.1:5173`, `api_key` is never persisted / never logged (only the `base_url` hostname + `model` name are recorded)

## Known limitations

- Two-column paper text order relies on PyMuPDF's default behavior; complex layouts may produce misordered lines.
- The PDF.js text layer maps some formulas / glyphs incompletely (missing ToUnicode CMap), so selection shows "selection unrecognizable".
- `full` mode estimates tokens by character length (`len // 4`); once the limit is hit it falls back to a `current_page ± 2` page window, which may lose precision.

## Roadmap (non-goals beyond the MVP)

- ChromaDB RAG (to replace the character-truncation implementation of `full` mode)
- Screenshot questions (one-click "send region to chat"; manual image attachment already shipped)
- Marker / Nougat two-column and formula enhancements
- Multiple conversation branches per document
- Thumbnail sidebar
- Tauri desktop packaging

See the requirements, design, and task documents under `.kiro/specs/literature-viewer/` for details.
