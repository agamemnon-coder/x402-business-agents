// Measures the zk guard's WebAssembly verifier (verified/zk/verify-wasm/purser_zk_verify.wasm) on the committed receipt:
// in Node (src/verified/zkGuard.ts, the pinned module), and in local workerd through Miniflare when wrangler's
// toolchain is installed (npm ci --prefix worker), as a Cloudflare Worker would run it. Writes JSON to stdout, which
// verified/zk/record.sh folds into verified/zk/zk-record.json. Local only: no network. docs/security/zk-engine.md.
//   npx tsx scripts/zk-verify-timing.ts > verify-timing.json
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkZkGuard, loadZkGuardVerifier, ZK_GUARD_IMAGE_ID, ZK_VERIFY_WASM_URL, type ZkJournal } from "../src/verified/zkGuard.js";

const fix = (name: string) => fileURLToPath(new URL(`../verified/zk/fixtures/${name}`, import.meta.url));
const receipt = new Uint8Array(readFileSync(fix("signed.receipt.bin")));
const journal = JSON.parse(readFileSync(fix("signed.journal.json"), "utf8")) as ZkJournal;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

const verify = await loadZkGuardVerifier();
const node: number[] = [];
for (let i = 0; i < 20; i++) {
  const t = performance.now();
  const v = verify(receipt);
  node.push(performance.now() - t);
  if (!checkZkGuard(v, journal).ok) throw new Error(`the committed receipt does not verify in Node: ${JSON.stringify(v)}`);
}
const flipped = Uint8Array.from(receipt);
flipped[Math.floor(flipped.length / 2)] = flipped[Math.floor(flipped.length / 2)]! ^ 1;
if (verify(flipped).ok) throw new Error("a flipped receipt verified");

let workerd: Record<string, unknown> = { ran: false, why: "wrangler's toolchain is not installed (npm ci --prefix worker)" };
try {
  for (const k of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY", "all_proxy"]) delete process.env[k];
  const wrangler = createRequire(createRequire(resolve(process.env.WORKER_DIR ?? "worker", "package.json")).resolve("wrangler"));
  const { Miniflare, convertV4MiniflareOptions } = wrangler("miniflare") as { Miniflare: new (o: unknown) => { dispatchFetch(u: string, i?: RequestInit): Promise<Response>; dispose(): Promise<void> }; convertV4MiniflareOptions(o: Record<string, unknown>): unknown };
  // The Worker instantiates the module it is bound to and verifies the receipt it is sent: what a Worker of Purser's
  // would do, with the image id pinned in its own code.
  const script = `import mod from "./verify.wasm";
const inst = new WebAssembly.Instance(mod, {});
const x = inst.exports;
export default { async fetch(req) {
  const receipt = new Uint8Array(await req.arrayBuffer());
  let b = ""; for (let i = 0; i < receipt.length; i += 32768) b += String.fromCharCode(...receipt.subarray(i, i + 32768));
  const bytes = new TextEncoder().encode(JSON.stringify({ receipt_b64: btoa(b), image_id: ${JSON.stringify(ZK_GUARD_IMAGE_ID)} }));
  const t = Date.now();
  const at = x.input(bytes.length); new Uint8Array(x.memory.buffer, at, bytes.length).set(bytes);
  const n = x.run(1);
  const out = JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.output_ptr(), n)));
  return Response.json({ ...out, ms: Date.now() - t });
} };`;
  const mf = new Miniflare(convertV4MiniflareOptions({
    cf: false, host: "127.0.0.1", port: 0, verbose: false, name: "zk-verify", compatibilityDate: "2026-10-01",
    modules: [{ type: "ESModule", path: "worker.js", contents: script }, { type: "CompiledWasm", path: "verify.wasm", contents: readFileSync(ZK_VERIFY_WASM_URL) }],
  }));
  try {
    const answers: { ok: boolean; ms: number; journal?: ZkJournal }[] = [];
    for (let i = 0; i < 10; i++) answers.push(await (await mf.dispatchFetch("http://localhost/", { method: "POST", body: receipt })).json() as { ok: boolean; ms: number; journal?: ZkJournal });
    const bad = await (await mf.dispatchFetch("http://localhost/", { method: "POST", body: flipped })).json() as { ok: boolean };
    workerd = {
      ran: true,
      verified: answers.every((a) => a.ok && JSON.stringify(a.journal) === JSON.stringify(journal)),
      flipped_refused: bad.ok === false,
      // Date.now() in a Worker only advances across I/O, so a time measured inside one request may read 0: the median
      // of what it reports, as reported.
      ms_reported: answers.map((a) => a.ms),
      miniflare: (wrangler("miniflare/package.json") as { version: string }).version,
    };
  } finally {
    await mf.dispose();
  }
} catch (e) {
  if ((workerd as { ran: boolean }).ran !== true) workerd = { ran: false, why: (e as Error).message.slice(0, 300) };
}

console.log(JSON.stringify({
  wasm_bytes: statSync(ZK_VERIFY_WASM_URL).size,
  receipt_bytes: receipt.length,
  node: { runs: node.length, first_ms: Math.round(node[0]!), median_ms: Math.round(median(node.slice(1))), node: process.version },
  workerd,
}, null, 1));
