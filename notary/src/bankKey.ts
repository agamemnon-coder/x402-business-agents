// The notary's half of the bank-key quorum (docs/security/bank-key-quorum.md; Purser's half is src/bankkey/, and
// test/bank-key-quorum.test.ts holds the two to the same bytes). Written apart, as the rest of the notary is: it imports
// nothing from Purser.
//
// The notary holds ONE Shamir share of the company's Airwallex payout credential, sealed at rest to its own X-Wing key
// (NOTARY_DATA_DIR/notary-bank-key-x-wing.seed, 0600), installed on its own console from the owner's ceremony together
// with the manifest (who holds which share, who may receive one, the window). Never over the network: Cloudflare cannot
// install a manifest that names an executor of its own. Per payment, on POST /v1/bank-key/release, it releases its
// share only when, from what IT holds:
//   1. the manifest named is the one installed for the company, and this notary holds a share of it;
//   2. the request comes from an executor the manifest pins (its Ed25519 AND ML-DSA-65 identity keys both sign the same
//      bytes: the one-use key the share will be sealed to, the nonce, the terms hash and the request id; neither alone
//      counts), sent within 120 s of this clock. A manifest installed before executors pinned an ML-DSA-65 key is still
//      answered on the v2 request (Ed25519 only); one that pins it answers only v3, so a v2 request is refused;
//   3. the payment passes every check it makes before co-signing (notarize.ts paymentChecks: the canonical terms and their
//      recomputed hash, a payment kind, the signed request id, the window, the currency, the most for one payment, the
//      payee on the CFO's allow-list); one cent changed and the hash differs: refused;
//   4. above the first tier: the CFO's passkeys verify against the keys IT pinned, and the tier's quorum of distinct pinned notaries co-signed exactly these terms, this request id, under the
//      enrolment in force, each co-signature checked here with both halves; at or below the first tier (a payment code
//      approves within the CFO's limit, no passkey): the day's total this notary released below the tier stays within the
//      manifest's alone_day_max;
//   5. it never answered this nonce (a replay gets nothing), and never released for this request id for another payment
//      (another payee, amount or currency), for these terms under another request id, or to another executor. For exactly
//      the same payment under the same request id, on the same approval or on a new one the CFO signed after it ran out,
//      it releases again once its last share no longer opens, MAX_RELEASES times in all: until 24 Dec 2026 never, so one
//      notary off at the wrong moment, or a failed login at the bank, left a bill without a key for good. Not a way to
//      pay twice: the bank makes one transfer per request id, and the ledger gives no key to a payout that was begun with
//      one and may be at the bank (src/bankkey/vault.ts bankKeyUsedRefusal).
// Only then: its share, opened in memory, sealed to the executor's one-use key bound to (company, manifest, terms hash,
// request id, nonce, not-after, its key id, the executor key's id), and wiped; the release record signed with both of
// its keys and appended, fsynced, to its hash-chained release log BEFORE it answers. The log names hashes and ids only.

import { createHash, createHmac, createCipheriv, createDecipheriv, createPublicKey, verify as edVerify } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { both, cosignatureVerifies, type Cosignature } from "./cosign.js";
import { canonical, cents, HEX64, ISO_UTC, REQUEST_ID, sha256Hex, B64URL, MONEY } from "./canonical.js";
import { approvedBy, assertionSchema } from "./enrolment.js";
import { checkPrivate } from "./keys.js";
import { paymentChecks, type NotaryDeps, type Refusal } from "./notarize.js";
import { append, readLines } from "./store.js";

export const BANK_KEY_FORMAT = "purser.bank-key/v1";
export const RELEASE_CONTEXT = "purser.bank-key/release/v1";
export const BANK_KEY_KEM_FILE = "notary-bank-key-x-wing.seed";
export const SENT_SKEW_MS = 120_000;
/** The most releases for one payment; then a person settles it (docs/security/bank-key-quorum.md, "A payment that waits"). */
export const MAX_RELEASES = 5;
const enc = new TextEncoder();
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const unb64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const concat = (...p: Uint8Array[]) => new Uint8Array(Buffer.concat(p));
const u16 = (n: number) => new Uint8Array([n >> 8, n & 0xff]);
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
const wipe = (...b: (Uint8Array | null | undefined)[]) => { for (const x of b) x?.fill(0); };

