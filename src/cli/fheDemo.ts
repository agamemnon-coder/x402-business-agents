// npm run fhe:demo: the FHE prototype end to end on this machine (docs/security/fhe.md). A client (Purser) encrypts
// amounts and a running total in integer cents; an evaluator (a partner's fraud service, a partner notary) checks
//   (a) amount <= its single-payment limit, and
//   (b) running total + amount <= its spend limit,
// on ciphertexts, at the limit minus one cent, the limit, and the limit plus one cent; the client decrypts one bit.
// Then a tampered response, refused. It prints what it measured: key and ciphertext sizes, and the time of each step.
//
//   npm run fhe:demo
//   npm run fhe:demo -- --out docs/evidence/fhe-cost-<date>.json     also writes the measurements as a record
//
// Prototype: it never approves or pays and touches no rail. It turns the prototype on for this process only
// (PURSER_FHE_PROTOTYPE=1); the crypto-agility switch can still refuse it (PURSER_CRYPTO_DISABLE=fhe-scheme:<id>).
// Test money only; no network.

import { cpus, loadavg, totalmem } from "node:os";
import { readFileSync, writeFileSync } from "node:fs";
import { FHE_PROTOTYPE_ENV } from "../config/cryptoAgility.js";
import { FheClient, type FheVerdict } from "../fhe/client.js";
import { identityId, newSigningKey } from "../fhe/envelope.js";
import { FheEvaluator } from "../fhe/evaluator.js";
import { fheRefusal } from "../fhe/gate.js";
import { COEFF_BITS, FHE_SCHEME, HE_STANDARD_PQ_MAX_LOG_Q, PLAIN_MODULUS, POLY_DEGREE, type FheCheck } from "../fhe/params.js";
import { fheContext } from "../fhe/seal.js";

