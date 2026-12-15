// The pilot form's bot check (15 Dec 2026, the owner: "a bot shield on the form"): a proof of work, as Purser Cloud's
// /try has (cloud/src/try/botCheck.ts), with no third party, no script from elsewhere and no key the owner must set.
// GET /api/pilot-challenge hands out a stateless challenge, signed with an HMAC under a key derived from the relay's own
// secret (HMAC(RELAY_TOKEN, "purser/pilot-pow/v1"): a key of its own, never the token itself). The page finds a nonce so
// that SHA-256("<challenge>:<nonce>") starts with `bits` zero bits, while the person types; the request carries
// "<challenge>:<nonce>" as `pow`, and the desk checks it before it stores anything: the HMAC, the time (POW_TTL_MS),
// the zero bits, and that the challenge was not used before. A script posting straight to the endpoint has none.
// Nothing of the visitor is in a challenge or kept for it: one row per used challenge's random part, for POW_TTL_MS.

export const POW_PREFIX = "pp1";
export const POW_MIN_BITS = 12;
export const POW_MAX_BITS = 18;
/** How long a challenge may be answered: long enough for a person to fill in the form. */
export const POW_TTL_MS = 30 * 60_000;
const SKEW_MS = 30_000;

const enc = new TextEncoder();
const b64u = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The challenges' own HMAC key, derived from the relay's secret with a label of its own. */
export async function powKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", base, enc.encode("purser/pilot-pow/v1"));
  return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** Harder when busy: POW_MIN_BITS when quiet, one more bit each time the requests of the last ten minutes double. */
export const powBits = (recent: number): number => Math.min(POW_MAX_BITS, POW_MIN_BITS + Math.floor(Math.log2(Math.max(0, Math.floor(recent)) + 1)));

export async function makeChallenge(key: CryptoKey, now: number, bits: number, rand: string = b64u(crypto.getRandomValues(new Uint8Array(12)).buffer)): Promise<{ challenge: string; bits: number; expires_at: string }> {
  const body = `${POW_PREFIX}.${now}.${bits}.${rand}`;
  const mac = b64u(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return { challenge: `${body}.${mac}`, bits, expires_at: new Date(now + POW_TTL_MS).toISOString() };
}

/** Leading zero bits of a digest. */
export function zeroBits(d: Uint8Array): number {
  let n = 0;
  for (const byte of d) {
    if (byte === 0) { n += 8; continue; }
    return n + Math.clz32(byte) - 24;
  }
  return n;
}

export type PowVerdict = { ok: true; rand: string } | { ok: false; why: "shape" | "signature" | "expired" | "work" };

/** Checks one answer, "<challenge>:<nonce>". Never throws. Whether it was used before is the caller's (it holds the store). */
export async function checkPow(key: CryptoKey, answer: unknown, now: number): Promise<PowVerdict> {
  if (typeof answer !== "string" || answer.length > 300) return { ok: false, why: "shape" };
  const m = /^(pp1)\.(\d{13})\.(\d{2})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{43}):([0-9]{1,12})$/.exec(answer);
  if (!m) return { ok: false, why: "shape" };
  const [, pre, ts, bitsText, rand, mac] = m;
  const body = `${pre}.${ts}.${bitsText}.${rand}`;
  const bits = Number(bitsText);
  if (bits < POW_MIN_BITS || bits > POW_MAX_BITS) return { ok: false, why: "shape" };
  let macBytes: Uint8Array<ArrayBuffer>;
  try { macBytes = Uint8Array.from(atob(mac!.replace(/-/g, "+").replace(/_/g, "/") + "="), (c) => c.charCodeAt(0)); } catch { return { ok: false, why: "shape" }; }
  if (!(await crypto.subtle.verify("HMAC", key, macBytes, enc.encode(body)))) return { ok: false, why: "signature" };
  const made = Number(ts);
  if (made > now + SKEW_MS || now - made > POW_TTL_MS) return { ok: false, why: "expired" };
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(answer)));
  if (zeroBits(digest) < bits) return { ok: false, why: "work" };
  return { ok: true, rand: rand! };
}

/** Solves a challenge (the tests' and the page's way): the first nonce whose hash has the zero bits. */
export async function solvePow(challenge: string, bits: number): Promise<string> {
  for (let n = 0; ; n++) {
    const a = `${challenge}:${n}`;
    if (zeroBits(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(a)))) >= bits) return a;
  }
}
