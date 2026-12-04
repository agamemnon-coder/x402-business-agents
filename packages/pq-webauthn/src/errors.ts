// Every refusal has a stable code (for a program) and a sentence (for a person). Parsers throw PqWebAuthnError; the
// verifiers catch it and return { ok: false, code, reason }, so a caller never has to tell an exception from a "no".

export type RefusalCode =
  | "bad-input"
  | "bad-cbor"
  | "bad-cose-key"
  | "unsupported-algorithm"
  | "unsupported-attestation"
  | "bad-authenticator-data"
  | "bad-client-data"
  | "type-mismatch"
  | "challenge-mismatch"
  | "origin-mismatch"
  | "cross-origin"
  | "rp-id-mismatch"
  | "user-not-present"
  | "user-not-verified"
  | "credential-id-mismatch"
  | "sign-count-regressed"
  | "bad-signature"
  | "pq-library-missing"
  | "unknown-credential"
  | "duplicate-credential"
  | "hybrid-leg-missing"
  | "downgrade-refused";

export class PqWebAuthnError extends Error {
  override readonly name = "PqWebAuthnError";
  constructor(readonly code: RefusalCode, message: string) {
    super(message);
  }
}

/** A verifier's "no": the code and why. */
export interface Refusal { ok: false; code: RefusalCode; reason: string }

export const refuse = (code: RefusalCode, reason: string): Refusal => ({ ok: false, code, reason });

/** The refusal an exception stands for: a PqWebAuthnError keeps its code; anything else is bad input. */
export function refusalOf(e: unknown): Refusal {
  if (e instanceof PqWebAuthnError) return refuse(e.code, e.message);
  return refuse("bad-input", e instanceof Error ? e.message : String(e));
}
