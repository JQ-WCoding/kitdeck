import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import type { FileEntry, FileList } from "../shared/ipc";

// What the panel's 파일 tab reads: one folder at a time, and a search by name over the whole project.
const ROWS = 1000, HITS = 200, WALK = 50000;
const HIDDEN = [".git", ".DS_Store"];
// macOS may store Korean names decomposed (NFD); shown and matched composed, opened as stored.
const nfc = (s: string) => s.normalize("NFC");

export async function listDir(dir: string): Promise<FileList | null> {
  try {
    const found = (await readdir(dir, { withFileTypes: true })).filter((d) => !HIDDEN.includes(d.name));
    const all = (await Promise.all(found.map(async (d): Promise<FileEntry | null> => {
      const path = join(dir, d.name);
      const s = d.isSymbolicLink() ? await stat(path).catch(() => null) : d;
      // Pipes and devices are left out: opening one to preview it would hang the app.
      if (s && !s.isDirectory() && !s.isFile()) return null;
      return { name: nfc(d.name), path, dir: !!s?.isDirectory() };
    }))).filter((e) => e !== null);
    all.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    return { items: all.slice(0, ROWS), more: Math.max(0, all.length - ROWS) };
  } catch { return null; }
}

// Tracked and new files, without the ignored ones; null outside a Git repo. A nested repo is listed as "dir/" and skipped.
const gitFiles = (root: string) => new Promise<string[] | null>((res) =>
  execFile("git", ["ls-files", "-z", "-co", "--exclude-standard"], { cwd: root, maxBuffer: 64 << 20 }, (err, out) =>
    res(err ? null : [...new Set(out.split("\0"))].filter((p) => p && !p.endsWith("/")))));

async function walk(root: string): Promise<{ paths: string[]; partial: boolean }> {
  const paths: string[] = [], dirs = [root];
  for (let i = 0; i < dirs.length; i++) {
    for (const d of await readdir(dirs[i], { withFileTypes: true }).catch(() => [])) {
      if (d.isDirectory()) { if (d.name !== "node_modules" && !HIDDEN.includes(d.name)) dirs.push(join(dirs[i], d.name)); }
      else if (d.isFile()) paths.push(relative(root, join(dirs[i], d.name)));
    }
    if (paths.length + dirs.length > WALK) return { paths, partial: true };
  }
  return { paths, partial: false };
}

export async function findFiles(root: string, query: string): Promise<FileList> {
  const q = nfc(query).toLowerCase().replace(/\\/g, "/");
  const git = await gitFiles(root);
  const { paths, partial } = git ? { paths: git, partial: false } : await walk(root);
  const hits = paths.map((p) => ({ p, name: nfc(p).replace(/\\/g, "/") })).filter((h) => h.name.toLowerCase().includes(q));
  // A match in the file's own name comes before one in its folders, then the shorter path.
  const inName = (h: { name: string }) => Number(basename(h.name).toLowerCase().includes(q));
  hits.sort((a, b) => inName(b) - inName(a) || a.name.length - b.name.length || a.name.localeCompare(b.name));
  // Git also lists files deleted from disk and submodule folders; only what can be read is shown.
  const items = await Promise.all(hits.slice(0, HITS).map(async (h): Promise<FileEntry | null> => {
    const path = join(root, h.p);
    return (await stat(path).catch(() => null))?.isFile() ? { name: h.name, path, dir: false } : null;
  }));
  return { items: items.filter((e) => e !== null), more: Math.max(0, hits.length - HITS), partial };
}
