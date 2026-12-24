// What the post-quantum half of an approval costs in a browser on a slowed-down CPU: key generation, signing and
// verification of ML-DSA-87, the module's size on the wire, and the bytes one approval adds. It serves the committed
// worker (cloud/src/pqWorker.gen.ts, the bytes Purser Cloud serves) from a localhost server and runs it in Chromium.
//
//   node scripts/crypto-check/pq-phone-bench.mjs [--warm 50] [--cold 6] [--rates 1,4,6] [--json <file>]
//
// Needs Playwright and its Chromium (`npx playwright install chromium`, or a global install that has its browser).
//
// This is an emulation, not a phone. Chromium's CPU throttling (CDP Emulation.setCPUThrottlingRate) makes the page's
// main thread wait; it copies neither a phone's caches, its big and little cores nor its heat. It does not cover a Web
// Worker, which is where Purser runs this code ("Operation is only supported for pages, not workers").
// So the script (1) measures how much each thread really slowed down, with a fixed loop, and prints it; (2) takes the
// slowed figures from the same module bytes run on the main thread; (3) times the real worker beside them, at whatever
// speed the worker really had. Other work on the machine moves every figure (a worker's loop that looks slower is that):
// the load is printed. For the few cold samples p95 is simply the slowest one.
//
// "Cold" is what a person meets: the console starts a fresh worker for every task, so each approval runs code the
// engine has not compiled yet. Each cold sample is a new browser context's first run. "Warm" is the same call repeated.

import { Buffer } from "node:buffer";
import console from "node:console";
import { createServer } from "node:http";
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const ROOT = join(import.meta.dirname, "..", "..");
const opt = (name, otherwise) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : otherwise; };
const WARM = Number(opt("warm", 50)), COLD = Number(opt("cold", 6)), RATES = opt("rates", "1,4,6").split(",").map(Number);

