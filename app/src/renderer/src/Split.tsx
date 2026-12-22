import { useRef } from "react";
import { follow } from "./drag";

// A panel tab's list over its preview, with a divider to drag between them.
export type SplitAt = { ratio: number; onRatio: (r: number) => void };
export const HALF = 0.45;

export default function Split({ ratio, onRatio, list, children }: SplitAt & { list: React.ReactNode; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const drag = (e: React.MouseEvent) => follow(e, (ev) => {
    const b = box.current!.getBoundingClientRect();
    onRatio(Math.min(0.85, Math.max(0.15, (ev.clientY - b.top) / b.height)));
  }, "row");
  return <div className="ksplit" ref={box}>
    <div className="klist" style={{ flexGrow: children ? ratio : 1 }}>{list}</div>
    {children ? <>
      <div className="kdrag" onMouseDown={drag} onDoubleClick={() => onRatio(HALF)} data-tip="드래그해서 목록과 미리보기 크기 조절 · 더블클릭하면 기본 크기" />
      <div className="kprev" style={{ flexGrow: 1 - ratio }}>{children}</div>
    </> : null}
  </div>;
}