// --- RFC 9180 base mode, one message: X-Wing (0x647a), HKDF-SHA256, AES-256-GCM -----------------------------------------

const SUITE = concat(enc.encode("HPKE"), u16(0x647a), u16(0x0001), u16(0x0002));
const HPKE_V1 = enc.encode("HPKE-v1");
const extract = (salt: Uint8Array, ikm: Uint8Array) => new Uint8Array(createHmac("sha256", salt.length ? salt : new Uint8Array(32)).update(ikm).digest());
function expand(prk: Uint8Array, info: Uint8Array, length: number): Uint8Array {
  const out: Uint8Array[] = [];
  let t = new Uint8Array(0);
  for (let i = 1; out.reduce((n, b) => n + b.length, 0) < length; i++) { t = new Uint8Array(createHmac("sha256", prk).update(concat(t, info, new Uint8Array([i]))).digest()); out.push(t); }
  return concat(...out).slice(0, length);
}
const labeledExtract = (salt: Uint8Array, label: string, ikm: Uint8Array) => extract(salt, concat(HPKE_V1, SUITE, enc.encode(label), ikm));
const labeledExpand = (prk: Uint8Array, label: string, info: Uint8Array, len: number) => expand(prk, concat(u16(len), HPKE_V1, SUITE, enc.encode(label), info), len);
function schedule(shared: Uint8Array, info: Uint8Array): { key: Uint8Array; nonce: Uint8Array } {
  const empty = new Uint8Array(0);
  const ctx = concat(new Uint8Array([0]), labeledExtract(empty, "psk_id_hash", empty), labeledExtract(empty, "info_hash", info));
  const secret = labeledExtract(shared, "secret", empty);
  try { return { key: labeledExpand(secret, "key", ctx, 32), nonce: labeledExpand(secret, "base_nonce", ctx, 12) }; } finally { wipe(secret); }
}

/** "purser.bank-key/v1/" ‖ kind ‖ 0x00 ‖ each field as a 4-byte length and its UTF-8 (as src/bankkey/wire.ts framed). */
export function framed(kind: string, fields: readonly string[]): Uint8Array {
  return concat(enc.encode(`${BANK_KEY_FORMAT}/${kind}`), new Uint8Array([0]), ...fields.flatMap((f) => { const b = enc.encode(f); return [u32(b.length), b]; }));
}
export const storeBinding = (b: { company: string; manifest_sha256: string; notary_key_id: string; kem_kid: string }) => framed("store", [b.company, b.manifest_sha256, b.notary_key_id, b.kem_kid]);
export const releaseBinding = (b: { company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string; not_after: string; notary_key_id: string; executor_kid: string }) =>
  framed("release-seal", [b.company, b.manifest_sha256, b.terms_sha256, b.request_id, b.nonce, b.not_after, b.notary_key_id, b.executor_kid]);
const executorKeyMessage = (r: { company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string; executor_kid: string; sent_at: string }) =>
  framed("executor-key", [r.company, r.manifest_sha256, r.terms_sha256, r.request_id, r.nonce, r.executor_kid, r.sent_at]);
/** The v3 request's bytes, signed by BOTH of the executor's pinned keys (ML-DSA-65 under EXECUTOR_CONTEXT): a new kind, so a v2 signature is not one. */
export const EXECUTOR_CONTEXT = "purser.bank-key/executor-key/v3";
export const executorKeyMessageV3 = (r: { company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string; executor: string; executor_kid: string; sent_at: string }) =>
  framed("executor-key-v3", [BANK_KEY_RELEASE_V3, r.company, r.manifest_sha256, r.terms_sha256, r.request_id, r.nonce, r.executor, r.executor_kid, r.sent_at]);
export const releaseMessage = (r: { company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string; executor_kid: string; sealed_sha256: string; released_at: string; not_after: string; key_id: string }) =>
  framed("release", [r.company, r.manifest_sha256, r.terms_sha256, r.request_id, r.nonce, r.executor_kid, r.sealed_sha256, r.released_at, r.not_after, r.key_id]);

export interface Sealed { enc: string; ct: string }

