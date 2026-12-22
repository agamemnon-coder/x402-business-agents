// The keys this cloud seals with at rest, taken from the Worker's secrets, in one place: the Worker (./worker.ts) and each
// company's Durable Object (./engine/hostWorker.ts) are isolates of their own, and both seal and open since 22 Dec 2026.
import { loadXwing } from "../../src/crypto/xwingLean.js";
import { useFieldKey } from "./sealedFields.js";
import type { Sql } from "./store.js";
import { useDekClassicalRefused, useDekPqKey, useLostSealingKeys } from "./tenantDek.js";
import { useTenantKeys } from "./tenantKeys.js";

export interface SealingEnv {
  /** The key that seals each company's data keys (32 random bytes, base64), and the one before it while it is rotated. */
  OAUTH_TOKEN_KEY?: string;
  OAUTH_TOKEN_KEY_PREVIOUS?: string;
  /** The hybrid (X-Wing) wrap of those data keys (docs/security/post-quantum.md). */
  PURSER_DEK_PQ_KEY?: string;
  PURSER_DEK_PQ_KEY_PREVIOUS?: string;
  PURSER_DEK_CLASSICAL_REFUSED?: string;
  /** The ids of sealing keys the operator declares lost for good (./tenantDek.ts useLostSealingKeys); no secret. */
  PURSER_SEALING_KEYS_LOST?: string;
  /** Purser's own credentials at AWS KMS, for a company's own key there (docs/security/byok.md). */
  BYOK_AWS_ACCESS_KEY_ID?: string;
  BYOK_AWS_SECRET_ACCESS_KEY?: string;
}

/** Sets them for this isolate; `ready` before the first value is sealed or opened. */
export function useSealingKeys(b: SealingEnv, sql: Sql): { ready(): Promise<void> } {
  // Unset: nothing new is sealed (the routes say which secret to set); rows written before still work.
  useFieldKey(b.OAUTH_TOKEN_KEY ?? null, b.OAUTH_TOKEN_KEY_PREVIOUS ?? null);
  useDekPqKey(b.PURSER_DEK_PQ_KEY ?? null, b.PURSER_DEK_PQ_KEY_PREVIOUS ?? null);
  useDekClassicalRefused(b.PURSER_DEK_CLASSICAL_REFUSED === "1");
  useLostSealingKeys(b.PURSER_SEALING_KEYS_LOST);
  // A company's own key (./tenantKeys.ts): which KMS this cloud reaches, with Purser's own credentials there.
  const id = b.BYOK_AWS_ACCESS_KEY_ID, secret = b.BYOK_AWS_SECRET_ACCESS_KEY;
  useTenantKeys(sql, id && secret ? { aws: { credentials: async () => ({ accessKeyId: id, secretAccessKey: secret }) } } : {});
  return { ready: async () => { if (b.PURSER_DEK_PQ_KEY) await loadXwing(); } };
}
