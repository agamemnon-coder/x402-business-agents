// The A2A Agent Card's signature (AI-governance review, v1.7.0; A2A 0.3, AgentCard.signatures): a JWS (RFC 7515) over
// the card in its canonical JSON form (RFC 8785), the signatures field left out, with EdDSA and an Ed25519 key. The key
// is loaded as the checkpoint key is (./engine/checkpoints.ts): its 32-byte seed is HKDF-SHA256 over the Worker secret
// PURSER_CLOUD_CARD_KEY (its text without surrounding white space), salt "purser.cloud-agent-card/v1", info
// "agent-card"; a secret of its own, so the card key signs no checkpoint and no checkpoint key signs the card. Without
// the secret (or with one too short to be a key) the card is served unsigned and says so, in the card and in a header.
// The protected header carries the key id (the first 16 hex characters of SHA-256 of the raw public key, as for
// checkpoints) and the public key as a JWK: a verifier pins the key id it trusts, never the key the card brings.

import { createHash, createPrivateKey, createPublicKey, hkdfSync, sign, verify, type KeyObject } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";

// The Worker's route table must not reach src/audit (test/cloud-engine.test.ts): the key id and the raw public key are
// worked out here as src/audit/checkpoint.ts works them out (test/a2a-card-signature.test.ts holds the two equal).
/** The raw public key of an Ed25519 key, base64url. */
export const rawPublicKey = (key: KeyObject): string => String(createPublicKey(key).export({ format: "jwk" }).x);
/** The first 16 hex characters of SHA-256 of the raw public key. */
export const keyIdOf = (publicKey: string): string => createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex").slice(0, 16);

export const CARD_SECRET = "PURSER_CLOUD_CARD_KEY";
export const CARD_SIGNATURE_HEADER = "x-purser-card-signature";
const SALT = "purser.cloud-agent-card/v1";
const INFO = "agent-card";
/** PKCS#8 for an Ed25519 private key, up to its 32-byte seed. */
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
/** As long as 32 random bytes in base64 at least (openssl rand -base64 32 gives 44 characters), as for checkpoints. */
const MIN_SECRET = 43;

// --- The post-quantum half (21 Dec 2026, surface review item 3a) ---------------------------------------------------
// A second JWS in the same `signatures` array, ML-DSA-65 (FIPS 204) as RFC 9964 puts it in JOSE: alg "ML-DSA-65", the
// public key a JWK of kty "AKP" with its raw key in "pub", the signature over the same JWS signing input (protected
// header "." the canonical card) with the empty context, as RFC 9964 asks of JWS. Its key is derived from the same
// Worker secret under its own HKDF info (CARD_ML_DSA_INFO), then ML-DSA-65 key generation from that 32-byte seed (FIPS
// 204 ML-DSA.KeyGen_internal): no new secret, and never the Ed25519 key. Signing is deterministic (extraEntropy false),
// so the same card signs to the same bytes. Purser's verifier (verifyAgentCardHybrid) requires BOTH: a forger who can
// make Ed25519 signatures still has to forge ML-DSA-65, and one who breaks ML-DSA-65 still has to forge Ed25519. A
// generic A2A verifier checks the signature whose alg it knows; the Ed25519 one stays first, as before.
// What stays classical, said plainly: the card reaches a reader over TLS whose certificate is ECDSA or RSA, so a reader
// who takes the keys from the card itself on first contact trusts that classical channel; pin the two key ids instead
// (they are in the card's extension and in docs/security/post-quantum.md). The library is @noble/post-quantum, loaded
// only by loadCardPq() (a dynamic import: the Worker evaluates it only when it serves the card).

/** HKDF-SHA256 info for the card's ML-DSA-65 seed: another key than the Ed25519 one, from the same secret. */
export const CARD_ML_DSA_INFO = "agent-card/ml-dsa-65";
/** The JOSE algorithm and key type of the post-quantum half (RFC 9964). */
export const CARD_PQ_ALG = "ML-DSA-65";
/** FIPS 204 ML-DSA-65 sizes, in bytes. */
export const CARD_PQ_SIZES = { publicKey: 1952, signature: 3309 } as const;

