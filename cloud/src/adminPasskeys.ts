// Platform admins by name, each with a passkey (X-PLAN-002; ASVS V2.5.4, V4.3.1, V2.2.4). A named admin key
// (ADMIN_KEYS, ./adminKeys.ts) is something its holder has; on its own it is a bearer secret anyone who copies it holds.
// So each named admin also registers one passkey, bound to that admin's id, and every platform action of that admin
// needs that passkey's fresh assertion: a step-up token, made from an assertion over a challenge this cloud issued, five
// minutes long, bound to the admin's id and to the very key it was made with (copied beside another admin's key, or the
// same admin's next key, it is refused).
//
//   - Registration: POST /v1/admin/passkey/challenge, then POST /v1/admin/passkey with the new passkey's public key and
//     its assertion over that challenge (proof it holds the key). Once per admin id: a second passkey for the same id is
//     refused, so a stolen key cannot swap in its thief's passkey; a new passkey comes with a new admin key (rotation:
//     a new id in ADMIN_KEYS). Every registration is a security event (admin.passkey_registered).
//   - Step-up: POST /v1/admin/passkey/challenge { purpose: "step-up" }, then POST /v1/admin/step-up with the assertion; the answer's token goes
//     in x-purser-admin-step-up on the platform route.
//   - Who needs it: every named admin with a registered passkey, always; and every admin, registered or not, where the
//     deployment requires it (adminPasskeys "required": both deployed Workers since 25 Dec 2026, ./worker.ts). There the legacy token
//     (ADMIN_TOKEN_SHA256, no name and no passkey) is refused outright, and an admin with no passkey yet may only
//     register one.
// The passkey signs SHA-256("purser/signin/v1" || the challenge), as every sign-in and step-up does
// (src/lib/challengeDomain.ts): never an approval's challenge.

import { oncePerDb } from "./oncePerDb.js";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { signInChallengeOf } from "../../src/lib/challengeDomain.js";
import { hmacB64u, randomToken, sameString, sha256Hex, signedPayload, toB64u } from "./crypto.js";
import type { Sql } from "./store.js";

export const ADMIN_PASSKEYS_SCHEMA = "CREATE TABLE IF NOT EXISTS platform_admin_passkeys (admin_id TEXT PRIMARY KEY, credential_id TEXT NOT NULL UNIQUE, x TEXT NOT NULL, y TEXT NOT NULL, counter INTEGER NOT NULL, created_at TEXT NOT NULL, created_with TEXT NOT NULL)";
export const ADMIN_CHALLENGES_SCHEMA = "CREATE TABLE IF NOT EXISTS platform_admin_challenges (id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, purpose TEXT NOT NULL, challenge TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT)";
export const ADMIN_STEP_UP_HEADER = "x-purser-admin-step-up";
export const ADMIN_STEP_UP_TTL_MS = 5 * 60 * 1000;
/** 18 Dec 2026: how long a sign-in with the admin's passkey alone lasts (the key is pasted once, to register it). */
export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** The routes that are the passkey ceremonies themselves: a named key reaches them without a step-up. */
export const ADMIN_PASSKEY_ROUTES: ReadonlySet<string> = new Set(["POST /v1/admin/passkey/challenge", "POST /v1/admin/passkey", "POST /v1/admin/step-up"]);
/** Routes that need a named admin's fresh passkey step-up in every deployment, not only where passkeys are required. */
export const ADMIN_STEP_UP_ALWAYS: ReadonlySet<string> = new Set(["POST /v1/admin/freeze", "GET /v1/admin/pilot-requests/{reference}/invoice", "POST /v1/admin/pilot-requests/{reference}/erase", "POST /v1/admin/tenants/{id}/agreement", "POST /v1/admin/tenants/{id}/books/repair", "POST /v1/admin/tenants/{id}/gateway-record", "POST /v1/admin/tenants/{id}/agreement/withdraw", "POST /v1/admin/tenants/{id}/remove-access", "GET /v1/admin/leak-contacts",
  "GET /v1/admin/tenants/{id}/agreement", "GET /v1/admin/subprocessor-agreements",
  "POST /v1/admin/subprocessor-agreements/{id}", "POST /v1/admin/subprocessor-agreements/{id}/withdraw",
  // What is asked of other services after an erasure (25 Dec 2026, ./copiesElsewhere.ts).
  "GET /v1/admin/copies-elsewhere", "POST /v1/admin/copies-elsewhere/{id}",
  // The breach desk, its reads too (24 Dec 2026, ./breach/desk.ts): it names which companies a leak touched.
  "GET /v1/admin/breach", "POST /v1/admin/breach", "GET /v1/admin/breach/{id}", "POST /v1/admin/breach/{id}", "GET /v1/admin/breach/{id}/papers",
  // The other way a company is told of a breach (./incidents.ts): its owners get it at once.
  "POST /v1/admin/tenants/{id}/breach-notice"]);
