// Small markdown renderer for analysis docs and rule docs: headings, tables, lists, checkboxes, code.
(function () {
  'use strict';
  var BT = String.fromCharCode(96);
  var NUL = String.fromCharCode(0);
  var FENCE = BT + BT + BT;
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function inline(s) {
    var codes = [];
    var out = esc(s).replace(new RegExp(BT + '([^' + BT + ']+)' + BT, 'g'), function (_, c) {
      codes.push(c);
      return NUL + (codes.length - 1) + NUL;
    });
    out = out.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<span class="lnk" title="$2">$1</span>');
    return out.replace(new RegExp(NUL + '(\\d+)' + NUL, 'g'), function (_, i) { return '<code>' + codes[+i] + '</code>'; });
  }
  function cells(line) {
    var s = line.trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.split('|').map(function (c) { return c.trim(); });
  }
  var LIST = /^\s*([-*]|\d+\.)\s+/;
  function render(text) {
    var lines = String(text).replace(/\r/g, '').split('\n');
    var html = [], para = [], i = 0;
    function flush() {
      if (para.length) { html.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; }
    }
    while (i < lines.length) {
      var l = lines[i];
      if (l.trim().indexOf(FENCE) === 0) {
        flush();
        var buf = [];
        i++;
        while (i < lines.length && lines[i].trim().indexOf(FENCE) !== 0) { buf.push(lines[i]); i++; }
        i++;
        html.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
        continue;
      }
      var h = /^(#{1,6})\s+(.*)$/.exec(l);
      if (h) {
        flush();
        var n = Math.min(h[1].length, 4);
        html.push('<h' + n + '>' + inline(h[2]) + '</h' + n + '>');
        i++;
        continue;
      }
      if (/^\s*\|/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        flush();
        var head = cells(l), rows = [];
        i += 2;
        while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(cells(lines[i])); i++; }
        html.push('<table><thead><tr>' + head.map(function (c) { return '<th>' + inline(c) + '</th>'; }).join('') +
          '</tr></thead><tbody>' + rows.map(function (r) {
            return '<tr>' + r.map(function (c) { return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>';
          }).join('') + '</tbody></table>');
        continue;
      }
      if (LIST.test(l)) {
        flush();
        var items = [];
        while (i < lines.length && LIST.test(lines[i])) {
          var t = lines[i].replace(LIST, '');
          var m = /^\[( |x|X)\]\s*(.*)$/.exec(t);
          items.push(m ? '<li class="todo">' + (m[1] === ' ' ? '☐ ' : '☑ ') + inline(m[2]) + '</li>' : '<li>' + inline(t) + '</li>');
          i++;
        }
        html.push('<ul>' + items.join('') + '</ul>');
        continue;
      }
      if (/^\s*>/.test(l)) { flush(); html.push('<blockquote>' + inline(l.replace(/^\s*>\s?/, '')) + '</blockquote>'); i++; continue; }
      if (!l.trim()) { flush(); i++; continue; }
      para.push(l.trim());
      i++;
    }
    flush();
    return html.join('\n');
  }
  window.kitMd = { render: render, esc: esc };
})();
