# kitdeck

A desktop workspace for running Claude Code across your repositories, with each repo's [devkit](https://github.com/JQ-WCoding/devkit) state beside the terminal — in the spirit of herdr and Orca, kept small.

- **Sidebar** — your projects with devkit setup score, task count and a stage bar; the selected project lists its sessions and what each is doing (the devkit skill or agent, "needs you", idle), like herdr's agents list; click one to show it. Start Claude in a worktree from the Run tab
- **Terminal (center)** — tabs of real shells per project; **▶ Claude** opens your login shell in the project and runs `claude`; sessions keep running while you switch projects
- **devkit panel (right)** — Overview (what is happening and what needs a look), Rules, Skills, Analyses (records devkit:analyze left, with stage and verdicts), Run (worktrees, run-app services and live logs), Setup (what is missing and which devkit skill sets it up)

The panel only reads: files, `git --no-optional-locks` and local ports. When the devkit plugin is missing or older than 0.20.0, the Setup tab's button becomes **Install devkit** / **Update devkit**: it runs Claude Code's own `claude plugin install devkit --marketplace JQ-WCoding/devkit` (or `claude plugin marketplace update devkit; claude plugin update devkit@devkit`) in a popup where you can watch it; kitdeck never installs anything by itself. The one write to a repo is Archive on the Analyses tab, which moves `.devkit/work/<task>` to `.devkit/archive/<task>` after a second click (move it back by hand to restore). Each tab has at most one action button: Setup runs `/devkit:setup` (or installs devkit, above), Run starts the app or, when it is up, stops it (`/devkit:run-app up|down`), Analyses archives finished analyses. Setup and Run run `claude '<command>'` in a popup over the terminal, so the session you work in is left alone and no tab piles up. The popup closes 3 s after the run ends (devkit's status goes from working to idle; a shell command exits after it succeeded) and stays open while it waits for you or when FAIL is on screen; ✕ ends it, **Move to tab** keeps it. Without devkit 0.20.0 status the popup stays until you close it. A skill's preview has one button that types its command into your Claude session without pressing Enter. The app also saves its project list.

The Rules tree marks each doc by how Claude Code gets it: **always** (CLAUDE.md and its `@path` imports, loaded at session start), **on demand** (a plain markdown link; Claude opens it only when the task calls for it) and **unlinked** (nothing loaded points to it, so it is likely never read).

The UI is English by default and Korean when the system language is Korean; the palette menu can pin either. Themes: Graphite and Ink (dark), Graphite Light and Paper (light), or Match system. The sidebar collapses to a rail of project initials (its header button, or drag it narrow) and hides with Cmd+B. When a pane gets too narrow for its labels, its buttons and tabs show icons only.

**Session status.** With devkit 0.20.0 or later, each terminal tab shows what its Claude session is doing: the devkit skill or agent it runs, or "needs you" when it waits for input. The bar under the terminal says the same for the active tab and counts other sessions that work or wait, and the sidebar shows a pulsing dot per busy session. kitdeck gives each terminal `KITDECK_SESSION` and `KITDECK_STATUS_DIR` (the app's own data folder); devkit's hook writes a small JSON file there. Without devkit nothing is shown.

When a terminal session exits (Claude quit, or `exit` in a shell) its tab closes and, if it was the last one, the empty view offers Claude and Shell again; a session that dies within 3 s stays open so its error can be read.

An analysis's stage follows devkit's one rule (`skills/check/scripts/task_status.py`; kitdeck runs the same cases from `core/tests/task_status_cases.json`, a copy of devkit's file): analyzed → approved → checked → tried (a hands-on check by Claude or you; 👤 when you did it) → verified → **done**, when the newest verifier passed (or passed with items left, shown as "left N") and nothing was recorded after it. A task that stops early just shows how far it got. "Verify again" means something was recorded after the last verifier run. `run-app up` records (`up`, or older `runtime` records with `started_at`) say the app started and do not count as a check. The preview's step strip shows which skill left which record and lists the rows left to check.

**Korean input.** WebKit's macOS Korean IME edits a syllable in place without composition events, which stock xterm.js drops (xterm.js #6284). Like herdr's marked text, kitdeck holds the syllable being typed, underlines it at the cursor, and sends the program only finished syllables (`ui/hangul.js`).

Built with [Tauri 2](https://tauri.app) (Rust + the OS web view) and xterm.js. macOS and Windows (PowerShell).

## Install

Release builds are not published yet. Build from source (Rust stable, Node 18+):

```bash
npm install
npm run build          # → target/release/bundle/macos/kitdeck.app (macOS) or the .msi/.exe installer (Windows)
```

## Use

Add a project with **+ 프로젝트 추가 / Add project** or by dropping a folder on the window. A worktree or subfolder is filed under its main repository.

| Key | Action |
|---|---|
| `⌘T` / `Ctrl+T` | new Claude session in the current project |
| `⇧⌘T` | new shell |
| `⌘D` / `⇧⌘D` | split the focused pane right / down with a shell in its folder (Windows `Ctrl+Shift+O` / `Ctrl+Shift+E`) |
| `⌘N` | add a project (Windows `Ctrl+Shift+N`) |
| `⌘W` | close the session |
| `⇧⌘]` `⇧⌘[` | next / previous session |
| `⌘B` | show or hide the project sidebar |
| `⌥⌘B` | show or hide the devkit panel (the corner button widens it; drag its edge to resize) |
| `⌘+` `⌘-` `⌘0` | zoom the whole window in, out, back to 100% (the UI is compact at 100%; the level is remembered) |
| `⌘R` | refresh the panel now (files every 2 s, Git every 15 s, other projects every 30 s) |
| `1`-`4` `↑`/`↓` `/` | panel tabs, move, filter — when the panel has focus |

Tabs: Overview (current branch and worktrees with changes, running services; setup gaps, recent analyses that need a look, unlinked rule docs; the latest runs — each row previews the item it points to, › opens it in its tab), Rules (the router tree), Skills (installed devkit skills grouped by workflow step, plus this project's `.claude/skills`; the preview's button types the command into the project's Claude session, opening one if needed, and leaves arguments and Enter to you), Analyses (each `.devkit/work/<task>`: only `/devkit:analyze` creates these, so this is the analysis record with its stage and run records), Run (worktrees and run-app services) and Setup (what devkit set up; reference only, its one button runs `/devkit:setup`). Group headers and rule-tree nodes fold; folds are remembered.

Splits: drag the edges between the sidebar, the terminal and the panel, and between the panel's list and preview; sizes are remembered and a double-click resets one. Drag the window by its top bar (the empty part of the tab strip and the panel header).

Font: the UI uses the system font (Apple SD Gothic Neo / Segoe UI and Malgun Gothic); Paperlogy (OFL-1.1, `ui/fonts`) can be picked from the palette menu.

Themes: the palette button at the bottom left switches between Graphite (Zed-like slate, default), Ink (Orca / Linear near-black), Phosphor (herdr-like terminal mono) and Midnight (the earlier look). Themes only swap color and shape tokens in `ui/style.css`; the terminal follows them.

The Rules tab draws the docs as the tree Claude reads: from `CLAUDE.md` down the links each doc makes. Docs no router path reaches are listed apart.

The UI is Korean when the system language is Korean, English otherwise. Closing the app ends its sessions.

## Task stages

Derived only from files in the task folder:

| Stage | When |
|---|---|
| analyzing | `analysis.md` or `plan.md` exists |
| approved | `analysis.approved.md` exists (✎ when `analysis.md` differs from it) |
| checked | a `checks` run record exists — shows its verdict |
| verified | a `verifier` run record exists — shows its verdict |
| human ok | a `runtime` or `db` record made `--by user` |
| other | none of the above |

`?n` is the number of unchecked boxes under the analysis doc's *Needs confirmation* heading. Run records are devkit's `devkit.run/1` JSON; anything else is shown as unknown and never sets a stage.

## CLI and Claude skill

`kitdeck` (the `cli` crate) prints the same state as JSON for scripts and Claude:

```bash
cargo install --path cli
kitdeck --json            # repo of the current directory
kitdeck --json -C ~/proj  # another repo
```

This repo is also a Claude Code plugin with one skill, `kitdeck`, that teaches Claude to read that JSON:

```
/plugin marketplace add <path or git url of this repo>
/plugin install kitdeck@kitdeck
```

## Layout

| Path | What |
|---|---|
| `core/` | `kitdeck-core`: the scanner (tests live here) |
| `cli/` | `kitdeck --json` |
| `app/` | Tauri shell: `scan`, `read_text` (files under a project only), project list, folder picker; `pty.rs` terminal sessions |
| `ui/` | the window: plain HTML, CSS and JS; `npm run vendor` copies into `ui/vendor` xterm.js (MIT), the Geist Mono font (OFL-1.1) and the Lucide icons used (ISC). Nothing loads from the network |
| `skills/kitdeck` | Claude skill |

## Develop

```bash
npm run dev                                   # app with live UI reload
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```
