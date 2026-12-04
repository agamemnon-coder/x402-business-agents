// Falcon-512 as submitted to NIST's third round (PRE-STANDARD; docs/security/post-quantum.md, "Falcon-512 round 3
// (pre-standard)"): an ADDITIONAL post-quantum leg, NTRU lattice, beside the legs Purser already requires, never instead
// of one. Off by default on the one kill switch (src/config/cryptoAgility.ts): artifact-signature:falcon-512-round3 and
// the anchor seal's four-leg suite purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1.
//
// - Named for exactly what it is. FIPS 206 (FN-DSA) is not published; Falcon round 3 is what the code runs and what
//   its known answers are. FIPS 206 will change the encoding ("backwards-incompatible", @noble/post-quantum's own
//   notes), so a signature made here is NOT an FN-DSA signature and is never called one. When FIPS 206 lands, FN-DSA
//   gets its own id beside this one (fn-dsa-512: the slots exist, known and unavailable), and every record made under
//   falcon-512-round3 keeps verifying under its own id: an id never changes meaning.
// - Verify-first. Everywhere Purser reads a Falcon leg, it only verifies (a seal, a release file). The verifier is held
//   to all 100 counts of the official round 3 known-answer file (falcon512-KAT.rsp from NIST's round 3 submission
//   package, SHA-256 pinned by scripts/falcon-kat.ts): every signature verifies, as attached (the KAT's own format) and
//   as the detached signature this module carries; key generation and signing are reproduced byte for byte too.
// - Signing only on the owner's machine. Falcon signing samples a discrete Gaussian with floating-point (here 64-bit
//   emulated) arithmetic, data-dependent rejection loops and bigint paths: its timing and power side channels are
//   materially weaker than ML-DSA's or SLH-DSA's (published attacks have recovered Falcon keys from such leaks), and
//   JavaScript can promise no constant time. So signFalconOffline is called only from the owner's machine (npm run
//   anchor:seal -- seal, and signFalconArtifact for a release file), never on a request path, a Worker or a shared host; its
//   randomness is always fresh from the OS CSPRNG (no option to fix it: a repeated nonce or sampler seed leaks more).
// - Keys are kept whole. Falcon key generation is not fully specified by the round 3 document, so a seed is not a
//   portable key: the secret key (1,281 bytes) is what is stored, and its public key is derived from it again on load.
//
// The library (@noble/post-quantum, pinned exactly in package.json) is loaded only when a Falcon leg is made or checked.

import { createHash } from "node:crypto";
import type { falcon512 as Falcon512 } from "@noble/post-quantum/falcon.js";
import { artifactSignatureRefusal } from "./artifactSignature.js";

/** The id this scheme carries in every record it signs: the round, never "FN-DSA". */
export const FALCON_512_ROUND3 = "falcon-512-round3" as const;
/** The specification it implements, for records and the CBOM. */
export const FALCON_SPEC = "Falcon round 3 specification v1.2 (1 October 2020), NIST PQC round 3 submission; not FIPS 206" as const;

/** Sizes in bytes (round 3 specification, Table 3.3; detached, variable length: header, 40-byte nonce, compressed s2). */
export const FALCON_512 = {
  publicKey: 897,
  secretKey: 1281,
  /** The longest detached signature the round 3 reference emits for n = 512 (1 + 40 + 711). */
  maxSignature: 752,
  /** A header, the nonce and at least one byte of s2. */
  minSignature: 42,
} as const;

export type FalconLib = typeof Falcon512;
let lib: Promise<FalconLib> | null = null;
/** Falcon-512 (round 3, variable-length detached signatures), loaded on first use. */
export const loadFalcon = (): Promise<FalconLib> =>
  (lib ??= import("@noble/post-quantum/falcon.js").then((m) => m.falcon512).catch((e: unknown) => { lib = null; throw e; }));

