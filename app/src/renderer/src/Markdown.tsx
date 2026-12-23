import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { LoaderCircle } from "lucide-react";
import { highlight } from "./highlight";
import { fileUrl, linkedFile } from "./model";

// Repo docs are rendered as HTML only after DOMPurify: the window has a preload API that can type into terminals.
function render(text: string, path: string): string {
  const doc = document.createElement("template"); // inert: nothing loads before it is shown
  doc.innerHTML = DOMPurify.sanitize(marked.parse(text.replace(/^---\n[\s\S]*?\n---\n/, ""), { async: false }) as string);
  // Images are written relative to the document.
  for (const img of doc.content.querySelectorAll("img[src]")) try { img.setAttribute("src", new URL(img.getAttribute("src")!, fileUrl(path)).href); } catch { /* left as written */ }
  for (const code of doc.content.querySelectorAll("pre > code[class*=language-]")) {
    const html = highlight(code.textContent || "", /language-([\w+#-]+)/.exec(code.className)?.[1]);
    if (html != null) code.innerHTML = html;
  }
  return doc.innerHTML;
}

// Headings are named as on GitHub: lower case, punctuation dropped, spaces as dashes, -1, -2 … on a repeated one.
function scrollTo(doc: Element, hash: string) {
  const seen: Record<string, number> = {};
  const named = (h: Element) => {
    const s = h.textContent!.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replace(/ /g, "-"), n = seen[s] ?? 0;
    seen[s] = n + 1;
    return (n ? s + "-" + n : s) === hash.toLowerCase();
  };
  ([...doc.querySelectorAll("h1, h2, h3, h4, h5, h6")].find(named) ?? [...doc.querySelectorAll("[id]")].find((e) => e.id === hash))?.scrollIntoView({ block: "start" });
}

// onLink: opens the file a link leads to.
export default function Markdown({ text, path, onLink }: { text: string | null; path: string; onLink?: (file: string) => void }) {
  const html = useMemo(() => (text == null ? null : render(text, path)), [text, path]);
  if (html == null) return <div className="empty" role="status"><LoaderCircle aria-label="문서를 불러오는 중" />문서를 불러오는 중…</div>;
  // Followed by the window itself, a link would leave the app: it asks to close every session first.
  const follow = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href");
    if (!href) return;
    try {
      const file = linkedFile(path, href);
      if (file == null) window.kd.openExternal(new URL(href, fileUrl(path)).href);
      else if (file === path) scrollTo(e.currentTarget, decodeURIComponent(/#(.*)$/.exec(href)?.[1] ?? ""));
      else onLink?.(file);
    } catch { /* not an address */ }
  };
  return <div className="md" onClick={follow} dangerouslySetInnerHTML={{ __html: html }} />;
}
