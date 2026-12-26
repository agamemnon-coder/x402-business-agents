// Device-bound approval keys (security review, 30 November, finding 5). A synced passkey (iCloud Keychain, Google
// Password Manager, a password manager's passkeys) can be restored on another device: whoever takes over the account
// that syncs it holds the approval key. The CFO may require approval keys that stay on their device:
//   approval.device_bound  on: a credential whose authenticator data says it is backup eligible (WebAuthn's BE flag) is
//                          refused when it is enrolled and at every approval or policy change it signs (off by default;
//                          recommended in docs/security.md for a company whose approvers can use a security key or a
//                          device-bound platform key)
//   approval.aaguids       a comma-separated allowlist of authenticator models (AAGUIDs); empty: any model. Checked at
//                          enrolment. With attestation "none" the AAGUID is the authenticator's own word, not proof.
// The runner and Purser Cloud's engine both enrol and verify through src/passkey/process.ts, so both apply it; the relay's
// sign-in follows the runner's setting (worker/src/webauthn.ts, Expected.deviceBound). CFO policy: on, or a shorter
// allowlist, tightens; off, an empty or a wider allowlist loosens (src/policy/loosens.ts).
// A key's BE flag may not change between its signatures (WebAuthn Level 3, sections 6.1.3 and 7.2), so it is compared
// with the key's enrolment, which the ledger has always kept whole (registration_json): a key enrolled as synced that
// signs with the flag off is refused as a synced one (24 Dec), at the approval and by the execution guard.

import { decodeAttestationObject, isoBase64URL, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import type { DB } from "../db/open.js";
import { sealRefusal } from "../passkey/seal.js";
import type { PasskeyRow } from "../passkey/ledger.js";
import { ZERO_AAGUID } from "../passkey/mdsWhere.js";
import { stoppedModelRefusal } from "../passkey/modelStatus.js";
import { aaguidList, NO_DEVICE_BOUND_KEY } from "./deviceBoundWords.js";
import { policyValue } from "./rules.js";

export const DEVICE_BOUND_KEY = "approval.device_bound";
export const AAGUIDS_KEY = "approval.aaguids";
/** The words of a refusal of a backup-eligible key. */
export const NOT_DEVICE_BOUND = "this passkey is backup eligible (a synced passkey that can be restored on another device), and this company requires device-bound approval keys (approval.device_bound)";

/** Whether the company requires device-bound approval keys. */
export function deviceBoundOn(db: DB): boolean {
  return policyValue(db, DEVICE_BOUND_KEY) === "on";
}

/** What the policy reads of an enrolled key: its id and the enrolment response the ledger kept. */
interface EnrolledKey { credential_id: string; registration_json?: string | null }

/** Whether the key said it was backup eligible (synced) when it was enrolled; null: no enrolment response to read it from. */
export function enrolledAsSynced(registrationJson: string | null | undefined): boolean | null {
  try {
    const reg = JSON.parse(registrationJson ?? "") as { response: { attestationObject: string } };
    return parseAuthenticatorData(decodeAttestationObject(isoBase64URL.toBuffer(reg.response.attestationObject)).get("authData")).flags.be;
  } catch {
    return null;
  }
}

/** Whether an authenticator's data (base64url, as a signature carries it) says backup eligible. */
export const saysSynced = (authenticatorData: unknown): boolean => typeof authenticatorData === "string" && ((Buffer.from(authenticatorData, "base64url")[32] ?? 0) & 0x08) !== 0;

/** Whether the key ever approved something with the backup-eligible flag on, as the ledger stored it. */
function onceSignedAsSynced(db: DB, credentialId: string): boolean {
  return ["passkey_assertions", "security_key_assertions"].some((table) => {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) return false;
    return (db.prepare(`SELECT assertion_json FROM ${table} WHERE credential_id = ?`).all(credentialId) as { assertion_json: string }[]).some((s) => {
      try { return saysSynced((JSON.parse(s.assertion_json) as { response?: { authenticatorData?: unknown } }).response?.authenticatorData); } catch { return false; }
    });
  });
}

