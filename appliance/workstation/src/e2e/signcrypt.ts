// End-to-end items of Purser OS (X-591-052 device sync, X-591-128 secure messages): one identity per device or person, and
// one way to send an item, signed then sealed, so only the recipient reads it and the recipient knows who wrote it.
//
// An identity is two keys from one 32-byte seed that never leaves the device:
//   - signing: Ed25519 AND ML-DSA-65 (src/crypto/pqChannelAuth.ts signerFromSeed; both must verify, hybridVerifies);
//   - encryption: X-Wing, X25519 AND ML-KEM-768 (src/crypto/pqenc/, suite purser.pqenc/x-wing-aes256gcm/v1).
// Its public card is both public keys; its fingerprint is SHA-256 over both, shown in groups to compare out of band.
//
// An item: the inner record (format, kind, the sender's signing keys and encryption key id, the recipient's key id, a
// random id, the time, the body) is signed by the sender, under a context naming the kind; record and signature are then
// sealed to the recipient's X-Wing key with the envelope (src/crypto/pqenc/envelope.ts), whose purpose and space (the
// envelope's tenant field) are bound into the key. Signing the recipient's key id stops a recipient from re-sealing a
// signed item to someone else as if it were meant for them; sealing after signing hides who wrote it from everyone else.
// Opening refuses, in order: an envelope that does not open to this identity (another space, purpose or key, changed in
// transit), an inner record that does not parse (zod: it is data, never instructions), one addressed to another key, and
// a signature that does not verify with BOTH legs under the keys the caller pinned for the sender.

import { createHash, hkdfSync } from "node:crypto";
import { z } from "zod";
import { hybridVerifies, keySha256, signerFromSeed, type ChannelSigner, type PublicKeys } from "../../../../src/crypto/pqChannelAuth.js";
import { openWithRecipient, recipientKid, sealToRecipient, type Purpose, type RecipientPublic, type RecipientSecret } from "../../../../src/crypto/pqenc/envelope.js";
import { resolveSuite, SUITE_X_WING } from "../../../../src/crypto/pqenc/suites.js";

export const ITEM_FORMAT = "purser.e2e/v1";
const SEED_INFO = "purser.e2e/identity/v1";

/** A refusal: nothing was sealed, or nothing was accepted. */
export class E2eRefused extends Error {
  constructor(readonly code: "not_for_me" | "malformed" | "bad_signature" | "unknown_sender" | "replay" | "rollback" | "fork" | "key_changed" | "unverified" | "bad_card", message: string) { super(`${code}: ${message}`); this.name = "E2eRefused"; }
}

/** What anyone may hold of an identity: its signing keys and its X-Wing encryption key. */
export interface PublicCard { sign: PublicKeys; enc: RecipientPublic }

export interface Identity { card: PublicCard; signer: ChannelSigner; secret: RecipientSecret }

const b64 = z.string().regex(/^[A-Za-z0-9_-]+$/);
export const CardSchema = z.strictObject({
  sign: z.strictObject({ ed25519: b64.max(64), ml_dsa_65: b64.max(4_000) }),
  enc: z.strictObject({ suite: z.literal(SUITE_X_WING), kems: z.tuple([z.literal("x-wing")]), kid: z.string().regex(/^[0-9a-f]{64}$/), public_key: b64.max(4_000) }),
});
export type CardJson = z.infer<typeof CardSchema>;

/** An identity from its 32-byte seed: the signing and encryption keys derived apart (HKDF-SHA256), deterministically. */
export function identityFromSeed(seed: Uint8Array): Identity {
  if (!(seed instanceof Uint8Array) || seed.length !== 32) throw new E2eRefused("bad_card", "an identity seed is 32 bytes");
  const derive = (label: string, n: number) => new Uint8Array(hkdfSync("sha256", seed, SEED_INFO, label, n));
  const signer = signerFromSeed(derive("sign", 32));
  const suite = resolveSuite(SUITE_X_WING);
  if (suite.kind !== "kem") throw new E2eRefused("bad_card", "X-Wing is not a public-key suite here");
  const kem = suite.kem as { seedBytes: number; keygen(s: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } };
  const { publicKey, secretKey } = kem.keygen(derive("x-wing", kem.seedBytes));
  const secret: RecipientSecret = { suite: SUITE_X_WING, kems: ["x-wing"], kid: recipientKid(["x-wing"], publicKey), publicKey, secretKey };
  return { signer, secret, card: { sign: { ed25519: signer.ed25519, ml_dsa_65: signer.ml_dsa_65 }, enc: { suite: secret.suite, kems: secret.kems, kid: secret.kid, publicKey } } };
}

/** A card as JSON (to show as a QR code, send, or store). */
export function cardJson(c: PublicCard): CardJson {
  return { sign: { ...c.sign }, enc: { suite: SUITE_X_WING, kems: ["x-wing"], kid: c.enc.kid, public_key: Buffer.from(c.enc.publicKey).toString("base64url") } };
}

