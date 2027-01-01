// A key rotation event and its proofs (docs/security/key-rotation.md). The event names the company, the key's class,
// the old key and the new key (public halves only), why, when the new key was introduced, until when the old one
// overlaps it, and the SHA-256 of the class's policy. Its hash is what everyone signs:
//
//   rotation_hash = SHA-256("purser.key-rotation/v1\n" || canonical JSON of the event)
//
//   the old key     proves the rotation was asked for by whoever holds the key being replaced
//   the new key     proves possession: nobody introduces a public key whose secret they do not hold
//   the CFO         where the class's policy says so: the CFO's approval passkey (Face ID) over
//                   SHA-256("purser/key-rotation/v1" || rotation_hash), its own tag, so a rotation's signature is never
//                   an approval of a payment (whose tag is "purser/approve/v1") and an approval never a rotation
//
// Each proof is of the key's own kind: Ed25519 and ML-DSA both (a hybrid key, ML-DSA under the FIPS 204 context
// "purser.key-rotation/v1"), a WebAuthn assertion (an approver's ML-DSA leg), or a MAC under a key derived from a data
// key only the company's KMS can unwrap (BYOK). Everything here is parsed with zod first: an event or a proof read back
// from the database or sent by a browser is data.

import { createHash, createHmac, createPrivateKey, createPublicKey, hkdfSync, sign as edSign, timingSafeEqual, verify as edVerify, type KeyObject } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { keyIdOf, rawPublicKey } from "../../audit/checkpoint.js";
import { mlDsaFromSeed, pqKeyIdOf, pqSign, pqVerify, type PqLevel, type PqSigner } from "../../audit/pq.js";
import { canonicalJson, LoggedAssertion } from "../../keylog/entry.js";
import { hexBytes, taggedBytes, toB64u } from "../../lib/challengeDomain.js";
import { verifyStoredSignature } from "../../passkey/storedSignature.js";
import { KEY_CLASSES, type KeyClass } from "./policy.js";

export const ROTATION_SCHEMA = "purser.key-rotation/v1";
/** The tag of the CFO's passkey challenge over a rotation (never "purser/approve/v1"). */
export const ROTATION_TAG = "purser/key-rotation/v1";
export const REASONS = ["schedule", "on_demand", "compromise"] as const;

const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);
const ISO = z.string().max(40, { abort: true }).refine((s) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s, "an ISO time");
const KEY_TEXT = z.string().min(1).max(20_000).regex(/^[A-Za-z0-9_.-]+$/);

/** A key as an event names it: its id, algorithm and public half; a WebAuthn key's relying party; a data key's KEK. */
export const KeyDescriptor = z.object({
  key_id: z.string().min(4).max(400).regex(/^[A-Za-z0-9_.:-]+$/),
  algorithm: z.string().min(1).max(40),
  public_key: KEY_TEXT,
  rp_id: z.string().min(1).max(253).optional(),
  origin: z.string().min(1).max(300).optional(),
  kref: z.string().regex(/^[A-Za-z0-9_-]{8}$/).optional(),
}).strict();
export type KeyDescriptor = z.infer<typeof KeyDescriptor>;

export const RotationEvent = z.object({
  v: z.literal(ROTATION_SCHEMA),
  tenant: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/),
  key_class: z.enum(KEY_CLASSES),
  rotation_id: HEX64,
  generation: z.number().int().min(1).max(1_000_000),
  reason: z.enum(REASONS),
  old: KeyDescriptor,
  new: KeyDescriptor,
  introduced_at: ISO,
  overlap_until: ISO,
  policy_sha256: HEX64,
}).strict();
export type RotationEvent = z.infer<typeof RotationEvent>;

export const Proof = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("hybrid"), sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/), pq_sig: z.string().regex(/^[A-Za-z0-9_-]+$/).max(8000) }).strict(),
  z.object({ kind: z.literal("webauthn"), assertion: LoggedAssertion }).strict(),
  z.object({ kind: z.literal("kms-mac"), mac: HEX64 }).strict(),
]);
export type Proof = z.infer<typeof Proof>;

