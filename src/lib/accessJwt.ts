// The check of a Cloudflare Access login (moved here from worker/src/inboxSession.ts, 26 Dec 2026, so that the website's inbox
// and Purser Cloud's platform routes (cloud/src/adminDoor.ts) share one). Access puts a signed token in the
// Cf-Access-Jwt-Assertion header of each request it let through. The header alone is never trusted: RS256 only, signed by a key
// from the team's own certs, its issuer the team, its audience this one Access app, not expired. Pure but for the certs' fetch.
import { z } from "zod";

/** The team's certs are read again after an hour (Access rotates its keys every six weeks and serves the next one early). */
const CERTS_TTL_MS = 3600_000;
/** How far two clocks may differ. */
export const SKEW_S = 60;
const enc = new TextEncoder();
const B64U = /^[A-Za-z0-9_-]*$/;
const fromB64u = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export interface AccessConfig { teamDomain: string; aud: string }
/** A team domain and an app's audience tag, both well formed, or null. */
export function accessApp(teamDomain: string, aud: string): AccessConfig | null {
  const team = teamDomain.trim().toLowerCase(), tag = aud.trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(team) && /^[0-9a-f]{64}$/.test(tag) ? { teamDomain: team, aud: tag } : null;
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
