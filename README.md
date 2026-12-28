# kitdeck

A [Herdr](https://herdr.dev) layout and mods for repos that use the [devkit](https://github.com/JQ-WCoding/devkit) Claude Code plugin. Next to your Claude Code sessions it shows where the focused repo stands: its rules, skills, work records, running servers and setup.

![kitdeck in Herdr: a terminal on the left, the devkit panel on the right](herdr/screenshot.png)

*A sample repo (`demo-shop`): the panel follows the focused terminal's folder.*

## Desktop app (preview)

`app/` is kitdeck as its own desktop app (Electron), which is to replace the Herdr layout; both work side by side for now. One window holds:

- **Sidebar**: your project folders, and under each its sessions with what each agent is doing (working, needs you, idle) and the devkit skill it runs. Start **Claude** or **Codex** in a project from its row.
- **Terminals**: tabs and split panes (xterm.js on node-pty). Korean and other IME input compose normally.
- **devkit panel** (right): the same tabs as the Herdr panel; a skill's **세션에 입력** pastes it into the repo's Claude Code or Codex session without Enter, as `/devkit:<name>` or `$devkit:<name>`.
- **파일** (a tab of that panel): the project's folders and files, with a preview and a search by file name. Right-click a folder to open it in Finder (Explorer on Windows), or a file to show it there. ⌘+click (Ctrl+click) and Shift+click select several; the right-click menu or ⌘⌫ (Delete) moves them to the trash after asking. It follows the focused terminal; click a project's name in the sidebar to read that project's files without a terminal there.
- **Previews** (on every tab of that panel): Markdown, HTML, SVG, images, PDF and CSV/TSV are shown in their format, code with syntax colours; 보기/소스 switches to the source. An HTML file runs no scripts and loads nothing from outside until you press 스크립트 허용, and even then in a frame that cannot reach the app. 탭으로 열기 (or a double click in 파일) opens the file as a tab next to the terminals, 옆에 열기 beside the focused one; file tabs drag and split like terminal tabs. Drag the line between the list and the preview to resize them, double-click it to reset.
- **Status bar**: the focused session's activity and the Claude and Codex plan limits.
- **DB 연결**: add, test and remove the Oracle/PostgreSQL connections of `kitdeck db` (below) with a form; the password goes to the OS keychain.

Install: download `kitdeck-app-macos-arm64.dmg` (Apple silicon), `kitdeck-app-macos-x64.dmg` or `kitdeck-app-windows-x64-setup.exe` from the [latest release](https://github.com/JQ-WCoding/kitdeck/releases/latest). The builds are not signed yet: on macOS right-click the app and choose Open the first time; on Windows choose More info > Run anyway. The app carries its own kitdeck CLI.

| | macOS | Windows |
|---|---|---|
| New tab / add project | ⌘T / ⌘N | Ctrl+Shift+T / Ctrl+Shift+N |
| Split right / down (or drag a tab onto a terminal) | ⌘D / ⇧⌘D | Ctrl+Shift+O / Ctrl+Shift+E |
| Previous / next session (split panes too) | ⌘[ / ⌘] | Ctrl+Shift+[ / Ctrl+Shift+] |
| Close pane | ⌘W | Ctrl+Shift+W |
| Sidebar / devkit panel | ⌘B / ⌥⌘B | Ctrl+Shift+B / Ctrl+Alt+B |
| DB connections | ⇧⌘E | Ctrl+Shift+K |
| Copy / paste | ⌘C / ⌘V | Ctrl+Shift+C / Ctrl+Shift+V |
| Find / clear the screen | ⌘F / ⌘K | Ctrl+Shift+F / Ctrl+Shift+L |
| Terminal font bigger / smaller / default | ⌘= / ⌘- / ⌘0 | Ctrl+= / Ctrl+- / Ctrl+0 |
| Newline in Claude or Codex | Shift+Enter | Shift+Enter |
| Delete to line start / start / end of line | ⌘⌫ / ⌘← / ⌘→ | |
| Word left / right | ⌥← / ⌥→ | |

On Windows plain Ctrl+C, D and W stay with the shell. Codex starts as `codex --no-daemon`: with Codex's shared background server its hooks run outside the pane, and the sidebar could not tell which session is which. When the app starts again it reopens the tabs, splits and files you had open, each terminal as a new shell in the folder it was in; a Claude Code session is resumed where its conversation was (macOS and Linux). Nothing else that ran in them, Codex included, is started again, so closing the window, or a pane, tab or popup with a running Claude or Codex session, asks first, and there is no reload shortcut. If the terminal process crashes, each terminal says so and Enter opens a new shell in it. Links open in the browser on ⌘+click (Ctrl+click on Windows), as do file paths that exist (with their default app); a file dropped on a terminal is typed in as its path. Tabs, the sidebar and the panel follow the shell's folder after a `cd` (macOS and Linux). The app notifies you when a session starts waiting or finishes while you are not looking at it; on macOS the dock badge counts the waiting sessions you have not opened yet.

## What it adds

- **devkit panel** (right): Overview, Rules (the router doc and `docs/rules` with backlinks), Skills, Work records (`.devkit/work`), Run (checkouts and their servers with logs: running, starting or stopped, whoever started them, and whether they are on the port `.devkit/runtime.json` gives them) and Setup. Fold it with **⌥⌘B** or the **devkit** button in the tab bar.
- **Sidebar**: Herdr's Spaces and Agents, with each devkit repo's setup score, tasks this week and servers up.
- **Status bar** (under the terminal): what the focused Claude session is doing and which devkit skill it runs, and the plan limits: Claude Code's 5H/7D and each Codex limit, with the time to each reset.
- **Themes**: `kitdeck-navy` (default) and `kitdeck-graphite`.

The panel only reads files, `git` and local ports. Its buttons run Claude Code in a Herdr popup (`/devkit:setup`, `/devkit:run-app`, installing or updating devkit). The only writes to a repo are Archive and Empty archive on the Work records tab, each after a second click. Details: [herdr/RECIPE.md](herdr/RECIPE.md).

## Install

You need [Herdr](https://herdr.dev) (open it once) and [Claude Code](https://claude.com/claude-code). Rust is optional.

macOS and Linux:

```bash
git clone https://github.com/JQ-WCoding/kitdeck.git
cd kitdeck
./install.sh
```

Windows (PowerShell; not yet tried on a Windows machine):

```powershell
git clone https://github.com/JQ-WCoding/kitdeck.git; cd kitdeck
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

The script copies the mods, themes and layout into `~/.config/herdr-app` (`HERDR_APP_HOME` overrides), adds the fold key, installs the devkit plugin when it is missing, sets Claude Code's `statusLine` to `kitdeck --statusline` when none is set (Claude Code hands its plan limits only to a status line command) and switches Herdr to the `kitdeck` layout (switch layouts with **⌘⇧L**), and installs the DB MCP server when Node.js is there (see below).

The panel reads the repo through the `kitdeck` CLI. With Rust (`cargo`) the script builds it; without it, the panel shows **kitdeck CLI 받기**, which downloads the build for your machine from the latest release.

To update, `git pull` and run the script again.

## DB connections for agents

`kitdeck db` lets Claude Code and Codex read your Oracle (12c and later) and PostgreSQL databases. Each person adds their own connections; nothing is shared through the repo.

```bash
kitdeck db setup     # once: installs the MCP server (needs Node.js 18.12+; install.sh runs it)
kitdeck db add       # asks name, kind, host, port, service or database, user, write access, password
kitdeck db list      # connections and where they are registered (JSON, no passwords)
kitdeck db test wms-dev
kitdeck db rm wms-dev
```

- **Password**: kept only in the OS credential store (macOS Keychain, Windows Credential Manager). It is asked without echo, or read from stdin with `--password-stdin`; it never goes on the command line or into a file.
- **Agents**: each connection is registered as the MCP server `kitdeck-db-<name>` in Claude Code (user scope) and Codex, as the command `kitdeck db run <name>`. That reads the password and starts kitdeck's Node server ([db-mcp/server.js](db-mcp/server.js)) with it.
- **Tools**: `list_schemas`, `list_tables` (with comments), `describe_table`, `query`.
- **Read-only by default**: `query` takes one SELECT or WITH statement and runs it in a read-only transaction that is rolled back (at most 1000 rows, 30 s). A connection added with write access (`--write`, or answering y) also gets `execute`, which commits. The database account's own privileges are the real limit: give agents a read-only account where you can.
- **Approval**: the reading tools are marked read-only (`readOnlyHint`), so Codex runs them without asking; `execute` is marked destructive and Codex asks every time (in `codex exec` it is refused).
- **Oracle** connects in Thin mode (host:port/service), so no Instant Client is needed; Oracle 11g and older are not supported.
- Connections live in `~/.config/kitdeck/connections.json` (Windows: `%APPDATA%\kitdeck`), the server in `~/.local/share/kitdeck/db-mcp` (Windows: `%LOCALAPPDATA%\kitdeck\db-mcp`).

## Develop

Edit the files under `herdr/` and run `./install.sh`; Herdr reloads the mods. `herdr-app check herdr/mods/kitdeck` checks a mod and `herdr-app status` lists runtime errors.

```bash
cargo fmt --all --check
cargo clippy -p kitdeck-core -p kitdeck --all-targets -- -D warnings
cargo test
cd db-mcp && npm ci --ignore-scripts && node --test server_test.js   # the DB MCP server
```

Releases are built on request: push a `v*` tag (matching `Cargo.toml`), then run `gh workflow run release.yml -f tag=<tag>`. It builds the CLI for macOS, Linux and Windows and the desktop app, and attaches them to the release.

Desktop app (Node 18.12+; macOS or Windows):

```bash
cargo build -p kitdeck                   # the CLI the app runs in development
cd app && npm ci
KITDECK_CLI=../target/debug/kitdeck npm run dev
npx tsc --noEmit -p tsconfig.json       # type check
npm run dist                             # installer in app/dist (copy the CLI to app/resources/bin first)
```

## License

MIT. `kitdeck-side` and `kitdeck-tabs` are adapted from Herdr's `sheet-side` and `sheet-tabs` mods (Apache-2.0).
