// The engine's two hooks into the approver-key log (docs/security/key-transparency.md): at the enrol point (a new
// approval key, src/engine/host.ts passkeyFinish) and where a key stops (revokeKey, forgetPasskey). Each is a no-op
// while the log is off for the ledger. They run inside the engine's own transaction, so a key and its log entry commit
// together or not at all: an enrolment the log refuses (one no active key signed for, beyond the first) is not made.

import type { DB } from "../db/open.js";
import { LoggedAssertion, type Authorisation, type KeyType } from "./entry.js";
import { appendKeyEvent, keyLogOn, verifiedKeyLog } from "./log.js";

/** How the engine authorised a new key (src/engine/host.ts KeyHow). */
export type EnrolHow = "first" | "endorsed" | "cosigned" | "recovery" | "restart";

/** The fields of a WebAuthn assertion the log keeps (an endorsement as the browser sent it). */
export function assertionOf(x: unknown): LoggedAssertion | null {
  if (!x || typeof x !== "object") return null;
  const a = x as { id?: unknown; rawId?: unknown; type?: unknown; response?: { clientDataJSON?: unknown; authenticatorData?: unknown; signature?: unknown } };
  const parsed = LoggedAssertion.safeParse({ id: a.id, rawId: a.rawId, type: a.type,
    response: { clientDataJSON: a.response?.clientDataJSON, authenticatorData: a.response?.authenticatorData, signature: a.response?.signature } });
  return parsed.success ? parsed.data : null;
}

/**
 * A new approval key, as the ledger has just pinned it (in the same transaction). `replaces`: the same person's key it
 * takes the place of; `notBefore`: its cooling-off, for a key enrolled on an operator's word.
 */
export function logEnrolment(db: DB, a: { credential_id: string; replaces: string | null; how: EnrolHow; by: string | null; endorsement?: unknown; notBefore: string | null; keyType?: KeyType }, now: Date): void {
  if (!keyLogOn(db)) return;
  const row = db.prepare("SELECT public_key, rp_id, origin FROM passkeys WHERE credential_id = ?").get(a.credential_id) as { public_key: string; rp_id: string; origin: string } | undefined;
  if (!row) throw new Error("the new approval key is not in the ledger");
  const v = verifiedKeyLog(db);
  const held = v?.ok ? v.log.replay.keys : new Map();
  let authorised: Authorisation;
  if (a.how === "first") authorised = { kind: "first_key" };
  else if (a.how === "endorsed") {
    const assertion = assertionOf(a.endorsement);
    if (!assertion) throw new Error("the endorsement of the new key cannot be logged: it is not a passkey assertion");
    // The signing key's fingerprint as the log holds it; a key the log does not hold vouches for nothing (refused there).
    authorised = { kind: "approver_key", credential_id: assertion.id, fingerprint: held.get(assertion.id)?.fingerprint ?? "0".repeat(64), assertion };
  } else authorised = { kind: "operator", how: a.how, ...(a.by ? { by: a.by.slice(0, 120) } : {}) };
  // A replaced key the log does not hold active never counted: the new one is then an enrolment, not a replacement.
  const replaces = a.replaces && held.get(a.replaces)?.status === "active" ? a.replaces : null;
  appendKeyEvent(db, {
    event: replaces ? "replace" : "enrol", key_type: a.keyType ?? "passkey", credential_id: a.credential_id,
    key: { cose: row.public_key, rp_id: row.rp_id, origin: row.origin }, ...(replaces ? { replaces } : {}),
    not_before: authorised.kind === "operator" ? a.notBefore ?? now.toISOString() : null, authorised_by: authorised,
  }, now);
}

/** An approval key stopped (in the same transaction as its row). A key the log does not hold active is not logged again. */
export function logRevocation(db: DB, a: { credential_id: string; how: "own" | "veto" | "erasure" | "recovery" | "deactivation"; by?: string | null }, now: Date): void {
  if (!keyLogOn(db)) return;
  const v = verifiedKeyLog(db);
  // A log that does not verify never blocks a revocation (it only takes power away): the alarm is raised, the row stops.
  if (!v?.ok || v.log.replay.keys.get(a.credential_id)?.status !== "active") return;
  appendKeyEvent(db, { event: "revoke", credential_id: a.credential_id, authorised_by: { kind: "operator", how: a.how, ...(a.by ? { by: a.by.slice(0, 120) } : {}) } }, now);
}

/**
 * A post-quantum leg bound to an approval passkey (src/passkey/pqLeg.ts completeLegBinding, in the same transaction):
 * logged as a `pq_approval_key`, on the engine's word that the passkey and the leg both signed the binding ("pq_bound",
 * with its cooling-off ending at once: the binding itself is the passkey's signature). So a leg the log holds is one the
 * log saw bound, and its revocation is logged too (logRevocation). A no-op while the log is off.
 */
export function logLegEnrolment(db: DB, a: { credential_id: string; public_key: string; rp_id: string; origin: string; partner: string; replaces?: string | null }, now: Date): void {
  if (!keyLogOn(db)) return;
  const v = verifiedKeyLog(db);
  const held = v?.ok ? v.log.replay.keys : new Map();
  const replaces = a.replaces && held.get(a.replaces)?.status === "active" ? a.replaces : null;
  appendKeyEvent(db, {
    event: replaces ? "replace" : "enrol", key_type: "pq_approval_key", credential_id: a.credential_id,
    key: { cose: a.public_key, rp_id: a.rp_id, origin: a.origin }, ...(replaces ? { replaces } : {}),
    not_before: now.toISOString(), authorised_by: { kind: "operator", how: "pq_bound", by: `bound to passkey ${a.partner.slice(0, 16)}` },
  }, now);
}
