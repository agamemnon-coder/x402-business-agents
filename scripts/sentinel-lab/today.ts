// What Sentinel's own detectors (src/guard/detectors.ts, whatever they are in this checkout) say about a made-up firm: its
// facts written as the audit rows Purser writes, read every five minutes over the last day, through the guard's playbook.
//   "rows"   a filed payment names no payee and no agent, as the ledger's rows do
//   "whole"  the same detectors, given payee and agent with each filed payment: the best those rules could do
// The holds of the money path that the guard reads (src/policy/anomaly.ts, structuringCore.ts) are asked for real.

import { anomalyCodes, anomalyReasonsFrom, anomalyScore } from "../../src/policy/anomaly.js";
import { fromCents } from "../../src/lib/money.js";
import type { Paid } from "../../src/policy/secondKey.js";
import { structuringFinding, type WindowPayment } from "../../src/policy/structuringCore.js";
import { runDetectors } from "../../src/guard/detectors.js";
import { toGuardEvent, type GuardEvent } from "../../src/guard/types.js";
import type { Fact, PaymentFact } from "../../src/guard/watch/facts.js";
import { nextMorning } from "../../src/guard/watch/holidays.js";
import { isCalm, nextAlerts, planBeside, type Seen } from "../../src/guard/watch/port.js";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const EVERY = 5 * MIN;
export const tick = (t: number) => Math.ceil(t / EVERY) * EVERY;

/** The CFO's defaults (src/policy/rules.ts): 3x the median, a first payment over EUR 250.00, a new payee over EUR 1,000.00. */
const THRESHOLDS = { multiple: 3, history: 5, firstEurCents: 25_000, newPayeeEurCents: 100_000 };

/** The money path beside the guard: which payments code would pay alone, and the holds it writes when it would not. */
export class MoneyPath {
  private paid = new Map<string, Paid[]>();
  private window: (WindowPayment & { supplier: string })[] = [];
  private since = new Map<string, number>();
  /** Why code does not pay this alone: over the limit, or a hold's codes. */
  ask(p: PaymentFact): { alone: boolean; held: "anomaly" | "structuring" | null; codes: ReturnType<typeof anomalyCodes> } {
    const now = Date.parse(p.at);
    if (p.currency !== "EUR" || p.alone_cents === null || p.cents > p.alone_cents) return { alone: false, held: null, codes: [] };
    const profile = { accountSha256: p.account, addedAt: this.since.get(p.supplier) ?? null };
    const s = structuringFinding({ payment: { ...profile, cents: p.cents }, history: this.window.map((w) => ({ ...w, samePayee: w.supplier === p.supplier })), limitCents: p.alone_cents, now, windowMs: 72 * HOUR });
    if (s) return { alone: false, held: "structuring", codes: [] };
    const terms = { kind: "supplier_payment", vendor: p.supplier, beneficiary_id: p.account ?? undefined, amount: fromCents(p.cents), currency: p.currency };
    const codes = anomalyCodes(anomalyReasonsFrom(THRESHOLDS, { kind: "supplier_payment", terms_json: JSON.stringify(terms) }, this.paid.get(`${p.supplier}|${p.account}`) ?? [], new Date(now)));
    return codes.length ? { alone: false, held: "anomaly", codes } : { alone: true, held: null, codes };
  }
  see(f: Fact): void {
    const now = Date.parse(f.at);
    if (f.t === "payee") { this.since.set(f.supplier, now); return; }
    if (f.t !== "payment" || !f.paid) return;
    const k = `${f.supplier}|${f.account}`, xs = this.paid.get(k) ?? [];
    xs.push({ vendor: f.supplier, beneficiary_id: f.account ?? undefined, amount: fromCents(f.cents), currency: f.currency, first_at: f.at } as Paid);
    if (xs.length > 40) xs.splice(1, 1); // the first payment dates the payee
    this.paid.set(k, xs);
    if (f.currency === "EUR") this.window = [...this.window.filter((w) => now - w.at < 72 * HOUR), { supplier: f.supplier, samePayee: false, cents: f.cents, at: now, accountSha256: f.account, addedAt: this.since.get(f.supplier) ?? null }];
  }
}

const ev = (tenant: string, f: { id: string; at: string }, kind: string, more: Record<string, unknown> = {}, n = 0): GuardEvent => {
  const e = toGuardEvent({ id: `${f.id}:${n}`, tenant, at: f.at, source: "audit", kind, ...more });
  if (!e) throw new Error(`not a guard event: ${kind}`);
  return e;
};

