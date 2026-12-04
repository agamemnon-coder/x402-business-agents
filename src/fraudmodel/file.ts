// The anomaly model as a signed, versioned file per tenant. Signed with the hybrid signature Purser's audit pack and
// compliance manifests already use (src/audit/pack.ts): Ed25519 over the model's canonical JSON (RFC 8785) and ML-DSA-65
// (FIPS 204) beside it, the scheme and the ML-DSA public key inside what both keys sign; it verifies only when both do
// (src/audit/pack.ts manifestSignatureChecks) and both public keys are the pinned ones. The model's schema
// ("purser.anomaly-model/v1") is inside the signed body, so no audit pack manifest is ever a model and no model a manifest.
//
// What a load refuses, before a single payment is scored with it: a file whose signature does not verify (one byte
// changed), a key that is not pinned, another tenant's model, a schema it does not know, and a version other than the
// one the tenant activated (an older, validly signed model swapped back in).

import type { KeyObject } from "node:crypto";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { hybridManifestFields, manifestSignatureChecks, signManifest, signManifestPq } from "../audit/pack.js";
import { keyIdOf, rawPublicKey } from "../audit/checkpoint.js";
import { createPublicKey } from "node:crypto";
import { MODEL_SCHEMA, type AnomalyModel } from "./model.js";

/** The model with its signer's fields, as signed. */
export type SignedModelBody = AnomalyModel & { public_key: string; key_id: string; sig_scheme: string; pq_public_key: string };
/** The file: the signed body and its two signatures. */
export interface ModelFile { model: SignedModelBody; signature: string; pq_signature: string }

const FileSchema = z.object({
  model: z.object({ schema: z.literal(MODEL_SCHEMA), tenant: z.string().regex(/^[0-9a-f]{32}$/), version: z.number().int().positive(), public_key: z.string(), key_id: z.string(), sig_scheme: z.string(), pq_public_key: z.string() }).passthrough(),
  signature: z.string().regex(/^[A-Za-z0-9_-]+$/),
  pq_signature: z.string().regex(/^[A-Za-z0-9_-]+$/),
}).strict();

/** Signs a fitted model with an Ed25519 key (and the ML-DSA-65 key derived from it). */
export function signModel(model: AnomalyModel, key: KeyObject): ModelFile {
  const pub = rawPublicKey(createPublicKey(key));
  const body: SignedModelBody = { ...model, public_key: pub, key_id: keyIdOf(pub), ...hybridManifestFields({ key }) };
  return { model: body, signature: signManifest(body, { key }), pq_signature: signManifestPq(body, { key }) };
}

/** The file's bytes, as written and hashed: canonical enough (the body's own key order, which fitModel fixes). */
export const fileBytes = (f: ModelFile): string => `${JSON.stringify(f)}\n`;
export const fileSha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** The keys a tenant pinned when it activated a model: the Ed25519 public key and the ML-DSA-65 one. */
export interface PinnedModelKeys { ed25519: string; ml_dsa_65: string }

/**
 * Reads and checks a model file's text: the model, or the reason it is refused. `expect`: the tenant it must be for,
 * the version that tenant activated, and the pinned keys.
 */
export function verifyModelFile(text: string, expect: { tenant: string; version: number; keys: PinnedModelKeys }): { ok: true; model: AnomalyModel; sha256: string } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return no("the model file is not JSON"); }
  const f = FileSchema.safeParse(parsed);
  if (!f.success) return no("the model file is not a signed anomaly model");
  const m = f.data.model as unknown as SignedModelBody;
  const checks = manifestSignatureChecks(m, f.data.signature, [expect.keys.ed25519, `ml-dsa-65:${expect.keys.ml_dsa_65}`], f.data.pq_signature);
  const bad = checks.find((c) => !c.ok);
  if (bad) return no(`the model file's signature does not stand: ${bad.detail}`);
  if (m.tenant !== expect.tenant) return no(`the model was fitted for tenant ${m.tenant.slice(0, 8)}…, not this one (${expect.tenant.slice(0, 8)}…): one company's model is never used for another`);
  if (m.version !== expect.version) return no(`the model is version ${m.version}, not the version ${expect.version} this tenant activated`);
  const { public_key: _p, key_id: _k, sig_scheme: _s, pq_public_key: _q, ...model } = m;
  return { ok: true, model: model as AnomalyModel, sha256: fileSha256(text) };
}

/** Writes a model file (the directory per tenant is the caller's: <dir>/<tenant>/anomaly-model.v<version>.json). */
export function writeModelFile(path: string, f: ModelFile): string {
  const text = fileBytes(f);
  writeFileSync(path, text, { mode: 0o600 });
  return fileSha256(text);
}
export const readModelFile = (path: string): string => readFileSync(path, "utf8");
