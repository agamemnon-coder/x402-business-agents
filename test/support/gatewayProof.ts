// What the gateway tests share: signed terms, the call that pays them, and a memory over a database of its own.
import { DatabaseSync } from "node:sqlite";
import type { PaymentProof } from "../../src/airwallex/gatewayProof.js";
import { termsHash, type Terms } from "../../src/lib/terms.js";
import { challengeFor } from "../../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import type { Sql } from "../../worker/src/awxProof.js";
import { cosePublicKeyOf, TEST_ORIGIN, TEST_RP } from "./signedApproval.js";

export const COMPANY = "t_northwind";
/** The nth bill's terms: its own request_id, so two of them are two payments. */
export const bill = (n = 1, over: Record<string, unknown> = {}): Terms => ({
  schema: "kit11.approval-terms/v1", proposal_id: `P-${String(n).padStart(4, "0")}`, kind: "supplier_payment", expires_at: "2026-12-25T12:00:00Z", invoice_no: `BTX-2026-${n}`, vendor: "Bergtex Textil GmbH",
  amount: "4850.00", currency: "EUR", method: "LOCAL", beneficiary_id: "ben_bergtex", reference: `BTX-2026-${n}`, reason: "goods_purchased", transfer_request_id: `11111111-1111-5111-8111-${String(n).padStart(12, "0")}`, conversion: null, ...over,
}) as unknown as Terms;
export const transfer = (t: Terms, over: Record<string, unknown> = {}) => ({ method: "POST" as const, path: "/transfers/create", body: {
  request_id: t.transfer_request_id, beneficiary_id: t.beneficiary_id, transfer_amount: t.amount, transfer_currency: t.currency, source_currency: t.currency, transfer_method: t.method,
  reference: t.reference, reason: t.reason, metadata: { approval_sha256: termsHash(t) }, ...over } });
export function signedProof(t: Terms, by = new FakeAuthenticator(), company = COMPANY, site = { rp: TEST_RP, origin: TEST_ORIGIN }): PaymentProof {
  const sha = termsHash(t), r = by.sign({ challenge: challengeFor(sha), origin: site.origin, rpId: site.rp, counter: 1 }).response;
  return { company, terms: t, signature: { terms_sha256: sha, assertion: { authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature },
    key: { credential_id: by.credentialId, public_key: cosePublicKeyOf(by), rp_id: site.rp, origin: site.origin } } };
}
/** A Durable Object's SQLite, over node's. */
export function sqlOf(db = new DatabaseSync(":memory:")): Sql {
  return { exec: (q, ...a) => {
    const s = db.prepare(q), p = a as string[];
    if (/^\s*(SELECT|WITH)/i.test(q)) return { toArray: () => s.all(...p) as Record<string, unknown>[] };
    s.run(...p);
    return { toArray: () => [] };
  } };
}
