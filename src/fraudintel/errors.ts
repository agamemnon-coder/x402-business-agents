// Shared fraud intelligence's refusal (src/fraudintel/): a module of its own, with no import, so the ledger's money-path
// side (src/fraudintel/ledger.ts, imported by the execution guard) does not pull the suite's cryptography (X-Wing,
// @noble/post-quantum) into every bundle that pays (test/passkey-pq.test.ts: the library is loaded lazily).

export type FraudIntelErrorCode =
  | "suite_disabled" | "malformed" | "not_participant" | "tenant_mismatch" | "no_binding" | "binding_spent" | "budget"
  | "list_too_small" | "verify" | "identifier" | "not_payee" | "off" | "decrypt_failed";

/** A refusal: nothing was evaluated, stored, served or recorded as a check. Its message never carries an identifier. */
export class FraudIntelError extends Error {
  constructor(readonly code: FraudIntelErrorCode, message: string) { super(`${code}: ${message}`); this.name = "FraudIntelError"; }
}
