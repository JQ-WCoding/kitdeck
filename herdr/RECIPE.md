# kitdeck

A Herdr layout for repos that use the [devkit](https://github.com/JQ-WCoding/devkit) Claude Code plugin. It does not set anything up by itself and shows no one's setup: it reads the repo's own router doc (`CLAUDE.md`), `docs/rules` and `.devkit/` records, links the rule docs to each other by path (what links here, what it links to) and uses devkit's skills as they are, so you can see where a repo stands next to the Claude Code sessions working in it.

![kitdeck](preview.png)

## What you see

Left to right over a navy gradient (`themes/kitdeck-navy.json`), each region a rounded card (radius 11, 1px `border`, 8px gaps):

- **Sidebar** (268px, `kitdeck-side`): Herdr's Spaces and Agents lists. Its top-left button hides it like Cmd+B (the layout option Sidebar button: Fold to rail keeps a narrow rail instead); the tab bar's button brings it back. Under a space whose repo uses devkit, one dim line: `세팅 2/2 · 이번 주 작업 3 · ▲1` (required setup done, tasks touched this week, services up).
- **Terminal** (`kitdeck-tabs` tab bar, then the terminals): the tab bar has a **devkit** button that shows or hides the panel. Under the terminal a 26px status bar (`kitdeck-status`): what the focused Claude session is doing and which devkit skill it runs, how many other sessions work or wait, the plan limits (`Claude 5H 24% ↻2h10m 7D 41% …  Codex 7D 14% ↻6d3h`, green under 60%, yellow, red from 85%) and `devkit 0.20.2 · 연동 켜짐`.
- **Panel** (`kitdeck`, about 420px, drag its left edge; ⌥⌘B folds it): the focused terminal's repo. Header: repo name, path, chips (branch, setup score, tasks this week, worktrees, servers up). Six icon tabs over a filter box, a list, and a preview under it:
  - Overview: what is running and what needs a look.
  - Rules: the router doc and `docs/rules` as a tree from the router, each with how Claude loads it (always, on demand, not linked); the preview lists backlinks and links as chips and renders the doc; **전체 보기** opens it in a large popup.
  - Skills: devkit's and the repo's own skills; **세션에 입력** types the command into the repo's Claude Code or Codex session without Enter, in that agent's notation (`/devkit:<name>` or `$devkit:<name>`).
  - Work records: each `.devkit/work` task as a record (what ran, verdict, commit), with archive and empty-archive (two clicks each).
  - Run: each checkout (main and worktrees) with its run-app servers and live logs.
  - Setup: the required setup (router doc, docs/rules, devkit itself) and what each skill makes on first use.

## How it behaves

- The panel follows the focused terminal's folder and refreshes about every 4 s; a project opens on Setup while required setup is missing, else Overview, then keeps the tab last picked there.
- Agent status (Herdr's): working, blocked (waits for you), done, idle; the status bar shows it with the devkit skill name from devkit's hook (`~/.local/state/kitdeck/status/<terminal>.json`).
- Buttons that act run Claude Code (or devkit's plugin commands) in a popup window over the terminals: `/devkit:setup`, `/devkit:run-app up|down`, install or update devkit.

## Built from

- `layouts/kitdeck.json`: root row: sidebar column (`kitdeck-side` top, spaces and agents cards) and a row (`kitdeck-split`) of the terminal card (`kitdeck-tabs`, tab block, `kitdeck-status`) and the panel card (`kitdeck-card`, mod `kitdeck`). Theme `kitdeck-navy`. Copy `themes/` too.
- `keys.json`: `layout:kitdeck` → `cmd-alt-b` = `layout.toggle {id: "kitdeck-card"}` (use `ctrl-alt-b` on Windows: Win+Alt+B is Windows 11's HDR toggle).
- Mods call `exec` and `hc`, `readTextFile`, `openOverlay`, `run` (`tab.new`, `pane.focus`, `terminal.paste`, `layout.toggle`), `notify`.
- **Programs it runs:** the kitdeck CLI (`kitdeck --json -C <repo>`, `--plugin`, `--archive`, `--purge-archive`, `--limits` every 2 min), `git` (through the CLI), `codex app-server` (through `--limits`, only when Codex is installed: one `account/rateLimits/read`, then it is stopped), `claude` (in popups), `curl` or `gh` (only when you press **kitdeck CLI 받기**).
- **Network and downloads:** when the CLI is missing, the panel offers **kitdeck CLI 받기**: it downloads `releases/latest/download/kitdeck-<target>` from github.com/JQ-WCoding/kitdeck into `<Herdr folder>/bin/` and runs it. Nothing else reaches the network.
- **Plan limits:** Claude Code passes `rate_limits` (5H, 7D; no per-model buckets) only to a status line command, so the installer sets `statusLine` to `kitdeck --statusline` when none is set; it writes them to `~/.local/state/kitdeck/limits/claude.json`. With another status line, Claude's limits show as `Claude 한도 –`. Codex's come from Codex itself, per limit (a model-specific limit shows with its model).
- **Files outside its folder:** it reads the focused repo (CLAUDE.md, docs/rules, .devkit), `~/.claude/plugins` (devkit's skills) and `~/.local/state/kitdeck`; the only repo writes are archive and empty archive under `.devkit/`.
- `kitdeck-side` and `kitdeck-tabs` are adapted from Herdr's shipped `sheet-side` and `sheet-tabs` (Apache-2.0).

## Watch out

- Without the CLI the panel shows only the download card; the sidebar lines and the status bar's devkit version stay empty until it is there (a cargo install at `~/.cargo/bin/kitdeck` is used first).
- Needs Claude Code and the devkit plugin (0.20.0+, 0.20.2+ for the skill name in the status bar); the panel's Setup tab offers to install or update devkit.
- Windows builds exist but have not been tried on a Windows machine yet. With Herdr's WSL terminals the repo paths are Linux paths, which the Windows CLI may not read.

## Done when

- `herdr-app check` passes for `kitdeck`, `kitdeck-side`, `kitdeck-tabs` and `kitdeck-status`, and `herdr-app status` lists no errors after `layout.switch {name: "kitdeck"}`.
- With a terminal in a devkit repo, the panel shows the repo name and the Rules tab lists `CLAUDE.md` with the docs it links.
- Without the CLI, **kitdeck CLI 받기** puts `kitdeck` in `<Herdr folder>/bin/` and the panel fills in.
