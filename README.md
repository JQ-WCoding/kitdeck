# kitdeck

A read-only desktop app for the [devkit](https://github.com/JQ-WCoding/devkit) state of your repositories. Add your projects to the sidebar and see, per project, without asking your agent:

- **Tasks** — every `.devkit/work/<task>` with its stage, latest check and verifier verdicts, open questions and the analysis doc (tables rendered)
- **Rules** — CLAUDE.md, `docs/rules`, `docs/guide`, project skills and agents, with a preview
- **Worktrees · Run** — worktrees with branch and uncommitted changes, run-app services (up or down) and their live log tail
- **Setup** — is the repo set up for devkit, and which devkit skill sets up what is missing

It works on any repo (Git info and rule docs show up everywhere) and lights up fully on repos that use devkit. It never writes to a repo: it reads files, runs `git --no-optional-locks` and probes local ports. The only file it writes is its own project list in the app config folder.

Built with [Tauri 2](https://tauri.app) (Rust + the OS web view). macOS and Windows.

## Install

Release builds are not published yet. Build from source (Rust stable, Node 18+):

```bash
npm install
npm run build          # → target/release/bundle/macos/kitdeck.app (macOS) or the .msi/.exe installer (Windows)
```

## Use

Open kitdeck and add a project with **+ 프로젝트 추가 / Add project** or by dropping a folder on the window. A worktree or subfolder is filed under its main repository.

| Key | Action |
|---|---|
| `1`-`4` | switch tab |
| `↑`/`↓` `j`/`k` | move |
| `/` | filter (Esc clears) |
| `⌘R` / `Ctrl+R` | refresh now (files refresh every 2 s, Git every 15 s, other projects every 30 s) |

The UI is Korean when the system language is Korean, English otherwise.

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
| `app/` | Tauri shell: commands `scan`, `read_text` (files under a project only), project list, folder picker |
| `ui/` | the window: plain HTML, CSS and JS, no build step |
| `skills/kitdeck` | Claude skill |

## Develop

```bash
npm run dev                                   # app with live UI reload
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```
