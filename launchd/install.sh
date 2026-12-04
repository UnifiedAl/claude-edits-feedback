#!/bin/zsh
# Installs (or reinstalls) the login agent that keeps Claude Edits Feedback running. No sudo needed.
#   launchd/install.sh            install + start now
#   launchd/install.sh --remove   stop + uninstall (the .command file still works on its own)
set -e
LABEL=com.claude-edits-feedback.server
SRC="$(cd "$(dirname "$0")" && pwd)/$LABEL.plist"
DST="$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
if [ "$1" = "--remove" ]; then rm -f "$DST"; echo "Removed $LABEL"; exit 0; fi
mkdir -p "$HOME/Library/LaunchAgents"
cp "$SRC" "$DST"
plutil -lint "$DST" >/dev/null
launchctl bootstrap "gui/$UID" "$DST"
echo "Installed $DST"
launchctl print "gui/$UID/$LABEL" | grep -E "state|pid|last exit" | head -5
