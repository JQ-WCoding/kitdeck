// kitdeck's devkit panel model: turns a `kitdeck --json` snapshot and the devkit plugin into
// the rows each tab lists. Ported from kitdeck's ui/app.js (items, overview, ruleTree); no UI here.

// A task is shown as a record (what ran last and what it said), not as a stage toward "done":
// people end a Claude session without closing anything, so a lifecycle can't be read from files.
export const KIND = { checks: "점검", verifier: "검증", runtime: "동작 확인", db: "DB 확인", baseline: "기준 비교", up: "앱 실행" };
export const RECENT_DAYS = 7, OLD_DAYS = 14;
const DAY = 86400;
export const VERD = { PASS: "ansi2", FAIL: "ansi1", PARTIAL: "ansi3" };
export const MIN_DEVKIT = "0.20.0";
export const DEVKIT_CMD = {
  install: ["claude plugin install devkit --marketplace JQ-WCoding/devkit"],
  update: ["claude plugin marketplace update devkit", "claude plugin update devkit@devkit"],
};
export const CHECK = {
  // The plugin check reads Claude Code's plugin list; Codex installs devkit separately (codex plugin add devkit@devkit).
  devkit_install: ["devkit 플러그인 (Claude Code)", DEVKIT_CMD.install.join("; ")],
  devkit_update: ["devkit 플러그인 (Claude Code) " + MIN_DEVKIT + "+", DEVKIT_CMD.update.join("; ")],
  router: ["라우터 문서", "setup 스킬로 만듭니다"],
  rules: ["규칙 (docs/rules)", "setup 스킬로 만듭니다"],
  checks: ["린트·테스트 명령", "check 스킬 첫 실행 때 한 번 확인받아 .devkit/checks.md 에 적습니다. 규칙 문서에 명령이 있으면 필요 없습니다"],
  runtime: ["앱 실행 설정", "run-app 스킬 첫 실행 때 만듭니다. 앱을 띄우지 않는 저장소면 필요 없습니다"],
  guard: ["가드 허용 목록", "기본 규칙으로 충분합니다. 예외가 필요할 때만 .devkit/guard.json 에 적습니다"],
  peer_review: ["동료 리뷰 설정", "peer-review 스킬을 쓸 때 만듭니다"],
  screen_profile: ["화면 개발 프로필", "develop-screen 스킬을 쓸 때 만듭니다"],
  project_skills: ["프로젝트 스킬 / 에이전트", "선택입니다. 반복 작업이 보이면 suggest-skills 스킬로 추가합니다"],
  devkit_excluded: [".devkit Git 제외", "첫 기록을 남길 때 record_run.py 가 .git/info/exclude 에 .devkit/ 를 넣습니다"],
};
export const GROUP = {
  flow_start: "세팅", flow_build: "분석 · 개발", flow_check: "점검 · 실행", flow_ship: "커밋 · PR", flow_review: "리뷰",
  flow_tidy: "정리", flow_other: "그 밖의 devkit 스킬", proj_skill: "이 프로젝트 스킬",
  tree: "라우터에서 연결된 문서", orphan: "라우터에서 연결되지 않은 문서",
  router: "라우터", rules: "docs/rules", guide: "docs/guide", agent: "에이전트", skill: "프로젝트 스킬",
  ov_now: "지금 상태", ov_work: "이번 주 작업", ov_look: "확인할 것", ov_runs: "최근 실행 기록",
  t_recent: "최근 7일", t_older: "8 – 14일", t_old: "14일 넘게 안 건드림 — 보관해도 되는 기록",
  co: "Checkout · 서버", svc_gone: "지워진 worktree의 서버 기록", chk: "필수 세팅", chk_later: "쓸 때 생김 — 해당 스킬이 처음 쓸 때 만들거나 물어봅니다", run: "분석 없는 실행 기록",
};
// [id, label, icon, tip]
export const TABS = [
  ["overview", "개요", "activity", "이 저장소의 지금 상태와 확인할 것"],
  ["rules", "규칙", "book-open", "라우터(CLAUDE.md · AGENTS.md)와 연결된 규칙 문서"],
  ["skills", "스킬", "wand-sparkles", "devkit 스킬과 프로젝트 스킬 — Claude Code는 /, Codex는 $ 로 호출"],
  ["tasks", "작업 기록", "list-checks", "devkit 작업별 기록 — 분석 문서와 점검·검증 결과"],
  ["run", "실행", "server", "Worktree 와 run-app 서비스"],
  ["setup", "세팅", "settings", "이 저장소의 devkit 세팅"],
];
const SKILL_FLOW = [
  ["flow_start", ["setup", "suggest-skills", "improve-skill"]],
  ["flow_build", ["analyze", "develop", "develop-screen", "parallel-work"]],
  ["flow_check", ["check", "run-app"]],
  ["flow_ship", ["commit", "push", "pr-publish"]],
  ["flow_review", ["peer-review"]],
  ["flow_tidy", ["clean-temp"]],
];
export const HIDDEN_SKILLS = ["using-devkit"];
export const DOCCOLOR = { router: "accent", rules: "ansi6", guide: "dim", skill: "ansi5", agent: "ansi3" };

