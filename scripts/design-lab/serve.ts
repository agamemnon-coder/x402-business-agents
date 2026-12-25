// Serves the three directions: npx tsx scripts/design-lab/serve.ts [port]
//   /paper  /bar  /line     with ?lang=nl and ?theme=dark|light
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { bar } from "./bar.js";
import { page, read, type Direction } from "./kit.js";
import { line } from "./line.js";
import { paper } from "./paper.js";

export const DIRECTIONS: readonly Direction[] = [paper, bar, line];
const FONT = readFileSync(new URL("../../src/ui/mona-sans.woff2", import.meta.url));
/** A script as it is sent: a file of this folder, or what the direction builds from the repository's own code. */
const script = (d: Direction, file: string): string | null => (!d.scripts.includes(file) ? null : file === "data.js" ? d.data?.() ?? null : read(file));

export function startLab(port: number): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://lab.local"), [, name, file] = u.pathname.split("/"), d = DIRECTIONS.find((x) => x.name === name);
    const send = (type: string, body: string | Buffer, zip = true) => { res.setHeader("Content-Type", type); if (zip) res.setHeader("Content-Encoding", "gzip"); res.end(zip ? gzipSync(body) : body); };
    if (u.pathname === "/font.woff2") { res.setHeader("Cache-Control", "max-age=600"); return send("font/woff2", FONT, false); }
    if (d && file) { const s = script(d, file); if (s) return send("text/javascript; charset=utf-8", s); }
    else if (d) {
      const theme = u.searchParams.get("theme"), html = page(d, u.searchParams.get("lang") === "nl" ? "nl" : "en", theme === "dark" || theme === "light" ? theme : "auto");
      const style = createHash("sha256").update(/<style>([\s\S]*?)<\/style>/.exec(html)![1]!).digest("base64");
      res.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'self'; style-src 'sha256-${style}'; font-src 'self'; img-src 'self' data:; base-uri 'none'`);
      return send("text/html; charset=utf-8", html);
    }
    if (u.pathname === "/") return send("text/html; charset=utf-8", `<!DOCTYPE html><title>Design lab</title>${DIRECTIONS.map((x) => `<p><a href="/${x.name}">${x.name}</a>`).join("")}`);
    res.statusCode = 404; res.end();
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => { const a = server.address(); ok({ server, url: `http://localhost:${typeof a === "object" && a ? a.port : port}` }); }));
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) console.log((await startLab(Number(process.argv[2] ?? 4400))).url);
