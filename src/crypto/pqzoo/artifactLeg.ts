// An experimental family's signature as an EXTRA leg on what Purser ships (4 Dec 2026; src/crypto/pqzoo/families.ts):
// beside the SLH-DSA signature over a release's SHA256SUMS (scripts/pq-release-sign.ts) or an image's, never instead of
// it. One small text file per family, one family per file:
//
//   purser-pq-extra-signature-v1
//   algorithm: mayo-1-r3                 the family's id, with its specification version
//   context: purser.release-sha256sums/v1
//   key-sha256: <64 hex>                 SHA-256 of "<algorithm>:" || the public key
//   signed-sha256: <64 hex>              SHA-256 of the file that was signed
//   signature: <base64>
//
// What each leg signs is never the raw file: "purser.pq-extra/v1" || 0x00 || u8(len(algorithm)) || algorithm ||
// u8(len(context)) || context || file. The algorithm id is inside what is signed, so a signature made under one
// version's id is not one under another's (a later version is a new id: test/pq-zoo.test.ts).
//
// AND, never OR: verifyExtraLegs requires a verifying leg for EVERY family whose key the verifier pins, and refuses a
// leg for a family it does not pin, a family the kill switch does not list (src/config/cryptoAgility.ts, kind
// artifact-signature: none of the four is listed, so every use is refused until a reviewed change lists one), two legs
// of one family, another context, key or file. A verifier that pins a family refuses a release that lacks its leg
// (a downgrade). The SLH-DSA leg is checked by its own script; this adds to it.
//
// Keys: a family's secret is its 48-byte seed (the NIST KAT generator's entropy input), on the owner's offline machine
// (npm run pq-zoo-sign -- keygen); the key pair is derived from it at each signature. SQIsign's signing is not constant
// time (NIST IR 8610, 3.3): sign only offline. Verification is public data only, in Node or a Worker.

import { createHash } from "node:crypto";
import { artifactSignatureRefusal } from "../artifactSignature.js";
import { ZOO, isZooSigId, type ZooSigId } from "./families.js";
import { ZOO_SEED_BYTES, zooModule } from "./wasm.js";

export const EXTRA_SIGNATURE_TAG = "purser-pq-extra-signature-v1";
export const EXTRA_PUBLIC_TAG = "purser-pq-extra-key-v1";
export const EXTRA_SECRET_TAG = "purser-pq-extra-secret-v1";
const DOMAIN = "purser.pq-extra/v1";
const CONTEXT_RE = /^purser\.[a-z0-9.-]{1,80}\/v[0-9]{1,3}$/;

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const sha256Hex = (...parts: Uint8Array[]) => { const h = createHash("sha256"); for (const p of parts) h.update(p); return h.digest("hex"); };

export interface ExtraLegOptions {
  /** The kill switch: src/config/cryptoAgility.ts unless a test or a drill names its own list (it can name only known ids). */
  allowed?: readonly string[];
  /**
   * Tests only: ids beside the table's, each run by an existing family's module (a stand-in for a later version of a
   * scheme, to show that adding an id leaves the old one verifiable and that a leg cannot be relabelled to it).
   */
  extraIds?: Readonly<Record<string, ZooSigId>>;
}

/** The module a leg id runs on, or null when the id is not one this code (or the test's extension) knows. */
function implOf(id: string, o: ExtraLegOptions): ZooSigId | null {
  if (isZooSigId(id)) return id;
  const x = o.extraIds && Object.hasOwn(o.extraIds, id) ? o.extraIds[id]! : null;
  return x && isZooSigId(x) ? x : null;
}

/** Why a leg under `id` may not be made or accepted (the switch first, then the implementation), or null. */
export function extraLegRefusal(id: string, o: ExtraLegOptions = {}): string | null {
  if (o.allowed) {
    if (!o.allowed.includes(id)) return `artifact-signature:${id} is disabled by the crypto-agility switch (the list given: ${o.allowed.join(", ") || "none"}): refused, fail closed`;
    return implOf(id, o) ? null : `artifact-signature ${JSON.stringify(id.slice(0, 80))} is not an experimental family this code runs`;
  }
  const off = artifactSignatureRefusal(id);
  if (off) return off;
  return implOf(id, o) ? null : `artifact-signature ${JSON.stringify(id.slice(0, 80))} is not an experimental family this code runs`;
}