export function sealBound(publicKey: Uint8Array, plain: Uint8Array, binding: Uint8Array): Sealed {
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(publicKey);
  const ks = schedule(sharedSecret, binding);
  try {
    const c = createCipheriv("aes-256-gcm", ks.key, ks.nonce, { authTagLength: 16 }).setAAD(binding);
    return { enc: b64u(cipherText), ct: b64u(concat(c.update(plain), c.final(), c.getAuthTag())) };
  } finally { wipe(sharedSecret, ks.key); }
}

export function openBound(secretKey: Uint8Array, s: Sealed, binding: Uint8Array): Uint8Array | null {
  let ss: Uint8Array;
  try { ss = ml_kem768_x25519.decapsulate(unb64u(s.enc), secretKey); } catch { return null; }
  const ks = schedule(ss, binding);
  try {
    const sealed = unb64u(s.ct);
    if (sealed.length < 16) return null;
    const d = createDecipheriv("aes-256-gcm", ks.key, ks.nonce, { authTagLength: 16 }).setAAD(binding);
    d.setAuthTag(sealed.subarray(sealed.length - 16));
    try { return concat(d.update(sealed.subarray(0, sealed.length - 16)), d.final()); } catch { return null; }
  } finally { wipe(ss, ks.key); }
}

/** The id of an X-Wing public key, as Purser names one (purser.pqenc/kid/v1). */
export const kemKid = (pk: Uint8Array): string => createHash("sha256").update(concat(enc.encode("purser.pqenc/kid/v1\nx-wing\n"), pk)).digest("hex");

// --- The notary's bank-key KEM key ---------------------------------------------------------------------------------------

export interface BankKeyKem { publicKey: Uint8Array; secretKey: Uint8Array; kid: string }

