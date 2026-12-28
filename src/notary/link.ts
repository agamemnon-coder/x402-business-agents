// The post-quantum link between Purser and the approval notaries (docs/security/approval-notary.md, "The link"). N1 (the
// Windows VPS) and N2 (the Linux node) are reached over HTTPS through Caddy, N2 inside WireGuard with mutual TLS: the TLS
// key exchange is X25519MLKEM768 where both ends offer it, and WireGuard's own handshake is classical (X25519). This link
// does not rely on any of it: each request and each answer is encrypted end to end and signed, so a transcript recorded
// anywhere on the way stays confidential against a future quantum computer, whatever the transport negotiated.
//
//   encryption   RFC 9180 HPKE, base mode, single shot: KEM X-Wing (ML-KEM-768 + X25519, 0x647a), KDF HKDF-SHA256,
//                AEAD AES-256-GCM, the repository's own schedule (src/crypto/pqenc/hpke.ts, held to draft-ietf-hpke-pq's
//                vectors by test/pq-encryption.test.ts). A request is sealed to the notary's link key, its answer to the
//                reply key the (signed) request names. info and AAD bind the version, the direction and the recipient.
//   signature    inside the encryption, the sender signs the message with Ed25519 AND ML-DSA-65 (FIPS 204 context
//                "purser.notary-link/v1"); both must verify against the keys the receiver pinned. The signed message
//                names its recipient, so a message cannot be re-sealed to another notary.
//   freshness    every message has a random 128-bit id and its time; a receiver refuses one more than 120 s from its own
//                clock, and an id it has already seen (replay). An answer names the id and SHA-256 of the request it
//                answers: an answer to another request, or an old one replayed, is refused.
//   fail closed  where a notary is pinned with a link key, nothing goes to it in plaintext: a refusal by the
//                crypto-agility switch (notary-link), a key that is not the pinned one, any check above, is an error the
//                notary client counts as the notary not answering. The execution guard refuses the payment unless enough
//                verifying co-signatures are stored (src/notary/guard.ts), as before: this changes how a co-signature
//                travels, not what counts as one.
//
// The notary's side is notary/src/link.ts (the notary imports nothing from Purser); test/notary-link.test.ts holds the two
// to the same bytes, one sealing and the other opening, both ways.

import { createHash, createPrivateKey, createPublicKey, hkdfSync, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { rawPublicKey } from "../audit/checkpoint.js";
import { mlDsaFromSeed, pqSign, pqVerify, type PqSigner } from "../audit/pq.js";
import { cryptoRefusal } from "../config/cryptoAgility.js";
import { secureRandomBytes, secureRandomHex } from "../crypto/random.js";
import { aeadOpen, aeadSeal, concatBytes, hpkeSuiteId, keySchedule, AEAD_AES_256_GCM, KDF_HKDF_SHA256, KEM_X_WING } from "../crypto/pqenc/hpke.js";
import { X_WING } from "../crypto/pqenc/kems.js";
import { recipientKid } from "../crypto/pqenc/envelope.js";
import { canonicalJson } from "../keylog/entry.js";
import type { NotaryTransport } from "./client.js";

export const LINK_V = "purser.notary-link/v1";
/** The link's entry on the crypto-agility switch (src/config/cryptoAgility.ts, kind notary-link). */
export const LINK_SCHEME = "purser.notary-link/x-wing+ed25519+ml-dsa-65/v1";
export const LINK_PATH = "/v1/link";
export const MAX_SKEW_MS = 120_000;
const SUITE = hpkeSuiteId(KEM_X_WING, KDF_HKDF_SHA256, AEAD_AES_256_GCM);
const enc = new TextEncoder();
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

export type LinkErrorCode = "disabled" | "malformed" | "wrong_recipient" | "does_not_open" | "bad_signature" | "unknown_sender" | "stale" | "replay" | "not_the_answer";
export class LinkError extends Error {
  constructor(readonly code: LinkErrorCode, message: string) { super(`${code}: ${message}`); this.name = "LinkError"; }
}

/** A party's link keys: Ed25519 and ML-DSA-65 to sign, X-Wing to receive. */
export interface LinkIdentity { ed: KeyObject; pq: PqSigner; kem: { publicKey: Uint8Array; secretKey: Uint8Array; kid: string }; keyId: string }
/** What one party pins of the other: its signing keys (raw, base64url), its key id, and its X-Wing public key. */
export interface LinkPin {
  ed25519: string; ml_dsa_65: string; key_id: string; kem_public_key: string;
  /** While a notary's link key changes: the pin it changes to. Asked only when the notary says it no longer holds the first. */
  next?: LinkPin;
}

/** The key id of a pair of signing keys: the first 16 hex of SHA-256(Ed25519 ‖ ML-DSA-65), as the notary names its own. */
export const linkKeyId = (ed25519: string, mlDsa65: string): string => createHash("sha256").update(Buffer.from(ed25519, "base64url")).update(Buffer.from(mlDsa65, "base64url")).digest("hex").slice(0, 16);
export const kemKid = (publicKey: Uint8Array): string => recipientKid(["x-wing"], publicKey);

const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");

/**
 * Purser's link identity from a 32-byte seed: Ed25519 from the seed, ML-DSA-65 and X-Wing from it by HKDF under their own
 * labels. The host derives the seed from its root secret (as each company's checkpoint key is derived from the Worker
 * secret); tests pass random bytes.
 */
export function linkIdentityFromSeed(seed: Uint8Array): LinkIdentity {
  if (seed.length !== 32) throw new Error("a link seed is 32 bytes");
  const ed = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(seed)]), format: "der", type: "pkcs8" });
  const pq = mlDsaFromSeed(seed, 65, "purser/notary-link/ml-dsa-65/v1");
  const kemSeed = new Uint8Array(hkdfSync("sha256", seed, "purser.notary-link/v1", "x-wing", 32));
  const { publicKey, secretKey } = X_WING.keygen(kemSeed);
  return { ed, pq, kem: { publicKey, secretKey, kid: kemKid(publicKey) }, keyId: linkKeyId(rawPublicKey(ed), pq.publicKey) };
}

