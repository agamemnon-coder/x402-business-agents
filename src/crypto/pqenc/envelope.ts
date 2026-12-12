// A sealed envelope (docs/security/pq-encryption.md, "The envelope"): what an exported audit pack, an evidence archive
// or a ledger backup becomes when Purser seals it. One file:
//
//   "purser.pqenc\n" (13 bytes) || I2OSP(len(header), 4) || header (canonical JSON, UTF-8) || ciphertext || 16-byte tag
//
// The header says the suite, the tenant and purpose it was sealed for, the content type, when, which recipient key (kid)
// and the KEM ciphertext(s), each named by its KEM. It is not secret; it is authenticated twice over:
//   - the AEAD's additional data is the whole header as written (magic and length too), so changing any byte of it
//     (a tenant, a purpose, a suite, a KEM ciphertext) makes the ciphertext not open;
//   - the HPKE info (RFC 9180) binds the tenant, purpose, suite, content type, time, recipient key id, SHA-256 of
//     every KEM ciphertext and SHA-256 of the recipient's full public key, so the key itself is derived from the whole
//     transcript, beyond what X-Wing's combiner binds (ct_X, pk_X; ML-KEM's ciphertext through its FO transform).
// Before any of that, opening refuses (PqEncError, with its code): a malformed or non-canonical header, an unknown,
// disabled (kill switch) or unavailable suite, an envelope whose suite is not the one the caller expects, a tenant or
// purpose other than the caller's, KEM ciphertexts that are not exactly the suite's (a two-family suite carrying one
// is a downgrade), and a recipient key that is not the one it was sealed to. Header text is data, never instructions.
//
// sealToRecipient and openWithRecipient run synchronous KEMs (X-Wing, FrodoKEM); sealToRecipientAsync and
// openWithRecipientAsync run every suite, including one whose KEM is asynchronous (the pre-standard HQC v5.1, ./hqc.ts).
// Both share every check and every byte of the format; the synchronous ones refuse an asynchronous KEM by name.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { secureRandomBytes } from "../random.js";
import { aeadOpen, aeadSeal, concatBytes, keySchedule, labeledExtract } from "./hpke.js";
import { isAsyncKem, type Kem } from "./kems.js";
import { PqEncError, resolveSuite, SUITE_LOCAL, type ResolvedSuite, type SuiteOptions } from "./suites.js";

export const MAGIC = new TextEncoder().encode("purser.pqenc\n");
export const ENVELOPE_FORMAT = "purser.pqenc/v1";
const MAX_HEADER_BYTES = 64 * 1024;
const LOCAL_SALT_BYTES = 32;
const LOCAL_KEY_BYTES = 32;

/** What a sealed envelope may be for: the purpose is bound into the key, so one never opens as another. */
/** device-sync and secure-message (12 Dec): Purser OS's sync between one person's devices and messages between people
 *  (appliance/workstation/src/e2e/), each a signed item sealed to one recipient key. */
export const PURPOSES = ["audit-pack", "evidence", "proof-bundle", "export", "invoice-archive", "compliance-evidence", "ledger-backup", "d1-backup", "backup-manifest", "file-vault", "password-vault", "device-sync", "secure-message"] as const;
export type Purpose = (typeof PURPOSES)[number];

const b64u = z.string().regex(/^[A-Za-z0-9_-]*$/).max(64 * 1024);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

const HeaderSchema = z.strictObject({
  format: z.literal(ENVELOPE_FORMAT),
  suite: z.string().min(1).max(200),
  tenant: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/),
  purpose: z.enum(PURPOSES),
  content_type: z.string().regex(/^[a-z0-9][a-z0-9.+/-]{0,99}$/),
  created_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/),
  plaintext_bytes: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  recipient: z.strictObject({ kid: hex64, kems: z.array(z.string().min(1).max(64)).max(4) }),
  enc: z.array(z.strictObject({ kem: z.string().min(1).max(64), value: b64u })).max(4),
  salt: b64u.optional(),
});
export type EnvelopeHeader = z.infer<typeof HeaderSchema>;

