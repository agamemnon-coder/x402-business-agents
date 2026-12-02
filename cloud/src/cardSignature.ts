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

export interface CardSigner { key: KeyObject; publicKey: string; keyId: string }

/** The card's signing key from the Worker secret, or null: no secret, or one too short to be a key. */
export function cardSigner(secret: string | undefined): CardSigner | null {
  const text = (secret ?? "").trim();
  if (text.length < MIN_SECRET) return null;
  const seed = Buffer.from(hkdfSync("sha256", Buffer.from(text, "utf8"), SALT, INFO, 32));
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
  const publicKey = rawPublicKey(key);
  return { key, publicKey, keyId: keyIdOf(publicKey) };
}

const b64u = (s: string | Buffer) => Buffer.from(s).toString("base64url");
/** The card as it is signed: every field but its signatures. */
const signedBody = (card: Record<string, unknown>): Json => Object.fromEntries(Object.entries(card).filter(([k]) => k !== "signatures")) as Json;

/** What the card's extension says of its signature. */
export const cardSignatureWords = (s: CardSigner | null): string => (s ? `signed: JWS (EdDSA, Ed25519), key id ${s.keyId}` : `unsigned: ${CARD_SECRET} is not set on this deployment`);

/** The card with its signature added (A2A 0.3 AgentCardSignature: protected header and signature, base64url). */
export function signAgentCard<T extends Record<string, unknown>>(card: T, s: CardSigner): T & { signatures: { protected: string; signature: string }[] } {
  const protectedHeader = b64u(JSON.stringify({ alg: "EdDSA", typ: "JOSE", kid: s.keyId, jwk: { kty: "OKP", crv: "Ed25519", x: s.publicKey } }));
  const input = `${protectedHeader}.${b64u(jcs(signedBody(card)))}`;
  const signature = sign(null, Buffer.from(input), s.key).toString("base64url");
  return { ...card, signatures: [{ protected: protectedHeader, signature }] };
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