/** Whether `sig` is a Falcon-512 round 3 signature of `msg` under `publicKey`. Never throws: anything malformed is false. */
export function falconVerify(f: FalconLib, sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array): boolean {
  if (publicKey.length !== FALCON_512.publicKey || sig.length < FALCON_512.minSignature || sig.length > FALCON_512.maxSignature) return false;
  try { return f.verify(sig, msg, publicKey); } catch { return false; }
}

/**
 * Signs on the OWNER'S MACHINE only (see the header: Falcon signing leaks through timing and power, and JavaScript
 * cannot make it constant time). Randomized with fresh OS randomness every time; there is deliberately no way to pass
 * randomness in. Callers: signFalconArtifact and the anchor sealer (src/anchor/rootSeal.ts), run by the owner.
 */
export function signFalconOffline(f: FalconLib, msg: Uint8Array, secretKey: Uint8Array): Uint8Array {
  if (secretKey.length !== FALCON_512.secretKey) throw new Error(`a Falcon-512 secret key is ${FALCON_512.secretKey} bytes, not ${secretKey.length}`);
  return f.sign(msg, secretKey);
}

/** A key pair from its stored secret key: the public key is derived again, so a key file cannot pair a wrong one. */
export function falconKeyFromSecret(f: FalconLib, secretKey: Uint8Array): { secretKey: Uint8Array; publicKey: Uint8Array } {
  if (secretKey.length !== FALCON_512.secretKey) throw new Error(`a Falcon-512 secret key is ${FALCON_512.secretKey} bytes, not ${secretKey.length}`);
  return { secretKey, publicKey: f.getPublicKey(secretKey) };
}

// --- A release's (or an image's) Falcon leg: a signature file beside the SLH-DSA (and HSS/LMS) ones ------------------

export const FALCON_SIGNATURE_TAG = "purser-falcon-signature-v1";
const CONTEXT_RE = /^purser\.[a-z0-9.-]{1,80}\/v[0-9]{1,3}$/;
const enc = new TextEncoder();
const sha256Hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** The key id of a Falcon public key: SHA-256 over the scheme id, a colon and the key. */
export const falconKeyId = (publicKey: Uint8Array): string => createHash("sha256").update(`${FALCON_512_ROUND3}:`).update(publicKey).digest("hex");

/** What a Falcon artifact signature signs: never the raw file, but "purser.falcon-512-round3/v1" || 0 || u8(len) || context || message. */
export function falconFramed(context: string, message: Uint8Array): Uint8Array {
  if (!CONTEXT_RE.test(context)) throw new Error(`not a Purser signing context: ${JSON.stringify(context.slice(0, 90))}`);
  const c = enc.encode(context);
  return new Uint8Array(Buffer.concat([enc.encode(`purser.${FALCON_512_ROUND3}/v1`), Uint8Array.of(0, c.length), c, message]));
}

/** The signature file: tag line, then "field: value" lines; the algorithm line records the exact pre-standard id. */
export function formatFalconSignatureFile(o: { context: string; publicKey: Uint8Array; message: Uint8Array; signature: Uint8Array }): string {
  return [
    FALCON_SIGNATURE_TAG,
    `algorithm: ${FALCON_512_ROUND3}`,
    `context: ${o.context}`,
    `key-sha256: ${falconKeyId(o.publicKey)}`,
    `signed-sha256: ${sha256Hex(o.message)}`,
    `signature: ${Buffer.from(o.signature).toString("base64")}`,
    "",
  ].join("\n");
}

/**
 * The kill switch for this scheme: the committed list (src/config/cryptoAgility.ts, with its overrides, which only
 * narrow), unless a test or a drill names its own list, as the seal's and the envelope's allowedSuites do.
 */
