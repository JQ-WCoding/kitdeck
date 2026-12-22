import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { LoaderCircle } from "lucide-react";
import { highlight } from "./highlight";
import { fileUrl } from "./model";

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

export default function Markdown({ text, path }: { text: string | null; path: string }) {
  const html = useMemo(() => (text == null ? null : render(text, path)), [text, path]);
  if (html == null) return <div className="empty" role="status"><LoaderCircle aria-label="문서를 불러오는 중" />문서를 불러오는 중…</div>;
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
