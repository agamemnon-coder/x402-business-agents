// The host side of a Purser Key approval: one press, two signatures (ES256 and ML-DSA-65/87) over the same challenge,
// bound to each other on the device (hardware/purser-key/firmware, purser-key-core approval::pair_sha256). Both or
// nothing: each leg's signed authenticator data carries the extension "purser-pair",
//
//   SHA-256("purser.key-pair/v1" || 0x00 || clientDataHash || SHA-256(ES256 credential id) || SHA-256(ML-DSA credential id)
//           || ES256 signCount || ML-DSA signCount)            (the counters as 4 bytes big-endian)
//
// so a leg names the other leg it was made with: it cannot be paired with a leg of another approval, another device or
// another key. This verifier accepts the two legs only together, over the client data of exactly these terms'
// challenge, SHA-256("purser/approve/v1" || terms_sha256), each with its own credential's key, and each counter above
// the last one stored for that credential (the device keeps one counter per credential and stores it before use).
//
// It also checks the attestation the device gives a new credential: "none" (the default) or "packed" self
// attestation for ES256 (the new key signs authenticatorData || clientDataHash; no certificate, so nothing about which
// device made it). Every input is untrusted: parsed with zod first, refused with a reason, never thrown at the caller.
// Test money only.
import { createHash, createPublicKey, timingSafeEqual, verify as nodeVerify } from "node:crypto";
import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { decodeAttestationObject, isoCBOR, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import { z } from "zod";
import { challengeFor } from "./storedSignature.js";

/** The tag of the pair hash (purser-key-core approval::PAIR_TAG). */
export const PAIR_TAG = "purser.key-pair/v1";
/** The authenticator extension that carries it (purser-key-core webauthn::PAIR_EXTENSION). */
export const PAIR_EXTENSION = "purser-pair";
/** COSE algorithms of the two legs. */
export const ES256 = -7;
export const ML_DSA_65 = -49;
export const ML_DSA_87 = -50;

const b64u = z.string().min(1).max(16_384).regex(/^[A-Za-z0-9_-]+$/, "base64url");
const Leg = z.object({ id: b64u, clientDataJSON: b64u, authenticatorData: b64u, signature: b64u }).strict();
/** One approval from a Purser Key: both legs, each as a browser hands an assertion to a page. */
export const PairedApproval = z.object({ classical: Leg, pq: Leg }).strict();
export type PairedApproval = z.infer<typeof PairedApproval>;

const ClientData = z.object({
  type: z.string(),
  challenge: z.string(),
  origin: z.string(),
  crossOrigin: z.boolean().optional(),
}).passthrough();

/** The two credentials of one person on one Purser Key, as enrolled (COSE public keys, base64url). */
export interface PurserKeyPair {
  classical: { id: string; publicKey: string };
  pq: { id: string; publicKey: string };
}

export interface PairContext {
  rpId: string;
  origins: readonly string[];
  /** The proposal's terms_sha256 (64 lowercase hex): the challenge is SHA-256("purser/approve/v1" || it). */
  termsSha256: string;
  pair: PurserKeyPair;
  /** The last counter stored for each credential (0 before its first use). */
  last: { classical: number; pq: number };
}

export type PairResult =
  | { ok: true; counters: { classical: number; pq: number }; pairSha256: string }
  | { ok: false; reason: string };

const sha256 = (...parts: Uint8Array[]): Buffer => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};
const be32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const bytes = (s: string): Buffer => Buffer.from(s, "base64url");
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && timingSafeEqual(a, b);

/** The pair hash both legs of one approval carry (purser-key-core approval::pair_sha256). */
export function pairSha256(clientDataHash: Uint8Array, classicalId: Uint8Array, classicalCount: number, pqId: Uint8Array, pqCount: number): Buffer {
  return sha256(Buffer.from(PAIR_TAG), Buffer.from([0]), clientDataHash, sha256(classicalId), sha256(pqId), be32(classicalCount), be32(pqCount));
}

