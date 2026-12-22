// Messages between the renderer, the main process and the pty host.
export type SpawnOpts = { id: string; cwd: string; cols: number; rows: number; argv?: string[]; env?: Record<string, string> };
export type HostIn =
  | ({ type: "spawn" } & SpawnOpts)
  | { type: "input"; id: string; data: string }
  | { type: "resize"; id: string; cols: number; rows: number }
  | { type: "kill"; id: string }
  | { type: "killAll" };
export type HostOut =
  | { type: "data"; id: string; data: string }
  | { type: "exit"; id: string; code: number; signal?: number }
  | { type: "spawned"; id: string; pid: number }
  | { type: "cwd"; id: string; cwd: string }
  | { type: "proc"; id: string; name: string }
  | { type: "error"; id: string; message: string }
  // The pty host itself ended, and every terminal with it.
  | { type: "down" };

// What devkit's kitdeck_status hook writes for a session (devkit hooks/kitdeck_status.py).
export type AgentStatus = { state: "working" | "waiting" | "idle"; skill?: string | null; agent?: string | null; since?: number; updated?: number; cwd?: string };
export type Project = { path: string; name: string };
// A folder's entries or a name search's hits; `more` counts those left out, `partial` says the search stopped early.
export type FileEntry = { name: string; path: string; dir: boolean };
export type FileList = { items: FileEntry[]; more: number; partial?: boolean };
export type Bounds = { x: number; y: number; width: number; height: number };
export type Saved = { projects: Project[]; sidebar: boolean; panel?: boolean; panelWidth?: number; panelSplit?: number; sidebarWidth?: number; theme?: "navy" | "graphite"; fontSize?: number; bounds?: Bounds };
export type LimitWindow = { used: number; resets_at?: number; window_mins?: number };
export type Limits = {
  claude?: { updated_at?: number; windows?: Record<string, LimitWindow> } | null;
  codex?: { plan?: string; limits?: { id: string; model?: string | null; name?: string | null; primary?: LimitWindow | null; secondary?: LimitWindow | null }[] } | null;
};
export type MenuCmd = "newTab" | "splitRight" | "splitDown" | "closePane" | "toggleSidebar" | "togglePanel" | "db" | "addProject" | "theme:navy" | "theme:graphite" | "nextTab" | "prevTab" | "nextPane" | "prevPane" | "find" | "clear" | "fontBigger" | "fontSmaller" | "fontReset" | `tab${number}`;
