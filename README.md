# kitdeck

A read-only terminal deck for one repository's [devkit](https://github.com/JQ-WCoding/devkit) state. Open it in a side pane (herdr, orca, any terminal) next to your agent and see, without asking:

- **Setup** — is this repo set up for devkit (CLAUDE.md, `docs/rules`, check commands, run-app config, guard, peer review, project skills, `.devkit` kept out of Git)
- **Rules** — CLAUDE.md, `docs/rules`, `docs/guide`, project skills and agents, with a preview
- **Tasks** — every `.devkit/work/<task>` with its stage, latest check and verifier verdicts, open questions and the analysis doc
- **Worktrees · Run** — worktrees with branch and uncommitted changes, run-app services and their logs

It works on any repo (Git info and rule docs show up everywhere) and lights up fully on repos that use devkit. It never writes: it reads files, runs read-only `git` commands and probes local ports.

## Install

Release binaries are not published yet. Build from source (Rust stable):

```bash
cargo install --path .        # from a clone; installs ~/.cargo/bin/kitdeck
```

macOS, Linux and Windows are supported. The release binary is about 0.7 MB.

## Use

```bash
kitdeck              # the repo of the current directory (a worktree shows its main repo's tasks)
kitdeck -C ~/proj    # another repo
kitdeck --json       # one snapshot as JSON (schema kitdeck/1), for scripts and Claude
```

| Key | Action |
|---|---|
| `Tab` `1`-`4` `h`/`l` | switch tab |
| `j`/`k` `↑`/`↓` `g`/`G` | move |
| `J`/`K` `PgDn`/`PgUp` | scroll the preview |
| `/` | filter (Enter keeps, Esc clears) |
| `f` | cycle the task stage filter |
| `r` | refresh now (files refresh every 2 s, Git every 15 s) |
| `q` `Esc` | quit |

The UI is Korean when `KITDECK_LANG` or `LANG` starts with `ko`, English otherwise.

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

## Claude skill

This repo is also a Claude Code plugin with one skill, `kitdeck`, that teaches Claude to read `kitdeck --json` and answer "where are we on this repo" questions:

```
/plugin marketplace add <path or git url of this repo>
/plugin install kitdeck@kitdeck
```

## Develop

```bash
cargo test
cargo clippy --all-targets -- -D warnings
KITDECK_RENDER=~/some/repo cargo test render_real -- --ignored --nocapture   # print every tab of a real repo
```