type CoseKey = { alg: typeof ES256; x: Buffer; y: Buffer } | { alg: typeof ML_DSA_65 | typeof ML_DSA_87; pub: Buffer };

/** An ES256 (COSE EC2, P-256) or ML-DSA (COSE AKP, RFC 9964) public key; anything else is an Error. */
export function coseKeyOf(cose: Uint8Array): CoseKey | Error {
  let m: unknown;
  try {
    m = isoCBOR.decodeFirst<Map<number, unknown>>(new Uint8Array(cose));
  } catch {
    return new Error("the public key is not CBOR");
  }
  if (!(m instanceof Map)) return new Error("the public key is not a COSE key");
  const asBytes = (v: unknown): Buffer | null => (v instanceof Uint8Array ? Buffer.from(v) : null);
  if (m.get(1) === 2 && m.get(3) === ES256 && m.get(-1) === 1) {
    const x = asBytes(m.get(-2)), y = asBytes(m.get(-3));
    if (!x || !y || x.length !== 32 || y.length !== 32) return new Error("an ES256 key has a 32-byte x and y");
    return { alg: ES256, x, y };
  }
  if (m.get(1) === 7 && (m.get(3) === ML_DSA_65 || m.get(3) === ML_DSA_87)) {
    const alg = m.get(3) as typeof ML_DSA_65 | typeof ML_DSA_87;
    const pub = asBytes(m.get(-1));
    if (!pub || pub.length !== (alg === ML_DSA_65 ? ml_dsa65 : ml_dsa87).lengths.publicKey) return new Error("the ML-DSA public key has the wrong length");
    if (m.has(-2)) return new Error("a COSE key with a private part");
    return { alg, pub };
  }
  return new Error("not an ES256 (EC2, P-256) or ML-DSA (AKP) key");
}

function verifies(key: CoseKey, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    if (key.alg === ES256) {
      const k = createPublicKey({ key: { kty: "EC", crv: "P-256", x: key.x.toString("base64url"), y: key.y.toString("base64url") }, format: "jwk" });
      return nodeVerify("sha256", message, { key: k, dsaEncoding: "der" }, signature);
    }
    return (key.alg === ML_DSA_65 ? ml_dsa65 : ml_dsa87).verify(signature, message, key.pub);
  } catch {
    return false;
  }
}

/** A leg's authenticator data: user present and verified, the RP, its counter and its purser-pair value. */
function legData(authenticatorData: Buffer, rpId: string): { counter: number; pair: Buffer } | string {
  let a: ReturnType<typeof parseAuthenticatorData>;
  try {
    a = parseAuthenticatorData(new Uint8Array(authenticatorData));
  } catch {
    return "its authenticator data does not parse";
  }
  if (!same(Buffer.from(a.rpIdHash), sha256(rpIdOf(rpId)))) return "it is for another RP";
  if (!a.flags.up || !a.flags.uv) return "it does not say the person was present and verified";
  if (a.flags.at) return "an approval carries no new credential";
  const ext = a.extensionsData as Record<string, unknown> | undefined;
  const pair = ext?.[PAIR_EXTENSION];
  if (!(pair instanceof Uint8Array) || pair.length !== 32) return "it carries no pair hash (purser-pair): not one leg of a bound pair";
  return { counter: a.counter, pair: Buffer.from(pair) };
}
const rpIdOf = (rpId: string): Buffer => Buffer.from(rpId, "utf8");

/**
 * Verifies one Purser Key approval: both legs or nothing. Refuses a missing leg, legs over different client data or
 * another challenge, swapped or unknown credentials, a leg that does not name the other, a signature that does not
 * verify with its own credential's key, and a counter that did not go up. On success, the counters to store.
 */
