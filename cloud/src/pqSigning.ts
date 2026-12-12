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
// Rotation: with PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS set (the old secret, while the engine's checkpoint chain moves to
// the new one), the company's keys under the old secret still verify (companyVerifyKeys) and GET /v1/pq/keys publishes
// them as `previous`, so a verifier can pin both until the old one is removed; only the current secret signs.
//
// The secret is set per isolate by the Worker (./worker.ts, as ./sealedFields.ts useFieldKey) and by the test cloud;
// it is never stored, logged or returned. Only public keys leave this module. A secret too short to be 32 random bytes
// is not used, and logged (cloud_pq_secret_too_short), as the engine's checkpoints say of the same secret.
import { hkdfSync } from "node:crypto";
import { compositeSigner, publicOf, type CompositeKey, type CompositePurpose, type CompositeSigner } from "../../src/crypto/compositeSig.js";
import { logEvent } from "./log.js";

const SALT = "purser.cloud-composite-seed/v1";
/** As long as 32 random bytes in base64 at least (the checkpoint secret's own rule, ./engine/checkpoints.ts). */
const MIN_SECRET = 43;
const TENANT = /^t_[A-Za-z0-9_-]{6,64}$/;
/** Key generation costs a few milliseconds: kept per company and purpose for the isolate's life (a bounded map). */
const MAX_KEPT = 256;

let secret: string | null = null;
let previous: string | null = null;
const kept = new Map<string, CompositeSigner>();

function usable(s: string | null | undefined, name: string): string | null {
  const v = typeof s === "string" ? s.trim() : "";
  if (v && v.length < MIN_SECRET) logEvent("error", "cloud_pq_secret_too_short", { secret: name, what: "shorter than 32 random bytes in base64: not used; no composite signature is made with it" });
  return v.length >= MIN_SECRET ? v : null;
}

/** The secrets for this isolate (the Worker's PURSER_CLOUD_CHECKPOINT_KEY and, during its rotation, the one before), or null: no composite key here. */
export function useCloudPqSecret(s: string | null | undefined, prev: string | null | undefined = null): void {
  const next = usable(s, "PURSER_CLOUD_CHECKPOINT_KEY"), nextPrev = next ? usable(prev, "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS") : null;
  if (next !== secret || nextPrev !== previous) kept.clear();
  secret = next;
  previous = nextPrev;
}

function derive(from: string, tenantId: string, purpose: CompositePurpose, which: "c" | "p"): CompositeSigner {
  const k = `${which}|${purpose}|${tenantId}`;
  let s = kept.get(k);
  if (!s) {
    s = compositeSigner(new Uint8Array(hkdfSync("sha256", from, SALT, `${purpose}|${tenantId}`, 32)));
    kept.set(k, s);
    while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  }
  return s;
}

/** Whether this cloud has the secret, so composite signatures are made. */
export const cloudPqReady = (): boolean => secret !== null;

/** The company's signer for a purpose, or null without the secret (or for what is not a company id). */
export function companySigner(tenantId: string, purpose: CompositePurpose): CompositeSigner | null {
  if (!secret || !TENANT.test(tenantId)) return null;
  return derive(secret, tenantId, purpose, "c");
}

/** The company's keys that verify for a purpose: the current one, and during a rotation the previous one. */
export function companyVerifyKeys(tenantId: string, purpose: CompositePurpose): CompositeKey[] {
  if (!secret || !TENANT.test(tenantId)) return [];
  return [publicOf(derive(secret, tenantId, purpose, "c")), ...(previous ? [publicOf(derive(previous, tenantId, purpose, "p"))] : [])];
}

type PublicSet = { export_manifest: CompositeKey | null; security_checkpoint: CompositeKey | null; webhook: { alg: "ML-DSA-65"; kid: string; public_key: string } | null };
const publicSet = (of: (p: CompositePurpose) => CompositeSigner | null): PublicSet => {
  const ex = of("exportManifest"), cp = of("securityCheckpoint"), wh = of("webhook");
  return {
    export_manifest: ex ? publicOf(ex) : null,
    security_checkpoint: cp ? publicOf(cp) : null,
    webhook: wh ? { alg: "ML-DSA-65", kid: wh.ml_dsa_key_id, public_key: wh.ml_dsa_65 } : null,
  };
};

/**
 * The company's public keys, for a verifier to pin (GET /v1/pq/keys); null halves without the secret. `previous`: the
 * keys under the old secret during a rotation (what they signed still verifies), else null.
 */
export function companyPublicKeys(tenantId: string): PublicSet & { previous: PublicSet | null } {
  const ok = !!secret && TENANT.test(tenantId);
  return {
    ...publicSet((p) => companySigner(tenantId, p)),
    previous: ok && previous ? publicSet((p) => derive(previous!, tenantId, p, "p")) : null,
  };
}
