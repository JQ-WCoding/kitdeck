//! Full-screen deck over one Snapshot. Read-only: keys only move, filter and scroll.

use crate::scan::{self, Check, Doc, Run, Scanner, Service, Snapshot, Stage, Task, Worktree};
use ratatui::crossterm::event::{self, Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers};
use ratatui::layout::{Constraint, Layout};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, List, ListItem, ListState, Paragraph, Tabs, Wrap};
use ratatui::{DefaultTerminal, Frame};
use std::path::Path;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const FILE_EVERY: Duration = Duration::from_secs(2);
const GIT_EVERY: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Tasks,
    Rules,
    Runtime,
    Setup,
}
const TABS: [Tab; 4] = [Tab::Tasks, Tab::Rules, Tab::Runtime, Tab::Setup];

enum Item<'a> {
    Task(&'a Task),
    Doc(&'a Doc),
    Worktree(&'a Worktree),
    Service(&'a Service),
    Check(&'a Check),
    Run(&'a Run),
}

impl Item<'_> {
    fn key(&self) -> String {
        match self {
            Item::Task(t) => format!("t:{}", t.id),
            Item::Doc(d) => format!("d:{}", d.path),
            Item::Worktree(w) => format!("w:{}", w.path),
            Item::Service(s) => format!("s:{}/{}", s.instance, s.name),
            Item::Check(c) => format!("c:{}", c.id),
            Item::Run(r) => format!("r:{}", r.path),
        }
    }
    fn text(&self) -> String {
        match self {
            Item::Task(t) => format!("{} {}", t.id, t.title),
            Item::Doc(d) => format!("{} {}", d.group, d.name),
            Item::Worktree(w) => format!("{} {}", w.path, w.branch.as_deref().unwrap_or("")),
            Item::Service(s) => format!("{} {}", s.instance, s.name),
            Item::Check(c) => c.id.to_string(),
            Item::Run(r) => r.kind.clone(),
        }
        .to_lowercase()
    }
}

struct App {
    scanner: Scanner,
    snap: Snapshot,
    ko: bool,
    tab: usize,
    sel: [usize; 4],
    scroll: u16,
    preview_key: String,
    filter: String,
    typing: bool,
    stage: Option<Stage>,
    last_file: Instant,
    last_git: Instant,
}

pub fn run(scanner: Scanner, snap: Snapshot) -> std::io::Result<()> {
    let mut app = App::new(scanner, snap, korean());
    let mut term = ratatui::init();
    let res = app.event_loop(&mut term);
    ratatui::restore();
    res
}

impl App {
    fn new(scanner: Scanner, snap: Snapshot, ko: bool) -> Self {
        App {
            scanner,
            snap,
            ko,
            tab: 0,
            sel: [0; 4],
            scroll: 0,
            preview_key: String::new(),
            filter: String::new(),
            typing: false,
            stage: None,
            last_file: Instant::now(),
            last_git: Instant::now(),
        }
    }
}

fn korean() -> bool {
    for k in ["KITDECK_LANG", "LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(v) = std::env::var(k) {
            if !v.is_empty() {
                return v.to_lowercase().starts_with("ko");
            }
        }
    }
    false
}

impl App {
    fn t(&self, en: &'static str, ko: &'static str) -> &'static str {
        if self.ko {
            ko
        } else {
            en
        }
    }

    fn event_loop(&mut self, term: &mut DefaultTerminal) -> std::io::Result<()> {
        loop {
            term.draw(|f| self.draw(f))?;
            if event::poll(Duration::from_millis(250))? {
                if let Event::Key(k) = event::read()? {
                    if k.kind == KeyEventKind::Press && self.on_key(k) {
                        return Ok(());
                    }
                }
            }
            let git = self.last_git.elapsed() >= GIT_EVERY;
            if git || self.last_file.elapsed() >= FILE_EVERY {
                self.rescan(git);
            }
        }
    }

    fn rescan(&mut self, git: bool) {
        let keys: Vec<Option<String>> = (0..4)
            .map(|i| self.items(i).get(self.sel[i]).map(Item::key))
            .collect();
        self.snap = self.scanner.scan(git);
        for (i, key) in keys.into_iter().enumerate() {
            if let Some(k) = key {
                if let Some(pos) = self.items(i).iter().position(|it| it.key() == k) {
                    self.sel[i] = pos;
                }
            }
            let n = self.items(i).len();
            self.sel[i] = self.sel[i].min(n.saturating_sub(1));
        }
        self.last_file = Instant::now();
        if git {
            self.last_git = Instant::now();
        }
    }

    fn items(&self, tab: usize) -> Vec<Item<'_>> {
        let s = &self.snap;
        let all: Vec<Item> = match TABS[tab] {
            Tab::Tasks => s
                .tasks
                .iter()
                .filter(|t| self.stage.is_none_or(|st| st == t.stage))
                .map(Item::Task)
                .collect(),
            Tab::Rules => s.rules.iter().map(Item::Doc).collect(),
            Tab::Runtime => s
                .worktrees
                .iter()
                .map(Item::Worktree)
                .chain(s.services.iter().map(Item::Service))
                .collect(),
            Tab::Setup => s
                .setup
                .iter()
                .map(Item::Check)
                .chain(s.loose_runs.iter().map(Item::Run))
                .collect(),
        };
        if self.filter.is_empty() {
            return all;
        }
        let f = self.filter.to_lowercase();
        all.into_iter().filter(|i| i.text().contains(&f)).collect()
    }

    /// Returns true to quit.
    fn on_key(&mut self, k: KeyEvent) -> bool {
        if self.typing {
            match k.code {
                KeyCode::Enter => self.typing = false,
                KeyCode::Esc => {
                    self.typing = false;
                    self.filter.clear();
                }
                KeyCode::Backspace => {
                    self.filter.pop();
                }
                KeyCode::Char(c) => self.filter.push(c),
                _ => {}
            }
            self.sel[self.tab] = 0;
            return false;
        }
        let n = self.items(self.tab).len();
        let sel = &mut self.sel[self.tab];
        match k.code {
            KeyCode::Char('q') => return true,
            KeyCode::Char('c') if k.modifiers.contains(KeyModifiers::CONTROL) => return true,
            KeyCode::Esc if !self.filter.is_empty() || self.stage.is_some() => {
                self.filter.clear();
                self.stage = None;
            }
            KeyCode::Esc => return true,
            KeyCode::Tab | KeyCode::Right | KeyCode::Char('l') => {
                self.tab = (self.tab + 1) % TABS.len()
            }
            KeyCode::BackTab | KeyCode::Left | KeyCode::Char('h') => {
                self.tab = (self.tab + TABS.len() - 1) % TABS.len()
            }
            KeyCode::Char(c @ '1'..='4') => self.tab = c as usize - '1' as usize,
            KeyCode::Down | KeyCode::Char('j') => *sel = (*sel + 1).min(n.saturating_sub(1)),
            KeyCode::Up | KeyCode::Char('k') => *sel = sel.saturating_sub(1),
            KeyCode::Char('g') | KeyCode::Home => *sel = 0,
            KeyCode::Char('G') | KeyCode::End => *sel = n.saturating_sub(1),
            KeyCode::Char('J') | KeyCode::PageDown => self.scroll = self.scroll.saturating_add(10),
            KeyCode::Char('K') | KeyCode::PageUp => self.scroll = self.scroll.saturating_sub(10),
            KeyCode::Char('/') => {
                self.typing = true;
                self.filter.clear();
            }
            KeyCode::Char('f') if TABS[self.tab] == Tab::Tasks => {
                self.stage = match self.stage {
                    None => Some(Stage::ALL[0]),
                    Some(s) => Stage::ALL
                        .iter()
                        .position(|x| *x == s)
                        .and_then(|i| Stage::ALL.get(i + 1))
                        .copied(),
                };
                self.sel[self.tab] = 0;
            }
            KeyCode::Char('r') => self.rescan(true),
            _ => {}
        }
        false
    }

    fn stage_label(&self, s: Stage) -> &'static str {
        match s {
            Stage::Analyzing => self.t("analyzing", "분석 중"),
            Stage::Approved => self.t("approved", "승인됨"),
            Stage::Checked => self.t("checked", "점검"),
            Stage::Verified => self.t("verified", "검증"),
            Stage::HumanVerified => self.t("human ok", "사람 확인"),
            Stage::Other => self.t("other", "기타"),
        }
    }

    fn check_label(&self, id: &str) -> &'static str {
        match id {
            "router" => self.t("router doc", "라우터 문서"),
            "rules" => self.t("rules docs/rules", "규칙 docs/rules"),
            "checks" => self.t("check commands", "점검 명령"),
            "runtime" => self.t("app run config", "앱 실행 설정"),
            "guard" => self.t("guard allow list", "가드 허용 목록"),
            "peer_review" => self.t("peer review config", "동료 리뷰 설정"),
            "screen_profile" => self.t("screen dev profile", "화면 개발 프로필"),
            "project_skills" => self.t("project skills / agents", "프로젝트 스킬 / 에이전트"),
            "devkit_excluded" => self.t(".devkit kept out of Git", ".devkit Git 제외"),
            _ => "?",
        }
    }

    fn check_hint(&self, id: &str) -> &'static str {
        match id {
            "router" | "rules" => "/devkit:setup",
            "checks" => "/devkit:check",
            "runtime" => "/devkit:run-app",
            "guard" => self.t(
                "devkit guard hook reads .devkit/guard.json",
                "devkit 가드 훅이 .devkit/guard.json 을 읽음",
            ),
            "peer_review" => "/devkit:peer-review",
            "screen_profile" => "/devkit:develop-screen",
            "project_skills" => "/devkit:suggest-skills",
            "devkit_excluded" => self.t(
                "add .devkit/ to .git/info/exclude (record_run.py does it on first record)",
                ".git/info/exclude 에 .devkit/ 추가 (record_run.py 가 첫 기록 때 해 줌)",
            ),
            _ => "",
        }
    }

    fn draw(&mut self, f: &mut Frame) {
        let [head, tabs, body, foot] = Layout::vertical([
            Constraint::Length(1),
            Constraint::Length(1),
            Constraint::Min(3),
            Constraint::Length(1),
        ])
        .areas(f.area());
        f.render_widget(Paragraph::new(self.header()), head);

        let titles: Vec<String> = TABS
            .iter()
            .enumerate()
            .map(|(i, t)| {
                let name = match t {
                    Tab::Tasks => self.t("Tasks", "작업"),
                    Tab::Rules => self.t("Rules", "규칙"),
                    Tab::Runtime => self.t("Worktrees·Run", "worktree·실행"),
                    Tab::Setup => self.t("Setup", "세팅"),
                };
                format!("{} {}", i + 1, name)
            })
            .collect();
        f.render_widget(
            Tabs::new(titles)
                .select(self.tab)
                .highlight_style(Style::new().fg(Color::Cyan).add_modifier(Modifier::BOLD)),
            tabs,
        );

        let [left, right] =
            Layout::horizontal([Constraint::Percentage(42), Constraint::Percentage(58)])
                .areas(body);
        let items = self.items(self.tab);
        let sel = self.sel[self.tab].min(items.len().saturating_sub(1));
        let rows: Vec<ListItem> = items.iter().map(|i| ListItem::new(self.row(i))).collect();
        let mut title = format!(" {} ", items.len());
        if let Some(s) = self.stage.filter(|_| TABS[self.tab] == Tab::Tasks) {
            title.push_str(&format!("· {} ", self.stage_label(s)));
        }
        if !self.filter.is_empty() {
            title.push_str(&format!("· /{} ", self.filter));
        }
        let list = List::new(rows)
            .block(Block::new().borders(Borders::RIGHT).title(title))
            .highlight_style(
                Style::new()
                    .bg(Color::DarkGray)
                    .add_modifier(Modifier::BOLD),
            )
            .highlight_symbol("▶ ");
        let mut state = ListState::default().with_selected((!items.is_empty()).then_some(sel));
        let key = items.get(sel).map(Item::key).unwrap_or_default();
        let preview = items
            .get(sel)
            .map(|i| self.preview(i))
            .unwrap_or_else(|| vec![Line::from(self.empty_hint())]);
        f.render_stateful_widget(list, left, &mut state);
        if key != self.preview_key {
            self.preview_key = key;
            self.scroll = 0;
        }
        f.render_widget(
            Paragraph::new(preview)
                .wrap(Wrap { trim: false })
                .scroll((self.scroll, 0))
                .block(Block::new().borders(Borders::NONE)),
            right,
        );
        f.render_widget(
            Paragraph::new(self.footer()).style(Style::new().fg(Color::DarkGray)),
            foot,
        );
    }

    fn header(&self) -> Line<'static> {
        let s = &self.snap;
        let name = Path::new(&s.repo.root)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let mut spans = vec![
            Span::styled(
                " kitdeck ",
                Style::new()
                    .fg(Color::Black)
                    .bg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::raw(" "),
            Span::styled(name, Style::new().add_modifier(Modifier::BOLD)),
        ];
        if s.repo.checkout != s.repo.root {
            let wt = Path::new(&s.repo.checkout)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            spans.push(Span::styled(
                format!(" [{wt}]"),
                Style::new().fg(Color::Magenta),
            ));
        }
        if let Some(b) = &s.repo.branch {
            spans.push(Span::styled(
                format!("  ⎇ {b}"),
                Style::new().fg(Color::Yellow),
            ));
        }
        let ok = s.setup.iter().filter(|c| c.ok).count();
        spans.push(Span::raw(format!(
            "  {} {ok}/{}",
            self.t("setup", "세팅"),
            s.setup.len()
        )));
        spans.push(Span::raw(format!(
            "  {} {}",
            self.t("tasks", "작업"),
            s.tasks.len()
        )));
        if !s.services.is_empty() {
            let up = s.services.iter().filter(|x| x.up).count();
            spans.push(Span::raw(format!(
                "  {} {up}/{}",
                self.t("up", "실행 중"),
                s.services.len()
            )));
        }
        if !s.repo.devkit {
            spans.push(Span::styled(
                format!("  {}", self.t("no .devkit here", ".devkit 없음")),
                Style::new().fg(Color::DarkGray),
            ));
        }
        Line::from(spans)
    }

    fn footer(&self) -> String {
        if self.typing {
            return format!(
                "/{}▏  Enter {}  Esc {}",
                self.filter,
                self.t("keep", "적용"),
                self.t("clear", "지우기")
            );
        }
        self.t(
            " q quit · Tab/1-4 tabs · j/k move · J/K scroll · / filter · f stage · r refresh · read-only",
            " q 종료 · Tab/1-4 탭 · j/k 이동 · J/K 스크롤 · / 찾기 · f 단계 · r 새로고침 · 읽기 전용",
        )
        .to_string()
    }

    fn empty_hint(&self) -> &'static str {
        match TABS[self.tab] {
            Tab::Tasks => self.t(
                "No tasks in .devkit/work — /devkit:analyze starts one.",
                ".devkit/work 에 작업이 없습니다 — /devkit:analyze 로 시작합니다.",
            ),
            Tab::Rules => self.t(
                "No CLAUDE.md or docs/rules — /devkit:setup lays them down.",
                "CLAUDE.md·docs/rules 가 없습니다 — /devkit:setup 으로 만듭니다.",
            ),
            Tab::Runtime => self.t(
                "No worktrees or run-app services.",
                "worktree 나 run-app 서비스가 없습니다.",
            ),
            Tab::Setup => "",
        }
    }

    fn row(&self, item: &Item) -> Line<'static> {
        match item {
            Item::Task(t) => {
                let mut spans = vec![
                    Span::styled(pad(self.stage_label(t.stage), 10), stage_style(t.stage)),
                    verdict_span(t.verdict.as_deref()),
                    Span::styled(
                        format!("{:>4} ", age(t.updated)),
                        Style::new().fg(Color::DarkGray),
                    ),
                    Span::raw(t.id.clone()),
                ];
                if t.open_questions > 0 {
                    spans.push(Span::styled(
                        format!(" ?{}", t.open_questions),
                        Style::new().fg(Color::Yellow),
                    ));
                }
                if t.edited_after_approval {
                    spans.push(Span::styled(" ✎", Style::new().fg(Color::Magenta)));
                }
                Line::from(spans)
            }
            Item::Doc(d) => Line::from(vec![
                Span::styled(pad(d.group, 7), Style::new().fg(Color::DarkGray)),
                Span::raw(d.name.clone()),
            ]),
            Item::Worktree(w) => {
                let name = Path::new(&w.path)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let changes = match w.changes {
                    Some(0) => Span::styled(" ✓", Style::new().fg(Color::Green)),
                    Some(n) => Span::styled(format!(" ±{n}"), Style::new().fg(Color::Yellow)),
                    None => Span::styled(
                        format!(" {}", self.t("missing", "없음")),
                        Style::new().fg(Color::Red),
                    ),
                };
                Line::from(vec![
                    Span::styled(
                        if w.current { "● " } else { "  " },
                        Style::new().fg(Color::Magenta),
                    ),
                    Span::raw(format!("{name}  ")),
                    Span::styled(
                        w.branch.clone().unwrap_or_default(),
                        Style::new().fg(Color::Yellow),
                    ),
                    changes,
                ])
            }
            Item::Service(s) => Line::from(vec![
                Span::styled(
                    if s.up { "▲ " } else { "▽ " },
                    Style::new().fg(if s.up { Color::Green } else { Color::DarkGray }),
                ),
                Span::raw(format!("{}/{}", s.instance, s.name)),
                Span::styled(
                    s.port.map(|p| format!(" :{p}")).unwrap_or_default(),
                    Style::new().fg(Color::Cyan),
                ),
            ]),
            Item::Check(c) => Line::from(vec![
                Span::styled(
                    if c.ok { "✓ " } else { "· " },
                    Style::new().fg(if c.ok { Color::Green } else { Color::DarkGray }),
                ),
                Span::raw(self.check_label(c.id)),
                Span::styled(
                    if c.detail.is_empty() {
                        String::new()
                    } else {
                        format!("  {}", c.detail)
                    },
                    Style::new().fg(Color::DarkGray),
                ),
            ]),
            Item::Run(r) => Line::from(vec![
                Span::styled(
                    format!("{} ", self.t("run", "기록")),
                    Style::new().fg(Color::DarkGray),
                ),
                Span::raw(pad(&r.kind, 9)),
                verdict_span(Some(&r.verdict)),
            ]),
        }
    }

    fn preview(&self, item: &Item) -> Vec<Line<'static>> {
        let dim = Style::new().fg(Color::DarkGray);
        let mut out: Vec<Line<'static>> = Vec::new();
        match item {
            Item::Task(t) => {
                out.push(Line::styled(
                    format!("{}  {}", t.id, t.title),
                    Style::new().add_modifier(Modifier::BOLD),
                ));
                let mut l = vec![
                    Span::styled(self.stage_label(t.stage), stage_style(t.stage)),
                    Span::raw(" "),
                    verdict_span(t.verdict.as_deref()),
                ];
                l.push(Span::raw(if t.approved {
                    self.t(" · approved copy", " · 승인본 있음")
                } else {
                    ""
                }));
                if t.edited_after_approval {
                    l.push(Span::styled(
                        self.t(" · edited after approval", " · 승인 후 수정됨"),
                        Style::new().fg(Color::Magenta),
                    ));
                }
                if t.open_questions > 0 {
                    l.push(Span::styled(
                        format!(
                            " · {} {}",
                            self.t("open questions", "확인 필요"),
                            t.open_questions
                        ),
                        Style::new().fg(Color::Yellow),
                    ));
                }
                out.push(Line::from(l));
                out.push(Line::styled(t.path.clone(), dim));
                if !t.runs.is_empty() {
                    out.push(Line::raw(""));
                    for r in &t.runs {
                        out.push(run_line(r));
                    }
                }
                if let Some(doc) = &t.doc {
                    out.push(Line::raw(""));
                    out.push(Line::styled(
                        format!(
                            "── {}",
                            Path::new(doc)
                                .file_name()
                                .unwrap_or_default()
                                .to_string_lossy()
                        ),
                        dim,
                    ));
                    out.extend(markdown(&scan::read_text(Path::new(doc))));
                }
            }
            Item::Doc(d) => {
                out.push(Line::styled(d.path.clone(), dim));
                out.extend(markdown(&scan::read_text(Path::new(&d.path))));
            }
            Item::Worktree(w) => {
                out.push(Line::styled(
                    w.path.clone(),
                    Style::new().add_modifier(Modifier::BOLD),
                ));
                out.push(Line::raw(format!(
                    "branch  {}",
                    w.branch.as_deref().unwrap_or("-")
                )));
                out.push(Line::raw(format!("HEAD    {}", w.head)));
                out.push(Line::raw(match w.changes {
                    Some(n) => format!("{}  {n}", self.t("changes", "변경")),
                    None => self
                        .t(
                            "folder missing (git worktree prune)",
                            "폴더 없음 (git worktree prune)",
                        )
                        .to_string(),
                }));
            }
            Item::Service(s) => {
                out.push(Line::styled(
                    format!("{}/{}", s.instance, s.name),
                    Style::new().add_modifier(Modifier::BOLD),
                ));
                let up = if s.up {
                    self.t("up", "실행 중")
                } else {
                    self.t("down", "멈춤")
                };
                out.push(Line::raw(format!(
                    "{up} · {} · pid {}",
                    s.mode.as_deref().unwrap_or("-"),
                    s.pid.map_or("-".into(), |p| p.to_string())
                )));
                if let Some(o) = &s.open {
                    out.push(Line::styled(o.clone(), Style::new().fg(Color::Cyan)));
                }
                out.push(Line::styled(
                    format!(
                        "commit {} · {}",
                        s.commit.as_deref().unwrap_or("-"),
                        s.started_at.as_deref().unwrap_or("-")
                    ),
                    dim,
                ));
                if let Some(log) = &s.log {
                    out.push(Line::raw(""));
                    out.push(Line::styled(format!("── {log}"), dim));
                    out.extend(
                        scan::tail(Path::new(log), 200)
                            .lines()
                            .map(|l| Line::raw(l.to_string())),
                    );
                }
            }
            Item::Check(c) => {
                out.push(Line::styled(
                    self.check_label(c.id),
                    Style::new().add_modifier(Modifier::BOLD),
                ));
                out.push(Line::raw(if c.ok {
                    self.t("present", "있음")
                } else {
                    self.t("missing", "없음")
                }));
                if let Some(p) = &c.path {
                    out.push(Line::styled(p.clone(), dim));
                }
                out.push(Line::raw(""));
                out.push(Line::styled(
                    format!("→ {}", self.check_hint(c.id)),
                    Style::new().fg(Color::Cyan),
                ));
            }
            Item::Run(r) => {
                out.push(run_line(r));
                out.push(Line::styled(r.path.clone(), dim));
                out.extend(
                    scan::read_text(Path::new(&r.path))
                        .lines()
                        .map(|l| Line::raw(l.to_string())),
                );
            }
        }
        out
    }
}