export function verifyPurserKeyApproval(input: unknown, ctx: PairContext): PairResult {
  const parsed = PairedApproval.safeParse(input);
  if (!parsed.success) {
    const missing = typeof input === "object" && input !== null && (!("classical" in input) || !("pq" in input));
    return { ok: false, reason: missing ? "both legs or nothing: an approval from the Purser Key needs the ES256 and the ML-DSA signature together" : `not a Purser Key approval: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  }
  const { classical, pq } = parsed.data;
  const { pair } = ctx;
  if (classical.id === pair.pq.id && pq.id === pair.classical.id) return { ok: false, reason: "the legs are swapped: the ES256 leg is the ML-DSA credential's and the other way round" };
  if (classical.id !== pair.classical.id) return { ok: false, reason: "the ES256 leg is not this pair's credential" };
  if (pq.id !== pair.pq.id) return { ok: false, reason: "the ML-DSA leg is not this pair's credential" };
  const classicalKey = coseKeyOf(bytes(pair.classical.publicKey));
  const pqKey = coseKeyOf(bytes(pair.pq.publicKey));
  if (classicalKey instanceof Error) return { ok: false, reason: `the enrolled ES256 key: ${classicalKey.message}` };
  if (pqKey instanceof Error) return { ok: false, reason: `the enrolled ML-DSA key: ${pqKey.message}` };
  if (classicalKey.alg !== ES256) return { ok: false, reason: "the classical leg must be ES256" };
  if (pqKey.alg === ES256) return { ok: false, reason: "the post-quantum leg must be ML-DSA" };

  // One press, one challenge: the same client data, byte for byte, of exactly these terms.
  const cdj = bytes(classical.clientDataJSON);
  if (!same(cdj, bytes(pq.clientDataJSON))) return { ok: false, reason: "the two legs signed different client data (another challenge)" };
  let clientData: z.infer<typeof ClientData>;
  try {
    const c = ClientData.safeParse(JSON.parse(cdj.toString("utf8")));
    if (!c.success) return { ok: false, reason: "the client data is not WebAuthn's" };
    clientData = c.data;
  } catch {
    return { ok: false, reason: "the client data is not JSON" };
  }
  let challenge: string;
  try {
    challenge = challengeFor(ctx.termsSha256);
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  if (clientData.type !== "webauthn.get") return { ok: false, reason: "the client data is not an assertion's (webauthn.get)" };
  if (clientData.challenge !== challenge) return { ok: false, reason: "the challenge is not SHA-256(\"purser/approve/v1\" || terms_sha256) of these terms" };
  if (!ctx.origins.includes(clientData.origin)) return { ok: false, reason: `the origin ${clientData.origin} is not Purser's` };
  if (clientData.crossOrigin === true) return { ok: false, reason: "signed in a cross-origin frame" };

  const es = legData(bytes(classical.authenticatorData), ctx.rpId);
  if (typeof es === "string") return { ok: false, reason: `the ES256 leg: ${es}` };
  const ml = legData(bytes(pq.authenticatorData), ctx.rpId);
  if (typeof ml === "string") return { ok: false, reason: `the ML-DSA leg: ${ml}` };

  // Each leg names the other: the same pair hash, of this client data, both ids and both counters.
  const cdh = sha256(cdj);
  const want = pairSha256(cdh, bytes(classical.id), es.counter, bytes(pq.id), ml.counter);
  if (!same(es.pair, want) || !same(ml.pair, want)) return { ok: false, reason: "a leg does not name the other (purser-pair): the two signatures were not made together" };

  // Each signature with its own credential's key, over authenticatorData || SHA-256(clientDataJSON).
  if (!verifies(classicalKey, Buffer.concat([bytes(classical.authenticatorData), cdh]), bytes(classical.signature))) return { ok: false, reason: "the ES256 signature does not verify" };
  if (!verifies(pqKey, Buffer.concat([bytes(pq.authenticatorData), cdh]), bytes(pq.signature))) return { ok: false, reason: "the ML-DSA signature does not verify" };

  // Counters, per credential: each strictly above the last stored (a replay or a cloned key otherwise).
  if (!(es.counter > ctx.last.classical)) return { ok: false, reason: `the ES256 credential's counter ${es.counter} is not above ${ctx.last.classical}: a replay or a cloned key` };
  if (!(ml.counter > ctx.last.pq)) return { ok: false, reason: `the ML-DSA credential's counter ${ml.counter} is not above ${ctx.last.pq}: a replay or a cloned key` };
  return { ok: true, counters: { classical: es.counter, pq: ml.counter }, pairSha256: want.toString("hex") };
}

export type AttestationResult =
  | { ok: true; fmt: "none" | "packed-self"; credentialId: string; publicKey: string; alg: number; aaguid: string }
  | { ok: false; reason: string };

/**
 * A new Purser Key credential's attestation: "none" (nothing claimed), or "packed" self attestation (ES256 only: the
 * new key signs authenticatorData || clientDataHash, proving it signs; no x5c, so it says nothing about the device).
 * Refuses a certificate chain (basic attestation: the dev keys have no attestation key), a mismatched algorithm, a
 * signature that does not verify, and a new credential whose counter is not 0.
 */
export function verifyPurserKeyAttestation(attestationObject: string, clientDataHash: Uint8Array, rpId: string): AttestationResult {
  let fmt: unknown, attStmt: Map<string, unknown>, authData: Uint8Array;
  try {
    const o = decodeAttestationObject(new Uint8Array(bytes(b64u.parse(attestationObject))));
    fmt = o.get("fmt");
    attStmt = o.get("attStmt") as unknown as Map<string, unknown>;
    authData = o.get("authData");
  } catch {
    return { ok: false, reason: "not an attestation object" };
  }
  let a: ReturnType<typeof parseAuthenticatorData>;
  try {
    a = parseAuthenticatorData(new Uint8Array(authData));
  } catch {
    return { ok: false, reason: "its authenticator data does not parse" };
  }
  if (!same(Buffer.from(a.rpIdHash), sha256(rpIdOf(rpId)))) return { ok: false, reason: "it is for another RP" };
  if (!a.flags.at || !a.credentialID || !a.credentialPublicKey || !a.aaguid) return { ok: false, reason: "it carries no new credential" };
  if (a.counter !== 0) return { ok: false, reason: `a new credential's counter starts at 0, not ${a.counter}` };
  const key = coseKeyOf(a.credentialPublicKey);
  if (key instanceof Error) return { ok: false, reason: key.message };
  const out = { credentialId: Buffer.from(a.credentialID).toString("base64url"), publicKey: Buffer.from(a.credentialPublicKey).toString("base64url"), alg: key.alg, aaguid: Buffer.from(a.aaguid).toString("hex") };
  if (!(attStmt instanceof Map)) return { ok: false, reason: "the attestation statement is not a map" };
  if (fmt === "none") return attStmt.size === 0 ? { ok: true, fmt: "none", ...out } : { ok: false, reason: "a \"none\" attestation states nothing" };
  if (fmt !== "packed") return { ok: false, reason: `attestation format ${String(fmt)} is not one a Purser Key makes` };
  if (attStmt.has("x5c") || attStmt.has("ecdaaKeyId")) return { ok: false, reason: "basic attestation (a certificate) is not what a Purser Key makes: only self attestation" };
  const alg = attStmt.get("alg"), sig = attStmt.get("sig");
  if (alg !== key.alg) return { ok: false, reason: "the self attestation's algorithm is not the credential's" };
  if (key.alg !== ES256) return { ok: false, reason: "a Purser Key self-attests ES256 credentials only" };
  if (!(sig instanceof Uint8Array) || !verifies(key, Buffer.concat([authData, clientDataHash]), sig)) return { ok: false, reason: "the self attestation's signature does not verify" };
  return { ok: true, fmt: "packed-self", ...out };
}
