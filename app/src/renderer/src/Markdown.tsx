import { marked } from "marked";
import DOMPurify from "dompurify";
import { LoaderCircle } from "lucide-react";

// Repo docs are rendered as HTML only after DOMPurify: the window has a preload API that can type into terminals.
export default function Markdown({ text }: { text: string | null | undefined }) {
  if (text == null) return <div className="empty" role="status"><LoaderCircle aria-label="문서를 불러오는 중" />문서를 불러오는 중…</div>;
  const html = DOMPurify.sanitize(marked.parse(text.replace(/^---\n[\s\S]*?\n---\n/, ""), { async: false }) as string);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
