// Where a post-quantum leg stops (4 Dec review, M1 and the key-log note): every revocation of a leg goes through here,
// so each one writes its row, its audit line and, where the company's key log holds the leg, its key-log entry
// (src/keylog/hooks.ts logRevocation), in the caller's transaction. And a passkey that stops takes its legs with it: a
// leg of a revoked passkey vouches for nothing and is no one's leg any more (revokeLegsOfPasskey).

import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { Json } from "@metalntwx/metal-pay/mandates";
import { logRevocation } from "../keylog/hooks.js";

/** How a leg stopped, in the key log's words for a revocation (src/keylog/entry.ts OPERATOR_REVOCATIONS). */
export type LegRevocationHow = "own" | "veto" | "erasure" | "recovery" | "deactivation";

/**
 * Revokes one leg if it is still active: its row, and its key-log entry (or, `replacedInLog`, the caller logs the new
 * leg as its replacement in the same transaction). Answers whether it was active. The caller
 * writes its own audit line (each says why), unless it passes `audited`.
 */
export function revokeLegRow(db: DB, credentialId: string, how: LegRevocationHow, now: Date, o: { counter?: number; by?: string; audited?: { actor: Actor; payload: { [k: string]: Json } }; replacedInLog?: boolean } = {}): boolean {
  const u = o.counter === undefined
    ? db.prepare("UPDATE pq_legs SET status = 'REVOKED', revoked_at = ? WHERE credential_id = ? AND status = 'ACTIVE'").run(now.toISOString(), credentialId)
    : db.prepare("UPDATE pq_legs SET status = 'REVOKED', revoked_at = ?, counter = ? WHERE credential_id = ? AND status = 'ACTIVE'").run(now.toISOString(), o.counter, credentialId);
  if (u.changes !== 1) return false;
  if (o.audited) audit(db, o.audited.actor, "pq_leg.revoked", credentialId, o.audited.payload, now);
  // A leg replaced by a new one is logged as the new one's replacement (src/keylog/hooks.ts logLegEnrolment), not here.
  if (!o.replacedInLog) logRevocation(db, { credential_id: credentialId, how, ...(o.by ? { by: o.by } : {}) }, now);
  return true;
}

/**
 * A passkey stopped (replaced, revoked with its own signature or a veto, erased): every leg still bound to it stops
 * too, in the same transaction. The company's requirement stays: its other passkeys keep their legs, and this person's
 * next passkey binds a new one (vouched by an active leg, or through a recovery: src/passkey/pqLegRecovery.ts).
 */
export function revokeLegsOfPasskey(db: DB, partnerCredentialId: string, how: LegRevocationHow, now: Date): string[] {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_legs'").get() === undefined) return [];
  const legs = (db.prepare("SELECT credential_id FROM pq_legs WHERE partner_credential_id = ? AND status = 'ACTIVE'").all(partnerCredentialId) as { credential_id: string }[]).map((r) => r.credential_id);
  for (const id of legs) {
    revokeLegRow(db, id, how, now, { by: `its passkey ${partnerCredentialId.slice(0, 16)} stopped`, audited: { actor: "system", payload: { partner: partnerCredentialId, how: "its passkey was revoked", passkey_how: how } } });
  }
  return legs;
}
