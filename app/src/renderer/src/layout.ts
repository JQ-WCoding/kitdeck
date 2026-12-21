// A tab's panes as a binary split tree. Panes are drawn in one flat layer keyed by id and placed
// from rects(), so splitting or closing never remounts (and never restarts) another terminal.
export type Node = { t: "leaf"; id: string } | { t: "split"; dir: "row" | "col"; ratio: number; a: Node; b: Node };
export type Rect = { x: number; y: number; w: number; h: number };
export type Divider = { path: string; dir: "row" | "col"; parent: Rect; at: number };

export const leaf = (id: string): Node => ({ t: "leaf", id });

export function leaves(n: Node): string[] {
  return n.t === "leaf" ? [n.id] : [...leaves(n.a), ...leaves(n.b)];
}

export function split(n: Node, id: string, dir: "row" | "col", newId: string): Node {
  if (n.t === "leaf") return n.id === id ? { t: "split", dir, ratio: 0.5, a: n, b: leaf(newId) } : n;
  return { ...n, a: split(n.a, id, dir, newId), b: split(n.b, id, dir, newId) };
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
