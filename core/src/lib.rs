//! kitdeck core: reads a repo's devkit state from disk. Never writes: only reads files, runs read-only git
//! commands and probes local ports and pids.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, UNIX_EPOCH};

pub const SCHEMA: &str = "kitdeck/1";
/// Run record schema written by devkit's record_run.py.
pub const RUN_SCHEMA: &str = "devkit.run/1";
const KIND_ORDER: [&str; 5] = ["checks", "verifier", "runtime", "db", "baseline"];
const PREVIEW_CAP: u64 = 256 * 1024;

#[derive(Serialize, Clone)]
pub struct Snapshot {
    pub schema: &'static str,
    pub repo: Repo,
    pub setup: Vec<Check>,
    pub rules: Vec<Doc>,
    pub tasks: Vec<Task>,
    /// Latest record per kind in .devkit/runs (records written without a task).
    pub loose_runs: Vec<Run>,
    /// Task folders moved to .devkit/archive (purge_archive deletes them).
    pub archived: usize,
    pub worktrees: Vec<Worktree>,
    pub services: Vec<Service>,
}

#[derive(Serialize, Clone)]
pub struct Repo {
    /// Main checkout: where .devkit lives.
    pub root: String,
    /// Checkout the program was started in (a worktree or the main checkout).
    pub checkout: String,
    pub branch: Option<String>,
    pub git: bool,
    pub devkit: bool,
}

#[derive(Serialize, Clone)]
pub struct Check {
    pub id: &'static str,
    pub ok: bool,
    pub detail: String,
    pub path: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct Doc {
    pub group: &'static str,
    pub name: String,
    pub path: String,
    /// First "# " heading (skills: their name).
    pub title: String,
    /// Skill or agent description from the front matter.
    pub summary: String,
    /// Markdown files this doc links to that exist (same path form as `path`), in link order.
    /// Claude opens these only when it decides to.
    pub links: Vec<String>,
    /// Files pulled in with @path imports (Claude Code loads these with the doc itself).
    pub imports: Vec<String>,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Other,
    Analyzing,
    Approved,
    Checked,
    /// A hands-on runtime or db record (by Claude or the user).
    Tried,
    /// A verifier ran but the task is not done (it failed, something came after it, or a check failed).
    Verified,
    Done,
}

impl Stage {
    pub const ALL: [Stage; 7] = [
        Stage::Analyzing,
        Stage::Approved,
        Stage::Checked,
        Stage::Tried,
        Stage::Verified,
        Stage::Done,
        Stage::Other,
    ];
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Item {
    pub name: String,
    pub result: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct Run {
    pub kind: String,
    pub verdict: String,
    pub summary: String,
    pub branch: Option<String>,
    pub commit: Option<String>,
    pub finished_at: Option<String>,
    pub by: Option<String>,
    pub started_at: Option<String>,
    pub items: Vec<Item>,
    pub path: String,
    /// false when the file is not a devkit.run/1 record (shown, never trusted for the stage).
    pub known: bool,
}

impl Run {
    /// run-app up wrote "runtime" with started_at before the "up" kind existed; only it sets started_at.
    pub fn effective_kind(&self) -> &str {
        if self.kind == "runtime" && self.started_at.is_some() {
            "up"
        } else {
            &self.kind
        }
    }
}

#[derive(Serialize, Clone)]
pub struct Task {
    pub id: String,
    pub title: String,
    /// devkit's task_status rule (skills/check/scripts/task_status.py); cases shared in tests/task_status_cases.json.
    pub stage: Stage,
    /// The newest verifier's verdict, else the newest evidence record's.
    pub verdict: Option<String>,
    /// Something was recorded (or the approved doc edited) after the newest verifier.
    pub stale: bool,
    /// Rows the newest verifier did not find met.
    pub remaining: Vec<Item>,
    pub remaining_count: usize,
    /// A hands-on record by the user exists.
    pub human: bool,
    /// The kind whose newest record failed and keeps a verified task from done.
    pub blocked_by: Option<String>,
    /// task_status.py's last line, e.g. "STATUS: done (2 remaining)".
    pub status_line: String,
    pub approved: bool,
    pub edited_after_approval: bool,
    pub open_questions: usize,
    pub runs: Vec<Run>,
    pub doc: Option<String>,
    /// Newest change in the task folder, seconds since the Unix epoch.
    pub updated: u64,
    pub path: String,
}

#[derive(Serialize, Clone)]
pub struct Worktree {
    pub path: String,
    pub branch: Option<String>,
    pub head: String,
    /// Changed paths from git status; None when the folder is missing.
    pub changes: Option<usize>,
    pub current: bool,
}

#[derive(Serialize, Clone, Default)]
pub struct Service {
    pub instance: String,
    pub name: String,
    pub mode: Option<String>,
    /// The port it runs on, else the one it should run on.
    pub port: Option<u16>,
    /// The port runtime.json gives it in this checkout; None in a worktree run-app has given no slot yet.
    pub want: Option<u16>,
    pub pid: Option<i64>,
    pub up: bool,
    /// Its process runs but does not listen yet.
    pub starting: bool,
    /// Running, but not started by run-app (an IDE, a terminal), so run-app cannot stop it.
    pub external: bool,
    /// Not running while this process from elsewhere holds its port.
    pub conflict: Option<String>,
    pub commit: Option<String>,
    pub started_at: Option<String>,
    pub open: Option<String>,
    pub log: Option<String>,
}

#[derive(Clone, Default)]
struct GitInfo {
    branch: Option<String>,
    worktrees: Vec<Worktree>,
    excluded: Option<bool>,
}

pub struct Scanner {
    root: PathBuf,
    checkout: PathBuf,
    git: bool,
    tasks: HashMap<PathBuf, (u128, Task)>,
    git_info: GitInfo,
}

impl Scanner {
    pub fn new(start: &Path) -> Self {
        let top = git(start, &["rev-parse", "--show-toplevel"]).map(PathBuf::from);
        match top {
            Some(top) => {
                let common = git(
                    start,
                    &["rev-parse", "--path-format=absolute", "--git-common-dir"],
                )
                .map(PathBuf::from);
                let root = common
                    .filter(|c| c.file_name().is_some_and(|n| n == ".git"))
                    .and_then(|c| c.parent().map(Path::to_path_buf))
                    .unwrap_or_else(|| top.clone());
                Scanner {
                    root,
                    checkout: top,
                    git: true,
                    tasks: HashMap::new(),
                    git_info: GitInfo::default(),
                }
            }
            None => Scanner {
                root: start.to_path_buf(),
                checkout: start.to_path_buf(),
                git: false,
                tasks: HashMap::new(),
                git_info: GitInfo::default(),
            },
        }
    }

    /// Main checkout of the repo (where .devkit lives).
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// One snapshot. Task folders are re-read only when their files changed; git is asked
    /// again only when with_git is set (it is the slow part on big repos).
    pub fn scan(&mut self, with_git: bool) -> Snapshot {
        if with_git && self.git {
            self.git_info = self.read_git();
        }
        let devkit = self.root.join(".devkit");
        Snapshot {
            schema: SCHEMA,
            repo: Repo {
                root: show(&self.root),
                checkout: show(&self.checkout),
                branch: self.git_info.branch.clone(),
                git: self.git,
                devkit: devkit.is_dir(),
            },
            setup: self.setup(),
            rules: self.rules(),
            tasks: self.tasks(&devkit.join("work")),
            loose_runs: latest_runs(&devkit.join("runs")),
            archived: fs::read_dir(devkit.join("archive"))
                .map(|d| d.flatten().filter(|e| e.path().is_dir()).count())
                .unwrap_or(0),
            worktrees: self.git_info.worktrees.clone(),
            services: services(&devkit, &self.checkouts()),
        }
    }

    /// (run-app instance, real path) of each checkout: "main", and each worktree by its folder name.
    fn checkouts(&self) -> Vec<(String, PathBuf)> {
        let real = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        let mut out = vec![("main".to_string(), real(&self.root))];
        for w in self.git_info.worktrees.iter().map(|w| Path::new(&w.path)) {
            if !same_path(w, &self.root) {
                out.push((file_name(w), real(w)));
            }
        }
        out
    }

    fn read_git(&self) -> GitInfo {
        let branch = git(&self.checkout, &["rev-parse", "--abbrev-ref", "HEAD"]);
        let excluded = Some(
            Command::new("git")
                .arg("--no-optional-locks")
                .arg("-C")
                .arg(&self.root)
                .args(["check-ignore", "-q", ".devkit/x"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|s| s.success()),
        );
        let mut worktrees = Vec::new();
        if let Some(out) = git(&self.root, &["worktree", "list", "--porcelain"]) {
            for block in out.split("\n\n") {
                let mut wt = Worktree {
                    path: String::new(),
                    branch: None,
                    head: String::new(),
                    changes: None,
                    current: false,
                };
                for line in block.lines() {
                    if let Some(p) = line.strip_prefix("worktree ") {
                        wt.path = p.to_string();
                    } else if let Some(h) = line.strip_prefix("HEAD ") {
                        wt.head = h.chars().take(8).collect();
                    } else if let Some(b) = line.strip_prefix("branch ") {
                        wt.branch = Some(b.trim_start_matches("refs/heads/").to_string());
                    } else if line == "detached" {
                        wt.branch = Some("(detached)".into());
                    }
                }
                if wt.path.is_empty() {
                    continue;
                }
                let p = PathBuf::from(&wt.path);
                wt.current = same_path(&p, &self.checkout);
                if p.is_dir() {
                    wt.changes = git(&p, &["status", "--porcelain"]).map(|s| s.lines().count());
                }
                worktrees.push(wt);
            }
        }
        GitInfo {
            branch,
            worktrees,
            excluded,
        }
    }

    fn setup(&self) -> Vec<Check> {
        let c = &self.checkout;
        let d = self.root.join(".devkit");
        let mut out = Vec::new();
        let router = ["CLAUDE.md", "AGENTS.md"]
            .iter()
            .map(|n| c.join(n))
            .find(|p| p.is_file());
        out.push(Check {
            id: "router",
            ok: router.is_some(),
            detail: router
                .as_ref()
                .and_then(|p| p.file_name())
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            path: router.as_deref().map(show),
        });
        let rules = md_files(&c.join("docs/rules")).len();
        out.push(Check {
            id: "rules",
            ok: rules > 0,
            detail: format!("{rules}"),
            path: Some(show(&c.join("docs/rules"))),
        });
        for (id, rel) in [
            ("checks", "checks.md"),
            ("runtime", "runtime.json"),
            ("guard", "guard.json"),
            ("peer_review", "peer-review/config.json"),
            ("screen_profile", "develop-screen/profile.md"),
        ] {
            let p = d.join(rel);
            out.push(Check {
                id,
                ok: p.is_file(),
                detail: String::new(),
                path: Some(show(&p)),
            });
        }
        let skills = subdirs(&c.join(".claude/skills"))
            .into_iter()
            .filter(|s| s.join("SKILL.md").is_file())
            .count();
        let agents = md_files(&c.join(".claude/agents")).len();
        out.push(Check {
            id: "project_skills",
            ok: skills + agents > 0,
            detail: format!("{skills} / {agents}"),
            path: Some(show(&c.join(".claude"))),
        });
        if let Some(ex) = self.git_info.excluded {
            out.push(Check {
                id: "devkit_excluded",
                ok: ex,
                detail: String::new(),
                path: None,
            });
        }
        out
    }

    fn rules(&self) -> Vec<Doc> {
        let c = &self.checkout;
        let mut out = Vec::new();
        for n in ["CLAUDE.md", "AGENTS.md", "CLAUDE.local.md"] {
            let p = c.join(n);
            if p.is_file() {
                out.push(doc("router", n.into(), &p));
            }
        }
        for (group, dir) in [
            ("rules", "docs/rules"),
            ("guide", "docs/guide"),
            ("agent", ".claude/agents"),
        ] {
            for p in md_files(&c.join(dir)) {
                out.push(doc(group, file_name(&p), &p));
            }
        }
        for s in subdirs(&c.join(".claude/skills")) {
            let p = s.join("SKILL.md");
            if p.is_file() {
                out.push(doc("skill", file_name(&s), &p));
            }
        }
        out
    }

    fn tasks(&mut self, work: &Path) -> Vec<Task> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for dir in subdirs(work) {
            let sig = signature(&dir);
            seen.insert(dir.clone());
            let task = match self.tasks.get(&dir) {
                Some((s, t)) if *s == sig => t.clone(),
                _ => {
                    let t = read_task(&dir, sig);
                    self.tasks.insert(dir.clone(), (sig, t.clone()));
                    t
                }
            };
            out.push(task);
        }
        self.tasks.retain(|k, _| seen.contains(k));
        out.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| b.id.cmp(&a.id)));
        out
    }
}

fn doc(group: &'static str, name: String, path: &Path) -> Doc {
    let text = read_text(path);
    let (front, body) = split_front_matter(&text);
    let field = |k: &str| {
        front
            .lines()
            .find_map(|l| l.strip_prefix(k).and_then(|r| r.strip_prefix(':')))
            .map(|v| v.trim().trim_matches('"').to_string())
            .unwrap_or_default()
    };
    let title = body
        .lines()
        .find_map(|l| l.strip_prefix("# "))
        .map(|t| t.trim().to_string())
        .filter(|_| group != "skill")
        .unwrap_or_else(|| {
            let n = field("name");
            if n.is_empty() {
                name.clone()
            } else {
                n
            }
        });
    let dir = path.parent().unwrap_or(Path::new(""));
    let mut links: Vec<String> = Vec::new();
    for target in md_links(body) {
        let p = normalize(&dir.join(target));
        let s = show(&p);
        if p.is_file() && !links.contains(&s) && s != show(path) {
            links.push(s);
        }
    }
    let mut imports: Vec<String> = Vec::new();
    for target in md_imports(body) {
        let p = if let Some(rest) = target.strip_prefix("~/") {
            match std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
                Some(h) => PathBuf::from(h).join(rest),
                None => continue,
            }
        } else {
            normalize(&dir.join(target))
        };
        let s = show(&p);
        if p.is_file() && !imports.contains(&s) && s != show(path) {
            imports.push(s);
        }
    }
    links.retain(|l| !imports.contains(l));
    Doc {
        group,
        name,
        path: show(path),
        title,
        summary: field("description"),
        links,
        imports,
    }
}

