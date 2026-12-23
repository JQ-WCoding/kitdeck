import type { AgentStatus, LimitWindow, Limits } from "../../shared/ipc";
import { Gauge, RotateCw } from "lucide-react";
import { AgentIcon, agentIcons, Elapsed, Meter, StateIcon } from "./icons";
import { ago, span, winLabel, type Pane } from "./model";

function duration(value: string) {
  return value.replace(/d/gi, "일 ").replace(/h/gi, "시간 ").replace(/m/g, "분").trim();
}

function Lim({ provider, model, label, w }: { provider: string; model?: string; label: string; w: LimitWindow }) {
  const c = w.used >= 85 ? "bad" : w.used >= 60 ? "warn" : "ok";
  const reset = w.resets_at ? span(w.resets_at) : "";
  const used = Math.round(w.used) + "%";
  const tip = [provider, model, duration(label), "한도", used, "사용"].filter(Boolean).join(" ");
  return <span className="lim" data-tip={tip + (reset ? " · " + duration(reset) + " 후 초기화" : "")}>
    {model && model + " "}{label}<span className={c}><Meter percent={w.used} />{used}</span>
    {reset && <span className="reset"><RotateCw aria-hidden />{reset}</span>}
  </span>;
}

export default function StatusBar({ pane, status, limits }: { pane: Pane | null; status: Record<string, AgentStatus>; limits: Limits | null | undefined }) {
  const st = pane ? status[pane.id] : undefined;
  const detail = st?.agent || st?.skill;
  const others = Object.entries(status).filter(([k]) => k !== pane?.id);
  const working = others.filter(([, s]) => s.state === "working").length, waiting = others.filter(([, s]) => s.state === "waiting").length;
  const workingTip = "작업 중인 다른 세션 " + working + "개";
  const waitingTip = "입력을 기다리는 다른 세션 " + waiting + "개";
  const cw = limits?.claude?.windows || {};
  const claude = [["five_hour", "5H"], ["seven_day", "7D"]].filter(([k]) => cw[k]);
  // Every cached window has reset (or none was cached yet): say so instead of dropping Claude from the bar.
  const noClaude = limits?.claude ? "Claude 한도가 초기화됐습니다 · Claude를 한 번 사용하면 새 값이 표시됩니다"
    : "Claude 한도를 아직 받지 못했습니다 · Claude Code의 statusLine이 kitdeck --statusline 이면 Claude를 한 번 사용한 뒤 표시됩니다";
  return (
    <footer className="statusbar">
      <span className="left">
        {pane && <AgentIcon kind={pane.kind} />}
        {st && <StateIcon state={st.state} since={st.since} />}
        {detail && <span className="what" data-tip={(st?.agent ? "에이전트 · " : "스킬 · ") + detail}>{detail}</span>}
        {st && <Elapsed status={st} />}
        {working ? <span className="others" data-tip={workingTip}><StateIcon state="working" tip={workingTip} />{working}</span> : null}
        {waiting ? <span className="others warn" data-tip={waitingTip}><StateIcon state="waiting" tip={waitingTip} />{waiting}</span> : null}
      </span>
      <span className="right">
        {limits === null ? <span className="lim" data-tip="kitdeck CLI를 찾지 못했거나 한도를 읽지 못했습니다"><Gauge />한도 –</span> : null}
        {claude.length ? <span className="group">
          <span className="provider" data-tip={"Claude 사용량" + (limits?.claude?.updated_at ? " · " + ago(limits.claude.updated_at).replace("째", " 전") + " 갱신" : "")}>
            <agentIcons.claude />Claude
          </span>
          {claude.map(([k, lb]) => <Lim key={k} provider="Claude" label={lb} w={cw[k]} />)}
        </span> : limits ? <span className="group" data-tip={noClaude}>
          <span className="provider"><agentIcons.claude />Claude</span>–
        </span> : null}
        {limits?.codex?.limits?.length ? (
          <span className="group">
            <span className="provider" data-tip={"Codex 사용량" + (limits.codex.plan ? " · " + limits.codex.plan + " 플랜" : "")}>
              <agentIcons.codex />Codex
            </span>
            {limits.codex.limits.flatMap((l) => [l.primary, l.secondary].filter((w): w is LimitWindow => !!w && w.used != null)
              .sort((a, b) => (a.window_mins ?? 0) - (b.window_mins ?? 0))
              .map((w, i) => <Lim key={l.id + i} provider="Codex" model={l.id === "codex" ? "" : l.model || l.name || l.id} label={winLabel(w.window_mins)} w={w} />))}
          </span>
        ) : null}
      </span>
    </footer>
  );
}
