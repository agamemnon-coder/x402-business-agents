// Agent passports with the passkey checker (src/passkey/storedSignature.ts): what a verifier outside Purser Cloud uses.
// Everything else is the core (./passportCore.ts), re-exported here; verifyPassport and checkSpend check the CFO's
// passkey assertion with storedSignature's verifier, under the passport's own tag only (rule exact: never the approval's).

import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { verifyStoredSignature } from "../passkey/storedSignature.js";
import * as core from "./passportCore.js";
import * as delegation from "./delegation.js";
import * as vc from "./vc.js";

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

// Delegation, action scopes and the VC view (20 Dec 2026; ./delegation.ts, ./vc.ts), with the same passkey checker.
export * from "./delegation.js";
export * from "./vc.js";
export * from "./did.js";

/** A sub-agent's spend against its chain (./delegation.ts checkChainSpend), the CFO's passkey checked by storedSignature. */
export function checkChainSpend(passport: unknown, chain: unknown, request: unknown, signature: unknown, o: delegation.ChainSpendContext): ReturnType<typeof delegation.checkChainSpend> {
  return delegation.checkChainSpend(passport, chain, request, signature, { ...o, cfoVerify: storedCfoVerify });
}
/** Whether an agent holds a non-money action scope (./delegation.ts checkAction), the CFO's passkey checked by storedSignature. */
export function checkAction(passport: unknown, chain: unknown, request: unknown, signature: unknown, o: delegation.ActionContext): ReturnType<typeof delegation.checkAction> {
  return delegation.checkAction(passport, chain, request, signature, { ...o, cfoVerify: storedCfoVerify });
}
/** A passport VC (./vc.ts verifyPassportVc), the CFO's passkey checked by storedSignature. */
export function verifyPassportVc(credential: unknown, o: core.PassportCheck): ReturnType<typeof vc.verifyPassportVc> {
  return vc.verifyPassportVc(credential, { ...o, cfoVerify: storedCfoVerify });
}
/** A sub-passport VC with its CFO's passport (./vc.ts verifySubPassportVc), the CFO's passkey checked by storedSignature. */
export function verifySubPassportVc(credential: unknown, passport: unknown, o: core.PassportCheck & delegation.ChainCheck): ReturnType<typeof vc.verifySubPassportVc> {
  return vc.verifySubPassportVc(credential, passport, { ...o, cfoVerify: storedCfoVerify });
}
