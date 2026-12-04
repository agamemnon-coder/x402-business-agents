// Integrity for the FHE prototype (docs/security/fhe.md, "Integrity"). FHE alone gives none: anyone holding the public
// evaluation keys can make a valid-looking ciphertext of any value, and BFV ciphertexts are malleable. So every message
// between the client and the evaluator is a signed envelope:
//
//   header   a small JSON object, parsed strictly (zod), that names its type, the scheme, what it answers, and the
//            SHA-256 and length of each binary part (ciphertexts, evaluation keys)
//   blobs    the binary parts, in the order the frame lists them
//   sig      Ed25519 AND ML-DSA-65 (FIPS 204, context "purser.fhe/v1") over
//            "purser.fhe/v1\n<type>\n" + SHA-256(canonical JSON of the header): both must verify
//
// A receiver checks, in this order and before any byte reaches SEAL: the gate, the frame's sizes, the header's schema,
// the signer (pinned out of band, never taken from the message), both signatures, then each blob's length and digest.
// Any failure is an FheIntegrityError, which the client turns into a refusal: never an approval.
//
// The keys here are made in memory for the prototype and its tests; nothing is stored or committed.

import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { z } from "zod";
import { CHECK_INPUTS, FHE_CHECKS, FHE_SCHEME, GALOIS_STEPS, MAX_BLOB_BYTES, PLAIN_MODULUS, POLY_DEGREE, COEFF_BITS, type FheCheck } from "./params.js";

export const ENVELOPE_DOMAIN = "purser.fhe/v1";
const MAGIC = new Uint8Array([0x50, 0x46, 0x48, 0x45, 0x01]); // "PFHE" v1
const MAX_META_BYTES = 64 * 1024;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export class FheIntegrityError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "FheIntegrityError";
  }
}

// --- Identities ---------------------------------------------------------------------------------------------------

/** A party's public signing identity: both halves, base64url. Pinned by the other party out of band. */
export interface FheIdentity {
  ed25519: string;
  mlDsa65: string;
}
export interface FheSigningKey {
  identity: FheIdentity;
  ed25519: KeyObject;
  mlDsa65: Uint8Array;
}

const b64u = (u: Uint8Array): string => Buffer.from(u).toString("base64url");
const sha256 = (u: Uint8Array | string): string => createHash("sha256").update(u).digest("hex");

/** A fresh hybrid signing key (Ed25519 and ML-DSA-65, independent seeds), in memory only. */
export function newSigningKey(): FheSigningKey {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(ED25519_SPKI_PREFIX.length);
  const ml = ml_dsa65.keygen(new Uint8Array(randomBytes(32)));
  return { identity: { ed25519: b64u(raw), mlDsa65: b64u(ml.publicKey) }, ed25519: privateKey, mlDsa65: ml.secretKey };
}

/** The first 16 hex of SHA-256 over both public keys: how a party is named in logs. */
export const identityId = (id: FheIdentity): string => sha256(`${id.ed25519}.${id.mlDsa65}`).slice(0, 16);
const sameIdentity = (a: FheIdentity, b: FheIdentity): boolean => a.ed25519 === b.ed25519 && a.mlDsa65 === b.mlDsa65;

// --- Headers ------------------------------------------------------------------------------------------------------

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const iso = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/);
const digest = z.strictObject({ sha256: hex64, bytes: z.number().int().positive() });
const identity = z.strictObject({ ed25519: z.string().regex(/^[A-Za-z0-9_-]{43}$/), mlDsa65: z.string().regex(/^[A-Za-z0-9_-]{2603}$/) });
const scheme = z.literal(FHE_SCHEME);

export const KEYS_TYPE = "purser.fhe.keys/v1";
export const REQUEST_TYPE = "purser.fhe.request/v1";
export const RESPONSE_TYPE = "purser.fhe.response/v1";

/**
 * The client's evaluation keys: relinearization and Galois (rotation) keys only. There is no field for a secret key,
 * and the schema is strict: a header with any other field is refused.
 */