export const CfoProof = z.object({ credential_id: z.string().min(8).max(400), assertion: LoggedAssertion }).strict();
export type CfoProof = z.infer<typeof CfoProof>;

export const Proofs = z.object({ old: Proof, new: Proof, cfo: CfoProof.optional() }).strict();
export type Proofs = z.infer<typeof Proofs>;

/** A rotation's id: the same company, class, old key and generation always give the same id (a retry is the same rotation). */
export function rotationIdOf(tenant: string, cls: KeyClass, oldKeyId: string, generation: number): string {
  return createHash("sha256").update(`purser.key-rotation/id/v1\n${tenant}\n${cls}\n${oldKeyId}\n${generation}`).digest("hex");
}

export function rotationHash(e: RotationEvent): string {
  return createHash("sha256").update(`${ROTATION_SCHEMA}\n${canonicalJson(e)}`).digest("hex");
}

/** What a key signs for a rotation (both the old key and the new one): the context, then the rotation's hash. */
export const rotationMessage = (hash: string): string => `${ROTATION_SCHEMA}\n${hash}`;

/** The WebAuthn challenge a passkey (or a leg) signs for a rotation: SHA-256 under the rotation tag. */
export function rotationChallenge(hash: string): string {
  return toB64u(createHash("sha256").update(taggedBytes(ROTATION_TAG, hexBytes(hash))).digest());
}

// --- Hybrid keys (notary, checkpoint): Ed25519 and ML-DSA, both must verify --------------------------------------------

/** PKCS#8 for an Ed25519 private key, up to its 32-byte seed. */
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");

export interface HybridKey { ed: KeyObject; pq: PqSigner; descriptor: KeyDescriptor }

export const levelOfAlgorithm = (alg: string): PqLevel | null => (alg === "ed25519+ml-dsa-65" ? 65 : alg === "ed25519+ml-dsa-87" ? 87 : null);

/** A hybrid key from a 32-byte seed: the Ed25519 key is the seed's, the ML-DSA one derived from it (src/audit/pq.ts). */
export function hybridKeyFromSeed(seed: Uint8Array, algorithm: "ed25519+ml-dsa-65" | "ed25519+ml-dsa-87"): HybridKey {
  if (seed.length !== 32) throw new Error("a hybrid key's seed is 32 bytes");
  const ed = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(seed)]), format: "der", type: "pkcs8" });
  const pq = mlDsaFromSeed(seed, levelOfAlgorithm(algorithm)!);
  const edPub = rawPublicKey(ed);
  return { ed, pq, descriptor: { key_id: `${keyIdOf(edPub)}.${pq.keyId}`, algorithm, public_key: `${edPub}.${pq.publicKey}` } };
}

/** A hybrid key's proof over a rotation hash. */
export function hybridProof(k: HybridKey, hash: string): Proof {
  const msg = rotationMessage(hash);
  return { kind: "hybrid", sig: edSign(null, Buffer.from(msg, "utf8"), k.ed).toString("base64url"), pq_sig: pqSign("keyRotation", msg, k.pq) };
}

function hybridRefusal(d: KeyDescriptor, p: Proof, hash: string): string | null {
  if (p.kind !== "hybrid") return `a ${d.algorithm} key proves a rotation with Ed25519 and ML-DSA signatures, not ${p.kind}`;
  const level = levelOfAlgorithm(d.algorithm);
  const [edPub, pqPub, extra] = d.public_key.split(".");
  if (!level || !edPub || !pqPub || extra !== undefined) return "the key is not a hybrid public key (Ed25519.ML-DSA)";
  if (d.key_id !== `${keyIdOf(edPub)}.${pqKeyIdOf(pqPub)}`) return "the key id is not its public key's";
  const msg = rotationMessage(hash);
  try {
    const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: edPub }, format: "jwk" });
    if (!edVerify(null, Buffer.from(msg, "utf8"), pub, Buffer.from(p.sig, "base64url"))) return "its Ed25519 signature does not verify";
  } catch {
    return "its Ed25519 signature does not verify";
  }
  const pq = pqVerify("keyRotation", msg, p.pq_sig, pqPub, level);
  if (pq === "unavailable") return "its ML-DSA signature could not be checked here (the library is not loaded): refused";
  return pq ? null : `its ML-DSA-${level} signature does not verify`;
}