/** What the other party pins of this identity. */
export const pinOf = (i: LinkIdentity): LinkPin => ({ ed25519: rawPublicKey(i.ed), ml_dsa_65: i.pq.publicKey, key_id: i.keyId, kem_public_key: b64u(i.kem.publicKey) });

const Outer = z.object({ v: z.literal(LINK_V), kind: z.enum(["request", "response"]), to: z.string().regex(/^[0-9a-f]{64}$/), enc: z.string().regex(/^[A-Za-z0-9_-]{1494}$/), ct: z.string().regex(/^[A-Za-z0-9_-]+$/).max(400_000) }).strict();
const Msg = z.object({
  v: z.literal(LINK_V), kind: z.enum(["request", "response"]), from: z.string().regex(/^[0-9a-f]{16}$/), to: z.string().regex(/^[0-9a-f]{64}$/),
  id: z.string().regex(/^[0-9a-f]{32}$/), at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/), path: z.string().regex(/^\/v1\/[a-z-]{1,40}(\/[a-z-]{1,40})?$/),
  body: z.string().max(300_000), status: z.number().int().min(100).max(599).optional(),
  reply_kem: z.string().regex(/^[A-Za-z0-9_-]{1622}$/).optional(),
  in_reply_to: z.object({ id: z.string().regex(/^[0-9a-f]{32}$/), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict().optional(),
}).strict();
type Msg = z.infer<typeof Msg>;
const Inner = z.object({ msg: Msg, sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/), pq_sig: z.string().regex(/^[A-Za-z0-9_-]+$/).max(6000) }).strict();

/** What both signatures cover: the version, a zero byte, the message's canonical JSON (signed as its UTF-8 bytes). */
const signedText = (m: Msg): string => `${LINK_V}\u0000${canonicalJson(m)}`;
export const signedBytes = (m: Msg): Uint8Array => enc.encode(signedText(m));
export const messageSha256 = (m: Msg): string => createHash("sha256").update(signedBytes(m)).digest("hex");

const info = (kind: string, to: string) => concatBytes(enc.encode(LINK_V), new Uint8Array([0]), enc.encode(kind), new Uint8Array([0]), enc.encode(to));
const aad = (kind: string, to: string, encB64u: string) => enc.encode(`${LINK_V}\n${kind}\n${to}\n${encB64u}`);

function switchOff(): string | null {
  return cryptoRefusal("notary-link", LINK_SCHEME) ?? cryptoRefusal("pq-encryption-suite", "purser.pqenc/x-wing-aes256gcm/v1");
}

