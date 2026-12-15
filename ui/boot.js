// Applies saved look before the first paint (a file, not inline, so the CSP needs no exception).
// kd.theme is "auto" (follow the system light/dark), or a theme name.
(function () {
  var d = document.documentElement, s = localStorage;
  var pref = s.getItem("kd.theme") || "auto";
  if (["auto", "graphite", "ink", "graphite-light", "paper"].indexOf(pref) < 0) pref = "auto";
  var light = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  d.dataset.theme = pref === "auto" ? (light ? "graphite-light" : "graphite") : pref;
  d.dataset.font = s.getItem("kd.font") || "system";
  var lang = s.getItem("kd.lang") || "auto";
  d.lang = lang === "auto" ? ((navigator.language || "").toLowerCase().indexOf("ko") === 0 ? "ko" : "en") : lang;
  ["sw", "pw", "lh"].forEach(function (k) { var v = s.getItem("kd." + k); if (v) d.style.setProperty("--" + k, v); });
  var side = s.getItem("kd.side");
  if (side === "rail" || side === "hidden") document.addEventListener("DOMContentLoaded", function () { document.body.classList.add(side === "rail" ? "siderail" : "noside"); });
})();
