/**
 * Local AI's model manager (ROADMAP.md 906-919): for each pinned model (./llm.ts), whether it is here, its size, the
 * pinned commit and SHA-256, whether the file on disk was verified against that pin (and is unchanged since), whether
 * it fits this machine's memory (read from /proc/meminfo; the ThinkPad's memory is shared with its integrated GPU, so
 * there is no separate VRAM),
 * and a benchmark in tokens per second, kept on this machine.
 *
 * The rule that matters: a model is used only when it is admitted, and it is admitted only when a verification of the
 * very file on disk (same size, same modification time) matched the pinned SHA-256. A file whose hash does not match,
 * a file changed after it was verified, or a record made for another pin is refused. purser-llm@.service also checks
 * the hash before every start (bin/purser-llm.ts); this is the desk's own check, before Ask or a benchmark uses it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { MODELS, verifyModel, type Model } from "./llm.js";

/** The machine Purser OS Workstation is built for (ROADMAP.md): sold with 16, 32 or 64 GB soldered memory, shared with
 *  its integrated Intel graphics. `ramGb` is used only when /proc/meminfo cannot be read; the pinned models are sized
 *  for 32 GB (./llm.ts). */
export const THINKPAD = { name: "ThinkPad X1 Carbon Gen 12", ramGb: 32, gpu: "Intel graphics (integrated): shares system memory, no separate VRAM" } as const;

export const VerifyRecord = z.strictObject({ id: z.string().max(40), sha256: z.string().regex(/^[0-9a-f]{64}$/), match: z.boolean(), size: z.number().int().nonnegative(), mtimeMs: z.number(), at: z.string().max(40) });
export type VerifyRecord = z.infer<typeof VerifyRecord>;
export const Bench = z.strictObject({ id: z.string().max(40), at: z.string().max(40), tokens: z.number().int().nonnegative(), seconds: z.number().nonnegative(), perSecond: z.number().nonnegative() });
export type Bench = z.infer<typeof Bench>;
const Records = z.strictObject({ verified: z.array(VerifyRecord).max(40).default([]), bench: z.array(Bench).max(200).default([]) });
type Records = z.infer<typeof Records>;

export function modelRecords(file: string) {
  const load = (): Records => { try { return Records.parse(JSON.parse(readFileSync(file, "utf8"))); } catch { return { verified: [], bench: [] }; } };
  const save = (r: Records) => { mkdirSync(dirname(file), { recursive: true }); const tmp = `${file}.tmp`; writeFileSync(tmp, JSON.stringify(Records.parse(r), null, 1), { mode: 0o600 }); renameSync(tmp, file); };
  return {
    load,
    verified(rec: VerifyRecord) { const r = load(); r.verified = [VerifyRecord.parse(rec), ...r.verified.filter((x) => x.id !== rec.id)].slice(0, 40); save(r); },
    bench(b: Bench) { const r = load(); r.bench = [Bench.parse(b), ...r.bench].slice(0, 200); save(r); },
  };
}

/** Hash the file on disk against the pin and record the result with the file's size and modification time. */
export async function verifyAndRecord(m: Model, dir: string, records: ReturnType<typeof modelRecords>, now: Date, verify: typeof verifyModel = verifyModel): Promise<VerifyRecord> {
  const p = join(dir, `${m.id}.gguf`);
  const st = existsSync(p) ? statSync(p) : null;
  const rec: VerifyRecord = { id: m.id, sha256: m.sha256, match: st ? await verify(m, dir) : false, size: st?.size ?? 0, mtimeMs: st?.mtimeMs ?? 0, at: now.toISOString() };
  records.verified(rec);
  return rec;
}

/** Whether a model may be used now: a matching verification of exactly this file, for exactly this pin. */
export function admit(m: Model, dir: string, recs: Records): { ok: true } | { ok: false; why: string } {
  const p = join(dir, `${m.id}.gguf`);
  if (!existsSync(p)) return { ok: false, why: `${m.name} is not on this machine` };
  const rec = recs.verified.find((r) => r.id === m.id);
  if (!rec) return { ok: false, why: `${m.name} has not been verified against its pinned SHA-256: verify it first` };
  if (rec.sha256 !== m.sha256) return { ok: false, why: `${m.name} was verified against another pin: verify it again` };
  if (!rec.match) return { ok: false, why: `refused: ${m.name}'s SHA-256 does not match the pinned weights` };
  const st = statSync(p);
  if (st.size !== rec.size || st.mtimeMs !== rec.mtimeMs) return { ok: false, why: `${m.name}'s file changed after it was verified: verify it again` };
  return { ok: true };
}

