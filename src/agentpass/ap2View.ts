// An agent passport in Google AP2's terms (12 Dec 2026). A file of its own: Purser Cloud's Worker imports it, so it loads
// nothing but the passport's type (no passkey checker; test/cloud-engine-bundle.test.ts).

import type { Passport } from "./passportCore.js";

/**
 * Google's Agent Payments Protocol (AP2 v0.2) has open mandates: constraints and the agent's key (cnf), authorized by the
 * user, for payments the agent makes without the user present. An agent passport is that (docs/security/agent-attestation.md,
 * the mapping table): the CFO's limits as the constraints, the agent's composite key as cnf, the CFO's passkey assertion
 * as the user's authorization, the passport's window as iat and exp. This is Purser's view in AP2's terms, for a converter
 * or a verifier to read; it is not AP2's wire format (no SD-JWT VC). The constraint names are Purser's own.
 */
export function ap2OpenMandateView(p: Passport) {
  const b = p.body, m = b.mandate;
  return {
    ap2: "0.2",
    mode: "human_not_present",
    mandate: "open",
    issuer: { company: b.company.name, key_id: b.company.key.key_id },
    cnf: { scheme: b.agent.key.scheme, key_id: b.agent.key.key_id, ed25519: b.agent.key.ed25519, ml_dsa_65: b.agent.key.ml_dsa_65 },
    constraints: {
      currency: m.currency, per_payment_minor: m.per_payment_cents, per_day_minor: m.per_day_cents, per_month_minor: m.per_month_cents,
      ...(m.payees_sha256 ? { payees_sha256: m.payees_sha256 } : {}), ...(m.categories ? { categories: m.categories } : {}),
      above_constraints: "the CFO signs SHA-256(\"purser/approve/v1\" || request_sha256) with a passkey, and a second person too",
    },
    user_authorization: { kind: "passkey", credential_id: b.cfo.credential_id, signs: "SHA-256(\"purser/agent-passport/v1\" || passport_sha256)" },
    iat: m.valid_from,
    exp: m.valid_until,
    receipts: "the paying company's agent receipt per spend (purser.agent-receipt/v1)",
  };
}

