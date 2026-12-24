// /inbox opened by the owner's Cloudflare Access login (15 Dec 2026, the owner: "i can login with inbox but it is
// ugly and not working"). /inbox sits behind Cloudflare Access (docs/security/domain.md); Access puts a signed token
// in the Cf-Access-Jwt-Assertion header of the page's request. This file checks that token itself, never trusting the
// header alone: RS256 only, signed by a key from the team's own certs, its issuer the team, its audience this Access
// app, not expired. Then the page's answer sets a short session cookie (HttpOnly, Secure, SameSite=Strict, host-only,
// signed with a key derived from the inbox key itself), and the page's same-origin calls to the owner's paths with that
// cookie get the inbox key added inside the Worker. The key itself never reaches the browser. Off unless the Worker
// has ACCESS_TEAM_DOMAIN and ACCESS_AUD (neither is a secret: the Access app's audience tag and team domain); the
// typed inbox key keeps working either way.
//
// 21 Dec 2026 (security audit): the cookie was signed with a key derived from RELAY_TOKEN, the runner's machine token, so
// a leaked runner could make inbox sessions. It is derived from PILOT_INBOX_KEY now: putting a new inbox key ends every
// session. And PILOT_OWNER_EMAILS (a comma-separated list) names who may open the inbox: a login Access let through with
// any other address, or none, gets no session, whatever the Access policy allows. 22 Dec 2026 (review): the same while
// the list is unset or empty, so forgetting it shuts the door instead of opening it; the typed inbox key still works.
//
// 22 Dec 2026 (the company's records, ./crmDesk.ts): the cookie also says when the owner signed in at Access and, as a
// keyed mark, for whom. Each call asks again whether that address is on the list, and what lets every record leave at once
// asks for a sign-in of the last minutes.
import { z } from "zod";
import { COMMON_HEADERS } from "./core.js";
import { PILOT_INVOICE_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_SUBJECT_PATH, PILOT_TEST_NOTICE_PATH } from "../../src/business/pilotRequest.js";
import { GROWTH_PATH } from "../../src/growth/api.js";
import { COMPANY_PATH } from "../../src/company/api.js";
import type { Doors } from "../../src/company/setup.js";
import { CRM_FILE_PATH, CRM_PATH, SIGNED_IN_HEADER } from "../../src/company/crm.js";

export const INBOX_SESSION_COOKIE = "__Host-purser-inbox";
/** Eight hours: shorter than the Access session (24 h); a new visit to /inbox makes a new one. */
export const INBOX_SESSION_MS = 8 * 3600_000;
/** The shortest inbox key added for a session: as worker/src/pilotDesk.ts INBOX_KEY_MIN. */
const INBOX_KEY_MIN = 32;
/** The team's certs are read again after an hour (Access rotates its keys every six weeks and serves the next one early). */
const CERTS_TTL_MS = 3600_000;
const SKEW_S = 60;

const enc = new TextEncoder();
const B64U = /^[A-Za-z0-9_-]*$/;
const fromB64u = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const b64u = (b: ArrayBuffer): string => {
  let s = "";
  for (const c of new Uint8Array(b)) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export interface AccessConfig { teamDomain: string; aud: string }
type Env = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** The Access app this Worker trusts, or null (the feature is off) when either value is missing or malformed. */
export function accessConfig(env: Env): AccessConfig | null {
  const teamDomain = str(env.ACCESS_TEAM_DOMAIN).toLowerCase();
  const aud = str(env.ACCESS_AUD).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(teamDomain) || !/^[0-9a-f]{64}$/.test(aud)) return null;
  return { teamDomain, aud };
}

export type Jwk = JsonWebKey & { kid?: string };
export type KeySource = (teamDomain: string) => Promise<Jwk[]>;

const Header = z.object({ alg: z.literal("RS256"), kid: z.string().min(1).max(200) });
const Payload = z.object({
  aud: z.union([z.string(), z.array(z.string())]),
  iss: z.string(),
  exp: z.number(),
  nbf: z.number().optional(),
  iat: z.number().optional(),
  email: z.string().max(254).optional(),
});

