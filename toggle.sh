#!/bin/zsh
# Turn the Claude Edits Feedback server on or off (double-click "Claude Edits Feedback ON-OFF.command").
#   running  → stops it (stays off until you run this again or log in again)
#   stopped  → starts it and opens the app
cd "$(dirname "$0")"
LABEL=com.claude-edits-feedback.server
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
running() { lsof -iTCP:4747 -sTCP:LISTEN >/dev/null 2>&1; }
note() { osascript -e "display notification \"$1\" with title \"Claude Edits Feedback\"" >/dev/null 2>&1; echo "$1"; }

if running; then
  # stop: unload the login agent (otherwise it restarts the server), then make sure nothing is left on the port
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null
  for i in {1..20}; do running || break; sleep 0.25; done
  if running; then kill $(lsof -tiTCP:4747 -sTCP:LISTEN) 2>/dev/null; sleep 0.5; fi
  running && note "Couldn't stop the server" || note "Server OFF"
else
  # start: through the login agent if it's installed, otherwise directly
  if [ -f "$PLIST" ]; then
    launchctl bootstrap "gui/$UID" "$PLIST" 2>/dev/null
    launchctl kickstart "gui/$UID/$LABEL" 2>/dev/null
  else
    nohup ./run-server.sh >> data/server.log 2>&1 &
  fi
  for i in {1..20}; do running && break; sleep 0.25; done
  if running; then
    note "Server ON: http://localhost:4747"
    APP=$(ls -d "$HOME/Applications/Brave Browser Apps.localized/"*Claude\ Edits*.app 2>/dev/null | head -1)
    if [ -n "$NO_OPEN" ]; then :; elif [ -n "$APP" ]; then open -a "$APP"; else open "http://localhost:4747"; fi
  else
    note "Server didn't start: see data/server.log"
  fi
fi
