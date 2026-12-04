// The hybrid transparency key (4 Dec; docs/security/post-quantum.md, "Transparency: the hybrid key"): Ed25519 AND
// ML-DSA-87 (FIPS 204, category 5) over each transparency statement Purser logs, beside the Rekor entry.
//
// Why a second key beside the ECDSA one. Sigstore's Rekor takes a hashedrekord v0.0.1 entry signed with ECDSA, RSA or
// Ed25519 over a digest: no post-quantum algorithm, and it is Rekor's format, not ours. So the Rekor submission key
// (PURSER_TRANSPARENCY_KEY, ECDSA P-256, ./transparency.ts) stays as the log demands, and what Purser itself keeps and
// publishes, the entry record, also carries this signature, made in the repository's own hybrid format (src/audit/pq.ts:
// a body that names its suite, signed by both keys, verifying only when BOTH do). A forger who breaks ECDSA and Ed25519
// (Shor) still has to forge ML-DSA-87; one who breaks ML-DSA still has to forge Ed25519.
//
// - The key is the owner's own: an Ed25519 private key (PKCS#8 PEM) from PURSER_TRANSPARENCY_HYBRID_KEY, or the 0600
//   file outside the repository that PURSER_TRANSPARENCY_HYBRID_KEY_FILE names. Its ML-DSA half is derived from that
//   key's seed under its own HKDF label (ML_DSA_TRANSPARENCY_INFO, per level), so it is never the checkpoint's or the code
//   key's. `npm run go-live:keys` makes it, hybrid from day one; the public halves are committed in HYBRID_PUB_FILE.
// - ML-DSA-87 is the level for new keys: a statement is signed once, kept for as long as the log lives, and is on no
//   request's budget (docs/security/post-quantum.md, "ML-DSA-87: where it is the default"). A key file that names
//   ML-DSA-65 still verifies: both levels are checked everywhere.
// - Trust is pinned by the verifier: the committed public file, never a key a record brings. The record is data:
//   checkHybridCosignature parses it with zod first. Old entries (ECDSA alone, or ECDSA + SLH-DSA) still verify as they
//   did; an entry without this signature is reported as not hybrid-signed, never as fine.

import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { z } from "zod";
import { ed25519Seed, HYBRID_SCHEMES, isMlDsaPublicKey, levelOfScheme, mlDsaFromSeed, pqKeyIdOf, pqSign, pqVerify, type HybridScheme, type PqLevel, type PqSigner } from "../audit/pq.js";
import type { PqCheck, PqStatus } from "./pqCosign.js";

export const HYBRID_COSIGN_SCHEMA = "purser.transparency-hybrid-cosign/v1";
export const HYBRID_KEY_SCHEMA = "purser.transparency-hybrid-key/v1";
/** The committed public halves (Ed25519 and ML-DSA, base64url) of the owner's hybrid transparency key. */
export const HYBRID_PUB_FILE = "docs/transparency/purser-transparency-hybrid.pub.json";
export const HYBRID_KEY_ENV = "PURSER_TRANSPARENCY_HYBRID_KEY";
export const HYBRID_KEY_FILE_ENV = "PURSER_TRANSPARENCY_HYBRID_KEY_FILE";
/** The level a new hybrid transparency key is made at. */
export const HYBRID_DEFAULT_LEVEL: PqLevel = 87;
/** HKDF-SHA256 info for the ML-DSA half, per level: never the same key as any other Purser key from the same seed. */
export const ML_DSA_TRANSPARENCY_INFO: Readonly<Record<PqLevel, string>> = { 65: "purser/transparency/ml-dsa-65/v1", 87: "purser/transparency/ml-dsa-87/v1" };

export class HybridKeyError extends Error {}

export interface HybridKey { ed: KeyObject; pq: PqSigner; suite: HybridScheme; edPublic: string; edKeyId: string }
export interface HybridPublicKey { schema: typeof HYBRID_KEY_SCHEMA; suite: HybridScheme; ed25519: string; ml_dsa: string; ed25519_key_id: string; ml_dsa_key_id: string }

export interface HybridCosignature {
  schema: typeof HYBRID_COSIGN_SCHEMA;
  sig_scheme: HybridScheme;
  key_id: string;
  pq_key_id: string;
  /** The SHA-256 of the statement's canonical JSON: the artifact the Rekor entry holds the digest of. */
  statement_sha256: string;
  /** The ECDSA P-256 Rekor submission key this signature pairs with (rekor.ts keyId, hex). */
  classical_key_id: string;
  signed_at: string;
  sig: string;
  pq_sig: string;
}

const edKeyIdOf = (raw: Uint8Array): string => createHash("sha256").update(raw).digest("hex").slice(0, 16);
const edRaw = (k: KeyObject): Uint8Array => new Uint8Array(Buffer.from(createPublicKey(k).export({ format: "jwk" }).x ?? "", "base64url"));

