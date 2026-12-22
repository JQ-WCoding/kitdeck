import { BellRing, CircleCheck, Clock, FileText, LoaderCircle, SquareTerminal, type LucideIcon } from "lucide-react";
import claudeIcon from "@lobehub/icons-static-svg/icons/claude-color.svg";
import codexIcon from "@lobehub/icons-static-svg/icons/codex-color.svg";
import type { AgentStatus } from "../../shared/ipc";
import { ago, STATE_LABEL, type Kind } from "./model";

export const agentIcons = {
  shell: SquareTerminal,
  claude: () => <img className="brand claude" src={claudeIcon} alt="" draggable={false} />,
  codex: () => <img className="brand codex" src={codexIcon} alt="" draggable={false} />,
  file: FileText,
};
const agentLabels = { shell: "터미널", claude: "Claude Code 세션", codex: "Codex 세션", file: "파일" };
const stateIcons = { working: LoaderCircle, waiting: BellRing, idle: CircleCheck };

type IconButtonProps = React.ComponentProps<"button"> & { icon: LucideIcon | typeof agentIcons[Kind]; tip: string };

export function IconButton({ icon: Icon, tip, className = "icon", ...props }: IconButtonProps) {
  return <button type="button" className={className} data-tip={tip} aria-label={tip} {...props}><Icon aria-hidden /></button>;
}

export function AgentIcon({ kind }: { kind: Kind }) {
  const Icon = agentIcons[kind];
  return <span className={"agent " + kind} role="img" aria-label={agentLabels[kind]}><Icon aria-hidden /></span>;
}

export function StateIcon({ state, since, tip }: Pick<AgentStatus, "state" | "since"> & { tip?: string }) {
  const Icon = stateIcons[state];
  const detail = state === "waiting" ? " — 확인이 필요합니다" : state === "working" && since ? " · " + ago(since) : "";
  return <span className={"state " + state} role="img" aria-label={tip || STATE_LABEL[state] + detail}><Icon aria-hidden /></span>;
}

export function Elapsed({ status }: { status: AgentStatus }) {
  if (status.state === "idle" || !status.since) return null;
  const age = ago(status.since);
  return <span className="age" data-tip={STATE_LABEL[status.state] + " · " + age}><Clock aria-hidden />{age}</span>;
}

export function Meter({ percent }: { percent: number }) {
  return <span className="meter" aria-hidden><span style={{ width: Math.max(0, Math.min(100, percent)) + "%" }} /></span>;
}
