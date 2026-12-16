// kitdeck status bar, under the terminal: what the focused Claude session is doing (Herdr's agent status plus
// the devkit skill or agent devkit's hook writes to ~/.local/state/kitdeck/status/<terminal>.json), how many
// other sessions work or wait, and whether devkit's status link is on (devkit 0.20.2+).
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, readTextFile, focused, panes, agents, theme, home, appHome, window as win } from "herdr";
import { exists } from "fs/promises";

// The kitdeck CLI: a cargo install, else the copy the kitdeck panel downloads into Herdr's folder (bin/).
async function findCli() {
  const exe = win()?.platform === "windows" ? ".exe" : "";
  for (const p of [home() + "/.cargo/bin/kitdeck" + exe, appHome() + "/bin/kitdeck" + exe]) if (await exists(p)) return p;
  return null;
}


const MIN = [0, 20, 2];
const WORD = { working: "작업 중", blocked: "입력 기다림", done: "완료", idle: "쉬는 중" };
const newer = (v) => { const p = String(v || "").split(".").map(Number); for (let i = 0; i < 3; i++) { if ((p[i] || 0) !== MIN[i]) return (p[i] || 0) > MIN[i]; } return true; };
const ago = (s) => { const d = Math.max(0, Math.floor(Date.now() / 1000) - s); return d < 60 ? "방금" : d < 3600 ? Math.floor(d / 60) + "분째" : Math.floor(d / 3600) + "시간째"; };

export default class KitdeckStatus extends View {
  init(_props, cx) {
    this.st = null; this.term = null; this.devkit = undefined;
    this.loadDevkit(cx);
    this.read(cx);
    cx.timer.every(1000, (cx) => { if (win()?.visible !== false) this.read(cx); });
    cx.timer.every(60000, (cx) => this.loadDevkit(cx));
  }
  loadDevkit(cx) {
    cx.spawn(async (cx) => {
      try { const cli = await findCli(); if (!cli) { this.devkit = null; cx.notify(); return; } const r = await exec(cli, ["--plugin"]); this.devkit = r.code === 0 ? JSON.parse(r.stdout)?.version ?? null : null; }
      catch (_e) { this.devkit = null; }
      cx.notify();
    });
  }
  read(cx) {
    const term = focused()?.terminal ?? null;
    if (!term) { if (this.term) { this.term = null; this.st = null; cx.notify(); } return; }
    cx.spawn(async (cx) => {
      let st = null;
      try { st = JSON.parse(await readTextFile(home() + "/.local/state/kitdeck/status/" + term + ".json")); } catch (_e) { st = null; }
      const key = JSON.stringify(st);
      if (term !== this.term || key !== this.key) { this.term = term; this.st = st; this.key = key; }
      cx.notify();
    });
  }
  render(_cx) {
    const t = theme();
    const term = focused()?.terminal ?? null;
    const pane = term ? panes().find((p) => p.terminal === term) : null;
    const status = pane?.status ?? null;
    const st = this.st;
    const color = { working: t.working, blocked: t.blocked, done: t.done, idle: t.idle }[status] || t.dim;
    const left = h_flex().gap(8).items_center().min_w(0).flex_1();
    if (!status) left.child(div().text_color(t.dim).child(term ? "Claude 세션이 아닙니다" : "터미널을 선택하세요"));
    else {
      left.child(div().size(7).rounded_full().flex_none().bg(color))
        .child(div().flex_none().text_color(t.foreground).child(st?.state === "waiting" ? "입력 기다림" : WORD[status] || status));
      if (st?.skill) left.child(div().flex_none().px(6).h(18).flex().items_center().rounded(4).text_size(11).bg(t.selected).text_color(t.accent).child(st.skill));
      if (st?.agent) left.child(div().flex_none().text_color(t.muted).child("› " + st.agent));
      if (st?.since && status === "working") left.child(div().flex_none().text_color(t.dim).child(ago(st.since)));
    }
    const all = agents();
    const others = all.filter((a) => !a.focused);
    const busy = others.filter((a) => a.status === "working").length, wait = others.filter((a) => a.status === "blocked").length;
    const on = this.devkit && newer(this.devkit);
    const right = h_flex().gap(12).items_center().flex_none()
      .when(busy > 0, (e) => e.child(h_flex().gap(5).items_center().child(div().size(6).rounded_full().bg(t.working)).child("다른 세션 작업 " + busy)))
      .when(wait > 0, (e) => e.child(h_flex().gap(5).items_center().child(div().size(6).rounded_full().bg(t.blocked)).child("기다림 " + wait)))
      .child(h_flex().gap(5).items_center()
        .child(div().size(6).rounded_full().bg(on ? t.ansi2 : t.dim))
        .child(this.devkit === undefined ? "devkit …" : !this.devkit ? "devkit 없음" : "devkit " + this.devkit + (on ? " · 연동 켜짐" : " · 연동 꺼짐 (0.20.2+ 필요)")));
    return h_flex().id("kitdeck-status").size_full().px(14).gap(12).items_center().text_size(12).text_color(t.muted)
      .border_t_1().border_color(t.border).child(left).child(right);
  }
}