/// Moves .devkit/work/<id> to .devkit/archive/<id> (a suffix -2, -3 … when that name is taken).
/// The only write kitdeck makes to a repo; the folder can be moved back by hand.
pub fn archive_task(root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.starts_with('.') || id.contains(['/', '\\']) {
        return Err(format!("not a task id: {id}"));
    }
    let src = root.join(".devkit/work").join(id);
    if !src.is_dir() {
        return Err(format!("no task folder: {id}"));
    }
    let dir = root.join(".devkit/archive");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut dst = dir.join(id);
    let mut n = 2;
    while dst.exists() {
        dst = dir.join(format!("{id}-{n}"));
        n += 1;
    }
    fs::rename(&src, &dst).map_err(|e| e.to_string())?;
    Ok(dst)
}

/// Deletes .devkit/archive under root (the task folders archive_task moved there) and returns
/// how many folders it held. Nothing else is touched; a missing archive deletes nothing.
pub fn purge_archive(root: &Path) -> Result<usize, String> {
    let dir = root.join(".devkit/archive");
    if !dir.is_dir() {
        return Ok(0);
    }
    let n = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter(|e| e.path().is_dir())
        .count();
    fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(n)
}

/// The installed devkit Claude Code plugin and its skills (global, not per repo).
#[derive(Serialize, Clone, Debug)]
pub struct Plugin {
    pub version: String,
    pub root: String,
    pub skills: Vec<SkillInfo>,
}

#[derive(Serialize, Clone, Debug)]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
    /// argument-hint from the front matter ("" when none).
    pub hint: String,
    /// disable-model-invocation: only the user starts it (a slash command).
    pub user_only: bool,
    pub path: String,
}

/// Reads ~/.claude/plugins/installed_plugins.json for a devkit@… entry.
pub fn devkit_plugin() -> Option<Plugin> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    devkit_plugin_from(&Path::new(&home).join(".claude/plugins/installed_plugins.json"))
}

pub fn devkit_plugin_from(index: &Path) -> Option<Plugin> {
    let v: serde_json::Value = serde_json::from_slice(&fs::read(index).ok()?).ok()?;
    let plugins = v.get("plugins").unwrap_or(&v).as_object()?;
    let (_, entries) = plugins.iter().find(|(k, _)| k.starts_with("devkit@"))?;
    let e = entries.as_array()?.first()?;
    let root = PathBuf::from(e.get("installPath")?.as_str()?);
    let mut skills = Vec::new();
    for dir in subdirs(&root.join("skills")) {
        let p = dir.join("SKILL.md");
        if !p.is_file() {
            continue;
        }
        let text = read_text(&p);
        let (front, _) = split_front_matter(&text);
        let field = |k: &str| {
            front
                .lines()
                .find_map(|l| l.strip_prefix(k).and_then(|r| r.strip_prefix(':')))
                .map(|v| v.trim().trim_matches('"').to_string())
                .unwrap_or_default()
        };
        let name = field("name");
        skills.push(SkillInfo {
            name: if name.is_empty() {
                file_name(&dir)
            } else {
                name
            },
            description: field("description"),
            hint: field("argument-hint"),
            user_only: field("disable-model-invocation") == "true",
            path: show(&p),
        });
    }
    Some(Plugin {
        version: e
            .get("version")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        root: show(&root),
        skills,
    })
}

