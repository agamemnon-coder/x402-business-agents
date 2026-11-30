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

import type { DB } from "../db/open.js";
import { aaguidList } from "./deviceBoundWords.js";
import { policyValue } from "./rules.js";

export const DEVICE_BOUND_KEY = "approval.device_bound";
export const AAGUIDS_KEY = "approval.aaguids";
/** The words of a refusal of a backup-eligible key. */
export const NOT_DEVICE_BOUND = "this passkey is backup eligible (a synced passkey that can be restored on another device), and this company requires device-bound approval keys (approval.device_bound)";

/** Whether the company requires device-bound approval keys. */
export function deviceBoundOn(db: DB): boolean {
  return policyValue(db, DEVICE_BOUND_KEY) === "on";
}

/** Why a new key may not be enrolled under the policy, or null. */
export function enrolmentRefusal(db: DB, k: { backupEligible: boolean; aaguid: string | null }): string | null {
  if (deviceBoundOn(db) && k.backupEligible) return NOT_DEVICE_BOUND;
  const allowed = aaguidList(policyValue(db, AAGUIDS_KEY));
  if (allowed.length && !allowed.includes(String(k.aaguid ?? "").toLowerCase())) return `this authenticator model (AAGUID ${k.aaguid ?? "unknown"}) is not on the company's allowlist of approval keys (approval.aaguids)`;
  return null;
}