/** A recipient's public key, as its .pub file gives it (./keys.ts). */
export interface RecipientPublic { suite: string; kems: readonly string[]; kid: string; publicKey: Uint8Array }
/** A recipient's secret key, with its public key (the combiner and the key id need it). */
export interface RecipientSecret extends RecipientPublic { secretKey: Uint8Array }

export interface SealInput {
  plaintext: Uint8Array;
  tenant: string;
  purpose: Purpose;
  /** What the plaintext is, e.g. application/json or application/vnd.sqlite3. */
  contentType: string;
  now?: Date;
}

/** What the caller expects of an envelope before it is opened: anything else is refused. */
export interface OpenExpect { tenant: string; purpose: Purpose; suite?: string }

const enc = new TextEncoder();
const sha256 = (b: Uint8Array) => new Uint8Array(createHash("sha256").update(b).digest());
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const toB64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

/** The key id of a KEM public key: SHA-256 over a label, the KEM ids and the key. Names it; tells nothing secret. */
export function recipientKid(kems: readonly string[], publicKey: Uint8Array): string {
  return hex(sha256(concatBytes(enc.encode(`purser.pqenc/kid/v1\n${kems.join("+")}\n`), publicKey)));
}

/** The key id of a local key: HMAC under the key itself, so it names the key and reveals nothing of it. */
export function localKid(key: Uint8Array): string {
  return createHmac("sha256", key).update("purser.pqenc/local-kid/v1").digest("hex");
}

function lp(b: Uint8Array): Uint8Array {
  const n = new Uint8Array(4);
  new DataView(n.buffer).setUint32(0, b.length);
  return concatBytes(n, b);
}

/** The HPKE info: every header field that is not a KEM ciphertext, SHA-256 of all the ciphertexts, and of the recipient's key. */
function info(h: EnvelopeHeader, encAll: Uint8Array, recipientKey: Uint8Array): Uint8Array {
  const fields = [ENVELOPE_FORMAT, h.suite, h.tenant, h.purpose, h.content_type, h.created_at, String(h.plaintext_bytes), h.recipient.kid, h.recipient.kems.join("+"), h.salt ?? ""];
  return concatBytes(enc.encode("purser.pqenc/info/v1"), ...fields.map((f) => lp(enc.encode(f))), lp(sha256(encAll)), lp(sha256(recipientKey)));
}

/** The header as it is written: keys in this fixed order, no spaces. Opening requires exactly these bytes. */
function canonicalHeader(h: EnvelopeHeader): Uint8Array {
  const ordered = {
    format: h.format, suite: h.suite, tenant: h.tenant, purpose: h.purpose, content_type: h.content_type, created_at: h.created_at,
    plaintext_bytes: h.plaintext_bytes, recipient: { kid: h.recipient.kid, kems: h.recipient.kems }, enc: h.enc.map((e) => ({ kem: e.kem, value: e.value })),
    ...(h.salt !== undefined ? { salt: h.salt } : {}),
  };
  return enc.encode(JSON.stringify(ordered));
}

function frame(header: Uint8Array): Uint8Array {
  return concatBytes(MAGIC, lp(header));
}

function checkInput(i: SealInput): void {
  const probe = HeaderSchema.shape;
  if (!probe.tenant.safeParse(i.tenant).success) throw new PqEncError("malformed", "the tenant id must be 1 to 128 characters of letters, digits and . _ : @ -");
  if (!probe.purpose.safeParse(i.purpose).success) throw new PqEncError("malformed", `the purpose must be one of ${PURPOSES.join(", ")}`);
  if (!probe.content_type.safeParse(i.contentType).success) throw new PqEncError("malformed", "the content type must be a lower-case media type");
}

function sealHeaderAndBody(suite: ResolvedSuite, h: EnvelopeHeader, sharedSecret: Uint8Array, encAll: Uint8Array, recipientKey: Uint8Array, plaintext: Uint8Array): Uint8Array {
  const header = canonicalHeader(h);
  if (header.length > MAX_HEADER_BYTES) throw new PqEncError("malformed", "the header is too large");
  const framed = frame(header);
  const ks = keySchedule(suite.suiteId, sharedSecret, info(h, encAll, recipientKey), suite.kind === "kem" ? suite.kdf : "sha256");
  return concatBytes(framed, aeadSeal(ks.key, ks.baseNonce, framed, plaintext));
}

