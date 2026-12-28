import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell, utilityProcess, type UtilityProcess, type MenuItemConstructorOptions } from "electron";
import { execFile } from "node:child_process";
import { statSync, watchFile } from "node:fs";
import { lstat, stat } from "node:fs/promises";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { findFiles, listDir } from "./files";
import { declareFiles, liveKey, serveFiles } from "./kdfile";
import { readText } from "./readText";
import type { AgentStatus, Bounds, HostIn, HostOut, MenuCmd, Saved, SpawnOpts } from "../shared/ipc";

let win: BrowserWindow | null = null;
let host: UtilityProcess | null = null;
const mac = process.platform === "darwin";
// One kitdeck per user: a second launch would wipe the first one's session status and fight over the saved state.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
declareFiles();
app.on("second-instance", () => { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
// Claude/Codex panes open in the window; closing or reloading asks first while there are any.
let agentsOpen = 0;
let bounds: Bounds | undefined;
const statusDir = () => join(app.getPath("userData"), "status");
const savedPath = () => join(app.getPath("userData"), "kitdeck-state.json");

function startHost() {
  host = utilityProcess.fork(join(__dirname, "ptyHost.js"), [], { serviceName: "kitdeck-pty" });
  host.on("message", (m: HostOut) => win?.webContents.send("pty", m));
  host.on("exit", (code) => {
    host = null;
    if (!win) return;
    // Every terminal went with it; each one says so and opens a new shell on Enter.
    logError("pty host gone (" + code + ")");
    rmSync(statusDir(), { recursive: true, force: true });
    win.webContents.send("pty", { type: "down" } satisfies HostOut);
  });
}
const toHost = (m: HostIn) => { if (!host) startHost(); host!.postMessage(m); };

function load(): Saved {
  try { return { projects: [], sidebar: true, ...JSON.parse(readFileSync(savedPath(), "utf8")) }; }
  catch { return { projects: [], sidebar: true }; }
}
function save(s: Saved) {
  const p = savedPath(), tmp = p + ".tmp";
  writeFileSync(tmp, JSON.stringify({ ...s, bounds: bounds ?? s.bounds }, null, 2));
  renameSync(tmp, p);
}

// Errors that blank a part of the window or all of it, kept in ~/Library/Logs/kitdeck (macOS) or <userData>/logs.
function logError(text: string) {
  try {
    const dir = app.getPath("logs"), p = join(dir, "error.log");
    mkdirSync(dir, { recursive: true });
    if (existsSync(p) && statSync(p).size > 1 << 20) rmSync(p);
    appendFileSync(p, new Date().toISOString() + " " + app.getVersion() + " " + text + "\n");
  } catch { /* logging must not break the app */ }
}

// Session status: devkit's hook writes <statusDir>/<session>.json inside a kitdeck terminal
// (KITDECK_SESSION and KITDECK_STATUS_DIR are set per pane below).
// A file without a known state is skipped: the views pick an icon and label by it.
const STATES: unknown[] = ["working", "waiting", "idle"];
function readStatus(): Record<string, AgentStatus> {
  const out: Record<string, AgentStatus> = {};
  let names: string[] = [];
  try { names = readdirSync(statusDir()); } catch { return out; }
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    try { const s = JSON.parse(readFileSync(join(statusDir(), n), "utf8")); if (STATES.includes(s?.state)) out[n.slice(0, -5)] = s; } catch { /* being written */ }
  }
  return out;
}

// The kitdeck CLI (cargo install for now; the packaged app will carry its own copy).
// The CLI bundled in the app, else KITDECK_CLI (a dev run points it at target/debug/kitdeck), else a cargo install.
function cli(): string | null {
  const exe = "kitdeck" + (process.platform === "win32" ? ".exe" : "");
  const found = [app.isPackaged ? join(process.resourcesPath, "bin", exe) : "", process.env.KITDECK_CLI || "", join(homedir(), ".cargo", "bin", exe)];
  return found.find((p) => p && existsSync(p)) || null;
}
type Run = { code: number; stdout: string; stderr: string };
function cliRun(args: string[], opts: { input?: string; timeout?: number } = {}): Promise<Run | null> {
  const c = cli();
  if (!c) return Promise.resolve(null);
  return new Promise((res) => {
    const child = execFile(c, args, { timeout: opts.timeout ?? 30000, maxBuffer: 32 << 20 }, (err, stdout, stderr) =>
      res({ code: !err ? 0 : typeof err.code === "number" ? err.code : -1, stdout, stderr }));
    if (opts.input != null) { child.stdin?.write(opts.input); }
    child.stdin?.end();
  });
}
function cliJson(args: string[]): Promise<unknown> {
  const c = cli();
  if (!c) return Promise.resolve(null);
  return new Promise((res) => execFile(c, args, { timeout: 20000, maxBuffer: 16 << 20 }, (err, out) => {
    if (err) return res(null);
    try { res(JSON.parse(out)); } catch { res(null); }
  }));
}

// Claude's limits change when a session's status line caches them (kitdeck --statusline): the window reads them again then,
// not at its next 2-minute read. Only a changed limit counts: the file is rewritten often, and a read also asks Codex.
function watchLimits() {
  const p = join(homedir(), ".local", "state", "kitdeck", "limits", "claude.json");
  const read = () => { try { return JSON.stringify(JSON.parse(readFileSync(p, "utf8")).rate_limits); } catch { return ""; } };
  let last = read();
  watchFile(p, { interval: 2000 }, () => {
    const now = read();
    if (now && now !== last) { last = now; win?.webContents.send("limits"); }
  });
}

// macOS uses ⌘ keys. On Windows and Linux plain Ctrl+C/D/W/B/T belong to the shell inside the terminal,
// so app keys there use Ctrl+Shift (as Windows Terminal does) and copy/paste is Ctrl+Shift+C/V.
function menu(theme: string) {
  const send = (c: MenuCmd) => () => win?.webContents.send("cmd", c);
  const k = (macKey: string, otherKey: string) => (mac ? macKey : otherKey);
  const tabs: MenuItemConstructorOptions[] = Array.from({ length: 9 }, (_, i) => ({ label: "탭 " + (i + 1), accelerator: k("Cmd+", "Ctrl+Alt+") + (i + 1), click: send(`tab${i}` as MenuCmd), visible: false }));
  const termItems: MenuItemConstructorOptions[] = [
    { type: "separator" },
    { label: "찾기", accelerator: k("Cmd+F", "Ctrl+Shift+F"), click: send("find") },
    { label: "화면 지우기", accelerator: k("Cmd+K", "Ctrl+Shift+L"), click: send("clear") },
  ];
  const edit: MenuItemConstructorOptions = mac ? { label: "편집", submenu: [
    { role: "undo" }, { role: "redo" }, { type: "separator" },
    { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }, ...termItems,
  ] } : { label: "편집", submenu: [
    { label: "복사", accelerator: "Ctrl+Shift+C", role: "copy" }, { label: "붙여넣기", accelerator: "Ctrl+Shift+V", role: "paste" },
    { label: "모두 선택", accelerator: "Ctrl+Shift+A", role: "selectAll" }, ...termItems,
  ] };
  const pickTheme = (t: "navy" | "graphite") => () => {
    win?.webContents.send("cmd", ("theme:" + t) as MenuCmd);
    if (!mac) win?.setTitleBarOverlay(overlay(t));
    menu(t);
  };
  const tpl: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: "appMenu" as const }] : []),
    { label: "파일", submenu: [
      { label: "새 탭", accelerator: k("Cmd+T", "Ctrl+Shift+T"), click: send("newTab") },
      { label: "프로젝트 추가", accelerator: k("Cmd+N", "Ctrl+Shift+N"), click: send("addProject") },
      { label: "오른쪽으로 나누기", accelerator: k("Cmd+D", "Ctrl+Shift+O"), click: send("splitRight") },
      { label: "아래로 나누기", accelerator: k("Cmd+Shift+D", "Ctrl+Shift+E"), click: send("splitDown") },
      { type: "separator" },
      { label: "DB 연결", accelerator: k("Cmd+Shift+E", "Ctrl+Shift+K"), click: send("db") },
      { type: "separator" },
      { label: "창 닫기", accelerator: k("Cmd+W", "Ctrl+Shift+W"), click: send("closePane") },
      ...(mac ? [] : [{ type: "separator" as const }, { role: "quit" as const, label: "끝내기" }]),
    ] },
    edit,
    { label: "보기", submenu: [
      { label: "사이드바", accelerator: k("Cmd+B", "Ctrl+Shift+B"), click: send("toggleSidebar") },
      { label: "devkit 패널", accelerator: k("Cmd+Alt+B", "Ctrl+Alt+B"), click: send("togglePanel") },
      { label: "다음 탭", accelerator: k("Cmd+Shift+]", "Ctrl+Tab"), click: send("nextTab") },
      { label: "이전 탭", accelerator: k("Cmd+Shift+[", "Ctrl+Shift+Tab"), click: send("prevTab") },
      { label: "다음 세션", accelerator: k("Cmd+]", "Ctrl+Shift+]"), click: send("nextPane") },
      { label: "이전 세션", accelerator: k("Cmd+[", "Ctrl+Shift+["), click: send("prevPane") },
      ...tabs,
      { type: "separator" },
      { label: "테마: Navy", type: "radio", checked: theme !== "graphite", click: pickTheme("navy") },
      { label: "테마: Graphite", type: "radio", checked: theme === "graphite", click: pickTheme("graphite") },
      { type: "separator" },
      // Font size is the terminals' own; zooming the whole window would also blow up the sidebar and panel.
      { label: "터미널 글자 기본 크기", accelerator: k("Cmd+0", "Ctrl+0"), click: send("fontReset") },
      { label: "터미널 글자 크게", accelerator: k("Cmd+=", "Ctrl+="), click: send("fontBigger") },
      { label: "터미널 글자 크게", accelerator: k("Cmd+Plus", "Ctrl+Plus"), click: send("fontBigger"), visible: false },
      { label: "터미널 글자 작게", accelerator: k("Cmd+-", "Ctrl+-"), click: send("fontSmaller") },
      { type: "separator" },
      // Reloading the window ends every terminal, so it has no shortcut outside a dev run.
      ...(app.isPackaged ? [] : [{ role: "reload" as const, accelerator: k("Cmd+Shift+R", "Ctrl+Shift+R") }]),
      { role: "toggleDevTools" }, { role: "togglefullscreen" },
    ] },
    // Windows' default window menu binds Ctrl+W to Close; only Minimize is kept there.
    mac ? { role: "windowMenu" } : { label: "창", submenu: [{ role: "minimize" }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

// Window chrome colours per theme (the Windows/Linux window-control strip and the first paint).
const CHROME = { navy: { color: "#111824", symbolColor: "#a3b0c2" }, graphite: { color: "#18191b", symbolColor: "#a9adb4" } };
const overlay = (t?: string) => ({ ...CHROME[t === "graphite" ? "graphite" : "navy"], height: 38 });

// A saved window position is used only while it still lands on a connected display.
function onScreen(b?: Bounds): Bounds | undefined {
  if (!b || !(b.width > 0 && b.height > 0)) return undefined;
  const d = screen.getDisplayMatching(b).workArea;
  const ok = b.x < d.x + d.width - 80 && b.x + b.width > d.x + 80 && b.y >= d.y - 20 && b.y < d.y + d.height - 80;
  return ok ? b : undefined;
}
const openExternal = (url: string) => { if (/^(https?|mailto):/i.test(url)) shell.openExternal(url); };

function createWindow() {
  const saved = load();
  const theme = saved.theme;
  bounds = onScreen(saved.bounds);
  win = new BrowserWindow({
    width: 1400, height: 900, ...(bounds || {}), minWidth: 720, minHeight: 480, show: false,
    backgroundColor: overlay(theme).color,
    titleBarStyle: mac ? "hiddenInset" : "hidden",
    trafficLightPosition: { x: 14, y: 13 },
    ...(mac ? {} : { titleBarOverlay: overlay(theme) }),
    // Not throttled in the background, so an agent that starts waiting is noticed while the window is hidden.
    webPreferences: { preload: join(__dirname, "../preload/index.js"), sandbox: false, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      plugins: true }, // the PDF viewer
  });
  // Links (window.open from the terminal) go to the default browser; the window itself never navigates away,
  // which also keeps a file dropped outside a terminal from replacing the app.
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (url !== win?.webContents.getURL()) { e.preventDefault(); openExternal(url); } });
  // A web link in a previewed page opens in the browser too, never in its frame (index.html's frame-src lets the link get
  // this far); frames inside that page are its own. A page with scripts allowed does not reach the browser: it could
  // open it over and over without a click.
  // Kept from the load itself, as a script may rewrite its page's address.
  const scripted = new Set<string>();
  win.webContents.on("did-frame-navigate", (_e, url, _code, _status, _main, pid, id) => { if (url.includes("live=")) scripted.add(pid + ":" + id); else scripted.delete(pid + ":" + id); });
  win.webContents.on("will-frame-navigate", (e) => {
    if (e.isMainFrame || e.frame?.parent?.parent || !/^(https?|mailto):/i.test(e.url)) return;
    e.preventDefault();
    if (e.frame && !scripted.has(e.frame.processId + ":" + e.frame.routingId)) openExternal(e.url);
  });
  // The renderer blocks unload while Claude/Codex panes are open; this asks whether to close (or reload) anyway.
  win.webContents.on("will-prevent-unload", (e) => {
    const r = dialog.showMessageBoxSync(win!, {
      type: "warning", buttons: ["닫기", "취소"], defaultId: 1, cancelId: 1,
      message: "Claude · Codex 세션 " + agentsOpen + "개가 열려 있습니다",
      detail: "창을 닫으면 모든 터미널과 세션이 종료됩니다.",
    });
    if (r === 0) e.preventDefault();
  });
  win.webContents.on("render-process-gone", async (_e, d) => {
    if (d.reason === "clean-exit") return;
    logError("renderer gone: " + d.reason + " (" + d.exitCode + ")");
    if (!win) return;
    // Asked, not automatic, so a window that crashes on load does not reload forever.
    const r = await dialog.showMessageBox(win, {
      type: "error", buttons: ["다시 열기", "끝내기"], defaultId: 0, cancelId: 1,
      message: "kitdeck 화면이 예기치 않게 종료되었습니다",
      detail: "다시 열면 새 터미널로 시작합니다. 열려 있던 터미널과 세션은 종료됩니다.",
    });
    // Without the saved tabs: one of them may be what crashed it.
    if (r.response === 0) { save({ ...load(), workspace: undefined }); win?.webContents.reload(); } else win?.destroy();
  });
  let t: ReturnType<typeof setTimeout> | undefined;
  const keep = () => {
    if (!win || win.isMinimized() || win.isFullScreen()) return;
    bounds = win.getNormalBounds();
    clearTimeout(t);
    t = setTimeout(() => save(load()), 500);
  };
  win.on("resize", keep);
  win.on("move", keep);
  win.once("ready-to-show", () => win?.show());
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(join(__dirname, "../renderer/index.html"));
  win.on("closed", () => { win = null; });
}

