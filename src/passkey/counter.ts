// A signature counts once, decided by the write (24 Dec 2026). A passkey's signature is verified before the deciding
// transaction (the verifier answers asynchronously), so what it was verified against may have changed by then: the key
// revoked, or its counter moved by another signature. So the first statement inside the transaction is a compare-and-set,
// and the rows it changed decide. The rule is the verifier's own: the counter goes up, or stays 0 for an authenticator
// that never counts (iCloud Keychain's passkeys).

import type { DB } from "../db/open.js";
import type { FailureCode } from "./failures.js";

/** Moves the key's counter to `counter` if the key is still active and the counter still goes up; or why it does not. */
export function takeCounter(db: DB, table: "passkeys" | "security_keys" | "pq_legs", credentialId: string, counter: number): { code: FailureCode; reason: string } | null {
  const moved = db.prepare(`UPDATE ${table} SET counter = ? WHERE credential_id = ? AND status = 'ACTIVE' AND (counter < ? OR (counter = 0 AND ? = 0))`).run(counter, credentialId, counter, counter);
  if (moved.changes === 1) return null;
  const now = db.prepare(`SELECT status, counter FROM ${table} WHERE credential_id = ?`).get(credentialId) as { status: string; counter: number } | undefined;
  return now?.status === "ACTIVE" ? { code: "bad_signature", reason: `Response counter value ${counter} was lower than expected ${now.counter}` } : { code: "revoked_passkey", reason: "this passkey was revoked" };
}
