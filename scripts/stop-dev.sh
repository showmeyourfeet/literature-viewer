#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
RUN_DIR="$ROOT_DIR/.dev"

QUIET=0
if [[ "${1:-}" == "--quiet" ]]; then
  QUIET=1
fi

PIDS=()

add_pid() {
  local pid="$1"

  [[ "$pid" =~ ^[0-9]+$ ]] || return 0
  [[ "$pid" -gt 1 ]] || return 0
  [[ "$pid" -ne "$$" ]] || return 0

  if kill -0 "$pid" >/dev/null 2>&1; then
    PIDS+=("$pid")
  fi
}

add_pid_file() {
  local pid_file="$1"

  if [[ -f "$pid_file" ]]; then
    add_pid "$(tr -cd '0-9' <"$pid_file")"
  fi
}

pid_cmdline() {
  local pid="$1"
  tr '\0' ' ' <"/proc/$pid/cmdline" 2>/dev/null || true
}

pid_cwd() {
  local pid="$1"
  readlink "/proc/$pid/cwd" 2>/dev/null || true
}

is_related_pid() {
  local pid="$1"
  local cmd
  local cwd

  cmd="$(pid_cmdline "$pid")"
  cwd="$(pid_cwd "$pid")"

  [[ -n "$cmd" ]] || return 1

  if [[ "$cwd" == "$BACKEND_DIR"* && "$cmd" == *"uvicorn app.main:app"* ]]; then
    return 0
  fi

  if [[ "$cwd" == "$BACKEND_DIR"* && "$cmd" == *"uv run uvicorn"* ]]; then
    return 0
  fi

  if [[ "$cwd" == "$FRONTEND_DIR"* && "$cmd" == *"npm run dev"* ]]; then
    return 0
  fi

  if [[ "$cwd" == "$FRONTEND_DIR"* && "$cmd" == *"vite"* ]]; then
    return 0
  fi

  return 1
}

add_related_processes() {
  local proc
  local pid

  for proc in /proc/[0-9]*; do
    [[ -d "$proc" ]] || continue
    pid="${proc##*/}"

    if is_related_pid "$pid"; then
      add_pid "$pid"
    fi
  done
}

add_port_processes() {
  local port="$1"
  local pids=()
  local pid

  if command -v lsof >/dev/null 2>&1; then
    mapfile -t pids < <(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)
  elif command -v fuser >/dev/null 2>&1; then
    read -r -a pids <<<"$(fuser "${port}/tcp" 2>/dev/null || true)"
  fi

  for pid in "${pids[@]}"; do
    if is_related_pid "$pid"; then
      add_pid "$pid"
    fi
  done
}

unique_pids() {
  [[ "${#PIDS[@]}" -gt 0 ]] || return 0
  printf '%s\n' "${PIDS[@]}" | awk '!seen[$0]++'
}

terminate_pid() {
  local pid="$1"
  local pgid
  local current_pgid

  kill -0 "$pid" >/dev/null 2>&1 || return 0

  pgid="$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d '[:space:]' || true)"
  current_pgid="$(ps -o pgid= -p "$$" 2>/dev/null | tr -d '[:space:]' || true)"

  if [[ -n "$pgid" && "$pgid" == "$pid" && "$pgid" != "$current_pgid" ]]; then
    kill -TERM -- "-$pgid" >/dev/null 2>&1 || true
  else
    kill -TERM "$pid" >/dev/null 2>&1 || true
  fi
}

force_kill_pid() {
  local pid="$1"
  local pgid
  local current_pgid

  kill -0 "$pid" >/dev/null 2>&1 || return 0

  pgid="$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d '[:space:]' || true)"
  current_pgid="$(ps -o pgid= -p "$$" 2>/dev/null | tr -d '[:space:]' || true)"

  if [[ -n "$pgid" && "$pgid" == "$pid" && "$pgid" != "$current_pgid" ]]; then
    kill -KILL -- "-$pgid" >/dev/null 2>&1 || true
  else
    kill -KILL "$pid" >/dev/null 2>&1 || true
  fi
}

add_pid_file "$RUN_DIR/backend.pid"
add_pid_file "$RUN_DIR/frontend.pid"
add_related_processes
add_port_processes 8000
add_port_processes 5173

mapfile -t PIDS < <(unique_pids)

if [[ "${#PIDS[@]}" -eq 0 ]]; then
  rm -f "$RUN_DIR/backend.pid" "$RUN_DIR/frontend.pid"
  if [[ "$QUIET" -eq 0 ]]; then
    echo "No Literature Viewer background services found."
  fi
  exit 0
fi

for pid in "${PIDS[@]}"; do
  terminate_pid "$pid"
done

sleep 1

for pid in "${PIDS[@]}"; do
  force_kill_pid "$pid"
done

rm -f "$RUN_DIR/backend.pid" "$RUN_DIR/frontend.pid"

if [[ "$QUIET" -eq 0 ]]; then
  echo "Stopped Literature Viewer background services."
fi
