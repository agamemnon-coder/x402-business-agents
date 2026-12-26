// How each person, key and agent of one company normally acts, and what is far outside it (P20-010, 25 Dec 2026).
//
// A baseline is counts only, over the last BASELINE_DAYS days of the company's own events: on how many days in which hour
// (UTC), how many days of each kind of act, how many days from which country (the country only, as the security log keeps
// it), and the highest class of amount. No time, address, supplier, amount or text of a single act is in it. It is made
// anew once a day and the old one is gone (cloud/src/guardBaselines.ts); it is never sent to a model (./triage.ts).
//
// What it may lead to: the owners are told, the next approval asks one more passkey check, or an agent's own payment is
// held until an owner or the CFO lets it go. It never pays, never signs anybody out and never stops a person's signature.
// Who has too little history is not judged at all. The thresholds are here and only here, and how often they are wrong
// on made-up companies is measured by scripts/guard-behaviour.ts (docs/security/behaviour-eval.json).

import { z } from "zod";

/** The kinds of act that are counted. What a person reads is not one of them, only what an API key reads. */
export const ACTS = ["sign_in", "approve", "pay", "supplier", "access", "rules", "export", "read"] as const;
export type Act = (typeof ACTS)[number];
/** The acts that move money or say who may: with one of these, two differences are enough to ask a passkey again. */
const WEIGHTY: ReadonlySet<Act> = new Set(["approve", "pay", "supplier", "access", "rules"]);

/** How far back a baseline looks, the newest day left out: today must not teach itself. */
export const BASELINE_DAYS = 56;
/** Too little to judge by: fewer active days than this, or all of them within fewer than this many days. */
export const MIN_ACTIVE_DAYS = 8, MIN_SPAN_DAYS = 21;
/** An hour or a country is usual once it was seen on this many different days: one odd day does not teach. */
const USUAL_DAYS = 2;
/** An act within this many hours of a usual one is at a usual hour (summer time, a late evening). */
const HOURS_AROUND = 2;
/** Amounts known before a higher one means anything, and how many classes higher is far. */
const MIN_AMOUNTS = 5, CLASSES_ABOVE = 2;
/** Acts of one person, key or agent this close together are looked at as one. */
const TOGETHER_MS = 60 * 60_000;

/** Upper ends of the classes of amount, in euros. Class 0 is below the first, the last is everything above. */
export const AMOUNT_CLASSES = [100, 500, 1_000, 5_000, 10_000, 50_000, 100_000] as const;
export const amountClass = (eur: number): number => { const i = AMOUNT_CLASSES.findIndex((x) => eur < x); return i < 0 ? AMOUNT_CLASSES.length : i; };

const Days = z.number().int().min(0).max(BASELINE_DAYS + 1);
/** One baseline as it is kept: counts of days, nothing else. */
export const Baseline = z.strictObject({
  v: z.literal(1),
  /** Days with at least one act, and the days from the first to the last of them. */
  days: Days, span: Days,
  /** On how many days in each hour of the day (UTC). */
  hours: z.array(Days).length(24),
  acts: z.partialRecord(z.enum(ACTS), Days),
  /** Country (ISO 3166 alpha-2) to days. */
  places: z.record(z.string().regex(/^[A-Z]{2}$/), Days),
  /** How many amounts were known, and the class of the highest. */
  amounts: z.number().int().min(0), top: z.number().int().min(0).max(AMOUNT_CLASSES.length).nullable(),
});
export type Baseline = z.infer<typeof Baseline>;
/** Who: a person (u_...), a key (k...), an agent (its name) or a passkey the runner knows. */
export type Baselines = ReadonlyMap<string, Baseline>;

/** One act, or many of one kind in one hour: `at` need only be right to the hour. */
export interface ActIn { who: string; act: Act; at: string; geo?: string | null; eur?: number | null }

/** The baselines of one company's acts: each who apart. Pure; what is older or newer than it should be is the caller's to leave out. */
export function makeBaselines(acts: Iterable<ActIn>): Map<string, Baseline> {
  interface Sets { days: Set<string>; hours: Set<string>[]; acts: Map<Act, Set<string>>; places: Map<string, Set<string>>; amounts: number; top: number | null }
  const by = new Map<string, Sets>();
  const into = <K>(m: Map<K, Set<string>>, k: K, d: string) => { const s = m.get(k); if (s) s.add(d); else m.set(k, new Set([d])); };
  for (const a of acts) {
    const day = a.at.slice(0, 10), hour = Number(a.at.slice(11, 13));
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !(hour >= 0 && hour < 24)) continue;
    let s = by.get(a.who);
    if (!s) by.set(a.who, (s = { days: new Set(), hours: Array.from({ length: 24 }, () => new Set<string>()), acts: new Map(), places: new Map(), amounts: 0, top: null }));
    s.days.add(day); s.hours[hour]!.add(day); into(s.acts, a.act, day);
    if (a.geo) into(s.places, a.geo, day);
    if (typeof a.eur === "number") { s.amounts++; s.top = Math.max(s.top ?? 0, amountClass(a.eur)); }
  }
  const out = new Map<string, Baseline>();
  for (const [who, s] of by) {
    const ds = [...s.days].sort(), n = (x: Set<string>) => Math.min(x.size, BASELINE_DAYS + 1);
    out.set(who, {
      v: 1, days: n(s.days), span: Math.min(BASELINE_DAYS + 1, Math.round((Date.parse(ds.at(-1)!) - Date.parse(ds[0]!)) / 86_400_000) + 1),
      hours: s.hours.map(n), acts: Object.fromEntries([...s.acts].map(([k, x]) => [k, n(x)])), places: Object.fromEntries([...s.places].map(([k, x]) => [k, n(x)])),
      amounts: s.amounts, top: s.top,
    });
  }
  return out;
}

