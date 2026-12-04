#!/bin/zsh
# Starts Claude Edits Feedback (if not already running) and opens it in the browser.
cd "$(dirname "$0")"
if ! lsof -iTCP:4747 -sTCP:LISTEN >/dev/null 2>&1; then
  nohup node server.js >> data/server.log 2>&1 &
  sleep 1
fi
open "http://localhost:4747"
