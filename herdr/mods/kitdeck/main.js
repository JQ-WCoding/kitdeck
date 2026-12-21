// kitdeck's devkit panel inside Herdr: the repo of the focused terminal, its devkit setup, rules, skills,
// analyses, worktrees and run-app services, with kitdeck's tabs, list and preview. The state comes from the
// kitdeck CLI (`kitdeck --json`, `--plugin`, `--archive`); actions run in a popup window over the terminals.
// With props.bar this mod is that popup's title bar instead.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView, v_resizable, resizable_panel } from "gpui-base";
import { exec, hc, readTextFile, focused, panes, run, openOverlay, closeOverlay, notify, theme, settings, home, appHome, checking, props, window as win } from "herdr";
import { exists, mkdir, unlink } from "fs/promises";
import { arch } from "os";
import * as M from "./model.js";

const WIN = () => win()?.platform === "windows";
// The kitdeck CLI: a cargo install (developers), else the copy the panel downloads into Herdr's folder.
const REPO = "JQ-WCoding/kitdeck";
const EXE = () => (WIN() ? ".exe" : "");
const CLI_DIR = () => appHome() + "/bin";
async function findCli() {
  for (const p of [home() + "/.cargo/bin/kitdeck" + EXE(), CLI_DIR() + "/kitdeck" + EXE()]) if (await exists(p)) return p;
  return null;
}
// The release asset for this machine (names carry no version: releases/latest/download/<name>).
function cliAsset() {
  const p = win()?.platform;
  if (p === "windows") return "kitdeck-x86_64-pc-windows-msvc.exe";
  if (p === "linux") return "kitdeck-x86_64-unknown-linux-gnu";
  return "kitdeck-" + (/arm|aarch/.test(arch()) ? "aarch64" : "x86_64") + "-apple-darwin";
}
const ICON = (n) => "mods/kitdeck/icons/" + n + ".svg";
const FOLD_KEY = "kd.fold";

