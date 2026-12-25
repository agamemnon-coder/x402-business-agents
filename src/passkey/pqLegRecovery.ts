// Recovering a lost post-quantum leg (4 Dec review, M1). Once the company requires hybrid approvals, a passkey approves
// nothing without its bound leg, and a new leg binds only with an active leg's signature (vouch, ./pqLeg.ts). A leg on a
// lost or broken device cannot vouch, nor be removed with its own signature; with every leg gone, nothing could vouch at
// all. This is the way back, and it never lifts the requirement (only a CFO-signed policy change does):
//
//   1. a person asks for a recovery of one passkey's leg (requestLegRecovery): a fresh nonce, good for a day;
//   2. two different people confirm it, each with an active, sealed approval passkey of their own, signing
//      SHA-256("purser/pq-leg-recovery/v1" ‖ id ‖ passkey ‖ nonce). Who is a person: two confirmations are one person
//      when their passkeys share an account (Purser Cloud's engine_passkey_people, the signed-in user's id: one
//      person's two keys, however labelled) OR a name as the four-eyes code reads it (src/lib/personName.ts
//      samePerson; a runner has no accounts), as src/policy/samePeople.ts sameSigner. In Purser Cloud the routes (cloud/src/engine/routes.ts,
//      /v1/engine/passkey/pq/recovery...) take a signed-in owner after a fresh passkey assertion, and a confirmation
//      only with the caller's own passkey; on a runner, the CLI;
//   3. a cooling-off of RECOVERY_COOLING_MS starts at the second confirmation, on the secure clock's waiting time (a
//      clock set forward does not end it early); any person can cancel it meanwhile (cancelLegRecovery), and every step
//      is in the audit log for the owners to see;
//   4. after it, for RECOVERY_USE_MS, that passkey's next leg binds without a vouch (./pqLeg.ts completeLegBinding),
//      once: the passkey's old legs are revoked as it binds, and the recovery is used.
//
// The passkey still signs the new binding with Face ID, and the new leg signs it too: a recovery replaces the vouch, not
// the binding. Nothing here writes the policy, the settings or pq_policy.

import { createHash } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import { secureRandomHex } from "../crypto/random.js";
import type { DB } from "../db/open.js";
import { keyLogRefusal } from "../keylog/log.js";
import { personName, samePerson } from "../lib/personName.js";
import { secureTimes } from "../time/secureClock.js";
import { passkeyById } from "./ledger.js";
import { sealRefusal } from "./seal.js";
import { assertionSha256 } from "./webauthn.js";
import { verifyStoredSignature } from "./storedSignature.js";

export const RECOVERY_TAG = "purser/pq-leg-recovery/v1";
/** How long a recovery cools off after its second confirmation. */
export const RECOVERY_COOLING_MS = 72 * 3_600_000;
/** How long, after the cooling-off, the recovery may be used. */
export const RECOVERY_USE_MS = 7 * 24 * 3_600_000;
/** How long a requested recovery waits for its two confirmations. */
export const RECOVERY_CONFIRM_MS = 24 * 3_600_000;

export const PQ_LEG_RECOVERY_TABLES = `
CREATE TABLE IF NOT EXISTS pq_leg_recoveries (
  recovery_id TEXT PRIMARY KEY,
  partner_credential_id TEXT NOT NULL,
  nonce TEXT NOT NULL,
  reason TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  confirm_by TEXT NOT NULL,
  confirmations_json TEXT NOT NULL DEFAULT '[]',
  not_before TEXT,
  use_until TEXT,
  status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'COOLING', 'USED', 'CANCELLED'))
);`;
export function ensureLegRecoveryTables(db: DB): void { db.exec(PQ_LEG_RECOVERY_TABLES); }

export interface LegRecoveryRow { recovery_id: string; partner_credential_id: string; nonce: string; reason: string; requested_by: string; requested_at: string; confirm_by: string; confirmations_json: string; not_before: string | null; use_until: string | null; status: "REQUESTED" | "COOLING" | "USED" | "CANCELLED" }

/** What each confirming person's passkey signs (base64url, as the WebAuthn challenge). */
export function recoveryChallenge(recoveryId: string, partner: string, nonceHex: string): string {
  return createHash("sha256").update(RECOVERY_TAG).update(`\n${recoveryId}\n${partner}\n`).update(Buffer.from(nonceHex, "hex")).digest("base64url");
}

