import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AgentStatus, FileList, HostOut, Limits, MenuCmd, Project, Saved, SpawnOpts } from "../shared/ipc";

type Run = { code: number; stdout: string; stderr: string };
const api = {
  info: () => ipcRenderer.invoke("app:info") as Promise<{ platform: string; home: string; version: string; cli: string | null }>,
  db: {
    list: () => ipcRenderer.invoke("db:list") as Promise<Run>,
    test: (name: string) => ipcRenderer.invoke("db:test", name) as Promise<Run>,
    rm: (name: string) => ipcRenderer.invoke("db:rm", name) as Promise<Run>,
    add: (c: { name: string; kind: string; host: string; port: string; database: string; user: string; write: boolean; ssl: boolean }, password: string) =>
      ipcRenderer.invoke("db:add", c, password) as Promise<Run>,
  },
  state: {
    load: () => ipcRenderer.invoke("state:load") as Promise<Saved>,
    save: (s: Saved) => ipcRenderer.invoke("state:save", s) as Promise<void>,
  },
  status: () => ipcRenderer.invoke("status:read") as Promise<Record<string, AgentStatus>>,
  limits: () => ipcRenderer.invoke("cli:limits") as Promise<Limits | null>,
  onLimits: (fn: () => void) => {
    const h = () => fn();
    ipcRenderer.on("limits", h);
    return () => { ipcRenderer.removeListener("limits", h); };
  },
  cli: {
    snapshot: (cwd: string) => ipcRenderer.invoke("cli:snapshot", cwd) as Promise<{ ok: boolean; missing?: boolean; error?: string; data?: unknown }>,
    plugin: () => ipcRenderer.invoke("cli:plugin") as Promise<unknown>,
    run: (args: string[]) => ipcRenderer.invoke("cli:run", args) as Promise<{ code: number; stdout: string; stderr: string }>,
  },
  readText: (path: string, tail?: number) => ipcRenderer.invoke("fs:readText", path, tail) as Promise<string | null>,
  liveKey: (path: string) => ipcRenderer.invoke("fs:liveKey", path) as Promise<string>,
  mtime: (path: string) => ipcRenderer.invoke("fs:mtime", path) as Promise<number | null>,
  listDir: (dir: string) => ipcRenderer.invoke("fs:list", dir) as Promise<FileList | null>,
  findFiles: (root: string, query: string) => ipcRenderer.invoke("fs:find", root, query) as Promise<FileList>,
  // Window and OS: close guard, focus from a notification, dock badge, links and file paths from a terminal.
  setGuard: (agents: number) => ipcRenderer.send("guard:set", agents),
  confirmClose: (agents: number) => ipcRenderer.invoke("confirm:close", agents) as Promise<boolean>,
  focusWindow: () => ipcRenderer.send("win:focus"),
  logError: (text: string) => ipcRenderer.send("log:error", text),
  setBadge: (text: string) => ipcRenderer.send("badge:set", text),
  openExternal: (url: string) => ipcRenderer.send("shell:openExternal", url),
  openPath: (path: string) => ipcRenderer.invoke("shell:openPath", path) as Promise<string>,
  fileMenu: (root: string, paths: string[]) => ipcRenderer.send("menu:file", root, paths),
  trashFiles: (root: string, paths: string[]) => ipcRenderer.send("files:trash", root, paths),
  onTrashed: (fn: (gone: string[], failed: string[]) => void) => {
    const h = (_e: unknown, gone: string[], failed: string[]) => fn(gone, failed);
    ipcRenderer.on("files:trashed", h);
    return () => { ipcRenderer.removeListener("files:trashed", h); };
  },
  resolvePaths: (cwd: string, paths: string[]) => ipcRenderer.invoke("fs:resolve", cwd, paths) as Promise<(string | null)[]>,
  pathForFile: (f: File) => webUtils.getPathForFile(f),
  pickProject: () => ipcRenderer.invoke("project:pick") as Promise<Project | null>,
  onCmd: (fn: (c: MenuCmd) => void) => {
    const h = (_e: unknown, c: MenuCmd) => fn(c);
    ipcRenderer.on("cmd", h);
    return () => { ipcRenderer.removeListener("cmd", h); };
  },
  pty: {
    spawn: (o: SpawnOpts) => ipcRenderer.invoke("pty:spawn", o),
    input: (id: string, data: string) => ipcRenderer.send("pty:input", id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.send("pty:resize", id, cols, rows),
    kill: (id: string) => ipcRenderer.send("pty:kill", id),
    killAll: () => ipcRenderer.send("pty:killAll"),
    on: (fn: (m: HostOut) => void) => {
      const h = (_e: unknown, m: HostOut) => fn(m);
      ipcRenderer.on("pty", h);
      return () => { ipcRenderer.removeListener("pty", h); };
    },
  },
};
contextBridge.exposeInMainWorld("kd", api);
export type KdApi = typeof api;