function col(t, name) { return t[name] || name; }
// a theme color with alpha (theme colors are #rrggbb)
function alpha(c, a) { return /^#[0-9a-f]{6}$/i.test(c) ? c + Math.round(a * 255).toString(16).padStart(2, "0") : c; }
function icon(n, size, color) { return svg(ICON(n)).size(size || 14).flex_none().text_color(color); }
function stop(_e, cx) { cx.stop_propagation(); }
// A failed shell run stays open so its output can be read (the window closes when its terminal ends).
const keepOnFail = (cmd) => WIN()
  ? ["cmd", "/d", "/c", cmd + " || (echo. & echo FAIL - ✕ 로 닫으세요 & pause >nul)"]
  : ["sh", "-c", cmd + '; c=$?; if [ $c -ne 0 ]; then printf "\\n[exit %s] FAIL - ✕ 로 닫으세요\\n" $c; exec sleep 86400; fi'];

export default class Kitdeck extends View {
  init(_props, cx) {
    if (props()?.bar) return this.initBar(cx);
    if (props()?.view) { this.texts = {}; return; }
    this.cli = null; this.missing = false; this.fetching = false; this.fetchErr = null;
    this.snap = null; this.err = null; this.plugin = undefined; this.cwd = null; this.loading = false;
    this.tab = "overview"; this.tabs = {}; this.tabRoot = null; this.sel = {}; this.filter = ""; this.texts = {}; this.arm = null;
    try { this.fold = JSON.parse(localStorage.getItem(FOLD_KEY) || "{}"); } catch (_e) { this.fold = {}; }
    this.input = InputState.new({ placeholder: "찾기" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); cx.notify(); });
    this.loadPlugin(cx);
    this.tick(cx, true);
    cx.timer.every(1000, (cx) => this.tick(cx, false));
  }

  // ---------- data ----------
  where() { const f = focused(); return f && f.cwd ? f.cwd : this.cwd; }
  tick(cx, force) {
    if (win()?.visible === false) return;
    const cwd = this.where();
    if (!cwd) return;
    const moved = cwd !== this.cwd;
    this.ticks = (this.ticks || 0) + 1;
    if (force || moved || this.ticks % 4 === 0) this.load(cwd, cx);
    if (this.ticks % 30 === 0 && M.devkitNeed(this.plugin)) this.loadPlugin(cx);
    const it = this.current();
    if (it && it.kind === "svc" && it.d.log && this.ticks % 3 === 0) this.loadText(it.d.log, cx, 300, true);
  }
  load(cwd, cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const kd = await this.kd();
        this.missing = !kd;
        if (!kd) { this.loading = false; cx.notify(); return; }
        const r = await exec(kd, ["--json", "-C", cwd], { timeout: 30000 });
        if (r.code === 0) { const s = JSON.parse(r.stdout); this.cwd = cwd; this.snap = s; this.err = null; this.openTab(s); }
        else { this.cwd = cwd; this.err = (r.stderr || r.stdout).split("\n")[0]; }
      } catch (e) { this.err = String(e); }
      this.loading = false;
      cx.notify();
    });
  }
  // The tab a project opens on: the one last picked there, else Setup while devkit or the
  // repo's setup has gaps (where a newcomer starts), else Overview.
  openTab(s) {
    const root = s.repo.root;
    if (root === this.tabRoot) return;
    if (this.tabRoot) this.tabs[this.tabRoot] = this.tab;
    this.tabRoot = root;
    const gaps = M.setupGaps(s, this.plugin);
    this.tab = this.tabs[root] || (gaps ? "setup" : "overview");
  }
  loadPlugin(cx) {
    cx.spawn(async (cx) => {
      try { const kd = await this.kd(); if (!kd) return; const r = await exec(kd, ["--plugin"]); this.plugin = r.code === 0 ? JSON.parse(r.stdout) : null; } catch (_e) { this.plugin = null; }
      cx.notify();
    });
  }
  // file text for the preview; tail: last N lines; again: re-read even when cached
  loadText(path, cx, tail, again) {
    const have = this.texts[path];
    if (have && (have.busy || !again)) return have.text;
    this.texts[path] = { text: have ? have.text : null, busy: true };
    cx.spawn(async (cx) => {
      let text;
      try { text = await readTextFile(path); } catch (e) { text = String(e); }
      if (text == null) text = "(없음)";
      if (tail) { const ls = text.split("\n"); text = ls.slice(-tail).join("\n"); }
      this.texts[path] = { text, busy: false };
      cx.notify();
    });
    return have ? have.text : null;
  }
  root() { return this.snap ? this.snap.repo.root : null; }
  async kd() { if (!this.cli) this.cli = await findCli(); return this.cli; }
  // Downloads the CLI from the latest GitHub release into Herdr's folder (bin/), then reloads.
  fetchCli(cx) {
    if (this.fetching || checking()) return;
    this.fetching = true; this.fetchErr = null; cx.notify();
    const dest = CLI_DIR() + "/kitdeck" + EXE(), asset = cliAsset();
    const tryExec = (cmd, args) => exec(cmd, args, { timeout: 180000 }).catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
    cx.spawn(async (cx) => {
      try {
        await mkdir(CLI_DIR(), { recursive: true });
        let r = await tryExec("curl", ["-fsSL", "--retry", "2", "-o", dest, "https://github.com/" + REPO + "/releases/latest/download/" + asset]);
        // A private repo's release needs a signed-in gh.
        if (r.code !== 0) { const g = await tryExec("gh", ["release", "download", "-R", REPO, "-p", asset, "-O", dest, "--clobber"]); if (g.code === 0) r = g; }
        if (r.code !== 0) throw new Error("받지 못했습니다: " + ((r.stderr || r.stdout).trim().split("\n").pop() || asset));
        if (!WIN()) await tryExec("chmod", ["+x", dest]);
        const v = await tryExec(dest, ["--version"]);
        if (v.code !== 0) throw new Error("받은 파일이 실행되지 않습니다: " + (v.stderr || "").trim().split("\n")[0]);
        this.cli = dest; this.missing = false;
        notify({ title: "kitdeck CLI", body: dest, level: "success" });
        this.loadPlugin(cx);
        this.load(this.where() || this.cwd, cx);
      } catch (e) {
        this.fetchErr = e.message || String(e);
        if (await exists(dest).catch(() => false)) await unlink(dest).catch(() => {});
      }
      this.fetching = false;
      cx.notify();
    });
  }
  renderMissing(t) {
    return v_flex().id("kitdeck").size_full().p(24).gap(12).items_center().justify_center().text_color(t.foreground)
      .child(icon("download", 22, t.muted))
      .child(div().text_size(14).font_semibold().child("kitdeck CLI가 필요합니다"))
      .child(div().max_w(320).text_size(12).text_color(t.muted).child("패널이 저장소의 devkit 상태를 읽는 작은 프로그램입니다. GitHub Release에서 이 컴퓨터에 맞는 파일을 받아 Herdr 폴더(bin/)에 둡니다."))
      .child(this.button(t, "kd-get", h_flex().gap(6).items_center().child(icon("download", 13, t.accent_foreground)).child(this.fetching ? "받는 중…" : "kitdeck CLI 받기"), (_e, cx) => this.fetchCli(cx), "primary"))
      .when(!!this.fetchErr, (e) => e.child(div().max_w(320).text_size(11).text_color(col(t, "ansi1")).child(this.fetchErr)));
  }
  list() { return M.items(this.snap, this.plugin, this.tab, { fold: this.fold, filter: this.filter }); }
  visible(its) { return its.filter((i) => !i.hidden && !this.fold["g|" + this.tab + "|" + i.group]); }
  selKey() { return this.sel[this.root() + "|" + this.tab]; }
  current() {
    const its = this.list(), key = this.selKey();
    let it = its.find((i) => i.key === key) || this.visible(its)[0] || null;
    return it;
  }
  toggleFold(k) { if (this.fold[k]) delete this.fold[k]; else this.fold[k] = 1; localStorage.setItem(FOLD_KEY, JSON.stringify(this.fold)); }

  // ---------- actions ----------
  // An action runs in a popup window: Claude closes 3 s after its turn ends, a shell command when it succeeds.
  popup(argv, label, mode, cx) {
    const dir = this.root();
    if (!dir) return;
    cx.spawn(async (cx) => {
      const r = await hc(["run", "--bg", "--json", "--no-parent", "--cwd", dir, "--", ...argv]);
      let addr = null;
      try { addr = JSON.parse(r.stdout).address; } catch (_e) { /* below */ }
      if (!addr) { notify({ title: "실행 실패", body: r.stderr || r.stdout, level: "error" }); return; }
      openOverlay({
        kind: "window", key: "kitdeck-run", width: 0.62, height: 0.6,
        layout: { type: "column", children: [
          { type: "block", size: { px: 34 }, content: { mod: "kitdeck", props: { bar: addr, label, mode } } },
          { type: "block", content: { terminal: addr } },
        ] },
      });
    });
  }
  act(cmd, cx) { this.popup(["claude", cmd], cmd, "idle", cx); }
  devkit(need, cx) {
    this.popup(keepOnFail(M.DEVKIT_CMD[need].join(" && ")), "devkit " + (need === "install" ? "설치" : "업데이트"), "exit", cx);
    notify({ title: "devkit", body: "설치가 끝나면 열린 Claude Code 세션을 다시 시작하세요. Codex는 codex plugin add devkit@devkit 으로 따로 설치합니다", level: "info" });
  }
  // Types a skill command into this repo's Claude Code or Codex session without Enter (bracketed paste through the
  // clipboard), in that agent's notation (cmd.claude /devkit:x, cmd.codex $devkit:x); Claude Code opens when there is none.
  typeIntoAgent(cmd, cx) {
    const root = this.root();
    const isCodex = (p) => /codex/i.test(p.app || "");
    const ps = panes().filter((p) => p.terminal && (/claude/i.test(p.app || "") || (cmd.codex && isCodex(p))) && p.cwd && root && p.cwd.indexOf(root) === 0);
    const p = ps.find((x) => x.focused) || ps[0];
    if (!p) {
      run("tab.new", { folder: root, argv: ["claude"] });
      notify({ title: "Claude Code를 열었습니다", body: "이 저장소에 열린 에이전트 세션이 없었습니다. 준비되면 버튼을 한 번 더 누르세요", level: "info" });
      return;
    }
    const old = cx.read_from_clipboard();
    cx.write_to_clipboard(isCodex(p) ? cmd.codex : cmd.claude);
    run("pane.focus", { pane: p.pane });
    run("terminal.paste");
    cx.timer.after(1500, (cx) => cx.write_to_clipboard(old ?? ""));
  }
  archive(ids, cx) {
    const root = this.root();
    cx.spawn(async (cx) => {
      const args = ["-C", root]; ids.forEach((id) => args.push("--archive", id));
      const kd = await this.kd(); if (!kd) return;
      const r = await exec(kd, args);
      notify({ title: r.code === 0 ? "보관함으로 옮김: " + ids.length : "보관 실패", body: r.code === 0 ? ".devkit/archive" : r.stderr, level: r.code === 0 ? "success" : "error" });
      this.load(this.cwd, cx);
    });
  }
  armOr(id, fn, cx) {
    if (this.arm !== id) { this.arm = id; cx.timer.after(4000, (cx) => { if (this.arm === id) { this.arm = null; cx.notify(); } }); cx.notify(); return; }
    this.arm = null; fn();
  }
  oldTasks() { return (this.snap ? this.snap.tasks : []).filter(M.isOld); }
  // Deletes .devkit/archive for good (the CLI touches nothing else).
  purge(cx) {
    const root = this.root();
    cx.spawn(async (cx) => {
      const kd = await this.kd(); if (!kd) return;
      const r = await exec(kd, ["-C", root, "--purge-archive"]);
      notify({ title: r.code === 0 ? "보관함 비움: " + r.stdout.trim() : "보관함 비우기 실패", body: r.code === 0 ? ".devkit/archive 삭제" : r.stderr, level: r.code === 0 ? "success" : "error" });
      this.load(this.cwd, cx);
    });
  }

  // ---------- small parts ----------
  pill(t, label, c) { const cc = col(t, c); return div().px(6).h(18).flex().items_center().rounded(4).text_size(11).text_color(cc).bg(alpha(cc, 0.16)).child(String(label ?? "")); }
  verdict(t, v) { return v ? this.pill(t, v === "PARTIAL" ? "PART" : v, M.VERD[v] || "dim") : div(); }
  chip(t, a, b, c) {
    return h_flex().gap(4).px(8).h(22).items_center().rounded(11).border_1().border_color(t.border).text_size(12).text_color(c ? col(t, c) : t.muted)
      .child(a).when(b != null, (e) => e.child(div().text_color(t.foreground).font_semibold().child(String(b))));
  }
  button(t, id, label, onClick, kind) {
    const primary = kind === "primary", warn = kind === "warn";
    return h_flex().id(id).h(28).px(10).gap(6).items_center().rounded(6).border_1()
      .border_color(primary ? t.accent : warn ? alpha(col(t, "ansi3"), 0.5) : t.input).bg(primary ? t.accent : t.raised)
      .text_color(primary ? t.accent_foreground : warn ? col(t, "ansi3") : t.foreground).text_size(12)
      .cursor_pointer().hover((s) => s.opacity(0.88)).on_mouse_down("left", stop).on_click((e, cx) => onClick(e, cx)).child(label);
  }
  dot(t, c) { return div().size(8).flex_none().rounded_full().bg(col(t, c)); }
  lines(t, a, b) {
    return v_flex().flex_1().min_w(0).gap(1)
      .child(div().truncate().text_size(13).text_color(t.foreground).child(a == null ? "—" : String(a)))
      .when(b != null && b !== "", (e) => e.child(div().truncate().text_size(12).text_color(t.muted).child(String(b))));
  }

  // ---------- header, tabs, tools ----------
  renderTop(t) {
    const s = this.snap, root = this.root() || this.cwd || "";
    const top = v_flex().gap(6).px(14).pt(12).pb(10).border_b_1().border_color(t.border)
      .child(h_flex().items_baseline().gap(6).child(div().text_size(18).text_color(t.dim).child("devkit /")).child(div().flex_1().min_w(0).text_size(18).font_semibold().text_color(t.foreground).truncate().child(root ? M.base(root) : "—"))
        .child(h_flex().id("kd-fold").self_center().size(26).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("패널 접기 (" + (WIN() ? "Ctrl+Alt+B" : "⌥⌘B") + ")")
          .on_click(() => run("layout.hide", { id: "kitdeck-card" })).child(icon("panel-right", 15, t.dim))))
      .child(div().text_size(12).text_color(t.dim).font_family(settings().font_family ?? "Menlo").truncate().child(root || "터미널을 하나 선택하세요"));
    if (s) {
      const up = s.services.filter((v) => v.up).length;
      top.child(h_flex().flex_wrap().gap(6)
        .when(!!s.repo.branch, (e) => e.child(this.chip(t, icon("git-branch", 12, t.muted), s.repo.branch)))
        .child(this.chip(t, "세팅", M.setupScore(s, this.plugin).join("/")))
        .child(this.chip(t, "이번 주 작업", s.tasks.filter((x) => M.daysAgo(x) <= M.RECENT_DAYS).length))
        .child(this.chip(t, "worktree", s.worktrees.length))
        .when(s.services.length > 0, (e) => e.child(this.chip(t, "실행 중", up + "/" + s.services.length)))
        .when(!s.repo.devkit, (e) => e.child(this.chip(t, ".devkit 없음", null, "ansi3"))));
    }
    if (this.err) top.child(div().text_size(12).text_color(col(t, "ansi1")).child(this.err));
    return top;
  }
  renderTabs(t) {
    const s = this.snap, P = this.plugin;
    const n = s ? {
      overview: M.items(s, P, "overview", { fold: this.fold }).filter((i) => i.group === "ov_look").length || "",
      rules: s.rules.filter((d) => d.group !== "skill").length,
      skills: (P ? P.skills.length - M.HIDDEN_SKILLS.length : 0) + s.rules.filter((d) => d.group === "skill").length,
      tasks: s.tasks.filter((x) => M.daysAgo(x) <= M.RECENT_DAYS).length || "", run: s.services.filter((v) => v.up).length || "",
      setup: M.setupScore(s, P).join("/"),
    } : {};
    return h_flex().mx(12).mt(10).p(3).gap(2).rounded(8).bg(t.raised).children(M.TABS.map(([id, label, ic]) => {
      const on = this.tab === id;
      return h_flex().id("tab-" + id).flex_1().h(30).gap(4).items_center().justify_center().rounded(6).cursor_pointer()
        .when(on, (e) => e.bg(t.selected)).hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { this.tab = id; cx.notify(); })
        .child(icon(ic, 14, on ? t.accent : t.muted))
        .when(n[id] !== "" && n[id] != null, (e) => e.child(div().text_size(11).text_color(t.dim).child(String(n[id]))));
    }));
  }
  renderTools(t) {
    const s = this.snap, box = v_flex().gap(8).px(12).pt(10).pb(8);
    box.child(div().id("kd-q").h(30).px(10).flex().items_center().rounded(6).border_1().border_color(t.border).bg(t.surface).cursor_text()
      .on_mouse_down("left", stop).child(Input.new(this.input).h_full().w_full().text_size(12).text_color(t.foreground)));
    if (!s) return box;
    if (this.tab === "tasks") {
      const old = this.oldTasks(), recent = s.tasks.filter((x) => M.daysAgo(x) <= M.RECENT_DAYS).length;
      box.child(div().text_size(11).text_color(t.dim).child("최근 7일 " + recent + " · 전체 " + s.tasks.length + " · 보관함 " + (s.archived || 0)));
      const acts = h_flex().flex_wrap().gap(6);
      if (old.length) acts.child(this.button(t, "kd-arch-old", this.arm === "old" ? "한 번 더 누르면 보관: " + old.length : "14일 넘은 기록 보관 " + old.length,
        (_e, cx) => this.armOr("old", () => this.archive(old.map((x) => x.id), cx), cx), "warn"));
      if (s.archived) acts.child(this.button(t, "kd-purge", this.arm === "purge" ? "한 번 더 누르면 영구 삭제: " + s.archived : "보관함 비우기 " + s.archived,
        (_e, cx) => this.armOr("purge", () => this.purge(cx), cx), "warn"));
      if (old.length || s.archived) box.child(acts);
    } else if (this.tab === "setup") {
      const need = M.devkitNeed(this.plugin);
      if (need && this.plugin !== undefined) box.child(h_flex().child(this.button(t, "kd-devkit", h_flex().gap(6).items_center().child(icon("download", 13, t.accent_foreground)).child(need === "install" ? "devkit 설치" : "devkit 업데이트"), (_e, cx) => this.devkit(need, cx), "primary")));
      else box.child(h_flex().child(this.button(t, "kd-setup", h_flex().gap(6).items_center().child(icon("settings", 13, t.foreground)).child(M.setupGaps(s, this.plugin) ? "빠진 세팅 채우기" : "세팅 다시 보기"), (_e, cx) => this.act("/devkit:setup", cx))));
    } else if (this.tab === "run") {
      const up = s.services.some((v) => v.up);
      box.child(h_flex().child(this.button(t, "kd-run", h_flex().gap(6).items_center().child(icon(up ? "x" : "play", 13, t.foreground)).child(up ? "앱 멈추기" : "앱 띄우기"), (_e, cx) => this.act(up ? "/devkit:run-app down" : "/devkit:run-app up", cx))));
    } else if (this.tab === "rules") {
      box.child(h_flex().gap(8).items_center().text_size(11).text_color(t.dim)
        .child(this.pill(t, "항상", "accent")).child("처음에 읽음")
        .child(this.pill(t, "필요 시", "ansi6")).child("링크를 따라 읽음")
        .child(this.pill(t, "연결 없음", "ansi3")).child("안 읽힐 수 있음"));
    }
    return box;
  }

  // ---------- list ----------
  rowBody(t, it) {
    const d = it.d;
    if (it.kind === "ov") {
      const side = h_flex().gap(6).items_center().flex_none();
      if (Array.isArray(it.side)) side.child(div().text_size(12).text_color(col(t, it.side[1])).child(it.side[0]));
      else if (it.side && it.side.pill) side.child(this.pill(t, it.side.pill[0], it.side.pill[1]));
      else if (it.side && it.side.age) side.child(this.verdict(t, it.side.verdict)).child(div().text_size(11).text_color(t.dim).child(it.side.age));
      side.child(h_flex().id("jump-" + it.key).cursor_pointer().on_click((_e, cx) => { this.sel[this.root() + "|" + it.tab] = it.target.key; this.tab = it.tab; cx.stop_propagation(); cx.notify(); })
        .child(icon("chevron-right", 14, t.dim)));
      return [this.dot(t, it.dot), this.lines(t, it.t1, it.t2), side];
    }
    if (it.kind === "task") {
      const p = M.taskLine(d);
      return [this.dot(t, p[1]), this.lines(t, d.title || d.id, p[0] + (d.remaining_count ? " · 남은 확인 " + d.remaining_count : "")),
        h_flex().gap(6).items_center().flex_none()
          .when(!!d.open_questions, (e) => e.child(div().text_size(11).text_color(col(t, "ansi3")).child("?" + d.open_questions)))
          .when(!!d.edited_after_approval, (e) => e.child(div().text_size(11).text_color(col(t, "ansi5")).child("✎")))
          .child(div().text_size(11).text_color(t.dim).child(M.age(d.updated)))];
    }
    if (it.kind === "doc") {
      const r = it.r, folded = !!this.fold["d|" + d.path];
      const mode = { always: ["항상", "accent"], demand: ["필요 시", "ansi6"], none: ["연결 없음", "ansi3"] }[r.mode];
      const title = h_flex().gap(6).items_center().min_w(0)
        .when(r.kids && !this.filter, (e) => e.child(h_flex().id("fold-" + d.path).cursor_pointer().on_click((_e, cx) => { this.toggleFold("d|" + d.path); cx.stop_propagation(); cx.notify(); })
          .child(icon(folded ? "chevron-right" : "chevron-down", 12, t.dim))))
        .child(div().truncate().text_size(13).text_color(t.foreground).child(d.title || d.name))
        .when(!!mode, (e) => e.child(this.pill(t, mode[0], mode[1])))
        .when(d.group === "agent", (e) => e.child(div().text_size(11).text_color(t.dim).child("에이전트")))
        .when(folded, (e) => e.child(div().text_size(11).text_color(t.dim).child("+" + r.desc)));
      const rel = d.path.indexOf(this.root() || "\0") === 0 ? d.path.slice(this.root().length + 1) : d.path;
      return [div().w(r.depth * 14).flex_none(), this.dot(t, M.DOCCOLOR[d.group] || "dim"),
        v_flex().flex_1().min_w(0).gap(1).child(title).child(div().truncate().text_size(11).text_color(t.dim).child(rel + (d.summary ? " · " + d.summary : ""))),
        div().flex_none().text_size(11).text_color(t.dim).child(d.links.length ? d.links.length + " →" : "")];
    }
    if (it.kind === "skill") {
      return [icon(it.proj ? "file-text" : "wand-sparkles", 14, t.muted),
        v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().gap(6).child(div().text_size(13).text_color(t.foreground).font_family(settings().font_family ?? "Menlo").child(it.cmd + (it.codex ? " · " + it.codex : "")))
            .when(!!d.user_only, (e) => e.child(this.pill(t, "직접 실행", "ansi3"))))
          .child(div().truncate().text_size(12).text_color(t.muted).child(d.description || ""))];
    }
    if (it.kind === "wt") {
      const ch = d.changes == null ? ["폴더 없음", "ansi1"] : d.changes ? ["±" + d.changes, "ansi3"] : ["✓", "ansi2"];
      const up = it.svcs.filter((v) => v.up).length;
      const sv = !it.svcs.length ? "서버 안 띄움" : up ? "서버 " + up + "/" + it.svcs.length + " 실행 중" : "서버 멈춤";
      return [this.dot(t, d.current ? "ansi5" : "border"), this.lines(t, M.base(d.path) + (it.main ? "  · 원래 저장소" : ""), (d.branch || "") + " · " + d.head + " · " + sv), div().text_size(12).text_color(col(t, ch[1])).child(ch[0])];
    }
    if (it.kind === "svc") {
      return [div().w(it.sub ? 16 : 0).flex_none(), this.dot(t, d.up ? "ansi2" : "dim"), this.lines(t, it.sub ? d.name : d.instance + "/" + d.name, d.up ? "실행 중" : "멈춤"), div().text_size(12).text_color(t.dim).child(d.port ? ":" + d.port : "")];
    }
    if (it.kind === "chk") {
      const need = M.required(d);
      return [div().w(14).text_color(col(t, d.ok ? "ansi2" : need ? "ansi3" : "dim")).child(d.ok ? "✓" : need ? "!" : "·"), div().flex_1().truncate().text_size(13).text_color(need || d.ok ? t.foreground : t.muted).child((M.CHECK[d.id] || [d.id])[0]),
        div().flex_none().text_size(11).text_color(t.dim).child(d.detail || "")];
    }
    if (it.kind === "run") return [this.dot(t, "dim"), div().flex_1().text_size(13).text_color(t.foreground).child(d.kind), h_flex().gap(6).child(this.verdict(t, d.verdict)).child(div().text_size(11).text_color(t.dim).child(M.when(d.finished_at)))];
    return [];
  }
  renderList(t, its, cur) {
    const out = [], counts = {};
    its.forEach((i) => { counts[i.group] = (counts[i.group] || 0) + 1; });
    let group = null, prevRow = false;
    const rule = "#ffffff14"; // a faint line between rows
    its.forEach((i) => {
      if (i.group && i.group !== group) {
        group = i.group;
        const fk = "g|" + this.tab + "|" + group, closed = !!this.fold[fk];
        out.push(h_flex().id("grp-" + fk).gap(6).px(10).pt(10).pb(4).items_center().cursor_pointer()
          .on_click((_e, cx) => { this.toggleFold(fk); cx.notify(); })
          .child(icon(closed ? "chevron-right" : "chevron-down", 12, t.dim))
          .child(div().text_size(12).text_color(t.dim).child(M.GROUP[group] || group))
          .child(div().text_size(11).text_color(t.dim).opacity(0.7).child(String(counts[group]))));
        prevRow = false;
      }
      if (i.hidden || this.fold["g|" + this.tab + "|" + i.group]) return;
      const on = cur && cur.key === i.key;
      const lined = prevRow;
      prevRow = true;
      out.push(h_flex().id("row-" + i.key).relative().gap(10).px(10).py(7).items_center().rounded(6).cursor_pointer()
        .when(on, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
        .when(lined, (e) => e.child(div().absolute().top(0).left(10).right(10).h(1).bg(rule)))
        .on_click((_e, cx) => { this.sel[this.root() + "|" + this.tab] = i.key; cx.notify(); })
        .children(this.rowBody(t, i).filter(Boolean)));
    });
    if (!its.length) {
      const hint = this.filter ? "찾는 항목이 없습니다." : !this.snap ? "…" :
        this.tab === "tasks" ? "분석 기록이 없습니다. analyze 스킬을 실행할 때마다 여기 쌓입니다." :
        this.tab === "overview" ? "보고할 것이 없습니다. 변경·실행 중인 것·확인할 것 모두 없음." :
        this.tab === "rules" ? "라우터 문서(CLAUDE.md · AGENTS.md)나 docs/rules 가 없습니다. setup 스킬로 만듭니다." : "항목이 없습니다.";
      out.push(div().p(14).text_size(12).text_color(t.dim).child(hint));
    }
    return v_flex().id("kd-list").size_full().px(6).pb(8).overflow_y_scrollbar().children(out);
  }

  // ---------- preview ----------
  md(t, key, text) {
    if (text == null) return div().text_size(12).text_color(t.dim).child("…");
    return TextView.markdown("kd-md-" + key, text.replace(/^---\n[\s\S]*?\n---\n/, "")).text_size(13).text_color(t.foreground);
  }
  mono(t, text) {
    return div().p(10).rounded(6).bg(t.surface).text_size(11).text_color(t.muted).font_family(settings().font_family ?? "Menlo").child(text == null ? "…" : text || "(비어 있음)");
  }
  kv(t, pairs) {
    return v_flex().gap(4).children(pairs.map(([k, v]) => h_flex().gap(12).child(div().w(80).flex_none().text_size(12).text_color(t.muted).child(k)).child(div().flex_1().text_size(12).text_color(t.foreground).child(String(v == null ? "-" : v)))));
  }
  renderPreview(t, it, cx) {
    if (it && it.kind === "ov") it = it.target;
    const box = v_flex().id("kd-prev").size_full().p(14).gap(10).overflow_y_scrollbar();
    if (!it) return box;
    const d = it.d;
    const title = (s) => div().text_size(16).font_semibold().text_color(t.foreground).child(s);
    // A title with a 전체 보기 button that opens the file in a large popup.
    const head = (s, path) => h_flex().gap(8).items_center().child(div().flex_1().min_w(0).child(title(s)))
      .when(!!path, (e) => e.child(this.fullBtn(t, s, path)));
    const loc = (s) => div().text_size(11).text_color(t.dim).font_family(settings().font_family ?? "Menlo").child(s);
    if (it.kind === "task") {
      const p = M.taskLine(d);
      box.child(head(d.title || d.id, d.doc))
        .child(h_flex().flex_wrap().gap(6).child(this.pill(t, p[0], p[1]))
          .when(!!d.approved, (e) => e.child(this.chip(t, "승인본 있음")))
          .when(!!d.edited_after_approval, (e) => e.child(this.chip(t, "✎ 승인 후 수정됨", null, "ansi5")))
          .when(!!d.open_questions, (e) => e.child(this.chip(t, "확인 필요 " + d.open_questions, null, "ansi3")))
          .child(this.chip(t, M.age(d.updated))))
        .child(loc(d.path))
        .when(!!(d.remaining && d.remaining.length), (e) => e.child(v_flex().gap(2).p(8).rounded(6).bg(t.surface).child(div().text_size(11).text_color(t.dim).child("남은 확인"))
          .children(d.remaining.map((r) => div().text_size(12).text_color(t.foreground).child(r.name + "  " + r.result + (r.detail ? " — " + r.detail : ""))))))
        .child(h_flex().gap(8).items_center().child(this.button(t, "kd-arch-" + d.id, h_flex().gap(6).items_center().child(icon("folder-plus", 13, col(t, "ansi3"))).child(this.arm === d.id ? "한 번 더 누르면 보관" : "보관"),
          (_e, cx) => this.armOr(d.id, () => this.archive([d.id], cx), cx), "warn")).child(div().text_size(11).text_color(t.dim).child(".devkit/archive 로 옮김")));
      // Records newest first: what ran, what it said, on which commit.
      const runs = d.runs.slice().sort((a, b) => (b.finished_at || "").localeCompare(a.finished_at || ""));
      if (runs.length) box.child(v_flex().gap(4).children(runs.map((r, i) => h_flex().id("run-" + i).gap(8).items_start()
        .child(div().w(70).flex_none().text_size(12).text_color(t.foreground).child(M.KIND[r.kind] || r.kind))
        .child(div().w(44).flex_none().child(this.verdict(t, r.verdict) || ""))
        .child(v_flex().w(120).flex_none().child(div().truncate().text_size(11).text_color(t.dim).child((r.branch || "") + " " + (r.commit || ""))).child(div().text_size(11).text_color(t.dim).child(M.when(r.finished_at))))
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.muted).child((r.by === "user" ? "👤 " : "") + (r.summary || "") + (r.known ? "" : " (devkit 기록 아님)"))))));
      if (d.doc) box.child(div().text_size(11).text_color(t.dim).child(M.base(d.doc))).child(this.md(t, it.key, this.loadText(d.doc, cx)));
    } else if (it.kind === "doc") {
      const all = this.snap.rules;
      const back = all.filter((x) => x.links.indexOf(d.path) >= 0 || (x.imports || []).indexOf(d.path) >= 0);
      const chipFor = (x) => h_flex().id("dl-" + x.path).cursor_pointer().on_click((_e, cx) => { this.sel[this.root() + "|rules"] = "d:" + x.path; this.tab = "rules"; cx.notify(); }).child(this.chip(t, x.title || x.name));
      const rel = (label, list) => list.length ? v_flex().gap(4).child(div().text_size(11).text_color(t.dim).child(label)).child(h_flex().flex_wrap().gap(4).children(list.map(chipFor))) : null;
      const byPath = (ps) => ps.map((p) => all.find((y) => y.path === p)).filter(Boolean);
      box.child(head(d.title || d.name, d.path))
        .child(h_flex().gap(6).child(this.chip(t, M.GROUP[d.group] || d.group, null, M.DOCCOLOR[d.group] || "dim"))
          .when(!back.length && d.group !== "router", (e) => e.child(this.chip(t, "연결하는 문서 없음", null, "ansi3"))))
        .child(loc(d.path));
      [rel("여기를 연결한 문서", back), rel("@ 가져오기 (Claude Code가 함께 읽음)", byPath(d.imports || [])), rel("링크 (필요할 때 따라 읽음)", byPath(d.links))].forEach((x) => { if (x) box.child(x); });
      box.child(this.md(t, it.key, this.loadText(d.path, cx)));
    } else if (it.kind === "wt") {
      box.child(h_flex().gap(8).items_center().child(title(M.base(d.path))).when(!!d.current, (e) => e.child(this.chip(t, "현재 위치"))))
        .child(loc(d.path))
        .child(this.kv(t, [["branch", d.branch || "-"], ["HEAD", d.head], ["변경", d.changes == null ? "폴더 없음 (git worktree prune)" : d.changes]]))
        .when(d.changes != null, (e) => e.child(h_flex().gap(6)
          .child(this.button(t, "kd-wt-claude", h_flex().gap(6).items_center().child(icon("sparkles", 13, t.accent_foreground)).child("Claude Code 시작"),
            () => run("tab.new", { folder: d.path, argv: ["claude"] }), "primary"))
          .child(this.button(t, "kd-wt-codex", h_flex().gap(6).items_center().child(icon("sparkles", 13, t.foreground)).child("Codex 시작"),
            () => run("tab.new", { folder: d.path, argv: ["codex", "--no-daemon"] })))));
    } else if (it.kind === "svc") {
      box.child(title(d.instance + "/" + d.name)).child(h_flex().child(this.chip(t, d.up ? "실행 중" : "멈춤", null, d.up ? "ansi2" : "dim")))
        .child(this.kv(t, [["mode", d.mode], ["port", d.port], ["pid", d.pid], ["open", d.open], ["commit", d.commit], ["시작", d.started_at]]));
      if (d.log) box.child(loc(d.log)).child(this.mono(t, this.loadText(d.log, cx, 300)));
    } else if (it.kind === "skill") {
      box.child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).text_size(16).font_semibold().text_color(t.foreground).font_family(settings().font_family ?? "Menlo").child(it.cmd + (it.codex ? " · " + it.codex : "")))
          .when(!!d.path, (e) => e.child(this.fullBtn(t, it.cmd, d.path))))
        .child(h_flex().gap(6).child(this.chip(t, it.proj ? "프로젝트 스킬" : "devkit " + (this.plugin ? this.plugin.version : "")))
          .when(!!d.user_only, (e) => e.child(this.chip(t, "직접 호출할 때만", null, "ansi3"))))
        .child(div().text_size(13).text_color(t.muted).child(d.description || ""))
        .child(h_flex().gap(10).items_center().p(10).rounded(8).bg(t.surface)
          .child(this.button(t, "kd-type", h_flex().gap(6).items_center().child(icon("play", 13, t.accent_foreground)).child("세션에 입력"), (_e, cx) => this.typeIntoAgent({ claude: it.cmd + " ", codex: it.codex ? it.codex + " " : null }, cx), "primary"))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .when(!!d.hint, (e) => e.child(div().truncate().text_size(11).text_color(t.foreground).font_family(settings().font_family ?? "Menlo").child(it.cmd + " " + d.hint)))
            .child(div().text_size(11).text_color(t.dim).child("인자를 붙이고 Enter는 직접 누릅니다."))))
        .child(loc(d.path || ""))
        .when(!!d.path, (e) => e.child(this.md(t, it.key, this.loadText(d.path, cx))));
    } else if (it.kind === "chk") {
      const c = M.CHECK[d.id] || [d.id, ""];
      box.child(title(c[0])).child(h_flex().gap(6).child(this.chip(t, d.ok ? "있음" : M.required(d) ? "빠짐" : "아직 안 씀", null, d.ok ? "ansi2" : M.required(d) ? "ansi3" : "dim")).when(!!d.detail, (e) => e.child(this.chip(t, d.detail))))
        .when(!!d.path, (e) => e.child(loc(d.path)))
        .child(div().p(10).rounded(6).bg(t.surface).text_size(12).text_color(t.muted).child((d.ok || !M.required(d) ? "" : "세팅하려면 → ") + c[1]));
    } else if (it.kind === "run") {
      box.child(h_flex().gap(8).items_center().child(title(d.kind)).child(this.verdict(t, d.verdict))).child(loc(d.path)).child(this.mono(t, this.loadText(d.path, cx)));
    }
    return box;
  }

  fullBtn(t, title, path) {
    return this.button(t, "kd-full", h_flex().gap(6).items_center().child(icon("maximize", 12, t.muted)).child("전체 보기"),
      () => openOverlay({ kind: "dialog", width: 0.8, height: 0.88, mod: "kitdeck", props: { view: { title, path } } }));
  }
  // ---------- full view popup ----------
  renderView(cx) {
    const t = theme(), { view, overlay } = props();
    return v_flex().id("kd-view").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(h_flex().px(16).py(10).gap(10).items_center().border_b_1().border_color(t.border)
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(15).font_semibold().child(view.title || M.base(view.path)))
          .child(div().truncate().text_size(11).text_color(t.dim).font_family(settings().font_family ?? "Menlo").child(view.path)))
        .child(this.button(t, "kd-view-x", "✕ 닫기", () => closeOverlay(overlay))))
      .child(div().id("kd-view-body").flex_1().min_h(0).overflow_y_scrollbar()
        .child(div().px(28).py(18).max_w(960).child(this.md(t, "view", this.loadText(view.path, cx)).text_size(14))));
  }

  render(cx) {
    if (props()?.bar) return this.renderBar(cx);
    if (props()?.view) return this.renderView(cx);
    const t = theme();
    if (this.missing) return this.renderMissing(t);
    const its = this.list(), cur = this.current();
    return v_flex().id("kitdeck").size_full().min_h(0).text_color(t.foreground)
      .child(this.renderTop(t))
      .child(this.renderTabs(t))
      .child(this.renderTools(t))
      .child(v_resizable("kitdeck-split").flex_1().min_h(0).border_t_1().border_color(t.border)
        .child(resizable_panel().size(360).child(this.renderList(t, its, cur)))
        .child(resizable_panel().child(div().size_full().border_t_1().border_color(t.border).child(this.renderPreview(t, cur, cx)))));
  }

  // ---------- popup title bar ----------
  initBar(cx) {
    this.state = "시작 중"; this.sawWork = false; this.doneAt = null; this.closing = false;
    cx.timer.every(700, (cx) => this.barTick(cx));
  }
  barTick(cx) {
    if (this.closing) return;
    const { bar, mode } = props();
    cx.spawn(async (cx) => {
      const r = await hc(["get", bar, "--json"]);
      let g = null;
      try { g = JSON.parse(r.stdout); } catch (_e) { return; }
      if (g.state === "finished") { this.state = "종료 " + g.exit_code; cx.notify(); return; }
      const st = g.status || "running";
      if (mode === "idle") {
        if (st === "working") { this.sawWork = true; this.doneAt = null; }
        else if (st === "blocked") this.doneAt = null;
        else if (this.sawWork && (st === "idle" || st === "done") && !this.doneAt) this.doneAt = Date.now();
        if (this.doneAt && Date.now() - this.doneAt >= 3000) return this.finish(true);
      }
      this.state = ({ working: "작업 중", blocked: "입력 대기", idle: "대기", done: "끝남", running: "실행 중" }[st] || st) + (this.doneAt ? " · 3초 뒤 닫힘" : "");
      cx.notify();
    });
  }
  finish(ok) {
    const { bar, label, overlay } = props();
    this.closing = true;
    run("terminal.kill", { terminal: bar });
    closeOverlay(overlay);
    if (ok) notify({ title: "완료", body: label, level: "success" });
  }
  keep() {
    const { bar, overlay } = props();
    this.closing = true;
    run("terminal.keep", { terminal: bar });
    closeOverlay(overlay);
  }
  renderBar(_cx) {
    const t = theme(), p = props();
    return h_flex().id("kd-bar").size_full().px(10).gap(8).items_center().bg(t.chrome).border_b_1().border_color(t.border).text_size(12)
      .child(icon(p.mode === "idle" ? "sparkles" : "terminal", 13, t.muted))
      .child(div().flex_1().truncate().text_color(t.foreground).child(p.label))
      .child(div().text_color(t.dim).child(this.state))
      .child(this.button(t, "kd-keep", "탭으로 옮기기", () => this.keep()))
      .child(this.button(t, "kd-x", "✕", () => this.finish(false)));
  }
}
