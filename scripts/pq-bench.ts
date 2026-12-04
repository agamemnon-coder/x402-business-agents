// npm run pq:bench: how long ML-DSA-44/65/87 and SLH-DSA-SHA2-192s key generation, signing and verification take on
// THIS machine, @noble/post-quantum (pure JavaScript, what Purser runs) beside the platform's OpenSSL through
// node:crypto (the second verifier of src/crypto/pqVerify.ts). A dated record with the environment it ran in
// (docs/evidence/pq-bench-*.json); never production numbers: a laptop, a shared CI runner, a Worker and a loaded VM
// differ by multiples, and JIT warm-up, GC and other processes move single runs.
//
//   npm run pq:bench                        print the table
//   npm run pq:bench -- --out <file.json>   also write the record
//   npm run pq:bench -- --quick             fewer iterations (a smoke run)
//
// Node 22 can only verify with OpenSSL (an imported SPKI key; no ML-DSA key generation or signing, no context); Node 24
// does all three. What this Node cannot do is recorded as such, never estimated.

import { createPublicKey, generateKeyPairSync, sign as nodeSign, verify as nodeVerify, type KeyObject } from "node:crypto";
import { writeFileSync } from "node:fs";
import { cpus, loadavg, platform, release, totalmem } from "node:os";
import { pathToFileURL } from "node:url";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_192s } from "@noble/post-quantum/slh-dsa.js";
import { mlDsaSpkiDer } from "../src/crypto/pqVerify.js";

interface Stat { n: number; median_ms: number; p10_ms: number; p90_ms: number; ops_per_s: number }
type Op = "keygen" | "sign" | "verify";
interface Row { alg: string; impl: "noble" | "openssl"; op: Op; stat: Stat | null; note?: string }

/** Runs f until `minMs` have passed and at least `minN` times (after `warm` unmeasured runs); per-call times. */
function measure(f: () => unknown, o: { minN: number; minMs: number; warm: number }): Stat {
  for (let i = 0; i < o.warm; i++) f();
  const t: number[] = [];
  const start = performance.now();
  while (t.length < o.minN || performance.now() - start < o.minMs) {
    const a = performance.now();
    f();
    t.push(performance.now() - a);
    if (t.length >= 100_000) break;
  }
  t.sort((x, y) => x - y);
  const q = (p: number) => t[Math.min(t.length - 1, Math.floor(p * t.length))]!;
  const med = q(0.5);
  return { n: t.length, median_ms: +med.toFixed(4), p10_ms: +q(0.1).toFixed(4), p90_ms: +q(0.9).toFixed(4), ops_per_s: +(1000 / med).toFixed(1) };
}

const SLH_SPKI_PREFIX = Buffer.from("3040300b0609608648016503040316033100", "hex");

