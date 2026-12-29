// The Node server's static files (cloud/node-host/assets.ts) held to Cloudflare's own: the same requests asked of both, over
// the same folder and the same list of paths the Worker answers first, and the answers compared. Cloudflare's side is
// its real asset server in local workerd, before a Worker that only says it was reached.
//
// Runs only with CLOUD_DB=d1 (npm run test:d1), where wrangler's toolchain is installed (npm ci --prefix worker).
// Local only: no network, no Cloudflare account, nothing kept.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { staticFiles } from "../cloud/node-host/assets.js";
import { HttpHost } from "../cloud/node-host/server.js";
import { EDGE_ASSETS, WORKER_FIRST } from "../cloud/src/edgeAssets.js";
import { publicFolder } from "./support/nodeHttpHost.js";

interface Workerd { ready: Promise<void>; url: Promise<URL>; dispose(): Promise<void> }
interface Wrangler { unstable_startWorker(options: { config: string; dev: Record<string, unknown> }): Promise<Workerd> }

const D1 = process.env.CLOUD_DB === "d1", ORIGIN = "https://cloud.test";
const ASKED: [method: string, path: string, headers?: Record<string, string>][] = [
  ...Object.keys(EDGE_ASSETS).flatMap((p): [string, string][] => [["GET", p], ["HEAD", p]]),
  ...WORKER_FIRST.map((p): [string, string] => ["GET", p.replaceAll("*", "x")]),
  ["POST", "/favicon.svg"], ["DELETE", "/favicon.svg"], ["OPTIONS", "/favicon.svg"], ["GET", "/favicon.svg?a=1"],
  ["GET", "//favicon.svg"], ["GET", "/favicon%2Esvg"], ["GET", "/favicon%2Esvg?a=1"], ["GET", "/%2e%2e/favicon.svg"], ["GET", "/favicon.svg/"], ["GET", "/FAVICON.svg"],
  ["GET", "/_headers"], ["GET", "/assets"], ["GET", "/assets/"], ["GET", "/none.svg"], ["POST", "/none"], ["GET", "/index.html"],
  ["GET", "/assets/%73anctions-list.json"], ["GET", "/assets//sanctions-list.json"], ["GET", "/..%2fw.js"], ["GET", "/%2e%2e%2fw.js"], ["GET", "/assets/..%2f..%2fw.js"],
  ["GET", "/favicon.svg", { range: "bytes=0-3" }],
];

describe.skipIf(!D1)("static files, beside Cloudflare's own asset server (local workerd)", () => {
  let dir: string, workerd: Workerd | undefined, theirs: number, ours: number, http: HttpHost;
  beforeAll(async () => {
    for (const k of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY", "all_proxy"]) delete process.env[k];
    process.env.WRANGLER_SEND_METRICS = "false";
    process.env.CLOUDFLARE_CF_FETCH_ENABLED = "false";
    dir = mkdtempSync(join(tmpdir(), "purser-assets-"));
    const folder = publicFolder(join(dir, "public"));
    writeFileSync(join(dir, "w.js"), "export default { fetch: () => new Response('the worker', { status: 418 }) };");
    writeFileSync(join(dir, "wrangler.json"), JSON.stringify({ name: "assets", main: join(dir, "w.js"), compatibility_date: "2026-10-01", assets: { directory: folder, binding: "ASSETS", run_worker_first: [...WORKER_FIRST] } }));
    const wrangler = createRequire(resolve("worker/package.json"))("wrangler") as Wrangler;
    workerd = await wrangler.unstable_startWorker({ config: join(dir, "wrangler.json"), dev: { persist: false, watch: false, remote: false, inspector: false, logLevel: "error", server: { hostname: "127.0.0.1", port: 0 } } });
    await workerd.ready;
    theirs = Number((await workerd.url).port);
    const files = staticFiles(folder);
    http = new HttpHost({ port: 0, address: "127.0.0.1", origin: ORIGIN, trusted: null });
    http.serve(async (r) => (await files.first(r)) ?? new Response("the worker", { status: 418 }), async () => undefined);
    ours = await http.listen();
  }, 120_000);
  afterAll(async () => {
    await http?.quiet(100);
    await Promise.race([workerd?.dispose().catch(() => undefined), new Promise((r) => setTimeout(r, 10_000))]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const ask = (port: number, method: string, path: string, headers: Record<string, string> = {}) => new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((ok, no) => {
    const q = request({ host: "127.0.0.1", port, method, path, headers }, (r) => { const parts: Buffer[] = []; r.on("data", (b: Buffer) => parts.push(b)); r.on("end", () => { ok({ status: r.statusCode!, headers: r.headers, body: Buffer.concat(parts).toString("base64") }); }); });
    q.on("error", no);
    q.end();
  });
  /** What may differ: the hash in the ETag is another one, the connection is another server's, and a type may name its letters. */
  const plain = (h: Record<string, unknown>) => Object.fromEntries(Object.entries(h).filter(([k]) => !["etag", "date", "connection", "keep-alive", "cf-cache-status", "transfer-encoding", "content-length", "vary"].includes(k)).map(([k, v]) => [k, k === "content-type" ? String(v).split(";")[0] : v]));

  it.each(ASKED)("%s %s", async (method, path, headers) => {
    const [a, b] = await Promise.all([ask(theirs, method, path, headers), ask(ours, method, path, headers)]);
    expect({ ...b, headers: plain(b.headers) }).toEqual({ ...a, headers: plain(a.headers) });
  });

  it("an unchanged file is not sent again, by either", async () => {
    for (const port of [theirs, ours]) {
      const etag = (await ask(port, "GET", "/favicon.svg")).headers.etag as string;
      expect(await Promise.all([etag, `W/${etag}`].map(async (t) => (await ask(port, "GET", "/favicon.svg", { "if-none-match": t })).status))).toEqual([304, 304]);
    }
  });
});
