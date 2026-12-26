// A key that works only together with a key pair (P08-042; RFC 9449, OAuth 2.0 DPoP; 26 Dec 2026). An API key is a bearer
// secret: whoever copies it from a log or a disk has it. An owner may make one bound to the program's own P-256 key (its RFC
// 7638 thumbprint, dpop_jkt): each request then carries, beside the key, a proof signed with the private half, over exactly this
// method, this address, this moment, this key, and a one-time id. A copy of the API key alone opens nothing.
//
//   Authorization: DPoP pck_…       DPoP: <the proof, a JWT of type dpop+jwt, ES256>
//
// Refused, each with a 401: no proof, a proof by another key pair, for another method or address, older than MAX_AGE_S or from
// the future, one seen before, one that does not name this very API key (ath), and a bound key sent as a plain Bearer. A key
// made without one works as before. An OAuth access token (./claude/oauth.ts) is bound the same way when its client sent a proof
// with its token request; Claude's own connector sends none today. No mutual TLS: the edge ends TLS before the Worker sees it.
import { z } from "zod";
import { AuthError } from "./auth.js";
import { fromB64, sameString, toB64u } from "./crypto.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const MAX_AGE_S = 120, FUTURE_S = 30;
export const JKT = /^[A-Za-z0-9_-]{43}$/;
/** Also in cloud/migrations/0157_quotas_and_bound_keys.sql and 0001_init.sql. */
export const DPOP_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS api_key_bindings (tenant_id TEXT NOT NULL, key_id TEXT PRIMARY KEY, jkt TEXT NOT NULL, bound_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS dpop_proofs (id TEXT PRIMARY KEY, until TEXT NOT NULL)",
];
export const dpopTables = oncePerDb(DPOP_SCHEMA);

const Coord = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** The public half only: a proof that carries a private part is refused (RFC 9449 section 4.3). */
const Jwk = z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: Coord, y: Coord }).passthrough().refine((k) => !("d" in k), "a private key");
const Head = z.object({ typ: z.literal("dpop+jwt"), alg: z.literal("ES256"), jwk: Jwk });
const Claims = z.object({ jti: z.string().min(8).max(200), htm: z.string().max(10), htu: z.string().max(2000), iat: z.number().int(), ath: z.string().max(100).optional() });

const utf8 = (s: string) => new TextEncoder().encode(s);
const sha = async (s: string): Promise<string> => toB64u(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(s))));
const bytesOf = (s: string) => fromB64(s.replace(/-/g, "+").replace(/_/g, "/"));
const jsonOf = (s: string): unknown => JSON.parse(new TextDecoder().decode(bytesOf(s)));
/** RFC 7638: the thumbprint of a P-256 public key. */
export const thumbprint = (k: { x: string; y: string }): Promise<string> => sha(JSON.stringify({ crv: "P-256", kty: "EC", x: k.x, y: k.y }));

/** An address as a proof names it: no query and no fragment, the host in lower case. */
const addressOf = (u: string): string | null => { try { const x = new URL(u); return `${x.origin}${x.pathname}`; } catch { return null; } };

/** A proof checked against what is asked: the thumbprint of the key that signed it and its one-time id, or why not. Reads nothing. */
export async function checkProof(proof: string, want: { method: string; url: string; now: Date; token?: string }): Promise<{ ok: true; jkt: string; jti: string } | { ok: false; why: string }> {
  const no = (why: string) => ({ ok: false as const, why }), parts = proof.split(".");
  if (proof.length > 4000 || parts.length !== 3) return no("the DPoP proof is not a signed JWT");
  let head: z.infer<typeof Head>, claims: z.infer<typeof Claims>, sig: Uint8Array<ArrayBuffer>;
  try { head = Head.parse(jsonOf(parts[0]!)); claims = Claims.parse(jsonOf(parts[1]!)); sig = bytesOf(parts[2]!); } catch { return no("the DPoP proof has not the form RFC 9449 asks: typ dpop+jwt, alg ES256, a P-256 public key, and jti, htm, htu and iat"); }
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: head.jwk.x, y: head.jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, utf8(`${parts[0]!}.${parts[1]!}`)))) return no("the DPoP proof's signature does not hold");
  } catch { return no("the DPoP proof's key is not a P-256 key"); }
  if (claims.htm !== want.method) return no("the DPoP proof is for another method");
  if (addressOf(claims.htu) === null || addressOf(claims.htu) !== addressOf(want.url)) return no("the DPoP proof is for another address");
  const age = Math.floor(want.now.getTime() / 1000) - claims.iat;
  if (age > MAX_AGE_S || age < -FUTURE_S) return no("the DPoP proof is too old, or its clock is ahead: make one for each request");
  if (want.token !== undefined && (claims.ath === undefined || !sameString(claims.ath, await sha(want.token)))) return no("the DPoP proof is for another key (ath)");
  return { ok: true, jkt: await thumbprint(head.jwk), jti: claims.jti };
}

/** Takes a proof's id once: false when it was used before. */
export async function takeProof(sql: Sql, jkt: string, jti: string, now: Date): Promise<boolean> {
  await dpopTables(sql);
  return (await sql.run("INSERT INTO dpop_proofs (id, until) VALUES (?, ?) ON CONFLICT(id) DO NOTHING", [await sha(`${jkt}|${jti}`), new Date(now.getTime() + (MAX_AGE_S + FUTURE_S + 5) * 1000).toISOString()])).changes === 1;
}

/** The scheme and the token of an Authorization header; the DPoP scheme is read as a key's own, for the checks that expect Bearer. */
export function credentialOf(authorization: string | null): { dpop: boolean; bearer: string | null; token: string } {
  const m = /^DPoP (\S+)$/i.exec(authorization ?? "");
  return m ? { dpop: true, bearer: `Bearer ${m[1]!}`, token: m[1]! } : { dpop: false, bearer: authorization, token: /^Bearer (\S+)$/.exec(authorization ?? "")?.[1] ?? "" };
}

/** Whether this request may use this key: a bound one only with its proof, an unbound one only without the scheme that claims one. */
export async function requireProof(sql: Sql, jkt: string | null, req: { cred: ReturnType<typeof credentialOf>; proof: string | null; method: string; url: string; now: Date }): Promise<void> {
  if (!jkt) { if (req.cred.dpop) throw new AuthError(401, "this key is not bound to a key pair: send it as Authorization: Bearer"); return; }
  if (!req.cred.dpop || !req.proof) throw new AuthError(401, "this key works only with its key pair: send Authorization: DPoP, and a DPoP proof for this very request (RFC 9449)");
  const r = await checkProof(req.proof, { method: req.method, url: req.url, now: req.now, token: req.cred.token });
  if (!r.ok) throw new AuthError(401, r.why);
  if (!sameString(r.jkt, jkt)) throw new AuthError(401, "the DPoP proof is by another key pair than this key was made for");
  if (!(await takeProof(sql, r.jkt, r.jti, req.now))) throw new AuthError(401, "this DPoP proof was used before: make one for each request");
}

/** The daily job: ids of proofs that are too old to be sent again. */
export async function pruneProofs(sql: Sql, now: Date): Promise<number> {
  await dpopTables(sql);
  return (await sql.run("DELETE FROM dpop_proofs WHERE until < ?", [now.toISOString()])).changes;
}
