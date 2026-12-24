// Sentinel's laboratory (scripts/sentinel-lab/, docs/security/sentinel-lab.md): MADE-UP firms. Breaks if the same seed gives other
// firms, if a made-up account number could be a real one, if the record is not the committed watch's, or if the watch
// cries wolf more than once a month in an ordinary firm of the sample. The full run is npm run sentinel:lab -- --check.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ATTACKS, lay } from "../scripts/sentinel-lab/attacks.js";
import { rand } from "../scripts/sentinel-lab/rand.js";
import { caught, quietness, runFirm, SEED, TUNE_SEED, type FirmResult } from "../scripts/sentinel-lab/run.js";
import { FIRM_KINDS, makeFirm } from "../scripts/sentinel-lab/world.js";
import { toFact } from "../src/guard/watch/facts.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
interface Part { attacks: number; told: number; stopped: number; false_alarms_per_firm_per_month: number; false_stops_per_firm_per_month: number; firms_over_one_a_month: number; paid_with_stops_only: number }
interface List { on_the_list: number; on_the_list_because_of_it: number; median_days_to_the_list: number; honest_rows_per_look: { mean: number } }
const first = JSON.parse(read("docs/evidence/sentinel-lab-first.json")) as { seed: number; made_up: boolean; today: Part; joined_when_the_ledger_does_not_say_who_typed_it: Part };
const second = JSON.parse(read("docs/evidence/sentinel-lab-second.json")) as typeof first;
const third = JSON.parse(read("docs/evidence/sentinel-lab-third.json")) as typeof first;
interface Broken { a_pause_ends_the_next_working_day: number; a_pause_never_ends: number }
interface Wait { pauses_of_an_agent_per_firm_per_month: number; of_which_told_only_the_next_morning: number; honest_payments_that_wait: number }
const record = JSON.parse(read("docs/evidence/sentinel-lab.json")) as { attack_kinds_where_joined_lets_more_be_paid_than_today: Record<string, Broken>; honest_payments_wait: { today: Wait; joined: Wait }; monthly_list_if_an_owner_looks_every_month: { ledger_does_not_say: List }; made_up: boolean; warning: string; seed: number; firms: { made: number; held_out: number }; attack_kinds: number; measured: Record<string, string>; today: Part; pattern_watch: Part; joined: Part; joined_when_the_ledger_does_not_say_who_typed_it: Part };

