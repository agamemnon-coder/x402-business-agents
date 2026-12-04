// Purser Cloud's runtime signals, as Purser Sentinel reads them (security/README.md, "Runtime signals"): the export's
// schema, and the findings its counts give. Pure (zod only): Purser Cloud builds the export for one company
// (cloud/src/securitySignals.ts, GET /v1/security/signals, a signed-in owner only) and scores it on the command centre
// with this same code; the CLI reads a saved export (npm run purser-security -- --signals <file>).
//
// The export is an aggregate for one company: counts in a window, the busiest hour, the last time each was seen, and
// the newest events by kind and time. No address, no person, no key, no invoice: nothing a count does not need. A count
// the cloud cannot measure for a company is null (unknown, said so), never 0.

import { z } from "zod";
import type { Finding, Severity } from "./types.js";

export const SIGNALS_SCHEMA = "purser.runtime-signals/v1";

export const SIGNAL_IDS = ["failed_passkey_attempts", "canary_trips", "structuring_alerts", "webhook_hmac_failures", "rate_limit_hits", "integrity_alarms", "decoy_hits"] as const;
export type SignalId = (typeof SIGNAL_IDS)[number];

const iso = z.iso.datetime();
const Count = z.number().int().nonnegative();
export const Signal = z.strictObject({
  /** Events in the window; null: not measured for this company. */
  count: Count.nullable(),
  /** The most in any one hour of the window; null when not measured. */
  peak_hour: Count.nullable(),
  last_at: iso.nullable(),
  /** Where the count comes from, in words (a table and its kind, or why it is not measured). */
  source: z.string().min(1).max(300),
});
export type Signal = z.infer<typeof Signal>;

export const RuntimeSignals = z.strictObject({
  schema: z.literal(SIGNALS_SCHEMA),
  /** The company's own id: the export is of one company, read by its owner. */
  tenant: z.string().min(1).max(80),
  generated_at: iso,
  window: z.strictObject({ from: iso, to: iso, hours: z.number().int().min(1).max(24 * 31) }),
  signals: z.strictObject(Object.fromEntries(SIGNAL_IDS.map((k) => [k, Signal])) as Record<SignalId, typeof Signal>),
  /** The newest events, newest first: their kind and time only. */
  recent: z.array(z.strictObject({ at: iso, signal: z.enum(SIGNAL_IDS) })).max(50),
});
export type RuntimeSignals = z.infer<typeof RuntimeSignals>;

export interface SignalRule {
  name: string;
  /** What the signal means for the money, in a sentence. */
  means: string;
  /** count (or peak_hour) at or above → severity; the highest threshold met applies. */
  on: "count" | "peak_hour";
  thresholds: readonly [number, Severity][];
  proposal: { action: string; summary: string; steps: string[]; approvedBy: string };
}

