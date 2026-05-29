#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
RUN_DIR="$ROOT_DIR/.dev"
LOG_DIR="$RUN_DIR/logs"

BACKEND_URL="http://127.0.0.1:8000"
FRONTEND_URL="http://127.0.0.1:5173"

require_cmd() {
  local cmd="$1"
  local hint="$2"

  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing required command: $cmd" >&2
    echo "$hint" >&2
    exit 1
  fi
}

start_service() {
  local name="$1"
  local workdir="$2"
  local pid_file="$3"
  local log_file="$4"
  shift 4

  : >"$log_file"

  setsid bash -c 'cd "$1"; shift; exec "$@"' bash "$workdir" "$@" \
    </dev/null >>"$log_file" 2>&1 &

  local pid=$!
  echo "$pid" >"$pid_file"

  sleep 1
  if ! kill -0 "$pid" >/dev/null 2>&1; then
    echo "Failed to start $name. See log: $log_file" >&2
    exit 1
  fi
}

require_cmd setsid "Install util-linux, or run this project from an environment that provides setsid."
require_cmd uv "Install uv first: https://docs.astral.sh/uv/getting-started/installation/"
require_cmd npm "Install Node.js and npm first: https://nodejs.org/"

if [[ ! -f "$FRONTEND_DIR/package.json" || ! -f "$BACKEND_DIR/pyproject.toml" ]]; then
  echo "Please run this script from the literature-viewer repository." >&2
  exit 1
fi

mkdir -p "$LOG_DIR"

bash "$ROOT_DIR/scripts/stop-dev.sh" --quiet

start_service \
  "backend" \
  "$BACKEND_DIR" \
  "$RUN_DIR/backend.pid" \
  "$LOG_DIR/backend.log" \
  uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

start_service \
  "frontend" \
  "$FRONTEND_DIR" \
  "$RUN_DIR/frontend.pid" \
  "$LOG_DIR/frontend.log" \
  npm run dev -- --host 127.0.0.1 --port 5173 --strictPort

printf 'Frontend: %s\n' "$FRONTEND_URL"
printf 'Backend:  %s\n' "$BACKEND_URL"
