// What a guard catches in the laboratory, how fast, what was still paid, and how often it cries wolf.
//
// Assumed, against the guard: the person who must sign an attack's payment is fooled and signs it the next working day;
// the call-back, the payee check at the bank and the Checker are all passed. So the figures are Sentinel's alone.

import type { Fact, PaymentFact } from "../../src/guard/watch/facts.js";
import { freezes } from "../../src/guard/watch/port.js";
import { closed } from "../../src/guard/watch/holidays.js";
import { Watch, type WatchFinding } from "../../src/guard/watch/watch.js";
import { ATTACKS, lay, replacing, type AttackKind, type Laid } from "./attacks.js";
import { rand } from "./rand.js";
import { MoneyPath, passes, rowsOf, tick } from "./today.js";
import { END, MEASURED, START, type Firm } from "./world.js";

const DAY = 86_400_000, HOUR = 3_600_000, MIN = 60_000;
/** Purser's cancel window: code's own payment waits this long. */
const WINDOW = 10 * MIN;
/** Somebody who is told acts within a day. */
export const REACTS = DAY;

/** "rows", "whole": ./today.ts; "watch": the pattern watch alone; "joined": the watch beside today's rows, every stop of which stays (src/guard/watch/port.ts planBeside). */
export type Guard = "rows" | "whole" | "watch" | "joined";
export interface Alarm { at: number; firm: string; kind: string; stop: boolean; lead: string; words: string; /** Whether the owners get a message about it. */ message: boolean; /** What it stops. */ held: Stop | null; /** Said only because a calm stop still stood the next working morning. */ morning?: boolean }
/** What one pass stops. */
export interface Stop { proposals: ReadonlySet<string>; payees: ReadonlySet<string>; agents: ReadonlySet<string> }
export interface Quiet { months: number; alarms: Alarm[] }
export interface Attacked {
  kind: AttackKind; firm: string;
  /** All it would take, in euro cents. */
  total: number;
  /** Paid when only the guard's stops count, and when somebody told acts within a day as well. */
  lostStops: number; lostTold: number;
  /** Paid when only stops count and a paused agent would stay paused for ever. */
  lostPaused: number;
  told: boolean; stopped: boolean;
  /** Hours from its first act to the first word about it; null when nothing was said. */
  hours: number | null;
}

/** When a payment leaves: after the cancel window when code pays it alone, else the next working day, signed. */
function leaves(p: PaymentFact, alone: boolean, salt: string): number {
  const at = Date.parse(p.at);
  if (alone) return at + WINDOW;
  const r = rand("sign", salt, p.id);
  let d = Math.floor(at / DAY) * DAY + DAY;
  while (closed(d)) d += DAY;
  return d + (8 + r() * 8) * HOUR;
}

const stopOf = (f: WatchFinding): Stop => ({ proposals: new Set(f.payments), payees: new Set(freezes(f) ? [f.supplier] : []), agents: new Set() });
const watchAlarm = (firm: Firm, f: WatchFinding): Alarm => ({ at: tick(Date.parse(f.at)), firm: firm.id, kind: firm.kind, stop: f.level === "stop", lead: f.lead, words: f.words, message: true, held: f.level === "stop" ? stopOf(f) : null });

/** The watch over a firm's honest facts between two moments, everything before remembered; and the payments it finds ordinary. */
export function quietWatch(firm: Firm, from = START, to = END): Quiet & { ordinary: Set<string> } {
  const w = new Watch(), alarms: Alarm[] = [], ordinary = new Set<string>();
  for (const f of firm.facts) {
    const at = Date.parse(f.at);
    if (at >= to) break;
    if (f.t !== "payment") { w.note(f); continue; }
    const r = w.weigh(f);
    if (f.paid) w.learn(f);
    if (r.finding && at >= from) alarms.push(watchAlarm(firm, r.finding));
    if (r.ordinary) ordinary.add(f.id);
  }
  return { months: (to - from) / (30.4 * DAY), alarms, ordinary };
}

