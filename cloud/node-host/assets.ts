// The Worker's static files (cloud/public, the binding ASSETS) served by this host as Cloudflare serves them:
//   - a path on the Worker's own list (cloud/src/edgeAssets.ts WORKER_FIRST) goes to the Worker, whatever file there is;
//   - any other path is looked up here, and one without a file goes to the Worker;
//   - a file is given to GET and HEAD only, with the headers of cloud/public/_headers and an ETag; a path that spells a
//     file's in another way (/favicon%2Esvg, //favicon.svg) is sent to the plain one.
// The folder is read once, at the start, into a list of its files. Only a path on that list is ever opened: nothing in a
// request becomes the name of a file, so no path leads out of the folder. A link in the folder is not on it.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { matchesWorkerFirst } from "../src/edgeAssets.js";

const TYPES: Record<string, string> = {
  ico: "image/vnd.microsoft.icon", svg: "image/svg+xml", png: "image/png", woff2: "font/woff2", mjs: "text/javascript; charset=utf-8", json: "application/json",
};

/** The one rule of cloud/public/_headers. A second one, or another form of it, is not guessed at. */
function headersOf(text: string): [string, string][] {
  const lines = text.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#"));
  if (lines.shift() !== "/*") throw new Error("cloud/public/_headers does not start with the rule /*");
  return lines.map((l) => {
    const m = /^\s+([A-Za-z-]+):\s*(.+)$/.exec(l);
    if (!m) throw new Error("cloud/public/_headers has a line this server does not know");
    return [m[1]!, m[2]!.trim()];
  });
}

/** As Cloudflare reads a path: each part decoded, and more than one slash as one. null where it does not decode. */
function decoded(path: string): string | null {
  try { return path.split("/").map(decodeURIComponent).join("/").replace(/\/+/g, "/"); } catch { return null; }
}

export interface Assets {
  /** The binding: any file, also the ones only the Worker may read; 404 where there is none. */
  fetch(req: Request): Promise<Response>;
  /** The answer Cloudflare gives before the Worker is asked, or null: the Worker's. */
  first(req: Request): Promise<Response | null>;
}

/** What the pages and the engine cannot do without; `npx tsx cloud/scripts/pdfjs.ts` writes them. */
const NEEDED = ["/assets/pdfjs.mjs", "/assets/inter.woff2", "/assets/mona-sans.woff2", "/assets/sanctions-list.json", "/favicon.svg"];

export function staticFiles(dir: string): Assets {
  const files = new Map<string, { at: string; etag: string; type: string }>();
  const read = (folder: string, path: string): void => {
    for (const n of readdirSync(folder, { withFileTypes: true })) {
      const at = join(folder, n.name), key = `${path}${n.name}`;
      if (n.isDirectory()) read(at, `${key}/`);
      else if (n.isFile() && key !== "/_headers") files.set(key, { at, etag: `"${createHash("sha256").update(readFileSync(at)).digest("hex").slice(0, 32)}"`, type: TYPES[n.name.split(".").at(-1)!] ?? "application/octet-stream" });
    }
  };
  read(dir, "/");
  const missing = NEEDED.filter((f) => !files.has(f));
  if (missing.length) throw new Error(`the static files are not whole (${missing.join(", ")}): run npx tsx cloud/scripts/pdfjs.ts before the build`);
  const always = headersOf(readFileSync(join(dir, "_headers"), "utf8"));

  const answer = async (req: Request): Promise<Response | null> => {
    const url = new URL(req.url), plain = decoded(url.pathname), file = plain === null ? undefined : files.get(plain);
    if (!file) return null;
    if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405, headers: always });
    if (plain !== url.pathname) return new Response(null, { status: 307, headers: [...always, ["location", `${plain}${url.search}`]] });
    const headers: [string, string][] = [["content-type", file.type], ["etag", file.etag], ...always];
    if ((req.headers.get("if-none-match") ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === file.etag)) return new Response(null, { status: 304, headers });
    const bytes = await readFile(file.at);
    return new Response(req.method === "HEAD" ? null : bytes, { status: 200, headers: [...headers, ["content-length", String(bytes.byteLength)]] });
  };

  return {
    fetch: async (req) => (await answer(req)) ?? new Response(null, { status: 404, headers: always }),
    first: async (req) => (matchesWorkerFirst(new URL(req.url).pathname) ? null : answer(req)),
  };
}
