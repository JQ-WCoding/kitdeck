# kitdeck

A [Herdr](https://herdr.dev) layout and mods for repos that use the [devkit](https://github.com/JQ-WCoding/devkit) Claude Code plugin. Next to your Claude Code sessions it shows where the focused repo stands: its rules, skills, work records, running servers and setup.

![kitdeck in Herdr: a terminal on the left, the devkit panel on the right](herdr/screenshot.png)

*A sample repo (`demo-shop`): the panel follows the focused terminal's folder.*

## What it adds

- **devkit panel** (right): Overview, Rules (the router doc and `docs/rules` with backlinks), Skills, Work records (`.devkit/work`), Run (checkouts and run-app servers with logs) and Setup. Fold it with **⌥⌘B** or the **devkit** button in the tab bar.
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

The script copies the mods, themes and layout into `~/.config/herdr-app` (`HERDR_APP_HOME` overrides), adds the fold key, installs the devkit plugin when it is missing, sets Claude Code's `statusLine` to `kitdeck --statusline` when none is set (Claude Code hands its plan limits only to a status line command) and switches Herdr to the `kitdeck` layout (switch layouts with **⌘⇧L**).

The panel reads the repo through the `kitdeck` CLI. With Rust (`cargo`) the script builds it; without it, the panel shows **kitdeck CLI 받기**, which downloads the build for your machine from the latest release.

To update, `git pull` and run the script again.

## Develop

Edit the files under `herdr/` and run `./install.sh`; Herdr reloads the mods. `herdr-app check herdr/mods/kitdeck` checks a mod and `herdr-app status` lists runtime errors.

```bash
cargo fmt --all --check
cargo clippy -p kitdeck-core -p kitdeck --all-targets -- -D warnings
cargo test
```

Pushing a `v*` tag (matching `Cargo.toml`) builds the CLI for macOS, Linux and Windows and attaches it to the release.

## License

MIT. `kitdeck-side` and `kitdeck-tabs` are adapted from Herdr's `sheet-side` and `sheet-tabs` mods (Apache-2.0).
