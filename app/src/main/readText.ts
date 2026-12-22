import { closeSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";

const MAX = 4 << 20, TAIL = 256 << 10;

// A file's text for the panel preview: the whole file up to 4 MB, or its last `tail` lines at any size
// (read from the end, at most 256 KB).
export function readText(path: string, tail?: number): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    if (!tail) return size > MAX ? "(4 MB 넘는 파일은 미리 보지 않습니다)" : readFileSync(fd, "utf8");
    const from = Math.max(0, size - TAIL), buf = Buffer.alloc(size - from);
    const text = buf.toString("utf8", 0, readSync(fd, buf, 0, buf.length, from));
    // Starting mid-file, the first line is cut (maybe inside a character), so it is dropped.
    return (from ? text.slice(text.indexOf("\n") + 1) : text).split("\n").slice(-tail).join("\n");
  } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}
