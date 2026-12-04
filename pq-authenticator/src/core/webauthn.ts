// The authenticator's bytes, as WebAuthn Level 3 and CTAP 2.1 lay them out, for an ML-DSA key (RFC 9964):
//
//   authenticatorData = rpIdHash (32, SHA-256 of the RP ID) ‖ flags (1) ‖ signCount (4, big-endian)
//                       [‖ attestedCredentialData: aaguid (16) ‖ credentialIdLength (2) ‖ credentialId ‖ COSE key]
//                       [‖ extensions (CBOR map)]
//   flags: UP 0x01, UV 0x04, BE 0x08, BS 0x10, AT 0x40, ED 0x80. This authenticator sets UP and UV (only after the person
//   unlocked the key), AT at creation, ED for its one extension, and never BE or BS: the key never leaves this profile.
//   COSE key (RFC 9964): { 1 (kty): 7 (AKP), 3 (alg): -50 or -49, -1 (pub): the FIPS 204 public key }, no priv.
//   attestationObject (attestation "none", WebAuthn section 8.7) = { "fmt": "none", "attStmt": {}, "authData": ... }.
//   An assertion's signature = ML-DSA.Sign(sk, authenticatorData ‖ SHA-256(clientDataJSON)), pure ML-DSA with the empty
//   context (RFC 9964 section 5; FIPS 204 Algorithm 2), as @noble/post-quantum signs by default.
//
// Which ML-DSA: the highest the relying party offers (ML-DSA-87, -50, when it is offered; else ML-DSA-65, -49), as
// crypto-agility guidance has it (use the highest level each application supports). Purser offers -49 first today.
//
// The one authenticator extension, "purser-uv", says in the signed bytes how the person was verified: "prf" (their
// platform passkey's PRF output unwrapped the key), "pin" (a local PIN did) or "tpm" (the native PQ key host's
// TPM-enforced PIN released a TPM-sealed key: ./keyHost.ts), so the server can refuse the weaker one.
// This authenticator is also the WebAuthn client for its own requests: it writes clientDataJSON itself, with the origin
// the browser reported for the tab (never one the page names), crossOrigin false (top frame only).

import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { b64u, concat, sha256, u16be, u32be, utf8, wipe } from "./bytes.js";
import { cbor, type Cbor } from "./cbor.js";

/** The Purser PQ Authenticator's AAGUID (src/passkey/pqLeg.ts PQ_AUTHENTICATOR_AAGUID names it on the server). */
export const AAGUID = "8f5c3a61-4d2e-4b7a-9c3e-2a6d5f1b0e47";
export const ALG_ML_DSA_65 = -49;
export const ALG_ML_DSA_87 = -50;
export type MlDsaAlg = -49 | -50;
export const FLAG = { UP: 0x01, UV: 0x04, BE: 0x08, BS: 0x10, AT: 0x40, ED: 0x80 } as const;
export const UV_EXTENSION = "purser-uv";
export type UvMethod = "prf" | "pin" | "tpm";

const fromHex = (h: string) => Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16));
/** Per algorithm: the library, the FIPS 204 sizes, and the RFC 9881 SPKI head (the NIST OID, no parameters, the BIT STRING). */
export const ML_DSA = {
  [-49]: { name: "ML-DSA-65", lib: ml_dsa65, publicKey: 1952, signature: 3309, spkiHead: fromHex("308207b2300b0609608648016503040312038207a100") },
  [-50]: { name: "ML-DSA-87", lib: ml_dsa87, publicKey: 2592, signature: 4627, spkiHead: fromHex("30820a32300b060960864801650304031303820a2100") },
} as const;

/** The algorithm to make: ML-DSA-87 when the relying party offers it, else ML-DSA-65 when offered, else none. */
export function chooseAlg(params: unknown): MlDsaAlg | null {
  const offered = new Set(Array.isArray(params) ? params.filter((p) => p && typeof p === "object" && (p as { type?: unknown }).type === "public-key").map((p) => (p as { alg?: unknown }).alg) : []);
  return offered.has(ALG_ML_DSA_87) ? ALG_ML_DSA_87 : offered.has(ALG_ML_DSA_65) ? ALG_ML_DSA_65 : null;
}

export const aaguidBytes = (aaguid: string = AAGUID): Uint8Array => fromHex(aaguid.replace(/-/g, ""));
export const spkiOf = (alg: MlDsaAlg, publicKey: Uint8Array): Uint8Array => concat(ML_DSA[alg].spkiHead, publicKey);

export function coseKey(alg: MlDsaAlg, publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== ML_DSA[alg].publicKey) throw new Error(`an ${ML_DSA[alg].name} public key is ${ML_DSA[alg].publicKey} bytes`);
  return cbor(new Map<number, number | Uint8Array>([[1, 7], [3, alg], [-1, publicKey]]));
}