/// Left-aligns to a display width (Korean letters take two columns).
fn pad(s: &str, width: usize) -> String {
    let w = unicode_width::UnicodeWidthStr::width(s);
    format!("{s}{}", " ".repeat(width.saturating_sub(w)))
}

fn run_line(r: &Run) -> Line<'static> {
    let when = r
        .finished_at
        .as_deref()
        .map(|s| s.chars().take(16).collect::<String>().replace('T', " "))
        .unwrap_or_default();
    let mut v = vec![
        Span::raw(pad(&r.kind, 9)),
        verdict_span(Some(&r.verdict)),
        Span::styled(
            format!(
                "{} {} {} ",
                r.branch.as_deref().unwrap_or(""),
                r.commit.as_deref().unwrap_or(""),
                when
            ),
            Style::new().fg(Color::DarkGray),
        ),
    ];
    if r.by.as_deref() == Some("user") {
        v.push(Span::styled("👤 ", Style::new()));
    }
    v.push(Span::raw(r.summary.clone()));
    Line::from(v)
}

fn verdict_span(v: Option<&str>) -> Span<'static> {
    let (text, color) = match v {
        Some("PASS") => ("PASS", Color::Green),
        Some("FAIL") => ("FAIL", Color::Red),
        Some("PARTIAL") => ("PART", Color::Yellow),
        Some(_) => ("?   ", Color::DarkGray),
        None => ("    ", Color::DarkGray),
    };
    Span::styled(
        format!("{text} "),
        Style::new().fg(color).add_modifier(Modifier::BOLD),
    )
}