/** The thresholds, per signal, over the export's window (24 hours by default). Changed only in a reviewed pull request. */
export const SIGNAL_RULES: Readonly<Record<SignalId, SignalRule>> = {
  failed_passkey_attempts: {
    name: "Failed passkey attempts", means: "Sign-ins, step-ups or enrolments whose passkey did not verify: a lost device, or someone trying.",
    on: "count", thresholds: [[5, "low"], [20, "medium"], [100, "high"]],
    proposal: { action: "review-sign-ins", summary: "Read who failed and from which network in Settings, Security events; remove a passkey that should not be there", steps: ["An owner reads the company's security events in the console (GET /v1/security/events)", "If a passkey is unknown, an owner removes it (Settings, People and passkeys); that ends its sessions"], approvedBy: "a signed-in owner, with a fresh passkey assertion, removes the passkey" },
  },
  canary_trips: {
    name: "Canary trips", means: "A planted canary account reached a proposal, a tool call or an agent's words: the payment was refused and held, and someone is testing the defences.",
    on: "count", thresholds: [[1, "critical"]],
    proposal: { action: "investigate-canary", summary: "Find which document carried the canary and who sent it; keep the payment held", steps: ["Read the canary.tripped row in the audit trail (the document's hash prefix, the agent, where it was found)", "Follow security/runbooks/model-compromise.md: the agent's output is data, the hold stands", "The CFO rejects the held proposal with the passkey; nothing is released by the agent"], approvedBy: "the CFO, who rejects the held proposal with the passkey" },
  },
  structuring_alerts: {
    name: "Structuring holds", means: "Payments each under the limit to pay alone that pass it together went to the CFO: the control worked; someone may be splitting.",
    on: "count", thresholds: [[1, "low"], [5, "medium"]],
    proposal: { action: "review-structuring", summary: "The CFO reviews the held payments together before any is signed", steps: ["Open the held payments in the console; read the window and the payee they share", "Approve with the passkey only the ones that are right; reject the rest"], approvedBy: "the CFO, with the passkey, over each payment's exact terms" },
  },
  webhook_hmac_failures: {
    name: "Webhook signatures that failed", means: "Inbound webhooks whose HMAC did not check: refused before their body was read (a webhook only asks).",
    on: "count", thresholds: [[1, "low"], [10, "medium"], [50, "high"]],
    proposal: { action: "check-webhook-secret", summary: "Check whether the partner rotated its signing secret, or someone is posting forged events", steps: ["Compare the failure times with the partner's dashboard", "If the partner rotated it, an owner sets the new secret; otherwise leave the refusals as they are"], approvedBy: "a signed-in owner, with a fresh passkey assertion, changes the webhook secret" },
  },
  rate_limit_hits: {
    name: "Rate-limit spikes", means: "Requests turned away by a limit (429): a client in a loop, or a flood.",
    on: "peak_hour", thresholds: [[50, "low"], [200, "medium"], [1000, "high"]],
    proposal: { action: "review-rate-limits", summary: "Find the key or network behind the spike; revoke a key that loops", steps: ["Read the rate.limited events' route and key id in the platform's security log", "An owner revokes or rotates the key if it is the company's own"], approvedBy: "a signed-in owner revokes the key (Settings, API keys)" },
  },
  integrity_alarms: {
    name: "Integrity alarms", means: "A protection that could not do its job: a confirmation that reached no one, a checkpoint chain restarted, a sealed value that opened with no key.",
    on: "count", thresholds: [[1, "high"]],
    proposal: { action: "investigate-integrity", summary: "Read the alarm and restore the protection before the next payment", steps: ["Read the integrity.alarm event's detail in the security events", "A held payment stays held until a person releases or cancels it"], approvedBy: "a signed-in owner; a held payment is released or cancelled by the CFO with the passkey" },
  },
  decoy_hits: {
    name: "Decoy hits", means: "Sign-in attempts against companies that do not exist, answered by decoys: someone enumerating.",
    on: "count", thresholds: [[1, "medium"]],
    proposal: { action: "review-decoys", summary: "Tell the platform operator; nothing in the company changes", steps: ["The platform operator reads the security log"], approvedBy: "the platform operator, outside the company" },
  },
};

/** The severity a signal's value gives, or null below every threshold (or unmeasured). */
export function signalSeverity(id: SignalId, s: Signal): Severity | null {
  const v = SIGNAL_RULES[id].on === "count" ? s.count : s.peak_hour;
  if (v === null) return null;
  let out: Severity | null = null;
  for (const [at, sev] of SIGNAL_RULES[id].thresholds) if (v >= at) out = sev;
  return out;
}

/** The runtime layer's findings from one company's export: one per signal at or over a threshold, one info per unmeasured signal. */
export function runtimeFindings(x: RuntimeSignals): Finding[] {
  const out: Finding[] = [];
  const window = `${x.window.from.slice(0, 16).replace("T", " ")} to ${x.window.to.slice(0, 16).replace("T", " ")} UTC (${x.window.hours} h)`;
  for (const id of SIGNAL_IDS) {
    const s = x.signals[id], rule = SIGNAL_RULES[id];
    if (s.count === null) {
      out.push({
        id: `runtime-unmeasured:${id}`, layer: "runtime", sensor: "runtime", kind: "signal-unmeasured", severity: "info", subject: rule.name,
        title: `${rule.name}: not measured for this company`, evidence: [s.source],
        proposal: { action: "measure-signal", summary: `Measure ${rule.name.toLowerCase()} per company`, steps: ["Add the count to cloud/src/securitySignals.ts in a reviewed pull request, with a test that another company's events are never counted"], approvedBy: "a reviewed pull request, merged by a person" },
      });
      continue;
    }
    const sev = signalSeverity(id, s);
    if (!sev) continue;
    const value = rule.on === "count" ? `${s.count} in ${window}` : `${s.peak_hour} in the busiest hour of ${window} (${s.count} in all)`;
    out.push({
      id: `runtime:${id}`, layer: "runtime", sensor: "runtime", kind: `signal-${id.replace(/_/g, "-")}`, severity: sev, subject: rule.name,
      title: `${rule.name}: ${value}`,
      evidence: [`${s.source}; last at ${s.last_at ?? "unknown"}`, rule.means],
      proposal: { ...rule.proposal, steps: [...rule.proposal.steps] },
    });
  }
  return out;
}
