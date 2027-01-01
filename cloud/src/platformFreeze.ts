// The platform freeze (MEDIUM audit finding, 21 Dec 2026): one switch that stops every write of Purser Cloud and every
// call to the bank through kit11's gateways, for an incident on the platform itself. It may only stop: it approves,
// releases and pays nothing, and lifting it only lets each request meet its own checks again.
//
//   - Set and lifted by a platform admin, POST /v1/admin/freeze { on, reason }, with a fresh passkey step-up of that admin
//     (./adminPasskeys.ts ADMIN_PASSKEY_ROUTES), in production too; or by `npx tsx scripts/freeze.ts on|off`.
//   - While it stands, every request but a read (GET, HEAD, OPTIONS) answers 503 platform_frozen, except an exact list
//     (FREEZE_THROUGH): signing in and out, the admin's own sign-in and the freeze route, and what only TIGHTENS, so a
//     company can still protect itself while the clocks run (review 1.1): the emergency stop pulled (never lifted), its
//     approval when the stored terms only tighten, a cancel in the cancel window, a passkey revoked or vetoed in its
//     cooling-off, a recovery cancelled, a key or a session ended, a device reported lost, a card frozen; and the record of
//     a data breach, with the notice of one to a company (the breach desk, ./incidents.ts). Enrolment, new companies, recovery approval and every other admin write wait (review 1.6).
//   - The Worker's email, queue and scheduled handlers ask it too (./worker.ts): reads and the safety jobs go on.
//   - A freeze that cannot be read counts as standing for every write and every bank call (review 1.4: fail closed);
//     reads go on.
//   - kit11's gateways (worker/src/index.ts AwxGateway, AwxFx, AwxCards) refuse everything but a read while their own
//     PLATFORM_FREEZE is "on" (the script sets it), and this cloud's side of the gateway asks this switch before it sends.

import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const FREEZE_SCHEMA = "CREATE TABLE IF NOT EXISTS platform_freeze (id TEXT PRIMARY KEY CHECK (id = 'freeze'), on_since TEXT, by TEXT, reason TEXT, updated_at TEXT NOT NULL)";
export const FROZEN_CODE = "platform_frozen";
export const FROZEN_WORDS = "Purser Cloud is frozen by its operator for a platform incident: nothing is written, approved or paid until it is lifted; reading still works";
/** Signing in with an account writes, so it waits too; the passkey does not. */
export const FROZEN_ACCOUNT_WORDS = "Purser Cloud is frozen by its operator for a platform incident. Log in with your passkey: signing in with an account waits until it is lifted";

export interface FreezeState { on: boolean; since: string | null; by: string | null; reason: string | null; unreadable?: true }

const table = oncePerDb([FREEZE_SCHEMA]);

/** Whether the freeze stands. One that cannot be read stands (fail closed): writes and bank calls refuse, reads go on. */
export async function freezeState(sql: Sql): Promise<FreezeState> {
  try {
    await table(sql);
    const r = await sql.first<{ on_since: string | null; by: string | null; reason: string | null }>("SELECT on_since, by, reason FROM platform_freeze WHERE id = 'freeze'");
    return { on: !!r?.on_since, since: r?.on_since ?? null, by: r?.by ?? null, reason: r?.reason ?? null };
  } catch { return { on: true, since: null, by: null, reason: "the platform freeze could not be read, so it counts as standing", unreadable: true }; }
}

/** Sets or lifts the freeze; answers the state it left. */
export async function setFreeze(sql: Sql, a: { on: boolean; by: string; reason: string; now: Date }): Promise<FreezeState> {
  await table(sql);
  const iso = a.now.toISOString();
  await sql.run("INSERT INTO platform_freeze (id, on_since, by, reason, updated_at) VALUES ('freeze', ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET on_since = excluded.on_since, by = excluded.by, reason = excluded.reason, updated_at = excluded.updated_at",
    [a.on ? iso : null, a.by.slice(0, 80), a.reason.slice(0, 300), iso]);
  return freezeState(sql);
}

/**
 * The writes that pass a standing freeze, by "METHOD pattern": signing in and out, the admin's sign-in and the freeze
 * itself, and what only tightens. Two of them pass only in their tightening form, checked in the route: the emergency
 * stop only when it is pulled (never lifted), and an approval only of a policy change that only tightens.
 */
