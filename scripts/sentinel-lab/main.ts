// Sentinel's laboratory (docs/security/sentinel-lab.md): MADE-UP firms, attacks laid into them, and what the guard makes of
// it. Deterministic: the same seed gives the same record. No network, no model, no ledger; it writes one file.
//
//   npm run sentinel:lab                    run it and write docs/evidence/sentinel-lab.json (held-out firms only)
//   npm run sentinel:lab -- --check         fail when the committed record is not what the code gives now
//   npm run sentinel:lab -- --tune          the tuning firms, to the screen: what the rules may be tuned on
//
// The runs before, on other firms and with other rules, are docs/evidence/sentinel-lab-first.json, -second.json and -third.json: kept as they were.
//
// Which attack patterns are still missed is not in the record: --private <file> writes that outside the repository, for
// the maintainers (SECURITY.md). It refuses a path inside it.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ATTACKS } from "./attacks.js";
import { onList } from "./look.js";
import type { Guard } from "./measure.js";
import { byKind, caught, FIRMS, GUARDS, quietness, runFirm, SEED, TUNE_SEED, waiting, worseKinds, type FirmResult } from "./run.js";
import { cut, fit, judge, rowsOfFirm, score, type Row } from "./model.js";
import { FIRM_KINDS, makeFirm } from "./world.js";
import { TELL_AT } from "../../src/guard/watch/watch.js";

const OUT = "docs/evidence/sentinel-lab.json", self = fileURLToPath(import.meta.url), root = resolve(self, "../../..");
const args = process.argv.slice(2), arg = (k: string) => { const i = args.indexOf(k); return i < 0 ? undefined : args[i + 1]; };
type Split = "tune" | "held-out";
interface Job { seed: number; split: Split | "all"; messy: number; guards: readonly Guard[]; firms: number; rows?: boolean; nobody?: boolean; look?: boolean }
interface Rows { firm: string; heldOut: boolean; rows: Row[]; months: number }

const shard = arg("--shard");
if (shard) {
  const [k, n] = shard.split("/").map(Number) as [number, number], job = JSON.parse(arg("--job")!) as Job;
  const out: unknown[] = [];
  for (let i = k; i < job.firms; i += n) {
    if (job.rows) { const f = makeFirm(job.seed, i); if (job.split === "all" || f.heldOut === (job.split === "held-out")) out.push({ firm: f.id, heldOut: f.heldOut, ...rowsOfFirm(f, i, job.seed) } satisfies Rows); }
    else { const r = runFirm(i, job); if (r) out.push(r); }
  }
  process.stdout.write(JSON.stringify(out));
} else await main();

/** The firms of one job, over the machine's cores; the order of the answer does not depend on how many. */
async function run<T extends { firm: string } = FirmResult>(job: Job): Promise<T[]> {
  const n = Math.max(1, Math.min(8, availableParallelism()));
  const parts = await Promise.all(Array.from({ length: n }, (_, k) => new Promise<T[]>((ok, no) => {
    const c = spawn(process.execPath, ["--import", "tsx", self, "--shard", `${k}/${n}`, "--job", JSON.stringify(job)], { stdio: ["ignore", "pipe", "inherit"], cwd: root });
    const chunks: Buffer[] = [];
    c.stdout.on("data", (d: Buffer) => chunks.push(d));
    c.on("error", no);
    c.on("close", (code) => { if (code === 0) ok(JSON.parse(Buffer.concat(chunks).toString("utf8")) as T[]); else no(new Error(`a part of the laboratory ended with ${code}`)); });
  })));
  return parts.flat().sort((a, b) => (a.firm < b.firm ? -1 : 1));
}

