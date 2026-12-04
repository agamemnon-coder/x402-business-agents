// The one suite of shared fraud intelligence, and the one way to ask whether it may run (docs/security/fraud-intel.md):
//
//   purser.fraudintel/voprf-ristretto255-sha512+x-wing-hpke/v1
//     the PRF        RFC 9497 VOPRF, ristretto255-SHA512 (./voprf.ts)          CLASSICAL: discrete log in ristretto255
//     the transport  RFC 9180 HPKE base mode, X-Wing (ML-KEM-768 + X25519), HKDF-SHA256, AES-256-GCM (./transport.ts):
//                    post-quantum in transit while ML-KEM-768 OR X25519 holds
//     the tags       HKDF-SHA256 of the PRF output; a category sealed under AES-256-GCM with a key from the same output
//
// requireSuite asks the crypto-agility switch (src/config/cryptoAgility.ts, kind psi-suite) and, for the transport, the
// post-quantum encryption suite it rides on (pq-encryption-suite, X-Wing) at EVERY use, by the client, the evaluator
// and the store alike: either taken off the list, or a malformed override, refuses everything, fail closed, naming the
// switch. Nothing is evaluated, contributed, served or checked; a payment the company asked to have checked then has no
// check on record and goes to the CFO (src/fraudintel/ledger.ts fraudIntelHold).

import { cryptoRefusal } from "../config/cryptoAgility.js";
import { PqEncError, resolveSuite, SUITE_X_WING } from "../crypto/pqenc/suites.js";

export const PSI_SUITE = "purser.fraudintel/voprf-ristretto255-sha512+x-wing-hpke/v1";

export type FraudIntelErrorCode =
  | "suite_disabled" | "malformed" | "not_participant" | "tenant_mismatch" | "no_binding" | "binding_spent" | "budget"
  | "list_too_small" | "verify" | "identifier" | "not_payee" | "off" | "decrypt_failed";

/** A refusal: nothing was evaluated, stored, served or recorded as a check. Its message never carries an identifier. */
export class FraudIntelError extends Error {
  constructor(readonly code: FraudIntelErrorCode, message: string) { super(`${code}: ${message}`); this.name = "FraudIntelError"; }
}

/** Throws (suite_disabled) unless the suite and the X-Wing transport it rides on are both on the switch now. */
export function requireSuite(): void {
  const off = cryptoRefusal("psi-suite", PSI_SUITE);
  if (off) throw new FraudIntelError("suite_disabled", off);
  try { resolveSuite(SUITE_X_WING); } catch (e) {
    throw new FraudIntelError("suite_disabled", `the transport of ${PSI_SUITE} rides on ${SUITE_X_WING}: ${e instanceof PqEncError ? e.message : String(e)}`);
  }
}
