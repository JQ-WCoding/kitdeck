import { useCallback, useEffect, useState } from "react";
import { Check, CircleAlert, CircleCheck, Cylinder, Database, KeyRound, LoaderCircle, Lock, Minus, Pencil, Plug, Plus, Trash2, X } from "lucide-react";
import { agentIcons, IconButton } from "./icons";

// DB connections for agents, over `kitdeck db`: the CLI keeps the password in the OS keychain and registers
// a kitdeck-db-<name> MCP server in Claude Code and Codex. The password goes to the CLI on stdin only.
type Conn = { name: string; kind: "oracle" | "postgres"; host: string; port: number; database: string; user: string; write: boolean; ssl?: boolean;
  password_saved?: boolean; registered?: { claude?: boolean; codex?: boolean } };
type List = { connections: Conn[]; server: { installed: boolean; dir: string; node?: string | null }; store: string };
const blank = { name: "", kind: "oracle" as "oracle" | "postgres", host: "", port: "", database: "", user: "", password: "", write: false, ssl: false };

export default function DbScreen({ onClose, onSetup, onToast }: { onClose: () => void; onSetup: () => void; onToast: (t: string, l?: "ok" | "err") => void }) {
  const [list, setList] = useState<List | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<typeof blank | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [arm, setArm] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await window.kd.db.list();
    if (r.code !== 0) { setErr((r.stderr || r.stdout).trim() || "kitdeck db list 실패"); return; }
    try { setList(JSON.parse(r.stdout)); setErr(null); } catch { setErr("kitdeck db list: JSON 아님 (이 CLI에 db 명령이 없을 수 있습니다)"); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const test = async (name: string) => {
    setBusy("test:" + name);
    const r = await window.kd.db.test(name);
    let v: { ok?: boolean; version?: string; error?: string } = {};
    try { v = JSON.parse(r.stdout); } catch { v = { ok: false, error: (r.stderr || r.stdout).trim() }; }
    setTests((x) => ({ ...x, [name]: { ok: !!v.ok, text: v.ok ? "연결됨 · " + v.version : v.error || "실패" } }));
    setBusy(null);
  };
  const remove = async (name: string) => {
    if (arm !== name) { setArm(name); setTimeout(() => setArm((a) => (a === name ? null : a)), 4000); return; }
    setArm(null); setBusy("rm:" + name);
    const r = await window.kd.db.rm(name);
    onToast(r.code === 0 ? "연결 삭제: " + name + " (키체인 비밀번호와 Claude·Codex 등록도 지움)" : "삭제 실패: " + (r.stderr || r.stdout).trim(), r.code === 0 ? "ok" : "err");
    setBusy(null); load();
  };
  const add = async () => {
    if (!form) return;
    setBusy("add");
    const r = await window.kd.db.add({ name: form.name.trim(), kind: form.kind, host: form.host.trim(), port: form.port.trim() || (form.kind === "oracle" ? "1521" : "5432"),
      database: form.database.trim(), user: form.user.trim(), write: form.write, ssl: form.ssl && form.kind === "postgres" }, form.password);
    setBusy(null);
    if (r.code === 0) {
      let reg = "";
      try { const o = JSON.parse(r.stdout.trim().split("\n").pop() || "{}"); reg = Object.entries(o.registered || {}).map(([k, v]) => k + ": " + v).join(", "); } catch { /* shown without it */ }
      onToast("연결 추가: " + form.name + (reg ? " · " + reg : ""), "ok");
      setForm(null); load();
    } else onToast((r.stderr || r.stdout).trim().replace(/^kitdeck db: /, "") || "추가 실패", "err");
  };
  const set = (k: keyof typeof blank, v: string | boolean) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const valid = form && /^[a-z0-9_-]{1,32}$/.test(form.name) && form.host && form.database && form.user && form.password;

  return (
    <div className="popup-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog" role="dialog" aria-label="DB 연결">
        <div className="popup-bar"><Database aria-label="데이터베이스 연결 관리" /><b data-tip="에이전트가 사용할 데이터베이스 연결 관리">DB 연결</b><span className="dim">Claude Code · Codex용 연결은 이 컴퓨터에만 저장됩니다</span><IconButton icon={X} tip="DB 연결 창 닫기" onClick={onClose} /></div>
        <div className="dialog-body">
          {err ? <div className="box bad small">{err}</div> : null}
          {list && !list.server.installed ? <div className="box row"><span className="small" data-tip="Claude와 Codex가 데이터베이스에 접속할 때 사용하는 서버">DB MCP 서버가 설치되지 않았습니다 (Node 18.12+ 필요).</span><button className="btn primary" onClick={onSetup}>설치</button></div> : null}
          {list ? (list.connections.length ? (
            <div className="dbs">{list.connections.map((c) => (
              <div key={c.name} className="db">
                <div className="db-main">
                  <div className="db-title">
                    {c.kind === "oracle" ? <Cylinder className="oracle" aria-label="Oracle 데이터베이스" /> : <Database className="postgres" aria-label="PostgreSQL 데이터베이스" />}
                    <b>{c.name}</b><span className="small muted">{c.kind === "oracle" ? "Oracle" : "PostgreSQL"}</span>
                    {c.write ? <span className="chip warn" data-tip="쓰기 허용 · 에이전트가 데이터를 변경할 수 있습니다"><Pencil />쓰기 허용</span> : <span className="chip" data-tip="읽기 전용 · 데이터 조회만 허용합니다"><Lock />읽기 전용</span>}
                  </div>
                  <div className="mono small muted">{c.user}@{c.host}:{c.port}/{c.database}{c.ssl ? <span data-tip="TLS로 암호화된 연결"> · TLS</span> : null}</div>
                  <div className="db-meta small">
                    {c.password_saved === true ? <span role="img" aria-label="비밀번호 저장됨" data-tip="비밀번호 저장됨 · 운영체제 키체인에 보관"><KeyRound aria-hidden /></span>
                      : c.password_saved === false ? <span className="bad">비밀번호 없음</span> : null}
                    {(["claude", "codex"] as const).map((kind) => {
                      const Icon = agentIcons[kind];
                      const name = kind === "claude" ? "Claude" : "Codex";
                      const registered = c.registered?.[kind];
                      const tip = name + " DB 연결 " + (registered == null ? "등록 여부 알 수 없음" : registered ? "등록됨" : "미등록");
                      return <span key={kind} data-tip={tip}>
                        <Icon />{name}
                        {registered ? <Check className="ok" aria-label={tip} /> : <Minus aria-label={tip} />}
                      </span>;
                    })}
                  </div>
                  {tests[c.name] && <div className={"small " + (tests[c.name].ok ? "ok" : "bad")} data-tip={tests[c.name].ok ? "연결 시험 성공" : "연결 시험 실패"}>
                    {tests[c.name].ok ? <CircleCheck /> : <CircleAlert />} {tests[c.name].text}
                  </div>}
                </div>
                <div className="btns">
                  <button className="btn" data-tip={busy === "test:" + c.name ? "DB 연결 시험 중" : "DB 연결 시험"} disabled={!!busy} onClick={() => test(c.name)}>{busy === "test:" + c.name ? <><LoaderCircle />시험 중…</> : <><Plug />연결 시험</>}</button>
                  <button className="btn warn" data-tip={arm === c.name ? "다시 누르면 연결과 저장된 비밀번호, 에이전트 등록을 삭제합니다" : "DB 연결 삭제"} disabled={!!busy} onClick={() => remove(c.name)}><Trash2 />{arm === c.name ? "한 번 더 누르면 삭제" : "삭제"}</button>
                </div>
              </div>))}
            </div>
          ) : <div className="empty"><Database aria-label="저장된 DB 연결 없음" />아직 연결이 없습니다.</div>) : <div className="empty"><LoaderCircle aria-label="DB 연결 목록을 불러오는 중" />불러오는 중…</div>}
          {form ? (
            <div className="dbform">
              <div className="grid">
                <label>이름<input value={form.name} placeholder="예: wms-dev" onChange={(e) => set("name", e.target.value.toLowerCase())} /></label>
                <label>종류<select value={form.kind} onChange={(e) => set("kind", e.target.value)}><option value="oracle">Oracle (12c 이상)</option><option value="postgres">PostgreSQL</option></select></label>
                <label>호스트<input value={form.host} onChange={(e) => set("host", e.target.value)} /></label>
                <label>포트<input value={form.port} placeholder={form.kind === "oracle" ? "1521" : "5432"} onChange={(e) => set("port", e.target.value.replace(/\D/g, ""))} /></label>
                <label>{form.kind === "oracle" ? "서비스 이름" : "데이터베이스"}<input value={form.database} onChange={(e) => set("database", e.target.value)} /></label>
                <label>사용자<input value={form.user} autoComplete="off" onChange={(e) => set("user", e.target.value)} /></label>
                <label className="wide">비밀번호<input type="password" value={form.password} autoComplete="new-password" onChange={(e) => set("password", e.target.value)} /></label>
              </div>
              <label className="check" data-tip="데이터 추가·수정과 테이블 구조 변경 등을 허용합니다"><input type="checkbox" checked={form.write} onChange={(e) => set("write", e.target.checked)} /> 에이전트 쓰기 허용 (INSERT·UPDATE·DDL — 실행할 때마다 에이전트가 승인을 묻습니다)</label>
              {form.kind === "postgres" ? <label className="check" data-tip="TLS로 데이터베이스 연결 암호화"><input type="checkbox" checked={form.ssl} onChange={(e) => set("ssl", e.target.checked)} /> TLS 사용</label> : null}
              <div className="dim small">저장 전에 실제로 접속해 봅니다. 실패하면 아무것도 저장하지 않습니다. 비밀번호는 <span data-tip="운영체제에서 제공하는 비밀번호 보관함">OS 키체인</span>에만 들어갑니다.</div>
              <div className="btns"><button className="btn primary" disabled={!valid || busy === "add"} onClick={add}>{busy === "add" ? "접속 확인 중…" : "시험하고 저장"}</button><button className="btn" onClick={() => setForm(null)}>취소</button></div>
            </div>
          ) : <div className="btns"><button className="btn primary" data-tip="새 DB 연결 추가" onClick={() => setForm({ ...blank })}><Plus />연결 추가</button></div>}
          {list ? <div className="dim small mono">{list.store}</div> : null}
        </div>
      </div>
    </div>
  );
}