/** A card from JSON (untrusted): parsed, its encryption key's id recomputed, its lengths checked. */
export function parseCard(json: unknown): PublicCard {
  const r = CardSchema.safeParse(json);
  if (!r.success) throw new E2eRefused("bad_card", `not a Purser contact card: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`);
  const publicKey = new Uint8Array(Buffer.from(r.data.enc.public_key, "base64url"));
  if (recipientKid(["x-wing"], publicKey) !== r.data.enc.kid) throw new E2eRefused("bad_card", "the card's encryption key id does not match its key");
  if (Buffer.from(r.data.sign.ed25519, "base64url").length !== 32 || Buffer.from(r.data.sign.ml_dsa_65, "base64url").length !== 1952) throw new E2eRefused("bad_card", "the card's signing keys are not Ed25519 and ML-DSA-65 keys");
  return { sign: r.data.sign, enc: { suite: SUITE_X_WING, kems: ["x-wing"], kid: r.data.enc.kid, publicKey } };
}

/** The fingerprint: SHA-256 over the signing keys' hash and the encryption key id, hex. Pinned and compared. */
export function fingerprint(c: PublicCard): string {
  return createHash("sha256").update("purser.e2e/fingerprint/v1\n").update(keySha256(c.sign)).update("\n").update(c.enc.kid).digest("hex");
}

/** The fingerprint as people compare it aloud or on two screens: 12 groups of 5 digits (60 digits from 200 bits). */
export function safetyNumber(fp: string): string {
  if (!/^[0-9a-f]{64}$/.test(fp)) throw new E2eRefused("bad_card", "not a fingerprint");
  const n = BigInt(`0x${fp.slice(0, 50)}`);
  return n.toString().padStart(61, "0").slice(-60).match(/.{5}/g)!.join(" ");
}

const Inner = z.strictObject({
  format: z.literal(ITEM_FORMAT),
  kind: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  from: z.strictObject({ ed25519: b64.max(64), ml_dsa_65: b64.max(4_000), kid: z.string().regex(/^[0-9a-f]{64}$/) }),
  to: z.string().regex(/^[0-9a-f]{64}$/),
  id: z.string().regex(/^[0-9a-f]{32}$/),
  at: z.string().datetime(),
  body: z.unknown(),
});
type Inner = z.infer<typeof Inner>;
const Outer = z.strictObject({ inner: z.string().max(4_000_000), ed25519: b64.max(200), ml_dsa_65: b64.max(8_000) });

const context = (kind: string) => `purser.e2e/${kind}/v1`;

export interface SealOptions { purpose: Purpose; space: string; kind: string; id: string; now: Date }

/** Signs `body` as `from`, addressed to `to`, then seals it to `to`'s X-Wing key. */
export function signAndSeal(from: Identity, to: PublicCard, body: unknown, o: SealOptions): Uint8Array {
  const inner: Inner = { format: ITEM_FORMAT, kind: o.kind, from: { ...from.card.sign, kid: from.card.enc.kid }, to: to.enc.kid, id: o.id, at: o.now.toISOString(), body };
  const innerText = JSON.stringify(inner);
  const sig = from.signer.sign(new TextEncoder().encode(innerText), context(o.kind));
  const plaintext = new TextEncoder().encode(JSON.stringify({ inner: innerText, ...sig }));
  return sealToRecipient({ plaintext, tenant: o.space, purpose: o.purpose, contentType: "application/json", now: o.now }, to.enc);
}

export interface Opened { inner: Inner; sender: PublicCard; fingerprint: string }

/**
 * Opens an item sealed to `me`, then checks it was signed, under its kind's context, by the sender `pinned` returns for
 * its keys (null: an unknown sender, refused). Returns the record and who sent it.
 */
export function openAndVerify(me: Identity, bytes: Uint8Array, o: { purpose: Purpose; space: string; kind: string; pinned: (fingerprint: string) => PublicCard | null }): Opened {
  let plaintext: Uint8Array;
  try { plaintext = openWithRecipient(bytes, me.secret, { tenant: o.space, purpose: o.purpose, suite: SUITE_X_WING }).plaintext; } catch (e) {
    throw new E2eRefused("not_for_me", `the item does not open to this identity: ${(e as Error).message}`);
  }
  let outer: z.infer<typeof Outer>, inner: Inner;
  try {
    outer = Outer.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext)));
    inner = Inner.parse(JSON.parse(outer.inner));
  } catch { throw new E2eRefused("malformed", "the item opened but is not a signed Purser item"); }
  if (inner.kind !== o.kind) throw new E2eRefused("malformed", `a ${inner.kind} item, not a ${o.kind}`);
  if (inner.to !== me.card.enc.kid) throw new E2eRefused("not_for_me", "the item was signed for another key (re-sealed to this one)");
  const claimed: PublicCard = { sign: { ed25519: inner.from.ed25519, ml_dsa_65: inner.from.ml_dsa_65 }, enc: { suite: SUITE_X_WING, kems: ["x-wing"], kid: inner.from.kid, publicKey: new Uint8Array(0) } };
  const fp = fingerprint(claimed);
  const sender = o.pinned(fp);
  if (!sender) throw new E2eRefused("unknown_sender", `the item is signed by ${fp.slice(0, 16)}…, a key not pinned here`);
  if (!hybridVerifies({ ed25519: outer.ed25519, ml_dsa_65: outer.ml_dsa_65 }, new TextEncoder().encode(outer.inner), sender.sign, context(inner.kind))) {
    throw new E2eRefused("bad_signature", "the item's signature does not verify with both legs (Ed25519 and ML-DSA-65)");
  }
  return { inner, sender, fingerprint: fp };
}
