---
name: kitdeck
description: Reads the current repo's devkit state through `kitdeck --json` — setup checklist, rule docs, .devkit/work tasks with their stage (analyzing → approved → checked → tried → verified → done) and latest check/verifier verdicts, open questions, worktrees and run-app services. Use for "where are we on this repo", "which tasks are approved but not verified", "what is still open", "is devkit set up here", "what is running". Read-only; not for changing tasks, running checks or starting apps.
---

# kitdeck

kitdeck is a devkit panel for the Herdr terminal workspace: people run Claude Code in Herdr with the panel beside the terminal. You read the panel's state as JSON from its CLI.

## Read

```bash
kitdeck --json            # repo of the current directory (a worktree resolves to its main checkout)
kitdeck --json -C <path>  # another repo
```

If the command is missing, tell the user to install it (README: `./install.sh` or `cargo install --path cli` from a clone of kitdeck) and stop; do not rebuild its logic by hand. The Herdr panel shows the same state to people; you read the CLI's JSON.

## Fields (schema `kitdeck/1`)

| Field | Meaning |
|---|---|
| `repo` | `root` (main checkout, where `.devkit` lives), `checkout`, `branch`, `devkit` (has `.devkit`) |
| `setup[]` | `id`, `ok`, `detail`: router, rules (count), checks, runtime, guard, peer_review, screen_profile, project_skills (skills / agents), devkit_excluded |
| `rules[]` | `group` (router, rules, guide, agent, skill), `name`, `path` |
| `tasks[]` | `id`, `title`, `stage`, `verdict`, `stale`, `remaining[]`, `remaining_count`, `human`, `blocked_by`, `status_line`, `approved`, `edited_after_approval`, `open_questions`, `runs[]` (latest per kind), `doc`, `updated` (epoch s) — newest first |
| `loose_runs[]` | latest records in `.devkit/runs` (no task) |
| `archived` | task folders in `.devkit/archive` |
| `worktrees[]` | `path`, `branch`, `head`, `changes` (null = folder missing), `current` |
| `services[]` | run-app services: `instance`, `name`, `port`, `pid`, `up`, `open` |

Stage comes only from files, by devkit's rule (`skills/check/scripts/task_status.py`): `analyzing` (analysis.md or plan.md) → `approved` (analysis.approved.md) → `checked` (a checks record) → `tried` (a hands-on runtime or db record; `human` is true when one is `by: user`) → `verified` (a verifier ran but the task is not done: `stale` when something was recorded after it, else it or a newest check failed, see `blocked_by`) → `done` (newest verifier PASS or PARTIAL, nothing after it; `remaining` lists rows left); `other` is a folder with none. Quote `status_line` (the same `STATUS:` line task_status.py prints). A task that stopped early is at its stage, not stuck.

## Answering

- Quote `verdict` as written; PARTIAL is not PASS.
- Tag what you report `observed` with the field it came from (e.g. `tasks[id=…].runs`).
- Point to the devkit step that moves a task on (`/devkit:analyze`, `/devkit:develop`, `/devkit:check`, `/devkit:run-app`) instead of editing `.devkit` files yourself.