/** One fact as the rows Purser writes about it. */
export function rowsOf(tenant: string, f: Fact, path: MoneyPath, how: "rows" | "whole"): GuardEvent[] {
  switch (f.t) {
    case "payee": return f.what === "added" ? [ev(tenant, f, "payee.add_requested", { payee: f.supplier }), ev(tenant, f, "payee.added", { payee: f.supplier }, 1)] : [ev(tenant, f, "payee.change_requested", { payee: f.supplier }), ev(tenant, f, "payee.changed", { payee: f.supplier }, 1)];
    case "control": return [ev(tenant, f, { recovery: "recovery.completed", alerts_cut: "alert.target_removed", key: "approval_key.added", role: "role.changed" }[f.what])];
    case "flag": return [ev(tenant, f, "document.injection_flagged")];
    case "credit": return [];
    case "payment": {
      const out = [ev(tenant, f, "proposal.created", { proposal: f.id, ...(how === "whole" ? { payee: f.supplier, agent: f.agent } : {}) })];
      const a = path.ask(f);
      if (a.held === "structuring") out.push(ev(tenant, f, "payment.structuring_held", { proposal: f.id, agent: f.agent }, 1));
      if (a.held === "anomaly") out.push(ev(tenant, f, "payment.anomaly_held", { proposal: f.id, agent: f.agent }, 1), ev(tenant, f, "anomaly.scored", { proposal: f.id, agent: f.agent, score: anomalyScore(a.codes) }, 2));
      return out;
    }
  }
}

export interface Said { at: number; stop: { proposals: string[]; payees: string[]; agents: string[] } | null; evidence: string[]; /** Whether the owners get a message, and what it is about. */ message: boolean; loud: string[]; /** The next morning's, about calm stops that still stand. */ morning?: true }

/**
 * The guard's passes over these events: one after each five minutes in which something happened (between them its window
 * only empties, and no detector finds more in less). The same finding is told once a day; a restriction on the same
 * target counts once, as the guard never takes one twice. `joined`: beside the pattern watch, given the
 * payments it finds ordinary: the same stops, and what is calm is told by one message the next working morning, about all
 * that still stands. The worst for the owner's peace is assumed: nobody opened the page before it (port.ts stillStanding).
 */
const factOf = (e: string) => e.replace(/:\d+$/, "");
export function passes(events: readonly GuardEvent[], joined: ReadonlySet<string> | null = null): Said[] {
  const out: Said[] = [], told = new Map<string, number>(), done = new Map<string, number>();
  const mornings = new Map<number, Set<string>>();
  let from = 0;
  for (let i = 0; i < events.length;) {
    const now = tick(Date.parse(events[i]!.at));
    while (i < events.length && Date.parse(events[i]!.at) <= now) i++;
    while (Date.parse(events[from]!.at) < now - DAY) from++;
    const findings = runDetectors(events.slice(from, i), new Date(now)), seen: Seen | null = joined && { findings: [], ordinary: joined, whole: true };
    if (!findings.length) continue;
    const beside = planBeside(findings, seen), plan = [...beside.today, ...nextAlerts(beside.alert.filter((a) => now - (told.get(a.finding) ?? -Infinity) >= DAY), findings)], quiet = new Set(findings.filter((f) => isCalm(f, seen)).map((f) => f.id)), byId = new Map(findings.map((f) => [f.id, f]));
    const stop = { proposals: [] as string[], payees: [] as string[], agents: [] as string[] }, evidence = new Set<string>(), loud = new Set<string>();
    let any = false, message = false;
    const say = (id: string) => { any = true; for (const e of byId.get(id)!.evidence) { evidence.add(e); if (!quiet.has(id)) loud.add(e); } if (!quiet.has(id)) message = true; };
    for (const a of plan) {
      const list = a.action === "hold_payment" ? stop.proposals : a.action === "freeze_payee" ? stop.payees : a.action === "pause_agent" ? stop.agents : null;
      if (list) {
        const k = `${a.action}|${a.target}`;
        // Undone by a person within the day, it comes back only on something new: counted again after a day.
        if (now - (done.get(k) ?? -Infinity) < DAY) continue;
        done.set(k, now); list.push(a.target); say(a.finding);
        if (quiet.has(a.finding) && now - (told.get(a.finding) ?? -Infinity) >= DAY) { const m = nextMorning(now), about = mornings.get(m) ?? new Set<string>(); for (const e of byId.get(a.finding)!.evidence) about.add(factOf(e)); mornings.set(m, about); }
      } else if (a.action === "alert_owners") {
        if (now - (told.get(a.finding) ?? -Infinity) < DAY) continue;
        told.set(a.finding, now); say(a.finding);
      }
    }
    if (any) out.push({ at: now, stop: stop.proposals.length || stop.payees.length || stop.agents.length ? stop : null, evidence: [...evidence].map(factOf), message, loud: [...loud].map(factOf) });
  }
  for (const [at, about] of mornings) out.push({ at: tick(at), stop: null, evidence: [...about], message: true, loud: [...about], morning: true });
  return out.sort((a, b) => a.at - b.at);
}