/** How a model fits: against the machine's total memory and what is free now. */
export function fit(m: Model, mem: { totalGb: number | null; availGb: number | null }): { verdict: "fits" | "tight" | "too_big"; says: string } {
  const total = mem.totalGb ?? THINKPAD.ramGb;
  if (m.ramGb > total * 0.8) return { verdict: "too_big", says: `needs ${m.ramGb} GB; this machine has ${total} GB in all` };
  if (mem.availGb !== null && m.ramGb > mem.availGb) return { verdict: "tight", says: `needs ${m.ramGb} GB; ${mem.availGb} GB is free now: close something first` };
  return { verdict: "fits", says: `needs ${m.ramGb} GB of ${total} GB (shared with the graphics)` };
}

export interface ModelRow {
  id: string; name: string; repo: string; commit: string; sha256: string; sizeGb: number; ramGb: number; note: string;
  installed: boolean; verified: "match" | "mismatch" | "changed" | "never"; verifiedAt: string | null; admitted: boolean; why: string | null;
  fit: ReturnType<typeof fit>; bestPerSecond: number | null; lastBench: Bench | null; running: boolean;
}
/** The model manager's page: one row per pinned model. */
export function inventory(o: { dir: string; records: Records; mem: { totalGb: number | null; availGb: number | null }; running: (id: string) => boolean }): { machine: typeof THINKPAD; mem: typeof o.mem; models: ModelRow[] } {
  return {
    machine: THINKPAD, mem: o.mem,
    models: MODELS.map((m) => {
      const p = join(o.dir, `${m.id}.gguf`), installed = existsSync(p), rec = o.records.verified.find((r) => r.id === m.id) ?? null, a = admit(m, o.dir, o.records);
      const verified: ModelRow["verified"] = !rec || rec.sha256 !== m.sha256 ? "never" : !rec.match ? "mismatch" : a.ok ? "match" : installed ? "changed" : "never";
      const benches = o.records.bench.filter((b) => b.id === m.id);
      return { id: m.id, name: m.name, repo: m.repo, commit: m.commit, sha256: m.sha256, sizeGb: Math.round(m.size / 1e8) / 10, ramGb: m.ramGb, note: m.note, installed, verified, verifiedAt: rec?.at ?? null, admitted: a.ok, why: a.ok ? null : a.why, fit: fit(m, o.mem), bestPerSecond: benches.length ? Math.max(...benches.map((b) => b.perSecond)) : null, lastBench: benches[0] ?? null, running: o.running(m.id) };
    }),
  };
}

/** Total and available memory from /proc/meminfo, in GB with one decimal. */
export function memInfo(text: string): { totalGb: number | null; availGb: number | null } {
  const g = (k: string) => { const m = new RegExp(`${k}:\\s+(\\d+) kB`).exec(text); return m ? Math.round(Number(m[1]) / 1048576 * 10) / 10 : null; };
  return { totalGb: g("MemTotal"), availGb: g("MemAvailable") };
}

export const BENCH_PROMPT = "Write five short sentences about keeping a laptop secure.";
/** A benchmark: one fixed prompt, timed; tokens per second from llama-server's own timings when it gives them. */
export async function benchmark(m: Model, chat: () => Promise<{ tokens: number | null; perSecond: number | null }>, clock: () => number = Date.now): Promise<Bench> {
  const t0 = clock(), r = await chat(), seconds = Math.max(0.001, (clock() - t0) / 1000), tokens = r.tokens ?? 0;
  return Bench.parse({ id: m.id, at: new Date(t0).toISOString(), tokens, seconds: Math.round(seconds * 100) / 100, perSecond: Math.round((r.perSecond ?? tokens / seconds) * 10) / 10 });
}