export const KeysHeader = z.strictObject({
  type: z.literal(KEYS_TYPE),
  scheme,
  client: identity,
  params: z.strictObject({ n: z.literal(POLY_DEGREE), coeffBits: z.array(z.number().int()), plainModulus: z.literal(String(PLAIN_MODULUS)) }),
  galoisSteps: z.array(z.number().int()),
  createdAt: iso,
  blobs: z.strictObject({ relin: digest, galois: digest }),
}).refine((h) => h.params.coeffBits.join() === COEFF_BITS.join() && h.galoisSteps.join() === GALOIS_STEPS.join(), "the parameters or rotation steps are not this scheme's");
export type KeysHeader = z.infer<typeof KeysHeader>;

const ruleId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
export const RequestHeader = z.strictObject({
  type: z.literal(REQUEST_TYPE),
  scheme,
  /** The id of the key envelope these ciphertexts are under. */
  keys: hex64,
  check: z.enum(FHE_CHECKS as [FheCheck, ...FheCheck[]]),
  /** Which of the evaluator's limits: the evaluator holds the limit itself, in the clear; the client never sends it. */
  ruleId,
  requestId: z.string().regex(/^[0-9a-f]{32}$/),
  issuedAt: iso,
  blobs: z.partialRecord(z.enum(["amount", "total"]), digest),
}).refine((h) => Object.keys(h.blobs).sort().join() === [...CHECK_INPUTS[h.check]].sort().join(), "the ciphertexts are not this check's inputs");
export type RequestHeader = z.infer<typeof RequestHeader>;

export const ResponseHeader = z.strictObject({
  type: z.literal(RESPONSE_TYPE),
  scheme,
  /** The id of the request envelope this answers: a response is bound to exactly one request. */
  request: hex64,
  check: z.enum(FHE_CHECKS as [FheCheck, ...FheCheck[]]),
  ruleId,
  evaluator: identity,
  issuedAt: iso,
  blobs: z.strictObject({ result: digest }),
});
export type ResponseHeader = z.infer<typeof ResponseHeader>;

type AnyHeader = { type: string; blobs: Partial<Record<string, { sha256: string; bytes: number }>> };

// --- Signing ------------------------------------------------------------------------------------------------------

/** Keys sorted at every level: the same header always hashes the same. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

const ctx = new TextEncoder().encode(ENVELOPE_DOMAIN);
/** What both keys sign, and the envelope's id is the SHA-256 of. */
const signedMessage = (h: AnyHeader): Uint8Array => new TextEncoder().encode(`${ENVELOPE_DOMAIN}\n${h.type}\n${sha256(canonicalJson(h))}`);

export interface Envelope<H extends AnyHeader> {
  header: H;
  blobs: Record<string, Uint8Array>;
  /** SHA-256 (hex) of the signed message: what a request's response and a request's keys refer to. */
  id: string;
}

/** Signs a header (whose blob digests the caller filled from `blobs`) and frames it with its blobs. */
export function sealEnvelope<H extends AnyHeader>(header: H, blobs: Record<string, Uint8Array>, key: FheSigningKey): { bytes: Uint8Array; id: string } {
  const names = Object.keys(header.blobs);
  for (const n of names) {
    const b = blobs[n];
    if (!b || b.length !== header.blobs[n]!.bytes || sha256(b) !== header.blobs[n]!.sha256) throw new Error(`blob ${n} does not match its header digest`);
  }
  const msg = signedMessage(header);
  const signature = {
    ed25519: b64u(edSign(null, msg, key.ed25519)),
    mlDsa65: b64u(ml_dsa65.sign(msg, key.mlDsa65, { context: ctx, extraEntropy: false })),
  };
  const meta = Buffer.from(JSON.stringify({ header, signature, blobs: names }));
  const len = Buffer.alloc(4);
  len.writeUInt32BE(meta.length);
  return { bytes: new Uint8Array(Buffer.concat([MAGIC, len, meta, ...names.map((n) => blobs[n]!)])), id: sha256(msg) };
}

/** A blob's digest entry for a header. */
export const digestOf = (b: Uint8Array): { sha256: string; bytes: number } => ({ sha256: sha256(b), bytes: b.length });

