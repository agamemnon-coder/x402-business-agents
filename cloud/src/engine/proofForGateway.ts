// What the engine shows the bank gateway with a money call (25 December 2026): the signed terms and the passkey's
// signature, read from the company's own ledger by the hash the call carries. The gateway checks them itself, with its
// own verifier (worker/src/awxProof.ts, src/airwallex/gatewayProof.ts). Null when the ledger holds no such terms: the
// gateway then refuses the call once AWX_GATEWAY_PROOF is on there, and only writes it to its log until then.
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { GatewayRequest } from "../../../src/airwallex/gatewayRules.js";
import type { PaymentProof, ProofSignature } from "../../../src/airwallex/gatewayProof.js";
import type { DB } from "../../../src/db/open.js";

const HEX = /^[0-9a-f]{64}$/;
type Terms = Record<string, unknown>;

const termsOf = (db: DB, sha: string): { proposal_id: string; terms: Terms } | null => {
  const p = db.prepare("SELECT proposal_id, terms_json FROM proposals WHERE terms_sha256 = ? ORDER BY rowid DESC LIMIT 1").get(sha) as { proposal_id: string; terms_json: string } | undefined;
  return p ? { proposal_id: p.proposal_id, terms: JSON.parse(p.terms_json) as Terms } : null;
};

/** The approving signature over exactly this hash, by an approver's passkey. */
function signatureOver(db: DB, sha: string): ProofSignature | null {
  const s = db.prepare(`SELECT a.assertion_json, k.credential_id, k.public_key, k.rp_id, k.origin FROM passkey_assertions a JOIN passkeys k ON k.credential_id = a.credential_id
    WHERE a.terms_sha256 = ? AND a.outcome = 'APPROVED' ORDER BY a.verified_at DESC, a.rowid DESC LIMIT 1`).get(sha) as { assertion_json: string; credential_id: string; public_key: string; rp_id: string; origin: string } | undefined;
  if (!s) return null;
  const r = (JSON.parse(s.assertion_json) as AuthenticationResponseJSON).response;
  return { terms_sha256: sha, assertion: { authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature }, key: { credential_id: s.credential_id, public_key: s.public_key, rp_id: s.rp_id, origin: s.origin } };
}

/** The proof of one money call: a transfer or a conversion by its approval hash, a batch's submit by the batch at Airwallex. */
export function proofForGateway(db: DB, company: string): (r: GatewayRequest) => PaymentProof | null {
  return (r) => {
    const submit = /^\/batch_transfers\/([^/]+)\/submit$/.exec(r.path);
    const sha = submit
      ? (db.prepare("SELECT p.terms_sha256 AS sha FROM awx_batches b JOIN proposals p ON p.proposal_id = b.batch_id WHERE b.awx_batch_id = ?").get(submit[1]) as { sha: string } | undefined)?.sha
      : (r.body as { metadata?: { approval_sha256?: unknown } } | undefined)?.metadata?.approval_sha256;
    if (typeof sha !== "string" || !HEX.test(sha)) return null;
    const own = termsOf(db, sha);
    if (!own) return null;
    let signature = signatureOver(db, sha);
    if (!signature) {
      // A line of a batch is approved by the signature over its batch.
      const batches = db.prepare("SELECT p.terms_sha256 AS sha FROM batch_lines l JOIN proposals p ON p.proposal_id = l.batch_id WHERE l.proposal_id = ? AND l.terms_sha256 = ? ORDER BY p.rowid DESC").all(own.proposal_id, sha) as { sha: string }[];
      for (const b of batches) {
        const over = signatureOver(db, b.sha), batch = over && termsOf(db, b.sha);
        if (over && batch) { signature = { ...over, batch: batch.terms }; break; }
      }
    }
    return { company, terms: own.terms, ...(signature ? { signature } : {}) };
  };
}
