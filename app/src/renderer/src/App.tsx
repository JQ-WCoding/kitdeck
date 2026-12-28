import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Info, PanelLeftClose, PanelLeftOpen, PanelRight, Plus, SplitSquareHorizontal, SplitSquareVertical, SquareTerminal, X } from "lucide-react";
import { AgentIcon, IconButton, StateIcon } from "./icons";
import type { AgentStatus, Limits, MenuCmd, Project } from "../../shared/ipc";
import Tooltip from "./Tooltip";
import Terminal, { termAction } from "./Terminal";
import FilePane from "./FilePane";
import Sidebar from "./Sidebar";
import StatusBar from "./StatusBar";
import Panel from "./Panel";
import Popup, { type PopupSpec } from "./Popup";
import DbScreen from "./DbScreen";
import Boundary from "./Boundary";
import { HALF } from "./Split";
import { follow } from "./drag";
import { dropAt, graft, leaf, leaves, rects, remove, setRatio, split, type Node } from "./layout";
import { KIND_LABEL, base, newId, packWork, paneName, startup, unpackWork, type Kind, type Pane, type Tab } from "./model";
import { cssVars, type ThemeName } from "./theme";
import { settle } from "./turn";

export default function App() {
  const [info, setInfo] = useState<{ platform: string; home: string; cli: string | null } | null>(null);
  const [dbOpen, setDbOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeName>("navy");
  const [fontSize, setFontSize] = useState(13);
  const [projects, setProjects] = useState<Project[]>([]);
  const [sidebar, setSidebar] = useState(true);
  const [panel, setPanel] = useState(true);
  const [panelWidth, setPanelWidth] = useState(440);
  const [panelSplit, setPanelSplit] = useState(HALF);
  const [sidebarWidth, setSidebarWidth] = useState(248);
  const [popup, setPopup] = useState<PopupSpec | null>(null);
  const [toasts, setToasts] = useState<{ id: string; text: string; level?: "ok" | "err" }[]>([]);
  const [panes, setPanes] = useState<Record<string, Pane>>({});
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  // What each terminal turned out to run: the agent in its foreground, or "shell" once an agent seen there has quit.
  // Without an entry nothing was seen yet (an agent still starting, or Windows, where the program cannot be read).
  const [running, setRunning] = useState<Record<string, Kind>>({});
  // Panes by what runs in them now; every view and guard uses these.
  const shown = useMemo(() => Object.fromEntries(Object.entries(panes).map(([id, p]) => [id, running[id] ? { ...p, kind: running[id] } : p])), [panes, running]);
  const [status, setStatus] = useState<Record<string, AgentStatus>>({});
  const [limits, setLimits] = useState<Limits | null | undefined>(undefined);
  // The project picked in the sidebar to look at its files; the panel shows it until a terminal is focused again.
  const [browse, setBrowse] = useState<Project | null>(null);
  const loaded = useRef(false);
  const work = useRef<HTMLDivElement>(null);
  const activeTab = useRef<HTMLDivElement>(null);

  const tab = tabs.find((t) => t.id === active) || null;
  const focusedPane = tab ? shown[tab.focus] || null : null;
  useEffect(() => { if (focusedPane?.kind !== "file") setBrowse(null); }, [tab?.focus]);
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, panel, sidebar, panelWidth, sidebarWidth]);

  const openTab = useCallback((cwd: string, kind: Kind) => {
    const p: Pane = { id: newId("p"), kind, cwd };
    const t: Tab = { id: newId("t"), root: leaf(p.id), focus: p.id };
    setPanes((x) => ({ ...x, [p.id]: p }));
    setTabs((x) => [...x, t]);
    setActive(t.id);
  }, []);

  useEffect(() => {
    // A reload opens new terminals in the saved tabs, so any left in the pty host are orphans.
    window.kd.pty.killAll();
    Promise.all([window.kd.info(), window.kd.state.load()]).then(([i, s]) => {
      setInfo(i); setProjects(s.projects); setSidebar(s.sidebar); setPanel(s.panel ?? true); setPanelWidth(s.panelWidth ?? 440); setPanelSplit(s.panelSplit ?? HALF); setSidebarWidth(s.sidebarWidth ?? 248); setTheme(s.theme ?? "navy"); setFontSize(s.fontSize ?? 13); loaded.current = true;
      const w = unpackWork(s.workspace);
      if (w) { setPanes(w.panes); setTabs(w.tabs); setActive(w.active); }
      else openTab(s.projects[0]?.path || i.home, "shell");
    });
  }, [openTab]);
  useEffect(() => { if (loaded.current) window.kd.state.save({ projects, sidebar, panel, panelWidth, panelSplit, sidebarWidth, theme, fontSize, workspace: packWork(tabs, panes, active) }); }, [projects, sidebar, panel, panelWidth, panelSplit, sidebarWidth, theme, fontSize, tabs, panes, active]);
  useEffect(() => { for (const [k, v] of Object.entries(cssVars(theme))) document.documentElement.style.setProperty(k, v); }, [theme]);

  const toast = useCallback((text: string, level?: "ok" | "err") => {
    const id = newId("n");
    setToasts((x) => [...x, { id, text, level }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), level === "err" ? 9000 : 5000);
  }, []);
  const runPopup = useCallback((label: string, command: string, cwd: string) => {
    setPopup((p) => { if (p) window.kd.pty.kill(p.id); return { id: newId("x"), label, command, cwd }; });
  }, []);
  const closePopup = useCallback(() => setPopup((p) => { if (p) window.kd.pty.kill(p.id); return null; }), []);

  useEffect(() => {
    // Read even while the window is hidden: a session that starts waiting raises a notification.
    const tick = () => window.kd.status().then((all) => setStatus(Object.fromEntries(Object.entries(all).map(([id, s]) => [id, settle(id, s)]))));
    const lim = () => window.kd.limits().then(setLimits);
    tick(); lim();
    const a = setInterval(tick, 1000), b = setInterval(lim, 120000), off = window.kd.onLimits(lim);
    return () => { clearInterval(a); clearInterval(b); off(); };
  }, []);

  // The shell's folder as the pty host sees it (after a cd), so tabs, the sidebar and the panel follow it.
  useEffect(() => window.kd.pty.on((m) => {
    if (m.type === "cwd") setPanes((x) => (x[m.id] && x[m.id].cwd !== m.cwd ? { ...x, [m.id]: { ...x[m.id], cwd: m.cwd } } : x));
    else if (m.type === "session") setPanes((x) => (x[m.id] ? { ...x, [m.id]: { ...x[m.id], session: m.session ?? undefined } } : x));
    else if (m.type === "proc") {
      const prog = base(m.name).toLowerCase().replace(/\.exe$/, "");
      const k: Kind | undefined = prog === "claude" || prog === "codex" ? prog : undefined;
      setRunning((x) => { const v = k ?? (x[m.id] && "shell"); return !v || x[m.id] === v ? x : { ...x, [m.id]: v }; });
    } else if (m.type === "down") {
      // The agents ended with the pty host; a terminal reopened after it is a plain shell.
      setRunning({});
      setPanes((x) => Object.fromEntries(Object.entries(x).map(([id, p]) => [id, p.kind === "file" ? p : { ...p, kind: "shell" as const, session: undefined }])));
    }
  }), []);

  // Whether closing this terminal would end an agent. A session's status file (devkit's hook) stands in where
  // the program was not seen.
  const live = (id: string) => !["shell", "file"].includes(running[id] ?? panes[id]?.kind ?? "shell") || (!running[id] && !!status[id]);
  // Closing or reloading the window asks first while Claude/Codex sessions are open (main shows the dialog).
  const agents = [...Object.keys(panes), ...(popup ? [popup.id] : [])].filter(live).length;
  useEffect(() => {
    window.kd.setGuard(agents);
    window.onbeforeunload = agents ? () => false : null;
  }, [agents]);
  // A file dropped outside a terminal is ignored instead of being opened by the window.
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => { window.removeEventListener("dragover", stop); window.removeEventListener("drop", stop); };
  }, []);

  const addProject = useCallback(async () => {
    const p = await window.kd.pickProject();
    if (p) setProjects((x) => (x.some((y) => y.path === p.path) ? x : [...x, p]));
  }, []);

  const closePane = useCallback((id: string) => {
    window.kd.pty.kill(id);
    setPanes((x) => { const y = { ...x }; delete y[id]; return y; });
    setTabs((ts) => {
      const out: Tab[] = [];
      for (const t of ts) {
        if (!leaves(t.root).includes(id)) { out.push(t); continue; }
        const root = remove(t.root, id);
        if (root) out.push({ ...t, root, focus: t.focus === id ? leaves(root)[0] : t.focus });
      }
      setActive((a) => out.some((t) => t.id === a) ? a : out[out.length - 1]?.id ?? null);
      return out;
    });
  }, []);

  // Runs fn at once, or after asking when one of these terminals has a live agent. One question at a time.
  const asking = useRef(false);
  const closing = async (ids: string[], fn: () => void) => {
    const n = ids.filter(live).length;
    if (!n) { fn(); return; }
    if (asking.current) return;
    asking.current = true;
    try { if (await window.kd.confirmClose(n)) fn(); } finally { asking.current = false; }
  };
  const askClose = (ids: string[]) => closing(ids, () => ids.forEach(closePane));
  const askClosePopup = () => { if (popup) closing([popup.id], closePopup); };

  const splitFocused = useCallback((dir: "row" | "col") => {
    if (!tab || !focusedPane) return;
    const p: Pane = { id: newId("p"), kind: "shell", cwd: focusedPane.cwd };
    setPanes((x) => ({ ...x, [p.id]: p }));
    setTabs((ts) => ts.map((t) => t.id === tab.id ? { ...t, root: split(t.root, t.focus, dir, p.id), focus: p.id } : t));
  }, [tab, focusedPane]);

  const focus = useCallback((paneId: string) => {
    const t = tabs.find((x) => leaves(x.root).includes(paneId));
    if (!t) return;
    setActive(t.id);
    if (panes[paneId]?.kind !== "file") setBrowse(null);
    setTabs((ts) => ts.map((x) => x.id === t.id ? { ...x, focus: paneId } : x));
  }, [tabs, panes]);

  // A file from the panel or a link in a document: the tab that already shows it, else a new tab next to this one or a split beside the focused pane.
  const openFile = async (file: string, cwd: string, beside: boolean, tail?: number) => {
    const open = Object.values(panes).find((p) => p.file === file && p.tail === tail);
    if (open) { focus(open.id); return; }
    if ((await window.kd.mtime(file)) == null) { toast("파일이 없거나 열 수 없습니다: " + file.normalize("NFC"), "err"); return; }
    const p: Pane = { id: newId("p"), kind: "file", cwd, file, tail };
    setPanes((x) => ({ ...x, [p.id]: p }));
    if (beside && tab) { setTabs((ts) => ts.map((t) => t.id === tab.id ? { ...t, root: split(t.root, t.focus, "row", p.id), focus: p.id } : t)); return; }
    const t: Tab = { id: newId("t"), root: leaf(p.id), focus: p.id };
    setTabs((ts) => { const i = ts.findIndex((x) => x.id === active) + 1 || ts.length; return [...ts.slice(0, i), t, ...ts.slice(i)]; });
    setActive(t.id);
  };

  useEffect(() => window.kd.onCmd((c: MenuCmd) => {
    const i = tabs.findIndex((t) => t.id === active);
    if (c === "newTab") openTab(focusedPane?.cwd || info?.home || "", "shell");
    else if (c === "splitRight") splitFocused("row");
    else if (c === "splitDown") splitFocused("col");
    else if (c === "closePane") { if (popup) askClosePopup(); else if (dbOpen) setDbOpen(false); else if (tab) askClose([tab.focus]); }
    else if (c === "toggleSidebar") setSidebar((s) => !s);
    else if (c === "togglePanel") setPanel((s) => !s);
    else if (c === "db") setDbOpen(true);
    else if (c === "addProject") addProject();
    else if (c === "theme:navy" || c === "theme:graphite") setTheme(c.slice(6) as ThemeName);
    else if (c === "find" || c === "clear") { const id = popup?.id ?? (dbOpen ? null : tab?.focus); if (id) termAction(id, c); }
    else if (c === "fontBigger") setFontSize((s) => Math.min(28, s + 1));
    else if (c === "fontSmaller") setFontSize((s) => Math.max(9, s - 1));
    else if (c === "fontReset") setFontSize(13);
    else if (c === "nextTab" && tabs.length) setActive(tabs[(i + 1) % tabs.length].id);
    else if (c === "prevTab" && tabs.length) setActive(tabs[(i - 1 + tabs.length) % tabs.length].id);
    else if ((c === "nextPane" || c === "prevPane") && tab) {
      // Every session in tab order, going through a split tab's panes one by one.
      const ids = tabs.flatMap((t) => leaves(t.root));
      focus(ids[(ids.indexOf(tab.focus) + (c === "nextPane" ? 1 : -1) + ids.length) % ids.length]);
    }
    else if (c.startsWith("tab")) { const t = tabs[Number(c.slice(3))]; if (t) setActive(t.id); }
  }), [tabs, active, tab, focusedPane, info, openTab, splitFocused, closePane, addProject, popup, dbOpen, panes, running, status, focus]);

  // OS notifications when a session starts waiting for you or finishes, unless you are already looking at it.
  const prevStatus = useRef<Record<string, AgentStatus>>({});
  const focusRef = useRef(focus);
  focusRef.current = focus;
  useEffect(() => {
    const prev = prevStatus.current;
    prevStatus.current = status;
    const watching = document.hasFocus() ? tab?.focus : undefined;
    for (const [id, s] of Object.entries(status)) {
      const was = prev[id]?.state;
      const p = shown[id];
      if (!p || !was || id === watching) continue;
      const what = was !== "waiting" && s.state === "waiting" ? "입력을 기다립니다" : was === "working" && s.state === "idle" ? "작업을 마쳤습니다" : null;
      if (!what) continue;
      const n = new Notification(KIND_LABEL[p.kind] + " · " + base(p.cwd), { body: what + (s.skill ? " · " + s.skill : "") });
      n.onclick = () => { window.kd.focusWindow(); focusRef.current(id); };
    }
  }, [status]);

  // The dock badge counts the waiting sessions you have not looked at since they last asked (`updated` moves with each
  // request), so opening one takes it off the count and a new request puts it back.
  const seen = useRef<Record<string, number>>({});
  useEffect(() => {
    const count = () => {
      const waiting = Object.entries(status).filter(([, s]) => s.state === "waiting");
      if (document.hasFocus()) for (const [id, s] of waiting) if (id === tab?.focus || id === popup?.id) seen.current[id] = s.updated ?? 0;
      const n = waiting.filter(([id, s]) => seen.current[id] !== (s.updated ?? 0)).length;
      window.kd.setBadge(n ? String(n) : "");
    };
    count();
    window.addEventListener("focus", count);
    return () => window.removeEventListener("focus", count);
  }, [status, tab?.focus, popup?.id]);

  // Types a skill command into this repo's agent pane without Enter (bracketed paste), in that agent's notation:
  // the focused Claude Code or Codex pane, else the first one; Claude Code opens when there is none.
  const typeIntoAgent = (root: string, cmd: { claude: string; codex?: string | null }) => {
    const inRepo = Object.values(shown).filter((p) => (p.kind === "claude" || (p.kind === "codex" && cmd.codex)) && (p.cwd === root || p.cwd.startsWith(root + "/") || p.cwd.startsWith(root + "\\")));
    const p = inRepo.find((x) => x.id === focusedPane?.id) || inRepo[0];
    if (!p) { openTab(root, "claude"); toast("이 저장소에 열린 에이전트 세션이 없어 Claude Code를 열었습니다. 준비되면 버튼을 한 번 더 누르세요"); return; }
    window.kd.pty.input(p.id, "\x1b[200~" + (p.kind === "codex" ? cmd.codex : cmd.claude) + "\x1b[201~");
    focus(p.id);
  };
  const dragSidebar = (e: React.MouseEvent) => {
    const x0 = e.clientX, w0 = sidebarWidth;
    follow(e, (ev) => setSidebarWidth(Math.min(480, Math.max(180, w0 + (ev.clientX - x0)))));
  };

  const dragPanel = (e: React.MouseEvent) => {
    const x0 = e.clientX, w0 = panelWidth;
    follow(e, (ev) => setPanelWidth(Math.min(900, Math.max(320, w0 - (ev.clientX - x0)))));
  };

  // Dragging a tab onto the terminals puts its panes beside the pane under the pointer. The dragged tab is the active
  // one (pressing it selected it), so over the terminals the tab used before it is shown to drop on.
  const [tabDrag, setTabDrag] = useState<{ id: string; x: number; y: number; drop: ReturnType<typeof dropAt> } | null>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const recent = useRef<string[]>([]);
  useEffect(() => { if (active) recent.current = [active, ...recent.current.filter((id) => id !== active)]; }, [active]);
  const dragTab = (id: string) => (e: React.MouseEvent) => {
    setActive(id);
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY;
    let onto: string | undefined, drop: ReturnType<typeof dropAt> = null, moving = false;
    // The dragged tab can close on the way (its shell exits); then there is nothing to go back to.
    const back = () => { if (tabsRef.current.some((t) => t.id === id)) setActive(id); };
    const move = (ev: MouseEvent) => {
      const ts = tabsRef.current;
      if (!ts.some((t) => t.id === id)) { end(); return; }
      if (!moving) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        onto = recent.current.find((r) => r !== id && ts.some((t) => t.id === r)) ?? ts.find((t) => t.id !== id)?.id;
        if (!onto) return;
        moving = true;
        document.body.classList.add("tab-dragging");
      }
      const box = work.current!.getBoundingClientRect(), target = ts.find((t) => t.id === onto);
      drop = target ? dropAt(target.root, (ev.clientX - box.left) / box.width, (ev.clientY - box.top) / box.height) : null;
      setActive(drop ? onto! : id);
      setTabDrag({ id, x: ev.clientX, y: ev.clientY, drop });
    };
    const end = () => {
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", cancel);
      document.body.classList.remove("tab-dragging");
      setTabDrag(null);
    };
    const cancel = () => { end(); if (moving) back(); };
    const up = () => {
      end();
      if (!moving) return;
      const ts = tabsRef.current, src = ts.find((t) => t.id === id), to = ts.find((t) => t.id === onto);
      if (!drop || !src || !to || !leaves(to.root).includes(drop.pane)) { back(); return; }
      const { pane, side } = drop;
      setTabs(ts.filter((t) => t.id !== id).map((t) => t.id === to.id ? { ...t, root: graft(t.root, pane, side, src.root), focus: src.focus } : t));
      setActive(to.id);
    };
    const key = (ev: KeyboardEvent) => { if (moving && ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); } };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
  };

  const drag = (path: string, dir: "row" | "col", parent: { x: number; y: number; w: number; h: number }) => (e: React.MouseEvent) => {
    const box = work.current!.getBoundingClientRect();
    const tid = active;
    follow(e, (ev) => {
      const r = dir === "row" ? ((ev.clientX - box.left) / box.width - parent.x) / parent.w : ((ev.clientY - box.top) / box.height - parent.y) / parent.h;
      setTabs((ts) => ts.map((t) => t.id === tid ? { ...t, root: setRatio(t.root, path, r) } : t));
    }, dir === "row" ? "col" : "row");
  };

  if (!info) return null;
  const mac = info.platform === "darwin";
  const newShortcut = mac ? "⌘T" : "Ctrl+Shift+T";
  const closeShortcut = mac ? "⌘W" : "Ctrl+Shift+W";
  const layout = tab ? rects(tab.root as Node) : { out: {}, divs: [] };
  const pct = (v: number) => v * 100 + "%";
  const dragged = tabDrag && tabs.find((t) => t.id === tabDrag.id);
  const ghost = dragged ? shown[dragged.focus] : null;

  return (
    <div className={"app " + info.platform + (sidebar ? "" : " no-sidebar") + (panel ? "" : " no-panel")}>
      {sidebar ? <div className="side-wrap" style={{ width: sidebarWidth }}><Boundary name="사이드바"><Sidebar mac={mac} projects={projects} panes={shown} status={status} focused={focusedPane?.id ?? null} browse={panel && browse ? browse.path : null} onOpen={openTab} onSelect={focus}
        onBrowse={(p) => { setBrowse({ ...p }); setPanel(true); }} onAdd={addProject}
        onRemove={(p) => { setProjects((x) => x.filter((y) => y.path !== p.path)); setBrowse((b) => (b?.path === p.path ? null : b)); }} onDb={() => setDbOpen(true)} /></Boundary>
        <div className="side-drag" onMouseDown={dragSidebar} onDoubleClick={() => setSidebarWidth(248)} data-tip="드래그해서 사이드바 폭 조절 · 더블클릭하면 기본 폭" /></div> : null}
      <section className="main">
        <header className="tabbar">
          <IconButton icon={sidebar ? PanelLeftClose : PanelLeftOpen} className="icon side-toggle" tip={"사이드바 " + (sidebar ? "접기" : "펼치기") + " (" + (mac ? "⌘B" : "Ctrl+Shift+B") + ")"} onClick={() => setSidebar((s) => !s)} />
          <div className="tabs">
            {tabs.map((t) => {
              const p = shown[t.focus];
              const name = p ? paneName(p) : "탭";
              const ids = leaves(t.root);
              const st = ids.map((id) => status[id]).find((s) => s?.state === "waiting" || s?.state === "working");
              const closeTip = name + " 탭 닫기" + (ids.length > 1 ? " · 현재 분할 창만 닫기 (" + closeShortcut + ")" : " (" + closeShortcut + ")");
              return (
                <div key={t.id} ref={t.id === active ? activeTab : null} className={"tab" + (t.id === active ? " on" : "")} onMouseDown={dragTab(t.id)}
                  data-tip={p ? KIND_LABEL[p.kind] + " · " + (p.file ?? p.cwd) : name}>
                  {p && <AgentIcon kind={p.kind} />}
                  <span className="tab-title">{name}</span>
                  {st && <StateIcon state={st.state} since={st.since} />}
                  <IconButton icon={X} className="x" tip={closeTip}
                    onMouseDown={(e) => { e.stopPropagation(); askClose(leaves(t.root)); }}
                    onClick={(e) => { if (e.detail === 0) askClose(leaves(t.root)); }} />
                </div>
              );
            })}
          </div>
          <IconButton icon={Plus} className="icon newtab" tip={"새 탭 (" + newShortcut + ")"} onClick={() => openTab(focusedPane?.cwd || info.home, "shell")} />
          <div className="tab-tools">
            <IconButton icon={SplitSquareHorizontal} disabled={!focusedPane} tip={"오른쪽으로 분할 (" + (mac ? "⌘D" : "Ctrl+Shift+O") + ")"} onClick={() => splitFocused("row")} />
            <IconButton icon={SplitSquareVertical} disabled={!focusedPane} tip={"아래로 분할 (" + (mac ? "⇧⌘D" : "Ctrl+Shift+E") + ")"} onClick={() => splitFocused("col")} />
            {!panel && <IconButton icon={PanelRight} tip={"devkit 패널 열기 (" + (mac ? "⌥⌘B" : "Ctrl+Alt+B") + ")"} onClick={() => setPanel(true)} />}
          </div>
        </header>
        <div className="work" ref={work}>
          {tabs.length === 0 ? <div className="blank empty"><SquareTerminal aria-label="열린 터미널이 없습니다" /><button className="btn" data-tip={"새 터미널 열기 (" + newShortcut + ")"} onClick={() => openTab(info.home, "shell")}><Plus />새 터미널 <kbd>{newShortcut}</kbd></button>사이드바에서 Claude · Codex를 시작할 수 있습니다</div> : null}
          {Object.values(panes).map((p) => {
            const owner = tabs.find((t) => leaves(t.root).includes(p.id));
            const vis = !!owner && owner.id === active;
            const r = vis ? layout.out[p.id] : undefined;
            return (
              <div key={p.id} className={"pane" + (tab?.focus === p.id && Object.keys(layout.out).length > 1 ? " focused" : "")}
                style={r ? { left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) } : { display: "none" }}>
                {p.file ? <Boundary name="파일"><FilePane path={p.file} tail={p.tail} visible={vis} focused={owner?.focus === p.id} closeTip={"파일 닫기 (" + closeShortcut + ")"} onFocus={() => focus(p.id)} onClose={() => closePane(p.id)} onLink={(f) => openFile(f, p.cwd, false)} /></Boundary>
                  : <Terminal id={p.id} cwd={p.cwd} startup={startup(p)} theme={theme} fontSize={fontSize} visible={vis} focused={owner?.focus === p.id}
                    onFocus={() => focus(p.id)} onExit={() => closePane(p.id)} />}
              </div>
            );
          })}
          {layout.divs.map((d) => (
            <div key={d.path} className={"divider " + d.dir} onMouseDown={drag(d.path, d.dir, d.parent)}
              style={d.dir === "row" ? { left: pct(d.at), top: pct(d.parent.y), height: pct(d.parent.h) } : { top: pct(d.at), left: pct(d.parent.x), width: pct(d.parent.w) }} />
          ))}
          {tabDrag?.drop ? <div className="drop-zone" style={{ left: pct(tabDrag.drop.half.x), top: pct(tabDrag.drop.half.y), width: pct(tabDrag.drop.half.w), height: pct(tabDrag.drop.half.h) }} /> : null}
        </div>
        <Boundary name="상태 표시줄" variant="bar"><StatusBar pane={focusedPane} status={status} limits={limits} /></Boundary>
      </section>
      {panel ? <div className="panel-wrap" style={{ width: panelWidth }}>
        <div className="panel-drag" onMouseDown={dragPanel} onDoubleClick={() => setPanelWidth(440)} data-tip="드래그해서 패널 폭 조절 · 더블클릭하면 기본 폭" />
        <Boundary name="devkit 패널"><Panel cwd={focusedPane?.cwd ?? null} browse={browse} platform={info.platform} onPopup={runPopup} onTypeAgent={typeIntoAgent}
          onOpenAgent={openTab} onOpenFile={openFile} onToast={toast} onClose={() => setPanel(false)} split={{ ratio: panelSplit, onRatio: setPanelSplit }} /></Boundary>
      </div> : null}
      {dbOpen ? <DbScreen onClose={() => setDbOpen(false)} onToast={toast}
        onSetup={() => { setDbOpen(false); if (info.cli) runPopup("DB MCP 서버 설치", (info.platform === "win32" ? "& " : "") + JSON.stringify(info.cli) + " db setup", info.home); }} /> : null}
      {popup ? <Popup spec={popup} theme={theme} onClose={askClosePopup} onExit={closePopup} /> : null}
      <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={"toast " + (t.level || "")}>
        {t.level === "err" ? <CircleAlert aria-label="오류" /> : t.level === "ok" ? <CircleCheck aria-label="성공" /> : <Info aria-label="안내" />}{t.text}
      </div>)}</div>
      {ghost ? <div className="tab-ghost" style={{ left: tabDrag!.x + 12, top: tabDrag!.y + 10 }}><AgentIcon kind={ghost.kind} /><span className="tab-title">{paneName(ghost)}</span></div> : null}
      <Tooltip />
    </div>
  );
}
