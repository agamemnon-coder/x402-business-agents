// npm run pq:timing: a dudect-style timing check of ML-DSA-65 signing in @noble/post-quantum (Reparaz, Balasch and
// Verbauwhede, "Dude, is my code constant time?", DATE 2017). Opt-in, never a CI test: it takes minutes, and its answer
// depends on the machine.
//
// Two classes of measurement, interleaved in random order: signing with ONE fixed secret key, and signing with a key
// drawn from a pool of random secret keys; each with a fresh random message, deterministic signing (FIPS 204's
// deterministic variant, so the random generator's own time is not measured). Welch's t-test between the classes on
// the raw times, on the times under several percentile crops (dudect's way to cut the long tail a scheduler adds),
// and on the centred squares (a second-order test). dudect's reading: |t| above 4.5 is evidence that the time depends
// on which class a measurement came from; below it, no evidence at this number of measurements.
//
// What it is NOT: a proof of constant time. JavaScript has no constant-time guarantee: the JIT may compile two keys'
// paths differently, BigInt and array bounds checks, GC pauses and the OS scheduler all add time, and this runs on a
// shared machine. And ML-DSA's signing loop (rejection sampling) repeats a key- and message-dependent number of times by
// design: FIPS 204 treats the number of repetitions as public (a rejected candidate is never released), so a timing
// difference between keys can be that, and not a leak of the key. A |t| above the threshold calls for a closer look
// (per-iteration timing, a native profiler), not a conclusion.
//
//   npm run pq:timing                                   20 000 measurements (minutes)
//   npm run pq:timing -- --n 4000 --pool 64             fewer
//   npm run pq:timing -- --out docs/evidence/pq-timing-YYYY-MM-DD.json

import { randomBytes, randomInt } from "node:crypto";
import { writeFileSync } from "node:fs";
import { cpus, loadavg, platform, release } from "node:os";
import { pathToFileURL } from "node:url";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

/** Welch's t statistic between two samples (online sums: n, mean, M2). */
class Welch {
  private n = [0, 0];
  private mean = [0, 0];
  private m2 = [0, 0];
  push(cls: 0 | 1, x: number): void {
    const n = ++this.n[cls]!;
    const d = x - this.mean[cls]!;
    this.mean[cls]! += d / n;
    this.m2[cls]! += d * (x - this.mean[cls]!);
  }
  t(): number {
    const [n0, n1] = this.n as [number, number];
    if (n0 < 2 || n1 < 2) return 0;
    const v0 = this.m2[0]! / (n0 - 1), v1 = this.m2[1]! / (n1 - 1);
    const se = Math.sqrt(v0 / n0 + v1 / n1);
    return se === 0 ? 0 : (this.mean[0]! - this.mean[1]!) / se;
  }
  counts(): [number, number] { return [this.n[0]!, this.n[1]!]; }
}

export interface TimingResult {
  n: number;
  pool: number;
  /** |t| of each test: raw, each percentile crop, second order. */
  tests: { name: string; t: number; n: [number, number] }[];
  max_abs_t: number;
  verdict: string;
  medians_us: { fixed: number; random: number };
}