/** The challenge row of a sign-in with the passkey alone: no admin is known until the passkey says which. */
const SIGN_IN_ADMIN = "*";

export class AdminPasskeyRefused extends Error {
  constructor(readonly status: 401 | 403 | 409 | 429, readonly code: string, message: string) { super(message); }
}

const tables = oncePerDb([ADMIN_PASSKEYS_SCHEMA, ADMIN_CHALLENGES_SCHEMA]);

const bearer = (authorization: string | null) => /^Bearer (\S+)$/.exec(authorization ?? "")?.[1] ?? "";
/** What binds a step-up to the admin key it was made with: a hash of the key, never the key. */
const keyBinding = async (authorization: string | null) => (await sha256Hex(`purser-admin-step-up|${bearer(authorization)}`)).slice(0, 43);

export interface AdminPasskey { admin_id: string; credential_id: string; x: string; y: string; counter: number; created_at: string }

export async function adminPasskeyOf(sql: Sql, adminId: string): Promise<AdminPasskey | null> {
  await tables(sql);
  return sql.first<AdminPasskey>("SELECT admin_id, credential_id, x, y, counter, created_at FROM platform_admin_passkeys WHERE admin_id = ?", [adminId]);
}

/**
 * Whether a named admin ever registered a passkey here. The rows are never deleted, so an admin taken out of ADMIN_KEYS
 * later does not bring the shared token back (./adminKeys.ts platformAdmin).
 */
export async function anyAdminPasskey(sql: Sql): Promise<boolean> {
  await tables(sql);
  return (await sql.first<{ one: number }>("SELECT 1 AS one FROM platform_admin_passkeys LIMIT 1")) !== null;
}

