#!/bin/sh
# Installs kitdeck into Herdr: the kitdeck CLI (the panel's data), the two Herdr mods,
# the themes and the "kitdeck" layout, Claude Code's devkit plugin, and Claude Code's status line when none is set
# (it caches the plan limits the status bar shows).
# Run again to update; it overwrites the kitdeck mods, themes and layout in Herdr's folder.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
herdr="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

[ -d "$herdr" ] || { echo "Herdr's folder $herdr is missing: install Herdr and open it once."; exit 1; }
echo "1/5 kitdeck CLI"
if command -v cargo >/dev/null 2>&1; then
  cargo install --locked --force --path "$here/cli"
else
  echo "cargo not found: skipped. The kitdeck panel offers to download the CLI (kitdeck CLI 받기)."
fi

echo "2/5 Herdr mods, themes, layout"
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

echo "3/5 devkit plugin"
if ! command -v claude >/dev/null 2>&1; then
  echo "Claude Code is missing. After installing it run: claude plugin install devkit --marketplace JQ-WCoding/devkit"
elif claude plugin list 2>/dev/null | grep -q 'devkit@'; then
  echo "devkit is already installed (the panel's Setup tab offers an update when it is old)"
else
  claude plugin install devkit --marketplace JQ-WCoding/devkit
fi

echo "4/5 Claude Code status line"
# Claude Code passes its plan limits (5H/7D) only to a status line command; kitdeck --statusline caches them for the
# status bar and prints the model and 5H/7D use. An existing statusLine is left alone.
cli="$HOME/.cargo/bin/kitdeck"; [ -x "$cli" ] || cli="$herdr/bin/kitdeck"
python3 -I - "$HOME/.claude/settings.json" "$cli" <<'PY'
import json, os, sys
path, cli = sys.argv[1], sys.argv[2]
settings = json.load(open(path)) if os.path.exists(path) else {}
line = settings.get("statusLine")
if line and "kitdeck" not in json.dumps(line):
    print("statusLine is already set: kept. For Claude's limits in the status bar, set its command to: " + cli + " --statusline")
else:
    settings["statusLine"] = {"type": "command", "command": json.dumps(cli) + " --statusline"}
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(settings, open(path, "w"), indent=2, ensure_ascii=False)
    print("statusLine set in " + path)
PY

if command -v herdr-app >/dev/null 2>&1; then herdr-app do layout.switch --name kitdeck >/dev/null 2>&1 || true; fi
echo "5/5 DB MCP server"
# kitdeck db runs its Oracle/PostgreSQL MCP server on Node (18.12+); connections are added later with kitdeck db add.
if [ ! -x "$cli" ]; then
  echo "kitdeck CLI missing: skipped. After installing it run: kitdeck db setup"
elif "$cli" db setup; then
  echo "Add a DB with: $cli db add"
else
  echo "Skipped. Install Node.js 18.12+ (https://nodejs.org) and run: $cli db setup"
fi

echo "Done. In Herdr, pick the kitdeck layout with Cmd+Shift+L."
