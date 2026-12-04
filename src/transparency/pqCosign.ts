// A post-quantum co-signature on Purser's transparency statements (4 Dec; docs/security/post-quantum.md, transition plan).
// The statement Purser logs in Sigstore's Rekor (./transparency.ts) is signed with ECDSA P-256, as Rekor's hashedrekord
// type takes it; Rekor's own SET and checkpoints are ECDSA too. Once ECDSA breaks, anyone could make a "Purser" entry for
// a statement Purser never made. So each entry record also carries, beside the Rekor entry, a co-signature by a key no
// quantum computer helps forge: SLH-DSA-SHA2-192s (FIPS 205), over the statement's SHA-256 and the ECDSA key it pairs
// with. A statement verified with both is Purser's even after ECDSA falls; one without it is reported as NOT
// post-quantum verified, never as fine.
//
// Why SLH-DSA, and why the anchor seal's key (src/anchor/rootSeal.ts), not a new ML-DSA key:
// - The record's life. A public log entry is kept as long as the log lives and is checked by strangers years later; it
//   cannot be re-signed in place. A hash-based signature rests only on the hash function (SHA-2), which the statement,
//   the anchor head it names and Rekor's Merkle tree already assume: it adds no new assumption, where ML-DSA adds module
//   lattices (younger). Its cost (16,224 bytes, seconds of CPU to sign) is paid once per statement, never on a request.
// - The same key as the anchor seal. The statement's subject is the anchor head that key already seals; the verifier
//   already pins it. One long-lived hash-based key to guard and publish, not two. Domain separation keeps the uses
//   apart: the co-signature is made under its own FIPS 205 context string (COSIGN_CONTEXT, "purser.transparency-
//   statement/v1", against the seal's "purser.anchor-root/v1") and its message starts with that context, so a
//   co-signature is never a valid seal leg, nor a seal leg a co-signature (test/transparency-pq.test.ts).
// - Trust is pinned by the verifier: the SLH-DSA public key is the committed file PQ_PUBLIC_KEY_FILE, never a key the
//   record brings. Without that file, a co-signature is reported as not checked.
//
// The record is data: checkCosignature parses it with zod first. The SLH-DSA code (@noble/post-quantum, pinned) is loaded
// on first use; where it cannot be, the co-signature is reported as not checked ("unavailable"), never as verified.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import type { slh_dsa_sha2_192s as Slh } from "@noble/post-quantum/slh-dsa.js";
import { z } from "zod";

export const COSIGN_SCHEMA = "purser.transparency-cosign/v1";
export const COSIGN_CONTEXT = "purser.transparency-statement/v1";
export const COSIGN_ALG = "slh-dsa-sha2-192s";
/** The pinned SLH-DSA public key (the anchor seal's, base64url of its 48 raw bytes), committed by the owner. */
export const PQ_PUBLIC_KEY_FILE = "docs/transparency/purser-transparency-slh-dsa.pub";
/** The anchor seal's SLH-DSA seed (src/anchor/rootSeal.ts SEAL_ENV.slhDsa): 72 bytes, base64url. Never printed. */
export const PQ_SEED_ENV = "PURSER_SEAL_SLH_DSA_SEED";
const SIZES = { publicKey: 48, signature: 16_224, seed: 72 } as const;

export interface PqCosignature {
  schema: typeof COSIGN_SCHEMA;
  alg: typeof COSIGN_ALG;
  context: typeof COSIGN_CONTEXT;
  /** As the anchor seal names its legs' keys: 32 hex of SHA-256 over "slh-dsa-sha2-192s:" and the raw public key. */
  key_id: string;
  /** The SHA-256 of the statement's canonical JSON: the artifact the Rekor entry holds the digest of. */
  statement_sha256: string;
  /** The ECDSA P-256 transparency key this co-signature pairs with (rekor.ts keyId, hex). */
  classical_key_id: string;
  signed_at: string;
  sig: string;
}

export type PqStatus = "verified" | "missing" | "no-pinned-key" | "invalid" | "unavailable";
export interface PqCheck { verified: boolean; status: PqStatus; detail: string }

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
const enc = new TextEncoder();
export const cosignKeyId = (publicKey: Uint8Array): string => createHash("sha256").update(`${COSIGN_ALG}:`).update(publicKey).digest("hex").slice(0, 32);

/** The bytes signed: the context, a zero byte, and the canonical JSON of everything but the signature. */
export function cosignMessage(c: Omit<PqCosignature, "sig">): Uint8Array {
  const body = jcs({ schema: c.schema, alg: c.alg, context: c.context, key_id: c.key_id, statement_sha256: c.statement_sha256, classical_key_id: c.classical_key_id, signed_at: c.signed_at } as Json);
  return new Uint8Array(Buffer.concat([Buffer.from(COSIGN_CONTEXT, "utf8"), Buffer.from([0]), Buffer.from(body, "utf8")]));
}

let lib: typeof Slh | null = null;
let blocked = false;
/** The SLH-DSA code: in Node, loaded synchronously the first time it is needed; null where it cannot be. */
function slh(): typeof Slh | null {
  if (lib || blocked) return lib;
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => { slh_dsa_sha2_192s: typeof Slh } } | undefined;
    if (mod?.createRequire) lib = mod.createRequire(import.meta.url)("@noble/post-quantum/slh-dsa.js").slh_dsa_sha2_192s;
  } catch { /* not installed */ }
  return lib;
}
/** Tests: as if the library were not installed (true), or back to normal (false). */
export function simulateCosignLibMissing(missing: boolean): void {
  blocked = missing;
  if (missing) lib = null;
}

