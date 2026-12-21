import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import { xtermTheme, type ThemeName } from "./theme";

// One terminal bound to one pty session. Korean and other IME input go through Chromium's
// composition events, which xterm.js handles (the WebKit view of the old Tauri app sent none).
type Props = { id: string; cwd: string; startup?: string; theme?: ThemeName; visible: boolean; focused: boolean; onFocus: () => void; onExit: () => void };

export default function Terminal({ id, cwd, startup, theme = "navy", visible, focused, onFocus, onExit }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const exitRef = useRef(onExit);
  exitRef.current = onExit;

  useEffect(() => {
    const t = new XTerm({
      allowProposedApi: true, fontFamily: "Menlo, 'D2Coding', Consolas, 'Malgun Gothic', monospace", fontSize: 13, lineHeight: 1.15,
      cursorBlink: true, macOptionIsMeta: true, scrollback: 10000, theme: xtermTheme(theme),
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.loadAddon(new Unicode11Addon());
    t.unicode.activeVersion = "11";
    t.loadAddon(new WebLinksAddon());
    t.loadAddon(new SearchAddon());
    t.open(box.current!);
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => gl.dispose());
      t.loadAddon(gl);
    } catch { /* falls back to the DOM renderer */ }
    try { f.fit(); } catch { /* not laid out yet */ }
    term.current = t; fit.current = f;
    const off = window.kd.pty.on((m) => {
      if (m.id !== id) return;
      if (m.type === "data") t.write(m.data);
      else if (m.type === "exit") exitRef.current();
      else if (m.type === "error") t.write("\r\n[error] " + m.message + "\r\n");
    });
    window.kd.pty.spawn({ id, cwd, cols: t.cols, rows: t.rows });
    // An agent pane is a shell with the agent typed in, so the shell (and its PATH) stays when the agent quits.
    if (startup) window.kd.pty.input(id, startup + "\r");
    const d1 = t.onData((d) => window.kd.pty.input(id, d));
    const d2 = t.onResize(({ cols, rows }) => window.kd.pty.resize(id, cols, rows));
    const ro = new ResizeObserver(() => { if (box.current?.offsetWidth) { try { f.fit(); } catch { /* hidden */ } } });
    ro.observe(box.current!);
    return () => { ro.disconnect(); d1.dispose(); d2.dispose(); off(); t.dispose(); };
  }, [id]);

  useEffect(() => { if (term.current) term.current.options.theme = xtermTheme(theme); }, [theme]);
  useEffect(() => { if (visible && focused) { try { fit.current?.fit(); } catch { /* hidden */ } term.current?.focus(); } }, [visible, focused]);
  return <div className="term" ref={box} onMouseDown={onFocus} />;
}