describe("the made-up firms", () => {
  const firms = FIRM_KINDS.map((_, i) => makeFirm(SEED, i));
  it("one of each kind, the same from the same seed, another from another", () => {
    expect(new Set(firms.map((f) => f.kind)).size).toBe(FIRM_KINDS.length);
    expect(makeFirm(SEED, 3)).toEqual(firms[3]);
    expect(makeFirm(SEED + 1, 3).facts).not.toEqual(firms[3]!.facts);
  });
  it("every fact is a fact; every supplier and account is plainly invented", () => {
    for (const f of firms) for (const x of f.facts) {
      expect(toFact(x)).toEqual(x);
      if (x.t !== "payment") continue;
      if (!x.supplier.endsWith("-proef") || !(x.account === null || x.account.startsWith("acct_"))) throw new Error(`${x.supplier} ${x.account} could be taken for real`);
    }
  });
  it("every kind of attack can be laid, is marked, and takes money", () => {
    const laid = new Set<string>();
    for (const f of firms) for (const k of ATTACKS) {
      const l = lay(k, f, rand(SEED, "test", f.id, k));
      if (!l) continue;
      laid.add(k);
      expect(l.facts.every((x) => x.id.startsWith("X-") && toFact(x) !== null)).toBe(true);
      expect([...l.loot.values()].reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    }
    expect([...laid].sort()).toEqual([...ATTACKS].sort());
  });
});

describe("the watch in the laboratory", () => {
  it("a sample of tuning firms: at most one false alarm a month, and most attacks seen", () => {
    const rs: FirmResult[] = [];
    for (let i = 0; rs.length < 21; i++) { const r = runFirm(i, { seed: TUNE_SEED, guards: ["watch"], split: "tune" }); if (r) rs.push(r); }
    const q = quietness(rs, "watch"), c = caught(rs.flatMap((r) => r.attacks.watch));
    expect(q.false_alarms_per_firm_per_month).toBeLessThanOrEqual(1);
    // 0.135 over all tuning firms (the once-only stop of a supplier with no other customer included); these are 21.
    expect(q.false_stops_per_firm_per_month).toBeLessThanOrEqual(0.2);
    expect(c.told).toBeGreaterThanOrEqual(0.7);
    expect(runFirm(0, { seed: TUNE_SEED, guards: ["watch"], look: true })).toEqual(runFirm(0, { seed: TUNE_SEED, guards: ["watch"], look: true }));
  }, 60_000);
});

describe("the record and the page", () => {
  const page = read("docs/security/sentinel-lab.md");
  it("says it is made up, carries its seed, and measured the watch that is committed", () => {
    expect(record.made_up).toBe(true); expect(record.warning).toContain("MADE-UP");
    expect(record.seed).toBe(SEED); expect(record.attack_kinds).toBe(ATTACKS.length); expect(record.firms.held_out).toBeGreaterThan(600);
    for (const f of ["src/guard/watch/watch.ts", "src/guard/watch/port.ts"]) expect(record.measured[f]).toBe(createHash("sha256").update(read(f)).digest("hex"));
    expect(first).toMatchObject({ made_up: true, seed: TUNE_SEED }); expect(second).toMatchObject({ made_up: true, seed: 20261225 }); expect(third).toMatchObject({ made_up: true, seed: 20261226 }); expect(new Set([SEED, TUNE_SEED, second.seed, third.seed]).size).toBe(4);
  });
  it("with the watch more is paid than today at no kind of attack, on any firms, whether a pause ends or not", () => {
    const none = { a_pause_ends_the_next_working_day: 0, a_pause_never_ends: 0 };
    expect(record.attack_kinds_where_joined_lets_more_be_paid_than_today).toEqual({ tuning_firms: none, tuning_firms_without_who_typed_it: none, held_out: none, held_out_without_who_typed_it: none });
  });
  it("names no attack kind the guard is weak at", () => { for (const k of ATTACKS) expect(JSON.stringify([record, first, second, third])).not.toContain(`"${k}"`); });
  it("the page's figures are the record's, and it says the firms are made up", () => {
    expect(page).toContain("MADE-UP");
    for (const p of [first.today, first.joined_when_the_ledger_does_not_say_who_typed_it, second.today, second.joined_when_the_ledger_does_not_say_who_typed_it, third.today, third.joined_when_the_ledger_does_not_say_who_typed_it, record.today, record.joined, record.joined_when_the_ledger_does_not_say_who_typed_it]) {
      for (const x of [p.told, p.stopped, p.paid_with_stops_only, p.firms_over_one_a_month]) expect(page).toContain(`${(x * 100).toFixed(1)}%`);
      for (const x of [p.false_alarms_per_firm_per_month, p.false_stops_per_firm_per_month]) expect(page).toContain(x.toFixed(2));
    }
    for (const w of [record.honest_payments_wait.today, record.honest_payments_wait.joined]) for (const x of [w.pauses_of_an_agent_per_firm_per_month.toFixed(2), w.of_which_told_only_the_next_morning.toFixed(2), `${(w.honest_payments_that_wait * 100).toFixed(1)}%`]) expect(page).toContain(x);
    const l = record.monthly_list_if_an_owner_looks_every_month.ledger_does_not_say;
    for (const x of [`${(l.on_the_list * 100).toFixed(1)}%`, `${(l.on_the_list_because_of_it * 100).toFixed(1)}%`, `${l.median_days_to_the_list} days`, `${l.honest_rows_per_look.mean} rows`]) expect(page).toContain(x);
  });
});