/** Signs and seals a message to `recipient` (its X-Wing public key). */
function sealMsg(m: Msg, sender: LinkIdentity, recipientKem: Uint8Array): string {
  const off = switchOff();
  if (off) throw new LinkError("disabled", off);
  const bytes = signedBytes(m);
  const inner = { msg: m, sig: edSign(null, bytes, sender.ed).toString("base64url"), pq_sig: pqSign("notaryLink", signedText(m), sender.pq) };
  const { enc: kemCt, sharedSecret } = X_WING.encap(recipientKem, secureRandomBytes(X_WING.encapRandomBytes));
  const encB64 = b64u(kemCt);
  const ks = keySchedule(SUITE, sharedSecret, info(m.kind, m.to));
  const ct = aeadSeal(ks.key, ks.baseNonce, aad(m.kind, m.to, encB64), enc.encode(JSON.stringify(inner)));
  return JSON.stringify({ v: LINK_V, kind: m.kind, to: m.to, enc: encB64, ct: b64u(ct) });
}

/** Opens a sealed message to `me`, checks its sender's two signatures against `from`, its freshness and its id. */
/** The ids a receiver has seen, with when: kept for twice the allowed skew (an older id is refused as stale anyway). */
export type Seen = Map<string, number>;

function openMsg(wire: string, me: LinkIdentity, kind: "request" | "response", from: LinkPin, seen: Seen, now: Date): Msg {
  const off = switchOff();
  if (off) throw new LinkError("disabled", off);
  let outer: z.infer<typeof Outer>;
  try { outer = Outer.parse(JSON.parse(wire)); } catch { throw new LinkError("malformed", "not a sealed notary-link message"); }
  if (outer.kind !== kind) throw new LinkError("malformed", `a ${outer.kind} where a ${kind} was expected`);
  if (outer.to !== me.kem.kid) throw new LinkError("wrong_recipient", `sealed to key ${outer.to.slice(0, 16)}…, not to this party's ${me.kem.kid.slice(0, 16)}…`);
  let secret: Uint8Array;
  try { secret = X_WING.decap(fromB64u(outer.enc), me.kem.secretKey, me.kem.publicKey); } catch { throw new LinkError("malformed", "the encapsulation is not an X-Wing ciphertext"); }
  const ks = keySchedule(SUITE, secret, info(outer.kind, outer.to));
  const plain = aeadOpen(ks.key, ks.baseNonce, aad(outer.kind, outer.to, outer.enc), fromB64u(outer.ct));
  if (!plain) throw new LinkError("does_not_open", "the message does not open (changed on the way, or sealed to another key)");
  let inner: z.infer<typeof Inner>;
  try { inner = Inner.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain))); } catch { throw new LinkError("malformed", "the opened message is not a signed notary-link message"); }
  const m = inner.msg;
  if (m.kind !== outer.kind || m.to !== outer.to) throw new LinkError("wrong_recipient", "the signed message names another recipient or direction than its envelope");
  if (m.from !== from.key_id || linkKeyId(from.ed25519, from.ml_dsa_65) !== from.key_id) throw new LinkError("unknown_sender", `signed by key ${m.from}, not by the pinned ${from.key_id}`);
  const bytes = signedBytes(m);
  let edOk = false;
  try { edOk = edVerify(null, bytes, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: from.ed25519 }, format: "jwk" }), Buffer.from(inner.sig, "base64url")); } catch { /* refused below */ }
  if (!edOk) throw new LinkError("bad_signature", "its Ed25519 signature does not verify with the pinned key");
  const pq = pqVerify("notaryLink", signedText(m), inner.pq_sig, from.ml_dsa_65);
  if (pq !== true) throw new LinkError("bad_signature", pq === "unavailable" ? "its ML-DSA-65 signature could not be checked here (the library is not loaded)" : "its ML-DSA-65 signature does not verify with the pinned key");
  if (Math.abs(now.getTime() - Date.parse(m.at)) > MAX_SKEW_MS) throw new LinkError("stale", `sent at ${m.at}, more than ${MAX_SKEW_MS / 1000} s from this clock`);
  for (const [id, t] of seen) if (now.getTime() - t > 2 * MAX_SKEW_MS) seen.delete(id);
  if (seen.has(m.id)) throw new LinkError("replay", `message ${m.id.slice(0, 8)}… was already received`);
  seen.set(m.id, now.getTime());
  return m;
}

export interface Pending { id: string; sha256: string; notaryKid: string }

