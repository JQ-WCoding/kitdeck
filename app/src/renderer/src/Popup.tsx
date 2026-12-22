import Terminal from "./Terminal";
import { SquareTerminal, X } from "lucide-react";
import { IconButton } from "./icons";
import type { ThemeName } from "./theme";

// A command run in its own terminal over the window (devkit install, a skill in a fresh Claude session).
// A click outside does not close it: that would end the command halfway.
export type PopupSpec = { id: string; label: string; cwd: string; command: string };

export default function Popup({ spec, theme, onClose, onExit }: { spec: PopupSpec; theme: ThemeName; onClose: () => void; onExit: () => void }) {
  return (
    <div className="popup-back">
      <div className="popup">
        <div className="popup-bar"><SquareTerminal aria-label="명령 실행 터미널" /><b data-tip={spec.label}>{spec.label}</b><span className="dim mono" data-tip={spec.cwd}>{spec.cwd}</span><IconButton icon={X} onClick={onClose} tip="닫기 (프로세스 종료)" /></div>
        <div className="popup-term"><Terminal id={spec.id} cwd={spec.cwd} startup={spec.command} theme={theme} visible focused onFocus={() => undefined} onExit={onExit} /></div>
      </div>
    </div>
  );
}