function verifyBoth(msg: Uint8Array, sig: { ed25519: string; mlDsa65: string }, who: FheIdentity): boolean {
  try {
    const ed = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(who.ed25519, "base64url")]), format: "der", type: "spki" });
    const edOk = edVerify(null, msg, ed, Buffer.from(sig.ed25519, "base64url"));
    const mlOk = ml_dsa65.verify(Buffer.from(sig.mlDsa65, "base64url"), msg, Buffer.from(who.mlDsa65, "base64url"), { context: ctx });
    return edOk && mlOk; // AND, never OR
  } catch {
    return false;
  }
}

const Meta = z.strictObject({
  header: z.unknown(),
  signature: z.strictObject({ ed25519: z.string().max(200), mlDsa65: z.string().max(5000) }),
  blobs: z.array(z.string().max(16)).max(4),
});

/**
 * Opens an envelope from bytes: frame, header schema, signer, both signatures, then every blob's length and digest.
 * `signerOf` names who must have signed it, from the header (for a response: the pinned evaluator); `caps` the largest
 * size each blob may have. Throws FheIntegrityError, with the reason, on anything else.
 */
export function openEnvelope<H extends AnyHeader>(
  bytes: Uint8Array,
  schema: z.ZodType<H>,
  pinned: FheIdentity,
  caps: Readonly<Record<string, number>>,
  signerOf: (h: H) => FheIdentity | null = () => null,
): Envelope<H> {
  const fail = (why: string): never => { throw new FheIntegrityError(why); };
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < MAGIC.length + 4 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) fail("not a purser.fhe/v1 envelope");
  const metaLen = buf.readUInt32BE(MAGIC.length);
  if (metaLen > MAX_META_BYTES || MAGIC.length + 4 + metaLen > buf.length) fail("the envelope's header is too large or cut short");
  let metaRaw: unknown = undefined;
  try { metaRaw = JSON.parse(buf.subarray(MAGIC.length + 4, MAGIC.length + 4 + metaLen).toString("utf8")); } catch { fail("the envelope's header is not JSON"); }
  const meta = Meta.safeParse(metaRaw);
  if (!meta.success) fail("the envelope's frame is malformed");
  const parsed = schema.safeParse(meta.data!.header);
  if (!parsed.success) fail(`the header is not a valid ${String((meta.data!.header as { type?: unknown } | null)?.type ?? "envelope").slice(0, 40)}: ${parsed.error!.issues[0]?.message ?? "invalid"}`);
  const header = parsed.data!;
  // The signer is pinned, never taken from the message: a header naming another key is refused before verifying.
  const named = signerOf(header);
  if (named && !sameIdentity(named, pinned)) fail("signed by a key other than the pinned one");
  const msg = signedMessage(header);
  if (!verifyBoth(msg, meta.data!.signature, pinned)) fail("the signature does not verify (Ed25519 and ML-DSA-65 must both)");
  const names = meta.data!.blobs;
  if (names.join() !== Object.keys(header.blobs).join()) fail("the frame's parts are not the header's");
  const blobs: Record<string, Uint8Array> = {};
  let at = MAGIC.length + 4 + metaLen;
  for (const n of names) {
    const d = header.blobs[n]!;
    const cap = caps[n];
    if (cap === undefined || d.bytes > cap) fail(`part ${n} is larger than allowed`);
    if (at + d.bytes > buf.length) fail(`part ${n} is cut short`);
    const b = new Uint8Array(buf.subarray(at, at + d.bytes));
    if (sha256(b) !== d.sha256) fail(`part ${n} does not match its signed digest`);
    blobs[n] = b;
    at += d.bytes;
  }
  if (at !== buf.length) fail("bytes after the last part");
  return { header, blobs, id: sha256(msg) };
}

export const KEY_CAPS = { relin: MAX_BLOB_BYTES.relin, galois: MAX_BLOB_BYTES.galois } as const;
export const REQUEST_CAPS = { amount: MAX_BLOB_BYTES.ciphertext, total: MAX_BLOB_BYTES.ciphertext } as const;
export const RESPONSE_CAPS = { result: MAX_BLOB_BYTES.ciphertext } as const;

export const nowIso = (d: Date = new Date()): string => d.toISOString();
export const randomRequestId = (): string => randomBytes(16).toString("hex");
