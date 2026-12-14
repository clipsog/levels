#!/bin/bash
# Start Levels (if needed) and open it in Google Chrome.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
NODE_BIN="$(dirname "$(command -v node 2>/dev/null || ls -d "$HOME"/.nvm/versions/node/*/bin/node /opt/homebrew/bin/node /usr/local/bin/node 2>/dev/null | tail -n 1)")"
NPM="$NODE_BIN/npm"
PYTHON="/usr/bin/python3"
CURL="/usr/bin/curl"
OPEN="/usr/bin/open"
SLEEP="/bin/sleep"
CHROME="/Applications/Google Chrome.app"

UI_URL="http://127.0.0.1:5176/"
API_URL="http://127.0.0.1:8787/health"
LOG_DIR="$ROOT/data"
LOG_FILE="$LOG_DIR/launch.log"
SERVER_LOG="$LOG_DIR/server.log"
PID_FILE="$LOG_DIR/server.pid"

mkdir -p "$LOG_DIR"

log() {
  echo "$(/bin/date '+%Y-%m-%d %H:%M:%S') $*" >>"$LOG_FILE"
}

is_up() {
  "$CURL" -sf --max-time 1 "$API_URL" >/dev/null 2>&1 \
    && "$CURL" -sf --max-time 1 "$UI_URL" >/dev/null 2>&1
}

open_chrome() {
  if [ -d "$CHROME" ]; then
    "$OPEN" -na "Google Chrome" --args --new-window "$UI_URL"
  else
    "$OPEN" "$UI_URL"
  fi
  log "opened browser → $UI_URL"
}

log "---- launch ----"
cd "$ROOT"

if [ ! -x "$NPM" ]; then
  log "npm missing: $NPM"
  /usr/bin/osascript -e 'display alert "Levels" message "Node was not found. Install Node, then try again." as critical' >/dev/null 2>&1 || true
  exit 1
fi

if is_up; then
  log "already running"
  open_chrome
  exit 0
fi

if [ ! -d "$ROOT/node_modules" ]; then
  log "installing dependencies…"
  "$NPM" install >>"$LOG_FILE" 2>&1
fi

if [ -f "$PID_FILE" ]; then
  old_pid="$(/bin/cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "${old_pid:-}" ] && ! /bin/kill -0 "$old_pid" 2>/dev/null; then
    /bin/rm -f "$PID_FILE"
    log "cleared stale pid $old_pid"
  fi
fi

if [ ! -f "$PID_FILE" ] || ! /bin/kill -0 "$(/bin/cat "$PID_FILE")" 2>/dev/null; then
  log "starting servers in a detached session…"
  /bin/rm -f "$SERVER_LOG"
  "$PYTHON" - "$ROOT" "$NPM" "$SERVER_LOG" "$PID_FILE" "$NODE_BIN" <<'PY'
import os, subprocess, sys
root, npm, server_log, pid_file, node_bin = sys.argv[1:6]
log = open(server_log, "ab", buffering=0)
env = os.environ.copy()
env["PATH"] = f"{node_bin}:/usr/bin:/bin:/usr/sbin:/sbin"
env["LEVELS_SYNC_MODE"] = "local"
# Start the API and the UI directly. `npm run dev:full` needs concurrently,
# which is not installed, and that is why the last launch failed.
node = f"{node_bin}/node"
vite = f"{root}/node_modules/.bin/vite"
api = subprocess.Popen(
    [node, "--watch", "server/index.mjs"],
    cwd=root,
    stdout=log,
    stderr=subprocess.STDOUT,
    stdin=subprocess.DEVNULL,
    start_new_session=True,
    env=env,
)
ui = subprocess.Popen(
    [vite, "--port", "5176"],
    cwd=root,
    stdout=log,
    stderr=subprocess.STDOUT,
    stdin=subprocess.DEVNULL,
    start_new_session=True,
    env=env,
)
proc = api
with open(pid_file, "w", encoding="utf-8") as f:
    f.write(str(proc.pid))
PY
  log "pid $(/bin/cat "$PID_FILE")"
fi

for i in $(/usr/bin/seq 1 80); do
  if is_up; then
    log "ready after ${i} checks"
    open_chrome
    exit 0
  fi
  "$SLEEP" 0.25
done

log "timed out waiting for servers"
/usr/bin/tail -40 "$SERVER_LOG" >>"$LOG_FILE" 2>&1 || true
/usr/bin/osascript -e 'display alert "Levels" message "Levels did not start. Check levels/data/server.log and launch.log." as critical' >/dev/null 2>&1 || true
exit 1