/** The X-Wing key shares are sealed to: its 32-byte seed made once in `dir` (0600, never overwritten). */
export function loadOrCreateBankKeyKem(dir: string): BankKeyKem {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, BANK_KEY_KEM_FILE);
  if (!existsSync(path)) {
    const fd = openSync(path, "wx", 0o600);
    try { writeSync(fd, `${Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("hex")}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  }
  checkPrivate(path);
  const hex = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`${BANK_KEY_KEM_FILE} is not a 32-byte seed in hex`);
  const { publicKey, secretKey } = ml_kem768_x25519.keygen(Buffer.from(hex, "hex"));
  return { publicKey, secretKey, kid: kemKid(publicKey) };
}

// --- The manifest, the store -----------------------------------------------------------------------------------------------

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/;
const HEX = (n: number) => z.string().regex(new RegExp(`^[0-9a-f]{${n}}$`));
export const manifestSchema = z.strictObject({
  format: z.literal(BANK_KEY_FORMAT),
  company: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/),
  rail: z.literal("airwallex"),
  credential: z.literal("airwallex-scoped-api-key"),
  currency: z.string().regex(/^[A-Z]{3}$/),
  set_id: HEX(32), commitment: HEX(64),
  k: z.enum(["2", "3", "4", "5"]), n: z.enum(["2", "3", "4", "5"]),
  notaries: z.array(z.strictObject({ name: z.string().regex(NAME), key_id: HEX(16), kem_kid: HEX(64), x: z.enum(["1", "2", "3", "4", "5"]) })).min(2).max(5),
  /** ml_dsa_65: the executor's ML-DSA-65 identity key (raw, base64url). Absent only on a manifest sealed before it was pinned. */
  executors: z.array(z.strictObject({ name: z.string().regex(NAME), ed25519: z.string().regex(B64URL), ml_dsa_65: z.string().regex(B64URL).optional() })).min(1).max(5),
  window_seconds: z.enum(["60", "120", "300"]),
  alone_day_max: z.string().regex(MONEY),
  created_at: z.string().regex(ISO_UTC),
});
export type BankKeyManifest = z.infer<typeof manifestSchema>;
const sealedSchema = z.strictObject({ enc: z.string().regex(B64URL).max(2000), ct: z.string().regex(B64URL).max(4000) });
export const installSchema = z.strictObject({
  manifest: z.string().min(2).max(16 * 1024),
  share: z.strictObject({ format: z.literal(BANK_KEY_FORMAT), company: z.string(), manifest_sha256: z.string().regex(HEX64), notary: z.string().regex(NAME), key_id: HEX(16), kem_kid: HEX(64), sealed: sealedSchema }),
});

const vaultLine = z.strictObject({ type: z.literal("vault"), company: z.string(), manifest: z.string(), manifest_sha256: z.string().regex(HEX64), sealed: sealedSchema, installed_at: z.string().regex(ISO_UTC) });
const releaseLine = z.strictObject({
  type: z.literal("release"), seq: z.string().regex(/^\d+$/), prev_sha256: z.string().regex(HEX64), company: z.string(), manifest_sha256: z.string().regex(HEX64),
  terms_sha256: z.string().regex(HEX64), request_id: z.string().regex(REQUEST_ID), nonce_sha256: z.string().regex(HEX64), executor: z.string(), executor_kid: HEX(64),
  /** Which payment it was (paymentSha), since 24 Dec 2026; a line without it answers for its own terms only. */
  payment_sha256: z.string().regex(HEX64).optional(),
  below_tier_cents: z.string().regex(/^\d+$/), released_at: z.string().regex(ISO_UTC), not_after: z.string().regex(ISO_UTC), release_sha256: z.string().regex(HEX64),
});
type VaultRecord = z.infer<typeof vaultLine> & { m: BankKeyManifest };
type ReleaseRecord = z.infer<typeof releaseLine>;
const ZERO = "0".repeat(64);

/** The notary's bank-key files: the installed manifests with their sealed shares, and the hash-chained release log. */
export class BankKeyStore {
  private readonly vaults = new Map<string, VaultRecord>();
  private readonly releases: ReleaseRecord[] = [];
  private readonly vaultPath: string;
  private readonly releasePath: string;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.vaultPath = join(dir, "bankkey-vaults.jsonl");
    this.releasePath = join(dir, "bankkey-releases.jsonl");
    for (const raw of readLines(this.vaultPath)) { const r = vaultLine.parse(raw); this.vaults.set(r.company, { ...r, m: manifestSchema.parse(JSON.parse(r.manifest)) }); }
    let prev = ZERO;
    for (const raw of readLines(this.releasePath)) {
      const r = releaseLine.parse(raw);
      if (r.prev_sha256 !== prev || r.seq !== String(this.releases.length)) throw new Error(`${this.releasePath}: the release log's chain is broken at line ${this.releases.length + 1}; a person checks the file before the notary starts`);
      prev = sha256Hex(canonical(r));
      this.releases.push(r);
    }
  }

  vault(company: string): VaultRecord | null { return this.vaults.get(company) ?? null; }

  addVault(r: Omit<z.infer<typeof vaultLine>, "type">): void {
    const line = vaultLine.parse({ type: "vault", ...r });
    append(this.vaultPath, line);
    this.vaults.set(line.company, { ...line, m: manifestSchema.parse(JSON.parse(line.manifest)) });
  }

  /** Every release already given for this request id, these terms or this nonce (for this company). */
  releasesFor(company: string, o: { request_id: string; terms_sha256: string; nonce_sha256: string }): ReleaseRecord[] {
    return this.releases.filter((r) => r.company === company && (r.request_id === o.request_id || r.terms_sha256 === o.terms_sha256 || r.nonce_sha256 === o.nonce_sha256));
  }

  /**
   * What this notary released below the first tier for `company` on the UTC day of `at`, in cents: each payment once,
   * however often its key was released (one request id, one transfer). `except`: the request id being asked for now.
   */
  releasedBelowTier(company: string, at: Date, except?: string): bigint {
    const day = at.toISOString().slice(0, 10);
    const of = new Map<string, bigint>();
    for (const r of this.releases) if (r.company === company && r.released_at.slice(0, 10) === day && r.request_id !== except) of.set(r.request_id, BigInt(r.below_tier_cents));
    return [...of.values()].reduce((n, x) => n + x, 0n);
  }

  /** Appends a release, chained to the one before it, fsynced before the share leaves. */
  recordRelease(r: Omit<ReleaseRecord, "type" | "seq" | "prev_sha256">): ReleaseRecord {
    const prev = this.releases.length ? sha256Hex(canonical(this.releases.at(-1)!)) : ZERO;
    const line = releaseLine.parse({ type: "release", seq: String(this.releases.length), prev_sha256: prev, ...r });
    append(this.releasePath, line);
    this.releases.push(line);
    return line;
  }

  /** The head of the release log: how many releases, and the hash of the last line (what an auditor compares). */
  head(): { size: number; head_sha256: string } {
    return { size: this.releases.length, head_sha256: this.releases.length ? sha256Hex(canonical(this.releases.at(-1)!)) : ZERO };
  }
}