fn stage_style(s: Stage) -> Style {
    Style::new().fg(match s {
        Stage::Analyzing => Color::Blue,
        Stage::Approved => Color::Cyan,
        Stage::Checked => Color::Yellow,
        Stage::Verified => Color::Green,
        Stage::HumanVerified => Color::LightGreen,
        Stage::Other => Color::DarkGray,
    })
}

fn age(secs: u64) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let d = now.saturating_sub(secs);
    match d {
        0..=59 => "now".into(),
        60..=3599 => format!("{}m", d / 60),
        3600..=86399 => format!("{}h", d / 3600),
        _ => format!("{}d", d / 86400),
    }
}

/// Light markdown styling: headings, checkboxes, code fences. Enough to scan a doc, not a renderer.
fn markdown(text: &str) -> Vec<Line<'static>> {
    let mut fence = false;
    text.lines()
        .map(|raw| {
            let l = raw.replace('\t', "    ");
            if l.trim_start().starts_with("```") {
                fence = !fence;
                return Line::styled(l, Style::new().fg(Color::DarkGray));
            }
            if fence {
                return Line::styled(l, Style::new().fg(Color::Gray));
            }
            if l.starts_with('#') {
                return Line::styled(l, Style::new().fg(Color::Cyan).add_modifier(Modifier::BOLD));
            }
            let t = l.trim_start();
            if t.starts_with("- [ ]") {
                return Line::styled(l, Style::new().fg(Color::Yellow));
            }
            if t.starts_with("- [x]") {
                return Line::styled(l, Style::new().fg(Color::DarkGray));
            }
            if t.starts_with('|') {
                return Line::styled(l, Style::new().fg(Color::White));
            }
            Line::raw(l)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use ratatui::backend::TestBackend;
    use ratatui::crossterm::event::KeyEventState;
    use ratatui::Terminal;

    fn screen(app: &mut App, w: u16, h: u16) -> String {
        let mut term = Terminal::new(TestBackend::new(w, h)).unwrap();
        term.draw(|f| app.draw(f)).unwrap();
        let buf = term.backend().buffer().clone();
        (0..h)
            .map(|y| {
                let mut line = String::new();
                let mut x = 0;
                while x < w {
                    let sym = buf[(x, y)].symbol();
                    line.push_str(sym);
                    x += unicode_width::UnicodeWidthStr::width(sym).max(1) as u16;
                }
                line.trim_end().to_string()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn press(app: &mut App, c: KeyCode) -> bool {
        app.on_key(KeyEvent {
            code: c,
            modifiers: KeyModifiers::NONE,
            kind: KeyEventKind::Press,
            state: KeyEventState::NONE,
        })
    }

    fn fixture() -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("kitdeck-ui-{}", std::process::id()));
        let put = |rel: &str, body: &str| {
            let f = p.join(rel);
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, body).unwrap();
        };
        put("CLAUDE.md", "# Router\n");
        put("docs/rules/git.md", "# Git rules\n");
        put(
            ".devkit/work/2026-12-01-login/analysis.md",
            "# 2026-12-01-login Login page\n\n## Needs confirmation\n- [ ] token ttl\n",
        );
        put(
            ".devkit/work/2026-12-01-login/runs/20261201T000000Z-checks.json",
            r#"{"schema":"devkit.run/1","kind":"checks","verdict":"FAIL","summary":"lint 2 errors"}"#,
        );
        p
    }

    #[test]
    fn renders_tabs_filters_and_quits() {
        let p = fixture();
        let sc = Scanner::new(&p);
        let mut sc2 = sc;
        let snap = sc2.scan(true);
        let mut app = App::new(sc2, snap, true);
        let s = screen(&mut app, 110, 20);
        assert!(s.contains("kitdeck") && s.contains("1 작업"), "{s}");
        assert!(
            s.contains("점검") && s.contains("FAIL") && s.contains("?1"),
            "{s}"
        );
        assert!(
            s.contains("lint 2 errors") && s.contains("Login page"),
            "{s}"
        );
        press(&mut app, KeyCode::Char('2'));
        assert!(screen(&mut app, 110, 20).contains("git.md"));
        press(&mut app, KeyCode::Char('/'));
        for c in "zzz".chars() {
            press(&mut app, KeyCode::Char(c));
        }
        press(&mut app, KeyCode::Enter);
        assert_eq!(app.items(app.tab).len(), 0);
        assert!(
            !press(&mut app, KeyCode::Esc),
            "first Esc clears the filter"
        );
        assert_eq!(app.items(app.tab).len(), 2);
        press(&mut app, KeyCode::Char('4'));
        assert!(screen(&mut app, 110, 20).contains("/devkit:setup"));
        assert!(press(&mut app, KeyCode::Char('q')));
        let _ = std::fs::remove_dir_all(&p);
    }

    /// Prints every tab for a real repo: KITDECK_RENDER=<path> cargo test render_real -- --ignored --nocapture
    #[test]
    #[ignore]
    fn render_real() {
        let path = std::env::var("KITDECK_RENDER").expect("KITDECK_RENDER");
        let mut sc = Scanner::new(Path::new(&path));
        let snap = sc.scan(true);
        let mut app = App::new(sc, snap, korean());
        for tab in ['1', '2', '3', '4'] {
            press(&mut app, KeyCode::Char(tab));
            if tab == '3' {
                press(&mut app, KeyCode::Char('j'));
            }
            println!("===== tab {tab}\n{}", screen(&mut app, 150, 34));
        }
    }
}
