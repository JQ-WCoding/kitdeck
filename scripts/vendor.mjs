// Copies the terminal widget (xterm.js) from node_modules into ui/vendor; the UI has no bundler.
import { copyFileSync, mkdirSync } from 'node:fs';
const out = new URL('../ui/vendor/', import.meta.url);
mkdirSync(out, { recursive: true });
for (const f of ['@xterm/xterm/lib/xterm.js', '@xterm/xterm/css/xterm.css', '@xterm/addon-fit/lib/addon-fit.js']) {
  copyFileSync(new URL('../node_modules/' + f, import.meta.url), new URL(f.split('/').pop(), out));
}