export const FREEZE_THROUGH: ReadonlySet<string> = new Set([
  // Signing in, stepping up and signing out.
  "POST /v1/auth/challenge", "POST /v1/auth/login", "POST /v1/auth/step-up/start", "POST /v1/auth/step-up", "POST /v1/auth/logout", "DELETE /v1/sessions/{id}",
  // The platform admin's sign-in and step-up, and the freeze route (to lift it).
  "POST /v1/admin/signin/challenge", "POST /v1/admin/signin", "POST /v1/admin/passkey/challenge", "POST /v1/admin/step-up", "POST /v1/admin/freeze",
  // The breach desk (24 Dec 2026, ./breach/desk.ts): it sets the freeze, and must be able to go on under it. It only
  // writes its own record, signs out and revokes; the one thing it lifts is a freeze it set, as the route above may.
  "POST /v1/admin/breach", "POST /v1/admin/breach/{id}",
  // Telling a company of a breach, and its own record with the 72 hours (./incidents.ts): the law's clock does not wait for
  // a freeze. They write a record and a notice; no money, no access.
  "POST /v1/admin/tenants/{id}/breach-notice", "POST /v1/incidents", "POST /v1/incidents/{id}/lines",
  // What only tightens.
  // An agreement withdrawn only closes the way in for new invoices (./pilotAgreement.ts); recording one waits.
  "POST /v1/admin/tenants/{id}/agreement/withdraw", "POST /v1/admin/subprocessor-agreements/{id}/withdraw",
  "POST /v1/engine/emergency-stop", "POST /v1/engine/payment-stop", "POST /v1/engine/proposals/{id}/approve", "POST /v1/engine/proposals/{id}/cancel",
  "POST /v1/engine/passkeys/{credential}/revoke", "POST /v1/engine/passkey/pq/{credential}/revoke", "POST /v1/engine/passkey/pq/recovery/{id}/cancel",
  "POST /v1/engine/notary/devices/reenrolments/{id}/cancel", "POST /v1/recovery/{request}/cancel", "DELETE /v1/keys/{id}",
  "POST /v1/waiting/{id}/stop",
  // An owner takes back that Purser may read the company's uploads (./ownReadConsent.ts): it only closes a way in.
  "POST /v1/company/own-read/withdraw",
  // The CFO's own no (./cfoStop.ts): a new key's waiting time does not stand still while the freeze does.
  "POST /v1/auth/cfo-stop/challenge", "POST /v1/auth/cfo-stop",
  // Asking a colleague in a call for their key, and their answer (./askKey.ts): no money, no access, and never more needed than then.
  "POST /v1/its-me", "POST /v1/its-me/{id}", "POST /v1/its-me/answer/{id}",
  "POST /v1/security/devices/lost/challenge", "POST /v1/security/devices/lost",
  "POST /v1/agents/passports/{id}/revoke", "POST /v1/agents/delegations/{sha256}/revoke", "POST /v1/headless/delegations/{id}/revoke", "POST /v1/headless/auditor-links/{id}/revoke",
  "POST /v1/cards/actions", "POST /v1/cards/actions/{id}/sign",
  // A trial's "Delete now" (./try/pilotFive.ts; re-review, 21 Dec 2026): an erasure the visitor asked for moves no money.
  "POST /v1/pilot/delete",
]);

/**
 * Reads that do not pass a standing freeze (review C5, the owner's decision): the company's runner fetching a fresh access
 * token for its connected bank account would let it act at the bank while the platform is frozen.
 */
export const FREEZE_BLOCKED_READS: ReadonlySet<string> = new Set(["GET /v1/connect/{provider}/token"]);

/** Whether a request passes a standing freeze: a read (but FREEZE_BLOCKED_READS), or a write on FREEZE_THROUGH (by its route's pattern). */
export function passesFreeze(method: string, pattern: string): boolean {
  if (FREEZE_BLOCKED_READS.has(`${method} ${pattern}`)) return false;
  return method === "GET" || method === "HEAD" || method === "OPTIONS" || FREEZE_THROUGH.has(`${method} ${pattern}`);
}

/** The card actions that pass a standing freeze: a freeze of a card only (it stops spending). */
export const cardActionThroughFreeze = (kind: string | undefined): boolean => kind === "freeze";

/** Signing in with Google, Microsoft, GitHub or Apple stays refused while the freeze stands; the passkey signs in. */
const ACCOUNT_SIGN_IN = /^\/v1\/auth\/oidc\//;

/** What a refused write answers while the freeze stands. */
export const frozenAnswer = (st: FreezeState, pattern = "") => ({ error: ACCOUNT_SIGN_IN.test(pattern) ? FROZEN_ACCOUNT_WORDS : st.unreadable ? `${FROZEN_WORDS} (the switch could not be read, so it counts as standing)` : FROZEN_WORDS, code: FROZEN_CODE });