export function run(n: number, poolSize: number, onProgress?: (i: number) => void): TimingResult {
  const fixed = ml_dsa65.keygen(new Uint8Array(randomBytes(32))).secretKey;
  const pool = Array.from({ length: poolSize }, () => ml_dsa65.keygen(new Uint8Array(randomBytes(32))).secretKey);
  // Each measurement's class and pool key, uniform (crypto.randomInt draws by rejection: no modulo or scaling bias).
  const classes = Uint8Array.from({ length: n }, () => randomInt(2));
  const picks = Uint32Array.from({ length: n }, () => randomInt(poolSize));
  const msgs = randomBytes(32 * n);
  // Warm the JIT on both classes before measuring.
  for (let i = 0; i < 200; i++) ml_dsa65.sign(msgs.subarray(0, 32), i % 2 ? fixed : pool[i % poolSize]!, { extraEntropy: false });
  const times = new Float64Array(n);
  const cls = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = classes[i] === 1 ? 1 : 0;
    const sk = c === 0 ? fixed : pool[picks[i]!]!;
    const m = msgs.subarray(32 * i, 32 * i + 32);
    const a = process.hrtime.bigint();
    ml_dsa65.sign(m, sk, { extraEntropy: false });
    times[i] = Number(process.hrtime.bigint() - a) / 1000; // microseconds
    cls[i] = c;
    if (onProgress && i % 1000 === 0) onProgress(i);
  }
  const sorted = Float64Array.from(times).sort();
  // dudect's crops: keep measurements below the p-th percentile, p = 1 - 0.5^(10 (k+1) / 100), k = 0..9 (here: 10 crops).
  const crops = Array.from({ length: 10 }, (_, k) => 1 - Math.pow(0.5, (10 * (k + 1)) / 100));
  const tests: TimingResult["tests"] = [];
  const raw = new Welch();
  for (let i = 0; i < n; i++) raw.push(cls[i] as 0 | 1, times[i]!);
  tests.push({ name: "raw", t: raw.t(), n: raw.counts() });
  for (const p of crops) {
    const cut = sorted[Math.min(n - 1, Math.floor(p * n))]!;
    const w = new Welch();
    for (let i = 0; i < n; i++) if (times[i]! < cut) w.push(cls[i] as 0 | 1, times[i]!);
    tests.push({ name: `below p${(p * 100).toFixed(1)}`, t: w.t(), n: w.counts() });
  }
  const mean = times.reduce((a, b) => a + b, 0) / n;
  const second = new Welch();
  for (let i = 0; i < n; i++) second.push(cls[i] as 0 | 1, (times[i]! - mean) ** 2);
  tests.push({ name: "second order (centred squares)", t: second.t(), n: second.counts() });
  const max = Math.max(...tests.map((t) => Math.abs(t.t)));
  const med = (c: 0 | 1) => { const xs = Array.from(times).filter((_, i) => cls[i] === c).sort((a, b) => a - b); return +xs[Math.floor(xs.length / 2)]!.toFixed(1); };
  const verdict = max > 4.5
    ? `max |t| = ${max.toFixed(2)} > 4.5: the signing time differs between the fixed key and random keys at this number of measurements. NOT by itself a leak of the key (FIPS 204's rejection loop repeats a key- and message-dependent number of times by design; the JIT, GC and the scheduler add their own); look closer before concluding anything.`
    : `max |t| = ${max.toFixed(2)} <= 4.5: no evidence of a time difference between the fixed key and random keys at ${n} measurements. NOT a proof of constant time (JavaScript gives no such guarantee; more measurements or another machine may show one).`;
  return { n, pool: poolSize, tests: tests.map((t) => ({ ...t, t: +t.t.toFixed(3) })), max_abs_t: +max.toFixed(3), verdict, medians_us: { fixed: med(0), random: med(1) } };
}

async function main(argv: string[]): Promise<void> {
  const num = (name: string, d: number) => { const i = argv.indexOf(name); const v = i >= 0 ? Number(argv[i + 1]) : d; return Number.isFinite(v) && v > 0 ? Math.floor(v) : d; };
  const n = num("--n", 20_000), pool = num("--pool", 256);
  const out = argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : undefined;
  const started = new Date().toISOString(), load = loadavg()[0] ?? 0;
  const r = run(n, pool, (i) => process.stderr.write(`\r${i}/${n}`));
  process.stderr.write("\n");
  for (const t of r.tests) console.log(`${t.name.padEnd(32)} t = ${String(t.t).padStart(8)}   (n = ${t.n[0]} fixed, ${t.n[1]} random)`);
  console.log(`medians: fixed key ${r.medians_us.fixed} us, random keys ${r.medians_us.random} us`);
  console.log(r.verdict);
  if (out) {
    const record = {
      what: "dudect-style timing check of ML-DSA-65 signing in @noble/post-quantum 0.7.1: one fixed secret key against a pool of random secret keys, random messages, deterministic signing; Welch's t-test raw, under percentile crops and second order. npm run pq:timing, scripts/pq-timing.ts.",
      caution: "Opt-in, one machine, one moment. JavaScript has no constant-time guarantee; ML-DSA's rejection loop varies by design; a shared VM adds noise. Not a proof either way.",
      at: started,
      environment: { node: process.versions.node, v8: process.versions.v8, platform: `${platform()} ${release()}`, cpu: cpus()[0]?.model ?? "unknown", cores: cpus().length, load_average_1m_at_start: +load.toFixed(2) },
      ...r,
    };
    writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`written: ${out}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