const env = { ...process.env, [FHE_PROTOTYPE_ENV]: "1" };
const ms = (t: number) => Math.round(performance.now() - t);
const kb = (n: number) => `${(n / 1024).toFixed(0)} KiB`;
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MiB`;
const usd = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

const RULES = { "fraud.single-payment": 1_000_000, "notary.daily-spend": 5_000_000 } as const;
const RUNNING_TOTAL = 4_250_000;

interface CaseRecord { check: FheCheck; rule: string; limit_cents: number; total_cents?: number; amount_cents: number; at: string; verdict: FheVerdict["verdict"]; expected: string; noise_budget_bits?: number; request_bytes: number; response_bytes: number; encrypt_ms: number; evaluate_ms: number; decrypt_ms: number }

async function main(argv: string[]): Promise<void> {
  const out = argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : undefined;
  const off = fheRefusal(env);
  if (off) { console.error(`fhe:demo: ${off}`); process.exit(1); }

  console.log(`FHE prototype: ${FHE_SCHEME} (BFV, Microsoft SEAL via node-seal, WebAssembly). Never approves or pays.`);
  let t = performance.now();
  const f = await fheContext();
  const contextMs = ms(t);
  console.log(`  context: N=${POLY_DEGREE}, log2 q=${f.logQ} (<= ${HE_STANDARD_PQ_MAX_LOG_Q}, HE standard 128-bit post-quantum), t=${PLAIN_MODULUS}, ${f.slots} slots; ${contextMs} ms`);

  const purserKey = newSigningKey(), partnerKey = newSigningKey();
  t = performance.now();
  const client = await FheClient.create({ signer: purserKey, evaluator: partnerKey.identity, env });
  const keygenMs = ms(t);
  t = performance.now();
  const keys = client.evaluationKeys();
  const evalKeysMs = ms(t);
  const sk = client.exportSecretKeyForLeakTest().length;
  t = performance.now();
  const evaluator = await FheEvaluator.create({ signer: partnerKey, client: purserKey.identity, rules: RULES, env });
  evaluator.register(keys.bytes);
  const registerMs = ms(t);
  const keyBlob = (name: "relin" | "galois") => {
    const meta = JSON.parse(Buffer.from(keys.bytes.subarray(9, 9 + Buffer.from(keys.bytes).readUInt32BE(5))).toString("utf8")) as { header: { blobs: Record<string, { bytes: number }> } };
    return meta.header.blobs[name]!.bytes;
  };
  console.log(`  parties (in-memory keys, Ed25519 + ML-DSA-65): Purser ${identityId(purserKey.identity)}, partner ${identityId(partnerKey.identity)}`);
  console.log(`  client key pair: ${keygenMs} ms; secret key ${kb(sk)} (stays with the client)`);
  console.log(`  evaluation keys sent once: relinearization ${mb(keyBlob("relin"))}, Galois (7 rotations) ${mb(keyBlob("galois"))}, envelope ${mb(keys.bytes.length)}; made in ${evalKeysMs} ms, checked and loaded by the evaluator in ${registerMs} ms`);

  const cases: CaseRecord[] = [];
  const run = (check: FheCheck, rule: keyof typeof RULES, at: string, amount: number, total?: number) => {
    const limit = RULES[rule];
    let t0 = performance.now();
    const req = client.request(check, rule, total === undefined ? { amount } : { amount, total });
    const encrypt = ms(t0);
    t0 = performance.now();
    const res = evaluator.evaluate(req.bytes);
    const evaluate = ms(t0);
    t0 = performance.now();
    const v = client.open(res);
    const decrypt = ms(t0);
    const expected = (total ?? 0) + amount <= limit ? "within_limit" : "over_limit";
    cases.push({
      check, rule, limit_cents: limit, ...(total === undefined ? {} : { total_cents: total }), amount_cents: amount, at, verdict: v.verdict, expected,
      ...("noiseBudgetBits" in v ? { noise_budget_bits: v.noiseBudgetBits } : {}), request_bytes: req.bytes.length, response_bytes: res.length, encrypt_ms: encrypt, evaluate_ms: evaluate, decrypt_ms: decrypt,
    });
    const what = total === undefined ? `amount ${usd(amount)}` : `total ${usd(total)} + amount ${usd(amount)}`;
    console.log(`  ${check.padEnd(26)} ${at.padEnd(7)} ${what.padEnd(40)} -> ${v.verdict.padEnd(12)} ${v.verdict === expected ? "ok" : "WRONG"}  request ${kb(req.bytes.length)}, response ${kb(res.length)}; encrypt ${encrypt} ms, evaluate ${evaluate} ms, decrypt ${decrypt} ms${"noiseBudgetBits" in v ? `, ${v.noiseBudgetBits} bits of noise budget left` : ""}`);
    return res;
  };

  console.log(`\n(a) a fraud service checks amount <= ${usd(RULES["fraud.single-payment"])}, its own limit, without seeing the amount`);
  const L = RULES["fraud.single-payment"];
  run("amount_le_limit", "fraud.single-payment", "limit-1", L - 1);
  run("amount_le_limit", "fraud.single-payment", "limit", L);
  run("amount_le_limit", "fraud.single-payment", "limit+1", L + 1);

  console.log(`\n(b) a notary checks running total + amount <= ${usd(RULES["notary.daily-spend"])} without seeing either`);
  const D = RULES["notary.daily-spend"];
  run("total_plus_amount_le_limit", "notary.daily-spend", "limit-1", D - 1 - RUNNING_TOTAL, RUNNING_TOTAL);
  run("total_plus_amount_le_limit", "notary.daily-spend", "limit", D - RUNNING_TOTAL, RUNNING_TOTAL);
  const last = run("total_plus_amount_le_limit", "notary.daily-spend", "limit+1", D + 1 - RUNNING_TOTAL, RUNNING_TOTAL);

  console.log("\nIntegrity: FHE gives none, so every message is signed (Ed25519 AND ML-DSA-65) over its digests");
  const req = client.request("amount_le_limit", "fraud.single-payment", { amount: L + 1 });
  const res = Buffer.from(evaluator.evaluate(req.bytes));
  res[res.length - 100]! ^= 0x01;
  const tampered = client.open(res);
  console.log(`  one bit of the result flipped in transit -> ${tampered.verdict}: ${"reason" in tampered ? tampered.reason : ""}`);
  const replay = client.open(last);
  console.log(`  an earlier response replayed -> ${replay.verdict}: ${"reason" in replay ? replay.reason : ""}`);

  const wrong = cases.filter((c) => c.verdict !== c.expected);
  const rss = process.resourceUsage().maxRSS * 1024; // maxRSS is in KiB
  console.log(`\nPeak resident memory ${mb(rss)}. ${wrong.length ? `${wrong.length} WRONG` : "All six checks right at the boundaries."}`);
  client.dispose();

  if (out) {
    const pkg = JSON.parse(readFileSync(new URL("../../node_modules/node-seal/package.json", import.meta.url), "utf8")) as { version: string };
    const record = {
      schema: "purser.fhe-cost/v1", measured_at: new Date().toISOString(), command: "npm run fhe:demo -- --out <this file>",
      machine: { cpu: cpus()[0]?.model ?? "unknown", cores: cpus().length, memory_gib: Math.round(totalmem() / 2 ** 30), load_average_1m: Number(loadavg()[0]!.toFixed(2)), node: process.version, note: "a shared machine, other work running: times are this run's, not a benchmark" },
      library: { "node-seal": pkg.version, seal: "4.1.2 (bundled by node-seal 7.0.0, its README: \"Currently aligned with Microsoft SEAL 4.1.2\")", runtime: "WebAssembly, one thread" },
      scheme: FHE_SCHEME, params: { n: POLY_DEGREE, coeff_bits: COEFF_BITS, log_q: f.logQ, plain_modulus: String(PLAIN_MODULUS), slots: f.slots, he_standard_pq_max_log_q: HE_STANDARD_PQ_MAX_LOG_Q },
      sizes_bytes: { secret_key_uncompressed_client_only: sk, relin_keys_seeded_zstd: keyBlob("relin"), galois_keys_seeded_zstd_7_steps: keyBlob("galois"), key_envelope: keys.bytes.length },
      times_ms: { context: contextMs, client_keygen: keygenMs, evaluation_keys: evalKeysMs, evaluator_register: registerMs },
      cases, tamper: { flipped_bit: tampered.verdict, replay: replay.verdict }, peak_rss_bytes: rss, all_right: wrong.length === 0,
    };
    writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`wrote ${out}`);
  }
  if (wrong.length) process.exit(1);
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(`fhe:demo: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
