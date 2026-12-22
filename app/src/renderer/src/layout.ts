// A tab's panes as a binary split tree. Panes are drawn in one flat layer keyed by id and placed
// from rects(), so splitting or closing never remounts (and never restarts) another terminal.
export type Node = { t: "leaf"; id: string } | { t: "split"; dir: "row" | "col"; ratio: number; a: Node; b: Node };
export type Rect = { x: number; y: number; w: number; h: number };
export type Divider = { path: string; dir: "row" | "col"; parent: Rect; at: number };

export const leaf = (id: string): Node => ({ t: "leaf", id });

export function leaves(n: Node): string[] {
  return n.t === "leaf" ? [n.id] : [...leaves(n.a), ...leaves(n.b)];
}

export const split = (n: Node, id: string, dir: "row" | "col", newId: string): Node => graft(n, id, dir === "row" ? "right" : "down", leaf(newId));

// Puts a whole tree (another tab's panes) on one side of a pane.
export type Side = "left" | "right" | "up" | "down";
export function graft(n: Node, id: string, side: Side, add: Node): Node {
  if (n.t === "split") return { ...n, a: graft(n.a, id, side, add), b: graft(n.b, id, side, add) };
  if (n.id !== id) return n;
  const first = side === "left" || side === "up";
  return { t: "split", dir: side === "left" || side === "right" ? "row" : "col", ratio: 0.5, a: first ? add : n, b: first ? n : add };
}

// The pane under a point (0..1 in both directions) and its nearest edge, with the half a dropped tab would take.
export function dropAt(n: Node, x: number, y: number): { pane: string; side: Side; half: Rect } | null {
  for (const [pane, r] of Object.entries(rects(n).out)) {
    const dx = (x - r.x) / r.w, dy = (y - r.y) / r.h;
    if (dx < 0 || dx > 1 || dy < 0 || dy > 1) continue;
    const w = r.w / 2, h = r.h / 2;
    if (Math.min(dx, 1 - dx) <= Math.min(dy, 1 - dy)) return dx < 0.5 ? { pane, side: "left", half: { ...r, w } } : { pane, side: "right", half: { ...r, x: r.x + w, w } };
    return dy < 0.5 ? { pane, side: "up", half: { ...r, h } } : { pane, side: "down", half: { ...r, y: r.y + h, h } };
  }
  return null;
}

export function remove(n: Node, id: string): Node | null {
  if (n.t === "leaf") return n.id === id ? null : n;
  const a = remove(n.a, id), b = remove(n.b, id);
  if (!a) return b;
  if (!b) return a;
  return { ...n, a, b };
}

export function setRatio(n: Node, path: string, ratio: number): Node {
  if (n.t === "leaf") return n;
  if (!path) return { ...n, ratio: Math.min(0.9, Math.max(0.1, ratio)) };
  return path[0] === "a" ? { ...n, a: setRatio(n.a, path.slice(1), ratio) } : { ...n, b: setRatio(n.b, path.slice(1), ratio) };
}

export function rects(n: Node, r: Rect = { x: 0, y: 0, w: 1, h: 1 }, path = "", out: Record<string, Rect> = {}, divs: Divider[] = []) {
  if (n.t === "leaf") out[n.id] = r;
  else if (n.dir === "row") {
    const w = r.w * n.ratio;
    rects(n.a, { x: r.x, y: r.y, w, h: r.h }, path + "a", out, divs);
    rects(n.b, { x: r.x + w, y: r.y, w: r.w - w, h: r.h }, path + "b", out, divs);
    divs.push({ path, dir: "row", parent: r, at: r.x + w });
  } else {
    const h = r.h * n.ratio;
    rects(n.a, { x: r.x, y: r.y, w: r.w, h }, path + "a", out, divs);
    rects(n.b, { x: r.x, y: r.y + h, w: r.w, h: r.h - h }, path + "b", out, divs);
    divs.push({ path, dir: "col", parent: r, at: r.y + h });
  }
  return { out, divs };
}
