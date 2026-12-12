// Agent passports with the passkey checker (src/passkey/storedSignature.ts): what a verifier outside Purser Cloud uses.
// Everything else is the core (./passportCore.ts), re-exported here; verifyPassport and checkSpend check the CFO's
// passkey assertion with storedSignature's verifier, under the passport's own tag only (rule exact: never the approval's).

import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { verifyStoredSignature } from "../passkey/storedSignature.js";
import * as core from "./passportCore.js";

export * from "./passportCore.js";

/** The CFO's assertion over the passport challenge, by this pinned passkey, with storedSignature's checks (rp, origin, SPC refused). */
export const storedCfoVerify: core.CfoVerify = (assertion, sha, key, challenge) => {
  const v = verifyStoredSignature(assertion as AuthenticationResponseJSON, sha, key, { exact: challenge });
  return v.ok ? { ok: true } : { ok: false, reason: v.reason };
};

/** A passport, checked against what the verifier trusts (./passportCore.ts verifyPassport), the CFO's passkey by storedSignature. */
export function verifyPassport(input: unknown, o: core.PassportCheck): ReturnType<typeof core.verifyPassport> {
  return core.verifyPassport(input, { ...o, cfoVerify: storedCfoVerify });
}

/** A spend request against its passport (./passportCore.ts checkSpend), the CFO's passkey checked by storedSignature. */
export function checkSpend(passport: unknown, request: unknown, signature: unknown, o: core.SpendContext): ReturnType<typeof core.checkSpend> {
  return core.checkSpend(passport, request, signature, { ...o, cfoVerify: storedCfoVerify });
}
