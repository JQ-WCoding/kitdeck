import { net, protocol } from "electron";
import { createHmac, randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// kdfile://f/<path>: the files a preview draws instead of reading as text (an HTML page with its styles and images,
// a PDF, an image). A page comes with its own policy: no scripts and nothing from outside, unless it was asked for with
// ?live=<its key> (the user's button; the key is for that file alone, so no page can ask for itself or for another).
// Either way it is sandboxed: its origin is its own, away from this window and its preload API.
const secret = randomBytes(32);
// resolve: on Windows the window asks with C:\x and the URL gives C:/x.
export const liveKey = (path: string) => createHmac("sha256", secret).update(resolve(path)).digest("hex");
const LOCAL = "kdfile: data: blob:";
const STILL = `sandbox allow-popups; default-src 'none'; style-src ${LOCAL} 'unsafe-inline'; img-src ${LOCAL}; font-src ${LOCAL}; media-src ${LOCAL}`;
// Scripts from the page's own folder or the web, not from elsewhere on the disk: a script file run here can be read here.
const live = (dir: string) => `sandbox allow-scripts; default-src ${LOCAL} https: 'unsafe-inline'; connect-src https: data: blob:; `
  + `script-src kdfile://f${dir.split("/").map(encodeURIComponent).join("/")}/ https: data: blob: 'unsafe-inline' 'unsafe-eval'`;

// Before the app is ready.
export const declareFiles = () => protocol.registerSchemesAsPrivileged([{ scheme: "kdfile", privileges: { standard: true, secure: true, stream: true, corsEnabled: true } }]);

export const serveFiles = () => protocol.handle("kdfile", async (req) => {
  try {
    const url = new URL(req.url);
    // An encoded slash would lead out of the folder a page's scripts are held to: the policy sees one name, the disk a path.
    if ((process.platform === "win32" ? /%2f|%5c/i : /%2f/i).test(url.pathname)) return new Response(null, { status: 404 });
    const path = decodeURIComponent(url.pathname).replace(/^\/(?=[A-Za-z]:)/, ""); // /C:/x on Windows
    // Only plain files: opening a pipe or device would hang.
    if (req.method !== "GET" || !(await stat(path)).isFile()) return new Response(null, { status: 404 });
    const file = await net.fetch(pathToFileURL(path).href);
    const headers = new Headers({ "content-type": file.headers.get("content-type") || "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    if (!/\.pdf$/i.test(path)) headers.set("content-security-policy", url.searchParams.get("live") === liveKey(path) ? live(decodeURIComponent(url.pathname).replace(/\/[^/]*$/, "")) : STILL);
    // A sandboxed page may load fonts only with this header.
    if (/\.(woff2?|ttf|otf)$/i.test(path)) headers.set("access-control-allow-origin", "*");
    return new Response(file.body, { headers });
  } catch { return new Response(null, { status: 404 }); }
});
