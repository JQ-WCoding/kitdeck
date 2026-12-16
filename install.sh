#!/bin/sh
# Installs kitdeck into Herdr: the kitdeck CLI (the panel's data), the two Herdr mods,
# the themes and the "kitdeck" layout, and Claude Code's devkit plugin.
# Run again to update; it overwrites the kitdeck mods, themes and layout in Herdr's folder.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
herdr="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

[ -d "$herdr" ] || { echo "Herdr's folder $herdr is missing: install Herdr and open it once."; exit 1; }
echo "1/3 kitdeck CLI"
if command -v cargo >/dev/null 2>&1; then
  cargo install --locked --force --path "$here/cli"
else
  echo "cargo not found: skipped. The kitdeck panel offers to download the CLI (kitdeck CLI 받기)."
fi

echo "2/3 Herdr mods, themes, layout"
mkdir -p "$herdr/mods" "$herdr/themes" "$herdr/layouts"
for mod in kitdeck kitdeck-side kitdeck-tabs kitdeck-status; do
  rm -rf "$herdr/mods/$mod"
  cp -R "$here/herdr/mods/$mod" "$herdr/mods/$mod"
done
cp "$here"/herdr/themes/*.json "$herdr/themes/"
cp "$here/herdr/layouts/kitdeck.json" "$herdr/layouts/"
# Cmd+Alt+B folds the devkit panel in the kitdeck layout (added to keys.json, other keys kept).
python3 -I - "$herdr/keys.json" <<'PY'
import json, os, sys
path = sys.argv[1]
keys = json.load(open(path)) if os.path.exists(path) else {}
keys.setdefault("layout:kitdeck", {})["cmd-alt-b"] = {"command": "layout.toggle", "args": {"id": "kitdeck-card"}}
json.dump(keys, open(path, "w"), indent=2, ensure_ascii=False)
PY

echo "3/3 devkit plugin"
if ! command -v claude >/dev/null 2>&1; then
  echo "Claude Code is missing. After installing it run: claude plugin install devkit --marketplace JQ-WCoding/devkit"
elif claude plugin list 2>/dev/null | grep -q 'devkit@'; then
  echo "devkit is already installed (the panel's Setup tab offers an update when it is old)"
else
  claude plugin install devkit --marketplace JQ-WCoding/devkit
fi

if command -v herdr-app >/dev/null 2>&1; then herdr-app do layout.switch --name kitdeck >/dev/null 2>&1 || true; fi
echo "Done. In Herdr, pick the kitdeck layout with Cmd+Shift+L."
