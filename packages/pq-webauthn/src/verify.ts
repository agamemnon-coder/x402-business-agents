// The two ceremonies a relying party checks, for ES256 and ML-DSA keys alike:
//   verifyRegistration: navigator.credentials.create()'s answer, attestation "none" only, into a stored credential.
//   verifyAssertion:    navigator.credentials.get()'s answer against a stored credential.
// Each returns { ok: true, ... } or { ok: false, code, reason }; neither throws on bad input.

import { parseAuthenticatorData, type AuthenticatorData } from "./authenticatorData.js";
import { bytes, concat, equalBytes, sha256, toBase64url, type BytesLike } from "./bytes.js";
import { decodeOne } from "./cbor.js";
import { checkClientData, parseClientData } from "./clientData.js";
import { algName, isMlDsaAlg, parseCosePublicKey, type CosePublicKey } from "./cose.js";
import { PqWebAuthnError, refusalOf, refuse, type Refusal } from "./errors.js";
import { verifySignature } from "./signature.js";
import { spkiFingerprint } from "./spki.js";

/** What every ceremony is checked against. */
export interface Expected {
  /** The challenge issued for this ceremony (bytes, or the base64url string sent to the browser). */
  challenge: BytesLike;
  /** The allowed origin(s), e.g. "https://example.com". */
  origin: string | readonly string[];
  /** The relying party id, e.g. "example.com". */
  rpId: string;
  /** Require the UV flag (default true: a passkey that approves something should know who is holding it). */
  requireUserVerification?: boolean;
  /** Accept a ceremony in a cross-origin iframe (default false). */
  allowCrossOrigin?: boolean;
}

/** A credential as the relying party stores it. */
export interface StoredCredential {
  /** The credential id, base64url. */
  id: string;
  /** Its COSE public key (bytes or base64url), as verifyRegistration returned it. */
  publicKey: BytesLike;
  /** The last signature counter seen (0 if the authenticator keeps none). */
  signCount: number;
}

/** navigator.credentials.get()'s answer, as the page serialises it (base64url strings) or as bytes. */
export interface AssertionResponse {
  id: string;
  response: { clientDataJSON: BytesLike; authenticatorData: BytesLike; signature: BytesLike; userHandle?: BytesLike | null };
}

/** navigator.credentials.create()'s answer. */
export interface RegistrationResponse {
  id: string;
  response: { clientDataJSON: BytesLike; attestationObject: BytesLike };
}

export interface VerifiedAssertion {
  ok: true;
  credentialId: string;
  alg: number;
  algorithm: string;
  postQuantum: boolean;
  /** Store this as the credential's signCount. */
  newSignCount: number;
  userVerified: boolean;
  backupEligible: boolean;
  backedUp: boolean;
}

export interface VerifiedRegistration {
  ok: true;
  /** Store these three (signCount as the credential's starting counter). */
  credential: StoredCredential & { publicKey: Uint8Array };
  alg: number;
  algorithm: string;
  postQuantum: boolean;
  /** SHA-256 of the key's SubjectPublicKeyInfo (RFC 9881 for ML-DSA), hex: compare it with what the device shows. */
  fingerprint: string;
  aaguid: string;
  userVerified: boolean;
  backupEligible: boolean;
  backedUp: boolean;
}

/** The algorithms a new credential may have by default: ML-DSA-65, -87, -44 and ES256. */
export const DEFAULT_ALGORITHMS: readonly number[] = [-49, -50, -48, -7];

async function checkCommon(authData: AuthenticatorData, clientDataJSON: Uint8Array, type: "webauthn.get" | "webauthn.create", e: Expected): Promise<void> {
  checkClientData(parseClientData(clientDataJSON), { type, challenge: e.challenge, origin: e.origin, allowCrossOrigin: e.allowCrossOrigin });
  if (!equalBytes(authData.rpIdHash, await sha256(e.rpId))) throw new PqWebAuthnError("rp-id-mismatch", `the authenticator signed for another RP id, not ${e.rpId}`);
  if (!authData.flags.up) throw new PqWebAuthnError("user-not-present", "the user-present flag (UP) is not set");
  if (e.requireUserVerification !== false && !authData.flags.uv) throw new PqWebAuthnError("user-not-verified", "user verification (UV) was required and the authenticator did not perform it");
}

