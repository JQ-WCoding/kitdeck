// The pty host: an Electron utility process that owns every terminal (the split Orca makes with its
// terminal host), so a slow pty never blocks the window and node-pty stays out of the main process.
import * as pty from "node-pty";
import type { HostIn, HostOut } from "../shared/ipc";

const terms = new Map<string, pty.IPty>();
const port = process.parentPort;
const send = (m: HostOut) => port.postMessage(m);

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
      t.onData((data) => send({ type: "data", id: m.id, data }));
      t.onExit(({ exitCode, signal }) => { terms.delete(m.id); send({ type: "exit", id: m.id, code: exitCode, signal }); });
      send({ type: "spawned", id: m.id, pid: t.pid });
    } else if (m.type === "input") terms.get(m.id)?.write(m.data);
    else if (m.type === "resize") terms.get(m.id)?.resize(Math.max(2, m.cols), Math.max(1, m.rows));
    else if (m.type === "kill") terms.get(m.id)?.kill();
    else if (m.type === "killAll") { for (const t of terms.values()) t.kill(); terms.clear(); }
  } catch (err) {
    send({ type: "error", id: "id" in m ? m.id : "", message: String((err as Error).message || err) });
  }
});