/** The bytes a leg signs. */
export function extraLegMessage(id: string, context: string, message: Uint8Array): Uint8Array {
  if (!CONTEXT_RE.test(context)) throw new Error(`a context is purser.<name>/v<n>, not ${JSON.stringify(context.slice(0, 80))}`);
  const a = enc.encode(id), c = enc.encode(context);
  if (a.length > 255) throw new Error("an algorithm id is at most 255 bytes");
  return new Uint8Array(Buffer.concat([enc.encode(DOMAIN), Buffer.from([0, a.length]), a, Buffer.from([c.length]), c, message]));
}

export const extraKeyId = (id: string, publicKey: Uint8Array): string => sha256Hex(enc.encode(`${id}:`), publicKey);

/** A family's key pair from its 48-byte seed. */
export function extraLegKeyFromSeed(id: ZooSigId, seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } {
  if (seed.length !== ZOO_SEED_BYTES) throw new Error(`a ${id} seed is ${ZOO_SEED_BYTES} bytes, not ${seed.length}`);
  return zooModule(id).keypairFromSeed(seed);
}

export const formatExtraPublicKey = (id: string, publicKey: Uint8Array): string => `${EXTRA_PUBLIC_TAG} ${id} ${b64(publicKey)}\n`;
export const formatExtraSecret = (id: string, seed: Uint8Array): string => `${EXTRA_SECRET_TAG} ${id} ${b64(seed)}\n`;

function parseLine(text: string, tag: string, what: string, len: (id: ZooSigId) => number, o: ExtraLegOptions): { id: string; bytes: Uint8Array } {
  const m = new RegExp(`^${tag} ([A-Za-z0-9.-]{1,80}) ([A-Za-z0-9+/]+={0,2})\\n?$`).exec(text.trim() + "\n");
  if (!m) throw new Error(`not a Purser ${what} (${tag} <algorithm> <base64>)`);
  const impl = implOf(m[1]!, o);
  if (!impl) throw new Error(`${what}: ${m[1]} is not an experimental family this code runs`);
  const bytes = new Uint8Array(Buffer.from(m[2]!, "base64"));
  if (bytes.length !== len(impl) || b64(bytes) !== m[2]) throw new Error(`${what}: ${bytes.length} bytes, not ${len(impl)}`);
  return { id: m[1]!, bytes };
}

/** A public key line (untrusted text) as the family's id and key, checked for length. */
export const parseExtraPublicKey = (text: string, o: ExtraLegOptions = {}) => parseLine(text, EXTRA_PUBLIC_TAG, "experimental-family public key", (id) => ZOO[id].publicKey, o);
/** A secret seed line: the family's id and its 48-byte seed. */
export const parseExtraSecret = (text: string, o: ExtraLegOptions = {}) => parseLine(text, EXTRA_SECRET_TAG, "experimental-family secret", () => ZOO_SEED_BYTES, o);

/** Signs `message` under the family `id` with the key derived from `seed`, and checks its own signature. */
export function signExtraLeg(id: string, seed: Uint8Array, context: string, message: Uint8Array, o: ExtraLegOptions = {}): string {
  const off = extraLegRefusal(id, o);
  if (off) throw new Error(off);
  const impl = implOf(id, o)!;
  const { publicKey, secretKey } = extraLegKeyFromSeed(impl, seed);
  try {
    const signed = extraLegMessage(id, context, message);
    const signature = zooModule(impl).sign(signed, secretKey);
    if (!zooModule(impl).verify(signed, signature, publicKey)) throw new Error(`${id}: the new signature does not verify; nothing written`);
    return [EXTRA_SIGNATURE_TAG, `algorithm: ${id}`, `context: ${context}`, `key-sha256: ${extraKeyId(id, publicKey)}`, `signed-sha256: ${sha256Hex(message)}`, `signature: ${b64(signature)}`, ""].join("\n");
  } finally { secretKey.fill(0); }
}

export type ExtraLegRefusal = "malformed" | "switch_off" | "unexpected_leg" | "duplicate_leg" | "downgrade" | "wrong_context" | "untrusted_key" | "wrong_file" | "bad_signature";
export type ExtraLegVerdict =
  | { ok: true; legs: string[]; families: string[] }
  | { ok: false; reason: ExtraLegRefusal; detail: string };