type KemSuite = Extract<ResolvedSuite, { kind: "kem" }>;

/** The suite's KEM when it is synchronous; a suite whose KEM is asynchronous is refused, naming the function to use. */
export function syncKemOf(suite: KemSuite, asyncName: string): Kem {
  if (isAsyncKem(suite.kem)) throw new PqEncError("suite_unavailable", `the suite ${suite.id} has an asynchronous KEM (${suite.kem.id}): use ${asyncName}`);
  return suite.kem;
}

/** Every check before sealing to a recipient: the input, the suite (kill switch first), the key's KEMs, length and id. */
function recipientSuite(input: SealInput, recipient: RecipientPublic, o: SuiteOptions): KemSuite {
  checkInput(input);
  const suite = resolveSuite(recipient.suite, o);
  if (suite.kind !== "kem") throw new PqEncError("bad_key", `${recipient.suite} is not a public-key suite`);
  if (recipient.kems.join("+") !== suite.kems.join("+")) throw new PqEncError("bad_key", `the recipient key is for ${recipient.kems.join("+")}, the suite needs ${suite.kems.join("+")}`);
  if (recipient.publicKey.length !== suite.kem.publicKeyBytes) throw new PqEncError("bad_key", `the recipient public key is ${recipient.publicKey.length} bytes, not ${suite.kem.publicKeyBytes}`);
  if (recipientKid(suite.kems, recipient.publicKey) !== recipient.kid) throw new PqEncError("bad_key", "the recipient key id does not match its public key");
  return suite;
}

/** Seals to a recipient's public key under the recipient's suite (X-Wing by default; two-family when enabled). */
export function sealToRecipient(input: SealInput, recipient: RecipientPublic, o: SuiteOptions = {}): Uint8Array {
  const suite = recipientSuite(input, recipient, o);
  const kem = syncKemOf(suite, "sealToRecipientAsync");
  const { enc: encAll, sharedSecret } = kem.encap(recipient.publicKey, secureRandomBytes(kem.encapRandomBytes));
  return finishRecipientSeal(input, recipient, suite, encAll, sharedSecret);
}

/** sealToRecipient for every suite, including one whose KEM is asynchronous (the pre-standard HQC v5.1). */
export async function sealToRecipientAsync(input: SealInput, recipient: RecipientPublic, o: SuiteOptions = {}): Promise<Uint8Array> {
  const suite = recipientSuite(input, recipient, o);
  const { enc: encAll, sharedSecret } = await suite.kem.encap(recipient.publicKey, secureRandomBytes(suite.kem.encapRandomBytes));
  return finishRecipientSeal(input, recipient, suite, encAll, sharedSecret);
}

function finishRecipientSeal(input: SealInput, recipient: RecipientPublic, suite: KemSuite, encAll: Uint8Array, sharedSecret: Uint8Array): Uint8Array {
  // Each KEM's ciphertext separately in the header, named: a two-family envelope says what it carries.
  const parts: EnvelopeHeader["enc"] = [];
  let off = 0;
  for (const k of suite.parts) { parts.push({ kem: k.id, value: toB64u(encAll.subarray(off, off + k.encBytes)) }); off += k.encBytes; }
  const h: EnvelopeHeader = {
    format: ENVELOPE_FORMAT, suite: suite.id, tenant: input.tenant, purpose: input.purpose, content_type: input.contentType,
    created_at: (input.now ?? new Date()).toISOString(), plaintext_bytes: input.plaintext.length,
    recipient: { kid: recipient.kid, kems: [...suite.kems] }, enc: parts,
  };
  return sealHeaderAndBody(suite, h, sharedSecret, encAll, recipient.publicKey, input.plaintext);
}

function localSecret(suite: ResolvedSuite, key: Uint8Array, salt: Uint8Array): Uint8Array {
  if (!(key instanceof Uint8Array) || key.length !== LOCAL_KEY_BYTES) throw new PqEncError("bad_key", `a local key is ${LOCAL_KEY_BYTES} bytes`);
  return labeledExtract(suite.suiteId, salt, "local_key", key);
}

