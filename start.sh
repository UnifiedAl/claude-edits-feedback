#!/bin/zsh
# Backup launcher (double-click "Claude Edits Feedback.command"): makes sure the server runs, then opens the app.
# Normally the login agent (launchd/install.sh) already runs it; this never starts a second copy.
cd "$(dirname "$0")"
LABEL=com.claude-edits-feedback.server
if ! lsof -iTCP:4747 -sTCP:LISTEN >/dev/null 2>&1; then
  if launchctl print "gui/$UID/$LABEL" >/dev/null 2>&1; then
    launchctl kickstart "gui/$UID/$LABEL"
  else
    nohup ./run-server.sh >> data/server.log 2>&1 &
  fi
  for i in 1 2 3 4 5 6 7 8 9 10; do lsof -iTCP:4747 -sTCP:LISTEN >/dev/null 2>&1 && break; sleep 0.3; done
fi
# open the installed Brave app window if there is one, otherwise a browser tab
APP=$(ls -d "$HOME/Applications/Brave Browser Apps.localized/"*Claude\ Edits*.app 2>/dev/null | head -1)
if [ -n "$APP" ]; then open -a "$APP"; else open "http://localhost:4747"; fi