export interface FalconOptions { allowedArtifactSignatures?: readonly string[] }
function falconRefusal(o: FalconOptions): string | null {
  if (!o.allowedArtifactSignatures) return artifactSignatureRefusal(FALCON_512_ROUND3);
  if (o.allowedArtifactSignatures.includes(FALCON_512_ROUND3)) return null;
  return `artifact-signature:${FALCON_512_ROUND3} is disabled (the list given: ${o.allowedArtifactSignatures.join(", ") || "none"}): refused, fail closed`;
}

/** Signs a file for a context on the owner's machine (signFalconOffline) and returns its signature file. */
export async function signFalconArtifact(message: Uint8Array, secretKey: Uint8Array, context: string, o: FalconOptions = {}): Promise<string> {
  const off = falconRefusal(o);
  if (off) throw new Error(off);
  const f = await loadFalcon();
  const k = falconKeyFromSecret(f, secretKey);
  return formatFalconSignatureFile({ context, publicKey: k.publicKey, message, signature: signFalconOffline(f, falconFramed(context, message), secretKey) });
}

export type FalconVerdict = { ok: true; summary: string } | { ok: false; reason: string };

/**
 * Verifies a Falcon signature file over `message` with the pinned public key, for this context. Refused, fail closed:
 * the kill switch off for falcon-512-round3 (its default), another algorithm (an fn-dsa-512 file is not this one, nor
 * the reverse), context, key or file, or a signature that does not verify. Never throws.
 */
export async function verifyFalconSignatureFile(message: Uint8Array, signatureFile: string, publicKey: Uint8Array, context: string, o: FalconOptions = {}): Promise<FalconVerdict> {
  const off = falconRefusal(o);
  if (off) return { ok: false, reason: off };
  const lines = signatureFile.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  if (lines[0] !== FALCON_SIGNATURE_TAG) return { ok: false, reason: `not a Purser Falcon signature (first line is not "${FALCON_SIGNATURE_TAG}")` };
  const fields = new Map<string, string>();
  for (const l of lines.slice(1)) {
    const m = /^([a-z0-9-]+): (\S+)$/.exec(l);
    if (!m || fields.has(m[1]!)) return { ok: false, reason: "the signature file is malformed" };
    fields.set(m[1]!, m[2]!);
  }
  if (fields.get("algorithm") !== FALCON_512_ROUND3) return { ok: false, reason: `the signature is ${fields.get("algorithm")?.slice(0, 40) ?? "of no algorithm"}, not ${FALCON_512_ROUND3}` };
  if (fields.get("context") !== context) return { ok: false, reason: `the signature is for ${fields.get("context")?.slice(0, 90) ?? "no context"}, not ${context}` };
  if (publicKey.length !== FALCON_512.publicKey) return { ok: false, reason: `the pinned key is ${publicKey.length} bytes, not ${FALCON_512.publicKey}` };
  const id = falconKeyId(publicKey);
  if (fields.get("key-sha256") !== id) return { ok: false, reason: `signed by another key (${(fields.get("key-sha256") ?? "none").slice(0, 16)}…), not the pinned key ${id.slice(0, 16)}…` };
  if (fields.get("signed-sha256") !== sha256Hex(message)) return { ok: false, reason: "the file is not the one that was signed (its SHA-256 differs)" };
  const text = fields.get("signature") ?? "";
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return { ok: false, reason: "the signature is not base64" };
  const sig = new Uint8Array(Buffer.from(text, "base64"));
  if (Buffer.from(sig).toString("base64") !== text) return { ok: false, reason: "the signature is not canonical base64" };
  let f: FalconLib;
  try { f = await loadFalcon(); } catch { return { ok: false, reason: "the Falcon leg was NOT checked: @noble/post-quantum is not available" }; }
  if (!falconVerify(f, sig, falconFramed(context, message), publicKey)) return { ok: false, reason: `the ${FALCON_512_ROUND3} signature does not verify` };
  return { ok: true, summary: `OK: signed with ${FALCON_512_ROUND3} (pre-standard: Falcon round 3, not FIPS 206) by the key ${id.slice(0, 16)}…, context ${context}` };
}