/** The first Playwright whose Chromium is on this machine: the repository's, then a global one. */
function chromium() {
  const from = [join(ROOT, "package.json")];
  try { from.push(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js")); } catch { /* no npm */ }
  for (const f of from) {
    try { const c = createRequire(f)("playwright").chromium; if (existsSync(c.executablePath())) return c; } catch { /* not here */ }
  }
  throw new Error("no Playwright with an installed Chromium: npx playwright install chromium");
}

const generated = readFileSync(join(ROOT, "cloud/src/pqWorker.gen.ts"), "utf8");
const worker = JSON.parse(/export const PQ_WORKER_JS = (".*");\n/s.exec(generated)[1]);
// The library on its own, to time key generation and signing apart (the worker's "assert" does both).
const { build } = await import("esbuild");
const library = (await build({ stdin: { contents: 'export { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";', resolveDir: ROOT }, bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true, write: false })).outputFiles[0].text;

const WORKER = "/assets/pq-approval-worker.mjs";
const js = { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" };
const server = createServer((req, res) => {
  if (req.url === WORKER) return res.writeHead(200, js).end(worker);
  if (req.url === "/library.mjs") return res.writeHead(200, js).end(library);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>bench</title>");
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://localhost:${server.address().port}`;

const at = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
const stat = (times) => { const s = [...times].sort((a, b) => a - b); return { n: s.length, median: +at(s, 0.5).toFixed(1), p95: +at(s, 0.95).toFixed(1) }; };

// Everything below runs in the page, as text. The PRF output is 32 made-up bytes: no passkey, no company, no key of anyone's.
const IN_PAGE = `
const WORKER = ${JSON.stringify(WORKER)}, rp = { rpId: "localhost", origin: location.origin }, challenge = "A".repeat(43);
const prf = () => new Uint8Array(32).fill(7).buffer;
const loop = "(() => { const t = performance.now(); let x = 1; for (let i = 0; i < 3e7; i++) x = (x * 31 + i) | 0; return { ms: performance.now() - t, x }; })()";
const inWorker = () => { const w = new Worker(WORKER, { type: "module" }), waiting = new Map(); let n = 0;
  w.onmessage = (e) => { const p = waiting.get(e.data.id); waiting.delete(e.data.id); e.data.ok ? p.ok(e.data.value) : p.no(new Error(e.data.error)); };
  w.onerror = () => { for (const p of waiting.values()) p.no(new Error("the worker did not start")); };
  return { call: (op, m) => new Promise((ok, no) => { const id = ++n; waiting.set(id, { ok, no }); w.postMessage({ id, op, ...m }); }), end: () => w.terminate() }; };
const onMain = async () => { const m = await import(WORKER); return { call: async (op, a) => { const r = await m.handle({ id: 1, op, ...a }); if (!r.ok) throw new Error(r.error); return r.value; }, end() {} }; };
const open = async (where) => (where === "worker" ? inWorker() : onMain());
const makeLeg = async (k) => { const c = await k.call("create", { partner: "AAAA", challenge, rp }); const b = await k.call("bind", { handle: c.handle, prf: prf(), company_id: "bench" });
  return { created: c, record: { credential_id: c.credential_id, alg: -50, ...b.wrap } }; };
const timed = async (f) => { const t = performance.now(); const value = await f(); return { ms: performance.now() - t, value }; };
`;
const inPage = (page, body) => page.evaluate(`(async () => { ${IN_PAGE} ${body} })()`);

const browser = await chromium().launch();
const fresh = async (rate) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(origin);
  await (await ctx.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate });
  return { page, close: () => ctx.close() };
};

const setup = await fresh(1);
const leg = await inPage(setup.page, `const k = await open("worker"); const l = await makeLeg(k); const a = await k.call("assert", { record: l.record, prf: prf(), challenge, rp }); k.end();
  const { ml_dsa87 } = await import("/library.mjs"); const kp = ml_dsa87.keygen(); const sig = ml_dsa87.sign(new Uint8Array(69), kp.secretKey);
  return { record: l.record, registration: JSON.stringify(l.created.registration).length, assertion: JSON.stringify(a).length, signature: sig.length, publicKey: kp.publicKey.length, secretKey: kp.secretKey.length };`);
await setup.close();
const { record, ...sizes } = leg;
const assertion = `{ record: ${JSON.stringify(record)}, prf: prf(), challenge, rp }`;

const rows = [], slowed = [];
for (const rate of RATES) {
  const p = await fresh(rate);
  // How much each thread really slowed down: the same loop on the main thread and in a worker.
  slowed.push({ rate, ...await inPage(p.page, `const w = new Worker(URL.createObjectURL(new Blob(["onmessage = () => postMessage(" + loop + ")"])));
    const there = () => new Promise((ok) => { w.onmessage = (e) => ok(e.data.ms); w.postMessage(0); });
    const main = [], worker = []; for (let i = 0; i < 5; i++) { main.push((0, eval)(loop).ms); worker.push(await there()); }
    const mid = (a) => a.sort((x, y) => x - y)[2]; return { main_ms: mid(main), worker_ms: mid(worker) };`) });
  const parts = await inPage(p.page, `const { ml_dsa87 } = await import("/library.mjs"); const out = { keygen: [], sign: [], verify: [] };
    for (let i = 0; i < ${WARM} + 10; i++) { const msg = crypto.getRandomValues(new Uint8Array(69)); let t = performance.now(); const k = ml_dsa87.keygen(); const a = performance.now() - t;
      t = performance.now(); const s = ml_dsa87.sign(msg, k.secretKey); const b = performance.now() - t; t = performance.now(); if (!ml_dsa87.verify(s, msg, k.publicKey)) throw new Error("does not verify"); const c = performance.now() - t;
      if (i >= 10) { out.keygen.push(a); out.sign.push(b); out.verify.push(c); } } return out;`);
  for (const op of ["keygen", "sign", "verify"]) rows.push({ rate, thread: "main", what: op, state: "warm", ...stat(parts[op]) });
  for (const where of ["main", "worker"]) {
    const warm = await inPage(p.page, `const k = await open("${where}"); const out = []; for (let i = 0; i < ${WARM} + 10; i++) { const r = await timed(() => k.call("assert", ${assertion})); if (i >= 10) out.push(r.ms); } k.end(); return out;`);
    rows.push({ rate, thread: where, what: "approval leg", state: "warm", ...stat(warm) });
  }
  await p.close();
  const first = { keygen: [], sign: [], verify: [], main: [], worker: [] };
  for (let i = 0; i < COLD; i++) {
    let c = await fresh(rate);
    const one = await inPage(c.page, `const { ml_dsa87 } = await import("/library.mjs"); const msg = crypto.getRandomValues(new Uint8Array(69)); const k = await timed(() => ml_dsa87.keygen()); const s = await timed(() => ml_dsa87.sign(msg, k.value.secretKey)); const v = await timed(() => ml_dsa87.verify(s.value, msg, k.value.publicKey)); return { keygen: k.ms, sign: s.ms, verify: v.ms };`);
    for (const op of ["keygen", "sign", "verify"]) first[op].push(one[op]);
    await c.close();
    for (const where of ["main", "worker"]) {
      c = await fresh(rate);
      first[where].push(await inPage(c.page, `const r = await timed(async () => { const k = await open("${where}"); await k.call("assert", ${assertion}); k.end(); }); return r.ms;`));
      await c.close();
    }
  }
  for (const op of ["keygen", "sign", "verify"]) rows.push({ rate, thread: "main", what: op, state: "cold", ...stat(first[op]) });
  for (const where of ["main", "worker"]) rows.push({ rate, thread: where, what: "load + approval leg", state: "cold", ...stat(first[where]) });
}
const version = browser.version();
await browser.close();
server.close();

const raw = Buffer.from(worker);
const bytes = { module_raw: raw.length, module_gzip9: gzipSync(raw, { level: 9 }).length, module_brotli11: brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  public_key: sizes.publicKey, secret_key_in_memory: sizes.secretKey, signature: sizes.signature, leg_json_in_one_approval: sizes.assertion, leg_registration_json: sizes.registration };
const record0 = slowed[0];
console.log(`An emulation, not a phone: Chromium ${version}, ${cpus()[0]?.model ?? "?"} x${cpus().length}, load ${loadavg()[0].toFixed(1)}\n`);
console.log("asked  the main thread's loop       the worker's loop");
for (const s of slowed) console.log(`${s.rate}x     ${s.main_ms.toFixed(0).padStart(5)} ms (${(s.main_ms / record0.main_ms).toFixed(1)}x)          ${s.worker_ms.toFixed(0).padStart(5)} ms (${(s.worker_ms / record0.worker_ms).toFixed(1)}x)`);
console.log("\nasked  thread  what                 state  median ms   p95 ms    n");
for (const r of rows) console.log(`${r.rate}x     ${r.thread.padEnd(7)} ${r.what.padEnd(20)} ${r.state}  ${String(r.median).padStart(9)} ${String(r.p95).padStart(8)} ${String(r.n).padStart(4)}`);
console.log("\nbytes");
for (const [k, v] of Object.entries(bytes)) console.log(`${k.padEnd(28)} ${String(v).padStart(7)}`);
const file = opt("json");
if (file) writeFileSync(file, `${JSON.stringify({ what: "ML-DSA-87 in a browser under CPU throttling: an emulation, not a phone", chromium: version, cpu: cpus()[0]?.model, load: loadavg()[0], slowed, rows, bytes }, null, 2)}\n`);
