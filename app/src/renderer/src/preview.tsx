import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Code2, Columns2, ExternalLink, Eye, PanelTop, Play, ShieldCheck } from "lucide-react";
import { highlight, langOf } from "./highlight";
import Markdown from "./Markdown";
import { fileUrl } from "./model";

// Whether the preview is on screen; a file tab in the background is not read.
export const Shown = createContext(true);

// What `get` answers for the previewed file, asked again every 3 s: agents edit these files and servers append to
// these logs while they are open.
function useLive<T>(path: string, get: () => Promise<T>, tail?: number): T | undefined {
  const shown = useContext(Shown);
  const [cur, setCur] = useState<{ path: string; value: T } | null>(null);
  useEffect(() => {
    if (!shown) return;
    let on = true;
    const read = () => get().then((value) => { if (on) setCur((c) => (c && c.path === path && c.value === value ? c : { path, value })); });
    read();
    const i = setInterval(() => { if (!document.hidden) read(); }, 3000);
    return () => { on = false; clearInterval(i); };
  }, [path, tail, shown]);
  return cur?.path === path ? cur.value : undefined;
}
const useText = (path: string, tail?: number) => useLive(path, () => window.kd.readText(path, tail).then((t) => t ?? "(읽을 수 없음)"), tail) ?? null;

const Doc = ({ path, onLink }: { path: string; onLink?: (file: string) => void }) => <Markdown text={useText(path)} path={path} onLink={onLink} />;
const Log = ({ path, tail }: { path: string; tail: number }) => <pre className="mono box">{useText(path, tail) ?? "…"}</pre>;
// Source text with line numbers and, for a known language, colours; long lines scroll sideways.
function Code({ path }: { path: string }) {
  const text = useText(path)?.replace(/\n$/, "");
  const html = useMemo(() => (text == null ? null : highlight(text, langOf(path))), [text, path]);
  if (text == null) return <pre className="mono box">…</pre>;
  return <div className="code mono"><pre className="nums" aria-hidden>{text.split("\n").map((_, i) => i + 1).join("\n")}</pre>{html == null ? <pre>{text}</pre> : <pre dangerouslySetInnerHTML={{ __html: html }} />}</div>;
}

const ROWS = 1000;
// CSV as in RFC 4180: a quoted cell may hold separators, line breaks and doubled quotes.
function cells(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const end = () => { row.push(cell); cell = ""; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) end();
    else if (c === "\n") { end(); rows.push(row); row = []; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { end(); rows.push(row); }
  return rows;
}
function Table({ path }: { path: string }) {
  const text = useText(path);
  const rows = useMemo(() => (text == null ? null : cells(text, /\.tsv$/i.test(path) ? "\t" : ",")), [text, path]);
  if (!rows) return <pre className="mono box">…</pre>;
  const [head = [], ...body] = rows;
  return <>
    <div className="sheet"><table>
      <thead><tr>{head.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
      <tbody>{body.slice(0, ROWS).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table></div>
    {body.length > ROWS ? <div className="dim small">외 {body.length - ROWS}행은 표시하지 않습니다</div> : null}
  </>;
}

// Files Chromium draws itself, loaded through kdfile: (main/kdfile.ts) and again when they change.
function Drawn({ path, kind, live }: { path: string; kind: "html" | "pdf" | "image"; live?: string | null }) {
  const at = useLive(path, () => window.kd.mtime(path));
  const [bad, setBad] = useState<number | null>(null);
  if (at === undefined) return <pre className="mono box">…</pre>;
  if (at === null || bad === at) return <pre className="mono box">{at === null ? "(읽을 수 없음)" : "(그림을 표시할 수 없습니다)"}</pre>;
  const src = fileUrl(path) + "?v=" + at + (live ? "&live=" + live : "");
  if (kind === "image") return <img className="pic" src={src} alt="" onError={() => setBad(at)} />;
  // No allow-same-origin: the page's origin is its own, so it does not reach this window.
  // The PDF viewer does not start in a sandboxed frame; a PDF is not a page and runs nothing here.
  return <iframe key={src} className="frame" src={src} title="미리보기" {...(kind === "html" ? { sandbox: live ? "allow-scripts" : "allow-popups" } : {})} />;
}

const KINDS: [RegExp, "md" | "html" | "pdf" | "image" | "svg" | "table"][] = [
  [/\.(md|markdown)$/i, "md"], [/\.html?$/i, "html"], [/\.pdf$/i, "pdf"], [/\.svg$/i, "svg"], [/\.(csv|tsv)$/i, "table"],
  [/\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i, "image"],
];
// beside: split next to the focused pane instead of a new tab.
export type OpenFile = (path: string, beside: boolean, tail?: number) => void;

// A file in its own format, with its source one click away. With tail, the last lines of a log.
// Render it with key={path}: allowing scripts holds for one file only. onLink: a file linked from a document; a new tab unless given.
export function FileView({ path, tail, onOpen, onLink = onOpen && ((file) => onOpen(file, false)) }: { path: string; tail?: number; onOpen?: OpenFile; onLink?: (file: string) => void }) {
  const [source, setSource] = useState(false);
  const [live, setLive] = useState<string | null>(null); // the key that lets the page's scripts run (main/kdfile.ts)
  const kind = tail ? undefined : KINDS.find(([re]) => re.test(path))?.[1];
  const both = kind && kind !== "pdf" && kind !== "image";
  const mode = (on: boolean, label: string, Icon: typeof Eye) => <button type="button" className={source === on ? "on" : ""} aria-pressed={source === on} onClick={() => setSource(on)}><Icon aria-hidden />{label}</button>;
  // A tab has room for more of a log than the panel.
  const open = (beside: boolean) => onOpen!(path, beside, tail && 2000);
  return <>
    <div className="btns">
      {both ? <span className="seg">{mode(false, "보기", Eye)}{mode(true, "소스", Code2)}</span> : null}
      {kind === "html" && !source ? <button type="button" className={"btn" + (live ? " warn" : "")} aria-pressed={!!live} onClick={() => { if (live) setLive(null); else window.kd.liveKey(path).then(setLive); }}
        data-tip={live ? "스크립트와 외부 리소스를 다시 막습니다 · 허용하는 동안 페이지의 링크는 브라우저로 열리지 않습니다" : "이 파일의 스크립트와 외부 리소스를 막고 있습니다 · 누르면 격리된 프레임에서 허용"}>{live ? <ShieldCheck /> : <Play />}{live ? "스크립트 막기" : "스크립트 허용"}</button> : null}
      {onOpen ? <>
        <button type="button" className="btn" data-tip="터미널 탭 옆에 새 탭으로 열기" onClick={() => open(false)}><PanelTop />탭으로 열기</button>
        <button type="button" className="btn" data-tip="지금 보는 창의 오른쪽에 나란히 열기" onClick={() => open(true)}><Columns2 />옆에 열기</button>
      </> : null}
      <button type="button" className="btn" data-tip="기본 앱으로 열기" onClick={() => window.kd.openPath(path)}><ExternalLink />기본 앱</button>
    </div>
    {tail ? <Log path={path} tail={tail} /> : !kind || (source && both) ? <Code path={path} />
      : kind === "md" ? <Doc path={path} onLink={onLink} /> : kind === "table" ? <Table path={path} />
      : <Drawn path={path} kind={kind === "svg" ? "image" : kind} live={live} />}
  </>;
}
