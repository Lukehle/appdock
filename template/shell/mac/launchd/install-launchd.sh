#!/bin/bash
# Install (or reinstall) the app as a per-user launchd agent: starts at login,
# restarts on crash. Usage:
#   ./install-launchd.sh            # install + start
#   ./install-launchd.sh --remove   # uninstall
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
APP_ROOT="$(cd "$HERE/../../.." && pwd)"
APP_NAME="$(node -e "console.log(require('$APP_ROOT/lib/config.js').loadConfig('$APP_ROOT').appName)")"
LABEL="local.appdock.$APP_NAME"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/appdock"
NODE_BIN="$(command -v node)"

if [ "${1:-}" = "--remove" ]; then
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  echo "removed $LABEL"
  exit 0
fi

mkdir -p "$HOME/Library/LaunchAgents" "$LOG_DIR"
sed -e "s|__LABEL__|$LABEL|g" \
    -e "s|__NODE__|$NODE_BIN|g" \
    -e "s|__APP_ROOT__|$APP_ROOT|g" \
    -e "s|__LOG_DIR__|$LOG_DIR|g" \
    "$HERE/com.appdock.app.plist" > "$PLIST"

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/$LABEL"

echo "installed $LABEL (logs: $LOG_DIR). Status:"
launchctl print "gui/$(id -u)/$LABEL" | head -5 || true
