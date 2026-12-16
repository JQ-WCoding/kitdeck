// kitdeck's devkit panel model: turns a `kitdeck --json` snapshot and the devkit plugin into
// the rows each tab lists. Ported from kitdeck's ui/app.js (items, overview, ruleTree); no UI here.

export const STAGES = ["analyzing", "approved", "checked", "tried", "verified", "done", "other"];
// [label, theme color name]
export const STAGE = {
  analyzing: ["분석", "muted"], approved: ["승인", "muted"], checked: ["점검", "muted"],
  tried: ["동작 확인", "ansi6"], verified: ["검증", "ansi3"], done: ["완료", "ansi2"], other: ["기타", "dim"],
};
export const VERD = { PASS: "ansi2", FAIL: "ansi1", PARTIAL: "ansi3" };
export const MIN_DEVKIT = "0.20.0";
export const DEVKIT_CMD = {
  install: ["claude plugin install devkit --marketplace JQ-WCoding/devkit"],
  update: ["claude plugin marketplace update devkit", "claude plugin update devkit@devkit"],
};
export const CHECK = {
  devkit_install: ["devkit 플러그인", DEVKIT_CMD.install.join("; ")],
  devkit_update: ["devkit 플러그인 " + MIN_DEVKIT + "+", DEVKIT_CMD.update.join("; ")],
  router: ["라우터 문서", "/devkit:setup"],
  rules: ["규칙 (docs/rules)", "/devkit:setup"],
  checks: ["린트·테스트 명령", "/devkit:check 첫 실행 때 한 번 확인받아 .devkit/checks.md 에 적습니다"],
  runtime: ["앱 실행 설정", "/devkit:run-app"],
  guard: ["가드 허용 목록", "devkit 가드 훅이 .devkit/guard.json 을 읽습니다"],
  peer_review: ["동료 리뷰 설정", "/devkit:peer-review"],
  screen_profile: ["화면 개발 프로필", "/devkit:develop-screen"],
  project_skills: ["프로젝트 스킬 / 에이전트", "/devkit:suggest-skills"],
  devkit_excluded: [".devkit Git 제외", ".git/info/exclude 에 .devkit/ 추가 (record_run.py 가 첫 기록 때 해 줍니다)"],
};
export const GROUP = {
  flow_start: "세팅", flow_build: "분석 · 개발", flow_check: "점검 · 실행", flow_ship: "커밋 · PR", flow_review: "리뷰",
  flow_tidy: "정리", flow_other: "그 밖의 devkit 스킬", proj_skill: "이 프로젝트 스킬",
  tree: "라우터에서 시작 — Claude가 따라갈 수 있는 링크", orphan: "라우터에서 닿지 않는 문서",
  router: "라우터", rules: "docs/rules", guide: "docs/guide", agent: "에이전트", skill: "프로젝트 스킬",
  ov_now: "지금 상태", ov_look: "확인할 것", ov_runs: "최근 실행 기록",
  wt: "Worktree", svc: "run-app 서비스", chk: "체크리스트", run: "분석 없는 실행 기록",
};
// [id, label, icon, tip]
export const TABS = [
  ["overview", "개요", "activity", "이 저장소의 지금 상태와 확인할 것"],
  ["rules", "규칙", "book-open", "CLAUDE.md 와 연결된 규칙 문서"],
  ["skills", "스킬", "wand-sparkles", "devkit 스킬과 프로젝트 스킬 — Claude에서 실행"],
  ["tasks", "분석 기록", "list-checks", "devkit:analyze 가 .devkit/work 에 남긴 기록과 진행 단계"],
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
export function setupRows(s, plugin) {
  const need = devkitNeed(plugin);
  return (need ? [{ id: "devkit_" + need, ok: false, detail: need === "install" ? "설치 안 됨" : plugin.version + " < " + MIN_DEVKIT }] : []).concat(s.setup);
}
// [label, color] of an analysis's pill: its status line decides the wording when a verifier ran
export function stagePill(st, d) {
  const s = STAGE[st] || STAGE.other;
  let label = s[0], c = s[1];
  if (d && st === "verified") {
    if (d.stale) { label = "재검증 필요"; c = "ansi3"; }
    else if (d.verdict === "FAIL") { label = "검증 실패"; c = "ansi1"; }
    else if (d.blocked_by) { label = (d.blocked_by === "checks" ? "점검" : "동작 확인") + " 실패"; c = "ansi1"; }
  }
  if (d && st === "done" && d.remaining_count) label += " · 남음 " + d.remaining_count;
  return [label, c];
}

// Claude reads rules from the router (CLAUDE.md) down its links: the reading order as a tree, then the rest.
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
    s.tasks.forEach((x) => {
      if (opts.stage && x.stage !== opts.stage) return;
      if (!keep(x.id + " " + x.title)) return;
      out.push({ key: "t:" + x.id, kind: "task", d: x });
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
    const row = (k, group, cmd, proj) => { if (keep(k.name + " " + (k.description || ""))) out.push({ key: "k:" + cmd, kind: "skill", d: k, cmd, proj, group }); };
    SKILL_FLOW.forEach(([g, names]) => names.forEach((n) => { const k = list.find((x) => x.name === n); if (k) { placed[n] = 1; row(k, g, "/devkit:" + n); } }));
    list.forEach((k) => { if (!placed[k.name]) row(k, "flow_other", "/devkit:" + k.name); });
    s.rules.filter((d) => d.group === "skill").forEach((d) => row({ name: d.name, description: d.summary, hint: "", path: d.path }, "proj_skill", "/" + d.name, true));
  } else if (tab === "run") {
    s.worktrees.forEach((w) => { if (keep(w.path + " " + (w.branch || ""))) out.push({ key: "w:" + w.path, kind: "wt", d: w, group: "wt" }); });
    s.services.forEach((v) => { if (keep(v.instance + " " + v.name)) out.push({ key: "s:" + v.instance + "/" + v.name, kind: "svc", d: v, group: "svc" }); });
  } else {
    setupRows(s, plugin).forEach((c) => { if (keep((CHECK[c.id] || [c.id])[0])) out.push({ key: "c:" + c.id, kind: "chk", d: c, group: "chk" }); });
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
  s.services.forEach((v) => { if (v.up) row("ov_now", "run", "s:" + v.instance + "/" + v.name, "ansi2", v.instance + "/" + v.name, "실행 중", v.port ? [":" + v.port, "dim"] : null); });
  setupRows(s, plugin).forEach((c) => { if (!c.ok) row("ov_look", "setup", "c:" + c.id, "ansi3", (CHECK[c.id] || [c.id])[0], c.id.indexOf("devkit_") === 0 ? c.detail : "아직 세팅 안 됨"); });
  const weekAgo = Date.now() / 1000 - 7 * 86400;
  let picked = 0;
  s.tasks.slice().sort((a, b) => b.updated - a.updated).forEach((x) => {
    if (x.updated < weekAgo || picked >= 5) return;
    const why = x.stage === "verified" && x.stale ? "검증 뒤 새 기록: 재검증 필요" : x.stage === "verified" ? "검증 또는 점검 실패" :
      x.open_questions ? "확인 필요 " + x.open_questions : x.edited_after_approval ? "승인 후 수정됨" : "";
    if (!why) return;
    picked++;
    row("ov_look", "tasks", "t:" + x.id, x.stage === "verified" && !x.stale ? "ansi1" : "ansi3", x.title || x.id, why, { pill: stagePill(x.stage, x) });
  });
  ruleTree(s, fold).forEach((r) => { if (r.mode === "none") row("ov_look", "rules", "d:" + r.d.path, "ansi3", r.d.title || r.d.name, "아무 데서도 연결 안 된 규칙 문서"); });
  const runs = [];
  s.tasks.forEach((x) => x.runs.forEach((r) => runs.push([r, "tasks", "t:" + x.id, x.title || x.id])));
  s.loose_runs.forEach((r) => runs.push([r, "setup", "r:" + r.path, "분석 없음"]));
  runs.sort((a, b) => (b[0].finished_at || "").localeCompare(a[0].finished_at || ""));
  runs.slice(0, 6).forEach(([r, tab, key, label]) => {
    row("ov_runs", tab, key, r.verdict === "PASS" ? "ansi2" : r.verdict === "FAIL" ? "ansi1" : "ansi3", r.kind + (r.by === "user" ? " 👤" : ""), label,
      { verdict: r.verdict, age: age(Date.parse(r.finished_at) / 1000) });
  });
  return out;
}

// The devkit steps of an analysis and the record each leaves: [label, skill, state, record]
export function flow(d) {
  const last = (kinds) => d.runs.filter((r) => kinds.indexOf(r.kind) >= 0 && r.known).sort((a, b) => (a.finished_at || "").localeCompare(b.finished_at || "")).pop();
  const ck = last(["checks"]), vf = last(["verifier"]), hs = last(["runtime", "db"]);
  const doneV = d.stage === "done" ? "done" : d.stage === "verified" ? (d.stale ? "again" : "FAIL") : "no";
  return [
    ["분석", "analyze", d.doc ? "ok" : "no"],
    ["승인", "analyze", d.approved ? (d.edited_after_approval ? "warn" : "ok") : "no"],
    ["개발", "develop", "na"],
    ["점검", "check", ck ? ck.verdict : "no"],
    ["동작 확인" + (d.human ? " 👤" : ""), "run-app", hs ? hs.verdict : "no"],
    ["검증", "verifier", vf ? vf.verdict : "no"],
    ["완료", "task_status", doneV],
  ];
}
export const FLOWCOLOR = { ok: "ansi2", done: "ansi2", PASS: "ansi2", warn: "ansi5", PARTIAL: "ansi3", FAIL: "ansi1", again: "ansi3", na: "dim", no: "border" };
export function flowWord(state, d) {
  return { PARTIAL: "PART", PASS: "PASS", FAIL: "FAIL", again: "다시", done: d.remaining_count ? "남음 " + d.remaining_count : "✓" }[state] || "";
}
