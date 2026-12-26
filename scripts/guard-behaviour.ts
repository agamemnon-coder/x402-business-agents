// How often Sentinel Guard's baselines (src/guard/behaviour.ts, P20-010) are wrong, and what they find. Two sorts of
// made-up companies: the 120 firms of scripts/breach-signs.ts over 26 weeks (sign-ins, exports, a key's reads, evenings),
// here with approvals, an agent that files bills, now and then a very large one, a few settings, summer time and for some a working week in America; and
// the five firms of the pilot walks (fixtures/pilot-firms) with their own bills in their own month. Every day is judged as
// the guard would: by the 56 days before it, the newest day left out. Then one attack is planted in each firm's last day.
//
// Invented firms and habits: this measures the rules against our own guesses about ordinary work, never against a real
// company. The numbers are the same every time (a fixed seed).
//   npm run guard:behaviour            writes docs/security/behaviour-eval.json
//   npm run guard:behaviour -- --check fails when the committed file is not what the code gives now
import { readFileSync, writeFileSync } from "node:fs";
import { actOfLog, AMOUNT_CLASSES, BASELINE_DAYS, known, makeBaselines, MIN_ACTIVE_DAYS, MIN_SPAN_DAYS, unusual, type ActIn } from "../src/guard/behaviour.js";
import { evenings, life } from "./breach-signs.js";

const OUT = "docs/security/behaviour-eval.json", DAY = 86_400_000, HOUR = 3_600_000, START = Date.parse("2026-01-05T00:00:00Z"), DAYS = 182, SUMMER = Date.parse("2026-03-29T01:00:00Z");
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const rnd = dice(20261225), int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), chance = (p: number) => rnd() < p, one = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)]!;
const iso = (t: number) => new Date(t).toISOString();

const KEYS = ["bakery", "builder", "webshop", "bookkeeper", "office"] as const;
interface Pilot { people: { role: string }[]; ill: { days: [number, number]; who: string }; documents: { day: number; net: string; kind: string; currency?: string }[] }
const pilots = KEYS.map((k) => JSON.parse(readFileSync(`fixtures/pilot-firms/${k}.json`, "utf8")) as Pilot);
const bills = pilots.map((p) => p.documents.filter((d) => d.kind === "invoice").map((d) => Number(d.net) * 1.21));

/** One firm's ordinary acts: what breach-signs made up, and what it has not: approvals, an agent, settings. */
function ordinary(f: number): ActIn[] {
  const out: ActIn[] = [], amounts = bills[f % bills.length]!, owner = `u${f}_0`, who = (a: string) => (a.startsWith("u") ? `u_${a.slice(1)}` : a);
  // One firm in ten works a week from America, on American hours.
  const away = chance(0.1) ? START + int(60, DAYS - 8) * DAY : 0, abroad = (t: number) => away > 0 && t >= away && t < away + 7 * DAY;
  for (const e of [...life[f]!, ...evenings(f)]) {
    const t0 = Date.parse(e.at), person = e.actor!.startsWith("u"), gone = person && e.actor === owner && abroad(t0);
    const t = t0 - (person && t0 >= SUMMER ? HOUR : 0) + (gone ? 7 * HOUR : 0), geo = gone && e.country ? "US" : e.country, act = actOfLog(e.kind, e.route, !person);
    if (act) out.push({ who: who(e.actor!), act, at: iso(t), geo });
    if (e.kind !== "passkey.success" || e.actor !== owner) continue;
    if (chance(0.5)) for (let n = int(1, 6), at = t; n > 0; n--) out.push({ who: who(owner), act: "approve", at: iso((at += int(1, 4) * 60_000)), geo, eur: one(amounts) });
    if (chance(0.015)) out.push({ who: who(owner), act: chance(0.5) ? "rules" : "access", at: iso(t + 5 * 60_000), geo: null });
  }
  for (let d = 0; d < DAYS; d++) {
    const t = START + d * DAY, wd = new Date(t).getUTCDay();
    // Bills come by mail on working days, now and then at night or in a weekend.
    for (let n = wd === 0 || wd === 6 ? (chance(0.15) ? 1 : 0) : int(0, 4); n > 0; n--) out.push({ who: "payer", act: "pay", at: iso(t + (chance(0.05) ? int(0, 23) : int(7, 18)) * HOUR + int(0, 3500) * 1000), eur: one(amounts) });
    // About once in half a year a bill ten times the largest so far (a machine, a year's insurance), signed the same day.
    if (chance(0.006)) { const eur = Math.max(...amounts) * 10, at = t + int(7, 18) * HOUR; out.push({ who: "payer", act: "pay", at: iso(at), eur }, { who: who(owner), act: "approve", at: iso(t + int(8, 20) * HOUR), geo: "NL", eur }); }
    if (chance(0.03)) out.push({ who: "payer", act: "supplier", at: iso(t + int(8, 17) * HOUR) });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : 1));
}

const between = (acts: readonly ActIn[], a: number, b: number) => { const x = iso(a), y = iso(b); return acts.filter((e) => e.at >= x && e.at < y); };
/** What the guard would say at the end of the day that ends at `end`, with `more` planted in it. */
function judged(acts: readonly ActIn[], end: number, more: readonly ActIn[] = []) {
  const base = makeBaselines(between(acts, end - (BASELINE_DAYS + 1) * DAY, end - DAY));
  return { found: unusual([...between(acts, end - DAY, end), ...more], base), judged: [...base.values()].filter(known).length };
}

