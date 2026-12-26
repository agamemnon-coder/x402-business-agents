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
// Two secrets (26 Dec 2026, P03-012): with PURSER_CLOUD_CHECKPOINT_PQ_KEY set, the ML-DSA-65 half of a company's exports and
// security checkpoints (APART) comes from that one, so one leaked secret does not make both signatures. The key before signs
// the new one over (hand_over at GET /v1/pq/keys; a checkpoint that names it, ./securityCheckpoints.ts), what it signed
// still verifies, and a checkpoint chain never goes back to it. Unset: as before. A value that is too short, or the same as
// the first secret's: no key for those two, never the weaker one. The webhook's and the agents' keys are as they were.
//
// The secret is set per isolate by the Worker (./worker.ts, as ./sealedFields.ts useFieldKey) and by the test cloud;
// it is never stored, logged or returned. Only public keys leave this module. A secret too short to be 32 random bytes
// is not used, and logged (cloud_pq_secret_too_short), as the engine's checkpoints say of the same secret.
import { hkdfSync } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { compositeSigner, publicOf, type CompositeKey, type CompositePurpose, type CompositeSignature, type CompositeSigner } from "../../src/crypto/compositeSig.js";
import { logEvent } from "./log.js";

const SALT = "purser.cloud-composite-seed/v1";
/** As long as 32 random bytes in base64 at least (the checkpoint secret's own rule, ./engine/checkpoints.ts). */
const MIN_SECRET = 43;
const TENANT = /^t_[A-Za-z0-9_-]{6,64}$/;
/** Key generation costs a few milliseconds: kept per company and purpose for the isolate's life (a bounded map). */
const MAX_KEPT = 256;

/** The purposes whose ML-DSA half has a secret of its own where one is set. */
const APART: ReadonlySet<CompositePurpose> = new Set(["exportManifest", "securityCheckpoint"]);
const PQ_SALT = "purser.cloud-composite-pq-seed/v1";

/** The secrets here, by a short name each: c and p the first one and the one before it, q and r the ML-DSA half's. */
let secret: string | null = null, previous: string | null = null, pqNow: string | null = null, pqBefore: string | null = null;
/** The second secret is set and cannot be used: what needs it has no key. */
let pqBad = false;
const kept = new Map<string, CompositeSigner>();

function usable(s: string | null | undefined, name: string): string | null {
  const v = typeof s === "string" ? s.trim() : "";
  if (v && v.length < MIN_SECRET) logEvent("error", "cloud_pq_secret_too_short", { secret: name, what: "shorter than 32 random bytes in base64: not used; no composite signature is made with it" });
  return v.length >= MIN_SECRET ? v : null;
}

/**
 * The secrets for this isolate (the Worker's PURSER_CLOUD_CHECKPOINT_KEY and, during its rotation, the one before), or null:
 * no composite key here. `pq`, `pqPrev`: the ML-DSA half's own (PURSER_CLOUD_CHECKPOINT_PQ_KEY), and the one before that.
 */
export function useCloudPqSecret(s: string | null | undefined, prev: string | null | undefined = null, pq: string | null | undefined = null, pqPrev: string | null | undefined = null): void {
  const next = usable(s, "PURSER_CLOUD_CHECKPOINT_KEY"), nextPrev = next ? usable(prev, "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS") : null;
  let q = next && pq ? usable(pq, "PURSER_CLOUD_CHECKPOINT_PQ_KEY") : null;
  const same = q !== null && (q === next || q === nextPrev);
  if (same) logEvent("error", "cloud_pq_secret_same", { secret: "PURSER_CLOUD_CHECKPOINT_PQ_KEY", what: "the same as the first secret: not used; exports and security checkpoints are not signed until it is another one" });
  if (same) q = null;
  const r = q && pqPrev ? usable(pqPrev, "PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS") : null;
  if (next !== secret || nextPrev !== previous || q !== pqNow || r !== pqBefore) kept.clear();
  secret = next; previous = nextPrev; pqNow = q; pqBefore = r;
  pqBad = !!next && !!pq?.trim() && q === null;
}