export function base(p) { const a = String(p).split(/[\\/]/); return a[a.length - 1] || p; }
export function age(secs) {
  const d = Math.max(0, Math.floor(Date.now() / 1000) - secs);
  if (d < 60) return "방금";
  if (d < 3600) return Math.floor(d / 60) + "분";
  if (d < 86400) return Math.floor(d / 3600) + "시간";
  return Math.floor(d / 86400) + "일";
}
export function when(s) { return s ? String(s).slice(0, 16).replace("T", " ") : ""; }
function older(a, b) {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}
export function devkitNeed(plugin) { return !plugin ? "install" : older(plugin.version, MIN_DEVKIT) ? "update" : null; }
// Setup a repo needs before devkit works well; every other row is made by its skill on first use.
export const REQUIRED = ["router", "rules"];
// devkit_install / devkit_update: the plugin row, listed only while it is missing or old.
export function required(c) { return c.id === "devkit_install" || c.id === "devkit_update" || REQUIRED.indexOf(c.id) >= 0; }
// [ok, total] over the required rows.
export function setupScore(s, plugin) {
  const rows = (plugin === undefined ? s.setup : setupRows(s, plugin)).filter(required);
  return [rows.filter((c) => c.ok).length, rows.length];
}
export function setupGaps(s, plugin) { return (plugin === undefined ? s.setup : setupRows(s, plugin)).some((c) => required(c) && !c.ok); }
export function setupRows(s, plugin) {
  const need = devkitNeed(plugin);
  return (need ? [{ id: "devkit_" + need, ok: false, detail: need === "install" ? "설치 안 됨" : plugin.version + " < " + MIN_DEVKIT }] : []).concat(s.setup);
}
// The newest record of a task, app starts left out (they say the app ran, not what was checked).
export function lastRun(d) {
  return d.runs.filter((r) => r.kind !== "up").sort((a, b) => (a.finished_at || "").localeCompare(b.finished_at || "")).pop() || null;
}
// [label, color]: the newest result, or the analysis when nothing ran yet.
export function taskLine(d) {
  const r = lastRun(d);
  if (!r) return [d.approved ? "분석 승인됨" : d.doc ? "분석 중" : "기록", "muted"];
  return [(KIND[r.kind] || r.kind) + " " + (r.verdict === "PARTIAL" ? "PART" : r.verdict || ""), VERD[r.verdict] || "muted"];
}
// A server's state, its colour and a note: running (on the configured port or not), starting, its port taken, or stopped.
export function svcLine(d) {
  if (d.up && d.want && d.port !== d.want) return ["다른 포트", "ansi3", "지정 :" + d.want + " → 실제 :" + d.port];
  if (d.up) return ["실행 중", "ansi2", (d.want ? "지정 포트대로" : "") + (d.external ? (d.want ? " · " : "") + "직접 띄움" : "")];
  if (d.starting) return ["켜는 중", "ansi3", "포트가 열리기를 기다리는 중"];
  if (d.conflict) return ["포트 사용 중", "ansi1", ":" + d.want + " 을 다른 프로세스가 사용 · " + d.conflict];
  return ["멈춤", "dim", ""];
}
export function svcBad(d) { return !d.up ? !!d.conflict : !!d.want && d.port !== d.want; }
// The servers of one checkout in a few words.
export function svcSum(svcs) {
  if (!svcs.length) return "서버 안 띄움";
  const up = svcs.filter((v) => v.up).length, bad = svcs.some(svcBad);
  return (up ? "서버 " + up + "/" + svcs.length + " 실행 중" : svcs.some((v) => v.starting) ? "서버 켜는 중" : "서버 멈춤") + (bad ? " · 포트 확인 필요" : "");
}
// Whether run-app has something to stop here; it cannot stop a server started outside it.
export function canStop(s) { return s.services.some((v) => (v.up || v.starting) && !v.external); }
export function daysAgo(d) { return (Date.now() / 1000 - d.updated) / DAY; }
export function isOld(d) { return daysAgo(d) > OLD_DAYS; }