fn split_front_matter(text: &str) -> (&str, &str) {
    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let after = &rest[end + 4..];
            return (&rest[..end], after.strip_prefix('\n').unwrap_or(after));
        }
    }
    ("", text)
}

/// Relative markdown link targets: [text](path.md) or [text](path.md#anchor); skips URLs and code spans.
pub fn md_links(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    for line in text.lines() {
        let mut rest = line;
        while let Some(i) = rest.find("](") {
            rest = &rest[i + 2..];
            let Some(end) = rest.find(')') else { break };
            let target = rest[..end].split('#').next().unwrap_or("").trim();
            rest = &rest[end..];
            if target.ends_with(".md") && !target.contains("://") && !target.starts_with('/') {
                out.push(target);
            }
        }
    }
    out
}

/// @path imports as Claude Code reads them: a token starting with @ outside code spans and fences.
pub fn md_imports(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut fence = false;
    for line in text.lines() {
        if line.trim_start().starts_with("```") {
            fence = !fence;
            continue;
        }
        if fence {
            continue;
        }
        let mut in_code = false;
        let mut start: Option<usize> = None;
        for (i, ch) in line.char_indices() {
            if ch == '`' {
                in_code = !in_code;
                start = None;
                continue;
            }
            if in_code {
                continue;
            }
            if ch == '@' && (i == 0 || line[..i].ends_with(char::is_whitespace)) {
                start = Some(i + 1);
            } else if let Some(s) = start {
                if ch.is_whitespace() || ch == ')' || ch == ',' {
                    push_import(&mut out, &line[s..i]);
                    start = None;
                }
            }
        }
        if let Some(s) = start {
            push_import(&mut out, &line[s..]);
        }
    }
    out
}

fn push_import<'a>(out: &mut Vec<&'a str>, t: &'a str) {
    let t = t.trim_end_matches(['.', ';', ':']);
    if t.contains('/') || t.ends_with(".md") {
        out.push(t);
    }
}

/// Resolves . and .. without touching the file system, so links compare with scanned paths.
fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn read_task(dir: &Path, sig: u128) -> Task {
    let id = file_name(dir);
    let analysis = dir.join("analysis.md");
    let approved_p = dir.join("analysis.approved.md");
    let doc = [analysis.clone(), dir.join("plan.md"), approved_p.clone()]
        .into_iter()
        .find(|p| p.is_file())
        .or_else(|| md_files(dir).into_iter().next());
    let text = doc.as_deref().map(read_text).unwrap_or_default();
    let title = text
        .lines()
        .find_map(|l| l.strip_prefix("# "))
        .map(|t| t.trim().trim_start_matches(id.as_str()).trim().to_string())
        .unwrap_or_default();
    let approved = approved_p.is_file();
    let edited_after_approval =
        approved && analysis.is_file() && read_text(&analysis) != read_text(&approved_p);
    let all = all_runs(&dir.join("runs"));
    let approved_at = fs::metadata(&approved_p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as f64);
    let has_analysis = analysis.is_file() || dir.join("plan.md").is_file();
    let known: Vec<Run> = all.iter().filter(|r| r.known).cloned().collect();
    let st = task_status(has_analysis, approved_at, &known);
    let runs = latest_per_kind(all);
    Task {
        id,
        title,
        stage: st.stage,
        verdict: st.verdict,
        stale: st.stale,
        remaining: st.remaining,
        remaining_count: st.remaining_count,
        human: st.human,
        blocked_by: st.blocked_by,
        status_line: st.line,
        approved,
        edited_after_approval,
        open_questions: open_questions(&text),
        runs,
        doc: doc.as_deref().map(show),
        updated: (sig / 1_000_000_000) as u64,
        path: show(dir),
    }
}

/// Unchecked boxes under the "Needs confirmation" (or 확인 필요) heading of an analysis doc.
pub fn open_questions(text: &str) -> usize {
    let mut inside = false;
    let mut n = 0;
    for line in text.lines() {
        if let Some(h) = line.strip_prefix("## ") {
            let h = h.to_lowercase();
            inside = h.contains("needs confirmation") || h.contains("확인 필요");
        } else if inside && line.trim_start().starts_with("- [ ]") {
            n += 1;
        }
    }
    n
}

/// Every record, oldest first. Names are <UTC stamp>-<kind>[-n].json, so a name sort is time order.
pub fn all_runs(dir: &Path) -> Vec<Run> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".json"))
        .collect();
    names.sort_unstable_by_key(|n| order_key(n));
    names
        .into_iter()
        .map(|n| {
            let kind = kind_from_name(&n);
            read_run(&dir.join(&n), kind)
        })
        .collect()
}

/// Newest record per kind (legacy run-app records count as "up").
pub fn latest_runs(dir: &Path) -> Vec<Run> {
    latest_per_kind(all_runs(dir))
}

fn latest_per_kind(all: Vec<Run>) -> Vec<Run> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for r in all.into_iter().rev() {
        let mut r = r;
        if r.known && r.effective_kind() == "up" {
            r.kind = "up".into();
        }
        if seen.insert(r.kind.clone()) {
            out.push(r);
        }
    }
    out.sort_by_key(|r| {
        KIND_ORDER
            .iter()
            .position(|k| *k == r.kind)
            .unwrap_or(KIND_ORDER.len())
    });
    out
}

/// (stamp, n): a same-second record gets a -n suffix (n >= 2) and is newer than the bare name.
fn order_key(name: &str) -> (String, u32) {
    let stem = name.trim_end_matches(".json");
    let stamp = stem.split_once('-').map_or(stem, |(s, _)| s).to_string();
    let n = stem
        .rsplit_once('-')
        .and_then(|(_, n)| n.parse().ok())
        .unwrap_or(1);
    (stamp, n)
}

fn kind_from_name(name: &str) -> String {
    let stem = name.trim_end_matches(".json");
    let rest = stem.split_once('-').map_or(stem, |(_, r)| r);
    match rest.rsplit_once('-') {
        Some((k, n)) if !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) => k.to_string(),
        _ => rest.to_string(),
    }
}

fn read_run(path: &Path, kind: String) -> Run {
    let v: Value = fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(Value::Null);
    let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    let known = s("schema").as_deref() == Some(RUN_SCHEMA);
    Run {
        kind: if known {
            s("kind").unwrap_or(kind)
        } else {
            kind
        },
        verdict: s("verdict").unwrap_or_else(|| "?".into()),
        summary: s("summary").unwrap_or_default(),
        branch: s("branch"),
        commit: s("commit"),
        finished_at: s("finished_at"),
        by: s("by"),
        started_at: s("started_at"),
        items: v
            .get("items")
            .cloned()
            .and_then(|i| serde_json::from_value(i).ok())
            .unwrap_or_default(),
        path: show(path),
        known,
    }
}

pub struct Status {
    pub stage: Stage,
    pub verdict: Option<String>,
    pub stale: bool,
    pub remaining: Vec<Item>,
    pub remaining_count: usize,
    pub human: bool,
    pub blocked_by: Option<String>,
    pub line: String,
}

const EVIDENCE: [&str; 4] = ["checks", "runtime", "db", "baseline"];

fn passing(result: &str) -> bool {
    matches!(result.trim().to_uppercase().as_str(), "PASS" | "MET" | "OK")
}

/// Seconds since the epoch for an ISO 8601 time such as 2026-12-15T02:57:58+00:00; 0 when it does not parse.
pub fn iso_secs(s: Option<&str>) -> f64 {
    let Some(s) = s else { return 0.0 };
    let b = s.as_bytes();
    let num = |a: usize, n: usize| -> Option<i64> { s.get(a..a + n)?.parse().ok() };
    let (Some(y), Some(mo), Some(d), Some(h), Some(mi), Some(se)) = (
        num(0, 4),
        num(5, 2),
        num(8, 2),
        num(11, 2),
        num(14, 2),
        num(17, 2),
    ) else {
        return 0.0;
    };
    if b.len() < 19 || b[4] != b'-' || b[10] != b'T' {
        return 0.0;
    }
    let mut rest = &s[19..];
    let mut frac = 0.0;
    if let Some(r) = rest.strip_prefix('.') {
        let digits: String = r.chars().take_while(|c| c.is_ascii_digit()).collect();
        frac = format!("0.{digits}").parse().unwrap_or(0.0);
        rest = &r[digits.len()..];
    }
    let off = match rest {
        "" | "Z" => 0,
        z if z.len() == 6 => {
            let sign = if z.starts_with('-') { -1 } else { 1 };
            let (Ok(oh), Ok(om)) = (z[1..3].parse::<i64>(), z[4..6].parse::<i64>()) else {
                return 0.0;
            };
            sign * (oh * 3600 + om * 60)
        }
        _ => return 0.0,
    };
    // days from civil (Howard Hinnant)
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = if y2 >= 0 { y2 } else { y2 - 399 } / 400;
    let yoe = y2 - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    (days * 86400 + h * 3600 + mi * 60 + se - off) as f64 + frac
}