interface MlDsa { keygen(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array }; sign(msg: Uint8Array, secretKey: Uint8Array, o?: { extraEntropy?: false }): Uint8Array; verify(sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array): boolean }
let mlDsa65: MlDsa | null = null;

/** Loads ML-DSA-65 (a dynamic import, so a Worker evaluates it only here). True when it is there. */
export async function loadCardPq(): Promise<boolean> {
  if (mlDsa65) return true;
  try {
    mlDsa65 = (await import("@noble/post-quantum/ml-dsa.js")).ml_dsa65 as unknown as MlDsa;
    return true;
  } catch { return false; }
}

export interface CardPqKey { secretKey: Uint8Array; publicKey: string; keyId: string }
/** Key generation takes milliseconds: the key per secret, made once per isolate (at most a few secrets in a rotation). */
const pqKeys = new Map<string, CardPqKey>();
function cardPqKey(text: string): CardPqKey | null {
  if (!mlDsa65) return null;
  let k = pqKeys.get(text);
  if (!k) {
    const seed = new Uint8Array(hkdfSync("sha256", Buffer.from(text, "utf8"), SALT, CARD_ML_DSA_INFO, 32));
    const { secretKey, publicKey } = mlDsa65.keygen(seed);
    const pub = Buffer.from(publicKey).toString("base64url");
    k = { secretKey, publicKey: pub, keyId: keyIdOf(pub) };
    if (pqKeys.size >= 4) pqKeys.clear();
    pqKeys.set(text, k);
  }
  return k;
}

/** `pq`: the ML-DSA-65 half, when the library is loaded (loadCardPq); null: the card is signed with Ed25519 alone. */
export interface CardSigner { key: KeyObject; publicKey: string; keyId: string; pq?: CardPqKey | null }

/** The card's signing key from the Worker secret, or null: no secret, or one too short to be a key. */
export function cardSigner(secret: string | undefined): CardSigner | null {
  const text = (secret ?? "").trim();
  if (text.length < MIN_SECRET) return null;
  const seed = Buffer.from(hkdfSync("sha256", Buffer.from(text, "utf8"), SALT, INFO, 32));
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
  const publicKey = rawPublicKey(key);
  return { key, publicKey, keyId: keyIdOf(publicKey), pq: cardPqKey(text) };
}

const b64u = (s: string | Buffer) => Buffer.from(s).toString("base64url");
/** The card as it is signed: every field but its signatures. */
const signedBody = (card: Record<string, unknown>): Json => Object.fromEntries(Object.entries(card).filter(([k]) => k !== "signatures")) as Json;

/** What the card's extension says of its signature. */
export const cardSignatureWords = (s: CardSigner | null): string => (!s ? `unsigned: ${CARD_SECRET} is not set on this deployment`
  : s.pq ? `signed twice over the same canonical card: JWS (EdDSA, Ed25519), key id ${s.keyId}, and JWS (ML-DSA-65, RFC 9964), key id ${s.pq.keyId}; Purser's verifier requires both`
  : `signed: JWS (EdDSA, Ed25519), key id ${s.keyId}`);

const pqSigs = new Map<string, string>();

