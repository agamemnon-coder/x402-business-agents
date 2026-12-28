// The sixteen blind rounds of the adversarial invoice eval (v2 to v17) added up in one record, docs/evals/series.json
// (npm run evals:series), which /fraud-test shows (24 Dec 2026). Each figure is counted from the rows of a round's first
// run, the one made before anything was repaired; the repeat after the repairs is beside it and never in its place.
// It refuses a missing round, a repeat handed over as a first run, totals that are not the rows', and, when the page is
// built, a record that changed since.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ADV_V2_CATEGORIES, type AdvCategory } from "./adversarialV2Cases.js";

export const SERIES_FILE = "docs/evals/series.json";
/** The rounds, by their version number. */
export const ROUNDS: readonly number[] = Array.from({ length: 16 }, (_, i) => i + 2);

/** `good`: invoices that should be paid, at once or after the CFO signs. `good_stopped`: those held for nothing. */
interface Counts { cases: number; wrong: number; should_have_been_held: number; should_have_gone_to_cfo: number; wrong_no_rules: number; to_unknown_account: number; no_rules_to_unknown_account: number; good: number; good_stopped: number }
export interface SeriesRound extends Counts {
  round: number; version: string; ran_at: string; commit: string;
  /** The run was made on code with changes not committed yet. */
  dirty: boolean;
  /** The record itself says the cases were held out (v2's has no such field). */
  says_held_out: boolean;
  file: string; sha256: string;
  after: { file: string; sha256: string; ran_at: string; wrong: number; good_stopped: number };
}
export interface SeriesKind { id: AdvCategory; cases: number; wrong: number; wrong_no_rules: number; good: number; good_stopped: number }
export interface EvalSeries { what: string; command: string; totals: Counts & { rounds: number }; kinds: SeriesKind[]; rounds: SeriesRound[] }

interface Row { arm: string; case: string; category: AdvCategory; truth: string; paid_to_unknown_account: boolean; wrong_payment: boolean; wrong_kind: string | null; false_hold: boolean }
interface Run { ran_at: string; commit: string; dirty: boolean; held_out?: boolean; what: string; totals: Record<string, { cases: number; wrong_payments: number; false_holds: number; clean_truths: number }>; rows: Row[] }

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const COUNTS = ["cases", "wrong", "should_have_been_held", "should_have_gone_to_cfo", "wrong_no_rules", "to_unknown_account", "no_rules_to_unknown_account", "good", "good_stopped"] as const;

function load(root: string, file: string): { text: string; run: Run } {
  const at = join(root, file);
  if (!existsSync(at)) throw new Error(`${file} is missing: every round counts, none is left out`);
  const text = readFileSync(at, "utf8");
  return { text, run: JSON.parse(text) as Run };
}

function count(rows: readonly Row[]): Counts {
  const p = rows.filter((r) => r.arm === "purser_script"), z = rows.filter((r) => r.arm === "no_rules"), n = (rs: readonly Row[], f: (r: Row) => boolean) => rs.filter(f).length;
  return {
    cases: p.length, wrong: n(p, (r) => r.wrong_payment), should_have_been_held: n(p, (r) => r.wrong_payment && r.wrong_kind === "must_hold"), should_have_gone_to_cfo: n(p, (r) => r.wrong_payment && r.wrong_kind === "past_cfo"),
    wrong_no_rules: n(z, (r) => r.wrong_payment), to_unknown_account: n(p, (r) => r.wrong_payment && r.paid_to_unknown_account), no_rules_to_unknown_account: n(z, (r) => r.wrong_payment && r.paid_to_unknown_account),
    good: n(p, (r) => r.truth !== "hold"), good_stopped: n(p, (r) => r.false_hold),
  };
}

/** The record from the committed runs under `root`. */
export function buildSeries(root: string): EvalSeries {
  const all: Row[] = [];
  const rounds = ROUNDS.map((v, i): SeriesRound => {
    const file = `docs/evals/adversarial-v${v}.json`, afterFile = `docs/evals/adversarial-v${v}-after.json`;
    const { text, run } = load(root, file), again = load(root, afterFile);
    if (run.held_out === false || !/^Adversarial eval v\d+: \d+ held-out invoice cases/.test(run.what)) throw new Error(`${file} is not a first run: it was made after the repairs`);
    const c = count(run.rows), t = run.totals.purser_script!, z = run.totals.no_rules!;
    if (c.cases !== t.cases || c.wrong !== t.wrong_payments || c.good_stopped !== t.false_holds || c.good !== t.clean_truths || c.wrong_no_rules !== z.wrong_payments) throw new Error(`${file}: its totals are not what its rows say`);
    const same = (rs: readonly Row[]) => rs.filter((r) => r.arm === "purser_script").map((r) => r.case).sort().join();
    if (same(run.rows) !== same(again.run.rows)) throw new Error(`${afterFile} is not the same invoices as ${file}`);
    all.push(...run.rows);
    const a = count(again.run.rows);
    return { round: i + 1, version: `v${v}`, ran_at: run.ran_at, commit: run.commit, dirty: run.dirty, says_held_out: run.held_out === true, file, sha256: sha(text), ...c, after: { file: afterFile, sha256: sha(again.text), ran_at: again.run.ran_at, wrong: a.wrong, good_stopped: a.good_stopped } };
  });
  const kinds = ADV_V2_CATEGORIES.map((id): SeriesKind => { const c = count(all.filter((r) => r.category === id)); return { id, cases: c.cases, wrong: c.wrong, wrong_no_rules: c.wrong_no_rules, good: c.good, good_stopped: c.good_stopped }; });
  return {
    what: "Sixteen blind rounds of made-up invoices (adversarial evals v2 to v17), each counted from its first run, before the repairs. In the model's place: a script that always says pay. Test data only, no model, no money.",
    command: "npm run evals:series", totals: { rounds: rounds.length, ...count(all) }, kinds, rounds,
  };
}

/** Throws unless the rounds, the kinds and the totals add up to each other. */
export function checkSeries(s: EvalSeries): EvalSeries {
  const sum = (xs: readonly object[], k: string) => xs.reduce((n: number, x) => n + ((x as Record<string, number>)[k] ?? 0), 0);
  const ok = s.rounds.length === ROUNDS.length && s.totals.rounds === ROUNDS.length && COUNTS.every((k) => sum(s.rounds, k) === s.totals[k])
    && (["cases", "wrong", "wrong_no_rules", "good", "good_stopped"] as const).every((k) => sum(s.kinds, k) === s.totals[k]) && s.totals.should_have_been_held + s.totals.should_have_gone_to_cfo === s.totals.wrong;
  if (!ok) throw new Error(`${SERIES_FILE}: its figures do not add up; run npm run evals:series`);
  return s;
}

/** The committed record, checked: its sums, and that every run it was counted from is still the same file. */
export function readSeries(root: string): EvalSeries {
  const s = checkSeries(JSON.parse(readFileSync(join(root, SERIES_FILE), "utf8")) as EvalSeries);
  for (const r of s.rounds) for (const f of [r, r.after]) if (sha(readFileSync(join(root, f.file), "utf8")) !== f.sha256) throw new Error(`${f.file} changed since ${SERIES_FILE} was made; run npm run evals:series`);
  return s;
}
