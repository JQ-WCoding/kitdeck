import { app, BrowserWindow, dialog, ipcMain, Menu, utilityProcess, type UtilityProcess, type MenuItemConstructorOptions } from "electron";
import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import type { AgentStatus, HostIn, HostOut, MenuCmd, Saved, SpawnOpts } from "../shared/ipc";

let win: BrowserWindow | null = null;
let host: UtilityProcess | null = null;
const mac = process.platform === "darwin";
const statusDir = () => join(app.getPath("userData"), "status");
const savedPath = () => join(app.getPath("userData"), "kitdeck-state.json");

function startHost() {
  host = utilityProcess.fork(join(__dirname, "ptyHost.js"), [], { serviceName: "kitdeck-pty" });
  host.on("message", (m: HostOut) => win?.webContents.send("pty", m));
  host.on("exit", () => { host = null; });
}
const toHost = (m: HostIn) => { if (!host) startHost(); host!.postMessage(m); };

function load(): Saved {
  try { return { projects: [], sidebar: true, ...JSON.parse(readFileSync(savedPath(), "utf8")) }; }
  catch { return { projects: [], sidebar: true }; }
}
function save(s: Saved) {
  const p = savedPath(), tmp = p + ".tmp";
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, p);
}

// Session status: devkit's hook writes <statusDir>/<session>.json inside a kitdeck terminal
// (KITDECK_SESSION and KITDECK_STATUS_DIR are set per pane below).
function readStatus(): Record<string, AgentStatus> {
  const out: Record<string, AgentStatus> = {};
  let names: string[] = [];
  try { names = readdirSync(statusDir()); } catch { return out; }
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    try { out[n.slice(0, -5)] = JSON.parse(readFileSync(join(statusDir(), n), "utf8")); } catch { /* being written */ }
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

// macOS uses ⌘ keys. On Windows and Linux plain Ctrl+C/D/W/B/T belong to the shell inside the terminal,
// so app keys there use Ctrl+Shift (as Windows Terminal does) and copy/paste is Ctrl+Shift+C/V.
function menu(theme: string) {
  const send = (c: MenuCmd) => () => win?.webContents.send("cmd", c);
  const k = (macKey: string, otherKey: string) => (mac ? macKey : otherKey);
  const tabs: MenuItemConstructorOptions[] = Array.from({ length: 9 }, (_, i) => ({ label: "탭 " + (i + 1), accelerator: k("Cmd+", "Ctrl+Alt+") + (i + 1), click: send(`tab${i}` as MenuCmd), visible: false }));
  const edit: MenuItemConstructorOptions = mac ? { role: "editMenu" } : { label: "편집", submenu: [
    { label: "복사", accelerator: "Ctrl+Shift+C", role: "copy" }, { label: "붙여넣기", accelerator: "Ctrl+Shift+V", role: "paste" },
    { label: "모두 선택", accelerator: "Ctrl+Shift+A", role: "selectAll" },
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
      ...tabs,
      { type: "separator" },
      { label: "테마: Navy", type: "radio", checked: theme !== "graphite", click: pickTheme("navy") },
      { label: "테마: Graphite", type: "radio", checked: theme === "graphite", click: pickTheme("graphite") },
      { type: "separator" },
      { role: "resetZoom", label: "글자 기본 크기" }, { role: "zoomIn", label: "글자 크게" }, { role: "zoomOut", label: "글자 작게" },
      { type: "separator" },
      { role: "reload", accelerator: k("Cmd+R", "Ctrl+Shift+R") }, { role: "toggleDevTools" }, { role: "togglefullscreen" },
    ] },
    // Windows' default window menu binds Ctrl+W to Close; only Minimize is kept there.
    mac ? { role: "windowMenu" } : { label: "창", submenu: [{ role: "minimize" }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

// Window chrome colours per theme (the Windows/Linux window-control strip and the first paint).
const CHROME = { navy: { color: "#16202f", symbolColor: "#aab7c4" }, graphite: { color: "#18191b", symbolColor: "#b0b4ba" } };
const overlay = (t?: string) => ({ ...CHROME[t === "graphite" ? "graphite" : "navy"], height: 38 });

function createWindow() {
  const theme = load().theme;
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 720, minHeight: 480, show: false,
    backgroundColor: overlay(theme).color,
    titleBarStyle: mac ? "hiddenInset" : "hidden",
    trafficLightPosition: { x: 14, y: 13 },
    ...(mac ? {} : { titleBarOverlay: overlay(theme) }),
    webPreferences: { preload: join(__dirname, "../preload/index.js"), sandbox: false, contextIsolation: true, nodeIntegration: false },
  });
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
ipcMain.handle("state:load", () => load());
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
ipcMain.handle("fs:readText", (_e, path: string, tail?: number) => {
  try {
    if (statSync(path).size > 4 << 20) return "(4 MB 넘는 파일은 미리 보지 않습니다)";
    const t = readFileSync(path, "utf8");
    return tail ? t.split("\n").slice(-tail).join("\n") : t;
  } catch { return null; }
});
ipcMain.handle("project:pick", async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ["openDirectory", "createDirectory"], title: "프로젝트 폴더" });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], name: basename(r.filePaths[0]) };
});

app.whenReady().then(() => { menu(load().theme || "navy"); startHost(); createWindow(); });
app.on("window-all-closed", () => { host?.postMessage({ type: "killAll" }); setTimeout(() => { host?.kill(); app.quit(); }, 200); });