// An agent reads rules from the router (CLAUDE.md, or AGENTS.md that points to it) down its links: the tree, then the rest.
// "always" follows Claude Code's @imports; Codex reads only the router at start and opens the rest by link.
export function ruleTree(s, fold) {
  const by = {}, seen = {}, rows = [];
  s.rules.forEach((d) => { by[d.path] = d; });
  function walk(d, depth, group, hidden, mode, last) {
    seen[d.path] = true;
    const row = { d, depth, group, kids: false, hidden: !!hidden, mode, last };
    rows.push(row);
    const always = mode === "always";
    const kids = (d.imports || []).map((p) => [by[p], always ? "always" : "demand"])
      .concat(d.links.map((p) => [by[p], "demand"]))
      .filter((k) => k[0] && !seen[k[0].path]);
    kids.forEach((k) => { seen[k[0].path] = true; });
    row.kids = kids.length > 0;
    kids.forEach((k, i) => walk(k[0], depth + 1, group, hidden || fold["d|" + d.path], k[1], i === kids.length - 1));
  }
  s.rules.filter((d) => d.group === "router").forEach((d) => walk(d, 0, "tree", false, "always", true));
  ["rules", "guide", "skill", "agent"].forEach((g) => {
    s.rules.filter((d) => d.group === g && !seen[d.path]).forEach((d) => walk(d, 0, g === "rules" ? "orphan" : g, false, g === "rules" || g === "guide" ? "none" : "", true));
  });
  rows.forEach((r, i) => { let n = 0; for (let j = i + 1; j < rows.length && rows[j].depth > r.depth && rows[j].group === r.group; j++) n++; r.desc = n; });
  return rows;
}

// Rows of one tab: {key, kind, group, d, ...}; the view draws them by kind.
export function items(s, plugin, tab, opts) {
  if (!s) return [];
  opts = opts || {};
  const fold = opts.fold || {};
  if (tab === "overview") return overview(s, plugin, fold);
  const f = (opts.filter || "").toLowerCase();
  const keep = (text) => !f || text.toLowerCase().indexOf(f) >= 0;
  const out = [];
  if (tab === "tasks") {
    s.tasks.slice().sort((a, b) => b.updated - a.updated).forEach((x) => {
      if (!keep(x.id + " " + x.title)) return;
      const days = daysAgo(x);
      out.push({ key: "t:" + x.id, kind: "task", d: x, group: days <= RECENT_DAYS ? "t_recent" : days <= OLD_DAYS ? "t_older" : "t_old" });
    });
  } else if (tab === "rules") {
    ruleTree(s, fold).forEach((r) => {
      const d = r.d;
      if (d.group === "skill" && r.group === "skill") return;
      if (!keep(d.group + " " + d.name + " " + d.title)) return;
      out.push({ key: "d:" + d.path, kind: "doc", d, r, group: r.group, hidden: r.hidden && !f });
    });
  } else if (tab === "skills") {
    const list = plugin ? plugin.skills.filter((k) => HIDDEN_SKILLS.indexOf(k.name) < 0) : [];
    const placed = {};
    // cmd is Claude Code's form, codex Codex's ($devkit:<name>); project skills come from .claude/skills, which Codex does not read.
    const row = (k, group, cmd, proj, codex) => { if (keep(k.name + " " + (k.description || ""))) out.push({ key: "k:" + cmd, kind: "skill", d: k, cmd, codex, proj, group }); };
    SKILL_FLOW.forEach(([g, names]) => names.forEach((n) => { const k = list.find((x) => x.name === n); if (k) { placed[n] = 1; row(k, g, "/devkit:" + n, false, "$devkit:" + n); } }));
    list.forEach((k) => { if (!placed[k.name]) row(k, "flow_other", "/devkit:" + k.name, false, "$devkit:" + k.name); });
    s.rules.filter((d) => d.group === "skill").forEach((d) => row({ name: d.name, description: d.summary, hint: "", path: d.path }, "proj_skill", "/" + d.name, true, null));
  } else if (tab === "run") {
    // run-app runs one instance per checkout: "main" for the main checkout (git lists it first),
    // the folder name for a worktree. Each checkout is listed with its own servers under it.
    const placed = {};
    s.worktrees.forEach((w, i) => {
      const inst = i === 0 ? "main" : base(w.path);
      const svcs = s.services.filter((v) => v.instance === inst);
      svcs.forEach((v) => { placed[v.instance + "/" + v.name] = 1; });
      if (!keep(w.path + " " + (w.branch || "") + " " + svcs.map((v) => v.name).join(" "))) return;
      out.push({ key: "w:" + w.path, kind: "wt", d: w, main: i === 0, svcs, group: "co" });
      svcs.forEach((v) => out.push({ key: "s:" + v.instance + "/" + v.name, kind: "svc", d: v, sub: true, group: "co" }));
    });
    s.services.forEach((v) => { if (!placed[v.instance + "/" + v.name] && keep(v.instance + " " + v.name)) out.push({ key: "s:" + v.instance + "/" + v.name, kind: "svc", d: v, group: "svc_gone" }); });
  } else {
    setupRows(s, plugin).slice().sort((a, b) => required(b) - required(a)).forEach((c) => { if (keep((CHECK[c.id] || [c.id])[0])) out.push({ key: "c:" + c.id, kind: "chk", d: c, group: required(c) ? "chk" : "chk_later" }); });
    s.loose_runs.forEach((r) => out.push({ key: "r:" + r.path, kind: "run", d: r, group: "run" }));
  }
  return out;
}