/** The Access token's email and when it was issued (ms; 0 when it does not say) when every check passes; null on any failure (never throws). */
export async function verifyAccessJwt(token: string, cfg: AccessConfig, keys: KeySource, now: number): Promise<{ email: string; signedInAt: number } | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((p) => !p || !B64U.test(p)) || token.length > 8192) return null;
    const [h, p, s] = parts as [string, string, string];
    const header = Header.safeParse(JSON.parse(new TextDecoder().decode(fromB64u(h))));
    const payload = Payload.safeParse(JSON.parse(new TextDecoder().decode(fromB64u(p))));
    if (!header.success || !payload.success) return null;
    const c = payload.data;
    const auds = Array.isArray(c.aud) ? c.aud : [c.aud];
    const t = now / 1000;
    if (c.iss !== `https://${cfg.teamDomain}` || !auds.includes(cfg.aud) || c.exp <= t || (c.nbf !== undefined && c.nbf > t + SKEW_S)) return null;
    const jwk = (await keys(cfg.teamDomain)).find((k) => k.kid === header.data.kid && k.kty === "RSA");
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64u(s), enc.encode(`${h}.${p}`));
    return ok ? { email: c.email ?? "", signedInAt: Math.max(0, Math.floor((c.iat ?? 0) * 1000)) } : null;
  } catch {
    return null;
  }
}

let certs: { team: string; at: number; keys: Jwk[] } | null = null;
/** The team's public keys from https://<team>/cdn-cgi/access/certs, kept an hour; none when they cannot be read. */
export function accessCerts(fetcher: typeof fetch = fetch, now: () => number = Date.now): KeySource {
  return async (team) => {
    if (certs && certs.team === team && now() - certs.at < CERTS_TTL_MS) return certs.keys;
    const res = await fetcher(`https://${team}/cdn-cgi/access/certs`, { headers: { accept: "application/json" } });
    if (!res.ok) return [];
    const body = z.object({ keys: z.array(z.object({ kid: z.string(), kty: z.string(), n: z.string().optional(), e: z.string().optional() }).passthrough()).max(20) }).safeParse(await res.json());
    if (!body.success) return [];
    certs = { team, at: now(), keys: body.data.keys as Jwk[] };
    return certs.keys;
  };
}

async function sessionKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", base, enc.encode("purser/inbox-session/v1"));
  return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** Who a session is for, kept as a keyed mark: the address itself is not in the cookie. */
const markOf = async (secret: string, email: string): Promise<string> => b64u(await crypto.subtle.sign("HMAC", await sessionKey(secret), enc.encode(`owner:${email.trim().toLowerCase()}`))).slice(0, 22);

/** The Set-Cookie value of a new session, valid INBOX_SESSION_MS from now: whose it is, and when they signed in at Access. */
export async function mintSession(secret: string, now: number, who: { email: string; signedInAt: number } = { email: "", signedInAt: 0 }): Promise<string> {
  const body = `v2.${now + INBOX_SESSION_MS}.${Math.min(who.signedInAt, now)}.${await markOf(secret, who.email)}`;
  const sig = b64u(await crypto.subtle.sign("HMAC", await sessionKey(secret), enc.encode(body)));
  return `${INBOX_SESSION_COOKIE}=${body}.${sig}; Max-Age=${INBOX_SESSION_MS / 1000}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

/** The session in the Cookie header, when this secret made it and it has not run out; else null. */
async function readSession(cookieHeader: string | null, secret: string, now: number): Promise<{ signedInAt: number; mark: string } | null> {
  if (!cookieHeader || !secret) return null;
  const value = cookieHeader.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${INBOX_SESSION_COOKIE}=`))?.slice(INBOX_SESSION_COOKIE.length + 1);
  const m = /^(v2\.(\d{13})\.(\d{1,13})\.([A-Za-z0-9_-]{22}))\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!m) return null;
  const exp = Number(m[2]);
  if (exp <= now || exp > now + INBOX_SESSION_MS + SKEW_S * 1000) return null;
  try {
    return (await crypto.subtle.verify("HMAC", await sessionKey(secret), fromB64u(m[5]!), enc.encode(m[1]!))) ? { signedInAt: Number(m[3]), mark: m[4]! } : null;
  } catch {
    return null;
  }
}
/** True when the Cookie header holds a session this secret made that has not run out. */
export const sessionValid = async (cookieHeader: string | null, secret: string, now: number): Promise<boolean> => (await readSession(cookieHeader, secret, now)) !== null;