ipcMain.handle("pty:spawn", (_e, o: SpawnOpts) => {
  mkdirSync(statusDir(), { recursive: true });
  toHost({ type: "spawn", ...o, cwd: o.cwd && existsSync(o.cwd) ? o.cwd : homedir(), env: { ...(o.env || {}), KITDECK_SESSION: o.id, KITDECK_STATUS_DIR: statusDir() } });
});
ipcMain.on("pty:input", (_e, id: string, data: string) => toHost({ type: "input", id, data }));
ipcMain.on("pty:resize", (_e, id: string, cols: number, rows: number) => toHost({ type: "resize", id, cols, rows }));
// A killed agent never runs its SessionEnd hook, so its status file is removed here.
const forget = (id: string) => rmSync(join(statusDir(), id + ".json"), { force: true });
ipcMain.on("pty:kill", (_e, id: string) => { toHost({ type: "kill", id }); forget(id); });
ipcMain.on("pty:killAll", () => { toHost({ type: "killAll" }); rmSync(statusDir(), { recursive: true, force: true }); });
ipcMain.handle("app:info", () => ({ platform: process.platform, home: homedir(), version: app.getVersion(), cli: cli() }));
// The window opens the saved tabs again, without the panes whose folder or file is gone.
ipcMain.handle("state:load", () => {
  const s = load(), panes = s.workspace?.panes ?? {};
  for (const [id, p] of Object.entries(panes)) if (!existsSync(p?.file ?? p?.cwd ?? "")) delete panes[id];
  return s;
});
ipcMain.handle("state:save", (_e, s: Saved) => save(s));
ipcMain.handle("status:read", () => readStatus());
ipcMain.handle("cli:limits", () => cliJson(["--limits"]));
ipcMain.handle("cli:plugin", () => cliJson(["--plugin"]));
ipcMain.handle("cli:snapshot", async (_e, cwd: string) => {
  const r = await cliRun(["--json", "-C", cwd]);
  if (!r) return { ok: false, missing: true };
  if (r.code !== 0) return { ok: false, error: (r.stderr || r.stdout).split("\n")[0] };
  try { return { ok: true, data: JSON.parse(r.stdout) }; } catch { return { ok: false, error: "kitdeck --json: JSON 아님" }; }
});
ipcMain.handle("cli:run", async (_e, args: string[]) => (await cliRun(args)) ?? { code: -1, stdout: "", stderr: "kitdeck CLI 없음" });
const none = { code: -1, stdout: "", stderr: "kitdeck CLI 없음" };
type DbAdd = { name: string; kind: string; host: string; port: string; database: string; user: string; write: boolean; ssl: boolean };
ipcMain.handle("db:list", async () => (await cliRun(["db", "list"])) ?? none);
ipcMain.handle("db:test", async (_e, name: string) => (await cliRun(["db", "test", name], { timeout: 60000 })) ?? none);
ipcMain.handle("db:rm", async (_e, name: string) => (await cliRun(["db", "rm", name], { timeout: 60000 })) ?? none);
// The password reaches the CLI on stdin (--password-stdin), never as an argument.
ipcMain.handle("db:add", async (_e, c: DbAdd, password: string) => {
  const args = ["db", "add", c.name, "--kind", c.kind, "--host", c.host, "--port", c.port, "--database", c.database, "--user", c.user, "--password-stdin"];
  if (c.write) args.push("--write");
  if (c.ssl) args.push("--ssl");
  return (await cliRun(args, { input: password + "\n", timeout: 90000 })) ?? none;
});
// Files the devkit panel previews (docs, run records, service logs): text only, capped, optionally the last lines.
ipcMain.handle("fs:readText", (_e, path: string, tail?: number) => readText(path, tail));
ipcMain.handle("fs:liveKey", (_e, path: string) => liveKey(path));
ipcMain.handle("fs:mtime", (_e, path: string) => stat(path).then((s) => (s.isFile() ? s.mtimeMs : null), () => null));
ipcMain.handle("fs:list", (_e, dir: string) => listDir(dir));
ipcMain.handle("fs:find", (_e, root: string, query: string) => findFiles(root, query));
ipcMain.on("guard:set", (_e, n: number) => { agentsOpen = n; });
// Closing a pane, tab or popup with a live agent in it.
ipcMain.handle("confirm:close", async (_e, n: number) => {
  if (!win) return false;
  const r = await dialog.showMessageBox(win, {
    type: "warning", buttons: ["닫기", "취소"], defaultId: 1, cancelId: 1,
    message: n > 1 ? "실행 중인 Claude · Codex 세션 " + n + "개를 닫을까요?" : "실행 중인 Claude · Codex 세션을 닫을까요?",
    detail: "닫으면 세션이 종료됩니다.",
  });
  return r.response === 0;
});
ipcMain.on("win:focus", () => { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
ipcMain.on("log:error", (_e, text: string) => logError(text));
ipcMain.on("badge:set", (_e, text: string) => { if (mac) app.dock?.setBadge(text); });
ipcMain.on("shell:openExternal", (_e, url: string) => openExternal(url));
// File paths printed in a terminal: which of the candidates exist (relative to the pane's folder, ~ for home).
ipcMain.handle("fs:resolve", (_e, cwd: string, paths: string[]) => paths.map((p) => {
  const abs = p.startsWith("~/") ? join(homedir(), p.slice(2)) : isAbsolute(p) ? p : resolve(cwd, p);
  return existsSync(abs) ? abs : null;
}));
ipcMain.handle("shell:openPath", async (_e, path: string) => {
  const err = await shell.openPath(path);
  if (err) shell.showItemInFolder(path);
  return err;
});
// The rows selected in the 파일 tab go to the OS trash, never deleted for good; the window hears which ones went.
// What is inside a selected folder goes with it.
const topmost = (paths: string[]) => paths.filter((p) => !paths.some((q) => p !== q && p.startsWith(q + sep)));
// One question at a time: a held key would stack them up.
let asking = false;
async function trash(root: string, top: string[]) {
  if (!win || !top.length || asking) return;
  asking = true;
  const r = await dialog.showMessageBox(win, {
    type: "warning", buttons: ["휴지통으로 이동", "취소"], defaultId: 1, cancelId: 1,
    message: top.length > 1 ? "선택한 항목 " + top.length + "개를 휴지통으로 옮길까요?" : "이 항목을 휴지통으로 옮길까요?",
    detail: top.slice(0, 10).map((p) => relative(root, p).normalize("NFC")).join("\n") + (top.length > 10 ? "\n외 " + (top.length - 10) + "개" : ""),
  }).finally(() => { asking = false; });
  if (r.response !== 0) return;
  const gone: string[] = [], failed: string[] = [];
  // One that is no longer there (asked twice, or removed by an agent) did not fail.
  for (const p of top) await shell.trashItem(p).catch(() => lstat(p).then(() => true, () => false)).then((left) => (left ? failed : gone).push(p));
  win?.webContents.send("files:trashed", gone, failed);
}
ipcMain.on("files:trash", (_e, root: string, paths: string[]) => trash(root, topmost(paths)));
// The right-click menu of the 파일 tab's rows. A macOS app is a folder too, and opening it would start it.
ipcMain.on("menu:file", async (_e, root: string, all: string[]) => {
  const paths = topmost(all), path = paths[0], s = await stat(path).catch(() => null);
  if (!win) return;
  const open = !!s?.isDirectory() && !(mac && /\.app$/i.test(path));
  const manager = mac ? "Finder" : process.platform === "win32" ? "탐색기" : "파일 관리자";
  const show: MenuItemConstructorOptions[] = paths.length > 1 ? [] : [
    { label: manager + "에서 " + (open ? "열기" : "보기"), click: () => { if (open) shell.openPath(path); else shell.showItemInFolder(path); } },
    { type: "separator" },
  ];
  Menu.buildFromTemplate([...show, { label: (paths.length > 1 ? paths.length + "개 " : "") + "휴지통으로 이동…", click: () => trash(root, paths) }]).popup({ window: win });
});
ipcMain.handle("project:pick", async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ["openDirectory", "createDirectory"], title: "프로젝트 폴더" });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], name: basename(r.filePaths[0]) };
});

app.whenReady().then(() => { if (!primary) return; serveFiles(); menu(load().theme || "navy"); startHost(); createWindow(); watchLimits(); });
app.on("window-all-closed", () => { host?.postMessage({ type: "killAll" }); setTimeout(() => { host?.kill(); app.quit(); }, 200); });