/** Today's detectors over the same honest facts. */
export function quietToday(firm: Firm, how: "rows" | "whole", from = MEASURED, to = END, joined: ReadonlySet<string> | null = null): Quiet {
  const path = new MoneyPath(), events = firm.facts.flatMap((f) => { const at = Date.parse(f.at), out = at >= from - DAY && at < to ? rowsOf(firm.id, f, path, how) : []; path.see(f); return out; });
  const alarms = passes(events, joined).filter((s) => s.at >= from).map((s): Alarm => ({ at: s.at, firm: firm.id, kind: firm.kind, stop: s.stop !== null, lead: how, words: "", message: s.message, morning: s.morning === true, held: s.stop && { proposals: new Set(s.stop.proposals), payees: new Set(s.stop.payees), agents: new Set(s.stop.agents) } }));
  return { months: (to - from) / (30.4 * DAY), alarms };
}

export interface Case { firm: Firm; laid: Laid }
/** The attacks of one firm: `many` kinds in turn, each on the firm as it was. */
export function casesOf(firm: Firm, index: number, seed: number, many: number): Case[] {
  const out: Case[] = [];
  for (let i = 0; i < ATTACKS.length && out.length < many; i++) {
    const kind = ATTACKS[(index + i * 4) % ATTACKS.length]!, laid = lay(kind, firm, rand(seed, "attack", firm.id, kind));
    if (laid) out.push({ firm, laid });
  }
  return out;
}

const merge = (a: readonly Fact[], b: readonly Fact[]) => [...a, ...b].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.id < y.id ? -1 : 1));
const isAttack = (id: string) => id.startsWith("X-");

/** Until when an agent stays paused: a person lifts it the next working day at noon, for no company leaves all its bills for longer. */
function lifted(at: number): number { let d = Math.floor(at / DAY) * DAY + DAY; while (closed(d)) d += DAY; return d + 12 * HOUR; }

/** What an honest year waits: pauses of an agent, how many payments left later than they would have and by how many hours, and how many would never leave if nobody ever lifted a pause. */
export interface Waits { pauses: number; /** Of those, a calm line at first: told by a message only the next working morning. */ unsaid: number; payments: number; waited: number; hours: number[]; stuck: number }
export function waits(firm: Firm, alarms: readonly Alarm[]): Waits {
  const stops = alarms.filter((a) => a.held).sort((a, b) => a.at - b.at), out: Waits = { pauses: stops.reduce((n, a) => n + a.held!.agents.size, 0), unsaid: stops.reduce((n, a) => n + (a.message ? 0 : a.held!.agents.size), 0), payments: 0, waited: 0, hours: [], stuck: 0 }, path = new MoneyPath();
  for (const f of firm.facts) {
    const at = Date.parse(f.at);
    if (f.t !== "payment" || at < MEASURED || at >= END) { path.see(f); continue; }
    const go = leaves(f, path.ask(f).alone, firm.id);
    path.see(f); out.payments++;
    let until = go, stuck = false;
    for (const s of stops) {
      if (s.at >= go) break;
      const paused = f.agent !== null && s.held!.agents.has(f.agent);
      if (paused) stuck = true;
      if (paused || s.held!.proposals.has(f.id) || s.held!.payees.has(f.supplier)) until = Math.max(until, lifted(s.at));
    }
    if (stuck) out.stuck++;
    if (until > go) { out.waited++; out.hours.push(Math.round(((until - go) / HOUR) * 10) / 10); }
  }
  return out;
}

interface Word { at: number; stop: Stop | null; /** Whether the owners got a message about the attack. */ said: boolean; }

