#!/bin/bash
# Generate a named, Dock-pinnable .app bundle from the template.
#   ./make-app.sh "Ops HUD"
# Produces "Ops HUD.app" beside this script. Drag it to the Dock. The bundle is
# a plain folder — it syncs fine through Google Drive; a teammate who receives
# it may need one right-click → Open the first time (Gatekeeper), or run:
#   xattr -cr "Ops HUD.app"
set -euo pipefail

NAME="${1:?usage: make-app.sh \"App Name\"}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SLUG="$(echo "$NAME" | tr '[:upper:] ' '[:lower:]-' | tr -cd 'a-z0-9-')"
DEST="$HERE/$NAME.app"

rm -rf "$DEST"
cp -R "$HERE/AppTemplate.app" "$DEST"
sed -i '' -e "s/__APP_NAME__/$NAME/g" -e "s/__APP_SLUG__/$SLUG/g" "$DEST/Contents/Info.plist"
chmod +x "$DEST/Contents/MacOS/run"
xattr -cr "$DEST" 2>/dev/null || true

echo "created: $DEST"
echo "next: double-click it once, then drag it to the Dock to pin."
