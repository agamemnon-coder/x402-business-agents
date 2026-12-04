// The runner's sync to Purser Cloud, authenticated post-quantum (cloud/src/syncChannel.ts; docs/security/
// post-quantum.md, "Our own channels"). On its own with no imports, so what loosens the policy (src/policy/loosens.ts,
// pure) reads it without the channel code. It lives in src/config/, not src/policy/, so the cloud Worker reads the key
// without reaching the engine's directories (test/cloud-engine-bundle.test.ts).
//
//   sync.pq_channel   "required": every sync request carries a hybrid Ed25519 + ML-DSA-65 proof by the runner key
//                     pinned to its API key. Required for every company Purser Cloud creates from 4 Dec 2026; optional
//                     (no value) for a company made before.
//
// Turning it on tightens; turning it off (or to anything unreadable) loosens: in Purser Cloud only a signed-in owner
// does it, with a fresh passkey check.

export const SYNC_PQ_KEY = "sync.pq_channel";

/** Whether a change of the sync proof's key loosens the policy, or null for any other key. */
export function syncPqLoosens(key: string, from: string, to: string): boolean | null {
  if (key !== SYNC_PQ_KEY) return null;
  return from === "required" && to !== "required";
}
