// kitdeck-navy and kitdeck-graphite: the terminal colours of herdr/themes/*.json on calmer surfaces (deeper, with fainter lines).
export type ThemeName = "navy" | "graphite";
type Theme = { background: string; foreground: string; selection: string; cursor: string; ansi: string[]; ui: Record<string, string> };
export const THEMES: Record<ThemeName, Theme> = {
  navy: {
    background: "#18212f", foreground: "#e8edf4", selection: "#3a5a80", cursor: "#8fb8e8",
    ansi: ["#2e4156", "#f0838c", "#6fd39a", "#e8c46a", "#7fb2ff", "#c4a2f5", "#6cd0dd", "#d4d8dd", "#7d8fa6", "#ff9aa2", "#8be3b0", "#f2d488", "#a3c8ff", "#d6bdfa", "#94e0ea", "#ffffff"],
    ui: { canvas: "#18212f", chrome: "#111824", surface: "#212c3d", raised: "#2a374b", border: "#33435a", line: "#222e3f", fg: "#e8edf4", muted: "#a3b0c2", dim: "#7b8ba1", accent: "#7fb2ff", selected: "#7fb2ff1f", hover: "#ffffff0d", solid: "#4a7fc4" },
  },
  graphite: {
    background: "#111113", foreground: "#edeef0", selection: "#2a3d55", cursor: "#0090ff",
    ansi: ["#1b2133", "#f0616d", "#3fca7a", "#e5b93a", "#5b9cff", "#b48cff", "#34c3d6", "#dbe2f1", "#5b6680", "#ff7b86", "#5fe39a", "#f5cd57", "#7fb2ff", "#c9a8ff", "#5fd8e8", "#ffffff"],
    ui: { canvas: "#111113", chrome: "#18191b", surface: "#212225", raised: "#272a2d", border: "#34383e", line: "#26282c", fg: "#edeef0", muted: "#a9adb4", dim: "#82878f", accent: "#0090ff", selected: "#0090ff24", hover: "#ffffff0d", solid: "#0090ff" },
  },
};
const n = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;
export function xtermTheme(name: ThemeName = "navy") {
  const t = THEMES[name];
  const o: Record<string, string> = { background: t.background, foreground: t.foreground, cursor: t.cursor, cursorAccent: t.background, selectionBackground: t.selection };
  n.forEach((k, i) => { o[k] = t.ansi[i]; o["bright" + k[0].toUpperCase() + k.slice(1)] = t.ansi[i + 8]; });
  return o;
}
// The CSS variables style.css reads.
export function cssVars(name: ThemeName): Record<string, string> {
  const t = THEMES[name], v: Record<string, string> = {};
  for (const [k, c] of Object.entries(t.ui)) v["--" + k] = c;
  v["--foreground"] = t.ui.fg;
  v["--ok"] = t.ansi[2]; v["--warn"] = t.ansi[3]; v["--bad"] = t.ansi[1];
  for (let i = 1; i < 8; i++) v["--ansi" + i] = t.ansi[i];
  return v;
}