/**
 * Why a signature by `key` does not count while the company requires device-bound approval keys, or null: the signature
 * says the key is synced, or the key's enrolment did. A key whose enrolment response cannot be read is judged by what it
 * signed: refused if any signature of it on record said synced, and otherwise taken at this signature's word, so an
 * owner whose key really stays on its device is not locked out.
 */
export function deviceBoundRefusal(db: DB, key: EnrolledKey, signedAsSynced: boolean): string | null {
  if (!deviceBoundOn(db)) return null;
  return signedAsSynced || (enrolledAsSynced(key.registration_json) ?? onceSignedAsSynced(db, key.credential_id)) ? NOT_DEVICE_BOUND : null;
}

const hasTable = (db: DB, name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/**
 * The approval keys that could approve now were approval.device_bound on (24 Dec 2026): active, past the cooling-off,
 * enrolled as not synced, never signed as synced, the enrolment seal intact, and somebody's: where the company records
 * whose key each is (Purser Cloud's engine_passkey_people; a runner has no such record), one with nobody on record is
 * not counted, as no signed-in person can approve with it. "A trusted key is left" means one of these, wherever it is
 * asked: before the setting goes on (deviceBoundSwitchRefusal), and before a person drops a key while it is on
 * (src/engine/host.ts revokeKey).
 */
export function keysThatMayApprove(db: DB, now: Date): string[] {
  const people = hasTable(db, "engine_passkey_people") && !!db.prepare("SELECT 1 FROM engine_passkey_people LIMIT 1").get();
  const owned = people ? db.prepare("SELECT 1 FROM engine_passkey_people WHERE credential_id = ?") : null;
  const trust = hasTable(db, "engine_passkey_trust") ? db.prepare("SELECT cooling_until FROM engine_passkey_trust WHERE credential_id = ?") : null;
  return (db.prepare("SELECT * FROM passkeys WHERE status = 'ACTIVE'").all() as PasskeyRow[]).filter((k) => {
    const until = (trust?.get(k.credential_id) as { cooling_until: string | null } | undefined)?.cooling_until;
    return !(until && !(Date.parse(until) <= now.getTime())) && (!owned || !!owned.get(k.credential_id))
      && enrolledAsSynced(k.registration_json) === false && !onceSignedAsSynced(db, k.credential_id) && !sealRefusal(db, k) && !stoppedModelRefusal(db, k.aaguid);
  }).map((k) => k.credential_id);
}

/**
 * Why approval.device_bound may not be set to `to` now, or null (24 Dec 2026). Once it is on, a synced key approves
 * nothing and vouches for no new key, so with synced keys only nobody could approve again, nor switch it off: a company
 * with one owner would be left with an account recovery alone. So it goes on only while a key is there that may still
 * approve after it; a key whose enrolment cannot be read says nothing.
 */
export function deviceBoundSwitchRefusal(db: DB, to: string, now: Date): string | null {
  if (to !== "on" || deviceBoundOn(db)) return null;
  return keysThatMayApprove(db, now).length ? null : NO_DEVICE_BOUND_KEY.en;
}

/** Why a new key may not be enrolled under the policy, or null. */
export function enrolmentRefusal(db: DB, k: { backupEligible: boolean; aaguid: string | null }): string | null {
  if (deviceBoundOn(db) && k.backupEligible) return NOT_DEVICE_BOUND;
  const allowed = aaguidList(policyValue(db, AAGUIDS_KEY)), model = String(k.aaguid ?? "").toLowerCase();
  // Every model on the list is reported unsafe, and so is every key in use (26 Dec 2026, src/passkey/modelStatus.ts):
  // nobody can sign a change of the list, and none on it may be added, which would be a lock-out for good. Then one other
  // key that names its model may be added; it is confirmed and cools off as every new key.
  const stopped = (x: string | null) => stoppedModelRefusal(db, x) !== null;
  if (allowed.length && model && model !== ZERO_AAGUID && allowed.every(stopped)
    && (db.prepare("SELECT aaguid FROM passkeys WHERE status = 'ACTIVE'").all() as { aaguid: string | null }[]).every((x) => stopped(x.aaguid))) return null;
  if (allowed.length && !allowed.includes(model)) return `this authenticator model (AAGUID ${k.aaguid ?? "unknown"}) is not on the company's allowlist of approval keys (approval.aaguids)`;
  return null;
}