interface ParsedLeg { id: string; context: string; keyId: string; signedSha256: string; signature: Uint8Array }

function parseFile(text: string): ParsedLeg | string {
  const lines = text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  if (lines[0] !== EXTRA_SIGNATURE_TAG) return `not a Purser extra-leg signature (first line is not "${EXTRA_SIGNATURE_TAG}")`;
  const f = new Map<string, string>();
  for (const l of lines.slice(1)) {
    const m = /^([a-z0-9-]+): (\S+)$/.exec(l);
    if (!m || f.has(m[1]!)) return "the signature file is malformed";
    f.set(m[1]!, m[2]!);
  }
  const keys = ["algorithm", "context", "key-sha256", "signed-sha256", "signature"];
  if (f.size !== keys.length || keys.some((k) => !f.has(k))) return `the signature file has exactly ${keys.join(", ")}`;
  const sig = f.get("signature")!;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(sig) || !/^[0-9a-f]{64}$/.test(f.get("key-sha256")!) || !/^[0-9a-f]{64}$/.test(f.get("signed-sha256")!)) return "the signature file is malformed";
  const signature = new Uint8Array(Buffer.from(sig, "base64"));
  if (b64(signature) !== sig) return "the signature is not canonical base64";
  return { id: f.get("algorithm")!, context: f.get("context")!, keyId: f.get("key-sha256")!, signedSha256: f.get("signed-sha256")!, signature };
}

/**
 * Whether `message` carries a verifying leg for every family the verifier pins (and nothing else), each under the
 * pinned key, in this context, with every family on the kill switch. Never throws: a refusal says why.
 */
export function verifyExtraLegs(message: Uint8Array, files: readonly string[], pinned: Readonly<Record<string, Uint8Array>>, context: string, o: ExtraLegOptions = {}): ExtraLegVerdict {
  const no = (reason: ExtraLegRefusal, detail: string): ExtraLegVerdict => ({ ok: false, reason, detail });
  const pins = Object.keys(pinned);
  for (const id of pins) {
    const off = extraLegRefusal(id, o);
    if (off) return no("switch_off", off);
  }
  const legs = new Map<string, ParsedLeg>();
  for (const text of files) {
    const p = parseFile(text);
    if (typeof p === "string") return no("malformed", p);
    if (legs.has(p.id)) return no("duplicate_leg", `two ${p.id} legs`);
    if (!Object.hasOwn(pinned, p.id)) {
      const off = extraLegRefusal(p.id, o);
      return no(off ? "switch_off" : "unexpected_leg", off ?? `a ${p.id} leg, but the verifier pins no ${p.id} key`);
    }
    legs.set(p.id, p);
  }
  const missing = pins.filter((id) => !legs.has(id));
  if (missing.length) return no("downgrade", `the verifier pins ${missing.join(", ")}, and the release carries no leg for ${missing.length > 1 ? "them" : "it"} (a family removed: refused)`);
  const fileSha = sha256Hex(message);
  for (const id of pins) {
    const l = legs.get(id)!, impl = implOf(id, o)!, pk = pinned[id]!;
    if (l.context !== context) return no("wrong_context", `the ${id} leg is for ${l.context}, not ${context}`);
    if (pk.length !== ZOO[impl].publicKey) return no("untrusted_key", `the pinned ${id} key is ${pk.length} bytes, not ${ZOO[impl].publicKey}`);
    if (l.keyId !== extraKeyId(id, pk)) return no("untrusted_key", `the ${id} leg is under key ${l.keyId.slice(0, 16)}…, not the pinned ${extraKeyId(id, pk).slice(0, 16)}…`);
    if (l.signedSha256 !== fileSha) return no("wrong_file", `the ${id} leg is over another file (its SHA-256 differs)`);
    if (l.signature.length !== ZOO[impl].signature) return no("malformed", `the ${id} signature is ${l.signature.length} bytes, not ${ZOO[impl].signature}`);
    let ok: boolean;
    try { ok = zooModule(impl).verify(extraLegMessage(id, context, message), l.signature, pk); } catch { ok = false; }
    if (!ok) return no("bad_signature", `the ${id} leg does not verify`);
  }
  return { ok: true, legs: pins, families: pins.map((id) => ZOO[implOf(id, o)!].family) };
}
