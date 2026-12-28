// The pty host: an Electron utility process that owns every terminal (the split Orca makes with its
// terminal host), so a slow pty never blocks the window and node-pty stays out of the main process.
import * as pty from "node-pty";
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HostIn, HostOut } from "../shared/ipc";

const terms = new Map<string, pty.IPty>();
const port = process.parentPort;
const send = (m: HostOut) => port.postMessage(m);

// Large pastes go in small pieces, in order, so a slow reader never sees a truncated or interleaved paste.
const CHUNK = 4096;
const queues = new Map<string, string[]>();
function write(id: string, data: string) {
  const q = queues.get(id);
  if (q) { q.push(data); return; }
  if (data.length <= CHUNK) { terms.get(id)?.write(data); return; }
  const list = [data];
  queues.set(id, list);
  const pump = () => {
    const t = terms.get(id);
    if (!t || !list.length) { queues.delete(id); return; }
    const s = list[0];
    let n = Math.min(CHUNK, s.length);
    const c = s.charCodeAt(n - 1);
    if (n < s.length && c >= 0xd800 && c <= 0xdbff) n--; // never split a surrogate pair
    t.write(s.slice(0, n));
    if (n < s.length) list[0] = s.slice(n); else list.shift();
    setTimeout(pump, 4);
  };
  pump();
}

// The shell's working directory, so tabs, the sidebar and the devkit panel follow a `cd`.
// macOS asks lsof for every shell at once; Linux reads /proc; Windows keeps the starting folder.
const cwds = new Map<string, string>();
const report = (id: string, cwd: string) => { if (cwd && cwds.get(id) !== cwd) { cwds.set(id, cwd); send({ type: "cwd", id, cwd }); } };
function pollCwd() {
  if (!terms.size || process.platform === "win32") return;
  const list = [...terms.entries()];
  if (process.platform === "linux") {
    for (const [id, t] of list) { try { report(id, readlinkSync("/proc/" + t.pid + "/cwd")); } catch { /* gone */ } }
    return;
  }
  execFile("/usr/sbin/lsof", ["-a", "-d", "cwd", "-Fpn", "-p", list.map(([, t]) => t.pid).join(",")], { timeout: 3000 }, (_err, out) => {
    const byPid = new Map<number, string>();
    let pid = 0;
    for (const line of (out || "").split("\n")) {
      if (line[0] === "p") pid = Number(line.slice(1));
      else if (line[0] === "n" && pid) byPid.set(pid, line.slice(1));
    }
    for (const [id, t] of list) { const c = byPid.get(t.pid); if (c) report(id, c); }
  });
}
// The pty's foreground program (node-pty reads the foreground process group), so a terminal where
// claude or codex was typed shows that agent's icon, and the terminal icon again once it quits.
const procs = new Map<string, string>();
function pollProc() {
  for (const [id, t] of terms) {
    let name = "";
    try { name = t.process; } catch { /* gone */ }
    if (procs.get(id) !== name) { procs.set(id, name); send({ type: "proc", id, name }); }
  }
}
// The conversation each claude is in, so the next start of the app can resume it. Claude Code keeps it in
// <config>/sessions/<pid>.json and rewrites it on /clear; claude is the leader of its terminal's foreground group.
// Without that file (another version, Windows) nothing is reported and the pane comes back as a shell.
const claudeDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const sessions = new Map<string, string>();
// One without a message yet has no transcript, and claude --resume would not find it.
const written = (session: string) => {
  const top = join(claudeDir, "projects");
  return readdirSync(top).some((d) => existsSync(join(top, d, session + ".jsonl")));
};
function pollSession() {
  if (process.platform === "win32") return;
  for (const id of [...sessions.keys()]) if (procs.get(id) !== "claude") { sessions.delete(id); if (terms.has(id)) send({ type: "session", id, session: null }); }
  const list = [...terms.entries()].filter(([id]) => procs.get(id) === "claude");
  if (!list.length) return;
  execFile("ps", ["-o", "pid=,tpgid=", "-p", list.map(([, t]) => t.pid).join(",")], { timeout: 3000 }, (_err, out) => {
    const front = new Map((out || "").trim().split("\n").map((l) => l.trim().split(/\s+/) as [string, string]));
    for (const [id, t] of list) {
      try {
        const { sessionId } = JSON.parse(readFileSync(join(claudeDir, "sessions", front.get(String(t.pid)) + ".json"), "utf8"));
        if (!sessionId || sessions.get(id) === sessionId || !terms.has(id) || !written(sessionId)) continue;
        sessions.set(id, sessionId);
        send({ type: "session", id, session: sessionId });
      } catch { /* starting, or being written */ }
    }
  });
}
setInterval(() => { pollCwd(); pollProc(); pollSession(); }, 1500);

function defaultShell(): { file: string; args: string[] } {
  if (process.platform === "win32") return { file: "powershell.exe", args: ["-NoLogo"] };
  return { file: process.env.SHELL || "/bin/zsh", args: ["-l"] };
}

port.on("message", (e: { data: HostIn }) => {
  const m = e.data;
  try {
    if (m.type === "spawn") {
      if (terms.has(m.id)) return;
      const sh = m.argv && m.argv.length ? { file: m.argv[0], args: m.argv.slice(1) } : defaultShell();
      const t = pty.spawn(sh.file, sh.args, {
        name: "xterm-256color", cols: m.cols, rows: m.rows, cwd: m.cwd,
        env: { ...process.env, TERM_PROGRAM: "kitdeck", COLORTERM: "truecolor", LANG: process.env.LANG || "en_US.UTF-8", ...(m.env || {}) } as Record<string, string>,
      });
      terms.set(m.id, t);
      cwds.set(m.id, m.cwd);
      t.onData((data) => send({ type: "data", id: m.id, data }));
      t.onExit(({ exitCode, signal }) => { terms.delete(m.id); cwds.delete(m.id); procs.delete(m.id); sessions.delete(m.id); queues.delete(m.id); send({ type: "exit", id: m.id, code: exitCode, signal }); });
      send({ type: "spawned", id: m.id, pid: t.pid });
    } else if (m.type === "input") write(m.id, m.data);
    else if (m.type === "resize") terms.get(m.id)?.resize(Math.max(2, m.cols), Math.max(1, m.rows));
    else if (m.type === "kill") terms.get(m.id)?.kill();
    else if (m.type === "killAll") { for (const t of terms.values()) t.kill(); terms.clear(); }
  } catch (err) {
    send({ type: "error", id: "id" in m ? m.id : "", message: String((err as Error).message || err) });
  }
});