/** The key pair from a PEM: an Ed25519 private key, its ML-DSA half at `level` derived from its seed. */
export function hybridKeyFromPem(pem: string, level: PqLevel = HYBRID_DEFAULT_LEVEL, from = "the key"): HybridKey {
  let ed: KeyObject;
  try { ed = createPrivateKey(pem); } catch { throw new HybridKeyError(`${from} holds no private key`); }
  if (ed.asymmetricKeyType !== "ed25519") throw new HybridKeyError(`${from} is not an Ed25519 key (the hybrid transparency key is Ed25519 + ML-DSA)`);
  const pq = mlDsaFromSeed(ed25519Seed(ed), level, ML_DSA_TRANSPARENCY_INFO[level]);
  const raw = edRaw(ed);
  return { ed, pq, suite: HYBRID_SCHEMES[level], edPublic: Buffer.from(raw).toString("base64url"), edKeyId: edKeyIdOf(raw) };
}

export const hybridPublicOf = (k: HybridKey): HybridPublicKey => ({ schema: HYBRID_KEY_SCHEMA, suite: k.suite, ed25519: k.edPublic, ml_dsa: k.pq.publicKey, ed25519_key_id: k.edKeyId, ml_dsa_key_id: k.pq.keyId });

const PubSchema = z.strictObject({
  schema: z.literal(HYBRID_KEY_SCHEMA), suite: z.enum(["ed25519+ml-dsa-87", "ed25519+ml-dsa-65"]),
  ed25519: z.string().regex(/^[A-Za-z0-9_-]{43}$/), ml_dsa: z.string().max(4000).regex(/^[A-Za-z0-9_-]+$/),
  ed25519_key_id: z.string().regex(/^[0-9a-f]{16}$/), ml_dsa_key_id: z.string().regex(/^[0-9a-f]{16}$/),
});

/** A public key file's content (untrusted until parsed): null when it is not one, or its ML-DSA key is not of its suite's size. */
export function parseHybridPublic(raw: unknown): HybridPublicKey | null {
  const p = PubSchema.safeParse(raw);
  if (!p.success) return null;
  const level = levelOfScheme(p.data.suite)!;
  return isMlDsaPublicKey(p.data.ml_dsa, level) ? (p.data as HybridPublicKey) : null;
}

/** The committed public key, or null when none is committed (then nothing can be checked). Throws when it is malformed. */
export function readHybridPublic(root: string): HybridPublicKey | null {
  const f = join(root, HYBRID_PUB_FILE);
  if (!existsSync(f)) return null;
  const p = parseHybridPublic(JSON.parse(readFileSync(f, "utf8")));
  if (!p) throw new HybridKeyError(`${HYBRID_PUB_FILE} is not a ${HYBRID_KEY_SCHEMA} file`);
  return p;
}

const inside = (dir: string, p: string) => {
  const rel = relative(realpathSync(dir), realpathSync(p));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * The key from the environment (PEM in PURSER_TRANSPARENCY_HYBRID_KEY, or a 0600 file outside the repository named by
 * PURSER_TRANSPARENCY_HYBRID_KEY_FILE), at the level the committed public file names, and refused unless it is that
 * file's key. Null when neither variable is set. Errors name the variable or the path, never the key.
 */
export function loadHybridKey(root: string, env: Record<string, string | undefined> = process.env): HybridKey | null {
  let pem: string, from: string;
  if (env[HYBRID_KEY_ENV]) { pem = env[HYBRID_KEY_ENV]!; from = HYBRID_KEY_ENV; }
  else if (env[HYBRID_KEY_FILE_ENV]) {
    const file = resolve(env[HYBRID_KEY_FILE_ENV]!);
    from = file;
    if (!existsSync(file)) throw new HybridKeyError(`no key file at ${file}`);
    if (inside(root, file)) throw new HybridKeyError(`${file} is inside the repository: keep the key file outside it`);
    if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) throw new HybridKeyError(`${file} is readable by others: chmod 600 it`);
    pem = readFileSync(file, "utf8");
  } else return null;
  const pub = readHybridPublic(root);
  if (!pub) throw new HybridKeyError(`no ${HYBRID_PUB_FILE}: commit the public halves first (npm run go-live:keys makes both)`);
  const key = hybridKeyFromPem(pem, levelOfScheme(pub.suite)!, from);
  if (key.edPublic !== pub.ed25519 || key.pq.publicKey !== pub.ml_dsa) throw new HybridKeyError(`${from} is not the key whose public halves are ${HYBRID_PUB_FILE}`);
  return key;
}

type Body = Omit<HybridCosignature, "sig" | "pq_sig">;
/** What both keys sign: the canonical JSON (RFC 8785) of everything but the signatures; the suite is inside it. */
export const hybridCosignMessage = (b: Body): string => jcs({ schema: b.schema, sig_scheme: b.sig_scheme, key_id: b.key_id, pq_key_id: b.pq_key_id, statement_sha256: b.statement_sha256, classical_key_id: b.classical_key_id, signed_at: b.signed_at } as Json);

