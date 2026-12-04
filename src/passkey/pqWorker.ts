// The dedicated module Web Worker that holds the post-quantum approval key for the moments it is used (4 Dec). The page
// runs the passkey's ceremony (only a page can call navigator.credentials) and hands the PRF output to this worker as a
// transferred buffer, so the page's copy is detached at once; the worker unwraps the seed, signs, zeroes the seed, the
// secret key and the PRF output, and answers with a signature only. A new key's seed is made here and never leaves:
// the page gets its public key, id and the challenge its ceremony signs. No DOM, no other script: the worker file is
// bundled with nothing but src/passkey/pqClient.ts and @noble/post-quantum (scripts/pq-approval-module.ts) and served
// from Purser Cloud's own origin (/assets/pq-approval-worker.mjs; CSP worker-src 'self', script-src without
// 'unsafe-eval'). Nothing unwrapped is ever stored, here or anywhere.
//
// handle() is the whole protocol, so the tests run it in Node exactly as the worker runs it.

import { finishEnrolment, newPqKey, passkeyChallenge, policyBinding, removalBinding, signApproval, signPolicy, signRemoval, toB64u, zeroize, type NewPqKey, type PqKeyRecord } from "./pqClient.js";

export type PqRequest =
  | { id: number; op: "new"; credential_id: string; company_id: string; alg?: number }
  | { id: number; op: "enrol"; handle: string; prf: ArrayBuffer | null }
  | { id: number; op: "approve"; record: PqKeyRecord; prf: ArrayBuffer | null; signed_sha256: string }
  | { id: number; op: "removal_binding"; record: PqKeyRecord }
  | { id: number; op: "remove"; record: PqKeyRecord; prf: ArrayBuffer | null }
  | { id: number; op: "policy_binding"; company_id: string; on: boolean; version: number }
  | { id: number; op: "policy"; record: PqKeyRecord; prf: ArrayBuffer | null; on: boolean; version: number }
  | { id: number; op: "forget"; handle: string };

export type PqResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

/** New keys waiting for their ceremony, by a handle the page holds; each is used once and dropped (its seed zeroed). */
const pending = new Map<string, NewPqKey>();
/** A key not finished within this long is dropped and its seed zeroed. */
const PENDING_MS = 3 * 60 * 1000;

const bytesOf = (b: ArrayBuffer | null): Uint8Array | null => (b instanceof ArrayBuffer ? new Uint8Array(b) : null);

function drop(handle: string): void {
  const k = pending.get(handle);
  if (k) zeroize(k.seed);
  pending.delete(handle);
}

/** One request of the page, answered with what it may know: never a seed, a secret key or a PRF output. */
export async function handle(m: PqRequest): Promise<PqResponse> {
  try {
    switch (m.op) {
      case "new": {
        const k = await newPqKey(m.credential_id, m.company_id, m.alg ?? undefined);
        const h = toB64u(globalThis.crypto.getRandomValues(new Uint8Array(16)));
        pending.set(h, k);
        const t = setTimeout(() => drop(h), PENDING_MS) as unknown as { unref?: () => void };
        t.unref?.();
        return { id: m.id, ok: true, value: { handle: h, key_id: k.keyId, public_key: toB64u(k.publicKey), binding: k.binding, challenge: toB64u(k.challenge) } };
      }
      case "enrol": {
        const k = pending.get(m.handle);
        pending.delete(m.handle);
        if (!k) { zeroize(bytesOf(m.prf)); throw new Error("this new post-quantum key is gone (it waits three minutes at most); start again"); }
        return { id: m.id, ok: true, value: await finishEnrolment(k, bytesOf(m.prf)) };
      }
      case "approve": return { id: m.id, ok: true, value: await signApproval(m.record, bytesOf(m.prf), m.signed_sha256) };
      case "removal_binding": { const binding = await removalBinding(m.record); return { id: m.id, ok: true, value: { binding, challenge: toB64u(await passkeyChallenge(binding)) } }; }
      case "remove": return { id: m.id, ok: true, value: await signRemoval(m.record, bytesOf(m.prf)) };
      case "policy_binding": { const binding = await policyBinding(m.on, m.version, m.company_id); return { id: m.id, ok: true, value: { binding, challenge: toB64u(await passkeyChallenge(binding)) } }; }
      case "policy": return { id: m.id, ok: true, value: await signPolicy(m.record, bytesOf(m.prf), m.on, m.version) };
      case "forget": drop(m.handle); return { id: m.id, ok: true, value: null };
      default: return { id: (m as { id: number }).id, ok: false, error: "unknown request" };
    }
  } catch (e) {
    return { id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Tests: how many new keys wait (each with its seed). */
export const pendingKeys = (): number => pending.size;

// In a worker (no window, a postMessage of its own): answer each message.
const scope = globalThis as unknown as { window?: unknown; postMessage?: (m: unknown) => void; addEventListener?: (t: string, f: (e: { data: PqRequest }) => void) => void; WorkerGlobalScope?: unknown };
if (scope.WorkerGlobalScope !== undefined && scope.window === undefined && typeof scope.addEventListener === "function" && typeof scope.postMessage === "function") {
  scope.addEventListener("message", (e) => { void handle(e.data).then((r) => scope.postMessage!(r)); });
}
