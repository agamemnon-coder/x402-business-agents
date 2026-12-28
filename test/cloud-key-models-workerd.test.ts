// The reading of the FIDO Alliance's list (cloud/src/keyModelsFetch.ts) in Cloudflare's own runtime (local workerd): its
// certificate reader, its signature check and its memory are not Node's. A list as large as the real one (11.6 MB on
// 26 Dec 2026) is read there, and one changed byte is refused there too.
//
// Runs only with CLOUD_DB=d1 (npm run test:d1), where wrangler's toolchain is installed (npm ci --prefix worker).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MDS_FILE_URL } from "../src/passkey/mdsWhere.js";
import { fidoSigner } from "./fakes/fidoMds.js";
import { mdsBlob, mdsCrl, mdsEntryFor } from "./support/mds.js";

interface Workerd { dispatchFetch(url: string): Promise<{ json(): Promise<unknown> }>; dispose(): Promise<void> }
interface MiniflareModule { Miniflare: new (options: unknown) => Workerd; convertV4MiniflareOptions(options: Record<string, unknown>): unknown }
interface Esbuild { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> }

const MODEL = "6a5f1c3e-1111-4222-8333-444455556666";
/** Each host is asked at the test's own server, under its name; the root is the test's. */
const worker = (root: string) => `
import { fetchKeyModels } from "./cloud/src/keyModelsFetch.ts";
export default { async fetch(req) {
  const q = new URL(req.url).searchParams, at = "http://127.0.0.1:" + q.get("port") + "/" + q.get("file") + "/";
  const ask = (u, i) => { const x = new URL(u); return fetch(at + x.host + x.pathname, i); };
  try { return Response.json(await fetchKeyModels(ask, new Date(), { roots: [${JSON.stringify(root)}] })); } catch (e) { return Response.json({ refused: e.code ?? "error", message: e.message }); }
} };`;

describe("the FIDO Alliance's list, read in local workerd", () => {
  if (process.env.CLOUD_DB !== "d1") {
    it.skip("skipped in the plain run: it needs wrangler's toolchain and runs with npm run test:d1", () => undefined);
    return;
  }
  let workerd: Workerd | undefined, server: Server | undefined, bytes = 0;

  beforeAll(async () => {
    const s = fidoSigner(), day = (n: number) => new Date(Date.now() + n * 86_400_000), icon = "A".repeat(20_000);
    const entries = Array.from({ length: 560 }, (_, i) => ({ ...mdsEntryFor(i === 300 ? MODEL : `${String(i).padStart(8, "0")}-1111-4222-8333-444455556666`, [], i === 300 ? [{ status: "REVOKED" }] : undefined, "Bad {Key} \"5\""), icon }));
    const jws = mdsBlob(s, { no: 312, nextUpdate: day(20).toISOString().slice(0, 10), entries }), cut = Math.floor(jws.length / 2);
    bytes = jws.length;
    const files: Record<string, string> = { good: jws, changed: `${jws.slice(0, cut)}${jws[cut] === "A" ? "B" : "A"}${jws.slice(cut + 1)}` };
    const crl = Buffer.from(mdsCrl(s.root, { thisUpdate: day(-5), nextUpdate: day(100) }));
    server = createServer((q, a) => {
      const [, file, host] = q.url!.split("/");
      if (host === "mds3.fidoalliance.org") a.writeHead(301, { location: MDS_FILE_URL }).end();
      else a.end(host === "mds.fidoalliance.org" ? files[file!] : crl);
    });
    await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
    const wrangler = createRequire(createRequire(resolve("worker/package.json")).resolve("wrangler"));
    const { Miniflare, convertV4MiniflareOptions } = wrangler("miniflare") as MiniflareModule;
    const { build } = wrangler("esbuild") as Esbuild;
    const out = await build({ stdin: { contents: worker(s.root.pem), resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, format: "esm", platform: "node", conditions: ["workerd", "worker"] });
    workerd = new Miniflare(convertV4MiniflareOptions({
      cf: false, host: "127.0.0.1", port: 0, verbose: false, name: "keymodels", compatibilityDate: "2026-10-01", compatibilityFlags: ["nodejs_compat"],
      modules: [{ type: "ESModule", path: "worker.js", contents: out.outputFiles[0]!.text }],
    }));
  }, 60_000);
  afterAll(async () => { await workerd?.dispose(); server?.close(); });

  const ask = async (file: string) => (await workerd!.dispatchFetch(`http://localhost/?file=${file}&port=${(server!.address() as AddressInfo).port}`)).json();
  it("reads a list of the real one's size, and refuses it with one byte changed", async () => {
    expect(bytes).toBeGreaterThan(11_000_000);
    expect(await ask("good")).toMatchObject({ no: 312, entries: 560, bytes, models: [{ aaguid: MODEL, status: "REVOKED", description: "Bad {Key} \"5\"" }] });
    expect(await ask("changed")).toMatchObject({ refused: "not_verified", message: expect.stringMatching(/signature does not verify/) as string });
  }, 60_000);
});