export interface BankKeyNotary { kem: BankKeyKem; store: BankKeyStore }

// --- Install (the console only) ---------------------------------------------------------------------------------------------

export type InstallResult = { ok: true; company: string; manifest_sha256: string; x: string } | Refusal;
const refuse = (status: Refusal["status"], code: string, reason: string): Refusal => ({ ok: false, status, code, reason });

/** Installs this notary's sealed share and the manifest, on its own console. A company's vault is replaced only with `replace`. */
export function installBankKey(d: NotaryDeps, bk: BankKeyNotary, body: unknown, o: { replace: boolean }): InstallResult {
  const p = installSchema.safeParse(body);
  if (!p.success) return refuse(400, "bad_request", "an install is the manifest's canonical text and this notary's sealed share file");
  let m: BankKeyManifest;
  try {
    const raw = JSON.parse(p.data.manifest) as unknown;
    if (canonical(raw) !== p.data.manifest) return refuse(400, "not_canonical", "the manifest is not in canonical form");
    m = manifestSchema.parse(raw);
  } catch { return refuse(400, "bad_manifest", "the manifest is not a purser.bank-key/v1 manifest"); }
  if (!m.executors.every((e) => e.ml_dsa_65 !== undefined && Buffer.from(e.ml_dsa_65, "base64url").length === ML_DSA_65_PUBLIC && Buffer.from(e.ed25519, "base64url").length === 32)) {
    return refuse(403, "executor_not_hybrid", "every executor the manifest pins needs an Ed25519 and an ML-DSA-65 identity key (32 and 1952 bytes): seal the bank key again with both");
  }
  const sha = sha256Hex(p.data.manifest);
  const s = p.data.share;
  if (s.manifest_sha256 !== sha || s.company !== m.company) return refuse(409, "manifest_mismatch", "the share is sealed for another manifest or company");
  const now = d.now();
  const enrolled = d.store.active(m.company, now);
  if (!enrolled) return refuse(403, "not_enrolled", "enrol the company with this notary first: the bank key is released only under its enrolment");
  if (enrolled.enrolment.policy.currency !== m.currency) return refuse(403, "policy_currency", "the manifest's currency is not the enrolment's");
  const me = m.notaries.find((n) => n.key_id === d.keys.keyId);
  if (!me || s.key_id !== d.keys.keyId || s.notary !== me.name) return refuse(403, "not_in_manifest", `this notary (key ${d.keys.keyId}) holds no share of this bank key`);
  if (me.kem_kid !== bk.kem.kid || s.kem_kid !== bk.kem.kid) return refuse(403, "wrong_kem_key", "the share is sealed to another bank-key KEM key than this notary's");
  if (!enrolled.enrolment.quorum.notaries.some((n) => n.key_id === me.key_id && n.name === me.name)) return refuse(403, "not_in_quorum", "the manifest names this notary otherwise than the enrolment's quorum does");
  // It must open here (proof the share is this notary's), and its header must be share x of the manifest's set.
  const plain = openBound(bk.kem.secretKey, s.sealed, storeBinding({ company: m.company, manifest_sha256: sha, notary_key_id: d.keys.keyId, kem_kid: bk.kem.kid }));
  if (!plain) return refuse(403, "does_not_open", "the share does not open with this notary's key under this manifest");
  const fits = plain.length > 56 && Buffer.from(plain.subarray(0, 4)).toString() === "PBKS" && Buffer.from(plain.subarray(5, 21)).toString("hex") === m.set_id
    && String(plain[21]) === m.k && String(plain[22]) === m.n && String(plain[23]) === me.x && Buffer.from(plain.subarray(24, 56)).toString("hex") === m.commitment;
  wipe(plain);
  if (!fits) return refuse(403, "not_this_share", `the sealed share is not share ${me.x} of the manifest's set`);
  if (bk.store.vault(m.company) && !o.replace) return refuse(409, "already_installed", "a bank key is installed for this company: replace it only with --replace, on this console");
  bk.store.addVault({ company: m.company, manifest: p.data.manifest, manifest_sha256: sha, sealed: s.sealed, installed_at: now.toISOString() });
  return { ok: true, company: m.company, manifest_sha256: sha, x: me.x };
}