export async function authenticatorData(a: { rpId: string; flags: number; signCount: number; attested?: { alg: MlDsaAlg; credentialId: Uint8Array; publicKey: Uint8Array; aaguid?: string }; uv?: UvMethod }): Promise<Uint8Array> {
  let flags = a.flags | (a.attested ? FLAG.AT : 0) | (a.uv ? FLAG.ED : 0);
  flags &= ~(FLAG.BE | FLAG.BS);
  const parts = [await sha256(utf8(a.rpId)), Uint8Array.of(flags), u32be(a.signCount)];
  if (a.attested) parts.push(aaguidBytes(a.attested.aaguid), u16be(a.attested.credentialId.length), a.attested.credentialId, coseKey(a.attested.alg, a.attested.publicKey));
  if (a.uv) parts.push(cbor(new Map([[UV_EXTENSION, a.uv]])));
  return concat(...parts);
}

export const attestationObjectNone = (authData: Uint8Array): Uint8Array =>
  cbor(new Map<string, Cbor>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));

/** The client data, in the member order browsers write it. */
export const clientDataJSON = (type: "webauthn.create" | "webauthn.get", challenge: Uint8Array, origin: string): Uint8Array =>
  utf8(JSON.stringify({ type, challenge: b64u(challenge), origin, crossOrigin: false }));

export interface Made { alg: MlDsaAlg; credentialId: Uint8Array; publicKey: Uint8Array; spki: Uint8Array; authenticatorData: Uint8Array; attestationObject: Uint8Array; clientDataJSON: Uint8Array }

/** The registration of a public key made elsewhere (here, or by the native key host): attestation "none". */
export async function registration(a: { alg: MlDsaAlg; publicKey: Uint8Array; credentialId: Uint8Array; rpId: string; origin: string; challenge: Uint8Array; uv: UvMethod; aaguid?: string }): Promise<Made> {
  const authData = await authenticatorData({ rpId: a.rpId, flags: FLAG.UP | FLAG.UV, signCount: 0, attested: { alg: a.alg, credentialId: a.credentialId, publicKey: a.publicKey, ...(a.aaguid ? { aaguid: a.aaguid } : {}) }, uv: a.uv });
  return { alg: a.alg, credentialId: a.credentialId, publicKey: a.publicKey, spki: spkiOf(a.alg, a.publicKey), authenticatorData: authData, attestationObject: attestationObjectNone(authData), clientDataJSON: clientDataJSON("webauthn.create", a.challenge, a.origin) };
}

/**
 * makeCredential in software: the key pair from `seed` (32 bytes, FIPS 204 KeyGen; the caller keeps the seed only
 * wrapped), user presence and verification already done by the caller (`uv`). The secret key is wiped.
 */
export async function makeCredential(a: { alg: MlDsaAlg; seed: Uint8Array; credentialId: Uint8Array; rpId: string; origin: string; challenge: Uint8Array; uv: UvMethod }): Promise<Made> {
  if (a.seed.length !== 32) throw new Error("an ML-DSA seed is 32 bytes");
  const { publicKey, secretKey } = ML_DSA[a.alg].lib.keygen(a.seed);
  wipe(secretKey);
  return registration({ alg: a.alg, publicKey, credentialId: a.credentialId, rpId: a.rpId, origin: a.origin, challenge: a.challenge, uv: a.uv });
}

export interface Asserted { authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signature: Uint8Array }

/** What an assertion signs: the authenticator data, the client data, and the message authenticatorData ‖ SHA-256(clientDataJSON). */
export async function assertionInput(a: { rpId: string; origin: string; challenge: Uint8Array; signCount: number; uv: UvMethod }): Promise<{ authenticatorData: Uint8Array; clientDataJSON: Uint8Array; message: Uint8Array }> {
  const authData = await authenticatorData({ rpId: a.rpId, flags: FLAG.UP | FLAG.UV, signCount: a.signCount, uv: a.uv });
  const cd = clientDataJSON("webauthn.get", a.challenge, a.origin);
  return { authenticatorData: authData, clientDataJSON: cd, message: concat(authData, await sha256(cd)) };
}

/** getAssertion in software: pure ML-DSA over authenticatorData ‖ SHA-256(clientDataJSON). The expanded secret key is wiped after. */
export async function getAssertion(a: { alg: MlDsaAlg; seed: Uint8Array; rpId: string; origin: string; challenge: Uint8Array; signCount: number; uv: UvMethod }): Promise<Asserted> {
  const input = await assertionInput(a);
  const { secretKey } = ML_DSA[a.alg].lib.keygen(a.seed);
  try {
    return { authenticatorData: input.authenticatorData, clientDataJSON: input.clientDataJSON, signature: ML_DSA[a.alg].lib.sign(input.message, secretKey) };
  } finally {
    wipe(secretKey);
  }
}

/** A signature checked before it leaves (the native host's included). */
export const verifies = (alg: MlDsaAlg, signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean => {
  try { return ML_DSA[alg].lib.verify(signature, message, publicKey); } catch { return false; }
};