/** The co-signing key from its 72-byte seed (FIPS 205 SK.seed ‖ SK.prf ‖ PK.seed). */
export function cosignKeyFromSeed(seed: Uint8Array): { secretKey: Uint8Array; publicKey: Uint8Array } {
  if (seed.length !== SIZES.seed) throw new Error(`the SLH-DSA seed is ${SIZES.seed} bytes, not ${seed.length}`);
  const l = slh();
  if (!l) throw new Error("SLH-DSA is not available: @noble/post-quantum is not installed");
  return l.keygen(seed);
}

/** The co-signing key from PURSER_SEAL_SLH_DSA_SEED; null when it is not set. Errors name the variable, never its value. */
export function cosignKeyFromEnv(env: Record<string, string | undefined> = process.env): { secretKey: Uint8Array; publicKey: Uint8Array } | null {
  const v = env[PQ_SEED_ENV];
  if (v === undefined || v === "") return null;
  if (!/^[A-Za-z0-9_-]+$/.test(v)) throw new Error(`${PQ_SEED_ENV} is not base64url`);
  return cosignKeyFromSeed(new Uint8Array(Buffer.from(v, "base64url")));
}

/** Co-signs a statement's digest, paired with the ECDSA key that signs its Rekor entry. Seconds of CPU: once per statement. */
export function cosignStatement(statementSha256: string, classicalKeyId: string, key: { secretKey: Uint8Array; publicKey: Uint8Array }, now = new Date()): PqCosignature {
  if (!/^[0-9a-f]{64}$/.test(statementSha256)) throw new Error("the statement digest is 64 lowercase hex");
  const l = slh();
  if (!l) throw new Error("SLH-DSA is not available: @noble/post-quantum is not installed");
  const head = { schema: COSIGN_SCHEMA, alg: COSIGN_ALG, context: COSIGN_CONTEXT, key_id: cosignKeyId(key.publicKey), statement_sha256: statementSha256, classical_key_id: classicalKeyId, signed_at: now.toISOString() } as const;
  return { ...head, sig: b64u(l.sign(cosignMessage(head), key.secretKey, { context: enc.encode(COSIGN_CONTEXT) })) };
}

/** The pinned SLH-DSA public key (base64url), or null when none is committed. */
export function readPinnedCosignKey(root: string): string | null {
  const f = join(root, PQ_PUBLIC_KEY_FILE);
  if (!existsSync(f)) return null;
  const v = readFileSync(f, "utf8").trim();
  return /^[A-Za-z0-9_-]{64}$/.test(v) ? v : null;
}

const Cosig = z.strictObject({
  schema: z.literal(COSIGN_SCHEMA), alg: z.literal(COSIGN_ALG), context: z.literal(COSIGN_CONTEXT), key_id: z.string().regex(/^[0-9a-f]{32}$/),
  statement_sha256: z.string().regex(/^[0-9a-f]{64}$/), classical_key_id: z.string().regex(/^[0-9a-f]{64}$/), signed_at: z.iso.datetime(), sig: z.string().max(22_000).regex(/^[A-Za-z0-9_-]+$/),
});

/**
 * Whether the entry's co-signature (untrusted JSON) is the pinned SLH-DSA key's, over this statement's digest, paired with
 * this ECDSA key. verified is true only when all of that holds; "missing" (no co-signature), "no-pinned-key" (no key to
 * check it with) and "unavailable" (no SLH-DSA code) are NOT post-quantum verified; "invalid" is a forged or broken one.
 */
export function checkCosignature(x: unknown, expected: { statementSha256: string; classicalKeyId: string }, pinned: string | null): PqCheck {
  const no = (status: Exclude<PqStatus, "verified">, detail: string): PqCheck => ({ verified: false, status, detail });
  if (x === undefined || x === null) return no("missing", "no post-quantum co-signature: verified with ECDSA P-256 alone, which a quantum computer could forge");
  const p = Cosig.safeParse(x);
  if (!p.success) return no("invalid", `the co-signature is malformed: ${p.error.issues[0]?.path.join(".") || "(root)"}`);
  const c = p.data;
  if (c.statement_sha256 !== expected.statementSha256) return no("invalid", "the co-signature is over another statement");
  if (c.classical_key_id !== expected.classicalKeyId) return no("invalid", "the co-signature pairs with another ECDSA key");
  if (!pinned) return no("no-pinned-key", `a co-signature is there, but no SLH-DSA key is pinned (${PQ_PUBLIC_KEY_FILE}): NOT checked`);
  const pub = Buffer.from(pinned, "base64url");
  if (pub.length !== SIZES.publicKey) return no("no-pinned-key", `the pinned SLH-DSA key is ${pub.length} bytes, not ${SIZES.publicKey}: NOT checked`);
  if (c.key_id !== cosignKeyId(pub)) return no("invalid", `the co-signature is by key ${c.key_id}, not the pinned ${cosignKeyId(pub)}`);
  const sig = Buffer.from(c.sig, "base64url");
  if (sig.length !== SIZES.signature) return no("invalid", `an SLH-DSA-SHA2-192s signature is ${SIZES.signature} bytes, not ${sig.length}`);
  const l = slh();
  if (!l) return no("unavailable", "@noble/post-quantum is not installed: the co-signature was NOT checked");
  let ok: boolean;
  try { ok = l.verify(sig, cosignMessage(c), pub, { context: enc.encode(COSIGN_CONTEXT) }); } catch { ok = false; }
  return ok ? { verified: true, status: "verified", detail: `SLH-DSA-SHA2-192s by the pinned key ${c.key_id}, signed ${c.signed_at}` } : no("invalid", "the SLH-DSA-SHA2-192s co-signature does not verify");
}