// --- WebAuthn keys (an approver's ML-DSA leg) --------------------------------------------------------------------------

function webauthnRefusal(d: KeyDescriptor, p: Proof, hash: string): string | null {
  if (p.kind !== "webauthn") return `a WebAuthn key proves a rotation with an assertion, not ${p.kind}`;
  if (!d.rp_id || !d.origin) return "a WebAuthn key names its relying party and origin";
  if (p.assertion.id !== d.key_id) return "the assertion is not by this key";
  const v = verifyStoredSignature(p.assertion as unknown as AuthenticationResponseJSON, hash, { credential_id: d.key_id, public_key: d.public_key, rp_id: d.rp_id, origin: d.origin }, { exact: rotationChallenge(hash) });
  return v.ok ? null : `its signature does not verify (${v.reason})`;
}

// --- Data keys under a company's KMS (BYOK) ----------------------------------------------------------------------------

/** The MAC key a data key gives for rotation proofs: HKDF-SHA-256 under its own label, never the data key itself. */
function macKey(dataKey: Uint8Array): Buffer {
  return Buffer.from(hkdfSync("sha256", dataKey, "purser.key-rotation/kms-mac/v1", "mac-key", 32));
}

/** A data key's proof over a rotation hash: HMAC-SHA-256 under a key derived from it. `dataKey` is zeroed by the caller. */
export function kmsMacProof(dataKey: Uint8Array, hash: string): { kind: "kms-mac"; mac: string } {
  return { kind: "kms-mac", mac: createHmac("sha256", macKey(dataKey)).update(rotationMessage(hash)).digest("hex") };
}

/** A data key's id: from its wrapping (not secret: it is ciphertext under the company's KEK). */
export const dataKeyIdOf = (wrappedB64u: string): string => createHash("sha256").update(`purser.key-rotation/byok-kid/v1\n${wrappedB64u}`).digest("hex").slice(0, 16);

/** Unwraps a data key with the company's KMS (the class's adapter); the caller zeroes it. */
export type Unwrap = (d: KeyDescriptor) => Promise<Uint8Array>;

async function kmsRefusal(d: KeyDescriptor, p: Proof, hash: string, unwrap: Unwrap | undefined): Promise<string | null> {
  if (p.kind !== "kms-mac") return `a data key proves a rotation with a MAC, not ${p.kind}`;
  const mac = p.mac;
  if (!unwrap) return "a data key's proof is checked with the company's KMS, which is not available here";
  if (d.key_id !== dataKeyIdOf(d.public_key)) return "the key id is not its wrapping's";
  let key: Uint8Array;
  try { key = await unwrap(d); } catch (e) { return `the company's KMS does not unwrap the data key (${(e as Error).message.slice(0, 160)})`; }
  try {
    const want = Buffer.from(kmsMacProof(key, hash).mac, "hex");
    return timingSafeEqual(want, Buffer.from(mac, "hex")) ? null : "its MAC does not verify";
  } finally { key.fill(0); }
}

/** Why `p` is not `d`'s proof over the rotation hash, or null. */
export async function proofRefusal(d: KeyDescriptor, p: unknown, hash: string, o: { unwrap?: Unwrap } = {}): Promise<string | null> {
  const parsed = Proof.safeParse(p);
  if (!parsed.success) return "the proof is malformed";
  if (levelOfAlgorithm(d.algorithm)) return hybridRefusal(d, parsed.data, hash);
  if (/^ml-dsa-(44|65|87)$|^es256$|^rs256$/.test(d.algorithm)) return webauthnRefusal(d, parsed.data, hash);
  if (d.algorithm === "aes-256-gcm") return kmsRefusal(d, parsed.data, hash, o.unwrap);
  return `no proof is defined for ${d.algorithm}`;
}
