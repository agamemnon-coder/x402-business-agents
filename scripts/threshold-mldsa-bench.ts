// npm run threshold-mldsa: measures the threshold ML-DSA prototype (src/crypto/threshold/mlDsa.ts,
// docs/security/threshold-mldsa.md): rounds, the bytes each party sends per round, attempts per signature and CPU time
// per party and per round, every party in this one process (so no network latency is in these figures). Every
// signature is checked with @noble/post-quantum's unmodified verify. Writes docs/evidence/threshold-mldsa-<date>.json.
//
//   npx tsx scripts/threshold-mldsa-bench.ts [--signatures 20] [--out docs/evidence/threshold-mldsa-YYYY-MM-DD.json]

import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { dealerKeygen, LAB, runLocally, thresholdParams, type Level } from "../src/crypto/threshold/mlDsa.js";

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const SIGNATURES = Number(arg("signatures") ?? 20);
const DATE = new Date().toISOString().slice(0, 10);
const OUT = arg("out") ?? `docs/evidence/threshold-mldsa-${DATE}.json`;
const lab = { lab: LAB } as const;
const VERIFY = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 } as const;
const message = new TextEncoder().encode(JSON.stringify({ terms_sha256: "00".repeat(32), request_id: "req_bench" }));

const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const r2 = (x: number): number => Math.round(x * 100) / 100;

const CASES: { level: Level; t: number; n: number; signatures: number }[] = [
  { level: 65, t: 2, n: 3, signatures: SIGNATURES },
  { level: 44, t: 2, n: 3, signatures: Math.ceil(SIGNATURES / 2) },
  { level: 87, t: 2, n: 3, signatures: Math.ceil(SIGNATURES / 2) },
  { level: 65, t: 2, n: 2, signatures: Math.ceil(SIGNATURES / 2) },
  { level: 65, t: 3, n: 3, signatures: Math.ceil(SIGNATURES / 2) },
  { level: 65, t: 2, n: 5, signatures: Math.ceil(SIGNATURES / 4) },
  { level: 65, t: 3, n: 5, signatures: Math.ceil(SIGNATURES / 4) },
];

const results = CASES.map(({ level, t, n, signatures }) => {
  const p = thresholdParams(level, t, n);
  const k0 = performance.now();
  const { group, shares } = dealerKeygen({ level, t, n }, lab);
  const keygenMs = performance.now() - k0;
  const act = Array.from({ length: t }, (_, i) => i);
  const attemptsPer: number[] = [], wall: number[] = [];
  const per = { r1: [] as number[], r2: [] as number[], r3: [] as number[], combine: [] as number[], j1: [] as number[], j2: [] as number[], j3: [] as number[] };
  let answered = 0, attemptsTotal = 0;
  for (let s = 0; s < signatures; s++) {
    const w0 = performance.now();
    const { signature, attempts } = runLocally(group, shares, { act, message }, lab);
    wall.push(performance.now() - w0);
    if (!VERIFY[level].verify(signature, message, group.publicKey)) throw new Error(`ML-DSA-${level} ${t}-of-${n}: a signature did not verify`);
    attemptsPer.push(attempts.length);
    attemptsTotal += attempts.length;
    for (const a of attempts) {
      per.r1.push(...a.ms.round1); per.r2.push(...a.ms.round2); per.r3.push(...a.ms.round3); per.combine.push(a.ms.combine);
      per.j1.push(...a.round1Bytes); per.j2.push(...a.round2Bytes); per.j3.push(...a.round3Bytes);
      answered += a.answered;
    }
  }
  // Raw sizes: fixed by the parameters, except round 3, which carries one response per instance the party answered.
  const wBytes = Math.ceil((p.ml.k * 256 * 23) / 8), zBytes = p.ml.l * 256 * 3;
  const row = {
    scheme: `ML-DSA-${level}`, t, n, K: p.K, nu: p.nu, r: p.r, r_prime: p.rPrime,
    rounds_per_attempt: 3, signatures, attempts: attemptsTotal,
    attempts_per_signature: { mean: r2(attemptsTotal / signatures), max: Math.max(...attemptsPer) },
    success_rate_per_attempt: r2(signatures / attemptsTotal),
    instances_answered_by_all_per_attempt: r2(answered / attemptsTotal),
    bytes_per_party_per_attempt_raw: { round1_commitment_hash: 32, round2_commitments: p.K * wBytes, round3_transcript_digest: 32, round3_per_answered_instance: zBytes, round3_worst_case: 32 + p.K * zBytes },
    bytes_per_party_per_attempt_json_median: { round1: median(per.j1), round2: median(per.j2), round3: median(per.j3) },
    cpu_ms_per_party_median: { round1: r2(median(per.r1)), round2: r2(median(per.r2)), round3: r2(median(per.r3)) },
    combine_ms_median: r2(median(per.combine)),
    keygen_ms_dealer: r2(keygenMs),
    signature_ms_median_all_parties_in_one_process: r2(median(wall)),
    signature_bytes: VERIFY[level].lengths.signature, public_key_bytes: group.publicKey.length,
  };
  console.log(`${row.scheme} ${t}-of-${n}: ${row.attempts_per_signature.mean} attempts/sig, ${row.signature_ms_median_all_parties_in_one_process} ms/sig, round 2 ${row.bytes_per_party_per_attempt_raw.round2_commitments} B/party`);
  return row;
});

// The reference point: one ordinary ML-DSA-65 signature by one key, and what today's quorum sends (two separate signatures).
const ref = (() => {
  const { secretKey, publicKey } = ml_dsa65.keygen();
  const ts: number[] = [];
  for (let i = 0; i < 20; i++) { const t0 = performance.now(); ml_dsa65.sign(message, secretKey); ts.push(performance.now() - t0); }
  return { single_ml_dsa_65_sign_ms_median: r2(median(ts)), signature_bytes: 3309, public_key_bytes: publicKey.length, today_quorum_2_of_3_bytes: 2 * 3309 };
})();

const record = {
  what: "threshold ML-DSA prototype (src/crypto/threshold/mlDsa.ts): Celi, del Pino, Espitau, Niot, Prest, ePrint 2026/013, parameters of its Figures 9-11",
  measured_at: new Date().toISOString(),
  command: "npx tsx scripts/threshold-mldsa-bench.ts",
  machine: { node: process.versions.node, cpu: cpus()[0]?.model ?? "unknown", cpus: cpus().length, note: "shared machine; every party and the coordinator in one process, one after another: no network latency, no parallelism" },
  verified_by: "@noble/post-quantum ml_dsa44/65/87.verify, unmodified (every signature)",
  results,
  reference: ref,
};
writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
console.log(`wrote ${OUT}`);