// --- Release ----------------------------------------------------------------------------------------------------------------

const cosignatureSchema = z.strictObject({
  scheme: z.literal("ed25519+ml-dsa-65"), key_id: HEX(16), terms_sha256: z.string().regex(HEX64), policy_sha256: z.string().regex(HEX64),
  request_id: z.string().regex(REQUEST_ID), notarized_at: z.string().regex(ISO_UTC), ed25519: z.string().regex(B64URL).max(200), ml_dsa_65: z.string().regex(B64URL).max(6000),
});
/**
 * The release request's wire version: as the notarize request (./notarize.ts NOTARIZE_V, PAP-1 section 9.3), it carries
 * each CFO signature's bound post-quantum leg and the company's hybrid requirement, so both legs are checked here too.
 */
export const BANK_KEY_RELEASE_V = "purser.bank-key.release/v2";
/**
 * v3: as v2, and the executor signs with both of its pinned identity keys (Ed25519 and ML-DSA-65, executor_sig and
 * executor_sig_ml_dsa_65) over executorKeyMessageV3. A manifest that pins an ML-DSA-65 key for the executor answers v3 only.
 */
export const BANK_KEY_RELEASE_V3 = "purser.bank-key.release/v3";
export const ML_DSA_65_PUBLIC = 1952;
export const releaseSchema = z.strictObject({
  v: z.enum([BANK_KEY_RELEASE_V, BANK_KEY_RELEASE_V3]),
  company: z.string().min(1).max(64),
  manifest_sha256: z.string().regex(HEX64),
  terms: z.string().min(2).max(64 * 1024),
  terms_sha256: z.string().regex(HEX64),
  request_id: z.string().regex(REQUEST_ID),
  /** Every CFO signature (ES256) and its bound post-quantum leg (ML-DSA), over the same challenge. */
  assertions: z.array(assertionSchema).max(12),
  /** Purser's hybrid requirement: true can only add to what the enrolment requires. */
  hybrid_required: z.boolean(),
  cosignatures: z.array(cosignatureSchema).max(8),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  executor: z.string().regex(NAME),
  executor_key: z.string().regex(B64URL).max(2000),
  executor_sig: z.string().regex(B64URL).max(200),
  executor_sig_ml_dsa_65: z.string().regex(B64URL).max(6000).optional(),
  sent_at: z.string().regex(ISO_UTC),
});

export interface Release {
  scheme: "ed25519+ml-dsa-65"; key_id: string; company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string;
  executor_kid: string; sealed: Sealed; sealed_sha256: string; released_at: string; not_after: string; ed25519: string; ml_dsa_65: string;
}
/** `legacy`: released on a manifest that pins no ML-DSA-65 executor key (a v2 request, Ed25519 alone); the HTTP face logs a warning. */
export type ReleaseResult = { ok: true; release: Release; log: { seq: string; head_sha256: string }; legacy?: true } | Refusal;

/** The payment itself, whatever approval carries it: its request id, payee, amount and currency. */
const paymentSha = (c: { rid: string; payee: string; amount: string; currency: string }): string => sha256Hex(canonical({ request_id: c.rid, payee: c.payee, amount: c.amount, currency: c.currency }));

