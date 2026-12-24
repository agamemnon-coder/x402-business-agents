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

/**
 * Why approval.device_bound may not be set to `to` now, or null (24 Dec 2026). Once it is on, a synced key approves
 * nothing and vouches for no new key, so with synced keys only nobody could approve again, nor switch it off: a company
 * with one owner would be left with an account recovery alone. So it goes on only while an active approval key says it
 * stays on its device; a key whose enrolment cannot be read says nothing.
 */
export function deviceBoundSwitchRefusal(db: DB, to: string): string | null {
  if (to !== "on" || deviceBoundOn(db)) return null;
  const active = db.prepare("SELECT * FROM passkeys WHERE status = 'ACTIVE'").all() as PasskeyRow[];
  return active.some((k) => enrolledAsSynced(k.registration_json) === false && !onceSignedAsSynced(db, k.credential_id) && !sealRefusal(db, k)) ? null : NO_DEVICE_BOUND_KEY.en;
}

/** Why a new key may not be enrolled under the policy, or null. */
export function enrolmentRefusal(db: DB, k: { backupEligible: boolean; aaguid: string | null }): string | null {
  if (deviceBoundOn(db) && k.backupEligible) return NOT_DEVICE_BOUND;
  const allowed = aaguidList(policyValue(db, AAGUIDS_KEY));
  if (allowed.length && !allowed.includes(String(k.aaguid ?? "").toLowerCase())) return `this authenticator model (AAGUID ${k.aaguid ?? "unknown"}) is not on the company's allowlist of approval keys (approval.aaguids)`;
  return null;
}