/// devkit's task_status rule. records: devkit.run/1 records in file-name order.
pub fn task_status(has_analysis: bool, approved_at: Option<f64>, records: &[Run]) -> Status {
    let mut recs: Vec<(usize, &Run)> = records.iter().enumerate().collect();
    recs.sort_by(|a, b| {
        iso_secs(a.1.finished_at.as_deref())
            .partial_cmp(&iso_secs(b.1.finished_at.as_deref()))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.0.cmp(&b.0))
    });
    let recs: Vec<&Run> = recs.into_iter().map(|p| p.1).collect();
    let newest = |k: &str| recs.iter().rev().find(|r| r.effective_kind() == k).copied();
    let hands: Vec<&Run> = recs
        .iter()
        .copied()
        .filter(|r| matches!(r.effective_kind(), "runtime" | "db"))
        .collect();
    let mut st = Status {
        stage: Stage::Other,
        verdict: None,
        stale: false,
        remaining: Vec::new(),
        remaining_count: 0,
        human: hands.iter().any(|r| r.by.as_deref() == Some("user")),
        blocked_by: None,
        line: String::new(),
    };
    if let Some(v) = newest("verifier") {
        let vt = iso_secs(v.finished_at.as_deref());
        let later = recs.iter().any(|r| {
            EVIDENCE.contains(&r.effective_kind()) && iso_secs(r.finished_at.as_deref()) > vt
        });
        st.stale = later || approved_at.is_some_and(|a| a.floor() > vt);
        st.verdict = Some(v.verdict.clone());
        st.remaining = v
            .items
            .iter()
            .filter(|i| !passing(&i.result))
            .cloned()
            .collect();
        st.remaining_count = if !st.remaining.is_empty() {
            st.remaining.len()
        } else if v.verdict == "PARTIAL" {
            v.summary
                .strip_suffix(" not run")
                .and_then(|n| n.parse().ok())
                .unwrap_or(0)
        } else {
            0
        };
        if let Some(h) = hands.last() {
            if h.verdict == "FAIL" {
                st.blocked_by = Some(h.effective_kind().to_string());
            }
        }
        if newest("checks").is_some_and(|c| c.verdict == "FAIL") {
            st.blocked_by = Some("checks".into());
        }
        let done = matches!(v.verdict.as_str(), "PASS" | "PARTIAL")
            && !st.stale
            && st.blocked_by.is_none();
        st.stage = if done { Stage::Done } else { Stage::Verified };
    } else {
        st.verdict = recs
            .iter()
            .rev()
            .find(|r| EVIDENCE.contains(&r.effective_kind()))
            .map(|r| r.verdict.clone());
        st.stage = if !hands.is_empty() {
            Stage::Tried
        } else if newest("checks").is_some() {
            Stage::Checked
        } else if approved_at.is_some() {
            Stage::Approved
        } else if has_analysis {
            Stage::Analyzing
        } else {
            Stage::Other
        };
    }
    st.line = match st.stage {
        Stage::Done if st.remaining_count > 0 => {
            format!("STATUS: done ({} remaining)", st.remaining_count)
        }
        Stage::Done => "STATUS: done".into(),
        Stage::Verified if st.stale => "STATUS: verify again".into(),
        Stage::Verified if st.verdict.as_deref() == Some("FAIL") => "STATUS: verify failed".into(),
        Stage::Verified => format!(
            "STATUS: not done ({} FAIL)",
            st.blocked_by.clone().unwrap_or_default()
        ),
        s => format!(
            "STATUS: {}",
            serde_json::to_value(s)
                .ok()
                .and_then(|v| v.as_str().map(str::to_string))
                .unwrap_or_default()
        ),
    };
    st
}

/// Ports from .devkit/runtime.json (devkit's runtime.py): a worktree's slot k shifts each of them by k * 10.
const PORT_STEP: u16 = 10;
/// Listeners from here up are ephemeral (debuggers, build daemons), not a server someone picked a port for.
const EPHEMERAL: u16 = 32768;
/// Java and Node debuggers, which a server opens before its own port.
const DEBUGGERS: [u16; 2] = [5005, 9229];

/// A long-running service of .devkit/runtime.json.
struct Configured {
    name: String,
    port: Option<u16>,
    cwd: String,
    open: Option<String>,
}

/// A process listening on a local TCP port.
struct Listener {
    pid: i64,
    /// Its process group; run-app starts each service as the leader of its own.
    group: i64,
    command: String,
    port: u16,
    cwd: PathBuf,
}

fn configured(file: &Path) -> Vec<Configured> {
    let v = fs::read(file)
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .unwrap_or_default();
    let list = v.get("services").and_then(Value::as_array);
    list.into_iter()
        .flatten()
        .filter(|s| s.get("mode").and_then(Value::as_str) != Some("once"))
        .filter_map(|s| {
            let text = |k: &str| s.get(k).and_then(Value::as_str).map(str::to_string);
            Some(Configured {
                name: text("name")?,
                port: s
                    .get("port")
                    .and_then(Value::as_u64)
                    .and_then(|p| u16::try_from(p).ok()),
                cwd: text("cwd").unwrap_or_else(|| ".".into()),
                open: text("open").or_else(|| text("health").filter(|h| h.starts_with("http"))),
            })
        })
        .collect()
}

/// What run-app recorded for one checkout: its port slot and the services it started.
fn recorded(inst: &Path) -> Option<(u16, Vec<Service>)> {
    let v = serde_json::from_slice::<Value>(&fs::read(inst.join("state.json")).ok()?).ok()?;
    let slot = v.get("slot").and_then(Value::as_u64).unwrap_or(0);
    let list = v.get("services").and_then(Value::as_object)?;
    let list = list.iter().map(|(name, e)| {
        let s = |k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
        let pid = e.get("pid").and_then(Value::as_i64);
        let port = e
            .get("port")
            .and_then(Value::as_u64)
            .and_then(|p| u16::try_from(p).ok());
        let alive = pid.is_some_and(pid_alive);
        // run-app hands a "launch" service to the OS or a daemon and has no pid for it.
        let launched = s("mode").as_deref() == Some("launch") && port.is_some();
        let up = (alive || launched) && port.is_none_or(port_open);
        Service {
            instance: file_name(inst),
            name: name.clone(),
            mode: s("mode"),
            port,
            want: port,
            pid,
            up,
            starting: alive && !up,
            commit: s("commit"),
            started_at: s("started_at"),
            open: s("open"),
            log: s("log"),
            ..Service::default()
        }
    });
    Some((u16::try_from(slot).unwrap_or(0), list.collect()))
}

/// Each checkout's servers: those run-app started, and those of runtime.json that run without it. The main checkout
/// also lists the configured servers that are not running.
fn services(devkit: &Path, checkouts: &[(String, PathBuf)]) -> Vec<Service> {
    let config = configured(&devkit.join("runtime.json"));
    let mut slots: HashMap<String, u16> = HashMap::from([("main".into(), 0)]);
    let mut out = Vec::new();
    for inst in subdirs(&devkit.join("runtime")) {
        if let Some((slot, list)) = recorded(&inst) {
            slots.insert(file_name(&inst), slot);
            out.extend(list);
        }
    }
    if config.iter().any(|c| c.port.is_some()) {
        add_running(&mut out, &config, &slots, checkouts, listeners().as_deref());
    }
    out
}

