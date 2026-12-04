// Sentinel Guard's restrictions on the runner (src/guard/, docs/security/sentinel-guard.md), as CFO policy settings:
//   guard.hold.<proposal id>   a payment held: it never begins (beginExecution, src/policy/approvals.ts);
//   guard.pause.<agent>        an agent paused: its payments are refused before signing (paused(), src/policy/rules.ts);
//   guard.freeze.<payee key>   a payee frozen: no payment to it begins (beginExecution);
//   guard.step_up              recorded for the owners; the runner has no session to step up (the Cloud enforces it).
// The guard switches one ON directly (a tightening, audited as guard.action by src/guard/runner.ts). Only a policy
// change the CFO approves with the passkey over its exact terms switches one OFF (src/executors/policyChange.ts):
// loosens() counts on → off as loosening, so the phone cannot do it alone. The guard never writes "off".

import type { DB } from "../db/open.js";
import { payeeKey } from "../guard/types.js";

export const GUARD_PREFIX = "guard.";
export const guardKeys = {
  hold: (proposalId: string) => `guard.hold.${proposalId}`,
  pause: (agent: string) => `guard.pause.${agent}`,
  freeze: (payee: string) => `guard.freeze.${payee}`,
  stepUp: "guard.step_up",
} as const;

export { payeeKey };

/** Whether a guard key is a well-formed restriction: its kind and a plain token. */
export const isGuardKey = (key: string): boolean => /^guard\.(?:(?:hold|pause|freeze)\.[A-Za-z0-9][A-Za-z0-9_.:@-]{0,79}|step_up)$/.test(key);

const on = (db: DB, key: string): boolean => (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value === "on";

/** Whether the guard paused this agent (and no CFO policy change has lifted it). */
export const guardPaused = (db: DB, agent: string): boolean => on(db, guardKeys.pause(agent));

/**
 * Why this payment may not begin because of the guard, or null: the proposal is held, or its payee is frozen. Read
 * from the stored terms; a policy change is never held (the CFO's own stop, pause and undo must work in an incident).
 */
export function guardHoldRefusal(db: DB, proposalId: string, terms: unknown): string | null {
  const t = (terms && typeof terms === "object" ? terms : {}) as { kind?: unknown; vendor?: unknown; beneficiary_name?: unknown; payee?: unknown };
  if (t.kind === "policy_change") return null;
  if (on(db, guardKeys.hold(proposalId))) return `held by Sentinel Guard (${guardKeys.hold(proposalId)}); a person lifts it with the passkey (on the runner the CFO's signed policy change, in Purser Cloud an owner's undo)`;
  for (const name of [t.vendor, t.beneficiary_name, t.payee]) {
    const k = typeof name === "string" ? payeeKey(name) : null;
    if (k && on(db, guardKeys.freeze(k))) return `payee frozen by Sentinel Guard (${guardKeys.freeze(k)}); the CFO lifts it with a policy change signed with the passkey`;
  }
  return null;
}
