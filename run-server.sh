#!/bin/zsh
# Started by launchd at login (launchd/com.claude-edits-feedback.server.plist) and by start.sh.
# Never starts a second copy: if something already listens on the port, exit 0 (launchd then leaves it alone).
cd "$(dirname "$0")"
PORT="${PORT:-4747}"
if /usr/sbin/lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  echo "[$(date '+%F %T')] run-server: port $PORT already in use, not starting a second copy"
  exit 0
fi
NODE="$(command -v node || echo /usr/local/bin/node)"
[ -x "$NODE" ] || NODE=/opt/homebrew/bin/node
exec "$NODE" server.js