fn add_running(
    out: &mut Vec<Service>,
    config: &[Configured],
    slots: &HashMap<String, u16>,
    checkouts: &[(String, PathBuf)],
    listeners: Option<&[Listener]>,
) {
    let all = listeners.unwrap_or_default();
    let server_port = |l: &Listener| l.port < EPHEMERAL && !DEBUGGERS.contains(&l.port);
    // A server run-app started that opened another port than the one it was given.
    for s in out.iter_mut().filter(|s| s.starting) {
        let own = all
            .iter()
            .filter(|l| Some(l.group) == s.pid && server_port(l));
        if let Some(l) = own.min_by_key(|l| s.port.unwrap_or(0).abs_diff(l.port)) {
            (s.up, s.starting, s.port) = (true, false, Some(l.port));
        }
    }
    let run_app: HashSet<i64> = out
        .iter()
        .filter(|s| s.up || s.starting)
        .filter_map(|s| s.pid)
        .collect();
    // A worktree can sit inside the main checkout, so a process belongs to the deepest one.
    let owner = |cwd: &Path| {
        checkouts
            .iter()
            .filter(|(_, root)| cwd.starts_with(root))
            .max_by_key(|(_, root)| root.components().count())
            .map(|(name, _)| name)
    };
    for (inst, root) in checkouts {
        let want = |c: &Configured| {
            let slot = slots.get(inst)?;
            Some(c.port?.saturating_add(slot.saturating_mul(PORT_STEP)))
        };
        let here: Vec<&Listener> = all
            .iter()
            .filter(|l| owner(&l.cwd) == Some(inst) && !run_app.contains(&l.group))
            .collect();
        // On its own port, a process in the service's folder or in one above it (an IDE may start it from the root).
        let around = |c: &Configured, l: &Listener| {
            let dir = root.join(&c.cwd);
            l.cwd.starts_with(&dir) || dir.starts_with(&l.cwd)
        };
        let mut found: Vec<Option<&Listener>> = config
            .iter()
            .map(|c| {
                here.iter()
                    .copied()
                    .find(|l| Some(l.port) == want(c) && around(c, l))
            })
            .collect();
        // On another port, the folder tells: the service with the deepest folder around the process, and of several
        // there the one with the nearest port. A process that already is a service is not a second one.
        let depth = |c: &Configured, l: &Listener| {
            let dir = root.join(&c.cwd);
            l.cwd.starts_with(&dir).then(|| dir.components().count())
        };
        let far = |c: &Configured, l: &Listener| {
            let port = want(c).or(c.port);
            port.map(|p| p.abs_diff(l.port))
        };
        for (i, c) in config.iter().enumerate() {
            let known = out
                .iter()
                .any(|s| &s.instance == inst && s.name == c.name && (s.up || s.starting));
            if found[i].is_some() || known || c.port.is_none() {
                continue;
            }
            let mine = here.iter().copied().filter(|l| {
                let Some(d) = depth(c, l) else {
                    return false;
                };
                server_port(l)
                    && !found.iter().flatten().any(|f| f.pid == l.pid)
                    && !config.iter().any(|o| {
                        let od = depth(o, l);
                        // None (no port) sorts before any distance: that service cannot be told apart by port.
                        o.name != c.name && (od > Some(d) || od == Some(d) && far(o, l) < far(c, l))
                    })
            });
            found[i] = mine.min_by_key(|l| far(c, l));
        }
        for (c, found) in config.iter().zip(found) {
            if c.port.is_none() {
                continue;
            }
            let want_port = want(c);
            let known = out
                .iter()
                .position(|s| &s.instance == inst && s.name == c.name);
            if let Some(i) = known {
                out[i].want = want_port;
                if out[i].up || out[i].starting || out[i].mode.as_deref() == Some("launch") {
                    continue;
                }
            }
            // Without lsof only the port itself can be tried, not who holds it.
            let open_only = listeners.is_none() && want_port.is_some_and(port_open);
            let up = found.is_some() || open_only;
            if !up && known.is_none() && inst != "main" {
                continue;
            }
            let port = found.map(|l| l.port).or(want_port);
            let holder = all.iter().find(|l| !up && Some(l.port) == want_port);
            let now = Service {
                instance: inst.clone(),
                name: c.name.clone(),
                port,
                want: want_port,
                pid: found.map(|l| l.pid),
                up,
                external: up,
                conflict: holder
                    .map(|l| format!("{} (pid {}) · {}", l.command, l.pid, show(&l.cwd))),
                open: port.zip(c.open.as_ref()).and_then(|(p, o)| {
                    let o = o.replace("{port}", &p.to_string());
                    (!o.contains('{')).then_some(o)
                }),
                ..Service::default()
            };
            match known {
                Some(i) if !up => out[i].conflict = now.conflict,
                Some(i) => out[i] = now,
                None => out.push(now),
            }
        }
    }
    // Listed in the order of runtime.json, whoever started what first.
    let place = |s: &Service| config.iter().position(|c| c.name == s.name);
    out.sort_by_key(|s| place(s).unwrap_or(usize::MAX));
}

/// Local TCP listeners of this user with the folder each process runs in; None where lsof is missing (Windows).
fn listeners() -> Option<Vec<Listener>> {
    if cfg!(windows) {
        return None;
    }
    let lsof = |args: &[&str]| {
        let mac = Path::new("/usr/sbin/lsof"); // not on the PATH of an app started from the Finder
        Command::new(if mac.exists() { mac } else { Path::new("lsof") })
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    let ports = parse_listeners(&lsof(&["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpgcn"])?);
    let mut pids: Vec<String> = ports.iter().map(|p| p.0.to_string()).collect();
    pids.dedup();
    if pids.is_empty() {
        return Some(Vec::new());
    }
    let mut cwds = HashMap::new();
    let mut pid = 0;
    for line in lsof(&["-a", "-d", "cwd", "-Fpn", "-p", &pids.join(",")])?.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().unwrap_or(0);
        } else if let Some(dir) = line.strip_prefix('n') {
            cwds.insert(pid, PathBuf::from(dir));
        }
    }
    let list = ports
        .into_iter()
        .map(|(pid, group, command, port)| Listener {
            cwd: cwds.get(&pid).cloned().unwrap_or_default(),
            pid,
            group,
            command,
            port,
        });
    Some(list.collect())
}

/// (pid, process group, command, port) from `lsof -Fpgcn`, one per process and port (IPv4 and IPv6 give two lines).
fn parse_listeners(text: &str) -> Vec<(i64, i64, String, u16)> {
    let (mut pid, mut group, mut command) = (0, 0, String::new());
    let mut out: Vec<(i64, i64, String, u16)> = Vec::new();
    for line in text.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().unwrap_or(0);
        } else if let Some(g) = line.strip_prefix('g') {
            group = g.parse().unwrap_or(0);
        } else if let Some(c) = line.strip_prefix('c') {
            command = c.to_string();
        } else if let Some(n) = line.strip_prefix('n') {
            let port = n.rsplit(':').next().and_then(|p| p.parse().ok());
            if let Some(port) = port.filter(|p| !out.iter().any(|x| x.0 == pid && x.3 == *p)) {
                out.push((pid, group, command.clone(), port));
            }
        }
    }
    out
}

fn port_open(port: u16) -> bool {
    // Dev servers often listen on only one of IPv4 and IPv6 localhost (node binds ::1).
    [
        SocketAddr::from(([127, 0, 0, 1], port)),
        SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, port)),
    ]
    .iter()
    .any(|a| TcpStream::connect_timeout(a, Duration::from_millis(150)).is_ok())
}

#[cfg(unix)]
fn pid_alive(pid: i64) -> bool {
    let Ok(pid) = i32::try_from(pid) else {
        return false;
    };
    if pid <= 0 {
        return false;
    }
    // Signal 0 only checks that the process exists. run-app starts each service as a group leader, so a pid
    // that is not one was reused by something else.
    unsafe { libc::kill(pid, 0) == 0 && libc::getpgid(pid) == pid }
}

#[cfg(windows)]
fn pid_alive(pid: i64) -> bool {
    Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/NH"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .is_ok_and(|o| {
            String::from_utf8_lossy(&o.stdout)
                .split_whitespace()
                .any(|w| w == pid.to_string())
        })
}

/// Read-only git: --no-optional-locks keeps `status` from rewriting the index under a lock that
/// an agent's git command in the next pane could trip over.
pub fn git(dir: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(dir)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

/// True when `path` is inside `root` after resolving symlinks and `..` (the app reads only files under
/// a project it was given).
pub fn within(root: &Path, path: &Path) -> bool {
    match (fs::canonicalize(root), fs::canonicalize(path)) {
        (Ok(r), Ok(p)) => p.starts_with(r),
        _ => false,
    }
}

/// Text of a file for preview, capped so a huge file cannot stall the UI.
pub fn read_text(path: &Path) -> String {
    use std::io::Read;
    let mut buf = Vec::new();
    if let Ok(f) = fs::File::open(path) {
        let _ = f.take(PREVIEW_CAP).read_to_end(&mut buf);
    }
    String::from_utf8_lossy(&buf).into_owned()
}

/// Last lines of a log file, reading only its tail.
pub fn tail(path: &Path, lines: usize) -> String {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut f) = fs::File::open(path) else {
        return String::new();
    };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let _ = f.seek(SeekFrom::Start(len.saturating_sub(64 * 1024)));
    let mut buf = Vec::new();
    let _ = f.read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf);
    let all: Vec<&str> = text.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