/** The company's keys for a purpose: the one that signs, then those that signed before it and still verify. Each made when it is asked for. */
function keysOf(tenantId: string, purpose: CompositePurpose): (() => CompositeSigner)[] {
  if (!secret || !TENANT.test(tenantId) || (APART.has(purpose) && pqBad)) return [];
  const seed = (from: string, salt: string) => new Uint8Array(hkdfSync("sha256", from, salt, `${purpose}|${tenantId}`, 32));
  const mk = (ed: string, edName: string, ml: string | null = null, mlName = "") => () => {
    const k = `${edName}${mlName}|${purpose}|${tenantId}`;
    let s = kept.get(k);
    if (!s) {
      s = compositeSigner(seed(ed, SALT), ml === null ? undefined : seed(ml, PQ_SALT));
      kept.set(k, s);
      while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
    }
    return s;
  };
  const plain = [mk(secret, "c"), ...(previous ? [mk(previous, "p")] : [])];
  if (!pqNow || !APART.has(purpose)) return plain;
  return [mk(secret, "c", pqNow, "q"), ...(previous ? [mk(previous, "p", pqNow, "q")] : []), ...(pqBefore ? [mk(secret, "c", pqBefore, "r")] : []), ...plain];
}

/** Whether this cloud has the secret, so composite signatures are made. */
export const cloudPqReady = (): boolean => secret !== null;
/** Whether the ML-DSA half of exports and security checkpoints has a secret of its own here. */
export const pqApart = (): boolean => pqNow !== null;

/** The company's signer for a purpose, or null without the secret (or for what is not a company id). */
export const companySigner = (tenantId: string, purpose: CompositePurpose): CompositeSigner | null => keysOf(tenantId, purpose)[0]?.() ?? null;

/** The company's keys that verify for a purpose: the current one, and those before it (during a rotation, and since the ML-DSA half has its own secret). */
export const companyVerifyKeys = (tenantId: string, purpose: CompositePurpose): CompositeKey[] => keysOf(tenantId, purpose).map((k) => publicOf(k()));

/** The signer with this key id, now or before: only to hand a checkpoint chain over from it. */
export const signerBefore = (tenantId: string, purpose: CompositePurpose, keyId: string): CompositeSigner | null => {
  for (const k of keysOf(tenantId, purpose)) if (k().key_id === keyId) return k();
  return null;
};

type PublicSet = { export_manifest: CompositeKey | null; security_checkpoint: CompositeKey | null; webhook: { alg: "ML-DSA-65"; kid: string; public_key: string } | null };
const publicSet = (of: (p: CompositePurpose) => CompositeSigner | null): PublicSet => {
  const ex = of("exportManifest"), cp = of("securityCheckpoint"), wh = of("webhook");
  return {
    export_manifest: ex ? publicOf(ex) : null,
    security_checkpoint: cp ? publicOf(cp) : null,
    webhook: wh ? { alg: "ML-DSA-65", kid: wh.ml_dsa_key_id, public_key: wh.ml_dsa_65 } : null,
  };
};

/** The key before's word for the one that signs now: who pinned the old one takes the new one from it, once. */
export interface KeyHandOver { statement: { schema: "purser.key-hand-over/v1"; tenant_id: string; purpose: CompositePurpose; from: string; to: CompositeKey }; signature: CompositeSignature }
function handOverOf(tenantId: string, purpose: CompositePurpose): KeyHandOver | null {
  const [now, before] = keysOf(tenantId, purpose);
  if (!now || !before) return null;
  const statement = { schema: "purser.key-hand-over/v1" as const, tenant_id: tenantId, purpose, from: before().key_id, to: publicOf(now()) };
  return { statement, signature: before().sign("keyHandOver", new TextEncoder().encode(jcs(statement as unknown as Json))) };
}

/**
 * The company's public keys, for a verifier to pin (GET /v1/pq/keys); null halves without the secret. `previous`: the
 * keys before (what they signed still verifies), else null. `hand_over`: since the ML-DSA half has a secret of its own, the
 * key before's signed word for the new one.
 */
export function companyPublicKeys(tenantId: string): PublicSet & { previous: PublicSet | null; hand_over: { export_manifest: KeyHandOver | null; security_checkpoint: KeyHandOver | null } | null } {
  const before = publicSet((p) => keysOf(tenantId, p)[1]?.() ?? null);
  return {
    ...publicSet((p) => companySigner(tenantId, p)),
    previous: before.export_manifest || before.security_checkpoint || before.webhook ? before : null,
    hand_over: pqNow && TENANT.test(tenantId) ? { export_manifest: handOverOf(tenantId, "exportManifest"), security_checkpoint: handOverOf(tenantId, "securityCheckpoint") } : null,
  };
}
