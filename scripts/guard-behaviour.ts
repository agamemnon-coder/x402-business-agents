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
import { agentDrift, DETECTORS, runDetectors, SIGNALS } from "../src/guard/detectors.js";
import { playbook } from "../src/guard/plan.js";
import { toGuardEvent, type FindingKind, type GuardEvent } from "../src/guard/types.js";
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

// --- Every rule, not only the baselines: the small things that go wrong in an ordinary firm, by our own guess --------------
/** What goes wrong on an ordinary day: how often a day has it, how many times then, and the event it leaves. */
const ROUGH: { what: string; a_day: number; times: [number, number]; make: (i: number) => Record<string, unknown> }[] = [
  { what: "a passkey check that fails (a wrong finger)", a_day: 0.15, times: [1, 2], make: () => ({ kind: "passkey.failure", credential: "cred-owner-0001" }) },
  { what: "an agent asks for a tool it does not have, the same one again", a_day: 0.04, times: [1, 2], make: () => ({ kind: "principal.tool_refused", agent: "reader", tool: "create_transfer" }) },
  { what: "a payment refused as outside the agent's task", a_day: 0.02, times: [1, 1], make: () => ({ kind: "task_mandate.refused", agent: "payer" }) },
  { what: "the same, for two bills of one supplier", a_day: 0.004, times: [2, 2], make: () => ({ kind: "task_mandate.refused", agent: "payer" }) },
  { what: "a forgotten script with a key that was taken back", a_day: 0.002, times: [1, 30], make: (i) => ({ kind: "agent.refused_try", agent: "ext:old-script", tries: i + 1 }) },
  { what: "a stranger's request with a key nobody knows", a_day: 0.05, times: [1, 15], make: (i) => ({ kind: "agent.refused_try", agent: "unknown", tries: i + 1 }) },
  { what: "a webhook whose signature does not check", a_day: 0.02, times: [1, 1], make: () => ({ kind: "airwallex.webhook_refused" }) },
  { what: "a document the model read otherwise than it says", a_day: 0.05, times: [1, 2], make: () => ({ kind: SIGNALS.reading[0]! }) },
  { what: "a small payment from an unknown sender", a_day: 0.03, times: [1, 3], make: () => ({ kind: SIGNALS.strangeMoney[0]! }) },
  { what: "a new supplier, and its first bill the same day", a_day: 0.04, times: [1, 1], make: () => ({ kind: "payee.added", payee: "New Supplier", agent: "payer" }) },
  { what: "a supplier with another bank account, checked and right", a_day: 0.008, times: [1, 1], make: () => ({ kind: "payee.changed", payee: "Old Supplier" }) },
  { what: "a payment that is refused for an ordinary reason (no money, a wrong name)", a_day: 0.05, times: [1, 2], make: () => ({ kind: "transfer.refused", reason: "insufficient_funds", proposal: "P-1" }) },
  { what: "the bank does not answer for some minutes", a_day: 0.02, times: [1, 4], make: () => ({ kind: "airwallex.unavailable" }) },
  { what: "a notary that does not answer once", a_day: 0.02, times: [1, 1], make: () => ({ kind: "notary.unavailable" }) },
  { what: "a witness of the key log that does not answer once", a_day: 0.02, times: [1, 1], make: () => ({ kind: "witness.unavailable" }) },
  { what: "a laptop whose check fails after a firmware update", a_day: 0.004, times: [1, 1], make: () => ({ kind: "notary.device_attestation_failed" }) },
  { what: "an approval key replaced as planned", a_day: 0.004, times: [1, 1], make: () => ({ kind: "keylog.key_rotated" }) },
  { what: "a page left open that asks too often, or signs in again", a_day: 0.05, times: [1, 60], make: () => ({ kind: "auth.failure" }) },
  { what: "a bill with odd wording that the check flags", a_day: 0.02, times: [1, 1], make: (i) => ({ kind: "document.injection_flagged", doc: String(i).padStart(64, "0") }) },
  { what: "a colleague added, or a rule changed", a_day: 0.01, times: [1, 1], make: () => ({ kind: "person.added" }) },
  { what: "an address for alerts taken off", a_day: 0.003, times: [1, 1], make: () => ({ kind: "alert.target_removed" }) },
  { what: "a connected tool that changed its description", a_day: 0.005, times: [1, 1], make: () => ({ kind: "mcp_firewall.tool_changed" }) },
  { what: "a payment with an unusual score that is held for a look", a_day: 0.01, times: [1, 1], make: () => ({ kind: "payment.anomaly_held", score: 0.7, proposal: "P-2" }) },
  { what: "a card charge that is declined", a_day: 0.02, times: [1, 2], make: () => ({ kind: "card.charge_declined", agent: "sourcing" }) },
];
/** The same for the new rules on an agent that drifts, planted in each firm's last Wednesday. */
const DRIFT: Record<string, { how: string; make: () => Record<string, unknown>[] }> = {
  revoked_key_keeps_trying: { how: "an agent whose access was taken back tries twelve times within the hour", make: () => [1, 10].map((tries) => ({ kind: "agent.refused_try", agent: "ext:scout", tries })) },
  one_tool_after_another: { how: "an agent tries seven different tools it does not have within the hour", make: () => Array.from({ length: 7 }, (_, i) => ({ kind: "principal.tool_refused", agent: "reader", tool: `tool_${i}` })) },
  amounts_that_climb: { how: "an agent pays six times in the hour, each time more, up to nine tenths of the limit", make: () => [0.2, 0.35, 0.5, 0.65, 0.8, 0.9].map((x) => ({ kind: "proposal.created", agent: "payer", who: "payer", act: "pay", eur: x })) },
  outside_its_task: { how: "an agent files six payments outside its task within the hour", make: () => Array.from({ length: 6 }, () => ({ kind: "task_mandate.refused", agent: "payer" })) },
};
function everyRule() {
  const d2 = dice(20261226), chance2 = (p: number) => d2() < p, int2 = (a: number, b: number) => a + Math.floor(d2() * (b - a + 1));
  const told: Partial<Record<FindingKind, number>> = {}, paused: Partial<Record<FindingKind, number>> = {}, found = Object.fromEntries(Object.keys(DRIFT).map((k) => [k, { how: DRIFT[k]!.how, planted: 0, found: 0, stopped: 0 }]));
  /** What has no ordinary cause: each event is itself the alarm of something broken or forged. */
  const NEVER_ORDINARY: FindingKind[] = ["device-boot-changed", "witness-split-view", "code-transparency-mismatch", "pq-verify-disagreement", "csprng-failure", "sentinel-drift", "tamper-alarm", "signed-terms-tamper"];
  const seen = new Set<string>(["passkey.success", "proposal.created", "proposal.approved"]);
  let firmDays = 0, n = 0;
  const event = (at: number, x: Record<string, unknown>): GuardEvent => { seen.add(String(x.kind)); const e = toGuardEvent({ id: `m:${++n}`, tenant: "t_made_up", at: iso(at), source: "audit", ...x }); if (!e) throw new Error(`no event: ${JSON.stringify(x)}`); return e; };
  for (let f = 0; f < life.length; f++) {
    const amounts = bills[f % bills.length]!, sorted = [...amounts].sort((a, b) => a - b), limit = Math.ceil(sorted[Math.floor(sorted.length * 0.7)]! / 50) * 50;
    for (let d = 0; d < DAYS; d++) {
      const t = START + d * DAY, wd = new Date(t).getUTCDay(), es: GuardEvent[] = [];
      for (let k = wd === 0 || wd === 6 ? 0 : int2(0, 6); k > 0; k--) es.push(event(t + int2(7, 18) * HOUR + int2(0, 59) * 60_000, { kind: "proposal.created", agent: "payer", who: "payer", act: "pay", eur: amounts[int2(0, amounts.length - 1)] }));
      for (const r of ROUGH) if (chance2(r.a_day)) { const at = t + int2(7, 18) * HOUR; for (let i = 0, k = int2(...r.times); i < k; i++) es.push(event(at + i * 60_000, r.make(i))); }
      firmDays++;
      const judge = (xs: GuardEvent[]) => runDetectors(xs, new Date(t + 19 * HOUR + 30 * 60_000), { aloneEur: () => limit }).filter((x) => x.severity !== "low");
      // Rules that look at one hour are asked at every hour that had something, as the guard's pass every five minutes would.
      const hours = [...new Set(es.map((e) => new Date(e.at).getUTCHours()))], day = new Map(judge(es).map((x) => [x.id, x]));
      for (const h of hours) for (const x of runDetectors(es.filter((e) => new Date(e.at).getUTCHours() <= h), new Date(t + (h + 1) * HOUR - 1), { aloneEur: () => limit })) if (x.severity !== "low" && !day.has(x.id)) day.set(x.id, x);
      for (const x of day.values()) { told[x.kind] = (told[x.kind] ?? 0) + 1; if (playbook([x]).some((a) => a.action === "pause_agent" || a.action === "hold_payment")) paused[x.kind] = (paused[x.kind] ?? 0) + 1; }
      if (d === DAYS - 3) for (const [k, a] of Object.entries(DRIFT)) {
        const at = t + 11 * HOUR, more = a.make().map((x, i) => event(at + i * 60_000, "eur" in x ? { ...x, eur: Number(x.eur) * limit } : x));
        const mine = runDetectors([...es, ...more], new Date(at + 30 * 60_000), { aloneEur: () => limit }).filter((x) => x.severity !== "low" && x.evidence.some((id) => more.some((m) => m.id === id)));
        found[k]!.planted++; if (mine.length) found[k]!.found++; if (playbook(mine).some((x) => x.action === "pause_agent")) found[k]!.stopped++;
      }
    }
  }
  const year = (x: number) => Math.round((x / firmDays) * 365 * 100) / 100;
  // A rule none of whose events was made up is not measured, and says so: it is no zero.
  const kinds = Object.keys(DETECTORS) as FindingKind[], ran = new Set<FindingKind>(Object.keys(told) as FindingKind[]);
  const reads: Partial<Record<FindingKind, readonly string[]>> = { "payment-refusals": SIGNALS.refusal, "new-payee": SIGNALS.newPayee, "bank-details-change": SIGNALS.bankChange, "anomaly-score": SIGNALS.anomaly, "key-log-event": SIGNALS.keylog, "notary-trouble": SIGNALS.notary, "device-attestation-failed": SIGNALS.attestation, "witness-trouble": SIGNALS.witness, "api-abuse": SIGNALS.api, "injection-campaign": SIGNALS.injection, "alert-silencing": SIGNALS.silencing, "control-change": ["person.added"], "bank-outage": SIGNALS.bankOutage, "connector-trouble": SIGNALS.connector, "signature-burst": SIGNALS.signature, "agent-overreach": [...SIGNALS.overreach, ...SIGNALS.refusedTry], "agent-drift": [...SIGNALS.outsideTask, "principal.tool_refused", "proposal.created"], "velocity-spike": ["proposal.created"], "webhook-signature-failure": SIGNALS.webhook, "reading-refused": SIGNALS.reading, "strange-money": SIGNALS.strangeMoney };
  for (const k of kinds) if (reads[k]?.some((s) => seen.has(s))) ran.add(k);
  return {
    note: "What goes wrong in an ordinary firm is our own guess (went_wrong). A rule none of whose events was made up is under not_measured; the baselines' own rule is measured above.",
    went_wrong: ROUGH.map((r) => ({ what: r.what, a_day: r.a_day, times: r.times })), firm_days: firmDays,
    false_alarms_per_firm_per_year: Object.fromEntries(kinds.filter((k) => ran.has(k)).map((k) => [k, { told: year(told[k] ?? 0), stopped_an_agent_or_a_payment: year(paused[k] ?? 0) }])),
    no_ordinary_cause: NEVER_ORDINARY, not_measured: kinds.filter((k) => !ran.has(k) && k !== "unusual-behaviour" && !NEVER_ORDINARY.includes(k)),
    planted: found,
  };
}