/** The learned weights against the points: fitted and cut on tuning firms, at the points' own number of false alarms, then judged on `on`. */
function contest(all: readonly Rows[], on: Split): Record<string, unknown> {
  const pick = (held: boolean) => { const xs = all.filter((r) => r.heldOut === held); return { rows: xs.flatMap((r) => r.rows), months: xs.reduce((a, r) => a + r.months, 0) }; };
  const tune = pick(false), test = on === "tune" ? tune : pick(true), points = (r: Row) => r.points, m = fit(tune.rows), learned = (r: Row) => score(m, r);
  const own = judge(tune.rows, points, TELL_AT, tune.months);
  // Scores come in steps: the cut just under and just over the points' number of false alarms, and the line between them.
  const level = (t: typeof tune, value: (r: Row) => number) => {
    const at = cut(tune.rows, value, tune.months, own.false_alarms), under = judge(t.rows, value, at, t.months), over = judge(t.rows, value, at - 2e-9, t.months), goal = judge(t.rows, points, TELL_AT, t.months).false_alarms;
    const f = over.false_alarms === under.false_alarms ? 0 : (goal - under.false_alarms) / (over.false_alarms - under.false_alarms);
    return { just_under: under, just_over: over, attacks_seen_at_the_points_false_alarms: Math.round((under.attacks_seen + f * (over.attacks_seen - under.attacks_seen)) * 1000) / 1000 };
  };
  return { fitted_on: "tuning firms", judged_on: on, weights: m.w.size, points: judge(test.rows, points, TELL_AT, test.months), learned_weights: level(test, learned) };
}

/** The monthly list: how long it is for honest firms, and how often a fraud's supplier is on it. */
function monthly(rs: readonly FirmResult[]): Record<string, unknown> {
  const per = rs.flatMap((r) => r.look!.shown).sort((a, b) => a - b), at = (q: number) => per[Math.floor(q * (per.length - 1))]!;
  return { honest_rows_per_look: { mean: Math.round((per.reduce((a, b) => a + b, 0) / per.length) * 100) / 100, median: at(0.5), one_in_ten_looks_has_at_least: at(0.9) }, honest_rows_that_did_not_fit: rs.reduce((a, r) => a + r.look!.more, 0), ...onList(rs.flatMap((r) => r.look!.listed)) };
}

/** The figures per kind of attack, for the maintainers: never inside the repository. */
function writePrivate(path: string, rs: readonly FirmResult[]): void {
  if (!relative(root, resolve(path)).startsWith("..")) throw new Error("the private part never goes inside the repository");
  writeFileSync(path, `${JSON.stringify(Object.fromEntries(GUARDS.map((g) => [g, byKind(rs, g)])), null, 2)}\n`);
}

