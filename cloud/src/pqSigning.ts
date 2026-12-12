// Purser Cloud's composite signing keys for a company's own records (12 Dec 2026; src/crypto/compositeSig.ts,
// docs/security/post-quantum.md): one Ed25519 + ML-DSA-65 key per company and purpose (its export manifests, its
// security-event checkpoints, its outbound webhooks), each a 32-byte seed derived with HKDF-SHA256 from the Worker secret
// PURSER_CLOUD_CHECKPOINT_KEY (the one the engine's audit checkpoints already derive their keys from; no new secret),
// salt "purser.cloud-composite-seed/v1", info "<purpose>|<company id>". One company's key signs nothing that verifies
// as another's, and the three purposes never share a key.
//
// Without the secret (or one shorter than 32 random bytes in base64): no key, and each caller says so instead of signing
// with anything weaker. An export is still made, labelled unsigned; a webhook carries its HMAC alone; no security
// checkpoint is made. The console's Post-quantum page and GET /v1/pq say which.
//
// The secret is set per isolate by the Worker (./worker.ts, as ./sealedFields.ts useFieldKey) and by the test cloud;
// it is never stored, logged or returned. Only public keys leave this module.
import { hkdfSync } from "node:crypto";
import { compositeSigner, publicOf, type CompositeKey, type CompositePurpose, type CompositeSigner } from "../../src/crypto/compositeSig.js";

const SALT = "purser.cloud-composite-seed/v1";
/** As long as 32 random bytes in base64 at least (the checkpoint secret's own rule, ./engine/checkpoints.ts). */
const MIN_SECRET = 43;
const TENANT = /^t_[A-Za-z0-9_-]{6,64}$/;
/** Key generation costs a few milliseconds: kept per company and purpose for the isolate's life (a bounded map). */
const MAX_KEPT = 256;

let secret: string | null = null;
const kept = new Map<string, CompositeSigner>();

/** The secret for this isolate (the Worker's PURSER_CLOUD_CHECKPOINT_KEY), or null: no composite key here. */
export function useCloudPqSecret(s: string | null | undefined): void {
  const v = typeof s === "string" ? s.trim() : "";
  const next = v.length >= MIN_SECRET ? v : null;
  if (next !== secret) kept.clear();
  secret = next;
}

/** Whether this cloud has the secret, so composite signatures are made. */
export const cloudPqReady = (): boolean => secret !== null;

/** The company's signer for a purpose, or null without the secret (or for what is not a company id). */
export function companySigner(tenantId: string, purpose: CompositePurpose): CompositeSigner | null {
  if (!secret || !TENANT.test(tenantId)) return null;
  const k = `${purpose}|${tenantId}`;
  let s = kept.get(k);
  if (!s) {
    s = compositeSigner(new Uint8Array(hkdfSync("sha256", secret, SALT, k, 32)));
    kept.set(k, s);
    while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  }
  return s;
}

/** The company's public keys, for a verifier to pin (GET /v1/pq/keys); null halves without the secret. */
export function companyPublicKeys(tenantId: string): { export_manifest: CompositeKey | null; security_checkpoint: CompositeKey | null; webhook: { alg: "ML-DSA-65"; kid: string; public_key: string } | null } {
  const ex = companySigner(tenantId, "exportManifest"), cp = companySigner(tenantId, "securityCheckpoint"), wh = companySigner(tenantId, "webhook");
  return {
    export_manifest: ex ? publicOf(ex) : null,
    security_checkpoint: cp ? publicOf(cp) : null,
    webhook: wh ? { alg: "ML-DSA-65", kid: wh.ml_dsa_key_id, public_key: wh.ml_dsa_65 } : null,
  };
}