/** A baseline as it was kept, or null: anything else counts as no history (nobody is judged by a row that cannot be read). */
export function readBaseline(json: string): Baseline | null {
  try { const r = Baseline.safeParse(JSON.parse(json)); return r.success ? r.data : null; } catch { return null; }
}

/** Whether there is enough to judge by. */
export const known = (b: Baseline): boolean => b.days >= MIN_ACTIVE_DAYS && b.span >= MIN_SPAN_DAYS;

export const ODDITIES = ["hour", "place", "act", "amount"] as const;
export type Oddity = (typeof ODDITIES)[number];

/** In what this act is far outside the baseline. */
export function oddities(b: Baseline, a: Omit<ActIn, "who">): Oddity[] {
  const out: Oddity[] = [], h = new Date(a.at).getUTCHours();
  let near = 0;
  for (let d = -HOURS_AROUND; d <= HOURS_AROUND; d++) near += b.hours[(h + d + 24) % 24]!;
  if (near < USUAL_DAYS) out.push("hour");
  // Places say something only when they were known on enough days.
  if (a.geo && Object.values(b.places).reduce((x, n) => x + n, 0) >= MIN_ACTIVE_DAYS && (b.places[a.geo] ?? 0) < USUAL_DAYS) out.push("place");
  if (!b.acts[a.act]) out.push("act");
  if (typeof a.eur === "number" && b.top !== null && b.amounts >= MIN_AMOUNTS && amountClass(a.eur) >= b.top + CLASSES_ABOVE) out.push("amount");
  return out;
}

/** What kind of who this is, by the shape of its id. */
export const whoIs = (who: string): "person" | "key" | "agent" => (/^(u_|passkey:)/.test(who) ? "person" : /^k[A-Za-z0-9]{12}$/.test(who) ? "key" : "agent");

export interface Unusual<E> {
  who: string; is: "person" | "key" | "agent";
  /** Serious: one more passkey check, or an agent's payment held. Not serious: the owners are told. */
  serious: boolean;
  odd: Oddity[]; countries: string[];
  /** The acts that were odd themselves. */
  acts: E[];
}

/**
 * What is far outside the baselines among these acts: for each who the worst hour of theirs, or nothing. One difference
 * alone is never one (people travel, work late, pay a yearly bill): two are told, and are serious with an act that moves
 * money or says who may; three always are.
 */
export function unusual<E extends ActIn>(acts: readonly E[], baselines: Baselines): Unusual<E>[] {
  const by = new Map<string, { e: E; odd: Oddity[] }[]>();
  for (const e of acts) {
    const b = baselines.get(e.who);
    if (!b || !known(b)) continue;
    const l = by.get(e.who), x = { e, odd: oddities(b, e) };
    if (l) l.push(x); else by.set(e.who, [x]);
  }
  const out: Unusual<E>[] = [];
  for (const [who, all] of by) {
    const xs = all.filter((x) => x.odd.length).sort((a, b) => (a.e.at < b.e.at ? -1 : a.e.at > b.e.at ? 1 : 0));
    let worst: Unusual<E> | null = null;
    // The hour moves along once, counting what is in it: thousands of acts at once cost no more than their number.
    const ms = xs.map((x) => Date.parse(x.e.at)), n = { hour: 0, place: 0, act: 0, amount: 0, weighty: 0 };
    const count = (x: (typeof xs)[number], by: 1 | -1) => { for (const o of x.odd) n[o] += by; if (WEIGHTY.has(x.e.act)) n.weighty += by; };
    for (let i = 0, end = 0; i < xs.length; count(xs[i++]!, -1)) {
      while (end < xs.length && ms[end]! - ms[i]! <= TOGETHER_MS) count(xs[end++]!, 1);
      const odd = ODDITIES.filter((o) => n[o] > 0), serious = odd.length > 2 || n.weighty > 0;
      if (odd.length < 2 || (worst && Number(serious) * 10 + odd.length <= Number(worst.serious) * 10 + worst.odd.length)) continue;
      const win = xs.slice(i, end);
      worst = { who, is: whoIs(who), serious, odd, acts: win.map((x) => x.e), countries: [...new Set(win.filter((x) => x.odd.includes("place")).map((x) => x.e.geo!))].sort() };
    }
    if (worst) out.push(worst);
  }
  return out.sort((a, b) => (a.who < b.who ? -1 : 1));
}

/** Of a security-log row: what kind of act it is, or null (none that is counted). */
export function actOfLog(kind: string, route: string | null, isKey: boolean): Act | null {
  switch (kind) {
    case "passkey.success": return route?.endsWith("/approve") ? "approve" : "sign_in";
    case "passkey.enrolled": case "passkey.removed": case "key.created": case "key.revoked": case "access.change": return "access";
    case "policy.change": return "rules";
    case "data.export": return "export";
    case "data.access": return isKey ? "read" : null;
    default: return null;
  }
}
/** The kinds actOfLog reads. */
export const LOG_KINDS = ["passkey.success", "passkey.enrolled", "passkey.removed", "key.created", "key.revoked", "access.change", "policy.change", "data.export", "data.access"] as const;

/** Of an audit row: what an agent (or, on the runner, a person's passkey) did. */
export function actOfAudit(event: string): Act | null {
  switch (event) {
    case "proposal.created": return "pay";
    case "proposal.approved": case "proposal.cosigned": return "approve";
    case "payee.add_requested": case "payee.change_requested": return "supplier";
    default: return null;
  }
}
export const AUDIT_EVENTS = ["proposal.created", "proposal.approved", "proposal.cosigned", "payee.add_requested", "payee.change_requested"] as const;
