// The pilot in 5 minutes (21 Dec 2026, the owner: "the best pilot in 5 minutes ever"): the ticket that carries a
// visitor's sign-in from the site's Worker (kit11, worker/src/pilotSignin.ts, which ran the provider's OAuth/OIDC flow)
// to the hands-on deployment (purser-try, cloud/src/try/pilotFive.ts), which makes the visitor's sandbox company.
//
// What crosses: the provider's name and a keyed hash of the account's fixed id at that provider (Google's sub,
// Microsoft's tenant and object id, GitHub's numeric id; HMAC-SHA256 under a key derived from the shared secret
// PILOT_TICKET_KEY, set on both Workers), never the e-mail or the name. Not the e-mail: a provider may let anyone name any
// address (money-path review, 21 Dec 2026, H1), while the account's id is its own. purser-try needs to know only that
// this is the same account as before (one trial at a time, a limit per account), not who. A ticket is used once: its
// nonce is spent on the first start or resume it opens (cloud/src/try/pilotFive.ts). The ticket is
// base64url(JSON) "." base64url(HMAC-SHA256), under a second key derived from the same secret with its own label, and
// holds for TICKET_TTL_MS. Both keys are derived (HMAC(secret, label)), so the secret itself never signs anything.
// Every ticket is parsed with zod after its MAC is checked; an expired, tampered or foreign ticket is null.

import { z } from "zod";

/** How long a ticket holds: the four steps take five minutes; a ticket is only for the start (and a resume). */
export const PILOT_TICKET_TTL_MS = 15 * 60_000;
/** The shared secret's least length: a Worker secret the owner sets with `npx wrangler secret put PILOT_TICKET_KEY`. */
export const PILOT_TICKET_KEY_MIN = 32;
export const PILOT_TICKET_PROVIDERS = ["github", "google", "microsoft"] as const;
export type PilotTicketProvider = (typeof PILOT_TICKET_PROVIDERS)[number];

const IDENTITY_LABEL = "purser/pilot-five/identity/v1";
const TICKET_LABEL = "purser/pilot-five/ticket/v1";
const MAX_TOKEN = 600;

const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array): string => {
  let s = "";
  for (const x of b instanceof Uint8Array ? b : new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64u = (s: string): Uint8Array<ArrayBuffer> | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try { return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)); } catch { return null; }
};
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Whether a shared secret is long enough to use; a shorter one turns the pilot off (fail closed). */
export const usableTicketKey = (secret: unknown): secret is string => typeof secret === "string" && secret.trim().length >= PILOT_TICKET_KEY_MIN;

// The derived keys themselves are kept per isolate, never a promise of one: nothing pending is shared between requests.
const keys = new Map<string, CryptoKey>();
/** A key derived from the secret with its own label. */
async function derived(secret: string, label: string): Promise<CryptoKey> {
  const id = `${label}\u0000${secret}`;
  const had = keys.get(id);
  if (had) return had;
  const base = await crypto.subtle.importKey("raw", enc.encode(secret.trim()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const raw = await crypto.subtle.sign("HMAC", base, enc.encode(label));
  const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  keys.set(id, k);
  return k;
}

/** The keyed hash of an account: its provider and its fixed id there. 64 hex. Another provider is another account. */
export async function identityHash(secret: string, provider: PilotTicketProvider, subject: string): Promise<string> {
  return hex(await crypto.subtle.sign("HMAC", await derived(secret, IDENTITY_LABEL), enc.encode(`${provider}\u0000${subject}`)));
}

export const PilotTicket = z.strictObject({
  k: z.literal("pilot5"),
  p: z.enum(PILOT_TICKET_PROVIDERS),
  idh: z.string().regex(/^[0-9a-f]{64}$/),
  exp: z.number().int().positive(),
  /** The ticket's own nonce: spent on its first use. */
  n: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  /**
   * The site's terms while they are live (src/lib/legalEntity.ts LegalTermsStamp): their version and the SHA-256 of the
   * accepted set. With them, the start must carry the same SHA-256 (the visitor ticked the box): a clickwrap the trial
   * records, as the pilot form does (worker/src/pilotDesk.ts pilot_terms). Without them (no legal entity set) none.
   */
  t: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  tv: z.string().min(1).max(40).optional(),
});
export type PilotTicket = z.infer<typeof PilotTicket>;

/** A ticket for a verified identity, holding until `now + PILOT_TICKET_TTL_MS`. */
export async function sealPilotTicket(secret: string, a: { provider: PilotTicketProvider; subject: string; now: number; terms?: { version: string; sha256: string } | null }): Promise<string> {
  const terms = a.terms && /^[0-9a-f]{64}$/.test(a.terms.sha256) && a.terms.version.length >= 1 && a.terms.version.length <= 40 ? { t: a.terms.sha256, tv: a.terms.version } : {};
  const t: PilotTicket = { k: "pilot5", p: a.provider, idh: await identityHash(secret, a.provider, a.subject), exp: a.now + PILOT_TICKET_TTL_MS, n: b64u(crypto.getRandomValues(new Uint8Array(16))), ...terms };
  const body = b64u(enc.encode(JSON.stringify(t)));
  return `${body}.${b64u(await crypto.subtle.sign("HMAC", await derived(secret, TICKET_LABEL), enc.encode(body)))}`;
}

/** The ticket, when its MAC is good, its shape fits and its time is not up; null for anything else. */
export async function openPilotTicket(secret: string, token: unknown, now: number): Promise<PilotTicket | null> {
  if (!usableTicketKey(secret) || typeof token !== "string" || token.length > MAX_TOKEN) return null;
  const [body, mac, more] = token.split(".");
  if (!body || !mac || more !== undefined) return null;
  const sig = fromB64u(mac), raw = fromB64u(body);
  if (!sig || !raw || !(await crypto.subtle.verify("HMAC", await derived(secret, TICKET_LABEL), sig, enc.encode(body)))) return null;
  let v: unknown;
  try { v = JSON.parse(new TextDecoder().decode(raw)); } catch { return null; }
  const t = PilotTicket.safeParse(v);
  return t.success && t.data.exp > now && t.data.exp <= now + PILOT_TICKET_TTL_MS + 60_000 ? t.data : null;
}
