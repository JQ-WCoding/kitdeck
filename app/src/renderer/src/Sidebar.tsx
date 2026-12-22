import type { AgentStatus, Project } from "../../shared/ipc";
import { Database, Folder, FolderPlus, Plus, X } from "lucide-react";
import { AgentIcon, agentIcons, Elapsed, IconButton, StateIcon } from "./icons";
import { KIND_LABEL, base, inside, type Kind, type Pane } from "./model";

type Props = {
  mac: boolean; projects: Project[]; panes: Record<string, Pane>; status: Record<string, AgentStatus>; focused: string | null; browse: string | null;
  onOpen: (cwd: string, kind: Kind) => void; onSelect: (paneId: string) => void; onBrowse: (p: Project) => void; onAdd: () => void; onRemove: (p: Project) => void; onDb: () => void;
};

export default function Sidebar({ mac, projects, panes, status, focused, browse, onOpen, onSelect, onBrowse, onAdd, onRemove, onDb }: Props) {
  const addTip = "프로젝트 추가 (" + (mac ? "⌘N" : "Ctrl+Shift+N") + ")";
  const all = Object.values(panes).filter((p) => p.kind !== "file");
  // A session belongs to the deepest project folder it is in, so it stays put after a cd into a subfolder.
  const owner = (cwd: string) => projects.filter((p) => inside(cwd, p.path)).sort((a, b) => b.path.length - a.path.length)[0]?.path;
  const under = (p: string) => all.filter((x) => owner(x.cwd) === p);
  const loose = all.filter((x) => !owner(x.cwd));
  const row = (x: Pane) => {
    const st = status[x.id];
    const state = st?.state ?? (x.kind === "shell" ? null : "idle");
    const detail = st?.agent || st?.skill;
    return (
      <button key={x.id} className={"session" + (x.id === focused ? " on" : "")} onClick={() => onSelect(x.id)} data-tip={KIND_LABEL[x.kind] + " · " + x.cwd}>
        <AgentIcon kind={x.kind} />
        <span className="what">{detail || (loose.includes(x) ? base(x.cwd) : KIND_LABEL[x.kind])}</span>
        {st && <Elapsed status={st} />}
        {state && <StateIcon state={state} since={st?.since} />}
      </button>
    );
  };
  return (
    <aside className="sidebar">
      <div className="side-top" />
      <div className="side-head"><span>프로젝트</span><IconButton icon={Plus} tip={addTip} onClick={onAdd} /></div>
      <div className="side-list">
        {projects.length === 0 ? <div className="empty"><FolderPlus data-tip={addTip} /><button className="btn" data-tip={addTip} onClick={onAdd}>프로젝트 폴더 추가</button></div> : null}
        {projects.map((p) => (
          <div key={p.path} className="project">
            <div className={"proj-row" + (p.path === browse ? " on" : "")}>
              <button type="button" className="proj-open" onClick={() => onBrowse(p)} data-tip={"파일 보기 · " + p.path}>
                <Folder aria-hidden />
                <span className="proj-name">{p.name}</span>
              </button>
              <span className="proj-acts">
                <IconButton icon={agentIcons.claude} onClick={() => onOpen(p.path, "claude")} tip="이 프로젝트에서 Claude Code 시작" />
                <IconButton icon={agentIcons.codex} onClick={() => onOpen(p.path, "codex")} tip="이 프로젝트에서 Codex 시작" />
                <IconButton icon={agentIcons.shell} onClick={() => onOpen(p.path, "shell")} tip="이 프로젝트에서 터미널 열기" />
                <IconButton icon={X} className="icon rm" onClick={() => onRemove(p)} tip="목록에서 빼기 (폴더는 그대로)" />
              </span>
            </div>
            {under(p.path).map(row)}
          </div>
        ))}
        {loose.length ? <div className="project"><div className="proj-row"><span className="proj-name dim">그 밖의 세션</span></div>{loose.map(row)}</div> : null}
      </div>
      <div className="side-foot"><button className="side-btn" onClick={onDb} data-tip={"DB 연결 (" + (mac ? "⇧⌘E" : "Ctrl+Shift+K") + ")"}><Database />DB 연결</button></div>
    </aside>
  );
}