const OWNER_PATHS = new Set([PILOT_REQUESTS_ADMIN_PATH, PILOT_TEST_NOTICE_PATH, PILOT_INVOICE_PATH, PILOT_SUBJECT_PATH, GROWTH_PATH, COMPANY_PATH, CRM_PATH, CRM_FILE_PATH]);

/**
 * An owner-path call with a valid session gets the inbox key added here; any other request goes on as it came. A session
 * whose address is no longer on PILOT_OWNER_EMAILS adds nothing: taking a name off the list ends its access at once.
 * SIGNED_IN_HEADER, when the owner signed in at Access, is set here only: one that a caller sent is always taken off.
 */
export async function inboxSessionRequest(req: Request, env: Env, now: number): Promise<Request> {
  if (req.headers.has(SIGNED_IN_HEADER)) { req = new Request(req); req.headers.delete(SIGNED_IN_HEADER); }
  const inboxKey = str(env.PILOT_INBOX_KEY);
  const site = req.headers.get("sec-fetch-site");
  if (!OWNER_PATHS.has(new URL(req.url).pathname) || req.headers.has("authorization") || inboxKey.length < INBOX_KEY_MIN || (site !== null && site !== "same-origin")) return req;
  const session = await readSession(req.headers.get("cookie"), inboxKey, now);
  if (!session || !(await Promise.all(ownerList(env).map((e) => markOf(inboxKey, e)))).includes(session.mark)) return req;
  const out = new Request(req);
  out.headers.set("authorization", `Bearer ${inboxKey}`);
  if (session.signedInAt > 0) out.headers.set(SIGNED_IN_HEADER, String(session.signedInAt));
  return out;
}

/** The addresses that may open the inbox; none while PILOT_OWNER_EMAILS is unset or empty. */
const ownerList = (env: Env): string[] => str(env.PILOT_OWNER_EMAILS).toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
/** Who can open the desk as it is set up, for its own set-up card: which settings are usable, never a value. */
export const inboxDoors = (env: Env): Doors => ({ access: accessConfig(env) !== null, owners: ownerList(env).length > 0, key: str(env.PILOT_INBOX_KEY).length >= INBOX_KEY_MIN });
/** Whether this Access login is on PILOT_OWNER_EMAILS: nobody is while that is unset. */
export const ownerEmail = (email: string, env: Env): boolean => ownerList(env).includes(email.trim().toLowerCase());

/** Where Sign out goes: the session ends here first, then the login at Cloudflare Access. */
const OUT = "?out", ACCESS_OUT = "/cdn-cgi/access/logout";

/** /inbox's page answer with a new session cookie when Access vouches for the visitor; any other answer unchanged. */
export async function withInboxSession(req: Request, res: Response, env: Env, keys: KeySource, now: number): Promise<Response> {
  const cfg = accessConfig(env), at = new URL(req.url);
  if (at.pathname === "/inbox" && at.search === OUT) return new Response(null, { status: 303, headers: { ...COMMON_HEADERS, location: cfg ? ACCESS_OUT : "/inbox", "set-cookie": `${INBOX_SESSION_COOKIE}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict` } });
  const secret = str(env.PILOT_INBOX_KEY);
  const token = req.headers.get("cf-access-jwt-assertion");
  if (at.pathname !== "/inbox" || res.status !== 200 || !cfg || secret.length < INBOX_KEY_MIN || !token) return res;
  const who = await verifyAccessJwt(token, cfg, keys, now);
  if (!who || !ownerEmail(who.email, env)) return res;
  const out = new Response(res.body, res);
  out.headers.append("set-cookie", await mintSession(secret, now, who));
  out.headers.set("cache-control", "no-store");
  return out;
}