async function main(): Promise<void> {
  const firms = Number(arg("--firms") ?? FIRMS);
  if (args.includes("--tune-model")) { console.log(contest(await run<Rows>({ seed: TUNE_SEED, split: "tune", messy: 1, guards: [], firms, rows: true }), "tune")); return; }
  if (args.includes("--tune")) {
    const rs = await run({ seed: TUNE_SEED, split: "tune", messy: 1, guards: ["rows", "watch", "joined"], firms, look: true, nobody: args.includes("--nobody") }), all = rs.flatMap((r) => r.attacks.watch);
    console.log(`MADE-UP tuning firms: ${rs.length}`); console.log(quietness(rs, "watch"), "joined:", quietness(rs, "joined"), "first year:", quietness(rs, "first_year").false_alarms_per_firm_per_month);
    const leads: Record<string, number> = {};
    for (const r of rs) for (const [k, v] of Object.entries(r.leads)) leads[k] = (leads[k] ?? 0) + v;
    console.log("false alarms per firm per month by sign", Object.fromEntries(Object.entries(leads).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, (v / 12 / rs.length).toFixed(3)])));
    console.log("by kind of firm", Object.fromEntries(FIRM_KINDS.map((k) => [k, quietness(rs.filter((r) => r.kind === k), "watch").false_alarms_per_firm_per_month])));
    console.log("all", caught(all), "joined", caught(rs.flatMap((r) => r.attacks.joined)), "kinds where joined lets more be paid than today:", worseKinds(rs, "joined", "rows"), worseKinds(rs, "joined", "rows", "lostPaused"), "today", quietness(rs, "rows"), caught(rs.flatMap((r) => r.attacks.rows)), "waits today", waiting(rs, "rows"), "waits joined", waiting(rs, "joined"), "monthly list", monthly(rs));
    const priv = arg("--private");
    if (priv) writePrivate(priv, rs);
    return;
  }
  const held = await run({ seed: SEED, split: "held-out", messy: 1, guards: GUARDS, firms, look: true }), rough = await run({ seed: SEED, split: "held-out", messy: 2, guards: ["watch"], firms });
  const nobody = await run({ seed: SEED, split: "held-out", messy: 1, guards: ["rows", "watch", "joined"], firms, nobody: true, look: true });
  // The rule the join must keep, on the firms it was fixed on.
  const tuned = [await run({ seed: TUNE_SEED, split: "tune", messy: 1, guards: ["rows", "joined"], firms }), await run({ seed: TUNE_SEED, split: "tune", messy: 1, guards: ["rows", "joined"], firms, nobody: true })];
  const model = contest(await run<Rows>({ seed: SEED, split: "all", messy: 1, guards: [], firms, rows: true }), "held-out");
  const priv = arg("--private");
  if (priv) { writePrivate(priv, held); writePrivate(`${priv}.nobody`, nobody); }
  const of = (g: Guard) => ({ ...quietness(held, g), ...caught(held.flatMap((r) => r.attacks[g])) });
  const kinds = Object.values(byKind(held, "watch"));
  const band = (lo: number, hi: number) => kinds.filter((k) => k.told >= lo && k.told < hi).length;
  const sha = (p: string) => createHash("sha256").update(readFileSync(resolve(root, p))).digest("hex");
  const record = {
    made_up: true,
    warning: "MADE-UP firms and attacks, generated from a seed (scripts/sentinel-lab/). These figures say how the guard does in this laboratory, not in any real company.",
    generated_by: "npm run sentinel:lab", seed: SEED,
    firms: { made: firms, held_out: held.length, kinds: FIRM_KINDS, honest_facts_in_two_years: held.reduce((a, r) => a + r.facts, 0) },
    attack_kinds: ATTACKS.length,
    assumed: "The person who must sign is fooled and signs the next working day; the call-back, the bank's payee check and the Checker are passed. The figures are Sentinel's alone.",
    measured: { "src/guard/detectors.ts": sha("src/guard/detectors.ts"), "src/guard/watch/watch.ts": sha("src/guard/watch/watch.ts"), "src/guard/watch/port.ts": sha("src/guard/watch/port.ts") },
    a_paused_agent: "A person lifts the pause at noon the next working day; paid_if_a_pause_never_ended counts it as never lifted.",
    attack_kinds_where_joined_lets_more_be_paid_than_today: Object.fromEntries(([["tuning_firms", tuned[0]!], ["tuning_firms_without_who_typed_it", tuned[1]!], ["held_out", held], ["held_out_without_who_typed_it", nobody]] as const).map(([k, rs]) => [k, { a_pause_ends_the_next_working_day: worseKinds(rs, "joined", "rows"), a_pause_never_ends: worseKinds(rs, "joined", "rows", "lostPaused") }])),
    honest_payments_wait: { today: waiting(nobody, "rows"), joined: waiting(nobody, "joined") },
    today: of("rows"), today_given_payee_and_agent: of("whole"), pattern_watch: of("watch"), joined: of("joined"),
    pattern_watch_first_year: quietness(held, "first_year"),
    pattern_watch_rougher_firms: { ...quietness(rough, "watch"), ...caught(rough.flatMap((r) => r.attacks.watch)) },
    joined_when_the_ledger_does_not_say_who_typed_it: { ...quietness(nobody, "joined"), ...caught(nobody.flatMap((r) => r.attacks.joined)) },
    monthly_list_if_an_owner_looks_every_month: { not_caught_only_on_the_list: true, ledger_says_who_typed_it: monthly(held), ledger_does_not_say: monthly(nobody) },
    small_model_against_points: model,
    pattern_watch_attack_kinds_by_share_told: { "95% or more": band(0.95, 2), "80 to 95%": band(0.8, 0.95), "50 to 80%": band(0.5, 0.8), "under 50%": band(0, 0.5) },
  };
  const text = `${JSON.stringify(record, null, 2)}\n`;
  if (args.includes("--check")) {
    if (readFileSync(resolve(root, OUT), "utf8") !== text) { console.error(`${OUT} is not what the code gives now: npm run sentinel:lab, and commit the result`); process.exit(1); }
    console.log(`${OUT} is current`); return;
  }
  writeFileSync(resolve(root, OUT), text); console.log(text);
}