/** Checks a registration (attestation "none" only) and returns the credential to store. */
export async function verifyRegistration(r: RegistrationResponse, e: Expected & { algorithms?: readonly number[] }): Promise<VerifiedRegistration | Refusal> {
  try {
    const att = decodeOne(bytes(r.response.attestationObject, "attestationObject"));
    if (!(att instanceof Map)) throw new PqWebAuthnError("bad-input", "attestationObject is not a CBOR map");
    const fmt = att.get("fmt"), attStmt = att.get("attStmt"), raw = att.get("authData");
    if (fmt !== "none") throw new PqWebAuthnError("unsupported-attestation", `attestation "none" only, not ${JSON.stringify(fmt)}`);
    if (!(attStmt instanceof Map) || attStmt.size !== 0) throw new PqWebAuthnError("unsupported-attestation", "attestation \"none\" has an empty attStmt");
    if (!(raw instanceof Uint8Array)) throw new PqWebAuthnError("bad-input", "attestationObject has no authData bytes");
    const authData = parseAuthenticatorData(raw);
    await checkCommon(authData, bytes(r.response.clientDataJSON, "clientDataJSON"), "webauthn.create", e);
    const cred = authData.attested;
    if (!authData.flags.at || !cred) throw new PqWebAuthnError("bad-authenticator-data", "a registration's authenticatorData has no attested credential (AT)");
    const id = toBase64url(cred.credentialId);
    if (id !== r.id) throw new PqWebAuthnError("credential-id-mismatch", "the response's id is not the attested credential id");
    const key = parseCosePublicKey(cred.publicKey);
    if (!(e.algorithms ?? DEFAULT_ALGORITHMS).includes(key.alg)) throw new PqWebAuthnError("unsupported-algorithm", `${algName(key.alg)} is not among the algorithms this relying party accepts`);
    return {
      ok: true,
      credential: { id, publicKey: cred.publicKey, signCount: authData.signCount },
      alg: key.alg, algorithm: algName(key.alg), postQuantum: isMlDsaAlg(key.alg),
      fingerprint: await spkiFingerprint(key),
      aaguid: toBase64url(cred.aaguid),
      userVerified: authData.flags.uv, backupEligible: authData.flags.be, backedUp: authData.flags.bs,
    };
  } catch (err) {
    return refusalOf(err);
  }
}

/** The counter rule (WebAuthn section 7.2 step 22): it only moves forward, unless both are 0 (no counter kept). */
export function signCountOk(stored: number, received: number): boolean {
  return (stored === 0 && received === 0) || received > stored;
}

/** Checks an assertion against the stored credential: the ceremony, the counter and the signature. */
export async function verifyAssertion(r: AssertionResponse, credential: StoredCredential, e: Expected): Promise<VerifiedAssertion | Refusal> {
  try {
    if (r.id !== credential.id) throw new PqWebAuthnError("credential-id-mismatch", "the assertion is for another credential");
    const key: CosePublicKey = parseCosePublicKey(credential.publicKey);
    const authRaw = bytes(r.response.authenticatorData, "authenticatorData");
    const clientDataJSON = bytes(r.response.clientDataJSON, "clientDataJSON");
    const authData = parseAuthenticatorData(authRaw);
    if (authData.flags.at) throw new PqWebAuthnError("bad-authenticator-data", "an assertion's authenticatorData carries attested credential data");
    await checkCommon(authData, clientDataJSON, "webauthn.get", e);
    if (!signCountOk(credential.signCount, authData.signCount)) {
      throw new PqWebAuthnError("sign-count-regressed", `the signature counter went from ${credential.signCount} to ${authData.signCount}: the credential may be cloned`);
    }
    const signed = concat(authRaw, await sha256(clientDataJSON));
    if (!(await verifySignature(key, signed, bytes(r.response.signature, "signature")))) {
      return refuse("bad-signature", `the ${algName(key.alg)} signature does not verify over authenticatorData and the client data hash`);
    }
    return {
      ok: true, credentialId: credential.id, alg: key.alg, algorithm: algName(key.alg), postQuantum: key.kty === "AKP",
      newSignCount: authData.signCount, userVerified: authData.flags.uv, backupEligible: authData.flags.be, backedUp: authData.flags.bs,
    };
  } catch (err) {
    return refusalOf(err);
  }
}
