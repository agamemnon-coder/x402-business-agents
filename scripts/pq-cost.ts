// npm run pq-cost: what ML-DSA-87 costs per money row against ML-DSA-65, measured through Purser's own code
// (src/audit/checkpoint.ts signIntent and signCheckpoint, then their verifiers), and whether that is cheap enough for
// ML-DSA-87 to be the suite a NEW chain is signed with (src/config/cryptoAgility.ts, record-suite order).
//
// A money row costs, in ML-DSA: its intent signed and verified, and the checkpoint after it signed and verified. The
// two levels are measured interleaved (65, 87, 65, 87, ...) in the same process, so load from other work on the machine
// falls on both alike; each sample is CPU time (process.cpuUsage: what the work costs, not the time it waited for a
// core) over a batch, and wall time beside it. Messages differ per sample (deterministic signing's rejection loop
// depends on the message, so one fixed message would measure one draw).
//
// The rule, fixed before measuring (docs/security/post-quantum.md, "Size and CPU"): ML-DSA-87 is the default for new
// chains when the median CPU time per money row at ML-DSA-87 is under BUDGET_MS. Above it, ML-DSA-65 stays first.
// The figure the rule reads is the median of ROUNDS rounds' medians, every round recorded: single rounds on a loaded
// machine landed on both sides of the budget (24.8 to 27.1 ms on 4 Dec), and one round must not decide it.
//
//   npm run pq-cost [-- --rounds 5 --batches 15 --per-batch 10] [--out docs/evidence/pq-cost-<date>.json]

import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { pathToFileURL } from "node:url";
import { CHECKPOINT_SCHEMA, INTENT_SCHEMA, intentSignatureFailure, keyIdOf, rawPublicKey, signatureFailure, signCheckpoint, signIntent } from "../src/audit/checkpoint.js";
import { pqSignerFor, type PqLevel } from "../src/audit/pq.js";

/** The rule's budget: ML-DSA CPU per money row (its intent and the checkpoint after it, each signed and verified). */
export const BUDGET_MS = 25;

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2; };
const r2 = (x: number) => Math.round(x * 100) / 100;

export interface LevelCost { level: PqLevel; cpuMsPerRow: { median: number; min: number; max: number }; wallMsPerRow: { median: number; min: number; max: number }; intentLineBytes: number; checkpointLineBytes: number }

export function measure(batches = 15, perBatch = 10): LevelCost[] {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pub = rawPublicKey(privateKey);
  const signers = { 65: pqSignerFor(privateKey, 65), 87: pqSignerFor(privateKey, 87) } as const;
  const cpu: Record<PqLevel, number[]> = { 65: [], 87: [] };
  const wall: Record<PqLevel, number[]> = { 65: [], 87: [] };
  const sizes: Record<PqLevel, { i: number; c: number }> = { 65: { i: 0, c: 0 }, 87: { i: 0, c: 0 } };
  let seq = 0;
  const row = (level: PqLevel) => {
    seq++;
    const head = seq.toString(16).padStart(64, "0");
    const intent = signIntent({ v: INTENT_SCHEMA, seq, row_hash: head, ts: new Date().toISOString(), key_id: keyIdOf(pub), public_key: pub }, privateKey, signers[level]);
    const cp = signCheckpoint({ v: CHECKPOINT_SCHEMA, n: seq, entries: seq, head, ts: new Date().toISOString(), key_id: keyIdOf(pub), public_key: pub, prev: "0".repeat(64) }, privateKey, signers[level]);
    if (intentSignatureFailure(intent) !== null || signatureFailure(cp) !== null) throw new Error(`ML-DSA-${level}: a record did not verify`);
    sizes[level] = { i: JSON.stringify(intent).length, c: JSON.stringify(cp).length };
  };
  for (const level of [65, 87] as const) for (let i = 0; i < 3; i++) row(level); // warm up
  for (let b = 0; b < batches; b++) {
    for (const level of (b % 2 ? [87, 65] : [65, 87]) as PqLevel[]) {
      const c0 = process.cpuUsage(), w0 = performance.now();
      for (let i = 0; i < perBatch; i++) row(level);
      const c = process.cpuUsage(c0);
      cpu[level].push((c.user + c.system) / 1000 / perBatch);
      wall[level].push((performance.now() - w0) / perBatch);
    }
  }
  return ([65, 87] as const).map((level) => ({
    level,
    cpuMsPerRow: { median: r2(median(cpu[level])), min: r2(Math.min(...cpu[level])), max: r2(Math.max(...cpu[level])) },
    wallMsPerRow: { median: r2(median(wall[level])), min: r2(Math.min(...wall[level])), max: r2(Math.max(...wall[level])) },
    intentLineBytes: sizes[level].i, checkpointLineBytes: sizes[level].c,
  }));
}

/** The decision under the rule, over every round: the median of the rounds' medians. */
export function decide(rounds: LevelCost[][]): { cpuMsPerRow: Record<"65" | "87", number>; default87: boolean; why: string } {
  const at = (level: PqLevel) => r2(median(rounds.map((r) => r.find((c) => c.level === level)!.cpuMsPerRow.median)));
  const m87 = at(87), m65 = at(65), ratio = r2(m87 / m65);
  const words = `ML-DSA-87 costs ${m87} ms of CPU per money row (median of ${rounds.length} rounds' medians; ML-DSA-65 ${m65} ms, ${ratio}x)`;
  return m87 < BUDGET_MS
    ? { cpuMsPerRow: { 65: m65, 87: m87 }, default87: true, why: `${words}, under the ${BUDGET_MS} ms budget: the default for new chains` }
    : { cpuMsPerRow: { 65: m65, 87: m87 }, default87: false, why: `${words}, not under the ${BUDGET_MS} ms budget: ML-DSA-65 stays the default` };
}

function main(argv: string[]): void {
  const opt = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const rounds: LevelCost[][] = [];
  for (let i = 0; i < Number(opt("--rounds") ?? 5); i++) {
    const costs = measure(Number(opt("--batches") ?? 15), Number(opt("--per-batch") ?? 10));
    rounds.push(costs);
    for (const c of costs) console.log(`round ${i + 1}  ML-DSA-${c.level}: CPU ${c.cpuMsPerRow.median} ms per money row (median; ${c.cpuMsPerRow.min}-${c.cpuMsPerRow.max}), wall ${c.wallMsPerRow.median} ms; intent line ${c.intentLineBytes} bytes, checkpoint line ${c.checkpointLineBytes}`);
  }
  const d = decide(rounds);
  const record = {
    what: "ML-DSA CPU per money row (its intent and the checkpoint after it, each signed and verified) at ML-DSA-65 and ML-DSA-87, through src/audit/checkpoint.ts (npm run pq-cost, scripts/pq-cost.ts)",
    at: new Date().toISOString(), node: process.versions.node, platform: `${process.platform} ${process.arch}`,
    method: "interleaved batches, CPU time from process.cpuUsage per batch divided by the rows in it (wall time beside it); each row a distinct message",
    rule: `ML-DSA-87 is the default for new chains when the median of the rounds' median CPU per money row is under ${BUDGET_MS} ms`,
    cores: cpus().length, loadAverage: loadavg().map(r2),
    rounds, decision: d,
  };
  console.log(d.why);
  const out = opt("--out");
  if (out) writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
