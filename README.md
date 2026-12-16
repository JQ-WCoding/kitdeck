# kitdeck

A [devkit](https://github.com/JQ-WCoding/devkit) panel for the Herdr terminal workspace. Herdr runs the terminals and Claude Code sessions; kitdeck adds each repo's devkit state beside them.

- **Right panel** (`herdr/mods/kitdeck`): Overview (what is happening and what needs a look), Rules, Skills, Analyses (records `devkit:analyze` left, with stage and verdicts), Run (worktrees, run-app services and live logs), Setup (what is missing and which devkit skill sets it up). Drag its left edge (the grip) to resize; fold it with the button in its header, **devkit** in the tab bar or **⌥⌘B**.
- **Sidebar** (`herdr/mods/kitdeck-side`): Herdr's Spaces and Agents lists, plus a devkit repo's setup score, analysis count, running services and a stage bar under each space.
- **Status bar** (`herdr/mods/kitdeck-status`), under the terminal: whether the focused Claude session works, waits or idles, the devkit skill or agent it runs, how many other sessions work or wait, and whether devkit's status link is on. The skill comes from devkit's hook (0.20.2+), which writes `~/.local/state/kitdeck/status/<terminal>.json` in Herdr terminals; restart a Claude session after updating devkit.
- **Tab bar** (`herdr/mods/kitdeck-tabs`): Herdr's tab bar with a **devkit** button that shows or hides the panel.
- **Layout and themes** (`herdr/layouts/kitdeck.json`, `herdr/themes`): Spaces, Agents, the terminal and the panel as rounded cards over a navy gradient (`kitdeck-navy`); `kitdeck-graphite` is the near-black alternative (set the layout's `theme`).
- **CLI** (`cli`, `core`): `kitdeck --json -C <repo>` prints the state the panel shows; the panel and sidebar read nothing else.
- **Claude Code skill** (`skills/kitdeck`, plugin `kitdeck`): lets Claude read the same JSON.

The panel only reads files, `git --no-optional-locks` and local ports. Its buttons run Claude Code in a Herdr popup: `/devkit:setup`, `/devkit:run-app up|down`, and installing or updating devkit when it is missing or older than 0.20.0. A skill's preview types its command into your Claude session without pressing Enter. The one write to a repo is Archive on the Analyses tab, which moves `.devkit/work/<task>` to `.devkit/archive/<task>` after a second click.

An analysis's stage follows devkit's rule (`skills/check/scripts/task_status.py`; `core/tests/task_status_cases.json` is a copy of its cases): analyzed → approved → checked → tried → verified → **done**.

## Install

Needs Herdr (opened once), Rust (`cargo`) and Claude Code. macOS.

```bash
git clone <this repo> && cd kitdeck
./install.sh
```

It installs the CLI to `~/.cargo/bin/kitdeck`, copies the mods, themes and layout into `~/.config/herdr-app` (`HERDR_HOME` overrides), installs the devkit plugin when it is missing (`claude plugin install devkit --marketplace JQ-WCoding/devkit`) adds ⌥⌘B to `keys.json` and switches Herdr to the `kitdeck` layout. Other layouts stay; switch with **⌘⇧L**. Run it again after pulling to update; it overwrites the kitdeck mods, themes and layout.

## Develop

Edit the files under `herdr/`, run `./install.sh` (or copy the mod folder) and Herdr reloads the mod. `herdr-app check herdr/mods/kitdeck` checks a mod; `herdr-app status` lists runtime errors.

```bash
cargo fmt --all --check
cargo clippy -p kitdeck-core -p kitdeck --all-targets -- -D warnings
cargo test
```

`kitdeck-side` and `kitdeck-tabs` are adapted from Herdr's shipped `sheet-side` and `sheet-tabs` mods (Apache-2.0).