function outcome(c: Case, words: readonly Word[], path: Map<string, number>): Attacked {
  const first = Date.parse(c.laid.facts[0]!.at), total = [...c.laid.loot.values()].reduce((a, b) => a + b, 0);
  const firstWord = words.filter((w) => w.said).reduce<number | null>((a, w) => (a === null || w.at < a ? w.at : a), null), stops = words.filter((w) => w.stop);
  let lostStops = 0, lostTold = 0, lostPaused = 0;
  for (const f of c.laid.facts) {
    if (f.t !== "payment") continue;
    const out = path.get(f.id)!, loot = c.laid.loot.get(f.id)!;
    if (stops.some((w) => w.at < out && (w.stop!.proposals.has(f.id) || w.stop!.payees.has(f.supplier)))) continue;
    const paused = f.agent === null ? [] : stops.filter((w) => w.at < out && w.stop!.agents.has(f.agent!));
    if (!paused.length) lostPaused += loot;
    if (paused.some((w) => out < lifted(w.at))) continue;
    lostStops += loot;
    if (firstWord === null || firstWord + REACTS >= out) lostTold += loot;
  }
  return { kind: c.laid.kind, firm: c.firm.id, total, lostStops, lostTold, lostPaused, told: firstWord !== null, stopped: stops.some((w) => c.laid.facts.some((f) => f.t === "payment" && (w.stop!.proposals.has(f.id) || w.stop!.payees.has(f.supplier) || (f.agent !== null && w.stop!.agents.has(f.agent))))), hours: firstWord === null ? null : Math.max(0, firstWord - first) / HOUR };
}

/** The firm's cases, each run beside the firm's honest payments, by each guard. The firm's past is folded once. */
export function attacked(cases: readonly Case[], guards: readonly Guard[]): Record<Guard, Attacked[]> {
  const out: Record<Guard, Attacked[]> = { rows: [], whole: [], watch: [], joined: [] };
  for (const made of cases) {
    const c = { ...made, firm: replacing(made.firm, made.laid) }, facts = c.laid.facts, from = Date.parse(facts[0]!.at) - DAY, to = Date.parse(facts[facts.length - 1]!.at) + 2 * DAY;
    const before = c.firm.facts.filter((f) => Date.parse(f.at) < from), during = merge(c.firm.facts.filter((f) => { const t = Date.parse(f.at); return t >= from && t < to; }), facts);
    const way = new Map<string, number>(), path = new MoneyPath();
    for (const f of before) path.see(f);
    for (const f of during) { if (f.t === "payment" && isAttack(f.id)) way.set(f.id, leaves(f, path.ask(f).alone, c.firm.id)); path.see(f); }
    const today = (how: "rows" | "whole", joined: ReadonlySet<string> | null = null): Word[] => {
      const p2 = new MoneyPath();
      for (const f of before) p2.see(f);
      const events = during.flatMap((f) => { const rows = rowsOf(c.firm.id, f, p2, how); p2.see(f); return rows; });
      return passes(events, joined).filter((s) => s.evidence.some(isAttack)).map((s): Word => ({ at: s.at, stop: s.stop ? { proposals: new Set(s.stop.proposals), payees: new Set(s.stop.payees), agents: new Set(s.stop.agents) } : null, said: s.message && s.loud.some(isAttack) }));
    };
    const words: Word[] = [], ordinary = new Set<string>();
    if (guards.includes("watch") || guards.includes("joined")) {
      const w = new Watch(), frozen = new Set<string>();
      for (const f of before) w.see(f);
      for (const f of during) {
        if (f.t !== "payment") { w.note(f); continue; }
        const x = w.weigh(f), r = x.finding, mine = r?.payments.some(isAttack) === true;
        if (x.ordinary) ordinary.add(f.id);
        if (r && mine) { words.push({ at: tick(Date.parse(f.at)), stop: r.level === "stop" ? stopOf(r) : null, said: true }); if (r.level === "stop") frozen.add(freezes(r) ? r.supplier : f.id); }
        // What was held in time never became usual.
        if (!isAttack(f.id) || !(frozen.has(f.supplier) || frozen.has(f.id))) w.learn(f);
      }
    }
    for (const g of guards) out[g].push(outcome(c, g === "watch" ? words : g === "joined" ? [...words, ...today("rows", ordinary)] : today(g), way));
  }
  return out;
}
