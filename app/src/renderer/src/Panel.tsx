import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, Archive, BookOpen, Check, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleHelp,
  CircleMinus, FileText, FolderGit2, FolderTree, GitBranch, Inbox, ListChecks, LoaderCircle, PanelRight, Pencil,
  Play, Search, Server, Settings, Square, User, WandSparkles, type LucideIcon,
} from "lucide-react";
import { agentIcons, IconButton } from "./icons";
import * as M from "./devkit/model.js";
import type { Item, Plugin, Snap } from "./devkit/model.js";
import type { Project } from "../../shared/ipc";
import Files from "./Files";
import { inside } from "./model";
import { FileView, type OpenFile } from "./preview";
import Split, { type SplitAt } from "./Split";

// The devkit panel: what devkit knows about the focused terminal's repo (`kitdeck --json`), ported from the
// Herdr kitdeck mod. Setup and run-app actions run Claude Code in a popup terminal; skill commands are typed into
// the repo's Claude Code or Codex pane in that agent's notation.
type Props = {
  // browse: the project picked in the sidebar, shown on its files instead of the focused terminal's folder.
  cwd: string | null; browse: Project | null; platform: string;
  onPopup: (label: string, command: string, cwd: string) => void;
  onTypeAgent: (root: string, cmd: { claude: string; codex?: string | null }) => void;
  onOpenAgent: (cwd: string, kind: "claude" | "codex") => void;
  onOpenFile: (path: string, cwd: string, beside: boolean, tail?: number) => void;
  onToast: (text: string, level?: "ok" | "err") => void;
  onClose: () => void;
  split: SplitAt;
};
const col = (c?: string) => (c ? "var(--" + c + ")" : undefined);
const explanations: Record<string, string> = {
  "항상": "세션을 시작할 때 읽는 라우터 문서 (@ 가져오기는 Claude Code만 함께 읽음)", "필요 시": "필요할 때 링크를 따라 읽는 문서",
  "연결 없음": "라우터에서 연결되지 않아 읽지 못할 수 있는 문서", "직접 실행": "사용자가 직접 호출할 때만 실행하는 스킬",
  PASS: "통과", FAIL: "실패", PART: "일부만 확인됨", PARTIAL: "일부만 확인됨",
};
const explain = (label: string) => explanations[label] || label.replace(/\b(PASS|FAIL|PARTIAL|PART)\b/g, (v) => explanations[v]);
const Pill = ({ label, c }: { label: string; c: string }) => <span className="pill" data-tip={explain(label)} style={{ color: col(c), background: "color-mix(in srgb, " + col(c) + " 16%, transparent)" }}>{label}</span>;
const Verdict = ({ v }: { v?: string }) => v ? <Pill label={v === "PARTIAL" ? "PART" : v} c={M.VERD[v] || "dim"} /> : null;
const Chip = ({ children, c, tip }: { children: React.ReactNode; c?: string; tip?: string }) =>
  <span className="chip" data-tip={tip ?? (typeof children === "string" ? children : undefined)}
    role={tip ? "img" : undefined} aria-label={tip} style={c ? { color: col(c) } : undefined}>{children}</span>;
const Dot = ({ c, tip }: { c?: string; tip: string }) => <span className="kdot" data-tip={tip} style={{ background: col(c || "dim") }} />;
const ageTip = (age: string) => age === "방금" ? age : age + " 전";
const changesTip = (n: number | null) => n == null ? "워크트리 폴더 없음" : n ? "변경된 파일 " + n + "개" : "변경 없음";
const worktreeTip = (current: boolean) => current ? "현재 워크트리" : "다른 워크트리";
const runKind = (kind: string) => M.KIND[kind] || "실행 기록 · " + kind;

function overviewTip(it: Item) {
  if (it.group === "ov_runs") return it.t1.replace("👤", "· 사용자가 실행") + (it.side.verdict ? " · " + explain(it.side.verdict) : "");
  if (it.group === "ov_work") return explain(it.side.pill[0]) + " · 수정 " + ageTip(M.age(it.target.d.updated));
  if (it.group === "ov_look") return "확인 필요 · " + it.t2;
  return it.target.kind === "wt" ? worktreeTip(it.target.d.current) : "서버 실행 중";
}
const tabIcons: Record<string, LucideIcon> = {
  activity: Activity, "book-open": BookOpen, "wand-sparkles": WandSparkles,
  "list-checks": ListChecks, server: Server, settings: Settings, files: FolderTree,
};
// The app's own tab beside the ones it shares with the Herdr mod.
const TABS = [...M.TABS, ["files", "파일", "files", "프로젝트의 폴더와 파일"]];