const RequestSchema = z.object({ partner: z.string().regex(/^[A-Za-z0-9_-]{8,1024}$/), by: z.string().trim().min(2).max(120), reason: z.string().trim().min(10).max(500) });
const AssertionSchema = z.object({
  id: z.string().min(1).max(1024), rawId: z.string().min(1).max(1024), type: z.literal("public-key"),
  response: z.object({ clientDataJSON: z.string().max(8192), authenticatorData: z.string().max(8192), signature: z.string().max(8192), userHandle: z.string().max(1024).optional() }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().optional(),
});
const ConfirmSchema = z.object({ recoveryId: z.string().regex(/^R-[0-9a-f]{16}$/), response: AssertionSchema });

/**
 * Who a passkey's person is, for "two different people": the account it belongs to where the ledger records one (Purser
 * Cloud's engine_passkey_people: a user id, stronger than any label), else its label as four eyes reads a name.
 */
export function recoveryPersonOf(db: DB, pk: { credential_id: string; label: string }): { who: string; name: string } {
  const name = personName(pk.label);
  let account: string | undefined;
  try { account = (db.prepare("SELECT person FROM engine_passkey_people WHERE credential_id = ?").get(pk.credential_id) as { person: string } | undefined)?.person; } catch { /* a runner: no accounts */ }
  return { who: account ? `account:${account}` : `name:${name}`, name };
}
/**
 * Whether two confirmations are one person: the same account, or the same name as four eyes reads it. Either is enough
 * (src/policy/samePeople.ts sameSigner): two accounts under one display name are one person, never two.
 */
const sameWho = (a: { who?: string; person: string }, b: { who: string; name: string }): boolean =>
  (a.who !== undefined && a.who === b.who) || samePerson(a.person, b.name);

interface Confirmation { person: string; who?: string; credential_id: string; assertion_sha256: string }
/**
 * The confirmations that count now: each key still active, sealed and in the key log. One revoked since (a stolen
 * device) says nothing about what its person wants (an outside reading, 24 Dec 2026).
 */
function liveConfirmations(db: DB, json: string, now: Date): Confirmation[] {
  return (JSON.parse(json) as Confirmation[]).filter((d) => {
    const pk = passkeyById(db, d.credential_id);
    return pk?.status === "ACTIVE" && !(sealRefusal(db, pk) ?? keyLogRefusal(db, pk, { live: true, at: now.toISOString() }));
  });
}

const rowOf = (db: DB, id: string): LegRecoveryRow | undefined => db.prepare("SELECT * FROM pq_leg_recoveries WHERE recovery_id = ?").get(id) as LegRecoveryRow | undefined;

/** Step 1: a person asks to recover the leg of passkey `partner` (an active approval passkey). */
export function requestLegRecovery(db: DB, input: unknown, actor: Actor, now = new Date()): { recovery_id: string; challenge: string; confirm_by: string } {
  if (actor !== "human") throw new Error("only a person asks to recover a post-quantum key; an agent or a tool never does");
  const r = RequestSchema.parse(input);
  ensureLegRecoveryTables(db);
  const pk = passkeyById(db, r.partner);
  if (!pk || pk.status !== "ACTIVE") throw new Error("a recovery is for the post-quantum key of an active approval passkey");
  const t = secureTimes(db, now).expiry;
  const row = { recovery_id: `R-${secureRandomHex(8)}`, nonce: secureRandomHex(32), confirm_by: new Date(t.getTime() + RECOVERY_CONFIRM_MS).toISOString() };
  db.transaction(() => {
    db.prepare("INSERT INTO pq_leg_recoveries (recovery_id, partner_credential_id, nonce, reason, requested_by, requested_at, confirm_by, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'REQUESTED')")
      .run(row.recovery_id, r.partner, row.nonce, r.reason, personName(r.by), t.toISOString(), row.confirm_by);
    audit(db, "human", "pq_leg.recovery_requested", row.recovery_id, { partner: r.partner, by: personName(r.by), reason: r.reason, confirm_by: row.confirm_by }, now);
  }).immediate();
  return { recovery_id: row.recovery_id, challenge: recoveryChallenge(row.recovery_id, r.partner, row.nonce), confirm_by: row.confirm_by };
}

/**
 * Step 2: one person's confirmation, with their own active, sealed approval passkey (as the company's key log holds it,
 * where it is on). The second different person starts the cooling-off. Refused and recorded otherwise.
 */
export function confirmLegRecovery(db: DB, input: unknown, actor: Actor, now = new Date()): { recovery_id: string; confirmed_by: string[]; not_before: string | null } {
  if (actor !== "human") throw new Error("only a person confirms a recovery of a post-quantum key");
  const c = ConfirmSchema.parse(input);
  ensureLegRecoveryTables(db);
  const response = c.response as unknown as AuthenticationResponseJSON;
  const out = db.transaction((): { recovery_id: string; confirmed_by: string[]; not_before: string | null } | { refused: string } => {
    const r = rowOf(db, c.recoveryId);
    if (!r) throw new Error(`no recovery ${c.recoveryId}`);
    if (r.status !== "REQUESTED") throw new Error(`the recovery ${r.recovery_id} is ${r.status.toLowerCase()}; it takes no confirmation`);
    const t = secureTimes(db, now);
    if (t.expiry.getTime() >= Date.parse(r.confirm_by)) return { refused: `the recovery ${r.recovery_id} was not confirmed by ${r.confirm_by}; ask again` };
    const pk = passkeyById(db, response.id);
    if (!pk || pk.status !== "ACTIVE") return { refused: "the confirming credential is not an active approval passkey" };
    const why = sealRefusal(db, pk) ?? keyLogRefusal(db, pk, { live: true, at: now.toISOString() });
    if (why) return { refused: why };
    const v = verifyStoredSignature(response, r.nonce, pk, { exact: recoveryChallenge(r.recovery_id, r.partner_credential_id, r.nonce) });
    if (!v.ok) return { refused: v.reason };
    const me = recoveryPersonOf(db, pk);
    const person = me.name;
    const done = liveConfirmations(db, r.confirmations_json, now);
    const prior = done.find((d) => sameWho(d, me));
    if (prior) return { refused: `${prior.person} already confirmed this recovery: it takes two different people (${prior.credential_id === pk.credential_id ? "the same key again" : "another key of the same person counts once"})` };
    const next = [...done, { person, who: me.who, credential_id: pk.credential_id, assertion_sha256: assertionSha256(response) }];
    let notBefore: string | null = null, useUntil: string | null = null;
    if (next.length >= 2) {
      notBefore = new Date(t.expiry.getTime() + RECOVERY_COOLING_MS).toISOString();
      useUntil = new Date(Date.parse(notBefore) + RECOVERY_USE_MS).toISOString();
    }
    db.prepare("UPDATE pq_leg_recoveries SET confirmations_json = ?, not_before = ?, use_until = ?, status = ? WHERE recovery_id = ? AND status = 'REQUESTED'")
      .run(JSON.stringify(next), notBefore, useUntil, notBefore ? "COOLING" : "REQUESTED", r.recovery_id);
    audit(db, "human", "pq_leg.recovery_confirmed", r.recovery_id, { partner: r.partner_credential_id, by: person, confirmations: next.length, not_before: notBefore }, now);
    return { recovery_id: r.recovery_id, confirmed_by: next.map((d) => d.person), not_before: notBefore };
  }).immediate();
  if ("refused" in out) {
    audit(db, "system", "pq_leg.recovery_refused", c.recoveryId, { reason: out.refused.slice(0, 300) }, now);
    throw new Error(`the recovery is not confirmed: ${out.refused}`);
  }
  return out;
}

/** Any person cancels a recovery that is not used yet (the owners saw one they did not ask for). */
export function cancelLegRecovery(db: DB, recoveryId: string, a: { by: string }, actor: Actor, now = new Date()): void {
  if (actor !== "human") throw new Error("only a person cancels a recovery of a post-quantum key");
  ensureLegRecoveryTables(db);
  db.transaction(() => {
    const u = db.prepare("UPDATE pq_leg_recoveries SET status = 'CANCELLED' WHERE recovery_id = ? AND status IN ('REQUESTED', 'COOLING')").run(recoveryId);
    if (u.changes !== 1) throw new Error(`the recovery ${recoveryId} is not waiting; nothing is cancelled`);
    audit(db, "human", "pq_leg.recovery_cancelled", recoveryId, { by: personName(a.by) }, now);
  }).immediate();
}

/**
 * The recovery that lets passkey `partner` bind a leg without a vouch now, or null: confirmed by two people whose keys are
 * live now, cooled off on the secure clock's waiting time, not past its use window, not used or cancelled.
 */
export function usableLegRecovery(db: DB, partner: string, now: Date): LegRecoveryRow | null {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_leg_recoveries'").get() === undefined) return null;
  const t = secureTimes(db, now);
  const rows = db.prepare("SELECT * FROM pq_leg_recoveries WHERE partner_credential_id = ? AND status = 'COOLING' ORDER BY requested_at DESC").all(partner) as LegRecoveryRow[];
  return rows.find((r) => {
    if (!r.not_before || !r.use_until) return false;
    if (liveConfirmations(db, r.confirmations_json, now).length < 2) return false;
    return t.waiting.getTime() >= Date.parse(r.not_before) && t.expiry.getTime() < Date.parse(r.use_until);
  }) ?? null;
}

/** Marks a recovery used (inside the binding's transaction). */
export function useLegRecovery(db: DB, recoveryId: string, legId: string, now: Date): void {
  const u = db.prepare("UPDATE pq_leg_recoveries SET status = 'USED' WHERE recovery_id = ? AND status = 'COOLING'").run(recoveryId);
  if (u.changes !== 1) throw new Error(`the recovery ${recoveryId} was used meanwhile`);
  audit(db, "human", "pq_leg.recovered", recoveryId, { leg: legId }, now);
}
