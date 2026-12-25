// What someone who can write a ledger's file, and holds no key of the company, can put in it: an approval nobody gave.
// Every hash and signature in it is right; only the approver is nobody's. Shared by the tests of the papers Purser signs
// about a payment (test/payment-dossier.test.ts, test/dispute-evidence.test.ts).
import { createHash } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import type { DB } from "../../src/db/open.js";
import { assertionSha256, challengeFor } from "../../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { cosePublicKeyOf, TEST_ORIGIN, TEST_RP } from "./signedApproval.js";

/** Writes as of `now`. */
export function forger(now: Date) {
  /** An audit row by someone who can write the ledger's file and holds no key: hashed right, unknown to Purser's code. */
  function forgeRow(own: DB, id: string, event: string, payload: Record<string, unknown>): void {
    const last = own.prepare("SELECT seq, row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; row_hash: string };
    const row = { seq: last.seq + 1, ts: now.toISOString(), actor: "human", event, subject: id, payload_json: JSON.stringify(payload), prev_hash: last.row_hash };
    const row_hash = createHash("sha256").update(row.prev_hash + jcs({ seq: row.seq, ts: row.ts, actor: row.actor, event, subject: id, payload } as Json)).digest("hex");
    own.prepare("INSERT INTO audit_log (seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (@seq, @ts, @actor, @event, @subject, @payload_json, @prev_hash, @row_hash)").run({ ...row, row_hash });
  }
  /** An approval's row by `method`, with nothing behind it. */
  const forgeApproval = (own: DB, id: string, sha: string, method: string) =>
    own.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, note, created_at) VALUES (?, 'APPROVED', ?, 'The CFO', ?, ?, NULL, ?)").run(id, sha, method, sha.slice(0, 8), now.toISOString());
  /** A passkey of someone's own written straight into the ledger's file as `label`'s, with its genuine signature over the payment; answers its id. */
  function plantSignature(own: DB, id: string, sha: string, label = "max"): string {
    const eve = new FakeAuthenticator();
    own.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES (?, ?, 0, NULL, ?, ?, ?, NULL, '{}', ?, 'ACTIVE')")
      .run(eve.credentialId, cosePublicKeyOf(eve), TEST_RP, TEST_ORIGIN, label, new Date(now.getTime() - 86_400_000).toISOString());
    const response = eve.sign({ challenge: challengeFor(sha), origin: TEST_ORIGIN, rpId: TEST_RP, counter: 1 });
    own.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, 1, 'APPROVED', ?)")
      .run(assertionSha256(response), id, eve.credentialId, sha, JSON.stringify(response), now.toISOString());
    return eve.credentialId;
  }
  /** The same, and all the rows an approval has. */
  function forgePasskeyApproval(own: DB, id: string, sha: string): void {
    plantSignature(own, id, sha);
    forgeApproval(own, id, sha, "passkey");
    own.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
    forgeRow(own, id, "proposal.approved", { terms_sha256: sha });
  }

  return { forgeRow, forgeApproval, plantSignature, forgePasskeyApproval };
}
