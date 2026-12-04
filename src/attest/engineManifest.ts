// The engine's image manifest (docs/security/confidential-engine.md): the launch measurements of the reviewed engine
// image, signed with the code transparency key (Ed25519 + ML-DSA-65, both must verify; docs/security/code-transparency.md).
// It is the one place a measured engine's measurements come from: a confidential VM's SEV-SNP MEASUREMENT, or its TDX
// MRTD and RTMR0-3, are accepted only when a manifest signed by that key lists them for a commit on main.
//
// Same key and the same hybrid construction as the deploy's code manifest (no new signature format): Ed25519 (pure) over
// the manifest's canonical JSON (RFC 8785), ML-DSA-65 over the same bytes under its own FIPS 204 context,
// purser.engine-image-manifest/v1 (src/audit/pq.ts PQ_CONTEXT.engineImage), so a code manifest's ML-DSA signature never
// verifies as an engine manifest's. The manifest names its schema, so the Ed25519 leg cannot be read as the other either.
//
// A verified manifest is an object only verifyEngineManifest makes (a WeakSet, as the notary's trusted key): the release
// (./engineRelease.ts) refuses a look-alike with the same fields.

import { createPublicKey, verify as nodeVerify, sign as nodeSign } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { pqSign, PQ_CONTEXT } from "../audit/pq.js";
import { canonicalJson, fromB64u, toB64u, utf8 } from "../codeTransparency/manifest.js";
import type { CodeKey } from "../codeTransparency/sign.js";
import { rawKeyId, type CodeTrust } from "../codeTransparency/verify.js";

export const ENGINE_MANIFEST_SCHEMA = "purser.engine-image-manifest/v1" as const;
export const SIGNED_ENGINE_MANIFEST_SCHEMA = "purser.signed-engine-image-manifest/v1" as const;
export const ENGINE_PQ_CONTEXT = PQ_CONTEXT.engineImage;

/** One reviewed build of the engine image, as its reproducible build prints its measurement on one platform. */
export type EngineImage =
  | { platform: "sev-snp"; measurement: string }
  | { platform: "tdx"; mr_td: string; rtmr: [string, string, string, string] };

export interface EngineManifest {
  schema: typeof ENGINE_MANIFEST_SCHEMA;
  sig_scheme: "ed25519+ml-dsa-65";
  /** The reviewed commit, on main, that the images were built from. */
  git: { commit: string; ref: "refs/heads/main" };
  /** Rises with every manifest (the commit's time); a client refuses one lower than the newest it has seen. */
  sequence: number;
  images: EngineImage[];
}

export interface SignedEngineManifest {
  schema: typeof SIGNED_ENGINE_MANIFEST_SCHEMA;
  manifest: EngineManifest;
  signature: { ed25519: { key_id: string; sig: string }; ml_dsa_65: { key_id: string; sig: string } };
}

const HEX48 = /^[0-9a-f]{96}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What is wrong with a manifest's shape, or []. */
export function engineManifestShapeProblems(m: unknown): string[] {
  if (!isObj(m)) return ["the manifest is not an object"];
  const p: string[] = [];
  if (m.schema !== ENGINE_MANIFEST_SCHEMA) p.push(`schema is not ${ENGINE_MANIFEST_SCHEMA}`);
  if (m.sig_scheme !== "ed25519+ml-dsa-65") p.push("sig_scheme is not ed25519+ml-dsa-65");
  const g = m.git;
  if (!isObj(g) || typeof g.commit !== "string" || !/^[0-9a-f]{40}$/.test(g.commit) || g.ref !== "refs/heads/main") p.push("git is not a full commit on refs/heads/main");
  if (!Number.isSafeInteger(m.sequence) || (m.sequence as number) <= 0) p.push("sequence is not a positive integer");
  if (!Array.isArray(m.images) || !m.images.length) p.push("no images");
  else for (const i of m.images as unknown[]) {
    const ok = isObj(i) && ((i.platform === "sev-snp" && typeof i.measurement === "string" && HEX48.test(i.measurement) && Object.keys(i).length === 2)
      || (i.platform === "tdx" && typeof i.mr_td === "string" && HEX48.test(i.mr_td) && Array.isArray(i.rtmr) && i.rtmr.length === 4 && i.rtmr.every((r) => typeof r === "string" && HEX48.test(r)) && Object.keys(i).length === 3));
    if (!ok) { p.push("an image is not { platform: sev-snp, measurement } or { platform: tdx, mr_td, rtmr[4] } in 48-byte lowercase hex"); break; }
  }
  return p;
}

