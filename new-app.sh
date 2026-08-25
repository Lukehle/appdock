#!/usr/bin/env bash
# Scaffold a new app from the template.
#   ./new-app.sh "Ops HUD" ~/apps/ops-hud
# Copies template/, sets the app name, initializes git, and (on macOS) builds
# the Dock-pinnable .app bundle.
set -euo pipefail

NAME="${1:?usage: new-app.sh \"App Name\" <target-dir>}"
TARGET="${2:?usage: new-app.sh \"App Name\" <target-dir>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SLUG="$(echo "$NAME" | tr '[:upper:] ' '[:lower:]-' | tr -cd 'a-z0-9-')"

[ -e "$TARGET" ] && { echo "refusing: $TARGET already exists"; exit 1; }
mkdir -p "$(dirname "$TARGET")"
cp -R "$HERE/template" "$TARGET"
mkdir -p "$TARGET/gates"
cp "$HERE/gates/check-contrast.mjs" "$TARGET/gates/"

# Name the app in config sample, package.json, and UI title.
sed_i() { if sed --version >/dev/null 2>&1; then sed -i "$@"; else sed -i '' "$@"; fi; }
sed_i "s/appdock-app/$SLUG/g" "$TARGET/config/config.sample.json" "$TARGET/package.json"
sed_i "s/appdock app/$NAME/g" "$TARGET/web/index.html"
sed_i 's|node ../gates/check-contrast.mjs|node gates/check-contrast.mjs|' "$TARGET/package.json"

( cd "$TARGET" && git init -q && git add -A && git -c core.safecrlf=false commit -q -m "chore: scaffold $NAME from appdock template" )

if [ "$(uname)" = "Darwin" ]; then
  ( cd "$TARGET/shell/mac" && ./make-app.sh "$NAME" )
fi

echo "created: $TARGET"
echo "next:    cd \"$TARGET\" && npm test    (27 tests should pass before you write a line)"
