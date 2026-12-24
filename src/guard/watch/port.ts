// The plug between the pattern watch and Sentinel Guard. A finding of ./watch.ts becomes a GuardFinding of a kind the
// guard's playbook already knows (src/guard/plan.ts), so nothing new may be done and nothing in the playbook changes:
//
//   tell   anomaly-score, medium      alert_owners, open_incident
//   stop   anomaly-score, high        hold_payment (and pause_agent when an agent was fooled)
//          bank-details-change, high  hold_payment, freeze_payee: a known supplier on another account
//          new-payee, high            hold_payment, freeze_payee: a new supplier
//
// The guard adds these to its detectors' findings (docs/security/sentinel-lab.md, "How to plug it in"). A finding never
// approves, pays, releases or loosens anything: a GuardFinding cannot.

import type { FindingKind, GuardFinding } from "../types.js";
import type { Fact } from "./facts.js";
import { watchAll, type Sign, type WatchFinding } from "./watch.js";

const NEW_SUPPLIER: ReadonlySet<Sign> = new Set(["look-alike", "copied-bill", "big-first-bill", "many-new-payees", "many-small-bills", "shared-account", "only-customer", "same-hands"]);
/** Only a document that carried an instruction says the agent itself was fooled. */
const FOOLED: Sign = "after-flagged-document";

/** Whether the payee itself is frozen with the payment: it is new here, or on an account it never used. A bill paid twice freezes nobody. */
export function freezes(f: WatchFinding): boolean {
  return f.level === "stop" && (f.signs.includes("new-account") || f.signs.some((s) => NEW_SUPPLIER.has(s)));
}

/**
 * What the detectors say from one day's events and the watch says from a year's payments: a payment the policy already
 * holds for a person, a supplier that is new, an account that changed. Said twice it is noise, and most of today's.
 */
export const SUPERSEDED: ReadonlySet<FindingKind> = new Set(["anomaly-score", "new-payee", "bank-details-change"]);

/** What the watch made of a company: null when its ledger could not be read. */
export interface Seen { findings: readonly GuardFinding[]; /** Payments ordinary to the watch (./watch.ts Watch.weigh). */ ordinary: ReadonlySet<string>; /** False when a late row could not be read (src/policy/watchFacts.ts). */ whole: boolean }

/**
 * The detectors' findings and the watch's, as one list. A superseded finding under critical gives way only when the watch
 * itself saw every payment it names and found each ordinary, so joining the two does not let through what the detectors
 * alone would have held; a new payee or account without a payment holds nothing yet, and gives way below high. Nothing
 * gives way when the ledger, or a late row of it, could not be read.
 */
export function join(detected: readonly GuardFinding[], seen: Seen | null): GuardFinding[] {
  if (!seen) return [...detected];
  const givesWay = (f: GuardFinding) => {
    if (!seen.whole || f.severity === "critical" || f.synthetic || !SUPERSEDED.has(f.kind)) return false;
    const held = f.subject.proposals ?? [];
    return held.length ? held.every((p) => seen.ordinary.has(p)) : f.kind !== "anomaly-score" && f.severity !== "high";
  };
  return [...detected.filter((f) => !givesWay(f)), ...seen.findings];
}

export function toGuardFinding(tenant: string, f: WatchFinding, evidence: readonly string[] = f.payments): GuardFinding {
  const kind: FindingKind = !freezes(f) ? "anomaly-score" : f.signs.includes("new-account") ? "bank-details-change" : "new-payee";
  const agent = f.level === "stop" && kind === "anomaly-score" && f.signs.includes(FOOLED) && f.agent ? { agent: f.agent } : {};
  // A payee whose name gives no key (a double dash: src/policy/watchFacts.ts) cannot be frozen, as in ../detectors.ts: the
  // payment is held, and the owners always hear.
  const nameless = f.supplier.includes("--");
  return { id: `${kind}:${tenant}:${f.id}`, kind, tenant, severity: f.level === "stop" ? "high" : "medium", at: f.at, subject: { ...(nameless ? {} : { payee: f.supplier }), ...agent, proposals: f.payments }, count: f.payments.length, evidence: [...evidence], summary: f.words, synthetic: false, ...(nameless && f.level === "stop" ? { unfrozen: true as const } : {}) };
}

/** The watch over a company's facts, ready for `join`: its findings of the last day, as the detectors read a day. */
export function watchSeen(tenant: string, ledger: { facts: readonly Fact[]; whole: boolean }, now: Date): Seen {
  const w = watchAll(ledger.facts, now);
  return { findings: w.findings.map((f) => toGuardFinding(tenant, f)), ordinary: w.ordinary, whole: ledger.whole };
}