/** A request to the notary pinned as `to`: sealed to its link key, signed by Purser; what to expect of the answer. */
export function sealRequest(me: LinkIdentity, to: LinkPin, path: string, body: string, now = new Date()): { wire: string; pending: Pending } {
  const notaryKem = fromB64u(to.kem_public_key);
  const m: Msg = { v: LINK_V, kind: "request", from: me.keyId, to: kemKid(notaryKem), id: secureRandomHex(16), at: now.toISOString(), path, body, reply_kem: b64u(me.kem.publicKey) };
  return { wire: sealMsg(Msg.parse(m), me, notaryKem), pending: { id: m.id, sha256: messageSha256(m), notaryKid: m.to } };
}

/** The notary's answer, opened and checked: signed by the pinned notary, sealed to Purser, answering exactly `pending`. */
export function openResponse(me: LinkIdentity, from: LinkPin, wire: string, pending: Pending, seen: Seen, now = new Date()): { status: number; body: string } {
  const m = openMsg(wire, me, "response", from, seen, now);
  if (!m.in_reply_to || m.in_reply_to.id !== pending.id || m.in_reply_to.sha256 !== pending.sha256) throw new LinkError("not_the_answer", "the answer names another request (or none): an old answer replayed, or one for someone else");
  if (m.status === undefined) throw new LinkError("malformed", "an answer carries its HTTP status");
  return { status: m.status, body: m.body };
}

/** The notary's side, here too, so Purser's tests and tools can play a notary; notary/src/link.ts is what the notary runs. */
export function openRequest(me: LinkIdentity, from: LinkPin, wire: string, seen: Seen, now = new Date()): { msg: Msg; sha256: string } {
  const m = openMsg(wire, me, "request", from, seen, now);
  if (!m.reply_kem) throw new LinkError("malformed", "a request names the key its answer is sealed to");
  return { msg: m, sha256: messageSha256(m) };
}

export function sealResponse(me: LinkIdentity, req: { msg: Msg; sha256: string }, status: number, body: string, now = new Date()): string {
  const replyKem = fromB64u(req.msg.reply_kem!);
  const m: Msg = { v: LINK_V, kind: "response", from: me.keyId, to: kemKid(replyKem), id: secureRandomHex(16), at: now.toISOString(), path: req.msg.path, body, status, in_reply_to: { id: req.msg.id, sha256: req.sha256 } };
  return sealMsg(Msg.parse(m), me, replyKem);
}

/** Whether a notary's refusal says the request was sealed to another key than its own. Data, only ever used to try the next pin. */
function saysWrongRecipient(text: string): boolean {
  try { return (JSON.parse(text) as { code?: unknown } | null)?.code === "link_wrong_recipient"; } catch { return false; }
}

/**
 * A notary transport (src/notary/client.ts) that sends everything over the link: `pinFor(url)` is the pinned notary for
 * a notary URL; a URL with no pin is refused (never plaintext), unless `plaintextFor` names it (a notary not yet moved
 * to the link, said so in its error). The sealed request goes to `<notary base>/v1/link`; the notary's real status and
 * body come back inside the sealed answer.
 */
export function linkTransport(inner: NotaryTransport, me: LinkIdentity, pinFor: (base: string) => LinkPin | null, o: { now?: () => Date; plaintextFor?: (base: string) => boolean } = {}): NotaryTransport {
  const seen: Seen = new Map();
  const now = o.now ?? (() => new Date());
  return async (url, body) => {
    const m = /^(https?:\/\/[^/]+(?:\/[^/]+)*?)(\/v1\/(?:bank-key\/release|[a-z-]+))$/.exec(url);
    if (!m) throw new LinkError("malformed", "not a notary URL");
    const [, base, path] = m as unknown as [string, string, string];
    const pin = pinFor(base);
    if (!pin) {
      if (o.plaintextFor?.(base)) return inner(url, body);
      throw new LinkError("unknown_sender", `no link key is pinned for ${base}: nothing is sent to it in plaintext`);
    }
    for (let to: LinkPin | undefined = pin; to; to = to.next) {
      const { wire, pending } = sealRequest(me, to, path, body, now());
      const res = await inner(`${base}${LINK_PATH}`, wire);
      // Sealed to a key the notary has replaced: it read nothing and did nothing, so the next pinned key is asked.
      if (res.status !== 200 && to.next && saysWrongRecipient(res.text)) continue;
      if (res.status !== 200) throw new LinkError("malformed", `the notary answered HTTP ${res.status} on the link, not a sealed answer`);
      const a = openResponse(me, to, res.text, pending, seen, now());
      return { status: a.status, text: a.body };
    }
    throw new LinkError("wrong_recipient", "the notary holds none of the link keys pinned for it");
  };
}