export function releaseShare(d: NotaryDeps, bk: BankKeyNotary, body: unknown): ReleaseResult {
  const p = releaseSchema.safeParse(body);
  if (!p.success) return refuse(400, "bad_request", p.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ").slice(0, 300));
  const req = p.data;
  const now = d.now();
  // 1. The manifest installed on this console, and this notary's share of it.
  const vault = bk.store.vault(req.company);
  if (!vault) return refuse(403, "no_bank_key", "no bank key is installed for this company on this notary");
  if (vault.manifest_sha256 !== req.manifest_sha256) return refuse(409, "manifest_mismatch", "the request names another bank-key manifest than the one installed here");
  const m = vault.m;
  // 2. A pinned executor, its signature over the one-use key, and fresh.
  const ex = m.executors.find((e) => e.name === req.executor);
  if (!ex) return refuse(403, "unknown_executor", "the manifest pins no executor of that name: the share is released to no one else");
  const executorKey = unb64u(req.executor_key);
  if (executorKey.length !== 1216) return refuse(400, "bad_request", "the executor's one-use key is not an X-Wing public key");
  const executorKid = kemKid(executorKey);
  // The version the manifest allows: v3 (both keys) where it pins the executor's ML-DSA-65 key, v2 only where it pins none.
  const hybrid = ex.ml_dsa_65 !== undefined;
  if (hybrid && req.v !== BANK_KEY_RELEASE_V3) return refuse(403, "executor_not_hybrid", `the manifest pins an ML-DSA-65 key for ${ex.name}: a ${req.v} request (Ed25519 only) is refused; send ${BANK_KEY_RELEASE_V3}, signed with both keys`);
  if (!hybrid && req.v !== BANK_KEY_RELEASE_V) return refuse(403, "executor_not_hybrid", `the manifest pins no ML-DSA-65 key for ${ex.name}, so its ${req.v} signature cannot be checked here; seal the bank key again with both keys`);
  const facts = { company: req.company, manifest_sha256: req.manifest_sha256, terms_sha256: req.terms_sha256, request_id: req.request_id, nonce: req.nonce, executor: ex.name, executor_kid: executorKid, sent_at: req.sent_at };
  const signedBytes = hybrid ? executorKeyMessageV3(facts) : executorKeyMessage(facts);
  let sigOk: boolean;
  try {
    const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: ex.ed25519 }, format: "jwk" });
    sigOk = edVerify(null, signedBytes, pub, Buffer.from(req.executor_sig, "base64url"));
  } catch { sigOk = false; }
  if (!sigOk) return refuse(403, "executor_signature", `the one-use key is not signed by ${ex.name}'s pinned Ed25519 identity key`);
  if (hybrid) {
    let pqOk: boolean;
    try { pqOk = req.executor_sig_ml_dsa_65 !== undefined && ml_dsa65.verify(Buffer.from(req.executor_sig_ml_dsa_65, "base64url"), signedBytes, Buffer.from(ex.ml_dsa_65!, "base64url"), { context: enc.encode(EXECUTOR_CONTEXT) }) === true; } catch { pqOk = false; }
    if (!pqOk) return refuse(403, "executor_signature_pq", `the one-use key is not signed by ${ex.name}'s pinned ML-DSA-65 identity key: both halves must verify`);
  } else if (req.executor_sig_ml_dsa_65 !== undefined) return refuse(400, "bad_request", "a v2 request carries no ML-DSA-65 executor signature");
  if (Math.abs(Date.parse(req.sent_at) - now.getTime()) > SENT_SKEW_MS) return refuse(409, "stale", "the request was not sent within 120 s of this notary's clock");
  // 3. Every check the notary makes before co-signing.
  const c = paymentChecks(d, req, now);
  if (!c.ok) return c;
  const e = c.enrolled.enrolment;
  // 4. Above the first tier: the CFO's signatures, and the tier's quorum of co-signatures. At or below it: the day's cap.
  let belowTierCents = 0n;
  if (c.tier) {
    const signed = approvedBy(e, c.sha, req.assertions, req.hybrid_required);
    if (!signed.ok) return refuse(403, "not_approved", signed.reason);
    const counted = new Set<string>();
    for (const cs of req.cosignatures as Cosignature[]) {
      const n = e.quorum.notaries.find((x) => x.key_id === cs.key_id);
      if (!n || !c.tier.from.includes(n.name)) continue;
      if (cs.terms_sha256 !== c.sha || cs.request_id !== c.rid || cs.policy_sha256 !== c.enrolled.terms_sha256) continue;
      if (!(Date.parse(cs.notarized_at) < Date.parse(c.expires))) continue;
      if (cosignatureVerifies(cs, n)) counted.add(n.name);
    }
    if (counted.size < Number(c.tier.k)) return refuse(403, "quorum_short", `${c.tier.k} distinct notaries of ${c.tier.from.join(", ")} must have co-signed these exact terms before a bank key is released; ${counted.size === 0 ? "none did" : `only ${[...counted].sort().join(" and ")} did`}`);
  } else {
    belowTierCents = c.amountCents;
    const used = bk.store.releasedBelowTier(req.company, now, c.rid);
    if (used + c.amountCents > cents(m.alone_day_max)) return refuse(403, "alone_cap", `below the first tier this notary releases at most ${m.currency} ${m.alone_day_max} a day for this company (released today: ${(Number(used) / 100).toFixed(2)})`);
  }
  // 5. Never on a used nonce, never for anything but this payment, and for this payment one live share at a time.
  const nonceSha = sha256Hex(req.nonce);
  const before = bk.store.releasesFor(req.company, { request_id: c.rid, terms_sha256: c.sha, nonce_sha256: nonceSha });
  if (before.some((r) => r.nonce_sha256 === nonceSha)) return refuse(409, "replay", "this release request was answered before: a replay gets nothing");
  const payment = paymentSha(c);
  if (before.some((r) => r.request_id !== c.rid || (r.terms_sha256 !== c.sha && r.payment_sha256 !== payment) || r.executor !== ex.name)) return refuse(409, "already_released", "a share was already released for this request id or these terms in another payment or to another executor: never again for either");
  if (before.length >= MAX_RELEASES) return refuse(409, "already_released", `a share was released ${MAX_RELEASES} times for this payment already: a person settles it`);
  const again = Math.max(0, ...before.map((r) => Date.parse(r.not_after)));
  if (now.getTime() <= again) return refuse(409, "already_released", `a share was already released for this payment: again after ${new Date(again).toISOString()}`);
  // The share: opened in memory, sealed to the executor's one-use key under the release binding, wiped.
  const expiresMs = Date.parse(c.expires);
  const notAfter = new Date(Math.min(now.getTime() + Number(m.window_seconds) * 1000, expiresMs)).toISOString();
  const plain = openBound(bk.kem.secretKey, vault.sealed, storeBinding({ company: req.company, manifest_sha256: vault.manifest_sha256, notary_key_id: d.keys.keyId, kem_kid: bk.kem.kid }));
  if (!plain) return refuse(403, "does_not_open", "the installed share no longer opens with this notary's key; a person checks the notary");
  let sealed: Sealed;
  try {
    sealed = sealBound(executorKey, plain, releaseBinding({ company: req.company, manifest_sha256: vault.manifest_sha256, terms_sha256: c.sha, request_id: c.rid, nonce: req.nonce, not_after: notAfter, notary_key_id: d.keys.keyId, executor_kid: executorKid }));
  } catch { return refuse(400, "bad_request", "the executor's one-use key is not an X-Wing public key"); } finally { wipe(plain); }
  const releasedAt = now.toISOString();
  const sealedSha = sha256Hex(canonical(sealed));
  const fields = { company: req.company, manifest_sha256: vault.manifest_sha256, terms_sha256: c.sha, request_id: c.rid, nonce: req.nonce, executor_kid: executorKid, sealed_sha256: sealedSha, released_at: releasedAt, not_after: notAfter, key_id: d.keys.keyId };
  const release: Release = { scheme: "ed25519+ml-dsa-65", ...fields, sealed, ...both(d.keys, releaseMessage(fields), RELEASE_CONTEXT) };
  const line = bk.store.recordRelease({
    company: req.company, manifest_sha256: vault.manifest_sha256, terms_sha256: c.sha, request_id: c.rid, nonce_sha256: nonceSha, executor: ex.name, executor_kid: executorKid,
    payment_sha256: payment, below_tier_cents: belowTierCents.toString(), released_at: releasedAt, not_after: notAfter, release_sha256: sha256Hex(canonical({ ...fields, ed25519: release.ed25519, ml_dsa_65: release.ml_dsa_65 })),
  });
  return { ok: true, release, log: { seq: line.seq, head_sha256: bk.store.head().head_sha256 }, ...(hybrid ? {} : { legacy: true as const }) };
}
