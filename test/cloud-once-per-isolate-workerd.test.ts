// The fault of 21 December 2026 in Cloudflare's own runtime (local workerd): one visitor starts a set-up and leaves
// before it is done, then others ask. Sharing the pending promise, as the cloud did, answers each of them with the error
// production logged; cloud/src/oncePerDb.ts answers them. The old way is kept here as the control: without it this test
// could pass on a runtime that never had the fault.
//
// Runs only with CLOUD_DB=d1 (npm run test:d1), where wrangler's toolchain is installed (npm ci --prefix worker).
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

interface Workerd { dispatchFetch(url: string): Promise<{ text(): Promise<string> }>; dispose(): Promise<void> }
interface MiniflareModule { Miniflare: new (options: unknown) => Workerd; convertV4MiniflareOptions(options: Record<string, unknown>): unknown }
interface Esbuild { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> }

const WORKER = `
import { oncePerDb } from "./cloud/src/oncePerDb.ts";
const sql = { batch: () => new Promise((r) => setTimeout(r, 300)) };
let pending = null;
const setUp = { "/shared": () => (pending ??= sql.batch([])), "/once": ((once) => () => once(sql))(oncePerDb(["CREATE TABLE IF NOT EXISTS x (a)"])) };
export default { async fetch(req) {
  const u = new URL(req.url);
  if (u.search === "?leave") { setUp[u.pathname]().catch(() => {}); return new Response("left"); }
  try { await setUp[u.pathname](); return new Response("answered"); } catch (e) { return new Response(e.message); }
} };`;

describe("a visitor who leaves during a cold start (local workerd)", () => {
  if (process.env.CLOUD_DB !== "d1") {
    it.skip("skipped in the plain run: it needs wrangler's toolchain and runs with npm run test:d1", () => undefined);
    return;
  }
  let workerd: Workerd | undefined;

  beforeAll(async () => {
    const wrangler = createRequire(createRequire(resolve("worker/package.json")).resolve("wrangler"));
    const { Miniflare, convertV4MiniflareOptions } = wrangler("miniflare") as MiniflareModule;
    const { build } = wrangler("esbuild") as Esbuild;
    const out = await build({ stdin: { contents: WORKER, resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, format: "esm" });
    workerd = new Miniflare(convertV4MiniflareOptions({
      cf: false, host: "127.0.0.1", port: 0, verbose: false, name: "once", compatibilityDate: "2026-10-01",
      modules: [{ type: "ESModule", path: "worker.js", contents: out.outputFiles[0]!.text }],
    }));
  }, 60_000);
  afterAll(async () => { await workerd?.dispose(); });

  const ask = async (path: string) => (await workerd!.dispatchFetch(`http://localhost${path}`)).text();
  const afterOneLeft = async (path: string) => { expect(await ask(`${path}?leave`)).toBe("left"); return [await ask(path), await ask(path)]; };

  it("takes everyone down where the pending promise is shared (the control)", async () => {
    for (const a of await afterOneLeft("/shared")) expect(a).toMatch(/created by a request that has since ended/);
  }, 30_000);

  it("takes nobody down with oncePerDb", async () => {
    expect(await afterOneLeft("/once")).toEqual(["answered", "answered"]);
  }, 30_000);
});
