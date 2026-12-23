import { useEffect, useRef } from "react";
import { base } from "./model";
import { FileView, Shown } from "./preview";

// A file in a tab or a split, where a terminal would be.
type Props = { path: string; tail?: number; visible: boolean; focused: boolean; onFocus: () => void; onLink: (file: string) => void };

export default function FilePane({ path, tail, visible, focused, onFocus, onLink }: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Takes the keyboard from the terminal used before, so keys scroll the file.
  useEffect(() => { if (visible && focused && !box.current!.contains(document.activeElement)) box.current!.focus({ preventScroll: true }); }, [visible, focused]);
  // A click inside a page or PDF sends no event out of its frame; the frame becoming the active element tells.
  useEffect(() => {
    if (!visible || focused) return;
    const t = setInterval(() => { if (document.activeElement?.tagName === "IFRAME" && box.current!.contains(document.activeElement)) onFocus(); }, 200);
    return () => clearInterval(t);
  }, [visible, focused, onFocus]);
  return <div className="file-pane" ref={box} tabIndex={-1} onMouseDown={onFocus}>
    <Shown.Provider value={visible}><div className="prev">
      <h3>{base(path).normalize("NFC")}</h3>
      <div className="loc mono">{path.normalize("NFC")}</div>
      <FileView key={path} path={path} tail={tail} onLink={onLink} />
    </div></Shown.Provider>
  </div>;
}
