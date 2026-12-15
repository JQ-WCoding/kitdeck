// kitdeck UI. Read-only: it asks the Rust side for snapshots and file text; the only thing it
// saves is the project list (app config folder).
(function () {
  'use strict';
  var T = window.__TAURI__;
  var invoke = T.core.invoke;
  var esc = window.kitMd.esc;
  var KO = (navigator.language || '').toLowerCase().indexOf('ko') === 0;
  function t(en, ko) { return KO ? ko : en; }

  var STAGES = ['analyzing', 'approved', 'checked', 'verified', 'human_verified', 'other'];
  var STAGE = {
    analyzing: [t('analyzing', '분석 중'), 'var(--blue)'],
    approved: [t('approved', '승인됨'), 'var(--cyan)'],
    checked: [t('checked', '점검'), 'var(--yellow)'],
    verified: [t('verified', '검증'), 'var(--green)'],
    human_verified: [t('human ok', '사람 확인'), 'var(--lime)'],
    other: [t('other', '기타'), 'var(--gray)']
  };
  var VERD = { PASS: 'var(--green)', FAIL: 'var(--red)', PARTIAL: 'var(--yellow)' };
  var CHECK = {
    router: [t('Router doc', '라우터 문서'), '/devkit:setup'],
    rules: [t('Rules (docs/rules)', '규칙 (docs/rules)'), '/devkit:setup'],
    checks: [t('Check commands', '점검 명령'), '/devkit:check'],
    runtime: [t('App run config', '앱 실행 설정'), '/devkit:run-app'],
    guard: [t('Guard allow list', '가드 허용 목록'), t('the devkit guard hook reads .devkit/guard.json', 'devkit 가드 훅이 .devkit/guard.json 을 읽습니다')],
    peer_review: [t('Peer review config', '동료 리뷰 설정'), '/devkit:peer-review'],
    screen_profile: [t('Screen dev profile', '화면 개발 프로필'), '/devkit:develop-screen'],
    project_skills: [t('Project skills / agents', '프로젝트 스킬 / 에이전트'), '/devkit:suggest-skills'],
    devkit_excluded: [t('.devkit kept out of Git', '.devkit Git 제외'), t('add .devkit/ to .git/info/exclude (record_run.py does it on the first record)', '.git/info/exclude 에 .devkit/ 추가 (record_run.py 가 첫 기록 때 해 줍니다)')]
  };
  var GROUP = {
    router: t('Router', '라우터'), rules: 'docs/rules', guide: 'docs/guide', agent: t('Agents', '에이전트'), skill: t('Project skills', '프로젝트 스킬'),
    wt: 'Worktree', svc: t('run-app services', 'run-app 서비스'), chk: t('Checklist', '체크리스트'), run: t('Records without a task', '작업 없는 실행 기록')
  };
  var TABS = [['tasks', t('Tasks', '작업')], ['rules', t('Rules', '규칙')], ['run', t('Worktrees · Run', 'Worktree · 실행')], ['setup', t('Setup', '세팅')]];

  var S = { projects: [], snaps: {}, errors: {}, cur: null, tab: 'tasks', sel: {}, filter: '', stage: null, listHtml: '', prevKey: '', prevSig: '' };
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
  function stagePill(st) { var s = STAGE[st] || STAGE.other; return '<span class="pill" style="' + tint(s[1]) + '">' + s[0] + '</span>'; }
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

  function items() {
    var s = snap();
    if (!s) return [];
    var out = [];
    var f = S.filter.toLowerCase();
    function keep(text) { return !f || text.toLowerCase().indexOf(f) >= 0; }
    if (S.tab === 'tasks') {
      s.tasks.forEach(function (x) {
        if (S.stage && x.stage !== S.stage) return;
        if (!keep(x.id + ' ' + x.title)) return;
        out.push({ key: 't:' + x.id, kind: 'task', d: x, html:
          stagePill(x.stage) + '<div style="min-width:0"><div class="t1">' + esc(x.id) + '</div><div class="t2">' + esc(x.title || '—') + '</div></div>' +
          '<div class="side">' + verdict(x.verdict) + (x.open_questions ? '<span class="q">?' + x.open_questions + '</span>' : '') +
          (x.edited_after_approval ? '<span class="ed" title="' + t('edited after approval', '승인 후 수정됨') + '">✎</span>' : '') + '<span>' + age(x.updated) + '</span></div>' });
      });
    } else if (S.tab === 'rules') {
      s.rules.forEach(function (d) {
        if (!keep(d.group + ' ' + d.name)) return;
        out.push({ key: 'd:' + d.path, kind: 'doc', d: d, group: d.group, html: '<span class="dot" style="background:var(--dim)"></span><div class="t1">' + esc(d.name) + '</div><div></div>' });
      });
    } else if (S.tab === 'run') {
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
      s.setup.forEach(function (c) {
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

  function renderSide() {
    el('projects').innerHTML = S.projects.map(function (p) {
      var s = S.snaps[p.path], err = S.errors[p.path];
      var meta = err ? '<span class="err">' + esc(err) + '</span>' : !s ? '…' :
        esc(s.repo.branch || '') + ' · ' + t('setup', '세팅') + ' ' + s.setup.filter(function (c) { return c.ok; }).length + '/' + s.setup.length +
        ' · ' + t('tasks', '작업') + ' ' + s.tasks.length + (s.services.length ? ' · ▲' + s.services.filter(function (v) { return v.up; }).length : '');
      var bar = '';
      if (s && s.tasks.length) {
        bar = '<div class="bar">' + STAGES.map(function (st) {
          var n = s.tasks.filter(function (x) { return x.stage === st; }).length;
          return n ? '<i style="width:' + (100 * n / s.tasks.length) + '%;background:' + STAGE[st][1] + '"></i>' : '';
        }).join('') + '</div>';
      }
      var wts = '';
      if (p.path === S.cur && s && s.worktrees.length) {
        wts = '<div class="wts">' + s.worktrees.map(function (w) {
          var n = window.kitTerm.count(w.path);
          return '<div class="wt" data-wt="' + esc(w.path) + '" title="' + esc(w.path) + '"><span class="dot" style="background:' + (n ? 'var(--green)' : 'var(--line)') + '"></span>' +
            '<span class="wn">' + esc(w.branch || base(w.path)) + '</span>' + (w.changes ? '<span class="q">±' + w.changes + '</span>' : '') +
            '<button class="wc" data-claude="' + esc(w.path) + '" title="' + t('Start Claude here', '여기서 Claude 시작') + '">▶</button></div>';
        }).join('') + '</div>';
      }
      return '<div class="proj' + (p.path === S.cur ? ' on' : '') + '" data-path="' + esc(p.path) + '"><div class="name">' + esc(base(p.path)) +
        '</div><div class="meta">' + meta + '</div>' + bar + wts + '<button class="x" data-rm="' + esc(p.path) + '" title="' + t('Remove from list', '목록에서 빼기') + '">×</button></div>';
    }).join('');
  }

  function renderTop() {
    var s = snap(), err = S.errors[S.cur];
    var chips = '';
    if (s) {
      var up = s.services.filter(function (v) { return v.up; }).length;
      chips = '<div class="chips">' + (s.repo.branch ? '<span class="chip">⎇ <b>' + esc(s.repo.branch) + '</b></span>' : '') +
        '<span class="chip">' + t('setup', '세팅') + ' <b>' + s.setup.filter(function (c) { return c.ok; }).length + '/' + s.setup.length + '</b></span>' +
        '<span class="chip">' + t('tasks', '작업') + ' <b>' + s.tasks.length + '</b></span>' +
        '<span class="chip">worktree <b>' + s.worktrees.length + '</b></span>' +
        (s.services.length ? '<span class="chip">' + t('up', '실행 중') + ' <b>' + up + '/' + s.services.length + '</b></span>' : '') +
        (s.repo.devkit ? '' : '<span class="chip">' + t('no .devkit', '.devkit 없음') + '</span>') + '<span class="chip">' + t('read-only', '읽기 전용') + '</span></div>';
    }
    el('top').innerHTML = '<h1 data-tauri-drag-region>devkit · ' + esc(base(S.cur)) + '</h1><button class="wide" id="wide" title="' + t('Wider panel', '넓게 보기') + '">⤢</button><span class="path">' + esc(S.cur) + '</span>' + chips +
      (err ? '<div style="color:var(--red);width:100%">' + esc(err) + '</div>' : '');
  }

  function renderTabs() {
    var s = snap();
    var n = s ? { tasks: s.tasks.length, rules: s.rules.length, run: s.worktrees.length + s.services.length, setup: s.setup.length } : {};
    el('tabs').innerHTML = TABS.map(function (x, i) {
      return '<button data-tab="' + x[0] + '" class="' + (S.tab === x[0] ? 'on' : '') + '" title="' + (i + 1) + '">' + x[1] + '<span class="n">' + (n[x[0]] == null ? '' : n[x[0]]) + '</span></button>';
    }).join('');
  }

  function renderFilters() {
    var tools = el('tools');
    if (!el('q')) {
      tools.innerHTML = '<input id="q" placeholder="' + t('Filter  ( / )', '찾기  ( / )') + '" spellcheck="false" /><div class="filters" id="filters"></div>';
      el('q').addEventListener('input', function (e) { S.filter = e.target.value; renderList(); renderPreview(); });
    }
    var s = snap(), f = el('filters');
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
    var its = items(), key = selKey();
    if (!its.some(function (i) { return i.key === key; })) {
      key = its.length ? its[0].key : null;
      S.sel[S.cur + '|' + S.tab] = key;
    }
    var html = '', group = null;
    its.forEach(function (i) {
      if (i.group && i.group !== group) { group = i.group; html += '<div class="group">' + esc(GROUP[group] || group) + '</div>'; }
      html += '<div class="row' + (i.key === key ? ' on' : '') + '" data-key="' + esc(i.key) + '">' + i.html + '</div>';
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
    if (S.tab === 'tasks') return t('No tasks in .devkit/work. /devkit:analyze starts one.', '.devkit/work 에 작업이 없습니다. /devkit:analyze 로 시작합니다.');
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
      h += '<h2 class="title">' + esc(d.title || d.id) + '</h2><div class="sub">' + stagePill(d.stage) + verdict(d.verdict) +
        (d.approved ? '<span class="chip">' + t('approved copy', '승인본 있음') + '</span>' : '') +
        (d.edited_after_approval ? '<span class="chip" style="color:var(--violet)">✎ ' + t('edited after approval', '승인 후 수정됨') + '</span>' : '') +
        (d.open_questions ? '<span class="chip" style="color:var(--yellow)">' + t('open questions', '확인 필요') + ' ' + d.open_questions + '</span>' : '') +
        '<span class="chip">' + age(d.updated) + '</span></div><div class="loc">' + esc(d.path) + '</div>';
      if (d.runs.length) {
        h += '<table class="runs">' + d.runs.map(function (r) {
          return '<tr><td class="k">' + esc(r.kind) + '</td><td>' + verdict(r.verdict) + '</td><td class="m">' + esc((r.branch || '') + ' ' + (r.commit || '')) + '<br>' + esc(when(r.finished_at)) + '</td><td>' +
            (r.by === 'user' ? '👤 ' : '') + esc(r.summary) + (r.known ? '' : ' <span style="color:var(--dim)">(' + t('not a devkit record', 'devkit 기록 아님') + ')</span>') + '</td></tr>';
        }).join('') + '</table>';
      }
      if (d.doc) h += '<div class="docname">' + esc(base(d.doc)) + '</div><div class="md" id="doc"></div>';
    } else if (it.kind === 'doc') {
      h += '<div class="loc">' + esc(d.path) + '</div><div class="md" id="doc"></div>';
    } else if (it.kind === 'wt') {
      h += '<h2 class="title">' + esc(base(d.path)) + (d.current ? ' <span class="chip">' + t('this checkout', '현재 위치') + '</span>' : '') + '</h2><div class="loc">' + esc(d.path) + '</div>' +
        '<div class="kv"><div>branch</div><div>' + esc(d.branch || '-') + '</div><div>HEAD</div><div>' + esc(d.head) + '</div><div>' + t('changes', '변경') + '</div><div>' +
        (d.changes == null ? t('folder missing (git worktree prune)', '폴더 없음 (git worktree prune)') : d.changes) + '</div></div>' +
        (d.changes == null ? '' : '<button class="btn-claude" data-claude="' + esc(d.path) + '">▶ ' + t('Start Claude in this worktree', '이 worktree에서 Claude 시작') + '</button>');
    } else if (it.kind === 'svc') {
      h += '<h2 class="title">' + esc(d.instance + '/' + d.name) + '</h2><div class="sub"><span class="chip" style="color:' + (d.up ? 'var(--green)' : 'var(--gray)') + '">' +
        (d.up ? t('running', '실행 중') : t('stopped', '멈춤')) + '</span></div><div class="kv"><div>mode</div><div>' + esc(d.mode || '-') + '</div><div>port</div><div>' + (d.port || '-') +
        '</div><div>pid</div><div>' + (d.pid || '-') + '</div><div>open</div><div>' + esc(d.open || '-') + '</div><div>commit</div><div>' + esc(d.commit || '-') + '</div><div>' + t('started', '시작') + '</div><div>' + esc(d.started_at || '-') + '</div></div>';
      if (d.log) h += '<div class="docname">' + esc(d.log) + '</div><pre class="log" id="log"></pre>';
    } else if (it.kind === 'chk') {
      var c = CHECK[d.id] || [d.id, ''];
      h += '<h2 class="title">' + esc(c[0]) + '</h2><div class="sub"><span class="chip" style="color:' + (d.ok ? 'var(--green)' : 'var(--dim)') + '">' + (d.ok ? t('present', '있음') : t('missing', '없음')) + '</span>' +
        (d.detail ? '<span class="chip">' + esc(d.detail) + '</span>' : '') + '</div>' + (d.path ? '<div class="loc">' + esc(d.path) + '</div>' : '') +
        '<div class="hint">' + (d.ok ? t('Set up by', '이 항목을 만드는 곳') : t('To set it up', '세팅하려면')) + ' → <code>' + esc(c[1]) + '</code></div>';
    } else if (it.kind === 'run') {
      h += '<h2 class="title">' + esc(d.kind) + ' ' + verdict(d.verdict) + '</h2><div class="loc">' + esc(d.path) + '</div><pre class="log" id="raw"></pre>';
    }
    p.innerHTML = h;
    p.scrollTop = sameItem ? scroll : 0;
    var key = it.key;
    if ((it.kind === 'task' && d.doc) || it.kind === 'doc') loadInto('doc', it.kind === 'task' ? d.doc : d.path, {}, key);
    if (it.kind === 'svc' && d.log) loadInto('log', d.log, { tail: 300, raw: true }, key);
    if (it.kind === 'run') loadInto('raw', d.path, { raw: true }, key);
  }

  function pick() { invoke('pick_folder').then(function (p) { if (p) addPath(p); }); }
  el('add').textContent = '+ ' + t('Add project', '프로젝트 추가');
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
    var wt = e.target.closest('[data-wt]');
    if (wt) { e.stopPropagation(); window.kitTerm.focusOrOpen(S.cur, wt.getAttribute('data-wt'), base(wt.getAttribute('data-wt'))); renderSide(); return; }
    var pr = e.target.closest('.proj');
    if (pr) select(pr.getAttribute('data-path'));
  });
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
    var r = e.target.closest('.row');
    if (!r) return;
    S.sel[S.cur + '|' + S.tab] = r.getAttribute('data-key');
    renderList();
    renderPreview();
  });
  function setTab(tab) { S.tab = tab; S.prevKey = ''; render(); }
  function move(dir) {
    var its = items(), key = selKey(), i = 0;
    for (var k = 0; k < its.length; k++) if (its[k].key === key) i = k;
    i = Math.max(0, Math.min(its.length - 1, i + dir));
    if (!its[i]) return;
    S.sel[S.cur + '|' + S.tab] = its[i].key;
    renderList();
    renderPreview();
    var row = el('list').querySelector('.row.on');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
  function togglePanel() { document.body.classList.toggle('nopanel'); setTimeout(window.kitTerm.fit, 50); }
  document.addEventListener('keydown', function (e) {
    var meta = e.metaKey || e.ctrlKey;
    if (meta && S.cur) {
      var k = e.key.toLowerCase();
      if (k === 't') { e.preventDefault(); e.stopPropagation(); window.kitTerm.open(S.cur, S.cur, e.shiftKey ? null : 'claude'); renderSide(); return; }
      if (k === 'w') { e.preventDefault(); e.stopPropagation(); window.kitTerm.closeActive(); renderSide(); return; }
      if (k === 'b') { e.preventDefault(); e.stopPropagation(); togglePanel(); return; }
      if (k === 'r') { e.preventDefault(); e.stopPropagation(); refresh(S.cur, true); return; }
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
    else if (e.key >= '1' && e.key <= '4') setTab(TABS[+e.key - 1][0]);
    else if (e.key === '/') { e.preventDefault(); el('q').focus(); }
    else if (e.key === 'Escape') { S.filter = ''; S.stage = null; if (el('q')) el('q').value = ''; render(); }
  }, true);
  el('newClaude').textContent = '▶ Claude';
  el('newClaude').title = '⌘T';
  el('newShell').textContent = '+ ' + t('Shell', '셸');
  el('newShell').title = '⇧⌘T';
  el('newClaude').addEventListener('click', function () { if (S.cur) { window.kitTerm.open(S.cur, S.cur, 'claude'); renderSide(); } });
  el('newShell').addEventListener('click', function () { if (S.cur) { window.kitTerm.open(S.cur, S.cur, null); renderSide(); } });
  el('togglePanel').addEventListener('click', togglePanel);
  el('preview').addEventListener('click', function (e) {
    var cl = e.target.closest('[data-claude]');
    if (cl) { window.kitTerm.open(S.cur, cl.getAttribute('data-claude'), 'claude', base(cl.getAttribute('data-claude'))); renderSide(); }
  });
  el('top').addEventListener('click', function (e) {
    if (e.target.closest('#wide')) { document.body.classList.toggle('widepanel'); setTimeout(window.kitTerm.fit, 50); }
  });
  function drag(handle, onMove) {
    handle.addEventListener('mousedown', function (e) {
      e.preventDefault();
      document.body.style.userSelect = 'none';
      function mv(ev) { onMove(ev); window.kitTerm.fit(); }
      function up() { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); document.body.style.userSelect = ''; }
      document.addEventListener('mousemove', mv);
      document.addEventListener('mouseup', up);
    });
  }
  drag(el('phandle'), function (ev) {
    document.body.classList.remove('widepanel');
    var w = Math.max(320, Math.min(window.innerWidth - 560, window.innerWidth - ev.clientX));
    document.documentElement.style.setProperty('--pw', w + 'px');
  });
  drag(el('vhandle'), function (ev) {
    var r = el('panel').getBoundingClientRect(), top = el('list').getBoundingClientRect().top;
    var h = Math.max(80, Math.min(r.bottom - top - 120, ev.clientY - top));
    document.documentElement.style.setProperty('--lh', h + 'px');
  });
  T.event.listen('tauri://drag-enter', function () { document.body.classList.add('dragging'); });
  T.event.listen('tauri://drag-leave', function () { document.body.classList.remove('dragging'); });
  T.event.listen('tauri://drag-drop', function (e) {
    document.body.classList.remove('dragging');
    (e.payload.paths || []).forEach(addPath);
  });

  window.kitTerm.init(function () { renderSide(); });
  invoke('load_projects').then(function (list) {
    S.projects = list || [];
    S.cur = S.projects.length ? S.projects[0].path : null;
    if (S.cur) window.kitTerm.setProject(S.cur);
    render();
    S.projects.forEach(function (p) { refresh(p.path, true); });
  });
  setInterval(function () { if (S.cur) refresh(S.cur, false); }, 2000);
  setInterval(function () { S.projects.forEach(function (p) { if (p.path !== S.cur) refresh(p.path, false); }); }, 30000);
})();