export default function Panel({ cwd: paneCwd, browse, platform, onPopup, onTypeAgent, onOpenAgent, onOpenFile, onToast, onClose, split }: Props) {
  const cwd = browse?.path ?? paneCwd;
  const [snap, setSnap] = useState<Snap | null>(null);
  const [plugin, setPlugin] = useState<Plugin | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [repoTab, setTab] = useState("overview");
  // The tab while browsing: files on each click in the sidebar. The repo's own tab stays as it was for its terminals.
  const [browseTab, setBrowseTab] = useState("files");
  const tab = browse ? browseTab : repoTab;
  const [filter, setFilter] = useState("");
  const [sel, setSel] = useState<Record<string, string>>({});
  const [fold, setFold] = useState<Record<string, boolean>>({});
  const [arm, setArm] = useState<string | null>(null);
  const tabFor = useRef<Record<string, string>>({});
  const loadedFor = useRef<string | null>(null);
  const now = useRef(cwd);
  now.current = cwd;

  const load = useCallback(async (dir: string) => {
    const r = await window.kd.cli.snapshot(dir);
    if (now.current !== dir) return; // the panel moved on while this was read
    if (r.missing) { setMissing(true); return; }
    setMissing(false);
    if (!r.ok) { setErr(r.error || "kitdeck --json 실패"); return; }
    setErr(null);
    setSnap(r.data);
    const root = (r.data as Snap).repo.root;
    if (loadedFor.current !== root) {
      loadedFor.current = root;
      // A project opens on the tab last picked there, else Setup while it has gaps, else Overview.
      setTab(tabFor.current[root] || (M.setupGaps(r.data) ? "setup" : "overview"));
    }
  }, []);
  useEffect(() => { if (browse) setBrowseTab("files"); }, [browse]);
  // Files moved to the trash from the 파일 tab, heard here so the result shows whichever tab is open by then.
  useEffect(() => window.kd.onTrashed((gone, failed) => {
    const nfc = (p: string) => p.normalize("NFC");
    if (gone.length) onToast("휴지통으로 옮김: " + gone.length + "개", "ok");
    if (failed.length) onToast("휴지통으로 옮기지 못했습니다: " + failed.map((p) => nfc(M.base(p))).join(", "), "err");
    setSel((x) => Object.fromEntries(Object.entries(x).filter(([k, p]) => !k.endsWith("|files") || !gone.some((g) => inside(nfc(p), nfc(g))))));
  }), [onToast]);
  const loadPlugin = useCallback(() => window.kd.cli.plugin().then((p) => setPlugin(p as Plugin)), []);

  useEffect(() => { loadPlugin(); const t = setInterval(loadPlugin, 60000); return () => clearInterval(t); }, [loadPlugin]);
  useEffect(() => {
    if (!cwd) return;
    load(cwd);
    const t = setInterval(() => { if (!document.hidden) load(cwd); }, 4000);
    return () => clearInterval(t);
  }, [cwd, load]);

  const root: string = snap?.repo.root || cwd || "";
  // Files are those of the terminal's own checkout (repo.root is the main one, also from a worktree).
  const filesRoot = browse?.path ?? (snap && cwd && inside(cwd, snap.repo.checkout) ? snap.repo.checkout : cwd);
  const its = useMemo(() => snap ? M.items(snap, plugin, tab, { fold, filter }) : [], [snap, plugin, tab, fold, filter]);
  const selKey = sel[root + "|" + tab];
  const cur: Item | undefined = its.find((i) => i.key === selKey && !i.hidden) || its.find((i) => !i.hidden);
  const target: Item | undefined = cur && cur.kind === "ov" ? cur.target : cur;

  const pick = (t: string) => { if (browse) { setBrowseTab(t); return; } setTab(t); tabFor.current[root] = t; };
  const armOr = (id: string, fn: () => void) => {
    if (arm !== id) { setArm(id); setTimeout(() => setArm((a) => (a === id ? null : a)), 4000); return; }
    setArm(null); fn();
  };
  const cli = async (args: string[], okText: (out: string) => string, failText: string) => {
    const r = await window.kd.cli.run(["-C", root, ...args]);
    onToast(r.code === 0 ? okText(r.stdout.trim()) : failText + ": " + (r.stderr || r.stdout).split("\n")[0], r.code === 0 ? "ok" : "err");
    if (cwd) load(cwd);
  };
  const archive = (ids: string[]) => cli(ids.flatMap((id) => ["--archive", id]), () => "보관함으로 옮김: " + ids.length, "보관 실패");
  const purge = () => cli(["--purge-archive"], (o) => "보관함 비움: " + o, "보관함 비우기 실패");
  // A file tab keeps the folder this panel shows, so the panel stays as it is when the tab opens.
  const openFile: OpenFile = (path, beside, tail) => { if (cwd) onOpenFile(path, cwd, beside, tail); };
  const act = (cmd: string) => onPopup(cmd, "claude '" + cmd + "'", root);
  const devkit = (need: "install" | "update") => {
    onPopup("devkit " + (need === "install" ? "설치" : "업데이트"), M.DEVKIT_CMD[need].join(platform === "win32" ? "; " : " && "), root);
    onToast("설치가 끝나면 열린 Claude Code 세션을 다시 시작하세요. Codex는 codex plugin add devkit@devkit 으로 따로 설치합니다");
  };

  const close = <IconButton icon={PanelRight} tip={"devkit 패널 닫기 (" + (platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B") + ")"} onClick={onClose} />;
  if (missing) return <aside className="panel"><div className="panel-top"><b>devkit</b>{close}</div><div className="empty" data-tip="kitdeck 명령줄 도구를 찾지 못했습니다"><CircleAlert />kitdeck CLI를 찾지 못했습니다. install.sh 로 설치하세요.</div></aside>;

  const s = snap;
  const [done, total] = s ? M.setupScore(s, plugin) : [0, 0];
  const recent = s ? s.tasks.filter((x: unknown) => M.daysAgo(x) <= M.RECENT_DAYS).length : 0;
  const running = s ? s.services.filter((v: { up: boolean }) => v.up).length : 0;
  const counts: Record<string, string | number> = s ? {
    overview: M.items(s, plugin, "overview", { fold }).filter((i) => i.group === "ov_look").length || "",
    rules: s.rules.filter((d: { group: string }) => d.group !== "skill").length,
    skills: (plugin ? plugin.skills.length - M.HIDDEN_SKILLS.length : 0) + s.rules.filter((d: { group: string }) => d.group === "skill").length,
    tasks: recent || "",
    run: running || "",
    setup: done + "/" + total,
  } : {};

  // Overview keys repeat when one task has several runs, so rows are keyed by position too.
  const row = (it: Item, n: number) => {
    const d = it.d;
    const on = cur && it.key === cur.key;
    let body: React.ReactNode = null;
    if (it.kind === "ov") {
      const tip = overviewTip(it);
      const side = Array.isArray(it.side) ? <span data-tip={it.target.kind === "wt" ? changesTip(it.target.d.changes) : "서버 포트 " + it.target.d.port} style={{ color: col(it.side[1]) }}>{it.side[0]}</span>
        : it.side?.pill ? <Pill label={it.side.pill[0]} c={it.side.pill[1]} />
        : it.side?.age ? <><Verdict v={it.side.verdict} /><span className="dim small" data-tip={"실행 완료 · " + ageTip(it.side.age)}>{it.side.age}</span></> : null;
      body = <><Dot c={it.dot} tip={tip} /><Lines a={it.t1} b={it.t2} tip={tip} /><span className="side">{side}<IconButton icon={ChevronRight} className="jump" tip="해당 탭에서 보기" onClick={(e) => { e.stopPropagation(); setSel((x) => ({ ...x, [root + "|" + it.tab]: it.target.key })); pick(it.tab); }} /></span></>;
    } else if (it.kind === "task") {
      const p = M.taskLine(d);
      body = <><Dot c={p[1]} tip={explain(p[0])} /><Lines tip={explain(p[0])} a={d.title || d.id} b={p[0] + (d.remaining_count ? " · 남은 확인 " + d.remaining_count : "")} />
        <span className="side">
          {d.open_questions ? <span style={{ color: col("ansi3") }} className="questions small" role="img" aria-label={"확인이 필요한 질문 " + d.open_questions + "건"}><CircleHelp aria-hidden />{d.open_questions}</span> : null}
          {d.edited_after_approval ? <Pencil style={{ color: col("ansi5") }} aria-label="승인 후 수정됨" /> : null}
          <span className="dim small" data-tip={"마지막 수정 · " + ageTip(M.age(d.updated))}>{M.age(d.updated)}</span>
        </span></>;
    } else if (it.kind === "doc") {
      const r = it.r, folded = !!fold["d|" + d.path];
      const mode = ({ always: ["항상", "accent"], demand: ["필요 시", "ansi6"], none: ["연결 없음", "ansi3"] } as Record<string, [string, string]>)[r.mode];
      const rel = d.path.startsWith(root + "/") ? d.path.slice(root.length + 1) : d.path;
      body = <><span style={{ width: r.depth * 14, flex: "none" }} />
        {r.kids && !filter ? <IconButton className="fold" tip={folded ? "하위 문서 펼치기" : "하위 문서 접기"} aria-expanded={!folded} icon={folded ? ChevronRight : ChevronDown} onClick={(e) => { e.stopPropagation(); setFold((f) => ({ ...f, ["d|" + d.path]: !folded })); }} /> : <span className="fold" />}
        <Dot c={M.DOCCOLOR[d.group] || "dim"} tip={"문서 종류 · " + (M.GROUP[d.group] || d.group)} />
        <span className="lines"><span className="l1">{d.title || d.name} {mode ? <Pill label={mode[0]} c={mode[1]} /> : null}{d.group === "agent" ? <span className="dim small"> 에이전트</span> : null}{folded ? <span className="dim small" data-tip={"접힌 하위 문서 " + r.desc + "개"}> +{r.desc}</span> : null}</span>
          <span className="l2" data-tip={"문서 경로 · " + d.path}>{rel + (d.summary ? " · " + d.summary : "")}</span></span>
        <span className="side dim small" data-tip={"링크한 문서 " + d.links.length + "개"}>{d.links.length ? d.links.length + " →" : ""}</span></>;
    } else if (it.kind === "skill") {
      body = <>{it.proj ? <FileText className="muted" aria-label="프로젝트 스킬" /> : <WandSparkles className="muted" aria-label="devkit 스킬" />}<span className="lines"><span className="l1 mono" data-tip={"스킬 명령 · Claude Code " + it.cmd + (it.codex ? " · Codex " + it.codex : " (Claude Code 전용)")}>{it.cmd}{it.codex ? <span className="dim"> · {it.codex}</span> : null} {d.user_only ? <Pill label="직접 실행" c="ansi3" /> : null}</span><span className="l2">{d.description || ""}</span></span></>;
    } else if (it.kind === "wt") {
      const ch = d.changes == null ? ["폴더 없음", "ansi1"] : d.changes ? ["±" + d.changes, "ansi3"] : [<Check aria-label="변경 없음" />, "ansi2"] as const;
      const sv = M.svcSum(it.svcs);
      body = <><Dot c={d.current ? "ansi5" : "border"} tip={worktreeTip(d.current)} /><Lines tip={"워크트리 · " + d.path + " · 커밋 " + d.head + " · " + sv} a={M.base(d.path) + (it.main ? "  · 원래 저장소" : "")} b={(d.branch || "") + " · " + d.head + " · " + sv} /><span className="side small" data-tip={changesTip(d.changes)} style={{ color: col(ch[1]) }}>{ch[0]}</span></>;
    } else if (it.kind === "svc") {
      const [label, c, note] = M.svcLine(d);
      body = <><span style={{ width: it.sub ? 16 : 0, flex: "none" }} /><Dot c={c} tip={label} /><Lines a={it.sub ? d.name : d.instance + "/" + d.name} b={note} tip={note || label} />
        <span className="side"><Pill label={label} c={c} />{d.port ? <span className="small mono" data-tip={(d.up ? "실행 중인 포트 " : "지정 포트 ") + d.port} style={{ color: col(d.up ? c : "dim") }}>:{d.port}</span> : null}</span></>;
    } else if (it.kind === "chk") {
      const need = M.required(d);
      body = <><span style={{ width: 14, color: col(d.ok ? "ansi2" : need ? "ansi3" : "dim") }}>{d.ok ? <CircleCheck aria-label="세팅 완료" /> : need ? <CircleAlert aria-label="필수 세팅 누락" /> : <CircleMinus aria-label="아직 사용하지 않는 선택 세팅" />}</span><span className="lines"><span className="l1" style={{ color: need || d.ok ? undefined : "var(--muted)" }}>{(M.CHECK[d.id] || [d.id])[0]}</span></span><span className="side dim small" data-tip={d.detail ? "세팅 상세 · " + d.detail : undefined}>{d.detail || ""}</span></>;
    } else if (it.kind === "run") {
      body = <><Dot c="dim" tip={runKind(d.kind)} /><span className="lines"><span className="l1" data-tip={runKind(d.kind)}>{d.kind}</span></span><span className="side"><Verdict v={d.verdict} /><span className="dim small" data-tip={"실행 완료 · " + d.finished_at}>{M.when(d.finished_at)}</span></span></>;
    }
    return <div key={it.key + "#" + n} className={"krow" + (on ? " on" : "")} onClick={() => setSel((x) => ({ ...x, [root + "|" + tab]: it.key }))}>{body}</div>;
  };

  const list: React.ReactNode[] = [];
  let lastGroup = "";
  its.forEach((it) => {
    if (it.hidden) return;
    if (it.group !== lastGroup) { lastGroup = it.group; list.push(<div key={"g:" + it.group + list.length} className="kgroup">{M.GROUP[it.group] || it.group}</div>); }
    list.push(row(it, list.length));
  });

  return (
    <aside className="panel">
      <div className="panel-top">
        <div className="ptitle"><span className="dim">devkit /</span> <b>{root ? M.base(root) : "—"}</b></div>
        {close}
      </div>
      <div className="ppath mono" data-tip={root || undefined}>{root || "터미널을 하나 선택하세요"}</div>
      {s ? (
        <div className="chips">
          {s.repo.branch ? <Chip tip={"브랜치 " + s.repo.branch}><GitBranch aria-hidden /><span className="branch mono">{s.repo.branch}</span></Chip> : null}
          <Chip tip={"워크트리 " + s.worktrees.length + "개"}><FolderGit2 aria-hidden />{s.worktrees.length}</Chip>
          {!s.repo.devkit ? <Chip c="ansi3">.devkit 없음</Chip> : null}
        </div>
      ) : null}
      {err ? <div className="pad bad small">{err}</div> : null}
      <div className="ktabs">
        {TABS.map(([id, label, icon, tip]) => {
          const Icon = tabIcons[icon];
          const count = counts[id];
          const unit = id === "setup" ? " 완료" : id === "run" ? "개 실행 중" : id === "overview" ? "건 확인 필요" : id === "tasks" ? "건" : "개";
          const description = label + " · " + (count !== "" && count != null ? count + unit : tip);
          return <button key={id} className={"ktab" + (tab === id ? " on" : "")} data-tip={description} aria-label={label}
            aria-pressed={tab === id} aria-description={tip + (count !== "" && count != null ? " · " + count : "")} onClick={() => pick(id)}>
            <Icon aria-hidden /><span className="ktab-label">{label}</span>
            {count ? <span className="badge">{count}</span> : null}
          </button>;
        })}
      </div>
      <div className="ktools">
        <label className="filter"><Search aria-label="목록 필터" /><input className="kfilter" aria-label="목록 필터" placeholder={tab === "files" ? "파일 이름으로 찾기" : "필터"} value={filter} onChange={(e) => setFilter(e.target.value)} /></label>
        {s && tab === "tasks" ? (() => {
          const old = s.tasks.filter(M.isOld);
          return <>
            <div className="muted small" data-tip={"최근 7일 작업 " + recent + "건 · 전체 " + s.tasks.length + "건 · 보관함 " + (s.archived || 0) + "건"}>최근 7일 {recent} · 전체 {s.tasks.length} · 보관함 {s.archived || 0}</div>
            {old.length || s.archived ? <div className="btns">
              {old.length ? <button className="btn warn" onClick={() => armOr("old", () => archive(old.map((x: { id: string }) => x.id)))}>{arm === "old" ? "한 번 더 누르면 보관: " + old.length : "14일 넘은 기록 보관 " + old.length}</button> : null}
              {s.archived ? <button className="btn warn" onClick={() => armOr("purge", purge)}>{arm === "purge" ? "한 번 더 누르면 영구 삭제: " + s.archived : "보관함 비우기 " + s.archived}</button> : null}
            </div> : null}
          </>;
        })() : null}
        {s && tab === "setup" ? (() => {
          const need = M.devkitNeed(plugin);
          return need && plugin !== undefined
            ? <div className="btns"><button className="btn primary" data-tip="Claude Code용 devkit 플러그인" onClick={() => devkit(need)}>{need === "install" ? "devkit 설치" : "devkit 업데이트"}</button></div>
            : <div className="btns"><button className="btn" data-tip="Claude Code에서 /devkit:setup 실행" onClick={() => act("/devkit:setup")}>{M.setupGaps(s, plugin) ? "빠진 세팅 채우기" : "세팅 다시 보기"}</button></div>;
        })() : null}
        {s && tab === "run" ? (() => {
          const up = M.canStop(s);
          return <div className="btns"><button className="btn" data-tip={"Claude Code에서 /devkit:run-app " + (up ? "down" : "up") + " 실행"} onClick={() => act(up ? "/devkit:run-app down" : "/devkit:run-app up")}>{up ? <Square /> : <Play />}{up ? "앱 멈추기" : "앱 띄우기"}</button></div>;
        })() : null}
        {tab === "rules" ? <div className="dim small legend"><Pill label="항상" c="accent" /> 처음에 읽음 <Pill label="필요 시" c="ansi6" /> 링크를 따라 읽음 <Pill label="연결 없음" c="ansi3" /> 안 읽힐 수 있음</div> : null}
      </div>
      {tab === "files" ? (filesRoot ? <Files root={filesRoot} filter={filter} open={fold} sel={sel[filesRoot + "|files"]} platform={platform}
        onToggle={(d) => setFold((f) => ({ ...f, [d]: !f[d] }))} onSelect={(f) => setSel((x) => ({ ...x, [filesRoot + "|files"]: f }))} onOpen={openFile} split={split} /> : null) :
      <Split {...split} list={s ? (list.length ? list : <div className="empty"><Inbox aria-label={filter ? "검색 결과 없음" : "표시할 항목 없음"} />{filter ? "필터와 일치하는 항목이 없습니다" : "표시할 항목이 없습니다"}</div>) : <div className="empty"><LoaderCircle aria-label="목록을 불러오는 중" />불러오는 중…</div>}>
        {target ? <Preview it={target} snap={s} root={root} plugin={plugin} arm={arm} armOr={armOr} archive={archive}
          onTypeAgent={onTypeAgent} onOpenAgent={onOpenAgent} onOpenFile={openFile} jumpDoc={(p) => { setSel((x) => ({ ...x, [root + "|rules"]: "d:" + p })); pick("rules"); }} /> : null}</Split>}
    </aside>
  );
}

function Lines({ a, b, tip }: { a: string; b?: string; tip?: string }) {
  return <span className="lines" data-tip={tip}><span className="l1">{a}</span>{b ? <span className="l2">{b}</span> : null}</span>;
}

type PrevProps = {
  it: Item; snap: Snap; root: string; plugin: Plugin | undefined;
  arm: string | null; armOr: (id: string, fn: () => void) => void; archive: (ids: string[]) => void;
  onTypeAgent: Props["onTypeAgent"]; onOpenAgent: (cwd: string, kind: "claude" | "codex") => void; onOpenFile: OpenFile; jumpDoc: (p: string) => void;
};
function Preview({ it, snap, root, plugin, arm, armOr, archive, onTypeAgent, onOpenAgent, onOpenFile, jumpDoc }: PrevProps) {
  const d = it.d;
  const Loc = ({ p }: { p: string }) => <div className="loc mono">{p}</div>;
  const fields: Record<string, string> = { branch: "브랜치", HEAD: "현재 커밋", mode: "실행 방식", port: "지금 실행 중인 포트", "지정 포트": ".devkit/runtime.json 에 적힌 포트 (worktree는 run-app이 정한 포트)", pid: "프로세스 ID", open: "접속 위치", commit: "실행한 커밋" };
  const Kv = ({ pairs }: { pairs: [string, unknown][] }) => <div className="kv">{pairs.map(([k, v]) => <div key={k} data-tip={fields[k]}><span>{k}</span><span>{v == null ? "-" : String(v)}</span></div>)}</div>;
  if (it.kind === "task") {
    const p = M.taskLine(d);
    const runs = d.runs.slice().sort((a: { finished_at?: string }, b: { finished_at?: string }) => (b.finished_at || "").localeCompare(a.finished_at || ""));
    return <div className="prev">
      <h3>{d.title || d.id}</h3>
      <div className="chips"><Pill label={p[0]} c={p[1]} />{d.approved ? <Chip tip="승인된 분석 문서가 있습니다">승인본 있음</Chip> : null}{d.edited_after_approval ? <Chip c="ansi5" tip="승인 후 분석 문서가 수정되었습니다"><Pencil />승인 후 수정됨</Chip> : null}{d.open_questions ? <Chip c="ansi3" tip={"확인이 필요한 질문 " + d.open_questions + "건"}>확인 필요 {d.open_questions}</Chip> : null}<Chip tip={"마지막 수정 · " + ageTip(M.age(d.updated))}>{M.age(d.updated)}</Chip></div>
      <Loc p={d.path} />
      {d.remaining?.length ? <div className="box"><div className="dim small">남은 확인</div>{d.remaining.map((r: { name: string; result: string; detail?: string }, i: number) => <div key={i} className="small" data-tip={r.result ? "확인 결과 · " + explain(r.result) : undefined}>{r.name}  {r.result}{r.detail ? " — " + r.detail : ""}</div>)}</div> : null}
      <div className="btns"><button className="btn warn" data-tip={arm === d.id ? "다시 누르면 작업 기록을 보관합니다" : "작업 기록 보관"} onClick={() => armOr(d.id, () => archive([d.id]))}><Archive />{arm === d.id ? "한 번 더 누르면 보관" : "보관"}</button><span className="dim small">.devkit/archive 로 옮김</span></div>
      {runs.length ? <div className="runs">{runs.map((r: { kind: string; verdict?: string; branch?: string; commit?: string; finished_at?: string; by?: string; summary?: string; known?: boolean }, i: number) => (
        <div key={i} className="runrow"><span className="rk" data-tip={"실행 종류 · " + runKind(r.kind)}>{M.KIND[r.kind] || r.kind}</span><span className="rv"><Verdict v={r.verdict} /></span>
          <span className="rc dim small" data-tip={["브랜치 " + (r.branch || "미상"), "커밋 " + (r.commit || "미상"), M.when(r.finished_at)].filter(Boolean).join(" · ")}>{(r.branch || "") + " " + (r.commit || "")}<br />{M.when(r.finished_at)}</span>
          <span className="rs small">{r.by === "user" && <User aria-label="사용자가 실행한 기록" />}{(r.summary || "") + (r.known ? "" : " (devkit 기록 아님)")}</span></div>))}</div> : null}
      {d.doc ? <><div className="dim small">{M.base(d.doc)}</div><FileView key={d.doc} path={d.doc} onOpen={onOpenFile} /></> : null}
    </div>;
  }
  if (it.kind === "doc") {
    const all = snap.rules as { path: string; title?: string; name: string; links: string[]; imports?: string[] }[];
    const back = all.filter((x) => x.links.includes(d.path) || (x.imports || []).includes(d.path));
    const byPath = (ps: string[]) => ps.map((p) => all.find((y) => y.path === p)).filter((x): x is (typeof all)[number] => !!x);
    const rel = (label: string, list: typeof all) => list.length ? <div><div className="dim small">{label}</div><div className="chips">{list.map((x) => <button key={x.path} className="chip link" data-tip={"연결된 문서 열기 · " + x.path} onClick={() => jumpDoc(x.path)}>{x.title || x.name}</button>)}</div></div> : null;
    return <div className="prev">
      <h3>{d.title || d.name}</h3>
      <div className="chips"><Chip tip={"문서 종류 · " + (M.GROUP[d.group] || d.group)} c={M.DOCCOLOR[d.group] || "dim"}>{M.GROUP[d.group] || d.group}</Chip>{!back.length && d.group !== "router" ? <Chip c="ansi3">연결하는 문서 없음</Chip> : null}</div>
      <Loc p={d.path} />
      {rel("여기를 연결한 문서", back)}{rel("@ 가져오기 (Claude Code가 함께 읽음)", byPath(d.imports || []))}{rel("링크 (필요할 때 따라 읽음)", byPath(d.links))}
      <FileView key={d.path} path={d.path} onOpen={onOpenFile} />
    </div>;
  }
  if (it.kind === "wt") return <div className="prev">
    <h3>{M.base(d.path)} {d.current ? <Chip tip="현재 터미널의 워크트리">현재 위치</Chip> : null}</h3><Loc p={d.path} />
    <Kv pairs={[["branch", d.branch || "-"], ["HEAD", d.head], ["변경", d.changes == null ? "폴더 없음 (git worktree prune)" : d.changes]]} />
    {d.changes != null ? <div className="btns"><button className="btn primary" data-tip="이 워크트리에서 Claude Code 시작" onClick={() => onOpenAgent(d.path, "claude")}><agentIcons.claude />Claude</button><button className="btn" data-tip="이 워크트리에서 Codex 시작" onClick={() => onOpenAgent(d.path, "codex")}><agentIcons.codex />Codex</button></div> : null}
  </div>;
  if (it.kind === "svc") return <div className="prev">
    <h3>{d.instance}/{d.name}</h3><div className="chips"><Pill label={M.svcLine(d)[0]} c={M.svcLine(d)[1]} />{M.svcLine(d)[2] ? <Chip>{M.svcLine(d)[2]}</Chip> : null}</div>
    {d.external ? <div className="dim small">run-app이 아니라 터미널·IDE 등에서 직접 띄운 서버입니다. 로그는 띄운 곳에서 보고, 멈출 때도 그곳에서 멈춥니다.</div> : null}
    <Kv pairs={[["mode", d.mode], ["지정 포트", d.want], ["port", d.up ? d.port : null], ["pid", d.pid], ["open", d.open], ["commit", d.commit], ["시작", d.started_at]]} />
    {d.log ? <><Loc p={d.log} /><FileView key={d.log} path={d.log} tail={300} onOpen={onOpenFile} /></> : null}
  </div>;
  if (it.kind === "skill") return <div className="prev">
    <h3 className="mono">{it.cmd}{it.codex ? <span className="dim" data-tip="Codex에서 부르는 표기"> · {it.codex}</span> : null}</h3>
    <div className="chips"><Chip tip={it.proj ? "이 프로젝트에서 제공하는 스킬" : "devkit 스킬 · 버전 " + (plugin?.version || "미상")}>{it.proj ? "프로젝트 스킬" : "devkit " + (plugin ? plugin.version : "")}</Chip>{d.user_only ? <Chip c="ansi3">직접 호출할 때만</Chip> : null}</div>
    <div className="muted">{d.description || ""}</div>
    <div className="box row"><button className="btn primary" data-tip={it.codex ? "이 저장소의 Claude Code · Codex 세션에 스킬 명령 입력 (Enter 없이)" : "이 저장소의 Claude Code 세션에 스킬 명령 입력 (Enter 없이) — .claude/skills 스킬은 Codex가 읽지 않습니다"} onClick={() => onTypeAgent(root, { claude: it.cmd + " ", codex: it.codex ? it.codex + " " : null })}>세션에 입력</button>
      <div className="small">{d.hint ? <div className="mono">{it.cmd} {d.hint}</div> : null}<div className="dim">인자를 붙이고 Enter는 직접 누릅니다.</div></div></div>
    {d.path ? <><Loc p={d.path} /><FileView key={d.path} path={d.path} onOpen={onOpenFile} /></> : null}
  </div>;
  if (it.kind === "chk") {
    const c = M.CHECK[d.id] || [d.id, ""];
    return <div className="prev">
      <h3>{c[0]}</h3>
      <div className="chips"><Chip tip={d.ok ? "세팅 완료" : M.required(d) ? "필수 세팅 누락" : "아직 사용하지 않는 선택 세팅"} c={d.ok ? "ansi2" : M.required(d) ? "ansi3" : "dim"}>{d.ok ? "있음" : M.required(d) ? "빠짐" : "아직 안 씀"}</Chip>{d.detail ? <Chip tip={"세팅 상세 · " + d.detail}>{d.detail}</Chip> : null}</div>
      {d.path ? <Loc p={d.path} /> : null}
      <div className="box muted small">{(d.ok || !M.required(d) ? "" : "세팅하려면 → ") + c[1]}</div>
    </div>;
  }
  if (it.kind === "run") return <div className="prev"><h3 data-tip={runKind(d.kind)}>{d.kind} <Verdict v={d.verdict} /></h3><Loc p={d.path} /><FileView key={d.path} path={d.path} onOpen={onOpenFile} /></div>;
  return null;
}
