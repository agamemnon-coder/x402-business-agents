// The dedicated module Web Worker that holds the hybrid post-quantum approval's ML-DSA key for the moments it is used
// (4 Dec): the default kind of post-quantum leg (src/passkey/pqLeg.ts), a WebAuthn ML-DSA credential that only the
// hardware passkey's PRF output unlocks (src/passkey/pqClient.ts). The page runs the passkey's ceremonies (only a page
// can call navigator.credentials) and hands the PRF output to this worker as a transferred buffer, so the page's copy is
// detached at once; the worker unwraps the seed, signs, zeroes the seed, the secret key and the PRF output, and answers
// with WebAuthn JSON only. A new leg's seed is made here and leaves only wrapped. No DOM, no other script: the file is
// bundled with nothing but pqClient.ts and @noble/post-quantum (scripts/pq-approval-worker.ts) and served from Purser
// Cloud's own origin (/assets/pq-approval-worker.mjs, under a CSP of its own: no network, no script, no eval; the
// console's CSP: worker-src 'self', no 'unsafe-eval'). Nothing unwrapped is ever stored, here or anywhere.
//
// handle() is the whole protocol, so the tests run it in Node exactly as the worker runs it.

import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { bindLeg, createLeg, revokeChallenge, signWithLeg, zeroize, type LegRecord, type NewLeg, type Rp } from "./pqClient.js";

export type PqRequest =
  | { id: number; op: "create"; partner: string; challenge: string; rp: Rp; alg?: number }
  | { id: number; op: "bind"; handle: string; prf: ArrayBuffer | null; company_id: string; previous?: LegRecord }
  | { id: number; op: "assert"; record: LegRecord; prf: ArrayBuffer | null; challenge: string; rp: Rp }
  | { id: number; op: "revoke_challenge"; credential_id: string }
  | { id: number; op: "forget"; handle: string }
  /** /verify (21 Dec): check an ML-DSA signature with this library; public data only, no key of this worker's. */
  | { id: number; op: "verify"; name: string; public_key: Uint8Array; signature: Uint8Array; data: Uint8Array; context?: string };

export type PqResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

/** New legs waiting for their binding ceremony, by a handle the page holds; each is used once and dropped (its seed zeroed). */
const pending = new Map<string, NewLeg>();
/** A leg not bound within this long is dropped and its seed zeroed. */
const PENDING_MS = 3 * 60 * 1000;

const bytesOf = (b: ArrayBuffer | null | undefined): Uint8Array | null => (b instanceof ArrayBuffer ? new Uint8Array(b) : null);
const handleOf = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, "0")).join("");

function drop(handle: string): void {
  const k = pending.get(handle);
  if (k) zeroize(k.seed);
  pending.delete(handle);
}

/** In a worker, the origin it was served from: a leg signs for that origin only (the page cannot name another). */
function ownOrigin(): string | null {
  const l = (globalThis as { location?: { origin?: unknown } }).location;
  return typeof l?.origin === "string" && /^https?:/.test(l.origin) ? l.origin : null;
}
function checkRp(rp: Rp): void {
  const own = ownOrigin();
  if (own && rp.origin !== own) throw new Error("this worker signs for its own origin only");
}

const VERIFIERS = new Map([["ML-DSA-65", ml_dsa65], ["ML-DSA-87", ml_dsa87]]);
/** true or false; it throws for an algorithm this worker does not have, so the page says "not checked", never "pass". */
function verifyMlDsa(name: string, publicKey: Uint8Array, signature: Uint8Array, data: Uint8Array, context?: string): boolean {
  const lib = VERIFIERS.get(name);
  if (!lib) throw new Error(`${name} cannot be checked here`);
  try { return lib.verify(signature, data, publicKey, context ? { context: new TextEncoder().encode(context) } : {}) === true; } catch { return false; } // malformed input is not a signature
}

/** One request of the page, answered with what it may know: never a seed, a secret key or a PRF output. */
export async function handle(m: PqRequest): Promise<PqResponse> {
  try {
    switch (m.op) {
      case "create": {
        checkRp(m.rp);
        const k = await createLeg({ partner: m.partner, challenge: m.challenge, rp: m.rp, ...(m.alg !== undefined ? { alg: m.alg } : {}) });
        const h = handleOf();
        pending.set(h, k);
        const t = setTimeout(() => drop(h), PENDING_MS) as unknown as { unref?: () => void };
        t.unref?.();
        return { id: m.id, ok: true, value: { handle: h, credential_id: k.credentialId, registration: k.registration, spki_sha256: k.spkiSha256, bind_challenge: k.bindChallenge } };
      }
      case "bind": {
        const k = pending.get(m.handle);
        pending.delete(m.handle);
        if (!k) { zeroize(bytesOf(m.prf)); throw new Error("this new post-quantum key is gone (it waits three minutes at most); start again"); }
        return { id: m.id, ok: true, value: await bindLeg(k, bytesOf(m.prf), m.company_id, m.previous) };
      }
      case "assert": checkRp(m.rp); return { id: m.id, ok: true, value: await signWithLeg(m.record, bytesOf(m.prf), m.challenge, m.rp) };
      case "revoke_challenge": return { id: m.id, ok: true, value: { challenge: await revokeChallenge(m.credential_id) } };
      case "forget": drop(m.handle); return { id: m.id, ok: true, value: null };
      case "verify": return { id: m.id, ok: true, value: verifyMlDsa(m.name, m.public_key, m.signature, m.data, m.context) };
      default: return { id: (m as { id: number }).id, ok: false, error: "unknown request" };
    }
  } catch (e) {
    return { id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Tests: how many new legs wait (each with its seed). */
export const pendingKeys = (): number => pending.size;

// In a worker (no window, a postMessage of its own): answer each message.
const scope = globalThis as unknown as { window?: unknown; postMessage?: (m: unknown) => void; addEventListener?: (t: string, f: (e: { data: PqRequest }) => void) => void; WorkerGlobalScope?: unknown };
if (scope.WorkerGlobalScope !== undefined && scope.window === undefined && typeof scope.addEventListener === "function" && typeof scope.postMessage === "function") {
  scope.addEventListener("message", (e) => { void handle(e.data).then((r) => scope.postMessage!(r)); });
}
