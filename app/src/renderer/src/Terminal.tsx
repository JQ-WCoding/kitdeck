import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm, type ILink } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { IconButton } from "./icons";
import { xtermTheme, type ThemeName } from "./theme";
import { forget, titled, typed } from "./turn";

// One terminal bound to one pty session. Korean and other IME input go through Chromium's
// composition events, which xterm.js handles (the WebKit view of the old Tauri app sent none).
type Props = { id: string; cwd: string; startup?: string; theme?: ThemeName; fontSize?: number; visible: boolean; focused: boolean; onFocus: () => void; onExit: () => void };

// What the menu asks of one terminal (App dispatches it to the focused pane).
export type TermAction = "find" | "clear";
export const termAction = (id: string, action: TermAction) => window.dispatchEvent(new CustomEvent("kd-term", { detail: { id, action } }));

const mac = navigator.userAgent.includes("Mac");
const MOD = mac ? "⌘" : "Ctrl";
// Paths as agents and tools print them: src/a.ts, ./x, ../y, ~/z, /abs/p, docs/문구.sql, each with an optional :line[:col].
const PATH_RE = /(?:~|\.{1,2})?\/?[\p{L}\p{M}\p{N}_.@+-]+(?:\/[\p{L}\p{M}\p{N}_.@+-]+)+(?::\d+){0,2}|\.{0,2}\/[\p{L}\p{M}\p{N}_.@+-]+(?::\d+){0,2}/gu;
// A match may run on into a Korean particle or a full stop ("a.md를", "a.md."): the path as matched, then without them.
function readings(path: string): string[] {
  const out = [path];
  while (/[^/.][\p{Script=Hangul}.]$/u.test(path)) out.push(path = path.slice(0, -1));
  return out;
}
const quote = (p: string) => (mac || !navigator.userAgent.includes("Windows") ? (/^[\w@%+=:,./-]+$/.test(p) ? p : "'" + p.replace(/'/g, "'\\''") + "'") : '"' + p + '"');

export default function Terminal({ id, cwd, startup, theme = "navy", fontSize = 13, visible, focused, onFocus, onExit }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const search = useRef<SearchAddon | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [find, setFind] = useState<string | null>(null);
  const [hits, setHits] = useState<{ i: number; n: number } | null>(null);
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;

  useEffect(() => {
    const t = new XTerm({
      allowProposedApi: true, fontFamily: "Menlo, 'D2Coding', Consolas, 'Malgun Gothic', monospace", fontSize, lineHeight: 1.15,
      cursorBlink: true, macOptionIsMeta: true, scrollback: 10000, theme: xtermTheme(theme),
    });
    const f = new FitAddon();
    const s = new SearchAddon();
    t.loadAddon(f);
    t.loadAddon(new Unicode11Addon());
    t.unicode.activeVersion = "11";
    // Links open in the default browser on ⌘+click (Ctrl+click elsewhere), as in Terminal.app, iTerm2 and VS Code.
    t.loadAddon(new WebLinksAddon((e, uri) => { if (mac ? e.metaKey : e.ctrlKey) window.kd.openExternal(uri); }, {
      hover: () => { if (box.current) box.current.title = MOD + "+클릭: 브라우저에서 열기"; },
      leave: () => { if (box.current) box.current.title = ""; },
    }));
    t.loadAddon(s);
    s.onDidChangeResults((r) => setHits(r.resultCount ? { i: r.resultIndex + 1, n: r.resultCount } : null));
    t.open(box.current!);
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => gl.dispose());
      t.loadAddon(gl);
    } catch { /* falls back to the DOM renderer */ }
    try { f.fit(); } catch { /* not laid out yet */ }
    term.current = t; fit.current = f; search.current = s;
    // The pty host died and took this shell along: Enter opens a new one here.
    let down = false;
    const off = window.kd.pty.on((m) => {
      if (m.type === "down") {
        down = true;
        // On a new last line, not over what a full-screen program had drawn at the cursor.
        t.write("\x1b[0m\x1b[999;1H\r\n\x1b[33m터미널 프로세스가 예기치 않게 종료되었습니다. Enter를 누르면 새 셸을 엽니다.\x1b[0m");
        return;
      }
      if (m.id !== id) return;
      if (m.type === "data") t.write(m.data);
      else if (m.type === "exit") exitRef.current();
      else if (m.type === "error") t.write("\r\n[error] " + m.message + "\r\n");
    });
    window.kd.pty.spawn({ id, cwd, cols: t.cols, rows: t.rows });
    // An agent pane is a shell with the agent typed in, so the shell (and its PATH) stays when the agent quits.
    if (startup) window.kd.pty.input(id, startup + "\r");
    // Keys xterm.js leaves out, sent the way macOS terminals do: Shift+Enter is a newline for Claude and Codex
    // (ESC CR, as Orca sends it); ⌘⌫ / ⌘← / ⌘→ are Ctrl+U / Ctrl+A / Ctrl+E; ⌥← / ⌥→ move by word (ESC b / ESC f).
    // ⌥₩ is how a backtick is typed on a Korean keyboard, so it is not a Meta key like the other ⌥ keys.
    // Sent on the next tick: a key that ends a Korean composition fires compositionend first, and xterm.js sends the
    // composed syllable from a setTimeout(0), so sending now would put the newline before that last syllable.
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown" || e.isComposing) return true;
      const keys = (e.metaKey ? "M" : "") + (e.ctrlKey ? "C" : "") + (e.altKey ? "A" : "") + (e.shiftKey ? "S" : "") + "-" + (e.code === "Backquote" ? e.code : e.key);
      const seq = ({
        "S-Enter": "\x1b\r",
        ...(mac ? { "M-Backspace": "\x15", "M-ArrowLeft": "\x01", "M-ArrowRight": "\x05", "A-ArrowLeft": "\x1bb", "A-ArrowRight": "\x1bf", "A-Backquote": "`" } : {}),
      } as Record<string, string>)[keys];
      if (!seq) return true;
      e.preventDefault();
      setTimeout(() => window.kd.pty.input(id, seq), 0);
      return false;
    });
    // File paths that exist (relative to the shell's folder) open on ⌘/Ctrl+click with their default app.
    const linkDispose = t.registerLinkProvider({
      provideLinks(y, done) {
        const line = t.buffer.active.getLine(y - 1);
        if (!line) return done(undefined);
        let text = "";
        const col: number[] = [];
        for (let x = 0; x < line.length; x++) {
          const c = line.getCell(x);
          if (!c) break;
          if (c.getWidth() === 0) continue;
          const ch = c.getChars() || " ";
          for (let k = 0; k < ch.length; k++) col.push(x);
          text += ch;
        }
        const found = [...text.matchAll(PATH_RE)].filter((m) => !/\S*:\/\/\S*$/.test(text.slice(0, m.index))); // not inside a URL
        if (!found.length) return done(undefined);
        const tries = found.flatMap((m) => readings(m[0].replace(/(?::\d+){1,2}$/, "")).map((path, i) => ({ m, path, text: i ? path : m[0] })));
        window.kd.resolvePaths(cwdRef.current, tries.map((r) => r.path)).then((abs) => {
          const links: ILink[] = [];
          found.forEach((m) => {
            const i = tries.findIndex((r, k) => r.m === m && abs[k]);
            if (i < 0) return;
            const p = abs[i]!, { text } = tries[i], last = col[m.index! + text.length - 1];
            links.push({
              range: { start: { x: col[m.index!] + 1, y }, end: { x: last + (line.getCell(last)?.getWidth() || 1), y } }, text,
              activate: (ev) => { if (mac ? ev.metaKey : ev.ctrlKey) window.kd.openPath(p); },
              hover: () => { if (box.current) box.current.title = MOD + "+클릭: " + p + " 열기"; },
              leave: () => { if (box.current) box.current.title = ""; },
            });
          });
          done(links.length ? links : undefined);
        });
      },
    });
    const onAction = (ev: Event) => {
      const d = (ev as CustomEvent<{ id: string; action: TermAction }>).detail;
      if (d.id !== id) return;
      if (d.action === "clear") t.clear();
      else if (d.action === "find") { setFind((q) => q ?? t.getSelection() ?? ""); setTimeout(() => findInput.current?.select(), 0); }
    };
    window.addEventListener("kd-term", onAction);
    const d0 = t.onTitleChange((title) => titled(id, title));
    const d1 = t.onData((d) => {
      if (!down) { typed(id, d); window.kd.pty.input(id, d); return; }
      if (d !== "\r") return;
      down = false;
      t.reset(); // the dead program may have left the alternate screen or mouse mode on
      window.kd.pty.spawn({ id, cwd: cwdRef.current, cols: t.cols, rows: t.rows });
    });
    const d2 = t.onResize(({ cols, rows }) => window.kd.pty.resize(id, cols, rows));
    const ro = new ResizeObserver(() => { if (box.current?.offsetWidth) { try { f.fit(); } catch { /* hidden */ } } });
    ro.observe(box.current!);
    return () => { ro.disconnect(); d0.dispose(); forget(id); d1.dispose(); d2.dispose(); linkDispose.dispose(); off(); window.removeEventListener("kd-term", onAction); t.dispose(); };
  }, [id]);

  useEffect(() => { if (term.current) term.current.options.theme = xtermTheme(theme); }, [theme]);
  useEffect(() => {
    if (!term.current || term.current.options.fontSize === fontSize) return;
    term.current.options.fontSize = fontSize;
    try { fit.current?.fit(); } catch { /* hidden */ }
  }, [fontSize]);
  useEffect(() => { if (visible && focused) { try { fit.current?.fit(); } catch { /* hidden */ } term.current?.focus(); } }, [visible, focused]);

  const deco = { matchBackground: "#2f4a6e", matchOverviewRuler: "#7fb2ff", activeMatchBackground: "#8a6d1f", activeMatchColorOverviewRuler: "#e8c46a" };
  const go = (q: string, back = false) => {
    if (!q) { search.current?.clearDecorations(); setHits(null); return; }
    if (back) search.current?.findPrevious(q, { decorations: deco });
    else search.current?.findNext(q, { decorations: deco, incremental: true });
  };
  const closeFind = () => { search.current?.clearDecorations(); setFind(null); setHits(null); term.current?.focus(); };

  // Dropped files are typed in as quoted paths (as Terminal.app does), never opened by the window.
  const drop = (e: React.DragEvent) => {
    e.preventDefault();
    const paths = [...e.dataTransfer.files].map((f) => window.kd.pathForFile(f)).filter(Boolean);
    const text = paths.length ? paths.map(quote).join(" ") + " " : e.dataTransfer.getData("text/plain");
    if (text) { window.kd.pty.input(id, text); onFocus(); term.current?.focus(); }
  };

  return (
    <div className="term-wrap" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }} onDrop={drop}>
      <div className="term" ref={box} onMouseDown={onFocus} />
      {find !== null ? (
        <div className="term-find" onMouseDown={(e) => e.stopPropagation()}>
          <input ref={findInput} autoFocus value={find} placeholder="찾기" spellCheck={false}
            onChange={(e) => { setFind(e.target.value); go(e.target.value); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); closeFind(); }
              else if (e.key === "Enter") { e.preventDefault(); go(find, e.shiftKey); }
            }} />
          <span className="dim small">{find ? (hits ? hits.i + "/" + hits.n : "없음") : ""}</span>
          <IconButton icon={ChevronUp} className="icon sm" tip="이전 (Shift+Enter)" onClick={() => go(find, true)} />
          <IconButton icon={ChevronDown} className="icon sm" tip="다음 (Enter)" onClick={() => go(find)} />
          <IconButton icon={X} className="icon sm" tip="닫기 (Esc)" onClick={closeFind} />
        </div>
      ) : null}
    </div>
  );
}