const ATTACKS: Record<string, { how: string; make: (f: number, day: number) => ActIn[] }> = {
  stolen_session: { how: "the owner's passkey signs in from Brazil at 02:00 and approves an ordinary amount", make: (f, d) => [{ who: `u_${f}_0`, act: "sign_in", at: iso(d + 2 * HOUR), geo: "BR" }, { who: `u_${f}_0`, act: "approve", at: iso(d + 2 * HOUR + 300_000), geo: "BR", eur: 400 }] },
  stolen_session_by_day: { how: "the same in office hours, from Brazil, for an amount far above any before", make: (f, d) => [{ who: `u_${f}_0`, act: "approve", at: iso(d + 11 * HOUR), geo: "BR", eur: 240_000 }] },
  misled_agent_at_night: { how: "the agent files a payment far above any before at 02:00", make: (_f, d) => [{ who: "payer", act: "pay", at: iso(d + 2 * HOUR), eur: 240_000 }] },
  misled_agent_by_day: { how: "the agent files that payment in office hours", make: (_f, d) => [{ who: "payer", act: "pay", at: iso(d + 11 * HOUR), eur: 240_000 }] },
  stolen_key: { how: "the API key exports from Brazil, which it never did (firms with a key)", make: (f, d) => [{ who: `k${String(f).padStart(12, "0")}`, act: "export", at: iso(d + 11 * HOUR), geo: "BR" }] },
  careful_insider: { how: "the owner's passkey approves an ordinary amount at an ordinary hour from home", make: (f, d) => [{ who: `u_${f}_0`, act: "approve", at: iso(d + 11 * HOUR), geo: "NL", eur: 400 }] },
};

export function measure() {
  const wrong = { told: 0, asked_for_a_passkey: 0, held_a_payment: 0 }, odd: Record<string, number> = {}, hit = new Set<number>(), attacks = Object.fromEntries(Object.keys(ATTACKS).map((k) => [k, { how: ATTACKS[k]!.how, planted: 0, found: 0, stopped: 0 }]));
  let firmDays = 0, whoDays = 0, away = 0;
  for (let f = 0; f < life.length; f++) {
    const acts = ordinary(f);
    if (acts.some((a) => a.geo === "US")) away++;
    for (let d = 2; d <= DAYS; d++) {
      const r = judged(acts, START + d * DAY);
      if (r.judged) { firmDays++; whoDays += r.judged; }
      for (const u of r.found) { hit.add(f); wrong[!u.serious ? "told" : u.is === "agent" ? "held_a_payment" : "asked_for_a_passkey"]++; const k = u.odd.join("+"); odd[k] = (odd[k] ?? 0) + 1; }
    }
    // The last Wednesday: an ordinary day of work.
    const end = START + (DAYS - 3) * DAY;
    for (const [k, a] of Object.entries(ATTACKS)) {
      if (k === "stolen_key" && !acts.some((x) => x.who.startsWith("k"))) continue;
      const more = a.make(f, end - DAY), r = judged(acts, end, more), mine = r.found.find((u) => u.who === more[0]!.who && u.acts.some((x) => more.includes(x)));
      attacks[k]!.planted++; if (mine) attacks[k]!.found++; if (mine?.serious) attacks[k]!.stopped++;
    }
  }
  const total = wrong.told + wrong.asked_for_a_passkey + wrong.held_a_payment, weeks = firmDays / 7;
  // The pilot's own five firms: their month is all there is of them.
  const pilot = pilots.map((p, i) => {
    const day1 = Date.parse("2027-01-04T00:00:00Z"), acts: ActIn[] = p.documents.flatMap((d) => {
      const t = day1 + (d.day - 1) * DAY, ill = d.day >= p.ill.days[0] && d.day <= p.ill.days[1] ? p.ill.days[1] + 1 : d.day, eur = d.currency && d.currency !== "EUR" ? null : Number(d.net) * 1.21;
      return [{ who: "payer", act: "pay" as const, at: iso(t + int(8, 17) * HOUR), eur }, { who: "u_owner", act: "approve" as const, at: iso(day1 + (ill - 1) * DAY + int(17, 20) * HOUR), geo: "NL", eur }];
    });
    let days = 0, alarms = 0;
    for (let d = 1; d <= 30; d++) { const r = judged(acts, day1 + d * DAY); if (r.judged) days++; alarms += r.found.length; }
    return { firm: KEYS[i]!, days_somebody_was_judged: days, false_alarms: alarms };
  });
  return {
    format: "purser.behaviour-eval/v1", made_up: true, generated_by: "scripts/guard-behaviour.ts",
    note: "Invented firms and habits: the rules against our own guesses about ordinary work, never against a real company. Measure again after the first months of real use.",
    limits: { baseline_days: BASELINE_DAYS, min_active_days: MIN_ACTIVE_DAYS, min_span_days: MIN_SPAN_DAYS, amount_classes_eur: AMOUNT_CLASSES },
    firms: life.length, days: DAYS, firms_that_worked_a_week_from_america: away, days_judged: firmDays, people_keys_and_agents_judged: whoDays,
    false_alarms: { ...wrong, total, per_firm_per_year: Math.round((total / weeks) * 52 * 100) / 100, firms_with_one: hit.size, in_what: Object.fromEntries(Object.entries(odd).sort(([, a], [, b]) => b - a)) },
    attacks, pilot_firms: pilot,
  };
}

if (process.argv[1]?.endsWith("guard-behaviour.ts")) {
  const text = `${JSON.stringify(measure(), null, 2)}\n`;
  if (process.argv.includes("--check")) { if (readFileSync(OUT, "utf8") !== text) { console.error(`${OUT} is not what the code gives now: npm run guard:behaviour`); process.exit(1); } console.log("ok"); }
  else { writeFileSync(OUT, text); console.log(text); }
}