export function bench(quick: boolean): Row[] {
  const rows: Row[] = [];
  const msg = new TextEncoder().encode("purser/approve/v1 benchmark message: 64 bytes of terms hash....");
  const fast = { minN: quick ? 20 : 200, minMs: quick ? 200 : 2000, warm: quick ? 5 : 50 };
  const slow = { minN: quick ? 1 : 5, minMs: 0, warm: quick ? 0 : 1 };
  let nodeSigns = true;
  try { generateKeyPairSync("ml-dsa-65" as never); } catch { nodeSigns = false; }
  const noSign = `Node ${process.versions.node} (OpenSSL ${process.versions.openssl}) cannot generate or sign this here: verify only`;

  for (const [alg, lib, level] of [["ML-DSA-44", ml_dsa44, 44], ["ML-DSA-65", ml_dsa65, 65], ["ML-DSA-87", ml_dsa87, 87]] as const) {
    const { publicKey, secretKey } = lib.keygen();
    const sig = lib.sign(msg, secretKey);
    rows.push({ alg, impl: "noble", op: "keygen", stat: measure(() => lib.keygen(), fast) });
    rows.push({ alg, impl: "noble", op: "sign", stat: measure(() => lib.sign(msg, secretKey), fast), note: "hedged (random rnd), as Purser's passkeys and the library default" });
    rows.push({ alg, impl: "noble", op: "verify", stat: measure(() => lib.verify(sig, msg, publicKey), fast) });
    let key: KeyObject | null = null;
    try { key = createPublicKey({ key: Buffer.from(mlDsaSpkiDer(level, publicKey)), format: "der", type: "spki" }); } catch { /* none */ }
    if (nodeSigns) {
      const kp = generateKeyPairSync(`ml-dsa-${level}` as never) as unknown as { privateKey: KeyObject };
      rows.push({ alg, impl: "openssl", op: "keygen", stat: measure(() => generateKeyPairSync(`ml-dsa-${level}` as never), fast) });
      rows.push({ alg, impl: "openssl", op: "sign", stat: measure(() => nodeSign(null, msg, kp.privateKey), fast), note: "OpenSSL's default (hedged)" });
    } else {
      rows.push({ alg, impl: "openssl", op: "keygen", stat: null, note: noSign });
      rows.push({ alg, impl: "openssl", op: "sign", stat: null, note: noSign });
    }
    rows.push({ alg, impl: "openssl", op: "verify", stat: key ? measure(() => nodeVerify(null, msg, key, sig), fast) : null, ...(key ? { note: "key imported once as SPKI; noble's signature" } : { note: "this node:crypto cannot import an ML-DSA key" }) });
  }

  {
    const alg = "SLH-DSA-SHA2-192s", lib = slh_dsa_sha2_192s;
    const { publicKey, secretKey } = lib.keygen();
    const sig = lib.sign(msg, secretKey);
    rows.push({ alg, impl: "noble", op: "keygen", stat: measure(() => lib.keygen(), slow) });
    rows.push({ alg, impl: "noble", op: "sign", stat: measure(() => lib.sign(msg, secretKey), slow), note: "hedged" });
    rows.push({ alg, impl: "noble", op: "verify", stat: measure(() => lib.verify(sig, msg, publicKey), { ...fast, minN: quick ? 10 : 50 }) });
    let key: KeyObject | null = null;
    try { key = createPublicKey({ key: Buffer.concat([SLH_SPKI_PREFIX, publicKey]), format: "der", type: "spki" }); } catch { /* none */ }
    if (nodeSigns) {
      const kp = generateKeyPairSync("slh-dsa-sha2-192s" as never) as unknown as { privateKey: KeyObject };
      rows.push({ alg, impl: "openssl", op: "keygen", stat: measure(() => generateKeyPairSync("slh-dsa-sha2-192s" as never), slow) });
      rows.push({ alg, impl: "openssl", op: "sign", stat: measure(() => nodeSign(null, msg, kp.privateKey), slow), note: "OpenSSL's default" });
    } else {
      rows.push({ alg, impl: "openssl", op: "keygen", stat: null, note: noSign });
      rows.push({ alg, impl: "openssl", op: "sign", stat: null, note: noSign });
    }
    rows.push({ alg, impl: "openssl", op: "verify", stat: key ? measure(() => nodeVerify(null, msg, key, sig), { ...fast, minN: quick ? 10 : 50 }) : null, ...(key ? {} : { note: "this node:crypto cannot import an SLH-DSA key" }) });
  }
  return rows;
}

export function environment() {
  const c = cpus();
  return {
    node: process.versions.node, openssl: process.versions.openssl, v8: process.versions.v8,
    noble_post_quantum: "0.7.1",
    platform: `${platform()} ${release()}`, cpu: c[0]?.model ?? "unknown", cores: c.length,
    memory_gib: +(totalmem() / 2 ** 30).toFixed(1), load_average_1m_at_start: +(loadavg()[0] ?? 0).toFixed(2),
  };
}

async function main(argv: string[]): Promise<void> {
  const quick = argv.includes("--quick");
  const i = argv.indexOf("--out");
  const env = environment();
  const rows = bench(quick);
  for (const r of rows) console.log(`${r.alg.padEnd(18)} ${r.impl.padEnd(8)} ${r.op.padEnd(7)} ${r.stat ? `${String(r.stat.median_ms).padStart(10)} ms median  ${String(r.stat.ops_per_s).padStart(9)}/s  (n=${r.stat.n})` : `—  ${r.note ?? ""}`}`);
  if (i >= 0 && argv[i + 1]) {
    const record = {
      what: "ML-DSA and SLH-DSA key generation, signing and verification times on one machine: @noble/post-quantum (pure JavaScript, what Purser runs) and OpenSSL through node:crypto (the second verifier). npm run pq:bench, scripts/pq-bench.ts.",
      caution: "One machine, one moment: NOT production numbers. A shared VM with other work running (see load_average_1m_at_start), JIT warm-up and GC move these by multiples; compare implementations within one record, not records across machines.",
      at: new Date().toISOString(),
      environment: env,
      message_bytes: 64,
      rows,
    };
    writeFileSync(argv[i + 1]!, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`written: ${argv[i + 1]}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