fn signature(dir: &Path) -> u128 {
    ["", "runs", "analysis.md", "analysis.approved.md", "plan.md"]
        .iter()
        .map(|r| {
            mtime(&if r.is_empty() {
                dir.to_path_buf()
            } else {
                dir.join(r)
            })
        })
        .max()
        .unwrap_or(0)
}

fn mtime(p: &Path) -> u128 {
    fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos())
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() && !file_name(p).starts_with('.'))
        .collect();
    v.sort();
    v
}

fn md_files(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|e| e == "md"))
        .collect();
    v.sort();
    v
}

fn file_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn show(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

fn same_path(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => a == b,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new(name: &str) -> Self {
            let n = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            // Clock resolution is microseconds on macOS; the counter keeps parallel tests apart.
            static SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let k = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let p =
                std::env::temp_dir().join(format!("kitdeck-{name}-{}-{k}-{n}", std::process::id()));
            fs::create_dir_all(&p).unwrap();
            Fixture(p)
        }
        fn put(&self, rel: &str, body: &str) {
            let p = self.0.join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, body).unwrap();
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn record(kind: &str, verdict: &str, by: Option<&str>) -> String {
        let mut v = serde_json::json!({"schema": RUN_SCHEMA, "kind": kind, "verdict": verdict, "summary": format!("{kind} {verdict}"), "branch": "main", "commit": "abc1234"});
        if let Some(b) = by {
            v["by"] = b.into();
        }
        v.to_string()
    }

    fn devkit_fixture() -> Fixture {
        let f = Fixture::new("devkit");
        f.put(
            "CLAUDE.md",
            "# router\n[Git](docs/rules/git.md) · [flow](.claude/skills/flow/SKILL.md)\n",
        );
        f.put(
            "docs/rules/git.md",
            "# Git rules\nSee [guide](../guide/setup.md#top) and [web](https://x.dev/a.md).\n",
        );
        f.put("docs/rules/orphan.md", "# Orphan\n");
        f.put("docs/guide/setup.md", "# Setup guide\n");
        f.put(
            ".claude/skills/flow/SKILL.md",
            "---\nname: flow\ndescription: Repo flow\n---\n# Flow body\n",
        );
        f.put(".devkit/checks.md", "npm test\n");
        let a = "# t1 Login\n\n## Needs confirmation\n- [ ] one\n- [x] done\n- [ ] two\n\n## Decision log\n- [ ] not counted\n";
        f.put(".devkit/work/t1/analysis.md", a);
        f.put(".devkit/work/t1/analysis.approved.md", "# t1 Login\n");
        f.put(
            ".devkit/work/t1/runs/20261201T000000Z-checks.json",
            &record("checks", "FAIL", None),
        );
        f.put(
            ".devkit/work/t1/runs/20261202T000000Z-checks.json",
            &record("checks", "PASS", None),
        );
        f.put(
            ".devkit/work/t1/runs/20261202T000000Z-checks-2.json",
            &record("checks", "PARTIAL", None),
        );
        f.put(
            ".devkit/work/t1/runs/20261203T000000Z-verifier.json",
            &record("verifier", "PARTIAL", None),
        );
        f.put(
            ".devkit/work/t1/runs/20261204T000000Z-mystery.json",
            "{not json",
        );
        f.put(".devkit/work/t2/analysis.md", "# t2 Draft\n");
        f.put(".devkit/work/t3/files.txt", "survey\n");
        f.put(".devkit/work/t3/notes.md", "# scratch notes\n");
        f.put(".devkit/work/t4/analysis.md", "# t4 Same\n");
        f.put(".devkit/work/t4/analysis.approved.md", "# t4 Same\n");
        f.put(".devkit/work/t5/plan.md", "# t5 Plan\n");
        f.put(
            ".devkit/work/t5/runs/20261205T000000Z-runtime.json",
            &record("runtime", "PASS", Some("user")),
        );
        f.put(
            ".devkit/runs/20261120T041302Z-checks.json",
            &record("checks", "PASS", None),
        );
        f.put(
            ".devkit/runtime/main/state.json",
            r#"{"services":{"api":{"mode":"serve","pid":999999999,"port":1,"commit":"abc"}}}"#,
        );
        f
    }

    fn task<'a>(s: &'a Snapshot, id: &str) -> &'a Task {
        s.tasks.iter().find(|t| t.id == id).unwrap()
    }

    #[test]
    fn stages_follow_files_and_latest_records() {
        let f = devkit_fixture();
        let s = Scanner::new(&f.0).scan(true);
        let t1 = task(&s, "t1");
        assert_eq!(t1.stage, Stage::Verified);
        assert_eq!(t1.verdict.as_deref(), Some("PARTIAL"));
        assert_eq!(t1.title, "Login");
        assert!(t1.edited_after_approval);
        assert_eq!(t1.open_questions, 2);
        let checks = t1.runs.iter().find(|r| r.kind == "checks").unwrap();
        assert_eq!(
            checks.verdict, "PARTIAL",
            "same-second -2 record is the newest"
        );
        let odd = t1.runs.iter().find(|r| r.kind == "mystery").unwrap();
        assert!(!odd.known);
        assert_eq!(task(&s, "t2").stage, Stage::Analyzing);
        let t3 = task(&s, "t3");
        assert_eq!(
            t3.stage,
            Stage::Other,
            "a stray .md is previewed but is not an analysis"
        );
        assert!(t3.doc.as_deref().is_some_and(|d| d.ends_with("notes.md")));
        let t4 = task(&s, "t4");
        assert_eq!(t4.stage, Stage::Approved);
        assert!(!t4.edited_after_approval);
        let t5 = task(&s, "t5");
        assert_eq!(
            t5.stage,
            Stage::Tried,
            "a hands-on check without a verifier"
        );
        assert!(t5.human);
        assert_eq!(s.loose_runs.len(), 1);
    }

    #[test]
    fn servers_started_outside_run_app() {
        let config =
            [("api", 8001, "api"), ("web", 3001, "web")].map(|(n, port, cwd)| Configured {
                name: n.into(),
                port: Some(port),
                cwd: cwd.into(),
                open: Some("http://localhost:{port}/".into()),
            });
        let checkouts = [
            ("main".to_string(), PathBuf::from("/r")),
            ("wt".to_string(), PathBuf::from("/r/worktrees/wt")),
        ];
        let on = |port, cwd: &str| Listener {
            pid: 7,
            group: 7,
            command: "node".into(),
            port,
            cwd: cwd.into(),
        };
        let run = |slots: &[(&str, u16)], ls: Option<&[Listener]>| {
            let slots = slots.iter().map(|(n, k)| (n.to_string(), *k)).collect();
            let mut out = Vec::new();
            add_running(&mut out, &config, &slots, &checkouts, ls);
            out
        };
        let row = |s: &Service| (s.instance.clone(), s.name.clone(), s.up, s.port, s.want);
        let main = [("main", 0)];

        // On its port; the build daemon in the api folder (ephemeral port) is not the api.
        let s = run(&main, Some(&[on(3001, "/r/web"), on(53211, "/r/api")]));
        assert_eq!(s.len(), 2, "an idle worktree lists nothing");
        assert_eq!(
            row(&s[0]),
            ("main".into(), "api".into(), false, Some(8001), Some(8001))
        );
        assert_eq!(
            row(&s[1]),
            ("main".into(), "web".into(), true, Some(3001), Some(3001))
        );
        assert!(s[1].external && s[1].conflict.is_none());
        assert_eq!(s[1].open.as_deref(), Some("http://localhost:3001/"));

        // On another port, while a process of another folder holds the configured one.
        let s = run(&main, Some(&[on(3002, "/r/web/src"), on(3001, "/other")]));
        assert_eq!(
            (s[1].up, s[1].port, s[1].want),
            (true, Some(3002), Some(3001))
        );
        // Not running, and the port is taken.
        let s = run(&main, Some(&[on(3001, "/r/website")]));
        assert!(!s[1].up && !s[1].external);
        assert_eq!(s[1].conflict.as_deref(), Some("node (pid 7) · /r/website"));

        // The api on the web server's port is the api on a wrong port, not the web server.
        let s = run(&main, Some(&[on(3001, "/r/api")]));
        assert_eq!(
            (s[0].up, s[0].port, s[0].want),
            (true, Some(3001), Some(8001))
        );
        assert!(!s[1].up && s[1].conflict.is_some());

        // A worktree inside the main checkout is its own: no comparison without a slot, shifted ports with one.
        let wt = [on(3011, "/r/worktrees/wt/web")];
        let s = run(&main, Some(&wt));
        assert!(!s[1].up);
        assert_eq!(
            row(&s[2]),
            ("wt".into(), "web".into(), true, Some(3011), None)
        );
        let s = run(&[("main", 0), ("wt", 2)], Some(&wt));
        assert_eq!((s[2].port, s[2].want), (Some(3011), Some(3021)));
    }

    /// add_running over one checkout /r: config (name, port, cwd), listeners (pid, group, port, cwd).
    fn main_only(
        mut out: Vec<Service>,
        config: &[(&str, Option<u16>, &str)],
        listeners: &[(i64, i64, u16, &str)],
    ) -> Vec<Service> {
        let config: Vec<Configured> = config
            .iter()
            .map(|&(name, port, cwd)| Configured {
                name: name.into(),
                port,
                cwd: cwd.into(),
                open: None,
            })
            .collect();
        let ls: Vec<Listener> = listeners
            .iter()
            .map(|&(pid, group, port, cwd)| Listener {
                pid,
                group,
                command: "node".into(),
                port,
                cwd: cwd.into(),
            })
            .collect();
        let slots = HashMap::from([("main".to_string(), 0)]);
        let root = [("main".to_string(), PathBuf::from("/r"))];
        add_running(&mut out, &config, &slots, &root, Some(&ls));
        out
    }

    #[test]
    fn a_process_is_matched_to_one_service() {
        let up = |s: &[Service]| s.iter().map(|s| s.up).collect::<Vec<_>>();
        let two = [("api", Some(8001), "."), ("web", Some(3001), ".")];
        // In a shared folder: the service with the nearest port.
        assert_eq!(
            up(&main_only(vec![], &two, &[(7, 7, 3002, "/r")])),
            [false, true]
        );
        // The web server's second port and its debugger are not the api.
        let web = [(7, 7, 3001, "/r"), (7, 7, 7001, "/r"), (8, 8, 9229, "/r")];
        assert_eq!(up(&main_only(vec![], &two, &web)), [false, true]);
        // A process in the folder of a service without a port is not the one configured for the whole checkout.
        let deeper = [("app", None, "app"), ("db", Some(51521), ".")];
        let s = main_only(vec![], &deeper, &[(7, 7, 5173, "/r/app")]);
        assert_eq!(up(&s), [false]);
        // On the configured port the folder may be the checkout itself.
        let sub = [("web", Some(3001), "web")];
        let s = main_only(vec![], &sub, &[(7, 7, 3001, "/r")]);
        assert!(s[0].up && s[0].external);
    }

    #[test]
    fn run_app_servers_stay_run_apps() {
        let config = [("db", Some(5432), "."), ("web", Some(3001), "web")];
        let entry = |mode: &str, up, pid| Service {
            instance: "main".into(),
            name: "web".into(),
            mode: Some(mode.into()),
            port: Some(3001),
            want: Some(3001),
            pid,
            up,
            starting: !up && pid.is_some(),
            log: Some("web.log".into()),
            ..Service::default()
        };
        // Its process group opened another port: shown there, still run-app's, and nobody else's server.
        let ls = [(9, 7, 3002, "/r/web")];
        let s = main_only(vec![entry("serve", false, Some(7))], &config, &ls);
        assert_eq!(
            (s[1].up, s[1].starting, s[1].external, s[1].port, s[1].want),
            (true, false, false, Some(3002), Some(3001))
        );
        assert!(s[1].log.is_some() && !s[0].up);
        // Still starting while only its debugger listens.
        let ls = [(9, 7, 9229, "/r/web")];
        let s = main_only(vec![entry("serve", false, Some(7))], &config, &ls);
        assert!(s[1].starting && !s[1].up);
        // A launched service has no pid; whatever holds the port (a daemon) is not a conflict.
        for up in [true, false] {
            let ls = [(9, 9, 3001, "/elsewhere")];
            let s = main_only(vec![entry("launch", up, None)], &config, &ls);
            assert_eq!((s[1].up, s[1].external, &s[1].conflict), (up, false, &None));
            assert!(s[1].log.is_some());
        }
        // The port was changed in runtime.json after the start.
        let config = [("web", Some(3005), "web")];
        let s = main_only(vec![entry("serve", true, Some(7))], &config, &[]);
        assert_eq!((s[0].port, s[0].want), (Some(3001), Some(3005)));
    }

    #[cfg(unix)]
    #[test]
    fn a_reused_pid_is_not_a_server() {
        use std::os::unix::process::CommandExt;
        let mut child = Command::new("sleep").arg("30").spawn().unwrap();
        let mut leader = Command::new("sleep")
            .arg("30")
            .process_group(0)
            .spawn()
            .unwrap();
        let seen = (pid_alive(child.id().into()), pid_alive(leader.id().into()));
        for c in [&mut child, &mut leader] {
            c.kill().unwrap();
            c.wait().unwrap();
        }
        assert_eq!(seen, (false, true));
    }

    #[test]
    fn lsof_output() {
        let text = "p42\ng40\ncnode\nf11\nn[::1]:3001\nf12\nn127.0.0.1:3001\nf13\nn*:9229\np43\ng43\ncjava\nf9\nn*:8001\n";
        assert_eq!(
            parse_listeners(text),
            vec![
                (42, 40, "node".into(), 3001),
                (42, 40, "node".into(), 9229),
                (43, 43, "java".into(), 8001)
            ]
        );
    }

    #[test]
    fn setup_rules_and_services() {
        let f = devkit_fixture();
        let s = Scanner::new(&f.0).scan(true);
        let ok = |id: &str| s.setup.iter().find(|c| c.id == id).unwrap().ok;
        assert!(ok("router") && ok("rules") && ok("checks") && ok("project_skills"));
        assert!(!ok("runtime") && !ok("guard"));
        let groups: Vec<_> = s.rules.iter().map(|d| (d.group, d.name.as_str())).collect();
        assert_eq!(
            groups,
            vec![
                ("router", "CLAUDE.md"),
                ("rules", "git.md"),
                ("rules", "orphan.md"),
                ("guide", "setup.md"),
                ("skill", "flow")
            ]
        );
        let by = |n: &str| s.rules.iter().find(|d| d.name == n).unwrap();
        let ends = |d: &Doc| {
            d.links
                .iter()
                .map(|l| {
                    Path::new(l)
                        .strip_prefix(&f.0)
                        .unwrap()
                        .to_string_lossy()
                        .replace('\\', "/")
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(
            ends(by("CLAUDE.md")),
            vec!["docs/rules/git.md", ".claude/skills/flow/SKILL.md"]
        );
        assert_eq!(
            ends(by("git.md")),
            vec!["docs/guide/setup.md"],
            "anchor stripped, .. resolved, URL skipped"
        );
        assert_eq!(by("git.md").title, "Git rules");
        let flow = by("flow");
        assert_eq!(
            (flow.title.as_str(), flow.summary.as_str()),
            ("flow", "Repo flow")
        );
        assert_eq!(s.services.len(), 1);
        assert!(!s.services[0].up, "dead pid is not up");
        assert!(s.repo.devkit);
    }

    #[test]
    fn bare_folder_without_devkit() {
        let f = Fixture::new("bare");
        let s = Scanner::new(&f.0).scan(true);
        assert!(!s.repo.devkit);
        assert!(s.tasks.is_empty() && s.services.is_empty() && s.rules.is_empty());
        assert!(s.setup.iter().all(|c| !c.ok));
    }

    fn tree(dir: &Path, out: &mut Vec<(PathBuf, Vec<u8>, u128)>) {
        for e in fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                tree(&p, out);
            } else {
                out.push((p.clone(), fs::read(&p).unwrap(), mtime(&p)));
            }
        }
        out.sort_by(|a, b| a.0.cmp(&b.0));
    }

    #[test]
    fn scanning_never_writes() {
        let f = devkit_fixture();
        let (mut before, mut after) = (Vec::new(), Vec::new());
        tree(&f.0, &mut before);
        let mut sc = Scanner::new(&f.0);
        for _ in 0..3 {
            let _ = sc.scan(true);
        }
        tree(&f.0, &mut after);
        assert!(before == after);
    }

    #[test]
    fn cache_picks_up_new_records() {
        let f = devkit_fixture();
        let mut sc = Scanner::new(&f.0);
        assert_eq!(task(&sc.scan(false), "t2").stage, Stage::Analyzing);
        std::thread::sleep(Duration::from_millis(20));
        f.put(
            ".devkit/work/t2/runs/20261206T000000Z-checks.json",
            &record("checks", "FAIL", None),
        );
        let s = sc.scan(false);
        assert_eq!(task(&s, "t2").stage, Stage::Checked);
        assert_eq!(task(&s, "t2").verdict.as_deref(), Some("FAIL"));
    }

    fn run_git(dir: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn worktree_resolves_to_main_checkout() {
        let f = Fixture::new("git");
        let main = f.0.join("main");
        fs::create_dir_all(&main).unwrap();
        run_git(&main, &["init", "-q", "-b", "main"]);
        run_git(
            &main,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                "init",
            ],
        );
        let wt = f.0.join("wt");
        run_git(
            &main,
            &["worktree", "add", "-q", "-b", "feat", wt.to_str().unwrap()],
        );
        f.put("main/.devkit/work/t9/analysis.md", "# t9 Nine\n");
        let s = Scanner::new(&wt).scan(true);
        assert!(same_path(Path::new(&s.repo.root), &main));
        assert!(same_path(Path::new(&s.repo.checkout), &wt));
        assert_eq!(s.repo.branch.as_deref(), Some("feat"));
        assert_eq!(s.tasks.len(), 1);
        assert_eq!(s.worktrees.len(), 2);
        assert!(s
            .worktrees
            .iter()
            .any(|w| w.current && w.branch.as_deref() == Some("feat")));
        let ex = s.setup.iter().find(|c| c.id == "devkit_excluded").unwrap();
        assert!(!ex.ok);
    }

    #[test]
    fn json_schema_shape() {
        let f = devkit_fixture();
        let v = serde_json::to_value(Scanner::new(&f.0).scan(true)).unwrap();
        assert_eq!(v["schema"], SCHEMA);
        for k in [
            "repo",
            "setup",
            "rules",
            "tasks",
            "loose_runs",
            "worktrees",
            "services",
        ] {
            assert!(v.get(k).is_some(), "missing {k}");
        }
        for k in ["root", "checkout", "branch", "git", "devkit"] {
            assert!(v["repo"].get(k).is_some(), "missing repo.{k}");
        }
        let t = v["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == "t1")
            .unwrap();
        for k in [
            "title",
            "stage",
            "verdict",
            "approved",
            "edited_after_approval",
            "open_questions",
            "runs",
            "doc",
            "updated",
            "path",
        ] {
            assert!(t.get(k).is_some(), "missing task.{k}");
        }
        assert_eq!(t["stage"], "verified");
        assert_eq!(
            v["tasks"]
                .as_array()
                .unwrap()
                .iter()
                .find(|t| t["id"] == "t5")
                .unwrap()["stage"],
            "tried"
        );
    }

    #[test]
    fn git_status_does_not_touch_the_index() {
        let f = Fixture::new("lock");
        run_git(&f.0, &["init", "-q", "-b", "main"]);
        f.put("a.txt", "one\n");
        run_git(&f.0, &["add", "a.txt"]);
        run_git(
            &f.0,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "-q",
                "-m",
                "init",
            ],
        );
        // Same content, new mtime: a plain `git status` would refresh and rewrite the index.
        std::thread::sleep(Duration::from_millis(1100));
        f.put("a.txt", "one\n");
        let index = f.0.join(".git/index");
        let before = (fs::read(&index).unwrap(), mtime(&index));
        let _ = Scanner::new(&f.0).scan(true);
        assert!(
            before == (fs::read(&index).unwrap(), mtime(&index)),
            "index rewritten"
        );
    }

    #[test]
    fn devkit_plugin_lists_skills() {
        let f = Fixture::new("plugin");
        f.put("plug/skills/pr-publish/SKILL.md", "---\nname: pr-publish\ndescription: Open a PR\nargument-hint: \"[source] [target]\"\n---\n# body\n");
        f.put(
            "plug/skills/check/SKILL.md",
            "---\nname: check\ndescription: Run checks\ndisable-model-invocation: true\n---\n",
        );
        f.put("plug/skills/notes/README.md", "no skill here\n");
        let root = f.0.join("plug");
        f.put("index.json", &format!("{{\"version\":2,\"plugins\":{{\"other@x\":[],\"devkit@devkit\":[{{\"installPath\":{},\"version\":\"0.19.0\"}}]}}}}", serde_json::to_string(&root.to_string_lossy()).unwrap()));
        let p = devkit_plugin_from(&f.0.join("index.json")).expect("plugin");
        assert_eq!(p.version, "0.19.0");
        let names: Vec<_> = p
            .skills
            .iter()
            .map(|s| (s.name.as_str(), s.hint.as_str(), s.user_only))
            .collect();
        assert_eq!(
            names,
            vec![
                ("check", "", true),
                ("pr-publish", "[source] [target]", false)
            ]
        );
        assert!(devkit_plugin_from(&f.0.join("missing.json")).is_none());
    }

    #[test]
    fn archive_moves_the_task_folder() {
        let f = Fixture::new("archive");
        f.put(".devkit/work/t1/analysis.md", "# A\n");
        f.put(".devkit/archive/t1/analysis.md", "# older\n");
        let dst = archive_task(&f.0, "t1").unwrap();
        assert!(dst.ends_with("t1-2") && dst.join("analysis.md").is_file());
        assert!(!f.0.join(".devkit/work/t1").exists());
        for bad in ["", "..", "../x", "a/b", ".hidden", "missing"] {
            assert!(archive_task(&f.0, bad).is_err(), "{bad}");
        }
        assert!(Scanner::new(&f.0).scan(false).tasks.is_empty());
        assert_eq!(Scanner::new(&f.0).scan(false).archived, 2);
    }

    #[test]
    fn purge_archive_deletes_only_the_archive() {
        let f = Fixture::new("purge");
        f.put(".devkit/work/keep/analysis.md", "# keep\n");
        f.put(".devkit/archive/a/analysis.md", "# a\n");
        f.put(".devkit/archive/b/analysis.md", "# b\n");
        assert_eq!(purge_archive(&f.0).unwrap(), 2);
        assert!(!f.0.join(".devkit/archive").exists());
        assert!(f.0.join(".devkit/work/keep/analysis.md").is_file());
        assert_eq!(purge_archive(&f.0).unwrap(), 0);
    }

    /// The same case file devkit's task_status_test.py reads (copied from skills/check/scripts/).
    #[test]
    fn task_status_matches_devkit_cases() {
        let cases: Value =
            serde_json::from_str(include_str!("../tests/task_status_cases.json")).unwrap();
        for c in cases.as_array().unwrap() {
            let name = c["name"].as_str().unwrap();
            let docs = &c["docs"];
            let approved_at = docs["approved_at"].as_str().map(|s| iso_secs(Some(s)));
            let records: Vec<Run> = c["records"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| {
                    let s = |k: &str| r.get(k).and_then(Value::as_str).map(str::to_string);
                    Run {
                        kind: s("kind").unwrap(),
                        verdict: s("verdict").unwrap(),
                        summary: s("summary").unwrap_or_default(),
                        branch: None,
                        commit: None,
                        finished_at: s("finished_at"),
                        by: s("by"),
                        started_at: s("started_at"),
                        items: r
                            .get("items")
                            .cloned()
                            .map(|i| serde_json::from_value(i).unwrap())
                            .unwrap_or_default(),
                        path: String::new(),
                        known: true,
                    }
                })
                .collect();
            let st = task_status(docs["analysis"].as_bool().unwrap(), approved_at, &records);
            let got = serde_json::json!({
                "stage": st.stage, "verdict": st.verdict, "stale": st.stale, "remaining_count": st.remaining_count,
                "human": st.human, "line": st.line,
            });
            for (k, want) in c["expect"].as_object().unwrap() {
                assert_eq!(&got[k], want, "{name}: {k}");
            }
        }
    }

    #[test]
    fn imports_load_with_the_doc() {
        let f = Fixture::new("imports");
        f.put("CLAUDE.md", "# r\nAlways: @docs/rules/a.md, and [b](docs/rules/b.md); also [a again](docs/rules/a.md).\n`@docs/rules/b.md` is code. Mail me@x.com\n```\n@docs/rules/b.md\n```\n");
        f.put("docs/rules/a.md", "# A\n");
        f.put("docs/rules/b.md", "# B\n");
        let s = Scanner::new(&f.0).scan(false);
        let r = s.rules.iter().find(|d| d.name == "CLAUDE.md").unwrap();
        let tail = |v: &Vec<String>| {
            v.iter()
                .map(|p| file_name(Path::new(p)))
                .collect::<Vec<_>>()
        };
        assert_eq!(tail(&r.imports), vec!["a.md"]);
        assert_eq!(
            tail(&r.links),
            vec!["b.md"],
            "a link to an imported file counts once, as the import"
        );
    }

    #[test]
    fn kind_names() {
        assert_eq!(kind_from_name("20261214T041220Z-checks.json"), "checks");
        assert_eq!(kind_from_name("20261214T041220Z-checks-3.json"), "checks");
        assert_eq!(kind_from_name("20261214T041220Z-runtime.json"), "runtime");
    }
}