/** Signs a manifest with the code transparency key: both halves over its canonical JSON. */
export function signEngineManifest(m: EngineManifest, k: CodeKey): SignedEngineManifest {
  const shape = engineManifestShapeProblems(m);
  if (shape.length) throw new Error(`not signed: ${shape.join("; ")}`);
  const message = canonicalJson(m);
  return {
    schema: SIGNED_ENGINE_MANIFEST_SCHEMA, manifest: m,
    signature: {
      ed25519: { key_id: k.edKeyId, sig: toB64u(new Uint8Array(nodeSign(null, Buffer.from(message, "utf8"), k.ed))) },
      ml_dsa_65: { key_id: k.pq.keyId, sig: pqSign("engineImage", message, k.pq) },
    },
  };
}

/** A manifest verifyEngineManifest accepted: the only kind the release reads. */
export interface VerifiedEngineManifest {
  readonly manifest: EngineManifest;
  /** The SNP measurements and TDX builds it pins, for the platform policies. */
  readonly snpMeasurements: readonly string[];
  readonly tdxMeasurements: readonly { mrTd: string; rtmr: readonly [string, string, string, string] }[];
}
const verified = new WeakSet<VerifiedEngineManifest>();
export const isVerifiedEngineManifest = (v: unknown): v is VerifiedEngineManifest => typeof v === "object" && v !== null && verified.has(v as VerifiedEngineManifest);

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * Verifies a signed engine manifest under the pinned code transparency key (both signatures, each naming that key) and
 * refuses one older than `highWater` (a rollback to a manifest that still listed an image since found wanting). Never
 * throws.
 */
export async function verifyEngineManifest(signed: unknown, key: CodeTrust["codeKey"], o: { highWater?: number } = {}): Promise<{ ok: true; manifest: VerifiedEngineManifest } | { ok: false; problems: string[] }> {
  if (!isObj(signed) || signed.schema !== SIGNED_ENGINE_MANIFEST_SCHEMA || !isObj(signed.signature)) return { ok: false, problems: [`not a ${SIGNED_ENGINE_MANIFEST_SCHEMA}`] };
  const shape = engineManifestShapeProblems(signed.manifest);
  if (shape.length) return { ok: false, problems: shape };
  const m = signed.manifest as unknown as EngineManifest;
  const sig = signed.signature as SignedEngineManifest["signature"];
  let edPub: Uint8Array, pqPub: Uint8Array;
  try { edPub = fromB64u(key.ed25519); pqPub = fromB64u(key.ml_dsa_65); } catch { return { ok: false, problems: ["the pinned code key is not base64url"] }; }
  if (edPub.length !== 32 || pqPub.length !== 1952) return { ok: false, problems: ["the pinned code key is not an Ed25519 and an ML-DSA-65 public key"] };
  const problems: string[] = [];
  if (!isObj(sig.ed25519) || sig.ed25519.key_id !== (await rawKeyId(edPub))) problems.push("the Ed25519 signature names another key than the pinned one");
  if (!isObj(sig.ml_dsa_65) || sig.ml_dsa_65.key_id !== (await rawKeyId(pqPub))) problems.push("the ML-DSA-65 signature names another key than the pinned one");
  const msg = utf8(canonicalJson(m));
  let edOk = false, pqOk = false;
  try { edOk = nodeVerify(null, msg, createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, edPub]), format: "der", type: "spki" }), fromB64u(sig.ed25519.sig)); } catch { /* malformed */ }
  try { pqOk = ml_dsa65.verify(fromB64u(sig.ml_dsa_65.sig), msg, pqPub, { context: utf8(ENGINE_PQ_CONTEXT) }); } catch { /* malformed */ }
  if (!edOk) problems.push("the Ed25519 signature does not verify over the manifest");
  if (!pqOk) problems.push("the ML-DSA-65 signature does not verify over the manifest (under purser.engine-image-manifest/v1)");
  if (o.highWater !== undefined && m.sequence < o.highWater) problems.push(`the manifest's sequence ${m.sequence} is older than one already seen (${o.highWater}): a rollback`);
  if (problems.length) return { ok: false, problems };
  const v: VerifiedEngineManifest = Object.freeze({
    manifest: m,
    snpMeasurements: Object.freeze(m.images.flatMap((i) => (i.platform === "sev-snp" ? [i.measurement] : []))),
    tdxMeasurements: Object.freeze(m.images.flatMap((i) => (i.platform === "tdx" ? [{ mrTd: i.mr_td, rtmr: i.rtmr }] : []))),
  });
  verified.add(v);
  return { ok: true, manifest: v };
}