/** The card with its signature added (A2A 0.3 AgentCardSignature: protected header and signature, base64url). */
export function signAgentCard<T extends Record<string, unknown>>(card: T, s: CardSigner): T & { signatures: { protected: string; signature: string }[] } {
  const protectedHeader = b64u(JSON.stringify({ alg: "EdDSA", typ: "JOSE", kid: s.keyId, jwk: { kty: "OKP", crv: "Ed25519", x: s.publicKey } }));
  const input = `${protectedHeader}.${b64u(jcs(signedBody(card)))}`;
  const signature = sign(null, Buffer.from(input), s.key).toString("base64url");
  const signatures = [{ protected: protectedHeader, signature }];
  if (s.pq && mlDsa65) {
    const pqHeader = b64u(JSON.stringify({ alg: CARD_PQ_ALG, typ: "JOSE", kid: s.pq.keyId, jwk: { kty: "AKP", alg: CARD_PQ_ALG, pub: s.pq.publicKey } }));
    const pqInput = `${pqHeader}.${b64u(jcs(signedBody(card)))}`;
    // Deterministic signing: the same input signs to the same bytes, so the isolate keeps the last few (the card per
    // origin and version) instead of signing each request again (milliseconds of CPU each).
    const memo = createHash("sha256").update(pqInput).digest("hex");
    let pqSig = pqSigs.get(memo);
    if (!pqSig) {
      pqSig = Buffer.from(mlDsa65.sign(new Uint8Array(Buffer.from(pqInput)), s.pq.secretKey, { extraEntropy: false })).toString("base64url");
      if (pqSigs.size >= 16) pqSigs.clear();
      pqSigs.set(memo, pqSig);
    }
    signatures.push({ protected: pqHeader, signature: pqSig });
  }
  return { ...card, signatures };
}

/**
 * Whether the card verifies under BOTH pinned keys: the Ed25519 JWS (verifyAgentCard) and the ML-DSA-65 JWS, each by
 * the key id the caller pins, over the card as it stands. A card with either signature missing, swapped, or made by
 * another key is refused; so is any card while ML-DSA-65 cannot be loaded (never counted as verified).
 */
export function verifyAgentCardHybrid(card: Record<string, unknown>, keys: { ed25519: string; mlDsa65: string }): boolean {
  if (!verifyAgentCard(card, keys.ed25519) || !mlDsa65) return false;
  const sigs = card.signatures as { protected?: string; signature?: string }[] | undefined;
  if (!Array.isArray(sigs) || sigs.length !== 2) return false;
  const sig = sigs[1]!;
  if (typeof sig?.protected !== "string" || typeof sig.signature !== "string") return false;
  try {
    const header = JSON.parse(Buffer.from(sig.protected, "base64url").toString("utf8")) as { alg?: string; kid?: string; jwk?: { kty?: string; alg?: string; pub?: string } };
    if (header.alg !== CARD_PQ_ALG || header.kid !== keyIdOf(keys.mlDsa65) || header.jwk?.kty !== "AKP" || header.jwk.pub !== keys.mlDsa65) return false;
    const pub = Buffer.from(keys.mlDsa65, "base64url"), signature = Buffer.from(sig.signature, "base64url");
    if (pub.length !== CARD_PQ_SIZES.publicKey || signature.length !== CARD_PQ_SIZES.signature) return false;
    const input = `${sig.protected}.${b64u(jcs(signedBody(card)))}`;
    return mlDsa65.verify(new Uint8Array(signature), new Uint8Array(Buffer.from(input)), new Uint8Array(pub)) === true;
  } catch { return false; }
}

/** Whether the card's first signature verifies with this public key (base64url raw), over the card as it stands. */
export function verifyAgentCard(card: Record<string, unknown>, publicKey: string): boolean {
  const sigs = card.signatures as { protected?: string; signature?: string }[] | undefined;
  const sig = sigs?.[0];
  if (!sig?.protected || !sig.signature) return false;
  try {
    const header = JSON.parse(Buffer.from(sig.protected, "base64url").toString("utf8")) as { alg?: string; kid?: string };
    if (header.alg !== "EdDSA" || header.kid !== keyIdOf(publicKey)) return false;
    const input = `${sig.protected}.${b64u(jcs(signedBody(card)))}`;
    const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
    return verify(null, Buffer.from(input), pub, Buffer.from(sig.signature, "base64url"));
  } catch { return false; }
}
