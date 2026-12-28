import type { AgentStatus, Workspace } from "../../shared/ipc";
import { leaf, leaves, type Node } from "./layout";

export type Kind = "shell" | "claude" | "codex" | "file";
// A file pane shows `file` (its last `tail` lines for a log); its cwd is the folder the panel showed when it was opened.
// `session` is the Claude Code conversation in it, resumed at the next start.
export type Pane = { id: string; kind: Kind; cwd: string; file?: string; tail?: number; session?: string };
export type Tab = { id: string; root: Node; focus: string };

export const KIND_LABEL: Record<Kind, string> = { shell: "터미널", claude: "Claude", codex: "Codex", file: "파일" };
// Codex 0.179 hands interactive sessions to a shared background server that runs hooks in its own
// environment, so devkit's status hook would not see this pane's KITDECK_SESSION; --no-daemon keeps
// the session (and its hooks) in the pane.
export const STARTUP: Record<Kind, string | undefined> = { shell: undefined, claude: "claude", codex: "codex --no-daemon", file: undefined };
export const startup = (p: Pane) => (p.kind === "claude" && p.session ? "claude --resume " + p.session : STARTUP[p.kind]);
export const STATE_LABEL: Record<AgentStatus["state"], string> = { working: "작업 중", waiting: "입력 기다림", idle: "쉬는 중" };

let n = 0;
export const newId = (p: string) => p + Date.now().toString(36) + (n++).toString(36);
export const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;

// The open tabs as kept for the next start, and back. A Claude Code conversation is resumed; any other terminal is a new shell.
export const packWork = (tabs: Tab[], panes: Record<string, Pane>, active: string | null): Workspace =>
  ({ tabs, active, panes: Object.fromEntries(Object.values(panes).map(({ id, cwd, file, tail, session }) => [id, { cwd, file, tail, session }])) });
// Null when nothing of it is left. A pane whose folder or file is gone (main leaves it out) gives its place to the one beside it.
export function unpackWork(w?: Workspace): { tabs: Tab[]; panes: Record<string, Pane>; active: string } | null {
  try {
    // New ids: after a reload the pty host may still be ending the old terminals, and would end the new ones by the same id.
    const ids: Record<string, string> = {}, panes: Record<string, Pane> = {};
    for (const [old, { cwd, file, tail, session }] of Object.entries(w!.panes)) {
      const id = ids[old] = newId("p");
      // The id is typed into a shell, so only a plain one.
      const talk = session && /^[\w-]+$/.test(session) ? session : undefined;
      panes[id] = { id, kind: file ? "file" : talk ? "claude" : "shell", cwd, file, tail, session: talk };
    }
    const back = (n: Node): Node | null => {
      if (n.t === "leaf") return ids[n.id] ? leaf(ids[n.id]) : null;
      const a = back(n.a), b = back(n.b);
      return a && b ? { ...n, a, b } : a ?? b;
    };
    const tabs = w!.tabs.flatMap((t) => { const root = back(t.root); return root ? [{ id: t.id, root, focus: ids[t.focus] ?? leaves(root)[0] }] : []; });
    return tabs.length ? { tabs, panes, active: (tabs.find((t) => t.id === w!.active) ?? tabs[0]).id } : null;
  } catch { return null; } // none saved yet, or not readable
}

// What a pane is called in the tab bar.
export const paneName = (p: Pane) => base(p.file ?? p.cwd).normalize("NFC");
// Where a preview loads a file from (main/kdfile.ts).
export const fileUrl = (p: string) => "kdfile://f" + (p.startsWith("/") ? p : (p.startsWith("\\\\") ? "" : "/") + p.replace(/\\/g, "/")).split("/").map(encodeURIComponent).join("/");
// The file a link written in the document `doc` leads to, or null when it leads out of the disk (a web address).
export function linkedFile(doc: string, href: string): string | null {
  const url = new URL(href, fileUrl(doc));
  if (url.protocol !== "kdfile:" || url.host !== "f") return null;
  const p = decodeURIComponent(url.pathname);
  return doc.includes("\\") ? p.replace(/^\/(?=[A-Za-z]:)/, "").replace(/\//g, "\\") : p;
}

// Whether a folder is this one or under it.
export const inside = (dir: string, top: string) => dir === top || dir.startsWith(/[\\/]$/.test(top) ? top : top + (top.includes("\\") ? "\\" : "/"));

export function ago(s?: number) {
  if (!s) return "";
  const d = Math.max(0, Math.floor(Date.now() / 1000) - s);
  return d < 60 ? "방금" : d < 3600 ? Math.floor(d / 60) + "분째" : Math.floor(d / 3600) + "시간째";
}
export function span(s: number) {
  const d = Math.max(0, s - Math.floor(Date.now() / 1000));
  if (d < 3600) return Math.ceil(d / 60) + "m";
  if (d < 86400) return Math.floor(d / 3600) + "h" + (Math.floor(d / 60) % 60 ? (Math.floor(d / 60) % 60) + "m" : "");
  return Math.floor(d / 86400) + "d" + (Math.floor(d / 3600) % 24 ? (Math.floor(d / 3600) % 24) + "h" : "");
}
export const winLabel = (mins?: number) => mins == null ? "" : mins % 1440 === 0 ? mins / 1440 + "D" : mins % 60 === 0 ? mins / 60 + "H" : mins + "m";