/** A challenge for this admin: to register the passkey, or to step up with it. Used once, five minutes. */
export async function adminChallenge(sql: Sql, adminId: string, purpose: "register" | "step-up", now: Date): Promise<{ challenge_id: string; challenge: string; expires_at: string }> {
  await tables(sql);
  if (purpose === "register" && (await adminPasskeyOf(sql, adminId))) throw new AdminPasskeyRefused(409, "admin_passkey_exists", "this admin already has a passkey: a new one comes with a new admin key (a new id in ADMIN_KEYS)");
  if (purpose === "step-up" && !(await adminPasskeyOf(sql, adminId))) throw new AdminPasskeyRefused(403, "admin_passkey_required", "this admin has no passkey yet: register one first (POST /v1/admin/passkey)");
  const id = `a${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;
  const challenge = toB64u(crypto.getRandomValues(new Uint8Array(32)));
  const expires_at = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();
  await sql.run("INSERT INTO platform_admin_challenges (id, admin_id, purpose, challenge, expires_at) VALUES (?, ?, ?, ?, ?)", [id, adminId, purpose, challenge, expires_at]);
  return { challenge_id: id, challenge, expires_at };
}

/** Takes a challenge once: this admin's, of this purpose, unused and unexpired. */
async function take(sql: Sql, adminId: string, purpose: string, challengeId: string, now: Date): Promise<string> {
  const iso = now.toISOString();
  const r = await sql.run("UPDATE platform_admin_challenges SET used_at = ? WHERE id = ? AND admin_id = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?", [iso, challengeId, adminId, purpose, iso]);
  if (r.changes !== 1) throw new AdminPasskeyRefused(401, "admin_challenge", "the passkey challenge is unknown, used, expired or another admin's");
  return (await sql.first<{ challenge: string }>("SELECT challenge FROM platform_admin_challenges WHERE id = ?", [challengeId]))!.challenge;
}

/**
 * The admin's one passkey: its public key (P-256 x, y) and its assertion over the registration challenge, which proves
 * the caller holds it. Refused when the admin already has one.
 */
export async function registerAdminPasskey(sql: Sql, a: { adminId: string; challengeId: string; credentialId: string; x: string; y: string; assertion: AssertionB64; rpId: string; origin: string; now: Date }): Promise<AdminPasskey> {
  await tables(sql);
  if (await adminPasskeyOf(sql, a.adminId)) throw new AdminPasskeyRefused(409, "admin_passkey_exists", "this admin already has a passkey: a new one comes with a new admin key (a new id in ADMIN_KEYS)");
  const challenge = await take(sql, a.adminId, "register", a.challengeId, a.now);
  const v = await verifyAssertion(a.assertion, { x: a.x, y: a.y }, { challenge: await signInChallengeOf(challenge), origin: a.origin, rpId: a.rpId, lastCounter: 0 });
  if (!v.ok) throw new AdminPasskeyRefused(401, "admin_passkey_failed", `the passkey check failed (${v.why})`);
  const iso = a.now.toISOString();
  try {
    await sql.run("INSERT INTO platform_admin_passkeys (admin_id, credential_id, x, y, counter, created_at, created_with) VALUES (?, ?, ?, ?, ?, ?, ?)", [a.adminId, a.credentialId, a.x, a.y, v.counter, iso, "registration"]);
  } catch (e) {
    if (/UNIQUE constraint failed/i.test(String((e as Error).message ?? e))) throw new AdminPasskeyRefused(409, "admin_passkey_exists", "this passkey or this admin is already registered");
    throw e;
  }
  return { admin_id: a.adminId, credential_id: a.credentialId, x: a.x, y: a.y, counter: v.counter, created_at: iso };
}

async function stepUpToken(secret: string, adminId: string, authorization: string | null, now: Date): Promise<{ token: string; expires_at: string }> {
  const exp = now.getTime() + ADMIN_STEP_UP_TTL_MS;
  const body = toB64u(new TextEncoder().encode(JSON.stringify({ a: adminId, k: await keyBinding(authorization), exp })));
  return { token: `pau.${body}.${await hmacB64u(`admin-step-up:${secret}`, body)}`, expires_at: new Date(exp).toISOString() };
}

// ---- Sign-in with the passkey alone (18 Dec 2026; the owner: "I am getting tired of this admin key stuff") --------------
// The admin key is pasted once, to register the admin's passkey. From then on the admin signs in with that passkey alone:
// a challenge no admin owns yet, the passkey's assertion over it (a discoverable credential: the browser offers it), and
// the passkey names its admin. The answer is an admin session, eight hours, bound to that admin's ADMIN_KEYS entry (its
// key's SHA-256): an entry removed, replaced or expired ends the session at once, and the session never outlives the
// key. It stands in for the key on the platform routes; every action still needs a fresh step-up with the same passkey
// (five minutes), and the sign-in itself gives the first one.

/** A sign-in challenge, owned by no admin until a passkey answers it. Used once, five minutes. */
/** The most sign-in challenges open at once: the route needs no key, so its rows are bounded and the expired ones cleared. */
export const MAX_OPEN_SIGN_IN_CHALLENGES = 500;

export async function adminSignInChallenge(sql: Sql, now: Date, secret?: string): Promise<{ challenge_id: string; challenge: string; expires_at: string }> {
  await tables(sql);
  const expires_at = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();
  // Stateless (HIGH audit finding, 21 Dec 2026): the route needs no key, so its open rows could be filled by anyone and
  // the admin locked out. The id carries its end and the bytes are an HMAC under the session secret; a row is written
  // only when a sign-in takes it (adminSignIn), once.
  if (secret) {
    const id = `as${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}.${(now.getTime() + CHALLENGE_TTL_MS).toString(36)}`;
    return { challenge_id: id, challenge: await signInBytes(secret, id), expires_at };
  }
  await sql.run("DELETE FROM platform_admin_challenges WHERE expires_at < ?", [now.toISOString()]);
  const open = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM platform_admin_challenges WHERE admin_id = ? AND used_at IS NULL", [SIGN_IN_ADMIN]))?.n ?? 0;
  if (Number(open) >= MAX_OPEN_SIGN_IN_CHALLENGES) throw new AdminPasskeyRefused(429, "admin_signin_busy", "too many sign-ins are open right now; try again in a few minutes");
  const id = `a${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;
  const challenge = toB64u(crypto.getRandomValues(new Uint8Array(32)));
  await sql.run("INSERT INTO platform_admin_challenges (id, admin_id, purpose, challenge, expires_at) VALUES (?, ?, 'signin', ?, ?)", [id, SIGN_IN_ADMIN, challenge, expires_at]);
  return { challenge_id: id, challenge, expires_at };
}

/** A stateless admin sign-in challenge's id: "as", 16 characters, ".", its end in milliseconds (base 36). */
const STATELESS_SIGN_IN = /^as([A-Za-z0-9]{16})\.([0-9a-z]{6,12})$/;
const signInBytes = (secret: string, id: string) => hmacB64u(`purser/admin-signin-challenge/v1:${secret}`, id);

/** A sign-in challenge taken once: a stateless one by writing its row (refused when it is there), a stored one as before. */
async function takeSignIn(sql: Sql, secret: string, challengeId: string, now: Date): Promise<string> {
  const m = STATELESS_SIGN_IN.exec(challengeId);
  if (!m) return take(sql, SIGN_IN_ADMIN, "signin", challengeId, now);
  const end = parseInt(m[2]!, 36);
  const refused = () => new AdminPasskeyRefused(401, "admin_challenge", "the passkey challenge is unknown, used, expired or another admin's");
  if (!Number.isSafeInteger(end) || end <= now.getTime() || end > now.getTime() + CHALLENGE_TTL_MS) throw refused();
  const bytes = await signInBytes(secret, challengeId);
  // The rows a take writes go once their end is past (review 1.7): anyone may post a sign-in, so none may stay for good.
  await sql.run("DELETE FROM platform_admin_challenges WHERE expires_at < ?", [now.toISOString()]);
  const r = await sql.run("INSERT INTO platform_admin_challenges (id, admin_id, purpose, challenge, expires_at, used_at) VALUES (?, ?, 'signin', ?, ?, ?) ON CONFLICT(id) DO NOTHING", [challengeId, SIGN_IN_ADMIN, "stateless", new Date(end).toISOString(), now.toISOString()]);
  if (r.changes !== 1) throw refused();
  return bytes;
}

/** Counts an admin passkey's verified signature once: the write decides (as TenantDb.takeCounter), or the check fails. */
async function takeAdminCounter(sql: Sql, pk: AdminPasskey, counter: number): Promise<void> {
  const r = await sql.run("UPDATE platform_admin_passkeys SET counter = ? WHERE admin_id = ? AND credential_id = ? AND (counter < ? OR (counter = 0 AND ? = 0))", [counter, pk.admin_id, pk.credential_id, counter, counter]);
  if (r.changes !== 1) throw new AdminPasskeyRefused(401, "admin_passkey_failed", "the passkey check failed (counter)");
}

/**
 * The passkey's answer to a sign-in challenge: which admin it is, checked against the admin's live ADMIN_KEYS entry
 * (`entry`: the key's SHA-256, or null when the admin has no live key), then a session and a first step-up.
 */
export async function adminSignIn(sql: Sql, secret: string, a: { challengeId: string; credentialId: string; assertion: AssertionB64; rpId: string; origin: string; now: Date; entry: (adminId: string) => Promise<string | null> }): Promise<{ admin: string; session: string; session_expires_at: string; step_up: string; step_up_expires_at: string }> {
  await tables(sql);
  const challenge = await takeSignIn(sql, secret, a.challengeId, a.now);
  const pk = await sql.first<AdminPasskey>("SELECT admin_id, credential_id, x, y, counter, created_at FROM platform_admin_passkeys WHERE credential_id = ?", [a.credentialId]);
  if (!pk) throw new AdminPasskeyRefused(401, "admin_passkey_unknown", "this passkey is not a platform admin's");
  const v = await verifyAssertion(a.assertion, { x: pk.x, y: pk.y }, { challenge: await signInChallengeOf(challenge), origin: a.origin, rpId: a.rpId, lastCounter: pk.counter });
  if (!v.ok) throw new AdminPasskeyRefused(401, "admin_passkey_failed", `the passkey check failed (${v.why})`);
  await takeAdminCounter(sql, pk, v.counter);
  const keySha = await a.entry(pk.admin_id);
  if (!keySha) throw new AdminPasskeyRefused(401, "admin_key_gone", `admin ${pk.admin_id} has no live admin key (removed or expired): a new key comes with a new passkey`);
  const exp = a.now.getTime() + ADMIN_SESSION_TTL_MS;
  const body = toB64u(new TextEncoder().encode(JSON.stringify({ a: pk.admin_id, h: keySha, exp })));
  const session = `pas.${body}.${await hmacB64u(`admin-session:${secret}`, body)}`;
  const up = await stepUpToken(secret, pk.admin_id, `Bearer ${session}`, a.now);
  return { admin: pk.admin_id, session, session_expires_at: new Date(exp).toISOString(), step_up: up.token, step_up_expires_at: up.expires_at };
}

/** An admin session's admin and key hash, or null: signed by this cloud, unexpired, not longer than a session lasts. */
export async function adminSessionOf(secret: string, token: string, now: Date): Promise<{ a: string; h: string } | null> {
  if (!secret || !token.startsWith("pas.") || token.length > 1000) return null;
  const p = await signedPayload(`admin-session:${secret}`, "pas", token, Infinity) as { a?: unknown; h?: unknown; exp?: unknown } | null;
  if (!p || typeof p.a !== "string" || typeof p.h !== "string" || typeof p.exp !== "number") return null;
  if (p.exp <= now.getTime() || p.exp - now.getTime() > ADMIN_SESSION_TTL_MS) return null;
  return { a: p.a, h: p.h };
}

/** A step-up for this admin and this admin key, after its passkey's assertion over a step-up challenge: five minutes. */
export async function adminStepUp(sql: Sql, secret: string, a: { adminId: string; authorization: string | null; challengeId: string; credentialId: string; assertion: AssertionB64; rpId: string; origin: string; now: Date }): Promise<{ token: string; expires_at: string }> {
  const pk = await adminPasskeyOf(sql, a.adminId);
  if (!pk) throw new AdminPasskeyRefused(403, "admin_passkey_required", "this admin has no passkey yet: register one first (POST /v1/admin/passkey)");
  const challenge = await take(sql, a.adminId, "step-up", a.challengeId, a.now);
  if (!sameString(pk.credential_id, a.credentialId)) throw new AdminPasskeyRefused(403, "admin_passkey_other", "a step-up needs this admin's own passkey");
  const v = await verifyAssertion(a.assertion, { x: pk.x, y: pk.y }, { challenge: await signInChallengeOf(challenge), origin: a.origin, rpId: a.rpId, lastCounter: pk.counter });
  if (!v.ok) throw new AdminPasskeyRefused(401, "admin_passkey_failed", `the passkey check failed (${v.why})`);
  await takeAdminCounter(sql, pk, v.counter);
  return stepUpToken(secret, a.adminId, a.authorization, a.now);
}

/** Whether the request carries a live step-up of this admin, made with this very admin key. */
export async function adminSteppedUp(secret: string, req: Request, adminId: string, now: Date): Promise<boolean> {
  const up = req.headers.get(ADMIN_STEP_UP_HEADER) ?? "";
  if (!up.startsWith("pau.") || up.length > 1000) return false;
  const p = await signedPayload(`admin-step-up:${secret}`, "pau", up, Infinity) as { a?: unknown; k?: unknown; exp?: unknown } | null;
  if (!p || typeof p.exp !== "number" || p.exp <= now.getTime() || p.exp - now.getTime() > ADMIN_STEP_UP_TTL_MS) return false;
  return p.a === adminId && p.k === (await keyBinding(req.headers.get("authorization")));
}

/**
 * The gate a platform route runs once the admin key itself is accepted (./adminKeys.ts platformAdmin): null to go on,
 * or why not. The passkey ceremonies are reached with the key alone (a named key's; never the legacy token's).
 */
export async function adminPasskeyGate(env: { sql: Sql; sessionSecret: string; adminPasskeys?: "required" | "registered" }, req: Request, adminId: string, routeKey: string, now: Date): Promise<AdminPasskeyRefused | null> {
  // The platform freeze takes a named admin's fresh passkey step-up in every deployment (21 Dec 2026), whatever the mode.
  const required = env.adminPasskeys === "required" || ADMIN_STEP_UP_ALWAYS.has(routeKey);
  if (adminId === "legacy") {
    if (ADMIN_PASSKEY_ROUTES.has(routeKey)) return new AdminPasskeyRefused(403, "admin_named_key", "the legacy admin token has no name, so no passkey: use a named admin key (ADMIN_KEYS)");
    return required ? new AdminPasskeyRefused(403, "admin_named_key", "the legacy admin token no longer works here: use a named admin key (ADMIN_KEYS) with its passkey") : null;
  }
  if (ADMIN_PASSKEY_ROUTES.has(routeKey)) return null;
  const pk = await adminPasskeyOf(env.sql, adminId);
  if (!pk) return required ? new AdminPasskeyRefused(403, "admin_passkey_required", `admin ${adminId} has no passkey yet: register one (POST /v1/admin/passkey) before any platform action`) : null;
  return (await adminSteppedUp(env.sessionSecret, req, adminId, now)) ? null : new AdminPasskeyRefused(403, "admin_step_up_required", `admin ${adminId}'s action needs a fresh check with this admin's passkey: POST /v1/admin/step-up, then send ${ADMIN_STEP_UP_HEADER}`);
}
