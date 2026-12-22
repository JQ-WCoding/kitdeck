import { useEffect, useState } from "react";
import Markdown from "./Markdown";

// The previewed file, read again every 3 s: agents edit these docs and servers append to these logs while they are open.
function useText(path: string, tail?: number) {
  const [cur, setCur] = useState<{ path: string; text: string } | null>(null);
  useEffect(() => {
    let on = true;
    const read = () => window.kd.readText(path, tail).then((t) => {
      const text = t ?? "(읽을 수 없음)";
      if (on) setCur((c) => (c && c.path === path && c.text === text ? c : { path, text }));
    });
    read();
    const i = setInterval(() => { if (!document.hidden) read(); }, 3000);
    return () => { on = false; clearInterval(i); };
  }, [path, tail]);
  return cur?.path === path ? cur.text : null;
}
export const Doc = ({ path }: { path: string }) => <Markdown text={useText(path)} />;
export const Raw = ({ path, tail }: { path: string; tail?: number }) => <pre className="mono box">{useText(path, tail) ?? "…"}</pre>;
// Source text with line numbers; long lines scroll sideways.
export function Code({ path }: { path: string }) {
  const text = useText(path)?.replace(/\n$/, "");
  if (text == null) return <pre className="mono box">…</pre>;
  return <div className="code mono"><pre className="nums" aria-hidden>{text.split("\n").map((_, i) => i + 1).join("\n")}</pre><pre>{text}</pre></div>;
}
