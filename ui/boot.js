// Applies the saved theme, font and pane sizes before the first paint (a file, not inline, so the CSP needs no exception).
(function () {
  var d = document.documentElement, s = localStorage;
  d.dataset.theme = s.getItem("kd.theme") || "graphite";
  d.dataset.font = s.getItem("kd.font") || "system";
  ["sw", "pw", "lh"].forEach(function (k) { var v = s.getItem("kd." + k); if (v) d.style.setProperty("--" + k, v); });
})();
