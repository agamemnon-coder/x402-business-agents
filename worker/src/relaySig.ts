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

export type RelaySigCheck = { ok: true; nonce: string; ts: number } | { ok: false; why: string };

/** Checks a request's signature; `seen` says whether a nonce was already used (the caller records it after ok). */
export async function checkRelaySignature(token: string, header: string | null, method: string, path: string, body: string, now: number, seen: (nonce: string) => boolean): Promise<RelaySigCheck> {
  if (!token) return { ok: false, why: "no relay token is set" };
  const m = /^v1;ts=(\d{13});nonce=([0-9a-f]{32});mac=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m) return { ok: false, why: "no signature, or not one this relay reads" };
  const ts = Number(m[1]), nonce = m[2]!;
  if (Math.abs(now - ts) > RELAY_SIG_WINDOW_MS) return { ok: false, why: "the signature is outside the time window" };
  const want = hex(await hmac(await macKey(token), message(method, path, ts, nonce, await bodyHash(body))));
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= want.charCodeAt(i) ^ m[3]!.charCodeAt(i);
  if (diff !== 0) return { ok: false, why: "the signature does not match" };
  if (seen(nonce)) return { ok: false, why: "this request was already received (replay)" };
  return { ok: true, nonce, ts };
}