/**
 * How often ordinary bills on a busy day look like amounts that climb to the limit to pay alone (agentDrift), when the guard
 * looks after every payment as its passes do: 500 days for each of the pilot's five firms, their own bills in any order.
 */
export function climbsOnBusyDays() {
  const d3 = dice(20261227), days = 500, share: Record<string, number> = {};
  for (const n of [4, 6, 8, 10, 15, 20, 30]) {
    let told = 0;
    for (const amounts of bills) for (let d = 0; d < days; d++) {
      const limit = Math.ceil([...amounts].sort((a, b) => a - b)[Math.floor(amounts.length * 0.7)]! / 50) * 50;
      const es = Array.from({ length: n }, () => START + (7 + d3() * 11) * HOUR).sort((a, b) => a - b).map((t, i) => toGuardEvent({ id: `b:${i}`, tenant: "t_made_up", at: iso(t), source: "audit", kind: "proposal.created", agent: "payer", who: "payer", act: "pay", eur: amounts[Math.floor(d3() * amounts.length)]! })!);
      if (es.some((e, i) => agentDrift(limit)("t_made_up", es.slice(0, i + 1), new Date(Date.parse(e.at) + 60_000)).length > 0)) told++;
    }
    share[n] = Math.round((told / (days * bills.length)) * 1000) / 10;
  }
  return { note: "Ordinary bills that look like amounts climbing to the limit: of a hundred days with so many bills, how many tell it wrongly when the guard looks after every payment. It only tells.", days: days * bills.length, percent_of_days_by_bills_a_day: share };
}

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
    attacks, pilot_firms: pilot, every_rule: everyRule(), climbs_on_busy_days: climbsOnBusyDays(),
  };
}

if (process.argv[1]?.endsWith("guard-behaviour.ts")) {
  const text = `${JSON.stringify(measure(), null, 2)}\n`;
  if (process.argv.includes("--check")) { if (readFileSync(OUT, "utf8") !== text) { console.error(`${OUT} is not what the code gives now: npm run guard:behaviour`); process.exit(1); } console.log("ok"); }
  else { writeFileSync(OUT, text); console.log(text); }
}