// Overview: a short list pulled from the other tabs; each row previews the item it points to.
function overview(s, plugin, fold) {
  const out = [], pools = {};
  const find = (tab, key) => { pools[tab] = pools[tab] || items(s, plugin, tab, { fold }); return pools[tab].find((i) => i.key === key); };
  const row = (group, tab, key, dot, t1, t2, side) => {
    const target = find(tab, key);
    if (target) out.push({ key: "o:" + group + ":" + key, kind: "ov", group, target, tab, dot, t1, t2, side });
  };
  s.worktrees.forEach((w) => {
    if (!w.current && !w.changes) return;
    row("ov_now", "run", "w:" + w.path, w.current ? "ansi5" : "border", (w.branch || base(w.path)) + (w.current ? "" : "  · worktree"), base(w.path),
      w.changes == null ? null : w.changes ? ["±" + w.changes, "ansi3"] : ["변경 없음", "ansi2"]);
  });
  s.services.forEach((v) => { if (v.up) row("ov_now", "run", "s:" + v.instance + "/" + v.name, svcLine(v)[1], v.instance + "/" + v.name, [svcLine(v)[0], svcLine(v)[2]].filter(Boolean).join(" · "), v.port ? [":" + v.port, "dim"] : null); });
  // The tasks touched this week, newest first, each with what ran last.
  s.tasks.slice().sort((a, b) => b.updated - a.updated).filter((x) => daysAgo(x) <= RECENT_DAYS).slice(0, 5).forEach((x) => {
    const line = taskLine(x);
    const notes = [x.remaining_count ? "남은 확인 " + x.remaining_count : "", x.open_questions ? "질문 " + x.open_questions : "", age(x.updated)].filter(Boolean).join(" · ");
    row("ov_work", "tasks", "t:" + x.id, line[1], x.title || x.id, notes, { pill: line });
  });
  setupRows(s, plugin).forEach((c) => { if (!c.ok && required(c)) row("ov_look", "setup", "c:" + c.id, "ansi3", (CHECK[c.id] || [c.id])[0], c.id.indexOf("devkit_") === 0 ? c.detail : "아직 세팅 안 됨"); });
  s.services.forEach((v) => { if (svcBad(v)) row("ov_look", "run", "s:" + v.instance + "/" + v.name, svcLine(v)[1], v.instance + "/" + v.name, svcLine(v)[2]); });
  ruleTree(s, fold).forEach((r) => { if (r.mode === "none") row("ov_look", "rules", "d:" + r.d.path, "ansi3", r.d.title || r.d.name, "아무 데서도 연결 안 된 규칙 문서"); });
  const runs = [];
  s.tasks.forEach((x) => x.runs.forEach((r) => runs.push([r, "tasks", "t:" + x.id, x.title || x.id])));
  s.loose_runs.forEach((r) => runs.push([r, "setup", "r:" + r.path, "분석 없음"]));
  runs.sort((a, b) => (b[0].finished_at || "").localeCompare(a[0].finished_at || ""));
  // App starts say the app ran, not what was checked.
  for (let i = runs.length - 1; i >= 0; i--) if (runs[i][0].kind === "up") runs.splice(i, 1);
  runs.slice(0, 6).forEach(([r, tab, key, label]) => {
    row("ov_runs", tab, key, r.verdict === "PASS" ? "ansi2" : r.verdict === "FAIL" ? "ansi1" : "ansi3", (KIND[r.kind] || r.kind) + (r.by === "user" ? " 👤" : ""), label,
      { verdict: r.verdict, age: age(Date.parse(r.finished_at) / 1000) });
  });
  return out;
}
