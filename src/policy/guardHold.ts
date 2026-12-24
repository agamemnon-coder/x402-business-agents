// Sentinel Guard's restrictions on the runner (src/guard/, docs/security/sentinel-guard.md), as CFO policy settings:
//   guard.hold.<proposal id>   a payment held: it never begins (beginExecution, src/policy/approvals.ts);
//   guard.pause.<agent>        an agent paused: its payments are refused before signing (paused(), src/policy/rules.ts);
//   guard.freeze.<payee key>   a payee frozen: no payment to it begins (beginExecution), under its name or to its accounts;
//   guard.step_up              recorded for the owners; the runner has no session to step up (the Cloud enforces it).
// The guard switches one ON directly (a tightening, audited as guard.action by src/guard/runner.ts). Only a policy
// change the CFO approves with the passkey over its exact terms switches one OFF (src/executors/policyChange.ts):
// loosens() counts on → off as loosening, so the phone cannot do it alone. The guard never writes "off".
// In Purser Cloud the Worker's guard sets a hold and a freeze in the company's engine (src/engine/host.ts guardHold,
// guardFreeze), and an owner's undo with a fresh passkey assertion (cloud/src/guard.ts) switches it off there.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { payeeKey } from "../guard/types.js";
import { legalName } from "./fraudCore.js";
import { payeeAccountsOf, payeeAddressesIn, payeeNamesOf } from "./payeeNames.js";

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

const FREEZE = guardKeys.freeze("");

/** Every payee frozen in this ledger (its key). */
export const frozenPayees = (db: DB): string[] =>
  (db.prepare("SELECT key FROM settings WHERE value = 'on' AND substr(key, 1, ?) = ? ORDER BY key").all(FREEZE.length, FREEZE) as { key: string }[]).map((r) => r.key.slice(FREEZE.length));

/**
 * The frozen payee these terms pay (its key), or null. One payee, however it is written:
 *   - its name as a key ("Bergtex GmbH" and "BERGTEX, GmbH"), and its name as the payee checks compare names (legalName:
 *     without the legal form, accents, dots and spaces: "Bergtex G.m.b.H.", "Bergtex");
 *   - its accounts: every account on file under such a name, the replaced ones too. A payment to one of them is refused
 *     under any other name, so a supplier renamed after the freeze does not slip out.
 * Every name the terms carry is read, a batch's lines too. Two companies whose names differ in the legal form only are
 * one here: the freeze then holds too much, never too little, and an owner's undo ends it.
 */
export function frozenPayee(db: DB, terms: unknown): string | null {
  const frozen = frozenPayees(db);
  if (!frozen.length) return null;
  const names = [...payeeNamesOf(db, terms), ...payeeAddressesIn(terms)], accounts = new Set(payeeAccountsOf(db, terms));
  if (!names.length && !accounts.size) return null;
  let onFile: { name: string; iban_sha256: string }[] = [];
  try { onFile = db.prepare("SELECT name, iban_sha256 FROM beneficiaries").all() as typeof onFile; } catch { /* a ledger without beneficiaries: the names alone */ }
  for (const key of frozen) {
    const spelled = new Set([legalName(key.replace(/-/g, " "))].filter(Boolean));
    const is = (n: string) => payeeKey(n) === key || spelled.has(legalName(n));
    // A key keeps no accents ("m-ller-gmbh"): the name on file it stands for says how it is really written.
    for (const b of onFile) if (payeeKey(b.name) === key && legalName(b.name)) spelled.add(legalName(b.name));
    if (names.some(is) || onFile.some((b) => accounts.has(b.iban_sha256) && is(b.name))) return key;
  }
  return null;
}

/**
 * Why this payment may not begin because of the guard, or null: the proposal is held, or a payee of it is frozen. Read
 * from the stored terms; a policy change is never held (the CFO's own stop, pause and undo must work in an incident).
 */
export function guardHoldRefusal(db: DB, proposalId: string, terms: unknown): string | null {
  if ((terms as { kind?: unknown } | null)?.kind === "policy_change") return null;
  const lifts = "a person lifts it with the passkey (on the runner the CFO's signed policy change, in Purser Cloud an owner's undo)";
  if (on(db, guardKeys.hold(proposalId))) return `held by Sentinel Guard (${guardKeys.hold(proposalId)}); ${lifts}`;
  const key = frozenPayee(db, terms);
  return key ? `payee frozen by ${frozenByPerson(db, key) ? "a person" : "Sentinel Guard"} (${guardKeys.freeze(key)}); ${lifts}` : null;
}

/** Whether the freeze that stands was made by a person (cloud/src/guard.ts freezeByPerson), as its own row says. */
export const frozenByPerson = (db: DB, key: string): boolean =>
  (db.prepare("SELECT actor FROM audit_log WHERE event = 'guard.payee_frozen' AND subject = ? ORDER BY seq DESC LIMIT 1").get(key) as { actor: string } | undefined)?.actor === "human";

/** Freezes a payee (its key, src/guard/types.ts payeeKey) or frees it again, once and audited: false when it is no payee's key, or stands so already. */
export function setPayeeFreeze(db: DB, a: { payee: string; on: boolean; by: string; why?: string; person?: boolean }, now: Date): boolean {
  const key = guardKeys.freeze(a.payee);
  if (payeeKey(a.payee) !== a.payee || !isGuardKey(key) || on(db, key) === a.on) return false;
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, a.on ? "on" : "off", now.toISOString());
  audit(db, a.on && !a.person ? "purser-guard" : "human", a.on ? "guard.payee_frozen" : "guard.payee_unfrozen", a.payee, { by: a.by.slice(0, 100), ...(a.why ? { why: a.why } : {}) }, now);
  return true;
}
