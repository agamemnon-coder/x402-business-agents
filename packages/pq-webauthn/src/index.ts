// @purser/pq-webauthn: verify post-quantum (ML-DSA, RFC 9964) and hybrid WebAuthn credentials as a relying party.
// Status: experimental, not independently audited (README.md).

export { fromBase64url, toBase64url, type BytesLike } from "./bytes.js";
export { decodeFirst, decodeOne, type CborValue } from "./cbor.js";
export { parseAuthenticatorData, type AttestedCredential, type AuthenticatorData, type AuthenticatorFlags } from "./authenticatorData.js";
export { challengeString, parseClientData, type ClientData } from "./clientData.js";
export {
  algName, COSE_ALG, COSE_KTY, isMlDsaAlg, isPostQuantum, ML_DSA, parseCosePublicKey, PUB_KEY_CRED_PARAMS,
  type CosePublicKey, type Es256PublicKey, type MlDsaAlg, type MlDsaName, type MlDsaParams, type MlDsaPublicKey,
} from "./cose.js";
export { PqWebAuthnError, type Refusal, type RefusalCode } from "./errors.js";
export { assertNoDowngrade, levelOf, requiredLevel, verifyHybridAssertion, type HybridMode, type HybridPolicy, type Level, type VerifiedHybrid } from "./hybrid.js";
export { loadMlDsa, setMlDsaLoader, verifySignature, type MlDsaVerifier } from "./signature.js";
export { oidBytes, spki, spkiFingerprint } from "./spki.js";
export {
  DEFAULT_ALGORITHMS, signCountOk, verifyAssertion, verifyRegistration,
  type AssertionResponse, type Expected, type RegistrationResponse, type StoredCredential, type VerifiedAssertion, type VerifiedRegistration,
} from "./verify.js";
