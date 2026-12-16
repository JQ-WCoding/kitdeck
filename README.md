# kitdeck

A Herdr plugin (layout and mods) for repos that use [devkit](https://github.com/JQ-WCoding/devkit). It does not set anything up by itself or show anyone's setup: it ties into devkit through the repo's own files, linking the router doc and rule docs to each other by path (backlinks), and uses devkit's skills as they are, so you can check where a repo stands beside the Claude Code sessions Herdr runs.

- **Right panel** (`herdr/mods/kitdeck`): Overview (what is happening and what needs a look), Rules, Skills, Work records (each `.devkit/work` task as a record: what ran last and what it said, newest first by week; no stages), Run (worktrees, run-app services and live logs), Setup (the router doc and docs/rules that `/devkit:setup` makes, and devkit itself, are the score; checks, run-app, peer review and the rest are listed as made by their skill on first use, not as gaps). A project opens on Setup while devkit or the repo's setup has gaps (where a newcomer starts), else on Overview; after that it keeps the tab you last picked there. Drag its left edge to resize; **전체 보기** on a rules, skill or work doc opens it in a large popup; fold it with the button in its header, **devkit** in the tab bar or **⌥⌘B**.
- **Sidebar** (`herdr/mods/kitdeck-side`): Herdr's Spaces and Agents lists, plus a devkit repo's setup score, tasks touched this week and running services under each space.
- **Status bar** (`herdr/mods/kitdeck-status`), under the terminal: whether the focused Claude session works, waits or idles, the devkit skill or agent it runs, how many other sessions work or wait, and whether devkit's status link is on. The skill comes from devkit's hook (0.20.2+), which writes `~/.local/state/kitdeck/status/<terminal>.json` in Herdr terminals; restart a Claude session after updating devkit.
- **Tab bar** (`herdr/mods/kitdeck-tabs`): Herdr's tab bar with a **devkit** button that shows or hides the panel.
- **Layout and themes** (`herdr/layouts/kitdeck.json`, `herdr/themes`): Spaces, Agents, the terminal and the panel as rounded cards over a navy gradient (`kitdeck-navy`); `kitdeck-graphite` is the near-black alternative (set the layout's `theme`).
- **CLI** (`cli`, `core`): `kitdeck --json -C <repo>` prints the state the panel shows; the panel and sidebar read nothing else.
- **Claude Code skill** (`skills/kitdeck`, plugin `kitdeck`): lets Claude read the same JSON.

The panel only reads files, `git --no-optional-locks` and local ports. Its buttons run Claude Code in a Herdr popup: `/devkit:setup`, `/devkit:run-app up|down`, and installing or updating devkit when it is missing or older than 0.20.0. A skill's preview types its command into your Claude session without pressing Enter. The only writes to a repo are on the Work records tab, each after a second click: Archive moves `.devkit/work/<task>` (one, or every task untouched for 14 days) to `.devkit/archive/<task>`, and Empty archive deletes `.devkit/archive` (`kitdeck --purge-archive`).

The panel does not track tasks to "done": people end a Claude session without closing anything, so it shows records, not a lifecycle. Track work in Notion or Jira if you need that. The CLI still reports devkit's stage (`skills/check/scripts/task_status.py`; `core/tests/task_status_cases.json` is a copy of its cases) for Claude to read during a session.

## Install

From Herdr: ask Herdr's agent to add the layout from this repo's `herdr/` folder (or from herdr.dev/layouts once it is listed); `herdr/RECIPE.md` says what it runs and reads. When the panel opens without the CLI it shows **kitdeck CLI 받기**, which downloads the build for your machine from the latest GitHub release (`releases/latest/download/kitdeck-<target>`) into Herdr's folder (`bin/`). No Rust needed.

From a clone, with the scripts below. They need Herdr (opened once) and Claude Code; with Rust (`cargo`) they build the CLI, without it the panel offers the download. macOS and Linux:

```bash
git clone <this repo> && cd kitdeck
./install.sh
```

Windows (PowerShell; not yet tried on a Windows machine):

```powershell
git clone <this repo>; cd kitdeck
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

It installs the CLI to `~/.cargo/bin/kitdeck` (when `cargo` is there), copies the mods, themes and layout into `~/.config/herdr-app` (`HERDR_APP_HOME` overrides), installs the devkit plugin when it is missing (`claude plugin install devkit --marketplace JQ-WCoding/devkit`) adds ⌥⌘B to `keys.json` and switches Herdr to the `kitdeck` layout. On Windows the CLI is `kitdeck.exe` and the fold key is Ctrl+Alt+B (Win+Alt+B is Windows 11's HDR toggle). Other layouts stay; switch with **⌘⇧L**. Run it again after pulling to update; it overwrites the kitdeck mods, themes and layout.

## Develop

Edit the files under `herdr/`, run `./install.sh` (or copy the mod folder) and Herdr reloads the mod. `herdr-app check herdr/mods/kitdeck` checks a mod; `herdr-app status` lists runtime errors.

```bash
cargo fmt --all --check
cargo clippy -p kitdeck-core -p kitdeck --all-targets -- -D warnings
cargo test
```

Releases: push a `v*` tag (matching `Cargo.toml`) and `.github/workflows/release.yml` builds the CLI for macOS (arm64, x86_64), Windows (x86_64) and Linux (x86_64) and attaches them to that release.

`kitdeck-side` and `kitdeck-tabs` are adapted from Herdr's shipped `sheet-side` and `sheet-tabs` mods (Apache-2.0).
