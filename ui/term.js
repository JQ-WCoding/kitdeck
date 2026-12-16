// Terminal sessions (xterm.js over a PTY in the Rust side). Sessions belong to a project; switching
// projects hides them but keeps them running. Closing the app ends them.
(function () {
  'use strict';
  var T = window.__TAURI__;
  var invoke = T.core.invoke;
  var KO = document.documentElement.lang === 'ko';
  function t(en, ko) { return KO ? ko : en; }
  function base(p) { var a = String(p).split(/[\\/]/); return a[a.length - 1] || p; }
  function esc(s) { return window.kitMd.esc(s); }

  var ANSI = {
    black: '#1b2133', red: '#f0616d', green: '#3fca7a', yellow: '#e5b93a', blue: '#5b9cff', magenta: '#b48cff', cyan: '#34c3d6', white: '#dbe2f1',
    brightBlack: '#5b6680', brightRed: '#ff7b86', brightGreen: '#5fe39a', brightYellow: '#f5cd57', brightBlue: '#7fb2ff', brightMagenta: '#c9a8ff', brightCyan: '#5fd8e8', brightWhite: '#ffffff'
  };
  // Background, text, cursor and selection follow the app theme (CSS tokens in style.css).
  function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  // Light themes need darker ANSI colors to stay readable on a white background.
  var ANSI_LIGHT = {
    black: '#1c2024', red: '#ce2c31', green: '#218358', yellow: '#ab6400', blue: '#0d74ce', magenta: '#8e4ec6', cyan: '#107d98', white: '#8b8d98',
    brightBlack: '#60646c', brightRed: '#dc3e42', brightGreen: '#2b9a66', brightYellow: '#c47a00', brightBlue: '#0090ff', brightMagenta: '#9a5cd0', brightCyan: '#0e95b5', brightWhite: '#b9bbc6'
  };
  function theme() {
    var o = {}, src = css('--scheme') === 'light' ? ANSI_LIGHT : ANSI;
    for (var k in src) o[k] = src[k];
    o.background = css('--term-bg'); o.foreground = css('--term-fg'); o.cursor = css('--accent'); o.cursorAccent = css('--term-bg'); o.selectionBackground = css('--term-sel');
    return o;
  }
  function font() { return css('--term-font'); }
  // Hangul typed in WebKit: hold the syllable being composed (shown at the cursor), send it finished (hangul.js).
  function hangul(term) {
    var root = term.element, ta = term.textarea, screen = root.querySelector('.xterm-screen');
    var mark = document.createElement('div');
    mark.className = 'kd-marked'; mark.hidden = true;
    root.appendChild(mark);
    var h = window.kitHangul.create(function (d) { term.input(d, true); }, function (v) {
      mark.textContent = v || ''; mark.hidden = !v;
      if (!v || !screen) return;
      var cw = screen.clientWidth / term.cols, rh = screen.clientHeight / term.rows, b = term.buffer.active;
      mark.style.left = (screen.offsetLeft + b.cursorX * cw) + 'px';
      mark.style.top = (screen.offsetTop + b.cursorY * rh) + 'px';
      mark.style.height = rh + 'px'; mark.style.lineHeight = rh + 'px';
    });
    // Capture on the terminal element runs before xterm's own listeners on its textarea.
    root.addEventListener('input', function (e) { if (e.target === ta && h.input(e) === 'take') e.stopPropagation(); }, true);
    root.addEventListener('keydown', function (e) { if (e.target === ta && h.keydown(e) === 'take') e.stopPropagation(); }, true);
    ta.addEventListener('blur', h.blur);
  }

  // Sessions belong to a project. A tab holds a layout tree of panes: a leaf {uid} or {dir: 'row' | 'col', kids}.
  // A popup session (an action button's run) sits over the terminal area, outside the tabs.
  var sessions = [];
  var tabs = [];
  var active = {};
  var popups = {};
  var project = null;
  var seq = 0, tabSeq = 0;
  var onChange = function () {};

  function mine() { return sessions.filter(function (s) { return s.project === project; }); }
  function byUid(uid) { for (var i = 0; i < sessions.length; i++) if (sessions[i].uid === uid) return sessions[i]; return null; }
  function tabsOf(p) { return tabs.filter(function (x) { return x.project === p; }); }
  function tabById(id) { for (var i = 0; i < tabs.length; i++) if (tabs[i].id === id) return tabs[i]; return null; }
  function leaves(n) { return n.uid != null ? [n.uid] : n.kids.reduce(function (a, k) { return a.concat(leaves(k)); }, []); }
  function tabOf(s) { for (var i = 0; i < tabs.length; i++) if (leaves(tabs[i].root).indexOf(s.uid) >= 0) return tabs[i]; return null; }
  function activeTab() { return tabById(active[project]); }
  function focused() {
    var pop = popups[project];
    if (pop) return pop;
    var tb = activeTab();
    return tb ? byUid(tb.focus) : null;
  }

  // Put a pane beside uid: inside a split of the same direction, or as a new split of two.
  function insertBeside(n, uid, add, dir) {
    if (n.uid != null) return n.uid === uid ? { dir: dir, kids: [n, { uid: add }] } : n;
    var i = n.kids.map(function (k) { return k.uid; }).indexOf(uid);
    if (i >= 0 && n.dir === dir) { var kids = n.kids.slice(); kids.splice(i + 1, 0, { uid: add }); return { dir: dir, kids: kids }; }
    return { dir: n.dir, kids: n.kids.map(function (k) { return insertBeside(k, uid, add, dir); }) };
  }
  function removeLeaf(n, uid) {
    if (n.uid != null) return n.uid === uid ? null : n;
    var kids = n.kids.map(function (k) { return removeLeaf(k, uid); }).filter(Boolean);
    return !kids.length ? null : kids.length === 1 ? kids[0] : { dir: n.dir, kids: kids };
  }

  function fitTab(tb) {
    if (!tb) return;
    leaves(tb.root).forEach(function (u) { var s = byUid(u); if (s) { try { s.fit.fit(); } catch (e) { /* hidden */ } } });
  }
  function fitActive() {
    fitTab(activeTab());
    var pop = popups[project];
    if (pop) { try { pop.fit.fit(); } catch (e) { /* hidden */ } }
  }

  // Rebuild a tab's DOM from its tree; pane elements move, so their terminals keep running.
  function build(tb) {
    if (!tb.el) { tb.el = document.createElement('div'); tb.el.className = 'tabview'; document.getElementById('terms').appendChild(tb.el); }
    function node(n) {
      if (n.uid != null) { var s = byUid(n.uid); return s ? s.el : document.createElement('div'); }
      var d = document.createElement('div');
      d.className = 'split ' + n.dir;
      n.kids.forEach(function (k) { d.appendChild(node(k)); });
      return d;
    }
    var keep = tb.el.firstChild, next = node(tb.root);
    if (keep !== next) { tb.el.innerHTML = ''; tb.el.appendChild(next); }
    tb.el.classList.toggle('multi', tb.root.uid == null);
  }

  function show(s) {
    var tb = s && !s.popup ? tabOf(s) : null;
    if (tb) { active[s.project] = tb.id; tb.focus = s.uid; }
    paint();
    var target = s || focused();
    if (target) requestAnimationFrame(function () { fitActive(); target.term.focus(); });
    render();
    onChange();
  }
  // Which tab view and popup are visible, and which pane has focus.
  function paint() {
    var tb = activeTab(), pop = popups[project];
    tabs.forEach(function (x) { if (x.el) x.el.classList.toggle('on', x === tb); });
    sessions.forEach(function (x) { x.el.classList.toggle('focus', !!tb && x.uid === tb.focus); });
    var box = document.getElementById('tpop');
    box.hidden = !pop;
    // The popup box holds only this project's popup; another project's waits outside the document.
    var pb = box.querySelector('.pb');
    Array.prototype.slice.call(pb.children).forEach(function (c) { if (!pop || c !== pop.el) pb.removeChild(c); });
    if (pop && pop.el.parentNode !== pb) pb.appendChild(pop.el);
  }

  // opts: {into: tab, beside: uid, dir} to split; {popup: {done: 'exit' | 'idle'}} for an action run.
  function open(proj, cwd, cmd, label, opts) {
    opts = opts || {};
    var el = document.createElement('div');
    el.className = 'pane';
    var inner = document.createElement('div');
    inner.className = 'term';
    el.appendChild(inner);
    var term = new window.Terminal({
      fontFamily: font(),
      fontSize: 12, lineHeight: 1.2, theme: theme(), cursorBlink: true, scrollback: 10000, allowProposedApi: true,
      macOptionIsMeta: true
    });
    var fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    var s = { uid: ++seq, id: null, project: proj, cwd: cwd, cmd: cmd || null, title: (cmd ? cmd.split(' ')[0] : t('shell', '셸')) + ' · ' + (label || base(cwd)), label: label || base(cwd), term: term, fit: fit, el: el, alive: true, born: Date.now(), sid: 'kd' + Date.now().toString(36) + '-' + (seq), popup: opts.popup || null };
    sessions.push(s);
    if (s.popup) {
      popups[proj] = s;
      document.getElementById('tpop').querySelector('.pb').appendChild(el);
    } else if (opts.into) {
      opts.into.root = insertBeside(opts.into.root, opts.beside, s.uid, opts.dir);
      build(opts.into);
    } else {
      var tb = { id: ++tabSeq, project: proj, root: { uid: s.uid }, focus: s.uid };
      tabs.push(tb);
      build(tb);
    }
    term.open(inner);
    hangul(term);
    el.addEventListener('mousedown', function () { if (!s.popup) { var x = tabOf(s); if (x && x.focus !== s.uid) { x.focus = s.uid; paint(); render(); onChange(); } } });
    show(s);
    try { fit.fit(); } catch (e) { /* first layout */ }
    var ch = new T.core.Channel();
    ch.onmessage = function (m) {
      if (m.data != null) { term.write(m.data); if (s.pending) typeWhenQuiet(s); }
      if (m.exit) {
        s.alive = false;
        if (s.popup) { done(s); return; }
        // A session that ran a while closes its pane (the empty view offers Claude / Shell again); one that died at once stays so its error can be read.
        if (Date.now() - s.born > 3000) { close(s); onChange(); return; }
        term.write('\r\n\x1b[2m[' + t('session ended', '세션 종료') + ']\x1b[0m\r\n'); render(); onChange();
      }
    };
    invoke('pty_open', { cwd: cwd, cmd: s.cmd, session: s.sid, cols: term.cols, rows: term.rows, onEvent: ch }).then(function (id) {
      s.id = id;
      term.onData(function (d) { if (s.alive) invoke('pty_write', { id: id, data: d }); });
      term.onResize(function (sz) { if (s.alive) invoke('pty_resize', { id: id, cols: sz.cols, rows: sz.rows }); });
      onChange();
    }, function (e) { s.alive = false; term.write('kitdeck: ' + e + '\r\n'); render(); });
    return s;
  }

  // A new Claude session takes typed input only once its screen is up: wait until output has been
  // quiet for a moment, and at least 2.5 s after start.
  function typeWhenQuiet(s) {
    clearTimeout(s.pt);
    s.pt = setTimeout(function () {
      if (!s.pending || s.id == null || !s.alive) return;
      if (Date.now() - s.t0 < 2500) return typeWhenQuiet(s);
      invoke('pty_write', { id: s.id, data: s.pending }); s.pending = null;
    }, 900);
  }


  function close(s) {
    if (s.id != null && s.alive) invoke('pty_close', { id: s.id });
    invoke('session_forget', { session: s.sid });
    delete STATUS[s.sid];
    clearTimeout(s.doneT);
    s.term.dispose();
    s.el.remove();
    sessions = sessions.filter(function (x) { return x !== s; });
    if (popups[s.project] === s) delete popups[s.project];
    var tb = tabOf(s) || tabs.filter(function (x) { return x.project === s.project && leaves(x.root).indexOf(s.uid) >= 0; })[0];
    if (tb) {
      tb.root = removeLeaf(tb.root, s.uid);
      if (!tb.root) {
        if (tb.el) tb.el.remove();
        tabs = tabs.filter(function (x) { return x !== tb; });
        if (active[s.project] === tb.id) { var rest = tabsOf(s.project); active[s.project] = rest.length ? rest[rest.length - 1].id : null; }
      } else {
        if (tb.focus === s.uid) tb.focus = leaves(tb.root)[0];
        build(tb);
      }
    }
    show(null);
    onChange();
  }

  // An action run in a popup ends: a shell when its command chain succeeds (it then exits), Claude when
  // devkit's status goes from working to idle. Then it closes after a moment; a FAIL on screen keeps it.
  function screenText(s, n) {
    var b = s.term.buffer.active, out = [];
    for (var i = Math.max(0, b.length - (n || 60)); i < b.length; i++) { var l = b.getLine(i); if (l) out.push(l.translateToString(true)); }
    return out.join('\n');
  }
  function done(s) {
    var failed = /\bFAIL\b/.test(screenText(s));
    if (failed) { s.failed = true; renderPop(); return; }
    toast(t('Done: ', '완료: ') + s.label);
    close(s);
  }
  function watchPopups() {
    Object.keys(popups).forEach(function (p) {
      var s = popups[p], st = STATUS[s.sid];
      if (!s || s.popup.done !== 'idle' || !s.alive || !st) return;
      if (st.state === 'working') { s.wasWorking = true; clearTimeout(s.doneT); s.doneT = null; }
      else if (st.state === 'idle' && s.wasWorking && !s.doneT) {
        s.doneT = setTimeout(function () { var now = STATUS[s.sid]; if (popups[s.project] === s && now && now.state === 'idle') done(s); }, 3000);
      } else if (st.state === 'waiting') { clearTimeout(s.doneT); s.doneT = null; }
    });
  }
  function toast(msg) { if (window.kitToast) window.kitToast(msg); }
  function renderPop() {
    var s = popups[project], box = document.getElementById('tpop');
    if (!s) return;
    var st = STATUS[s.sid];
    var state = s.failed ? '<span class="sbadge wait">FAIL</span>' : !s.alive ? '' : st && st.state === 'waiting' ? '<span class="sbadge wait">' + t('needs you', '입력 대기') + '</span>' :
      '<span class="sbadge run"><i></i>' + t('running', '실행 중') + '</span>';
    var html = window.kitIc(s.cmd ? 'sparkles' : 'terminal', 's') + '<b>' + esc(s.label) + '</b>' + state +
      '<span class="sp"></span><button data-pop="tab">' + t('Move to tab', '탭으로 옮기기') + '</button><button data-pop="close" title="' + t('Close (ends the session)', '닫기 (세션 종료)') + '">' + window.kitIc('x', 's') + '</button>';
    var h = box.querySelector('.ph');
    if (h.innerHTML !== html) h.innerHTML = html;
  }
  function toTab(s) {
    delete popups[s.project];
    s.popup = null;
    var tb = { id: ++tabSeq, project: s.project, root: { uid: s.uid }, focus: s.uid };
    tabs.push(tb);
    build(tb);
    show(s);
  }

  // What each session is doing, from devkit's kitdeck hook (<app data>/sessions/<sid>.json); empty without devkit.
  var STATUS = {};
  function short(name) { return (name || '').replace(/^devkit:/, ''); }
  function since(sec) {
    var d = Math.max(0, Math.floor(Date.now() / 1000 - sec));
    return d < 60 ? d + t('s', '초') : d < 3600 ? Math.floor(d / 60) + t('m', '분') : Math.floor(d / 3600) + t('h', '시간');
  }
  function tabBadge(s) {
    var st = STATUS[s.sid];
    if (!st || !s.alive) return '';
    if (st.state === 'waiting') return '<span class="sbadge wait" title="' + esc(t('Waiting for you', '입력을 기다립니다')) + '">' + t('needs you', '입력 대기') + '</span>';
    if (st.state === 'working') return '<span class="sbadge run"><i></i>' + esc(short(st.agent) || short(st.skill) || t('working', '작업 중')) + '</span>';
    return '';
  }
  function renderBar() {
    var bar = document.getElementById('sbar');
    if (!bar) return;
    var s = focused(), st = s && STATUS[s.sid], html = '';
    if (s && st && s.alive) {
      if (st.state === 'working') {
        html = '<span class="sb run"><i></i>' + (st.skill ? '<b>' + esc(st.skill) + '</b> ' + t('running', '실행 중') : t('Working', '작업 중')) + '</span>' +
          (st.agent ? '<span class="sb">' + t('agent ', '에이전트 ') + '<b>' + esc(st.agent) + '</b></span>' : '') + '<span class="sb dim">' + since(st.since) + '</span>';
      } else if (st.state === 'waiting') {
        html = '<span class="sb wait"><i></i>' + t('Waiting for you', '입력을 기다립니다') + '</span>' + (st.skill ? '<span class="sb dim">' + esc(st.skill) + '</span>' : '');
      } else {
        html = '<span class="sb idle"><i></i>' + t('Idle', '대기') + '</span>' + (st.skill ? '<span class="sb dim">' + t('last: ', '마지막: ') + esc(st.skill) + '</span>' : '');
      }
    } else if (s && s.alive) {
      html = '<span class="sb dim">' + esc(s.cmd ? t('Claude session', 'Claude 세션') : t('Shell', '셸')) + ' · ' + esc(base(s.cwd)) + '</span>';
    }
    var others = sessions.filter(function (x) { return x !== s && x.alive && STATUS[x.sid] && STATUS[x.sid].state !== 'idle'; });
    if (others.length) {
      var wait = others.filter(function (x) { return STATUS[x.sid].state === 'waiting'; }).length;
      html += '<span class="sb right">' + t('other sessions: ', '다른 세션: ') + (others.length - wait ? (others.length - wait) + t(' working', '개 작업 중') : '') +
        (wait ? (others.length - wait ? ' · ' : '') + '<b class="w">' + wait + t(' need you', '개 입력 대기') + '</b>' : '') + '</span>';
    }
    if (bar.innerHTML !== html) bar.innerHTML = html;
    if (bar.hidden !== !html) { bar.hidden = !html; requestAnimationFrame(fitActive); }
  }
  var lastStatus = '';
  function pollStatus() {
    invoke('session_status').then(function (m) {
      var sig = JSON.stringify(m || {});
      if (sig !== lastStatus) { lastStatus = sig; STATUS = m || {}; watchPopups(); render(); onChange(); }
      else renderBar();
    }, function () {});
  }
  setInterval(pollStatus, 1500);

  function render() {
    renderBar();
    renderPop();
    var list = tabsOf(project);
    document.getElementById('ttabs').innerHTML = list.map(function (tb) {
      var s = byUid(tb.focus), n = leaves(tb.root).length;
      if (!s) return '';
      return '<div class="ttab' + (tb.id === active[project] ? ' on' : '') + (s.alive ? '' : ' dead') + '" data-tid="' + tb.id + '" title="' + esc(s.cwd) + '">' +
        window.kitIc(s.cmd ? 'sparkles' : 'terminal', 's') + '<span class="dot" style="background:' + (s.alive ? 'var(--green)' : 'var(--gray)') + '"></span>' + esc(s.title) + (n > 1 ? '<span class="pn">' + n + '</span>' : '') + tabBadge(s) +
        '<button class="tx" data-close="' + s.uid + '" title="⌘W">' + window.kitIc('x', 's') + '</button></div>';
    }).join('');
    var empty = document.getElementById('tempty');
    empty.hidden = !project || list.length > 0;
    if (!empty.hidden) {
      empty.innerHTML = '<h2>' + esc(base(project)) + '</h2><div>' + t('Start a session in this project', '이 프로젝트에서 세션을 시작하세요') + '</div>' +
        '<div class="row2"><button class="primary" data-start="claude">' + window.kitIc('sparkles') + 'Claude</button><button data-start="">' + window.kitIc('terminal') + t('Shell', '셸') + '</button></div>' +
        '<div class="keys"><span><kbd>⌘T</kbd>Claude</span><span><kbd>⇧⌘T</kbd>' + t('shell', '셸') + '</span><span><kbd>⌘D</kbd>' + t('split', '분할') + '</span><span><kbd>⌘N</kbd>' + t('add project', '프로젝트 추가') + '</span><span><kbd>⌘B</kbd>' + t('sidebar', '사이드바') + '</span><span><kbd>⌥⌘B</kbd>' + t('panel', '패널') + '</span></div>';
    }
  }

  document.getElementById('ttabs').addEventListener('click', function (e) {
    var c = e.target.closest('[data-close]');
    if (c) { e.stopPropagation(); var s = byUid(+c.getAttribute('data-close')); if (s) close(s); return; }
    var tab = e.target.closest('.ttab');
    if (tab) { var tb = tabById(+tab.getAttribute('data-tid')); if (tb) show(byUid(tb.focus)); }
  });
  document.getElementById('tpop').addEventListener('click', function (e) {
    var b = e.target.closest('[data-pop]'), s = popups[project];
    if (!b || !s) return;
    if (b.getAttribute('data-pop') === 'tab') toTab(s); else close(s);
    onChange();
  });
  document.getElementById('tempty').addEventListener('click', function (e) {
    var b = e.target.closest('[data-start]');
    if (b && project) open(project, project, b.getAttribute('data-start') || null);
  });
  new ResizeObserver(function () { fitActive(); }).observe(document.getElementById('terms'));

  window.kitTerm = {
    init: function (cb) { onChange = cb || onChange; },
    setProject: function (p) { project = p; show(null); },
    open: function (proj, cwd, cmd, label) { return open(proj, cwd || proj, cmd, label); },
    focusOrOpen: function (proj, cwd, label) {
      var hit = sessions.filter(function (s) { return s.project === proj && s.cwd === cwd && s.alive && !s.popup; });
      if (hit.length) show(hit[hit.length - 1]); else open(proj, cwd, null, label);
    },
    // A shell beside the focused pane, in its folder: dir 'row' puts it right, 'col' below.
    split: function (dir) {
      var tb = activeTab(), s = tb && byUid(tb.focus);
      if (!tb || !s) { if (project) open(project, project, null); return; }
      open(project, s.cwd, null, null, { into: tb, beside: s.uid, dir: dir });
    },
    // An action button's run in a popup. kind 'claude': cmd is a claude command line, done when devkit's
    // status says it went idle. kind 'shell': cmd is typed into a shell that exits once it succeeds.
    popup: function (proj, cmd, label, kind) {
      var cur = popups[proj];
      if (cur) { show(cur); toast(t('Still running: ', '아직 실행 중: ') + cur.label); return; }
      if (kind === 'shell') {
        var s = open(proj, proj, null, label, { popup: { done: 'exit' } });
        s.pending = cmd + '\r'; s.t0 = Date.now();
      } else open(proj, proj, cmd, label, { popup: { done: 'idle' } });
    },
    // Sessions of a project for the sidebar: what each one is doing.
    list: function (p) {
      return sessions.filter(function (s) { return s.project === p; }).map(function (s) {
        var st = STATUS[s.sid];
        return { uid: s.uid, title: s.title, claude: !!s.cmd, alive: s.alive, popup: !!s.popup, state: st && s.alive ? st.state : null,
          what: st ? short(st.agent) || short(st.skill) || '' : '', focused: s === focused() };
      });
    },
    focus: function (uid) { var s = byUid(uid); if (s) { if (s.project !== project) return; show(s); } },
    busyProject: function (p) { return sessions.filter(function (s) { return s.project === p && s.alive && STATUS[s.sid] && STATUS[s.sid].state === 'working'; }).length; },
    waitingProject: function (p) { return sessions.filter(function (s) { return s.project === p && s.alive && STATUS[s.sid] && STATUS[s.sid].state === 'waiting'; }).length; },
    countProject: function (p) { return sessions.filter(function (s) { return s.project === p && s.alive; }).length; },
    count: function (cwd) { return sessions.filter(function (s) { return s.cwd === cwd && s.alive; }).length; },
    closeActive: function () { var s = focused(); if (s) close(s); },
    closeProject: function (p) { sessions.filter(function (s) { return s.project === p; }).forEach(close); },
    step: function (dir) {
      var list = tabsOf(project);
      if (!list.length) return;
      var i = 0;
      for (var k = 0; k < list.length; k++) if (list[k].id === active[project]) i = k;
      show(byUid(list[(i + dir + list.length) % list.length].focus));
    },
    fit: fitActive,
    sendToClaude: function (proj, text) {
      var a = proj === project ? focused() : null;
      var c = a && a.alive && a.cmd === 'claude' && !a.popup ? a :
        sessions.filter(function (x) { return x.project === proj && x.alive && x.cmd === 'claude' && !x.popup; }).pop();
      if (c && c.id != null) { show(c); invoke('pty_write', { id: c.id, data: text }); return; }
      var s = open(proj, proj, 'claude');
      s.pending = text; s.t0 = Date.now();
    },
    retheme: function () {
      var th = theme(), f = font();
      sessions.forEach(function (s) { s.term.options.theme = th; s.term.options.fontFamily = f; });
      (document.fonts ? document.fonts.ready : Promise.resolve()).then(fitActive);
    }
  };
})();