/** Seals with a local 256-bit key (the owner's, from the environment or a TPM-sealed file): ledger backups at rest. */
export function sealWithLocalKey(input: SealInput, key: Uint8Array, o: SuiteOptions = {}): Uint8Array {
  checkInput(input);
  const suite = resolveSuite(SUITE_LOCAL, o);
  const salt = secureRandomBytes(LOCAL_SALT_BYTES);
  const secret = localSecret(suite, key, salt);
  const kid = localKid(key);
  const h: EnvelopeHeader = {
    format: ENVELOPE_FORMAT, suite: suite.id, tenant: input.tenant, purpose: input.purpose, content_type: input.contentType,
    created_at: (input.now ?? new Date()).toISOString(), plaintext_bytes: input.plaintext.length,
    recipient: { kid, kems: [] }, enc: [], salt: toB64u(salt),
  };
  return sealHeaderAndBody(suite, h, secret, new Uint8Array(0), new Uint8Array(0), input.plaintext);
}

export interface Parsed { header: EnvelopeHeader; framed: Uint8Array; body: Uint8Array }

/** Parses an envelope's frame and header (untrusted bytes) without opening it: a malformed one is refused. */
export function parseEnvelope(bytes: Uint8Array): Parsed {
  const bad = (why: string): never => { throw new PqEncError("malformed", why); };
  if (!(bytes instanceof Uint8Array) || bytes.length < MAGIC.length + 4) bad("not a Purser sealed envelope (too short)");
  if (!MAGIC.every((b, i) => bytes[i] === b)) bad("not a Purser sealed envelope (no purser.pqenc magic)");
  const len = new DataView(bytes.buffer, bytes.byteOffset + MAGIC.length, 4).getUint32(0);
  if (len === 0 || len > MAX_HEADER_BYTES) bad(`header length ${len} is out of range`);
  const end = MAGIC.length + 4 + len;
  if (bytes.length < end + 16) bad("the envelope is cut short");
  const headerBytes = bytes.subarray(MAGIC.length + 4, end);
  let json: unknown;
  try { json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(headerBytes)); } catch { bad("the header is not UTF-8 JSON"); }
  const r = HeaderSchema.safeParse(json);
  if (!r.success) bad(`the header does not parse: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}`);
  const header = r.data!;
  // Canonical bytes only: what a reader sees is exactly what was authenticated (no duplicate keys, no reordering).
  const canon = canonicalHeader(header);
  if (canon.length !== headerBytes.length || !timingSafeEqual(canon, headerBytes)) bad("the header is not in canonical form");
  return { header, framed: bytes.subarray(0, end), body: bytes.subarray(end) };
}

/** The structural checks every open makes before decrypting: suite, expectations, KEM ciphertexts, recipient. */
function precheck(p: Parsed, expect: OpenExpect, o: SuiteOptions): ResolvedSuite {
  const h = p.header;
  if (expect.suite !== undefined && h.suite !== expect.suite) {
    throw new PqEncError("suite_mismatch", `sealed under ${h.suite}, ${expect.suite} expected: refused`);
  }
  const suite = resolveSuite(h.suite, o);
  if (h.tenant !== expect.tenant) throw new PqEncError("tenant_mismatch", `sealed for tenant ${h.tenant}, not ${expect.tenant}`);
  if (h.purpose !== expect.purpose) throw new PqEncError("purpose_mismatch", `sealed as ${h.purpose}, not ${expect.purpose}`);
  const want = suite.kems.join("+");
  if (h.recipient.kems.join("+") !== want || h.enc.map((e) => e.kem).join("+") !== want) {
    throw new PqEncError("downgrade", `the suite ${h.suite} needs a ciphertext for each of ${want || "(none)"}; the envelope carries ${h.enc.map((e) => e.kem).join("+") || "none"} for a key of ${h.recipient.kems.join("+") || "none"}`);
  }
  if (suite.kind === "kem") {
    suite.parts.forEach((k, i) => {
      const n = fromB64u(h.enc[i]!.value).length;
      if (n !== k.encBytes) throw new PqEncError("downgrade", `the ${k.id} ciphertext is ${n} bytes, not ${k.encBytes}`);
    });
    if (h.salt !== undefined) throw new PqEncError("malformed", "a public-key envelope carries no salt");
  } else if (h.salt === undefined || fromB64u(h.salt).length !== LOCAL_SALT_BYTES) {
    throw new PqEncError("malformed", "a local-key envelope carries a 32-byte salt");
  }
  return suite;
}

