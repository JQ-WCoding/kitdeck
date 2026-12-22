import type { AgentStatus } from "../../shared/ipc";

// Whether an agent's turn is really still going. No hook fires when a turn is interrupted (Esc, Ctrl+C) or a
// permission prompt is declined, so the status file would say "working" until the next prompt. The terminal title
// tells: Claude Code and Codex spin a glyph at its start while they work, and stop it when the turn is over.
// It also stops while Claude Code asks for permission, and the hook's "waiting" comes some 6 s later, so a still
// title counts at once only right after Esc or Ctrl+C, and by itself after QUIET.
const OPEN = /^(?:[◐-◓⠀-⣿]|\[ [!.] \])/; // Claude Code's half circles, braille dots, or Codex's "[ ! ] Action Required"
const QUIET = 10000, AFTER_KEY = 2000;
type Turn = { open: boolean; since: number; key: number };
const turns = new Map<string, Turn>();

export function titled(id: string, title: string) {
  const t = turns.get(id), open = OPEN.test(title);
  // A terminal whose title never spun (titles turned off, a plain shell) is not judged.
  if (t ? t.open !== open : open) turns.set(id, { open, since: Date.now(), key: t?.key ?? 0 });
}
export function typed(id: string, data: string) {
  const t = turns.get(id);
  if (t && (data === "\x1b" || data === "\x03")) t.key = Date.now();
}
export const forget = (id: string) => { turns.delete(id); };

export function settle(id: string, s: AgentStatus): AgentStatus {
  const t = turns.get(id);
  if (!t || t.open || s.state === "idle") return s;
  // A "waiting" written after the key means a prompt is (still) open: the key only left a part of it, or came before it.
  const key = t.key > t.since - AFTER_KEY && (s.state === "working" || t.key > (s.updated ?? 0) * 1000);
  const stopped = key || (s.state === "working" && Date.now() - t.since > QUIET);
  return stopped ? { ...s, state: "idle", agent: null } : s;
}
