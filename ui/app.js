// kitdeck UI. It asks the Rust side for snapshots and file text; besides archiving a task on request, the only thing it
// saves is the project list (app config folder).
(function () {
  'use strict';
  var T = window.__TAURI__;
  var invoke = T.core.invoke;
  var esc = window.kitMd.esc;
  // Language: English by default, Korean when the system (or the palette menu) says so. Set by boot.js.
  var KO = document.documentElement.lang === 'ko';
  function t(en, ko) { return KO ? ko : en; }
  function ic(n, cls) { return '<svg class="i' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">' + ((window.kitIcons || {})[n] || '') + '</svg>'; }
  window.kitIc = ic;

  var STAGES = ['analyzing', 'approved', 'checked', 'tried', 'verified', 'done', 'other'];
  var STAGE = {
    // stages say how far a task got; a task that stops early is not shown as stuck
    analyzing: [t('analyzed', '분석'), 'var(--muted)'],
    approved: [t('approved', '승인'), 'var(--muted)'],
    checked: [t('checked', '점검'), 'var(--muted)'],
    tried: [t('tried', '동작 확인'), 'var(--cyan)'],
    verified: [t('verified', '검증'), 'var(--yellow)'],
    done: [t('done', '완료'), 'var(--green)'],
    other: [t('other', '기타'), 'var(--gray)']
  };
  var VERD = { PASS: 'var(--green)', FAIL: 'var(--red)', PARTIAL: 'var(--yellow)' };
  // devkit itself is installed through Claude Code's plugin CLI, typed into a shell tab the user watches.
  var MIN_DEVKIT = '0.20.0';
  var DEVKIT_CMD = {
    install: ['claude plugin install devkit --marketplace JQ-WCoding/devkit'],
    update: ['claude plugin marketplace update devkit', 'claude plugin update devkit@devkit']
  };
  // The chain typed into the popup shell: it exits (closing the popup) only when every command succeeded.
  function devkitChain(need) {
    var c = DEVKIT_CMD[need];
    return /Win/.test(navigator.platform || '') ? c.join('; ') + '; if ($?) { exit }' : c.join(' && ') + ' && exit';
  }
  var CHECK = {
    devkit_install: [t('devkit plugin', 'devkit 플러그인'), DEVKIT_CMD.install.join('; ')],
    devkit_update: [t('devkit plugin ', 'devkit 플러그인 ') + MIN_DEVKIT + '+', DEVKIT_CMD.update.join('; ')],
    router: [t('Router doc', '라우터 문서'), '/devkit:setup'],
    rules: [t('Rules (docs/rules)', '규칙 (docs/rules)'), '/devkit:setup'],
    checks: [t('Lint · test commands', '린트·테스트 명령'), t('/devkit:check asks for them once and writes .devkit/checks.md', '/devkit:check 첫 실행 때 한 번 확인받아 .devkit/checks.md 에 적습니다')],
    runtime: [t('App run config', '앱 실행 설정'), '/devkit:run-app'],
    guard: [t('Guard allow list', '가드 허용 목록'), t('the devkit guard hook reads .devkit/guard.json', 'devkit 가드 훅이 .devkit/guard.json 을 읽습니다')],
    peer_review: [t('Peer review config', '동료 리뷰 설정'), '/devkit:peer-review'],
    screen_profile: [t('Screen dev profile', '화면 개발 프로필'), '/devkit:develop-screen'],
    project_skills: [t('Project skills / agents', '프로젝트 스킬 / 에이전트'), '/devkit:suggest-skills'],
    devkit_excluded: [t('.devkit kept out of Git', '.devkit Git 제외'), t('add .devkit/ to .git/info/exclude (record_run.py does it on the first record)', '.git/info/exclude 에 .devkit/ 추가 (record_run.py 가 첫 기록 때 해 줍니다)')]
  };
  var GROUP = {
    flow_start: t('Set up', '세팅'), flow_build: t('Analyze · build', '분석 · 개발'), flow_check: t('Check · run', '점검 · 실행'), flow_ship: t('Commit · PR', '커밋 · PR'),
    flow_review: t('Review', '리뷰'), flow_tidy: t('Tidy up', '정리'), flow_other: t('Other devkit skills', '그 밖의 devkit 스킬'), proj_skill: t('This project\'s skills', '이 프로젝트 스킬'),
    nodevkit: t('devkit plugin not installed', 'devkit 플러그인이 설치되어 있지 않음'),
    tree: t('From the router — links Claude can follow', '라우터에서 시작 — Claude가 따라갈 수 있는 링크'), orphan: t('Not reachable from the router', '라우터에서 닿지 않는 문서'),
    router: t('Router', '라우터'), rules: 'docs/rules', guide: 'docs/guide', agent: t('Agents', '에이전트'), skill: t('Project skills', '프로젝트 스킬'),
    ov_now: t('Now', '지금 상태'), ov_look: t('Needs a look', '확인할 것'), ov_runs: t('Recent runs', '최근 실행 기록'),
    wt: 'Worktree', svc: t('run-app services', 'run-app 서비스'), chk: t('Checklist', '체크리스트'), run: t('Runs without an analysis', '분석 없는 실행 기록')
  };
  var TABS = [
    ['overview', t('Overview', '개요'), 'activity', t('What is going on in this repo and what needs a look', '이 저장소의 지금 상태와 확인할 것')],
    ['rules', t('Rules', '규칙'), 'book-open', t('CLAUDE.md and the docs it links', 'CLAUDE.md 와 연결된 규칙 문서')],
    ['skills', t('Skills', '스킬'), 'wand-sparkles', t('devkit skills and this project\'s skills; run one in Claude', 'devkit 스킬과 프로젝트 스킬 — Claude에서 실행')],
    ['tasks', t('Analyses', '분석 기록'), 'list-checks', t('Records devkit:analyze left in .devkit/work, and how far each got', 'devkit:analyze 가 .devkit/work 에 남긴 기록과 진행 단계')],
    ['run', t('Run', '실행'), 'server', t('Worktrees and run-app services', 'Worktree 와 run-app 서비스')],
    ['setup', t('Setup', '세팅'), 'settings', t('What devkit has set up here', '이 저장소의 devkit 세팅')]
  ];
  // devkit skills by where they sit in the workflow; anything new lands in "other".
  var SKILL_FLOW = [
    ['flow_start', t('Set up', '세팅'), ['setup', 'suggest-skills', 'improve-skill']],
    ['flow_build', t('Analyze · build', '분석 · 개발'), ['analyze', 'develop', 'develop-screen', 'parallel-work']],
    ['flow_check', t('Check · run', '점검 · 실행'), ['check', 'run-app']],
    ['flow_ship', t('Commit · PR', '커밋 · PR'), ['commit', 'push', 'pr-publish']],
    ['flow_review', t('Review', '리뷰'), ['peer-review']],
    ['flow_tidy', t('Tidy up', '정리'), ['clean-temp']]
  ];
  var HIDDEN_SKILLS = ['using-devkit'];
  var PLUGIN = null;
  function loadPlugin() { return invoke('devkit_plugin').then(function (p) { PLUGIN = p; render(); }, function () {}); }
  function older(a, b) {
    var x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (var i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); }
    return false;
  }
  function devkitNeed() { return !PLUGIN ? 'install' : older(PLUGIN.version, MIN_DEVKIT) ? 'update' : null; }
  // The repo's setup checks, led by a devkit row when the plugin is missing or too old.
  function setupRows(s) {
    var need = devkitNeed();
    return (need ? [{ id: 'devkit_' + need, ok: false, detail: need === 'install' ? t('not installed', '설치 안 됨') : PLUGIN.version + ' < ' + MIN_DEVKIT }] : []).concat(s.setup);
  }
  function runBtn(cmd, label) {
    return '<button class="runbtn" data-run="' + esc(cmd) + '" title="' + esc(t('Type into Claude: ', 'Claude에 입력: ') + cmd) + '">' + ic('play', 's') + (label ? '<span>' + esc(label) + '</span>' : '') + '</button>';
  }

  // Folding: group headers in every tab, and rule-tree nodes that have children. Remembered across launches.
  var FOLD = JSON.parse(localStorage.getItem('kd.fold') || '{}');
  function toggleFold(k) { if (FOLD[k]) delete FOLD[k]; else FOLD[k] = 1; localStorage.setItem('kd.fold', JSON.stringify(FOLD)); S.listHtml = ''; renderList(); }
  function shown(its) { return its.filter(function (i) { return !i.hidden && !FOLD['g|' + S.tab + '|' + i.group]; }); }
  var S = { projects: [], snaps: {}, errors: {}, cur: null, tab: 'overview', sel: {}, filter: '', stage: null, listHtml: '', prevKey: '', prevSig: '' };
  function el(id) { return document.getElementById(id); }
  function base(p) { var a = String(p).split(/[\\/]/); return a[a.length - 1] || p; }
  function age(secs) {
    var d = Math.max(0, Math.floor(Date.now() / 1000) - secs);
    if (d < 60) return t('now', '방금');
    if (d < 3600) return Math.floor(d / 60) + t('m', '분');
    if (d < 86400) return Math.floor(d / 3600) + t('h', '시간');
    return Math.floor(d / 86400) + t('d', '일');
  }
  function when(s) { return s ? String(s).slice(0, 16).replace('T', ' ') : ''; }
  function tint(c) { return 'color:' + c + ';background:color-mix(in srgb, ' + c + ' 16%, transparent)'; }
  // the pill of an analysis: its status line decides the wording when a verifier ran
  function stagePill(st, d) {
    var s = STAGE[st] || STAGE.other, label = s[0], c = s[1];
    if (d && st === 'verified') {
      if (d.stale) { label = t('verify again', '재검증 필요'); c = 'var(--yellow)'; }
      else if (d.verdict === 'FAIL') { label = t('verify failed', '검증 실패'); c = 'var(--red)'; }
      else if (d.blocked_by) { label = (d.blocked_by === 'checks' ? t('check', '점검') : t('hands-on', '동작 확인')) + ' ' + t('failed', '실패'); c = 'var(--red)'; }
    }
    if (d && st === 'done' && d.remaining_count) label += ' · ' + t('left ', '남음 ') + d.remaining_count;
    return '<span class="pill" style="' + tint(c) + '">' + esc(label) + '</span>';
  }
  function verdict(v) {
    if (!v) return '';
    return '<span class="v" style="' + tint(VERD[v] || 'var(--gray)') + '">' + esc(v === 'PARTIAL' ? 'PART' : v) + '</span>';
  }
  function snap() { return S.snaps[S.cur]; }
  function selKey() { return S.sel[S.cur + '|' + S.tab]; }

  function save() { return invoke('save_projects', { projects: S.projects }); }
  function addPath(p) {
    return invoke('resolve_root', { path: p }).then(function (root) {
      if (!S.projects.some(function (x) { return x.path === root; })) { S.projects.push({ path: root }); save(); }
      select(root);
    });
  }
  function remove(path) {
    window.kitTerm.closeProject(path);
    S.projects = S.projects.filter(function (x) { return x.path !== path; });
    delete S.snaps[path];
    save();
    if (S.cur === path) S.cur = S.projects.length ? S.projects[0].path : null;
    S.listHtml = '';
    S.prevKey = '';
    render();
  }
  function select(path) {
    S.cur = path;
    window.kitTerm.setProject(path);
    S.listHtml = '';
    S.prevKey = '';
    render();
    refresh(path, true);
  }
  function refresh(path, git) {
    return invoke('scan', { path: path, git: !!git }).then(function (s) {
      S.snaps[path] = s;
      delete S.errors[path];
      render();
    }, function (e) {
      S.errors[path] = String(e);
      render();
    });
  }

  function items(tabOverride) {
    var s = snap();
    if (!s) return [];
    var out = [];
    var TAB = tabOverride || S.tab;
    if (TAB === 'overview' && !tabOverride) return overview(s);
    var f = tabOverride ? '' : S.filter.toLowerCase();
    function keep(text) { return !f || text.toLowerCase().indexOf(f) >= 0; }
    if (TAB === 'tasks') {
      s.tasks.forEach(function (x) {
        if (!tabOverride && S.stage && x.stage !== S.stage) return;
        if (!keep(x.id + ' ' + x.title)) return;
        out.push({ key: 't:' + x.id, kind: 'task', d: x, html:
          stagePill(x.stage, x) + '<div style="min-width:0"><div class="t1">' + esc(x.id) + '</div><div class="t2">' + esc(x.title || '—') + '</div></div>' +
          '<div class="side">' + verdict(x.verdict) + (x.open_questions ? '<span class="q">?' + x.open_questions + '</span>' : '') +
          (x.edited_after_approval ? '<span class="ed" title="' + t('edited after approval', '승인 후 수정됨') + '">✎</span>' : '') + '<span>' + age(x.updated) + '</span></div>' });
      });
    } else if (TAB === 'rules') {
      ruleTree(s).forEach(function (r) {
        var d = r.d;
        if (d.group === 'skill' && r.group === 'skill') return;
        if (!keep(d.group + ' ' + d.name + ' ' + d.title)) return;
        var guides = f ? [] : r.guides;
        var folded = !!FOLD['d|' + d.path];
        out.push({ key: 'd:' + d.path, kind: 'doc', cls: 'doc', d: d, group: r.group, hidden: r.hidden && !f, html:
          '<span class="tg">' + guides.map(function (g) { return '<i class="' + g + '"></i>'; }).join('') +
          '<i class="me' + (r.kids && !f && !folded ? ' kids' : '') + '" style="--c:' + (DOCCOLOR[d.group] || 'var(--dim)') + '"></i></span>' +
          '<div class="body"><div class="doctitle">' + (r.kids && !f ? '<span class="fold' + (folded ? '' : ' open') + '" data-fold="d|' + esc(d.path) + '">' + ic('chevron-right', 's') + '</span>' : '') +
          esc(d.title || d.name) + loadBadge(r.mode) + (d.group === 'skill' ? ' <span class="kind">' + t('skill', '스킬') + '</span>' : d.group === 'agent' ? ' <span class="kind">' + t('agent', '에이전트') + '</span>' : '') + (folded ? ' <span class="more">+' + countUnder(r, d) + '</span>' : '') + '</div>' +
          '<div class="docpath">' + esc(relPath(d.path)) + (d.summary ? ' · ' + esc(d.summary) : '') + '</div></div>' +
          '<div class="side links" title="' + t('links to', '연결한 문서') + '">' + (d.links.length ? d.links.length + ' →' : '') + '</div>' });
      });
    } else if (TAB === 'skills') {
      var list = PLUGIN ? PLUGIN.skills.filter(function (k) { return HIDDEN_SKILLS.indexOf(k.name) < 0; }) : [];
      var placed = {};
      function skillRow(k, group, cmd, proj) {
        if (!keep(k.name + ' ' + (k.description || ''))) return;
        out.push({ key: 'k:' + cmd, kind: 'skill', d: k, cmd: cmd, proj: proj, group: group, html:
          '<span class="sk">' + ic(proj ? 'file-text' : 'wand-sparkles', 's') + '</span>' +
          '<div style="min-width:0"><div class="t1">' + esc(cmd) + (k.user_only ? ' <span class="uo">' + t('you run it', '직접 실행') + '</span>' : '') + '</div><div class="t2">' + esc(k.description || '') + '</div></div>' +
          '' });
      }
      SKILL_FLOW.forEach(function (g) {
        g[2].forEach(function (n) { var k = list.filter(function (x) { return x.name === n; })[0]; if (k) { placed[n] = 1; skillRow(k, g[0], '/devkit:' + n); } });
      });
      list.forEach(function (k) { if (!placed[k.name]) skillRow(k, 'flow_other', '/devkit:' + k.name); });
      s.rules.filter(function (d) { return d.group === 'skill'; }).forEach(function (d) {
        skillRow({ name: d.name, description: d.summary, hint: '', path: d.path }, 'proj_skill', '/' + d.name, true);
      });
    } else if (TAB === 'run') {
      s.worktrees.forEach(function (w) {
        if (!keep(w.path + ' ' + (w.branch || ''))) return;
        var ch = w.changes == null ? '<span style="color:var(--red)">' + t('missing', '폴더 없음') + '</span>' :
          w.changes ? '<span class="q">±' + w.changes + '</span>' : '<span style="color:var(--green)">✓</span>';
        out.push({ key: 'w:' + w.path, kind: 'wt', d: w, group: 'wt', html: '<span class="dot" style="background:' + (w.current ? 'var(--violet)' : 'var(--line)') + '"></span>' +
          '<div style="min-width:0"><div class="t1">' + esc(base(w.path)) + '</div><div class="t2">' + esc(w.branch || '') + ' · ' + esc(w.head) + '</div></div><div class="side">' + ch + '</div>' });
      });
      s.services.forEach(function (v) {
        if (!keep(v.instance + ' ' + v.name)) return;
        out.push({ key: 's:' + v.instance + '/' + v.name, kind: 'svc', d: v, group: 'svc', html: '<span class="dot" style="background:' + (v.up ? 'var(--green)' : 'var(--gray)') + '"></span>' +
          '<div style="min-width:0"><div class="t1">' + esc(v.instance + '/' + v.name) + '</div><div class="t2">' + (v.up ? t('running', '실행 중') : t('stopped', '멈춤')) + '</div></div>' +
          '<div class="side">' + (v.port ? ':' + v.port : '') + '</div>' });
      });
    } else {
      setupRows(s).forEach(function (c) {
        var lab = (CHECK[c.id] || [c.id])[0];
        if (!keep(lab)) return;
        out.push({ key: 'c:' + c.id, kind: 'chk', d: c, group: 'chk', html: '<span style="color:' + (c.ok ? 'var(--green)' : 'var(--dim)') + ';width:14px">' + (c.ok ? '✓' : '○') + '</span>' +
          '<div class="t2" style="color:var(--text)">' + esc(lab) + '</div><div class="side">' + esc(c.detail || '') + '</div>' });
      });
      s.loose_runs.forEach(function (r) {
        out.push({ key: 'r:' + r.path, kind: 'run', d: r, group: 'run', html: '<span class="dot" style="background:var(--dim)"></span><div class="t1">' + esc(r.kind) + '</div><div class="side">' + verdict(r.verdict) + when(r.finished_at) + '</div>' });
      });
    }
    return out;
  }

  // Overview: a short list pulled from the other tabs; selecting a row previews the item it points to.
  function overview(s) {
    var out = [], pools = {};
    function find(tab, key) { pools[tab] = pools[tab] || items(tab); return pools[tab].filter(function (i) { return i.key === key; })[0]; }
    function row(group, tab, key, dot, t1, t2, side) {
      var target = find(tab, key);
      if (!target) return;
      out.push({ key: 'o:' + group + ':' + key, kind: 'ov', group: group, target: target, tab: tab, html:
        '<span class="dot" style="background:' + dot + '"></span><div style="min-width:0"><div class="t1">' + t1 + '</div>' + (t2 ? '<div class="t2">' + t2 + '</div>' : '') + '</div>' +
        '<div class="side">' + (side || '') + '<button class="jump" data-jump="' + tab + '|' + esc(key) + '" title="' + esc(t('Open in its tab', '해당 탭에서 열기')) + '">' + ic('chevron-right', 's') + '</button></div>' });
    }
    s.worktrees.forEach(function (w) {
      if (!w.current && !w.changes) return;
      row('ov_now', 'run', 'w:' + w.path, w.current ? 'var(--violet)' : 'var(--line)', esc(w.branch || base(w.path)) + (w.current ? '' : ' <span class="kind">worktree</span>'),
        esc(base(w.path)), w.changes == null ? '' : w.changes ? '<span class="q">±' + w.changes + '</span>' : '<span style="color:var(--green)">' + t('clean', '변경 없음') + '</span>');
    });
    s.services.forEach(function (v) {
      if (!v.up) return;
      row('ov_now', 'run', 's:' + v.instance + '/' + v.name, 'var(--green)', esc(v.instance + '/' + v.name), t('running', '실행 중'), v.port ? ':' + v.port : '');
    });
    setupRows(s).forEach(function (c) {
      if (c.ok) return;
      row('ov_look', 'setup', 'c:' + c.id, 'var(--yellow)', esc((CHECK[c.id] || [c.id])[0]), c.id.indexOf('devkit_') === 0 ? esc(c.detail) : t('not set up yet', '아직 세팅 안 됨'));
    });
    // only recent analyses (7 days), newest first, at most 5; the Analyses tab has the rest
    var weekAgo = Date.now() / 1000 - 7 * 86400, picked = 0;
    s.tasks.slice().sort(function (a, b) { return b.updated - a.updated; }).forEach(function (x) {
      if (x.updated < weekAgo || picked >= 5) return;
      var why = x.stage === 'verified' && x.stale ? t('recorded after the last verify: verify again', '검증 뒤 새 기록: 재검증 필요') :
        x.stage === 'verified' ? t('verify or a check failed', '검증 또는 점검 실패') :
        x.open_questions ? t('open questions ', '확인 필요 ') + x.open_questions :
        x.edited_after_approval ? t('edited after approval', '승인 후 수정됨') : '';
      if (!why) return;
      picked++;
      row('ov_look', 'tasks', 't:' + x.id, x.stage === 'verified' && !x.stale ? 'var(--red)' : 'var(--yellow)', esc(x.title || x.id), why, stagePill(x.stage, x));
    });
    ruleTree(s).forEach(function (r) {
      if (r.mode !== 'none') return;
      row('ov_look', 'rules', 'd:' + r.d.path, 'var(--yellow)', esc(r.d.title || r.d.name), t('rule doc nothing links to', '아무 데서도 연결 안 된 규칙 문서'));
    });
    var runs = [];
    s.tasks.forEach(function (x) { x.runs.forEach(function (r) { runs.push([r, 'tasks', 't:' + x.id, x.title || x.id]); }); });
    s.loose_runs.forEach(function (r) { runs.push([r, 'setup', 'r:' + r.path, t('no analysis', '분석 없음')]); });
    runs.sort(function (a, b) { return (b[0].finished_at || '').localeCompare(a[0].finished_at || ''); });
    runs.slice(0, 6).forEach(function (x) {
      var r = x[0];
      row('ov_runs', x[1], x[2], r.verdict === 'PASS' ? 'var(--green)' : r.verdict === 'FAIL' ? 'var(--red)' : 'var(--yellow)',
        esc(r.kind) + (r.by === 'user' ? ' 👤' : ''), esc(x[3]), verdict(r.verdict) + '<span>' + age(Date.parse(r.finished_at) / 1000) + '</span>');
    });
    return out;
  }

  var DOCCOLOR = { router: 'var(--accent)', rules: 'var(--cyan)', guide: 'var(--gray)', skill: 'var(--violet)', agent: 'var(--yellow)' };
  function relPath(p) { var r = S.cur || ''; return p.indexOf(r) === 0 ? p.slice(r.length).replace(/^[\\/]/, '') : p; }

  // Claude reads rules from the router (CLAUDE.md) down its links; show that reading order as a tree,
  // then whatever no router path reaches.
  function loadBadge(m) {
    if (!m) return '';
    var L = { always: [t('always', '항상'), t('Loaded with CLAUDE.md at session start', '세션 시작 때 CLAUDE.md 와 함께 읽힘')],
      demand: [t('on demand', '필요 시'), t('A plain link: Claude opens it when the task calls for it', '일반 링크: 작업에 필요하다고 판단할 때 Claude가 엽니다')],
      none: [t('unlinked', '연결 없음'), t('Nothing Claude loads points here; it is likely never read', 'Claude가 읽는 문서 어디서도 가리키지 않아 읽히지 않을 가능성이 큽니다')] }[m];
    return ' <span class="load ' + m + '" title="' + esc(L[1]) + '">' + esc(L[0]) + '</span>';
  }
  function countUnder(r) { return r.desc || 0; }
  function ruleTree(s) {
    var by = {}, seen = {}, rows = [];
    s.rules.forEach(function (d) { by[d.path] = d; });
    // guides: one cell per level above this row; 'v' line continues, 'n' blank, 't' tee, 'l' last child.
    function walk(d, above, conn, group, hidden, mode) {
      seen[d.path] = true;
      var row = { d: d, guides: conn ? above.concat([conn]) : above, group: group, kids: false, hidden: !!hidden, mode: mode };
      rows.push(row);
      // children: @imports first (loaded with this doc), then plain links (opened when Claude decides to)
      var always = mode === 'always';
      var kids = (d.imports || []).map(function (p) { return [by[p], always ? 'always' : 'demand']; })
        .concat(d.links.map(function (p) { return [by[p], 'demand']; }))
        .filter(function (k) { return k[0] && !seen[k[0].path]; });
      kids.forEach(function (k) { seen[k[0].path] = true; });
      row.kids = kids.length > 0;
      var next = conn ? above.concat([conn === 't' ? 'v' : 'n']) : above;
      row.under = kids.length;
      kids.forEach(function (k, i) { walk(k[0], next, i === kids.length - 1 ? 'l' : 't', group, hidden || FOLD['d|' + d.path], k[1]); });
    }
    s.rules.filter(function (d) { return d.group === 'router'; }).forEach(function (d) { walk(d, [], null, 'tree', false, 'always'); });
    ['rules', 'guide', 'skill', 'agent'].forEach(function (g) {
      s.rules.filter(function (d) { return d.group === g && !seen[d.path]; }).forEach(function (d) { walk(d, [], null, g === 'rules' ? 'orphan' : g, false, g === 'rules' || g === 'guide' ? 'none' : ''); });
    });
    // descendants per row (for the "+N" on a folded node)
    rows.forEach(function (r, i) { var n = 0, depth = r.guides.length; for (var j = i + 1; j < rows.length && rows[j].guides.length > depth && rows[j].group === r.group; j++) n++; r.desc = n; });
    return rows;
  }

  function render() {
    el('empty').hidden = S.projects.length > 0;
    renderSide();
    if (!S.cur) return;
    renderTop();
    renderTabs();
    renderFilters();
    renderList();
    renderPreview();
  }

  // pulsing dot per Claude session at work in this project, amber when one waits for you
  function busyDots(path) {
    var b = window.kitTerm.busyProject(path), w = window.kitTerm.waitingProject(path), h = '';
    for (var i = 0; i < Math.min(b, 4); i++) h += '<i></i>';
    for (var j = 0; j < Math.min(w, 4); j++) h += '<i class="w"></i>';
    return h ? '<span class="busy" title="' + esc(b + t(' working, ', '개 작업 중, ') + w + t(' waiting for you', '개 입력 대기')) + '">' + h + '</span>' : '';
  }
  function renderSide() {
    el('projects').innerHTML = S.projects.map(function (p) {
      var s = S.snaps[p.path], err = S.errors[p.path];
      var meta = err ? '<span class="err">' + esc(err) + '</span>' : !s ? '…' :
        t('setup', '세팅') + ' ' + s.setup.filter(function (c) { return c.ok; }).length + '/' + s.setup.length +
        ' · ' + t('analyses', '분석') + ' ' + s.tasks.length + (s.services.length ? ' · ▲' + s.services.filter(function (v) { return v.up; }).length : '');
      var bar = '';
      if (s && s.tasks.length) {
        bar = '<div class="bar">' + STAGES.map(function (st) {
          var n = s.tasks.filter(function (x) { return x.stage === st; }).length;
          return n ? '<i style="width:' + (100 * n / s.tasks.length) + '%;background:' + STAGE[st][1] + '"></i>' : '';
        }).join('') + '</div>';
      }
      // The selected project's sessions and what each one is doing (devkit's status hook), like herdr's agents list.
      var wts = '';
      var ses = p.path === S.cur ? window.kitTerm.list(p.path) : [];
      if (ses.length) {
        wts = '<div class="wts">' + ses.map(function (x) {
          var dot = !x.alive ? 'var(--gray)' : x.state === 'working' ? 'var(--accent)' : x.state === 'waiting' ? 'var(--yellow)' : 'var(--green)';
          var what = !x.alive ? t('ended', '종료') : x.state === 'waiting' ? t('needs you', '입력 대기') : x.state === 'working' ? (x.what || t('working', '작업 중')) : x.state === 'idle' ? t('idle', '대기') : '';
          return '<div class="wt' + (x.focused ? ' on' : '') + '" data-ses="' + x.uid + '" title="' + esc(x.title) + '"><span class="dot' + (x.state === 'working' ? ' pulse' : '') + '" style="background:' + dot + '"></span>' +
            ic(x.claude ? 'sparkles' : 'terminal', 's') + '<span class="wn">' + esc(x.title) + (x.popup ? ' ⧉' : '') + '</span>' + (what ? '<span class="sw' + (x.state === 'waiting' ? ' w' : '') + '">' + esc(what) + '</span>' : '') + '</div>';
        }).join('') + '</div>';
      }
      return '<div class="proj' + (p.path === S.cur ? ' on' : '') + '" data-path="' + esc(p.path) + '" title="' + esc(p.path) + '"><div class="name"><span class="ini">' + esc(base(p.path).replace(/[^A-Za-z0-9가-힣]/g, '').slice(0, 2)) +
        (window.kitTerm.countProject(p.path) ? '<i></i>' : '') + '</span><span class="nm">' + esc(base(p.path)) + '</span>' + busyDots(p.path) +
        '</div><div class="meta">' + meta + '</div>' + bar + wts + '<button class="x" data-rm="' + esc(p.path) + '" title="' + t('Remove from list', '목록에서 빼기') + '">' + ic('x', 's') + '</button></div>';
    }).join('');
  }

  function renderTop() {
    var s = snap(), err = S.errors[S.cur];
    var chips = '';
    if (s) {
      var up = s.services.filter(function (v) { return v.up; }).length;
      chips = '<div class="chips">' + (s.repo.branch ? '<span class="chip">' + ic('git-branch', 's') + '<b>' + esc(s.repo.branch) + '</b></span>' : '') +
        '<span class="chip">' + t('setup', '세팅') + ' <b>' + s.setup.filter(function (c) { return c.ok; }).length + '/' + s.setup.length + '</b></span>' +
        '<span class="chip">' + t('analyses', '분석') + ' <b>' + s.tasks.length + '</b></span>' +
        '<span class="chip">worktree <b>' + s.worktrees.length + '</b></span>' +
        (s.services.length ? '<span class="chip">' + t('up', '실행 중') + ' <b>' + up + '/' + s.services.length + '</b></span>' : '') +
        (s.repo.devkit ? '' : '<span class="chip">' + t('no .devkit', '.devkit 없음') + '</span>') + '</div>';
    }
    el('top').innerHTML = '<h1 data-tauri-drag-region><span class="k">devkit /</span> ' + esc(base(S.cur)) + '</h1><button class="wide" id="wide" title="' + t('Wider panel', '넓게 보기') + '">' + ic(document.body.classList.contains('widepanel') ? 'minimize-2' : 'maximize-2') + '</button><span class="path">' + esc(S.cur) + '</span>' + chips +
      (err ? '<div style="color:var(--red);width:100%">' + esc(err) + '</div>' : '');
  }

  function renderTabs() {
    var s = snap();
    var n = s ? { overview: overview(s).filter(function (i) { return i.group === 'ov_look'; }).length || '', tasks: s.tasks.length, rules: s.rules.filter(function (d) { return d.group !== 'skill'; }).length,
      skills: (PLUGIN ? PLUGIN.skills.length - HIDDEN_SKILLS.length : 0) + s.rules.filter(function (d) { return d.group === 'skill'; }).length,
      run: s.worktrees.length + s.services.length, setup: s.setup.filter(function (c) { return c.ok; }).length + '/' + s.setup.length } : {};
    el('tabs').innerHTML = TABS.map(function (x, i) {
      return '<button data-tab="' + x[0] + '" class="' + (S.tab === x[0] ? 'on' : '') + '" title="' + esc(x[3]) + ' (' + (i + 1) + ')">' + ic(x[2], 's') + '<span class="tl">' + x[1] + '</span><span class="n">' + (n[x[0]] == null ? '' : n[x[0]]) + '</span></button>';
    }).join('');
  }

  // Action buttons sit apart from the reference lists. Each one starts its own Claude session
  // (a new terminal tab running claude '<command>'), so the session you work in stays as it is.
  var DONE_DAYS = 14;
  function oldDone(s) {
    var cut = Date.now() / 1000 - DONE_DAYS * 86400;
    return s.tasks.filter(function (x) { return x.stage === 'done' && x.updated < cut; });
  }
  function actBtn(cmd, label, icon) {
    return '<button class="act" data-act="' + esc(cmd) + '" title="' + esc(t('New Claude session: ', '새 Claude 세션: ') + cmd) + '">' + ic(icon || 'play', 's') + '<span class="al">' + esc(label) + '</span></button>';
  }
  // Which devkit step left which trace: the task row's stage comes from these, newest step wins.
  // The devkit steps of an analysis and the record each leaves; a step not taken is quiet, not an error.
  function flow(d) {
    function last(kinds) { return d.runs.filter(function (r) { return kinds.indexOf(r.kind) >= 0 && r.known; }).sort(function (a, b) { return (a.finished_at || '').localeCompare(b.finished_at || ''); }).pop(); }
    var ck = last(['checks']), vf = last(['verifier']), hs = last(['runtime', 'db']);
    var doneV = d.stage === 'done' ? 'done' : d.stage === 'verified' ? (d.stale ? 'again' : 'FAIL') : 'no';
    var steps = [
      [t('Analyze', '분석'), 'analyze', d.doc ? 'ok' : 'no', 'analysis.md'],
      [t('Approve', '승인'), 'analyze', d.approved ? (d.edited_after_approval ? 'warn' : 'ok') : 'no', 'analysis.approved.md'],
      [t('Build', '개발'), 'develop', 'na', t('leaves no record', '기록 없음')],
      [t('Check', '점검'), 'check', ck ? ck.verdict : 'no', 'checks'],
      [t('Try', '동작 확인'), 'run-app', hs ? hs.verdict : 'no', 'runtime / db' + (d.human ? ' · 👤' : '')],
      [t('Verify', '검증'), 'verifier', vf ? vf.verdict : 'no', 'verifier'],
      [t('Done', '완료'), 'task_status', doneV, d.status_line || '']
    ];
    var col = { ok: 'var(--green)', done: 'var(--green)', PASS: 'var(--green)', warn: 'var(--violet)', PARTIAL: 'var(--yellow)', FAIL: 'var(--red)', again: 'var(--yellow)', na: 'var(--dim)', no: 'var(--line)' };
    var word = { PARTIAL: 'PART', PASS: 'PASS', FAIL: 'FAIL', again: t('again', '다시'), done: d.remaining_count ? t('left ', '남음 ') + d.remaining_count : '✓' };
    return '<div class="flow">' + steps.map(function (st) {
      var c = col[st[2]] || 'var(--gray)', on = st[2] !== 'no' && st[2] !== 'na';
      return '<div class="fs' + (on ? ' on' : '') + '" style="--fc:' + c + '" title="' + esc(st[1] + ' → ' + st[3]) + '"><i></i><b>' + esc(st[0]) + (st[0] === t('Try', '동작 확인') && d.human ? ' 👤' : '') + '</b><span>' + esc(st[1]) + '</span>' +
        (word[st[2]] ? '<em>' + word[st[2]] + '</em>' : '') + '</div>';
    }).join('') + '</div>' +
      (d.remaining && d.remaining.length ? '<div class="remain"><span>' + t('Left to check', '남은 확인') + '</span>' + d.remaining.map(function (r) { return '<div><b>' + esc(r.name) + '</b> <em>' + esc(r.result) + '</em>' + (r.detail ? ' — ' + esc(r.detail) : '') + '</div>'; }).join('') + '</div>' : '') +
      (d.stage === 'verified' && d.stale ? '<div class="remain"><span>' + t('Recorded after the last verifier run: run devkit:verifier again to settle it.', '마지막 검증 뒤에 새 기록이 있습니다. devkit:verifier 를 다시 돌리면 정리됩니다.') + '</span></div>' : '');
  }
  function renderActions(s) {
    var a = el('actions'), html = '';
    if (s && S.tab === 'setup' && devkitNeed()) {
      var need = devkitNeed();
      html += '<button class="act" data-devkit="' + need + '" title="' + esc(t('Runs in a popup: ', '팝업에서 실행: ') + DEVKIT_CMD[need].join('; ')) + '">' + ic('download', 's') + '<span class="al">' + (need === 'install' ? t('Install devkit', 'devkit 설치') : t('Update devkit', 'devkit 업데이트')) + '</span></button>';
    } else if (s && S.tab === 'setup') {
      html += actBtn('/devkit:setup', s.setup.every(function (c) { return c.ok; }) ? t('Review setup', '세팅 다시 보기') : t('Set up what is missing', '빠진 세팅 채우기'), 'settings');
    } else if (s && S.tab === 'rules') {
      html += '<div class="legend">' + loadBadge('always') + t('loaded at start', '시작 때 읽힘') + loadBadge('demand') + t('opened when needed', '필요할 때 열림') + loadBadge('none') + t('likely never read', '읽히지 않을 수 있음') + '</div>';
    } else if (s && S.tab === 'run') {
      html += s.services.some(function (v) { return v.up; }) ? actBtn('/devkit:run-app down', t('Stop app', '앱 멈추기'), 'x') : actBtn('/devkit:run-app up', t('Start app', '앱 띄우기'), 'play');
    } else if (s && S.tab === 'tasks') {
      var old = oldDone(s);
      if (old.length) html += '<button class="act warn" data-archive-old="1" title="' + esc(t('Moves to .devkit/archive', '.devkit/archive 로 옮깁니다')) + '">' + ic('folder-plus', 's') +
        (S.armOld ? t('Click again to archive ', '한 번 더 누르면 보관: ') + old.length : t('Archive finished (14d+) ', '끝난 작업 정리 (14일+) ') + old.length) + '</button>';
    }
    if (a.innerHTML !== html) a.innerHTML = html;
    a.style.display = html ? '' : 'none';
  }
  function archive(ids) {
    return invoke('archive_tasks', { root: S.cur, ids: ids }).then(function (n) {
      toast(t('Archived ', '보관함으로 옮김: ') + n); refresh(S.cur, true);
    }, function (e) { toast(String(e)); });
  }

  function renderFilters() {
    var tools = el('tools');
    if (!el('q')) {
      tools.innerHTML = '<input id="q" placeholder="' + t('Filter  ( / )', '찾기  ( / )') + '" spellcheck="false" /><div class="filters" id="filters"></div><div class="actions" id="actions"></div>';
      el('q').addEventListener('input', function (e) { S.filter = e.target.value; renderList(); renderPreview(); });
    }
    var s = snap(), f = el('filters');
    renderActions(s);
    if (S.tab !== 'tasks' || !s) { f.innerHTML = ''; f.style.display = 'none'; return; }
    f.style.display = '';
    var html = '<button data-stage="" class="' + (S.stage ? '' : 'on') + '">' + t('All', '전체') + ' ' + s.tasks.length + '</button>';
    STAGES.forEach(function (st) {
      var n = s.tasks.filter(function (x) { return x.stage === st; }).length;
      if (n) html += '<button data-stage="' + st + '" class="' + (S.stage === st ? 'on' : '') + '" style="' + (S.stage === st ? '' : 'color:' + STAGE[st][1]) + '">' + STAGE[st][0] + ' ' + n + '</button>';
    });
    if (f.innerHTML !== html) f.innerHTML = html;
  }

  function renderList() {
    var its = items(), key = selKey(), vis = shown(its);
    if (!vis.some(function (i) { return i.key === key; }) && !its.some(function (i) { return i.key === key; })) {
      key = vis.length ? vis[0].key : null;
      S.sel[S.cur + '|' + S.tab] = key;
    }
    var html = '', group = null, counts = {};
    its.forEach(function (i) { counts[i.group] = (counts[i.group] || 0) + 1; });
    its.forEach(function (i) {
      if (i.group && i.group !== group) {
        group = i.group;
        var closed = !!FOLD['g|' + S.tab + '|' + group];
        html += '<div class="group' + (closed ? '' : ' open') + '" data-fold="g|' + S.tab + '|' + esc(group) + '">' + ic('chevron-right', 's') + '<span>' + esc(GROUP[group] || group) + '</span><span class="gn">' + counts[group] + '</span></div>';
      }
      if (i.hidden || FOLD['g|' + S.tab + '|' + i.group]) return;
      html += '<div class="row' + (i.cls ? ' ' + i.cls : '') + (i.key === key ? ' on' : '') + '" data-key="' + esc(i.key) + '">' + i.html + '</div>';
    });
    if (!its.length) html = '<div class="none">' + emptyHint() + '</div>';
    if (html !== S.listHtml) {
      var list = el('list'), top = list.scrollTop;
      list.innerHTML = html;
      list.scrollTop = top;
      S.listHtml = html;
    }
  }

  function emptyHint() {
    if (S.filter) return t('Nothing matches the filter.', '찾는 항목이 없습니다.');
    var s = snap();
    if (!s) return '…';
    if (S.tab === 'tasks') return t('No analyses yet. Each /devkit:analyze run leaves one here.', '분석 기록이 없습니다. /devkit:analyze 를 실행할 때마다 여기 쌓입니다.');
    if (S.tab === 'overview') return t('Nothing to report: clean tree, nothing running, nothing pending.', '보고할 것이 없습니다. 변경·실행 중인 것·확인할 것 모두 없음.');
    if (S.tab === 'rules') return t('No CLAUDE.md or docs/rules. /devkit:setup lays them down.', 'CLAUDE.md 나 docs/rules 가 없습니다. /devkit:setup 으로 만듭니다.');
    return t('Nothing here.', '항목이 없습니다.');
  }

  function current() {
    var key = selKey();
    var its = items();
    for (var i = 0; i < its.length; i++) if (its[i].key === key) return its[i];
    return null;
  }

  function loadInto(id, path, opts, key) {
    invoke('read_text', { root: S.cur, path: path, tail: opts.tail || null }).then(function (text) {
      var box = el(id);
      if (!box || S.prevKey !== key) return;
      if (opts.raw) {
        var atBottom = !box.dataset.seen || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        box.textContent = text || t('(empty)', '(비어 있음)');
        box.dataset.seen = '1';
        if (atBottom) box.scrollTop = box.scrollHeight;
      } else {
        box.innerHTML = window.kitMd.render(text);
      }
    }, function (e) { var box = el(id); if (box) box.textContent = String(e); });
  }

  function renderPreview() {
    var it = current(), p = el('preview');
    if (it && it.kind === 'ov') it = it.target;
    if (!it) { p.innerHTML = ''; S.prevKey = ''; return; }
    var d = it.d, sig;
    if (it.kind === 'task') sig = d.updated + '|' + JSON.stringify(d.runs) + '|' + d.stage;
    else if (it.kind === 'svc') sig = d.up + '|' + d.pid + '|' + Math.floor(Date.now() / 4000);
    else sig = JSON.stringify(d);
    if (it.key === S.prevKey && sig === S.prevSig) return;
    var sameItem = it.key === S.prevKey;
    var scroll = p.scrollTop;
    S.prevSig = sig;
    S.prevKey = it.key;
    if (it.kind === 'svc' && sameItem) { if (d.log) loadInto('log', d.log, { tail: 300, raw: true }, it.key); return; }

    var h = '';
    if (it.kind === 'task') {
      h += '<h2 class="title">' + esc(d.title || d.id) + '</h2><div class="sub">' + stagePill(d.stage, d) + verdict(d.verdict) +
        (d.approved ? '<span class="chip">' + t('approved copy', '승인본 있음') + '</span>' : '') +
        (d.edited_after_approval ? '<span class="chip" style="color:var(--violet)">✎ ' + t('edited after approval', '승인 후 수정됨') + '</span>' : '') +
        (d.open_questions ? '<span class="chip" style="color:var(--yellow)">' + t('open questions', '확인 필요') + ' ' + d.open_questions + '</span>' : '') +
        '<span class="chip">' + age(d.updated) + '</span></div><div class="loc">' + esc(d.path) + '</div>' + flow(d) +
        '<div class="taskact"><button class="act warn" data-archive="' + esc(d.id) + '">' + ic('folder-plus', 's') + (S.armTask === d.id ? t('Click again to archive', '한 번 더 누르면 보관') : t('Archive', '보관')) + '</button><span>' + t('moves to .devkit/archive', '.devkit/archive 로 옮김') + '</span></div>';
      if (d.runs.length) {
        h += '<table class="runs">' + d.runs.map(function (r) {
          return '<tr><td class="k">' + esc(r.kind) + '</td><td>' + verdict(r.verdict) + '</td><td class="m">' + esc((r.branch || '') + ' ' + (r.commit || '')) + '<br>' + esc(when(r.finished_at)) + '</td><td>' +
            (r.by === 'user' ? '👤 ' : '') + esc(r.summary) + (r.known ? '' : ' <span style="color:var(--dim)">(' + t('not a devkit record', 'devkit 기록 아님') + ')</span>') + '</td></tr>';
        }).join('') + '</table>';
      }
      if (d.doc) h += '<div class="docname">' + esc(base(d.doc)) + '</div><div class="md" id="doc"></div>';
    } else if (it.kind === 'doc') {
      var all = (snap() || { rules: [] }).rules;
      var back = all.filter(function (x) { return x.links.indexOf(d.path) >= 0 || (x.imports || []).indexOf(d.path) >= 0; });
      var chipFor = function (x) { return '<span class="chip doclink" data-doc="' + esc(x.path) + '">' + esc(x.title || x.name) + '</span>'; };
      h += '<h2 class="title">' + esc(d.title || d.name) + '</h2><div class="sub"><span class="chip" style="color:' + (DOCCOLOR[d.group] || 'var(--dim)') + '">' + esc(GROUP[d.group] || d.group) + '</span>' +
        (back.length ? '' : (d.group === 'router' ? '' : '<span class="chip" style="color:var(--yellow)">' + t('nothing links here', '연결하는 문서 없음') + '</span>')) + '</div>' +
        '<div class="loc">' + esc(d.path) + '</div>' +
        (back.length ? '<div class="rel"><span>' + t('Linked from', '여기를 연결한 문서') + '</span>' + back.map(chipFor).join('') + '</div>' : '') +
        ((d.imports || []).length ? '<div class="rel"><span>' + t('Imports (loaded with it)', '@ 가져오기 (함께 읽힘)') + '</span>' + d.imports.map(function (p) { var x = all.filter(function (y) { return y.path === p; })[0]; return x ? chipFor(x) : '<span class="chip">' + esc(base(p)) + '</span>'; }).join('') + '</div>' : '') +
        (d.links.length ? '<div class="rel"><span>' + t('Links to (opened when needed)', '링크 (필요할 때 열림)') + '</span>' + d.links.map(function (p) { var x = all.filter(function (y) { return y.path === p; })[0]; return x ? chipFor(x) : ''; }).join('') + '</div>' : '') +
        '<div class="md" id="doc"></div>';
    } else if (it.kind === 'wt') {
      h += '<h2 class="title">' + esc(base(d.path)) + (d.current ? ' <span class="chip">' + t('this checkout', '현재 위치') + '</span>' : '') + '</h2><div class="loc">' + esc(d.path) + '</div>' +
        '<div class="kv"><div>branch</div><div>' + esc(d.branch || '-') + '</div><div>HEAD</div><div>' + esc(d.head) + '</div><div>' + t('changes', '변경') + '</div><div>' +
        (d.changes == null ? t('folder missing (git worktree prune)', '폴더 없음 (git worktree prune)') : d.changes) + '</div></div>' +
        (d.changes == null ? '' : '<button class="btn-claude" data-claude="' + esc(d.path) + '">' + ic('sparkles') + ' ' + t('Start Claude in this worktree', '이 worktree에서 Claude 시작') + '</button>');
    } else if (it.kind === 'svc') {
      h += '<h2 class="title">' + esc(d.instance + '/' + d.name) + '</h2><div class="sub"><span class="chip" style="color:' + (d.up ? 'var(--green)' : 'var(--gray)') + '">' +
        (d.up ? t('running', '실행 중') : t('stopped', '멈춤')) + '</span></div><div class="kv"><div>mode</div><div>' + esc(d.mode || '-') + '</div><div>port</div><div>' + (d.port || '-') +
        '</div><div>pid</div><div>' + (d.pid || '-') + '</div><div>open</div><div>' + esc(d.open || '-') + '</div><div>commit</div><div>' + esc(d.commit || '-') + '</div><div>' + t('started', '시작') + '</div><div>' + esc(d.started_at || '-') + '</div></div>';
      if (d.log) h += '<div class="docname">' + esc(d.log) + '</div><pre class="log" id="log"></pre>';
    } else if (it.kind === 'skill') {
      h += '<h2 class="title mono">' + esc(it.cmd) + '</h2><div class="sub">' + (it.proj ? '<span class="chip">' + t('project skill', '프로젝트 스킬') + '</span>' : '<span class="chip">devkit ' + esc(PLUGIN ? PLUGIN.version : '') + '</span>') +
        (d.user_only ? '<span class="chip" style="color:var(--yellow)">' + t('only when you invoke it', '직접 호출할 때만') + '</span>' : '') + '</div>' +
        '<p class="desc">' + esc(d.description || '') + '</p>' +
        '<div class="runbox">' + runBtn(it.cmd + ' ', t('Type into Claude', 'Claude에 입력')) +
        '<span>' + (d.hint ? '<code>' + esc(it.cmd + ' ' + d.hint) + '</code>' : '') + '<em>' + t('Arguments, then Enter, are yours to add.', '인자를 붙이고 Enter는 직접 누릅니다.') + '</em></span></div>' +
        '<div class="loc">' + esc(d.path || '') + '</div><div class="md" id="doc"></div>';
    } else if (it.kind === 'chk') {
      var c = CHECK[d.id] || [d.id, ''];
      h += '<h2 class="title">' + esc(c[0]) + '</h2><div class="sub"><span class="chip" style="color:' + (d.ok ? 'var(--green)' : 'var(--dim)') + '">' + (d.ok ? t('present', '있음') : t('missing', '없음')) + '</span>' +
        (d.detail ? '<span class="chip">' + esc(d.detail) + '</span>' : '') + '</div>' + (d.path ? '<div class="loc">' + esc(d.path) + '</div>' : '') +
        '<div class="hint">' + (d.ok ? t('Set up by', '이 항목을 만드는 곳') : t('To set it up', '세팅하려면')) + ' → <code>' + esc(c[1]) + '</code>' + '</div>';
    } else if (it.kind === 'run') {
      h += '<h2 class="title">' + esc(d.kind) + ' ' + verdict(d.verdict) + '</h2><div class="loc">' + esc(d.path) + '</div><pre class="log" id="raw"></pre>';
    }
    p.innerHTML = h;
    p.scrollTop = sameItem ? scroll : 0;
    var key = it.key;
    if ((it.kind === 'task' && d.doc) || it.kind === 'doc') loadInto('doc', it.kind === 'task' ? d.doc : d.path, {}, key);
    if (it.kind === 'svc' && d.log) loadInto('log', d.log, { tail: 300, raw: true }, key);
    if (it.kind === 'run') loadInto('raw', d.path, { raw: true }, key);
    if (it.kind === 'skill') {
      var got = it.proj ? invoke('read_text', { root: S.cur, path: d.path, tail: null }) : invoke('read_skill', { name: d.name });
      got.then(function (text) { var box = el('doc'); if (box && S.prevKey === key) box.innerHTML = window.kitMd.render(text.replace(/^---\n[\s\S]*?\n---\n/, '')); }, function (e) { var box = el('doc'); if (box) box.textContent = String(e); });
    }
  }

  function pick() { invoke('pick_folder').then(function (p) { if (p) addPath(p); }); }
  el('add').innerHTML = ic('folder-plus') + '<span>' + t('Add project', '프로젝트 추가') + '</span>'; el('add').title = t('Add project', '프로젝트 추가');
  el('sectProjects').textContent = t('Projects', '프로젝트');
  el('add').addEventListener('click', pick);
  el('empty').innerHTML = '<div class="drop"><div style="font-size:15px;color:var(--text);margin-bottom:6px">' + t('Add a repository', '저장소를 추가하세요') + '</div>' +
    t('Drop a project folder here or pick one. Worktrees resolve to their main repo.', '프로젝트 폴더를 여기에 끌어다 놓거나 선택하세요. worktree 는 메인 저장소로 묶입니다.') +
    '</div><button id="pick2">' + t('Choose folder…', '폴더 선택…') + '</button>';
  el('pick2').addEventListener('click', pick);
  el('projects').addEventListener('click', function (e) {
    var rm = e.target.closest('[data-rm]');
    if (rm) { e.stopPropagation(); remove(rm.getAttribute('data-rm')); return; }
    var cl = e.target.closest('[data-claude]');
    if (cl) { e.stopPropagation(); window.kitTerm.open(S.cur, cl.getAttribute('data-claude'), 'claude', base(cl.getAttribute('data-claude'))); renderSide(); return; }
    var se = e.target.closest('[data-ses]');
    if (se) { e.stopPropagation(); window.kitTerm.focus(+se.getAttribute('data-ses')); renderSide(); return; }
    var wt = e.target.closest('[data-wt]');
    if (wt) { e.stopPropagation(); window.kitTerm.focusOrOpen(S.cur, wt.getAttribute('data-wt'), base(wt.getAttribute('data-wt'))); renderSide(); return; }
    var pr = e.target.closest('.proj');
    if (pr) select(pr.getAttribute('data-path'));
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-act],[data-devkit],[data-archive],[data-archive-old]');
    if (!b || !S.cur) return;
    e.preventDefault(); e.stopPropagation();
    if (b.hasAttribute('data-act')) {
      var cmd = b.getAttribute('data-act');
      window.kitTerm.popup(S.cur, "claude '" + cmd.replace(/'/g, '') + "'", cmd, 'claude');
      renderSide(); return;
    }
    if (b.hasAttribute('data-devkit')) {
      window.kitTerm.popup(S.cur, devkitChain(b.getAttribute('data-devkit')), 'devkit ' + b.getAttribute('data-devkit'), 'shell');
      toast(t('Restart open Claude sessions to use it', '설치가 끝나면 열린 Claude 세션을 다시 시작하세요')); renderSide(); return;
    }
    if (b.hasAttribute('data-archive')) {
      var id = b.getAttribute('data-archive');
      if (S.armTask !== id) { S.armTask = id; S.prevKey = ''; renderPreview(); return; }
      S.armTask = null; archive([id]); return;
    }
    var s = snap();
    if (!S.armOld) { S.armOld = true; renderActions(s); setTimeout(function () { S.armOld = false; renderActions(snap()); }, 4000); return; }
    S.armOld = false; archive(oldDone(s).map(function (x) { return x.id; }));
  }, true);
  // Run buttons type the command into this project's Claude session (a new one if none); Enter stays with the user.
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-run]');
    if (!b || !S.cur) return;
    e.preventDefault(); e.stopPropagation();
    var cmd = b.getAttribute('data-run');
    window.kitTerm.sendToClaude(S.cur, cmd.slice(-1) === ' ' ? cmd : cmd + ' ');
    toast(t('Typed into Claude: ', 'Claude에 입력: ') + cmd.trim());
    renderSide();
  }, true);
  el('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab]');
    if (b) setTab(b.getAttribute('data-tab'));
  });
  el('tools').addEventListener('click', function (e) {
    var b = e.target.closest('[data-stage]');
    if (!b) return;
    S.stage = b.getAttribute('data-stage') || null;
    render();
  });
  el('list').addEventListener('click', function (e) {
    var jb = e.target.closest('[data-jump]');
    if (jb) {
      var j = jb.getAttribute('data-jump'), cut = j.indexOf('|');
      S.sel[S.cur + '|' + j.slice(0, cut)] = j.slice(cut + 1);
      if (j.slice(0, cut) === 'tasks') S.stage = null;
      setTab(j.slice(0, cut));
      return;
    }
    var fd = e.target.closest('[data-fold]');
    if (fd) { e.stopPropagation(); toggleFold(fd.getAttribute('data-fold')); return; }
    var r = e.target.closest('.row');
    if (!r) return;
    S.sel[S.cur + '|' + S.tab] = r.getAttribute('data-key');
    renderList();
    renderPreview();
  });
  function setTab(tab) { S.tab = tab; S.prevKey = ''; render(); }
  function move(dir) {
    var its = shown(items()), key = selKey(), i = 0;
    for (var k = 0; k < its.length; k++) if (its[k].key === key) i = k;
    i = Math.max(0, Math.min(its.length - 1, i + dir));
    if (!its[i]) return;
    S.sel[S.cur + '|' + S.tab] = its[i].key;
    renderList();
    renderPreview();
    var row = el('list').querySelector('.row.on');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
  // Zoom: the whole webview scales natively (xterm re-measures and the PTY gets the new size).
  var MAC = /Mac/.test(navigator.platform || navigator.userAgent);
  var ZOOMS = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2];
  var zoom = +localStorage.getItem('kd.zoom') || 1;
  function zoomStep(dir) {
    var i = 0;
    for (var k = 0; k < ZOOMS.length; k++) if (Math.abs(ZOOMS[k] - zoom) < Math.abs(ZOOMS[i] - zoom)) i = k;
    return ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + dir))];
  }
  var toastTimer = 0;
  window.kitToast = function (m) { toast(m); };
  function toast(msg) {
    var b = el('toast'); b.textContent = msg; b.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { b.classList.remove('on'); }, 900);
  }
  function setZoom(z, quiet) {
    zoom = z; localStorage.setItem('kd.zoom', String(z));
    try { T.webview.getCurrentWebview().setZoom(z); } catch (e) { document.body.style.zoom = z; }
    if (!quiet) toast(Math.round(z * 100) + '%');
    setTimeout(window.kitTerm.fit, 80);
  }
  if (zoom !== 1) setZoom(zoom, true);

  // Themes: tokens only (style.css). The terminal picks up the new colors too.
  var THEMES = [
    // [id, name, tip, bg, accent, sidebar, text, line]: the swatch is a tiny window drawn in the theme's own colors
    ['auto', t('Match system', '시스템 따라가기'), t('light or dark with macOS / Windows', 'OS 라이트·다크에 맞춤'), '#18191b', '#0090ff', '#111113', '#edeef0', '#2e3135'],
    ['graphite', 'Graphite', t('dark · slate', '다크 · 슬레이트'), '#18191b', '#0090ff', '#111113', '#edeef0', '#2e3135'],
    ['ink', 'Ink', t('dark · near-black', '다크 · 블랙'), '#111111', '#eeeeee', '#0b0b0b', '#eeeeee', '#262626'],
    ['graphite-light', 'Graphite Light', t('light · slate', '라이트 · 슬레이트'), '#fcfcfd', '#0090ff', '#f0f0f3', '#1c2024', '#d9d9e0'],
    ['paper', 'Paper', t('light · white', '라이트 · 화이트'), '#ffffff', '#202020', '#f9f9f9', '#202020', '#e8e8e8']
  ];
  var FONTS = [
    ['system', t('System font', '시스템 글꼴'), ''],
    ['paperlogy', t('Paperlogy', '페이퍼로지'), 'font-family:Paperlogy']
  ];
  var LANGS = [['auto', t('Match system', '시스템 따라가기')], ['en', 'English'], ['ko', '한국어']];
  function miniWin(x) {
    return '<span class="mw" style="--mb:' + x[3] + ';--ms:' + x[5] + ';--mt:' + x[6] + ';--ma:' + x[4] + ';--ml:' + x[7] + '"><i class="s"></i><i class="l1"></i><i class="l2"></i><i class="d"></i></span>';
  }
  function themeSwatch(x) {
    if (x[0] !== 'auto') return '<span class="tsw">' + miniWin(x) + '</span>';
    var dk = THEMES[1], lt = THEMES[3];
    return '<span class="tsw split">' + miniWin(lt) + miniWin(dk) + '</span>';
  }
  function setFont(name) {
    document.documentElement.dataset.font = name; localStorage.setItem('kd.font', name);
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(function () { window.kitTerm.fit(); });
  }
  var DARK_MQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function themePref() { return localStorage.getItem('kd.theme') || 'auto'; }
  function applyTheme() {
    var p = themePref(), light = DARK_MQ && DARK_MQ.matches;
    if (!THEMES.some(function (x) { return x[0] === p; })) p = 'auto';
    document.documentElement.dataset.theme = p === 'auto' ? (light ? 'graphite-light' : 'graphite') : p;
    window.kitTerm.retheme(); renderThemeBtn();
  }
  function setTheme(name) { localStorage.setItem('kd.theme', name); applyTheme(); }
  if (DARK_MQ && DARK_MQ.addEventListener) DARK_MQ.addEventListener('change', function () { if (themePref() === 'auto') applyTheme(); });
  function setLang(l) { localStorage.setItem('kd.lang', l); location.reload(); }
  function renderThemeBtn() {
    el('theme').innerHTML = ic('palette'); el('theme').title = t('Theme, font, language', '테마 · 글꼴 · 언어');
  }
  function closeMenu() { var m = document.querySelector('.menu'); if (m) m.remove(); }
  el('theme').addEventListener('click', function (e) {
    e.stopPropagation();
    if (document.querySelector('.menu')) return closeMenu();
    var cur = document.documentElement.dataset.theme, r = el('theme').getBoundingClientRect();
    var m = document.createElement('div');
    m.className = 'menu';
    var curFont = document.documentElement.dataset.font, curLang = localStorage.getItem('kd.lang') || 'auto';
    cur = themePref();
    function check(on) { return '<span class="sw" style="background:none;border:0;text-align:center">' + (on ? '✓' : '') + '</span>'; }
    m.innerHTML = '<div class="mh">' + t('Theme', '테마') + '</div>' + THEMES.map(function (x) {
      return '<button data-theme-pick="' + x[0] + '" class="' + (x[0] === cur ? 'on' : '') + '">' + themeSwatch(x) + '' + x[1] + (x[0] === cur ? ' ✓' : '') + '<span class="tip">' + x[2] + '</span></button>';
    }).join('') + '<div class="sep"></div><div class="mh">' + t('Font', '글꼴') + '</div>' + FONTS.map(function (x) {
      return '<button data-font-pick="' + x[0] + '" class="' + (x[0] === curFont ? 'on' : '') + '" style="' + x[2] + '">' + check(x[0] === curFont) + x[1] + '</button>';
    }).join('') + '<div class="sep"></div><div class="mh">' + t('Language', '언어') + '</div>' + LANGS.map(function (x) {
      return '<button data-lang-pick="' + x[0] + '" class="' + (x[0] === curLang ? 'on' : '') + '">' + check(x[0] === curLang) + x[1] + '</button>';
    }).join('');
    document.body.appendChild(m);
    m.style.left = r.left + 'px'; m.style.top = (r.top - m.offsetHeight - 6) + 'px';
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-theme-pick]');
    if (b) setTheme(b.getAttribute('data-theme-pick'));
    var lb = e.target.closest && e.target.closest('[data-lang-pick]');
    if (lb) setLang(lb.getAttribute('data-lang-pick'));
    var fb = e.target.closest && e.target.closest('[data-font-pick]');
    if (fb) setFont(fb.getAttribute('data-font-pick'));
    if (!e.target.closest || !e.target.closest('#theme')) closeMenu();
  });
  renderThemeBtn();

  // Sidebar: full, a narrow rail of project initials, or hidden (Cmd+B). Remembered.
  function sideMode(m) {
    document.body.classList.toggle('siderail', m === 'rail');
    document.body.classList.toggle('noside', m === 'hidden');
    localStorage.setItem('kd.side', m);
    el('sideBtn').innerHTML = ic(m === 'rail' ? 'panel-left' : 'panel-left-close');
    el('showSide').innerHTML = ic('panel-left');
    el('sideBtn').title = m === 'rail' ? t('Expand sidebar', '사이드바 펼치기') : t('Collapse sidebar (Cmd+B hides it)', '사이드바 접기 (⌘B 숨기기)');
    setTimeout(window.kitTerm.fit, 50);
  }
  function curSide() { return document.body.classList.contains('noside') ? 'hidden' : document.body.classList.contains('siderail') ? 'rail' : 'full'; }
  el('sideBtn').addEventListener('click', function (e) { e.stopPropagation(); sideMode(curSide() === 'rail' ? 'full' : 'rail'); });
  el('showSide').addEventListener('click', function () { sideMode('full'); });
  sideMode(localStorage.getItem('kd.side') || 'full');

  function togglePanel() { document.body.classList.toggle('nopanel'); setTimeout(window.kitTerm.fit, 50); }
  document.addEventListener('keydown', function (e) {
    // macOS uses Cmd only, so Ctrl keys (Ctrl+W, Ctrl+R, Ctrl+-, …) reach the shell and Claude Code.
    var meta = MAC ? e.metaKey : e.ctrlKey;
    if (meta && !e.altKey && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '_' || e.key === '0')) {
      e.preventDefault(); e.stopPropagation();
      setZoom(e.key === '0' ? 1 : zoomStep(e.key === '-' || e.key === '_' ? -1 : 1)); return;
    }
    var key = (e.key || '').toLowerCase();
    // Like herdr: ⌘N adds a project (a herdr space), ⌘D / ⇧⌘D split right / down. Windows: Ctrl+Shift+N / O / E.
    if (MAC ? (e.metaKey && !e.altKey && !e.shiftKey && key === 'n') : (e.ctrlKey && e.shiftKey && key === 'n')) { e.preventDefault(); e.stopPropagation(); pick(); return; }
    if (S.cur && (MAC ? (e.metaKey && !e.altKey && key === 'd') : (e.ctrlKey && e.shiftKey && (key === 'o' || key === 'e')))) {
      e.preventDefault(); e.stopPropagation();
      window.kitTerm.split(MAC ? (e.shiftKey ? 'col' : 'row') : (key === 'e' ? 'col' : 'row')); renderSide(); return;
    }
    if (meta && S.cur) {
      var k = e.key.toLowerCase();
      if (k === 't') { e.preventDefault(); e.stopPropagation(); window.kitTerm.open(S.cur, S.cur, e.shiftKey ? null : 'claude'); renderSide(); return; }
      if (k === 'w') { e.preventDefault(); e.stopPropagation(); window.kitTerm.closeActive(); renderSide(); return; }
      // Cmd+B: left sidebar (like most editors); Option+Cmd+B: right panel
      if ((k === 'b' || e.code === 'KeyB') && e.altKey) { e.preventDefault(); e.stopPropagation(); togglePanel(); return; }
      if (k === 'b') { e.preventDefault(); e.stopPropagation(); sideMode(curSide() === 'hidden' ? 'full' : 'hidden'); return; }
      if (k === 'r') { e.preventDefault(); e.stopPropagation(); refresh(S.cur, true); loadPlugin(); return; }
      if (e.shiftKey && (e.key === ']' || e.key === '[' || e.key === '}' || e.key === '{')) { e.preventDefault(); window.kitTerm.step(e.key === ']' || e.key === '}' ? 1 : -1); return; }
    }
    if (e.target && e.target.closest && !e.target.closest('#panel')) return; // terminal and sidebar keep their keys
    var typing = e.target && e.target.id === 'q';
    if (typing) {
      if (e.key === 'Escape') { e.target.value = ''; S.filter = ''; render(); e.target.blur(); }
      else if (e.key === 'Enter') e.target.blur();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
      return;
    }
    if (meta || e.altKey) return;
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); move(-1); }
    else if (e.key >= '1' && e.key <= String(TABS.length)) setTab(TABS[+e.key - 1][0]);
    else if (e.key === '/') { e.preventDefault(); el('q').focus(); }
    else if (e.key === 'Escape') { S.filter = ''; S.stage = null; if (el('q')) el('q').value = ''; render(); }
  }, true);
  el('newClaude').innerHTML = ic('sparkles') + '<span class="lb">Claude</span>';
  el('newClaude').title = '⌘T';
  el('newShell').innerHTML = ic('terminal') + '<span class="lb">' + t('Shell', '셸') + '</span>';
  el('togglePanel').innerHTML = ic('panel-right');
  el('newShell').title = '⇧⌘T';
  el('newClaude').addEventListener('click', function () { if (S.cur) { window.kitTerm.open(S.cur, S.cur, 'claude'); renderSide(); } });
  el('newShell').addEventListener('click', function () { if (S.cur) { window.kitTerm.open(S.cur, S.cur, null); renderSide(); } });
  el('togglePanel').addEventListener('click', togglePanel);
  el('preview').addEventListener('click', function (e) {
    var dl = e.target.closest('[data-doc]');
    if (dl) { S.sel[S.cur + '|' + S.tab] = 'd:' + dl.getAttribute('data-doc'); renderList(); renderPreview(); var row = el('list').querySelector('.row.on'); if (row) row.scrollIntoView({ block: 'nearest' }); return; }
    var cl = e.target.closest('[data-claude]');
    if (cl) { window.kitTerm.open(S.cur, cl.getAttribute('data-claude'), 'claude', base(cl.getAttribute('data-claude'))); renderSide(); }
  });
  el('top').addEventListener('click', function (e) {
    if (e.target.closest('#wide')) { document.body.classList.toggle('widepanel'); renderTop(); setTimeout(window.kitTerm.fit, 50); }
  });
  // Every split drags: sidebar | terminal | panel, and list / preview inside the panel. Sizes are remembered;
  // double-click a handle to go back to the default.
  function setSize(k, v) {
    if (v == null) { document.documentElement.style.removeProperty('--' + k); localStorage.removeItem('kd.' + k); }
    else { document.documentElement.style.setProperty('--' + k, v); localStorage.setItem('kd.' + k, v); }
    window.kitTerm.fit();
  }
  function drag(handle, onMove, key) {
    handle.addEventListener('dblclick', function () { if (key) { document.body.classList.remove('widepanel'); setSize(key, null); } });
    handle.addEventListener('mousedown', function (e) {
      e.preventDefault();
      document.body.classList.add('resizing', handle.classList.contains('handle-y') ? 'ry' : 'rx');
      function mv(ev) { onMove(ev); window.kitTerm.fit(); }
      function up() { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); document.body.classList.remove('resizing', 'rx', 'ry'); }
      document.addEventListener('mousemove', mv);
      document.addEventListener('mouseup', up);
    });
  }
  drag(el('phandle'), function (ev) {
    document.body.classList.remove('widepanel');
    var w = Math.max(320, Math.min(window.innerWidth - 560, window.innerWidth - ev.clientX));
    setSize('pw', w + 'px');
  }, 'pw');
  drag(el('shandle'), function (ev) {
    if (ev.clientX < 110) { setSize('sw', null); sideMode('rail'); return; }
    setSize('sw', Math.max(150, Math.min(460, ev.clientX)) + 'px');
  }, 'sw');
  el('shandle').title = el('phandle').title = el('vhandle').title = t('Drag to resize, double-click to reset', '드래그해서 크기 조절, 더블클릭하면 기본값');
  drag(el('vhandle'), function (ev) {
    var r = el('panel').getBoundingClientRect(), top = el('list').getBoundingClientRect().top;
    var h = Math.max(80, Math.min(r.bottom - top - 120, ev.clientY - top));
    setSize('lh', h + 'px');
  }, 'lh');
  T.event.listen('tauri://drag-enter', function () { document.body.classList.add('dragging'); });
  T.event.listen('tauri://drag-leave', function () { document.body.classList.remove('dragging'); });
  T.event.listen('tauri://drag-drop', function (e) {
    document.body.classList.remove('dragging');
    (e.payload.paths || []).forEach(addPath);
  });

  window.kitTerm.init(function () { renderSide(); });
  loadPlugin();
  invoke('load_projects').then(function (list) {
    S.projects = list || [];
    S.cur = S.projects.length ? S.projects[0].path : null;
    if (S.cur) window.kitTerm.setProject(S.cur);
    render();
    S.projects.forEach(function (p) { refresh(p.path, true); });
  });
  setInterval(function () { if (S.cur) refresh(S.cur, false); if (devkitNeed()) loadPlugin(); }, 2000);
  setInterval(function () { S.projects.forEach(function (p) { if (p.path !== S.cur) refresh(p.path, false); }); }, 30000);
})();
