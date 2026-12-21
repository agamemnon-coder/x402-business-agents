// Sentinel Guard's daily canary: a synthetic attack injected once a day, which the guard must still see. The events
// carry synthetic: true and belong to a company that does not exist (CANARY_TENANT), so a finding they make supports no
// action (./plan.ts supportFor refuses synthetic findings) and reaches no owner; what is checked is that the detectors
// still find it and that code's playbook would still alert on it. When a canary goes unseen, or none has been seen for
// longer than CANARY_GRACE_MS, it is one of Sentinel's drift alarms (guardCanaryMissed below, kind guard-canary-missed).

import { runDetectors } from "./detectors.js";
import { playbook } from "./plan.js";
import type { Alarm } from "../sentinel/alarms.js";
import type { GuardEvent, GuardFinding } from "./types.js";

export const CANARY_TENANT = "t_guard_canary";
export const CANARY_EVERY_MS = 24 * 3_600_000;
/** A day and two hours: a missed cron is not yet drift, a missed day is. */
export const CANARY_GRACE_MS = 26 * 3_600_000;

/** The synthetic attack: a signature burst on one credential, and a canary account tripped by an injected document. */
export function canaryEvents(now: Date): GuardEvent[] {
  const at = (s: number) => new Date(now.getTime() - s * 1000).toISOString();
  const base = { tenant: CANARY_TENANT, source: "canary" as const, proposal: null, agent: null, payee: null, reason: null, score: null, severity: null, geo: null, synthetic: true };
  const burst = Array.from({ length: 6 }, (_, i): GuardEvent => ({ ...base, id: `canary:sig:${now.getTime()}:${i}`, at: at(60 + i * 10), kind: "passkey.failure", credential: "canary-credential" }));
  const trip: GuardEvent = { ...base, id: `canary:trip:${now.getTime()}`, at: at(30), kind: "canary.tripped", credential: null, agent: "checker" };
  return [...burst, trip];
}

export interface CanaryResult { at: string; detected: boolean; findings: string[]; would_alert: boolean; note: string }

/** Runs the detectors and the playbook over the canary alone: what the guard would see and do (and does not do). */
export function runCanary(now: Date, detect: (events: readonly GuardEvent[], now: Date) => GuardFinding[] = runDetectors): CanaryResult {
  const found = detect(canaryEvents(now), now).filter((f) => f.tenant === CANARY_TENANT && f.synthetic);
  const sig = found.some((f) => f.kind === "signature-burst" && (f.severity === "high" || f.severity === "critical"));
  const inj = found.some((f) => f.kind === "injection-campaign" && f.severity === "critical");
  const wouldAlert = playbook(found, { synthetic: true }).some((a) => a.action === "alert_owners");
  const detected = sig && inj && wouldAlert;
  return {
    at: now.toISOString(), detected, findings: found.map((f) => f.id), would_alert: wouldAlert,
    note: detected ? "the synthetic signature burst and canary trip were found, and an alert would go out" : `the canary went undetected (signature burst ${sig ? "found" : "missed"}, canary trip ${inj ? "found" : "missed"}, alert ${wouldAlert ? "planned" : "not planned"})`,
  };
}

/** Whether a canary is due: none yet, or the last one over a day ago. */
export const canaryDue = (lastAt: string | null, now: Date): boolean => !lastAt || now.getTime() - Date.parse(lastAt) >= CANARY_EVERY_MS;

/** Drift: the newest canary went undetected, or no canary was detected within the grace window. */
export function canaryMissed(history: readonly { at: string; detected: boolean }[], now: Date): { missed: boolean; why: string } {
  const newest = [...history].sort((a, b) => (a.at < b.at ? 1 : -1))[0];
  if (newest && !newest.detected) return { missed: true, why: `the canary of ${newest.at} went undetected` };
  const lastSeen = history.filter((h) => h.detected).map((h) => h.at).sort().at(-1) ?? null;
  if (!lastSeen) return history.length ? { missed: true, why: "no canary has ever been detected" } : { missed: false, why: "no canary has run yet" };
  if (now.getTime() - Date.parse(lastSeen) > CANARY_GRACE_MS) return { missed: true, why: `no canary detected since ${lastSeen}` };
  return { missed: false, why: `last canary detected ${lastSeen}` };
}

/**
 * The missed canary as one of Sentinel's drift alarms (src/sentinel/alarms.ts, kind guard-canary-missed): a guard that
 * stops seeing a known attack has drifted, whatever else it reports.
 */
export function guardCanaryMissed(c: { missed: boolean; why: string } | null): Alarm[] {
  if (!c?.missed) return [];
  return [{
    id: "guard-canary-missed:sentinel-guard", kind: "guard-canary-missed", severity: "high", layer: "runtime", subject: "Sentinel Guard's daily canary", detail: c.why,
    owner_step: "Run the guard drill (npx tsx scripts/guard-drill.ts) and the guard's tests; fix the detector that missed it in a reviewed pull request.",
  }];
}
