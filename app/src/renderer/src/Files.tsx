import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, CircleAlert, FileText, Folder, FolderOpen, Inbox, LoaderCircle } from "lucide-react";
import type { FileEntry, FileList } from "../../shared/ipc";
import { base, inside } from "./model";
import { FileView, type OpenFile } from "./preview";
import Split, { type SplitAt } from "./Split";

// The panel's 파일 tab: the project's folders as a tree, each read when it is opened, over the selected file.
// With a filter, the files anywhere in the project whose name or path has it.
// ⌘/Ctrl+click and Shift+click select several rows, to move them to the trash together.
type Props = {
  root: string; filter: string; open: Record<string, boolean>; sel?: string; platform: string;
  onToggle: (dir: string) => void; onSelect: (file: string) => void; onOpen: OpenFile; split: SplitAt;
};

export default function Files({ root, filter, open, sel, platform, onToggle, onSelect, onOpen, split }: Props) {
  const [lists, setLists] = useState<Record<string, FileList | null>>({});
  const [found, setFound] = useState<{ root: string; q: string; list: FileList } | null>(null);
  // The selected rows; null while it is just the previewed file.
  const [marks, setMarks] = useState<string[] | null>(null);
  const [again, setAgain] = useState(0);
  const anchor = useRef<string | undefined>(undefined);
  const q = filter.trim();
  // What is inside a selected folder goes with it, so it shows as selected too.
  const marked = (p: string) => (marks ? marks.some((m) => inside(p, m)) : p === sel);
  // The rows on screen, in order. Only these are ever deleted, not one selected and then folded or filtered away.
  const rows: string[] = [];
  const picked = () => rows.filter(marked);

  // The folders on screen, read again every 3 s: agents add and remove files while the tree is open.
  useEffect(() => {
    let on = true;
    const read = async () => {
      const next: Record<string, FileList | null> = {};
      const one = async (dir: string): Promise<void> => {
        const l = next[dir] = await window.kd.listDir(dir);
        await Promise.all((l?.items ?? []).filter((e) => e.dir && open[e.path]).map((e) => one(e.path)));
      };
      await one(root);
      if (on) setLists((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    };
    read();
    const t = setInterval(() => { if (!document.hidden) read(); }, 3000);
    return () => { on = false; clearInterval(t); };
  }, [root, open, again]);

  useEffect(() => {
    if (!q) return;
    let on = true;
    const t = setTimeout(() => window.kd.findFiles(root, q).then((list) => { if (on) setFound({ root, q, list }); }), 200);
    return () => { on = false; clearTimeout(t); };
  }, [root, q, again]);

  useEffect(() => { setMarks(null); anchor.current = undefined; }, [root]);
  useEffect(() => window.kd.onTrashed((gone, failed) => {
    setMarks((cur) => (failed.length ? failed : cur && cur.filter((p) => !gone.some((g) => inside(p, g)))));
    setAgain((n) => n + 1);
  }), []);

  const click = (ev: React.MouseEvent, e: FileEntry) => {
    const from = rows.indexOf(anchor.current ?? sel ?? ""), to = rows.indexOf(e.path);
    if (ev.shiftKey && from >= 0) { setMarks(rows.slice(Math.min(from, to), Math.max(from, to) + 1)); return; }
    anchor.current = e.path;
    if (ev.metaKey || ev.ctrlKey) { const cur = picked(); setMarks(cur.includes(e.path) ? cur.filter((p) => !inside(p, e.path) && !inside(e.path, p)) : [...cur, e.path]); return; }
    // Opening a folder selects nothing: the delete key must take neither the previewed file nor the whole folder.
    if (e.dir) { setMarks([]); onToggle(e.path); } else { setMarks(null); onSelect(e.path); }
  };
  const menu = (ev: React.MouseEvent, e: FileEntry) => {
    ev.preventDefault();
    if (marked(e.path)) { window.kd.fileMenu(root, picked()); return; }
    anchor.current = e.path;
    setMarks([e.path]); window.kd.fileMenu(root, [e.path]);
  };
  const key = (ev: React.KeyboardEvent) => {
    if (ev.key === "Escape") setMarks(null);
    if (platform === "darwin" ? !(ev.metaKey && ev.key === "Backspace") : ev.key !== "Delete") return;
    ev.preventDefault();
    const paths = picked();
    if (paths.length) window.kd.trashFiles(root, paths);
  };

  const row = (e: FileEntry, depth: number, where?: string) => {
    const shown = e.dir && open[e.path], Icon = e.dir ? (shown ? FolderOpen : Folder) : FileText;
    rows.push(e.path);
    return <button key={e.path} type="button" className={"krow frow" + (marked(e.path) ? " on" : "")} style={{ paddingLeft: 8 + depth * 14 }} data-tip={e.path + (e.dir ? "" : " · 더블클릭하면 탭으로 열기")}
      aria-expanded={e.dir ? !!shown : undefined} onClick={(ev) => click(ev, e)}
      onDoubleClick={e.dir ? undefined : (ev) => { if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey) onOpen(e.path, false); }} onContextMenu={(ev) => menu(ev, e)}>
      <span className="twist">{e.dir ? (shown ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />) : null}</span>
      <Icon className={e.dir ? "folder" : "muted"} aria-hidden />
      <span className="l1">{where == null ? e.name : base(e.name)}</span>
      {where ? <span className="l2">{where}</span> : null}
    </button>;
  };
  const note = (key: string, depth: number, text: string) => <div key={key} className="dim small fnote" style={{ paddingLeft: 30 + depth * 14 }}>{text}</div>;
  const tree = (dir: string, depth: number): React.ReactNode[] => {
    const l = lists[dir];
    if (l === undefined) return [];
    if (!l) return [note(dir + "#", depth, "폴더를 읽을 수 없습니다")];
    if (!l.items.length) return [note(dir + "#", depth, "빈 폴더")];
    return [...l.items.flatMap((e) => [row(e, depth), ...(e.dir && open[e.path] ? tree(e.path, depth + 1) : [])]),
      ...(l.more ? [note(dir + "#", depth, "외 " + l.more + "개는 표시하지 않습니다")] : [])];
  };

  const loading = <div className="empty"><LoaderCircle aria-label="파일을 불러오는 중" />불러오는 중…</div>;
  let list: React.ReactNode;
  if (!q) list = root in lists ? tree(root, 0) : loading;
  else if (found?.root !== root || found.q !== q) list = loading;
  else {
    const { items, more, partial } = found.list;
    list = <>
      {partial ? <div className="warn small fnote"><CircleAlert aria-hidden /> 폴더가 커서 일부만 찾았습니다</div> : null}
      {items.length ? items.map((e) => row(e, 0, e.name.split("/").slice(0, -1).join("/")))
        : <div className="empty"><Inbox aria-label="검색 결과 없음" />이름이 일치하는 파일이 없습니다. Git에서 제외된 파일은 찾지 않습니다</div>}
      {more ? note("more", 0, "외 " + more + "개 — 이름을 더 입력해 좁히세요") : null}
    </>;
  }

  // The preview's place is kept while no file is picked: a list that shrank on the first click would move the row away
  // from the second click of a double click.
  return <Split {...split} list={<div className="files" onKeyDown={key}>{list}</div>}>{sel ? <div className="prev">
    <h3>{base(sel).normalize("NFC")}</h3>
    <div className="loc mono">{sel.normalize("NFC")}</div>
    <FileView key={sel} path={sel} onOpen={onOpen} />
  </div> : <div className="empty"><FileText aria-hidden />파일을 선택하면 여기에서 미리 봅니다</div>}</Split>;
}
