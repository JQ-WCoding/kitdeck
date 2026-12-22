import hljs from "highlight.js/lib/common";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import groovy from "highlight.js/lib/languages/groovy";
import powershell from "highlight.js/lib/languages/powershell";
import properties from "highlight.js/lib/languages/properties";
import { base } from "./model";

for (const [name, lang] of Object.entries({ dockerfile, groovy, powershell, properties })) hljs.registerLanguage(name, lang);
// Names and extensions highlight.js does not know by itself.
const ALSO = new Map(Object.entries({ "cargo.lock": "toml", gradle: "groovy", jsonc: "json", vue: "xml", jsp: "xml", env: "properties", pks: "sql", pkb: "sql", prc: "sql" }));
// Colouring blocks the window while it runs, so a bigger file stays plain.
const MAX = 300_000;

export function langOf(path: string): string | undefined {
  const name = base(path).toLowerCase(), ext = name.split(".").pop()!;
  return [ALSO.get(name), ALSO.get(ext), ext].find((l) => l && hljs.getLanguage(l));
}
// The text as HTML (escaped by highlight.js) with its parts marked, or null when it stays plain.
export function highlight(text: string, lang?: string): string | null {
  return lang && text.length <= MAX && hljs.getLanguage(lang) ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value : null;
}
