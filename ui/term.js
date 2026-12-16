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
  var sessions = [];
  var active = {};
  var project = null;
  var seq = 0;
  var onChange = function () {};

  function mine() { return sessions.filter(function (s) { return s.project === project; }); }
  function byUid(uid) { for (var i = 0; i < sessions.length; i++) if (sessions[i].uid === uid) return sessions[i]; return null; }

  function fitActive() {
    var s = byUid(active[project]);
    if (s) { try { s.fit.fit(); } catch (e) { /* hidden */ } }
  }

  function show(s) {
    sessions.forEach(function (x) { x.el.classList.toggle('on', x === s); });
    if (s) {
      active[s.project] = s.uid;
      requestAnimationFrame(function () { fitActive(); s.term.focus(); });
    }
    render();
  }

  function open(proj, cwd, cmd, label) {
    var el = document.createElement('div');
    el.className = 'term';
    document.getElementById('terms').appendChild(el);
    var term = new window.Terminal({
      fontFamily: font(),
      fontSize: 12, lineHeight: 1.2, theme: theme(), cursorBlink: true, scrollback: 10000, allowProposedApi: true,
      macOptionIsMeta: true
    });
    var fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(el);
    var s = { uid: ++seq, id: null, project: proj, cwd: cwd, cmd: cmd || null, title: (cmd ? cmd.split(' ')[0] : t('shell', '셸')) + ' · ' + (label || base(cwd)), term: term, fit: fit, el: el, alive: true, born: Date.now(), sid: 'kd' + Date.now().toString(36) + '-' + (seq) };
    sessions.push(s);
    show(s);
    try { fit.fit(); } catch (e) { /* first layout */ }
    var ch = new T.core.Channel();
    ch.onmessage = function (m) {
      if (m.data != null) { term.write(m.data); if (s.pending) typeWhenQuiet(s); }
      if (m.exit) {
        s.alive = false;
        // A session that ran a while closes its tab (the empty view offers Claude / Shell again); one that died at once stays so its error can be read.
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
    s.term.dispose();
    s.el.remove();
    sessions = sessions.filter(function (x) { return x !== s; });
    if (active[s.project] === s.uid) {
      var rest = sessions.filter(function (x) { return x.project === s.project; });
      active[s.project] = rest.length ? rest[rest.length - 1].uid : null;
    }
    show(byUid(active[project]));
    onChange();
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
    var s = byUid(active[project]), st = s && STATUS[s.sid], html = '';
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
      if (sig !== lastStatus) { lastStatus = sig; STATUS = m || {}; render(); onChange(); }
      else renderBar();
    }, function () {});
  }
  setInterval(pollStatus, 1500);

  function render() {
    var list = mine();
    renderBar();
    document.getElementById('ttabs').innerHTML = list.map(function (s) {
      return '<div class="ttab' + (s.uid === active[project] ? ' on' : '') + (s.alive ? '' : ' dead') + '" data-uid="' + s.uid + '" title="' + esc(s.cwd) + '">' +
        window.kitIc(s.cmd ? 'sparkles' : 'terminal', 's') + '<span class="dot" style="background:' + (s.alive ? 'var(--green)' : 'var(--gray)') + '"></span>' + esc(s.title) + tabBadge(s) +
        '<button class="tx" data-close="' + s.uid + '" title="⌘W">' + window.kitIc('x', 's') + '</button></div>';
    }).join('');
    var empty = document.getElementById('tempty');
    empty.hidden = !project || list.length > 0;
    if (!empty.hidden) {
      empty.innerHTML = '<h2>' + esc(base(project)) + '</h2><div>' + t('Start a session in this project', '이 프로젝트에서 세션을 시작하세요') + '</div>' +
        '<div class="row2"><button class="primary" data-start="claude">' + window.kitIc('sparkles') + 'Claude</button><button data-start="">' + window.kitIc('terminal') + t('Shell', '셸') + '</button></div>' +
        '<div class="keys"><span><kbd>⌘T</kbd>Claude</span><span><kbd>⇧⌘T</kbd>' + t('shell', '셸') + '</span><span><kbd>⌘B</kbd>' + t('sidebar', '사이드바') + '</span><span><kbd>⌥⌘B</kbd>' + t('panel', '패널') + '</span><span><kbd>⌘ +/−</kbd>' + t('zoom', '확대') + '</span></div>';
    }
  }

  document.getElementById('ttabs').addEventListener('click', function (e) {
    var c = e.target.closest('[data-close]');
    if (c) { e.stopPropagation(); var s = byUid(+c.getAttribute('data-close')); if (s) close(s); return; }
    var tab = e.target.closest('.ttab');
    if (tab) show(byUid(+tab.getAttribute('data-uid')));
  });
  document.getElementById('tempty').addEventListener('click', function (e) {
    var b = e.target.closest('[data-start]');
    if (b && project) open(project, project, b.getAttribute('data-start') || null);
  });
  new ResizeObserver(function () { fitActive(); }).observe(document.getElementById('terms'));

  window.kitTerm = {
    init: function (cb) { onChange = cb || onChange; },
    setProject: function (p) {
      project = p;
      sessions.forEach(function (x) { x.el.classList.remove('on'); });
      show(byUid(active[p]));
    },
    open: function (proj, cwd, cmd, label) { return open(proj, cwd || proj, cmd, label); },
    focusOrOpen: function (proj, cwd, label) {
      var hit = sessions.filter(function (s) { return s.project === proj && s.cwd === cwd && s.alive; });
      if (hit.length) show(hit[hit.length - 1]); else open(proj, cwd, null, label);
    },
    busyProject: function (p) { return sessions.filter(function (s) { return s.project === p && s.alive && STATUS[s.sid] && STATUS[s.sid].state === 'working'; }).length; },
    waitingProject: function (p) { return sessions.filter(function (s) { return s.project === p && s.alive && STATUS[s.sid] && STATUS[s.sid].state === 'waiting'; }).length; },
    countProject: function (p) { return sessions.filter(function (s) { return s.project === p && s.alive; }).length; },
    count: function (cwd) { return sessions.filter(function (s) { return s.cwd === cwd && s.alive; }).length; },
    closeActive: function () { var s = byUid(active[project]); if (s) close(s); },
    closeProject: function (p) { sessions.filter(function (s) { return s.project === p; }).forEach(close); },
    step: function (dir) {
      var list = mine();
      if (!list.length) return;
      var i = 0;
      for (var k = 0; k < list.length; k++) if (list[k].uid === active[project]) i = k;
      show(list[(i + dir + list.length) % list.length]);
    },
    fit: fitActive,
    // A plain shell that types one command (with Enter) once it is up and stays open, so its output can be read.
    shell: function (proj, text, label) {
      var s = open(proj, proj, null, label);
      s.pending = text + '\r'; s.t0 = Date.now();
    },
    sendToClaude: function (proj, text) {
      var a = byUid(active[proj]);
      var c = a && a.alive && a.cmd === 'claude' && a.project === proj ? a :
        sessions.filter(function (x) { return x.project === proj && x.alive && x.cmd === 'claude'; }).pop();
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