/** Signs a statement's digest with both halves, paired with the ECDSA key that signs its Rekor entry. */
export function hybridCosign(statementSha256: string, classicalKeyId: string, k: HybridKey, now = new Date()): HybridCosignature {
  if (!/^[0-9a-f]{64}$/.test(statementSha256)) throw new Error("the statement digest is 64 lowercase hex");
  const body: Body = { schema: HYBRID_COSIGN_SCHEMA, sig_scheme: k.suite, key_id: k.edKeyId, pq_key_id: k.pq.keyId, statement_sha256: statementSha256, classical_key_id: classicalKeyId, signed_at: now.toISOString() };
  const msg = hybridCosignMessage(body);
  return { ...body, sig: edSign(null, Buffer.from(msg, "utf8"), k.ed).toString("base64url"), pq_sig: pqSign("transparencyStatement", msg, k.pq) };
}

const Cosig = z.strictObject({
  schema: z.literal(HYBRID_COSIGN_SCHEMA), sig_scheme: z.enum(["ed25519+ml-dsa-87", "ed25519+ml-dsa-65"]),
  key_id: z.string().regex(/^[0-9a-f]{16}$/), pq_key_id: z.string().regex(/^[0-9a-f]{16}$/),
  statement_sha256: z.string().regex(/^[0-9a-f]{64}$/), classical_key_id: z.string().regex(/^[0-9a-f]{64}$/),
  signed_at: z.iso.datetime(), sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/), pq_sig: z.string().max(7000).regex(/^[A-Za-z0-9_-]+$/),
});

/**
 * Whether the record's hybrid co-signature (untrusted JSON) is the pinned key's, both halves, over this statement's
 * digest, paired with this ECDSA key. verified only when all of that holds. "missing", "no-pinned-key" and "unavailable"
 * (no ML-DSA code here) are NOT verified; "invalid" is a forged or broken one, or one under a suite other than the
 * pinned key's (a record cannot pick its own level).
 */
export function checkHybridCosignature(x: unknown, expected: { statementSha256: string; classicalKeyId: string }, pinned: HybridPublicKey | null): PqCheck {
  const no = (status: Exclude<PqStatus, "verified">, detail: string): PqCheck => ({ verified: false, status, detail });
  if (x === undefined || x === null) return no("missing", "no hybrid co-signature (Ed25519 + ML-DSA)");
  const p = Cosig.safeParse(x);
  if (!p.success) return no("invalid", `the hybrid co-signature is malformed: ${p.error.issues[0]?.path.join(".") || "(root)"}`);
  const c = p.data;
  if (c.statement_sha256 !== expected.statementSha256) return no("invalid", "the hybrid co-signature is over another statement");
  if (c.classical_key_id !== expected.classicalKeyId) return no("invalid", "the hybrid co-signature pairs with another ECDSA key");
  if (!pinned) return no("no-pinned-key", `a hybrid co-signature is there, but no hybrid key is pinned (${HYBRID_PUB_FILE}): NOT checked`);
  if (c.sig_scheme !== pinned.suite) return no("invalid", `the hybrid co-signature names ${c.sig_scheme}; the pinned key is ${pinned.suite}`);
  if (c.key_id !== edKeyIdOf(Buffer.from(pinned.ed25519, "base64url")) || c.pq_key_id !== pqKeyIdOf(pinned.ml_dsa)) return no("invalid", "the hybrid co-signature is by another key than the pinned one");
  const msg = hybridCosignMessage(c);
  let edOk: boolean;
  try { edOk = edVerify(null, Buffer.from(msg, "utf8"), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pinned.ed25519 }, format: "jwk" }), Buffer.from(c.sig, "base64url")); } catch { edOk = false; }
  if (!edOk) return no("invalid", "the hybrid co-signature's Ed25519 half does not verify");
  const level = levelOfScheme(c.sig_scheme)!;
  const pq = pqVerify("transparencyStatement", msg, c.pq_sig, pinned.ml_dsa, level);
  if (pq === "unavailable") return no("unavailable", `the ML-DSA-${level} half could NOT be checked here (the library is not loaded)`);
  if (!pq) return no("invalid", `the hybrid co-signature's ML-DSA-${level} half does not verify`);
  return { verified: true, status: "verified", detail: `Ed25519 + ML-DSA-${level} by the pinned key ${c.key_id}/${c.pq_key_id}, signed ${c.signed_at}` };
}

/** Writes nothing: the PEM of a new Ed25519 key and its public file, for go-live:keys (which writes them, O_EXCL). */
export function newHybridKeyPem(generate: () => KeyObject): { pem: string; pub: HybridPublicKey } {
  const pem = generate().export({ type: "pkcs8", format: "pem" }).toString();
  return { pem, pub: hybridPublicOf(hybridKeyFromPem(pem, HYBRID_DEFAULT_LEVEL)) };
}

