// The runner's requests to the relay, signed (P11-034, P08-041): instead of sending the relay token itself as a bearer
// on every sync, the runner sends an HMAC-SHA256 over the method, the path, the time, a fresh nonce and the body's
// SHA-256, keyed by a key derived from the token ("purser/relay-sync/v1"). The token never travels; a recorded request
// cannot be replayed (the relay keeps each nonce for longer than the window and refuses one it saw) nor carry another
// body or reach another path; one older or newer than RELAY_SIG_WINDOW_MS is refused. Web Crypto only: the Worker and
// the runner (Node.js) run the same code.

export const RELAY_SIG_HEADER = "x-purser-relay-sig";
export const RELAY_SIG_WINDOW_MS = 5 * 60_000;
/** How long a nonce is kept: past the window on both sides, so a replay can never fall outside both checks. */
export const RELAY_NONCE_TTL_MS = 2 * RELAY_SIG_WINDOW_MS + 60_000;
const DOMAIN = "purser/relay-sync/v1";
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function hmac(key: Uint8Array<ArrayBuffer> | string, message: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", typeof key === "string" ? enc.encode(key) : key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(message));
}
const macKey = async (token: string): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await hmac(token, DOMAIN));
const bodyHash = async (body: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(body)));
const message = (method: string, path: string, ts: number, nonce: string, bh: string) => `v1\n${method.toUpperCase()}\n${path}\n${ts}\n${nonce}\n${bh}`;

/** The header for one request. */
export async function signRelayRequest(token: string, method: string, path: string, body: string, now = Date.now(), nonce?: string): Promise<string> {
  const n = nonce ?? hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
  const mac = hex(await hmac(await macKey(token), message(method, path, now, n, await bodyHash(body))));
  return `v1;ts=${now};nonce=${n};mac=${mac}`;
}

/** The same header without a token, for a runner whose own key the relay holds: the time and the nonce alone, which that key signs (signRunnerRequest). */
export const unsignedStamp = (now = Date.now()): string => `v1;ts=${now};nonce=${hex(crypto.getRandomValues(new Uint8Array(16)).buffer)};mac=${"0".repeat(64)}`;

export type RelaySigCheck = { ok: true; nonce: string; ts: number } | { ok: false; why: string };

/** A request's time and nonce, held to the window and to one use; who signed it is the caller's to check. */
export function readStamp(header: string | null, now: number, seen: (nonce: string) => boolean): RelaySigCheck {
  const m = /^v1;ts=(\d{13});nonce=([0-9a-f]{32});mac=[0-9a-f]{64}$/.exec(header ?? "");
  if (!m) return { ok: false, why: "no signature, or not one this relay reads" };
  const ts = Number(m[1]), nonce = m[2]!;
  if (Math.abs(now - ts) > RELAY_SIG_WINDOW_MS) return { ok: false, why: "the signature is outside the time window" };
  return seen(nonce) ? { ok: false, why: "this request was already received (replay)" } : { ok: true, nonce, ts };
}

/** Checks a request's signature; `seen` says whether a nonce was already used (the caller records it after ok). */
export async function checkRelaySignature(token: string, header: string | null, method: string, path: string, body: string, now: number, seen: (nonce: string) => boolean): Promise<RelaySigCheck> {
  if (!token) return { ok: false, why: "no relay token is set" };
  const m = /^v1;ts=(\d{13});nonce=([0-9a-f]{32});mac=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m) return { ok: false, why: "no signature, or not one this relay reads" };
  const stamp = readStamp(header, now, () => false);
  if (!stamp.ok) return stamp;
  const { ts, nonce } = stamp;
  const want = hex(await hmac(await macKey(token), message(method, path, ts, nonce, await bodyHash(body))));
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= want.charCodeAt(i) ^ m[3]!.charCodeAt(i);
  if (diff !== 0) return { ok: false, why: "the signature does not match" };
  if (seen(nonce)) return { ok: false, why: "this request was already received (replay)" };
  return { ok: true, nonce, ts };
}

// The runner's own key (X-PLAN-003, P04-017): once the relay has pinned it, a sync needs this Ed25519 signature over the
// same message, and nothing of the token (26 Dec 2026): the token introduces a runner once, and may then go from its computer. The first key is introduced by
// a sync signed under the token, each later one by a sync the key before it signed (./core.ts sync, src/relay/runnerKey.ts).
// The private half stays with the runner; the relay keeps the public half only.

export const RUNNER_SIG_HEADER = "x-purser-runner-sig";
/** A runner's public key as it travels: raw Ed25519, 32 bytes, base64url. */
export const RUNNER_KEY = /^[A-Za-z0-9_-]{43}$/;
/** What introduces a first key: the token, not a key. */
export const BY_TOKEN = "token";
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** A key's id: SHA-256 of the raw public key, its first 16 bytes in hex. */
export const runnerKeyId = async (key: string): Promise<string> => hex(await crypto.subtle.digest("SHA-256", unb64u(key))).slice(0, 32);
/** What a new key signs to show its holder has it, naming what introduces it: the id of the key before, or the token. */
export const runnerKeyProofText = (from: string, key: string): string => `purser/runner-key/v1\n${from}\n${key}`;

/** The text the runner's key signs for a request that carries `relaySig` (its time and nonce are the same ones). */
async function runnerText(relaySig: string, method: string, path: string, body: string): Promise<string | null> {
  const m = /^v1;ts=(\d{13});nonce=([0-9a-f]{32});/.exec(relaySig);
  return m ? `purser/runner-sync/v1\n${message(method, path, Number(m[1]), m[2]!, await bodyHash(body))}` : null;
}

/** The runner key's header for a request already signed with signRelayRequest. `sign` answers the raw signature. */
export async function signRunnerRequest(key: { pub: string; sign: (text: string) => Uint8Array }, relaySig: string, method: string, path: string, body: string): Promise<string> {
  const text = await runnerText(relaySig, method, path, body);
  if (text === null) throw new Error("the request has no relay signature to go with");
  return `v1;kid=${await runnerKeyId(key.pub)};sig=${b64u(key.sign(text))}`;
}

async function verifies(key: string, sig: string, text: string): Promise<boolean> {
  if (!RUNNER_KEY.test(key) || !/^[A-Za-z0-9_-]{86}$/.test(sig)) return false;
  try {
    const k = await crypto.subtle.importKey("raw", unb64u(key), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, k, unb64u(sig), enc.encode(text));
  } catch { return false; }
}

/** Whether a request (its relay signature already checked) is signed by exactly this pinned key. */
export async function checkRunnerSignature(pinned: string, header: string | null, relaySig: string, method: string, path: string, body: string): Promise<{ ok: true } | { ok: false; why: string }> {
  const m = /^v1;kid=([0-9a-f]{32});sig=([A-Za-z0-9_-]{86})$/.exec(header ?? "");
  if (!m) return { ok: false, why: "this relay takes syncs signed by the runner's own key only, and this one is not" };
  if (m[1] !== await runnerKeyId(pinned)) return { ok: false, why: "signed by another key than the runner key this relay holds" };
  const text = await runnerText(relaySig, method, path, body);
  return text !== null && await verifies(pinned, m[2]!, text) ? { ok: true } : { ok: false, why: "the runner key's signature does not match" };
}

/** Whether the holder of `key` proved it holds it, for this introduction. */
export const checkRunnerKeyProof = (from: string, key: string, proof: string): Promise<boolean> => verifies(key, proof, runnerKeyProofText(from, key));
