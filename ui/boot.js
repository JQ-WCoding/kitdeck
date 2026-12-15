// Applies the saved theme before the first paint (a file, not inline, so the CSP needs no exception).
document.documentElement.dataset.theme = localStorage.getItem("kd.theme") || "graphite";