function decrypt(p: Parsed, suite: ResolvedSuite, secret: Uint8Array, encAll: Uint8Array, recipientKey: Uint8Array): Uint8Array {
  const ks = keySchedule(suite.suiteId, secret, info(p.header, encAll, recipientKey), suite.kind === "kem" ? suite.kdf : "sha256");
  const plain = aeadOpen(ks.key, ks.baseNonce, p.framed, p.body);
  if (!plain) throw new PqEncError("decrypt_failed", "the envelope does not open with this key (changed in transit, or sealed to another key): refused");
  if (plain.length !== p.header.plaintext_bytes) throw new PqEncError("decrypt_failed", "the plaintext is not the length the header says");
  return plain;
}

/** Every check before decapsulating: the envelope, the suite, the caller's expectations, the recipient key. */
function recipientOpen(bytes: Uint8Array, recipient: RecipientSecret, expect: OpenExpect, o: SuiteOptions): { p: Parsed; suite: KemSuite; encAll: Uint8Array } {
  const p = parseEnvelope(bytes);
  const suite = precheck(p, expect, o);
  if (suite.kind !== "kem") throw new PqEncError("wrong_recipient", `sealed with a local key (${p.header.suite}), not to a recipient key`);
  if (recipient.suite !== suite.id || recipientKid(suite.kems, recipient.publicKey) !== recipient.kid) throw new PqEncError("bad_key", "the recipient key file does not match its own key id or suite");
  if (p.header.recipient.kid !== recipient.kid) throw new PqEncError("wrong_recipient", `sealed to key ${p.header.recipient.kid.slice(0, 16)}…, not to ${recipient.kid.slice(0, 16)}…`);
  return { p, suite, encAll: concatBytes(...p.header.enc.map((e) => fromB64u(e.value))) };
}

/** Opens an envelope sealed to this recipient: the plaintext, or a refusal (PqEncError). */
export function openWithRecipient(bytes: Uint8Array, recipient: RecipientSecret, expect: OpenExpect, o: SuiteOptions = {}): { plaintext: Uint8Array; header: EnvelopeHeader } {
  const { p, suite, encAll } = recipientOpen(bytes, recipient, expect, o);
  const secret = syncKemOf(suite, "openWithRecipientAsync").decap(encAll, recipient.secretKey, recipient.publicKey);
  return { plaintext: decrypt(p, suite, secret, encAll, recipient.publicKey), header: p.header };
}

/** openWithRecipient for every suite, including one whose KEM is asynchronous (the pre-standard HQC v5.1). */
export async function openWithRecipientAsync(bytes: Uint8Array, recipient: RecipientSecret, expect: OpenExpect, o: SuiteOptions = {}): Promise<{ plaintext: Uint8Array; header: EnvelopeHeader }> {
  const { p, suite, encAll } = recipientOpen(bytes, recipient, expect, o);
  const secret = await suite.kem.decap(encAll, recipient.secretKey, recipient.publicKey);
  return { plaintext: decrypt(p, suite, secret, encAll, recipient.publicKey), header: p.header };
}

/** Opens an envelope sealed with this local key: the plaintext, or a refusal (PqEncError). */
export function openWithLocalKey(bytes: Uint8Array, key: Uint8Array, expect: OpenExpect, o: SuiteOptions = {}): { plaintext: Uint8Array; header: EnvelopeHeader } {
  const p = parseEnvelope(bytes);
  const suite = precheck(p, expect, o);
  if (suite.kind !== "local") throw new PqEncError("wrong_recipient", `sealed to a recipient key (${p.header.suite}), not with a local key`);
  const secret = localSecret(suite, key, fromB64u(p.header.salt!));
  if (p.header.recipient.kid !== localKid(key)) throw new PqEncError("wrong_recipient", "sealed with another local key");
  return { plaintext: decrypt(p, suite, secret, new Uint8Array(0), new Uint8Array(0)), header: p.header };
}

