// The refusal of shared fraud intelligence (./suite.ts). On its own, with no imports, so that the payment path's hold
// (./ledger.ts, read by src/policy/approvals.ts) can name it without loading the suite's post-quantum transport: the
// passkey code and Purser Cloud's engine load @noble/post-quantum only by a dynamic import (test/passkey-pq.test.ts).

export type FraudIntelErrorCode =
  | "suite_disabled" | "malformed" | "not_participant" | "tenant_mismatch" | "no_binding" | "binding_spent" | "budget"
  | "list_too_small" | "verify" | "identifier" | "not_payee" | "off" | "decrypt_failed";

/** A refusal: nothing was evaluated, stored, served or recorded as a check. Its message never carries an identifier. */
export class FraudIntelError extends Error {
  constructor(readonly code: FraudIntelErrorCode, message: string) { super(`${code}: ${message}`); this.name = "FraudIntelError"; }
}
