# kitdeck

A desktop workspace for running Claude Code across your repositories, with each repo's [devkit](https://github.com/JQ-WCoding/devkit) state beside the terminal — in the spirit of herdr and Orca, kept small.

- **Sidebar** — your projects with branch, devkit setup score, task count and a stage bar; the selected project lists its worktrees (click: terminal there, ▶: start Claude there)
- **Terminal (center)** — tabs of real shells per project; **▶ Claude** opens your login shell in the project and runs `claude`; sessions keep running while you switch projects
- **devkit panel (right)** — Tasks (stage, latest check/verifier verdicts, open questions, rendered analysis doc), Rules, Worktrees · Run (run-app services and live logs), Setup (what is missing and which devkit skill sets it up)

kitdeck itself never writes to a repo: the panel reads files, runs `git --no-optional-locks` and probes local ports, and the app writes only its own project list. The terminal runs what you type there.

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
| `⌘W` | close the session |
| `⇧⌘]` `⇧⌘[` | next / previous session |
| `⌘B` | show or hide the devkit panel (the corner button widens it; drag its edge to resize) |
| `⌘+` `⌘-` `⌘0` | zoom the whole window in, out, back to 100% (the UI is compact at 100%; the level is remembered) |
| `⌘R` | refresh the panel now (files every 2 s, Git every 15 s, other projects every 30 s) |
| `1`-`4` `↑`/`↓` `/` | panel tabs, move, filter — when the panel has focus |

Tabs: Tasks (each `.devkit/work/<task>` with its stage and run records), Rules (the router tree), Skills (installed devkit skills grouped by workflow step, plus this project's `.claude/skills`; the play button types the command into the project's Claude session, opening one if needed, and leaves arguments and Enter to you), Run (worktrees and run-app services) and Setup (what devkit set up; missing items have a play button for the skill that sets them up). Group headers and rule-tree nodes fold; folds are remembered.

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
