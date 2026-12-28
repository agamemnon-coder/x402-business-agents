// The platform admin as named, scoped, expiring keys (ASVS 4.0.3 V2.5.4, V4.3.1, V1.2.4; docs/runbook.md "Platform
// admin keys"). Until 19 Nov the platform admin was one static token (its SHA-256 in ADMIN_TOKEN_SHA256), shared by
// whoever held it, able to do everything, for ever.
//
// Now the Worker secret ADMIN_KEYS lists one entry per key, "id:sha256:scopes:last-day", separated by commas, spaces or
// lines: the key's id names its holder (a person, "max-2026q4"), the SHA-256 is of the whole key (the key itself is never
// stored), the scopes say what it may do, and it stops working after its last day, UTC (at most 90 days after it was made). A
// key is "pak_<id>_<43 random characters>", shown once by npm run cloud:admin-key or the browser page /tools/admin-key
// (src/ops/adminKeyPage.ts, the same function: adminKeyOf below). Its hash is compared in constant
// time; every use is an admin.action in the security log under platform:<id>, every refusal an admin.auth_failure (its
// id, never its secret) that counts toward the auth_failures alarm. No lockout (a flood must not lock the admin out).
//
// Rotation: make a new key, add its entry to ADMIN_KEYS (wrangler secret put ADMIN_KEYS), then remove the old entry.
// A key removed never comes back (P17-034, rollback): the Worker records in D1 (admin_keys_seen) every key it has been
// configured with and the first time its entry was gone (observeAdminKeys, on an isolate's first admin request with a
// value of ADMIN_KEYS and on the daily job). A removed key's hash that reappears, because a Worker version from before
// the removal was rolled back to, or an old copy of the secret was put back, is refused and logged as an error
// (admin.key_returned): make a new key instead. The legacy token is held the same way once ADMIN_TOKEN_SHA256 is deleted.
// What may remove (review of the merged round): only a configuration that names its revision, "serial:<n>" among the
// entries, raised on every change, and that is complete (at least one key, no entry skipped as malformed), with a serial
// no lower than any seen before (admin_keys_config). An isolate still on the old secret during a rotation, a rollback,
// a typo'd entry, or ADMIN_KEYS empty or unset adds what it lists but never removes a key: it cannot tell a removal
// from not knowing yet. The same serial seen with other keys is logged as an error and removes nothing.
// The old single token: while ADMIN_TOKEN_SHA256 is still set it is known here, logged as platform:legacy with a warning on
// each use; both deployed Workers then refuse it (./adminPasskeys.ts, 25 Dec 2026). Wherever it is set, it stops the moment a
// named admin registers a passkey (26 Dec 2026), and removing that admin later does not bring it back. Deleting that
// secret ends it.
import { sameString, sha256Hex } from "./crypto.js";
import { secureRandomBytes } from "../../src/crypto/random.js";
import { logEvent } from "./log.js";
import type { Sql } from "./store.js";
import { FACE_NEEDED, MAIL_ROUTES, mailSessionOf } from "./adminMail.js";
import { adminSessionOf, anyAdminPasskey } from "./adminPasskeys.js";

/** tenants: make a company. recovery: ask for, or approve, an owner's recovery (two different keys: cloud/src/recovery.ts). read: the operator's read-only views. try: the hands-on deployment's controls. */
export const ADMIN_SCOPES = ["tenants", "recovery", "read", "try"] as const;
export type AdminScope = (typeof ADMIN_SCOPES)[number];
export const ADMIN_KEY_MAX_DAYS = 90;

/** Each platform route's scope, by "METHOD path". A platform route not listed here takes every scope (fails closed). */
/** "any": a route every live named key may call whatever its scopes (its own passkey ceremonies, ./adminPasskeys.ts). */
export const ADMIN_ROUTE_SCOPES: Record<string, AdminScope | "any"> = {
  "GET /v1/admin/feedback": "read",
  "POST /v1/admin/tenants/{id}/feedback/{note}/answer": "tenants",
  "POST /v1/admin/passkey/challenge": "any",
  "POST /v1/admin/passkey": "any",
  "POST /v1/admin/step-up": "any",
  "POST /v1/admin/tenants": "tenants",
  "POST /v1/admin/tenants/{id}/starter-link": "tenants",
  "POST /v1/admin/tenants/{id}/remove-access": "tenants",
  "POST /v1/admin/tenants/{id}/pilot": "tenants",
  "POST /v1/admin/tenants/{id}/pilot/window": "tenants",
  "POST /v1/admin/tenants/{id}/mail-route": "tenants",
  "POST /v1/admin/tenants/{id}/recovery": "recovery",
  "POST /v1/admin/tenants/{id}/recovery/{request}/approve": "recovery",
  "GET /v1/admin/tenants/{id}/books": "read",
  "POST /v1/admin/tenants/{id}/books/repair": "recovery",
  "GET /v1/admin/tenants/{id}/gateway-record": "read",
  "POST /v1/admin/tenants/{id}/gateway-record": "recovery",
  "GET /v1/admin/companies": "read",
  "GET /v1/admin/pilot/ends": "read",
  "POST /v1/admin/tenants/{id}/pilot/next/{request}/done": "tenants",
  "GET /v1/admin/progress": "read",
  "GET /v1/admin/progress/{id}": "read",
  "GET /v1/admin/security-log": "read",
  "GET /v1/admin/pilot-requests": "read",
  "GET /v1/admin/pilot-requests/{reference}/invoice": "read",
  "POST /v1/admin/pilot-requests/{reference}": "tenants",
  "POST /v1/admin/pilot-requests/{reference}/erase": "tenants",
  "GET /v1/admin/browser-reports": "read",
  "GET /v1/admin/acts": "read",
  "GET /v1/admin/look-backs": "read",
  "GET /v1/admin/freeze": "read",
  "POST /v1/try/ops": "read",
  "POST /v1/try/admin": "try",
};

export interface AdminKey { id: string; sha256: string; scopes: Set<AdminScope>; expires: string }

const ENTRY = /^([a-z0-9][a-z0-9-]{1,38}[a-z0-9]):([0-9a-f]{64}):([a-z]+(?:\+[a-z]+)*):(\d{4}-\d{2}-\d{2})$/;
const TOKEN = /^pak_([a-z0-9][a-z0-9-]{1,38}[a-z0-9])_([A-Za-z0-9_-]{43})$/;

/** One entry of ADMIN_KEYS. */
export function adminKeyEntry(k: { id: string; sha256: string; scopes: readonly string[]; expires: string }): string {
  return `${k.id}:${k.sha256}:${k.scopes.join("+")}:${k.expires}`;
}

const SERIAL = /^serial:([1-9]\d{0,8})$/;

/**
 * The entries of ADMIN_KEYS; a malformed one is skipped and named by its position only (it may hold a typo'd secret).
 * `serial` is the configuration's revision ("serial:<n>"), null when there is none; two of them are a malformed entry.
 */
export function parseAdminKeys(text: string | undefined): { keys: AdminKey[]; skipped: number[]; serial: number | null } {
  const keys: AdminKey[] = [];
  const skipped: number[] = [];
  let serial: number | null = null;
  (text ?? "").split(/[\s,]+/).filter(Boolean).forEach((part, i) => {
    const sm = SERIAL.exec(part);
    if (sm) { if (serial === null) serial = Number(sm[1]); else skipped.push(i + 1); return; }
    const m = ENTRY.exec(part);
    const scopes = m ? m[3]!.split("+") : [];
    if (!m || !scopes.every((s) => (ADMIN_SCOPES as readonly string[]).includes(s)) || Number.isNaN(Date.parse(`${m[4]}T00:00:00Z`))) { skipped.push(i + 1); return; }
    keys.push({ id: m[1]!, sha256: m[2]!, scopes: new Set(scopes as AdminScope[]), expires: m[4]! });
  });
  return { keys, skipped, serial };
}

/**
 * A new key and its ADMIN_KEYS entry, from 32 random bytes: the one formatting both makers use, npm run cloud:admin-key
 * (newAdminKey, below) and the browser page /tools/admin-key (src/ops/adminKeyPage.ts), which runs this function's own
 * text, and adminKeyEntry's, in the owner's browser. So it stands alone: no import and no other name of this module but
 * adminKeyEntry (the scopes and the longest life come in as arguments), only WebCrypto's digest, TextEncoder and btoa, which Node,
 * Workers and browsers all have, and no inner function held in a variable (a bundler would wrap it in a helper the page
 * does not have; the page's build refuses such text). Every check of the shape is here, so neither maker can skip one.
 */
export async function adminKeyOf(a: { id: string; scopes: readonly string[]; days: number; now: number; random: Uint8Array; allScopes: readonly string[]; maxDays: number }): Promise<{ key: string; entry: string; expires: string }> {
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(a.id)) throw new Error("an admin key's id is 3 to 40 lowercase letters, digits and dashes, naming its holder (e.g. max-2026q4)");
  if (!a.scopes.length || !a.scopes.every((s) => a.allScopes.includes(s))) throw new Error(`scopes are some of ${a.allScopes.join(", ")}`);
  if (!Number.isInteger(a.days) || a.days < 1 || a.days > a.maxDays) throw new Error(`an admin key lives 1 to ${a.maxDays} days`);
  // 32 bytes from the caller's secure source; all one byte repeated is a stub or an unfilled buffer, never a draw.
  if (a.random.length !== 32 || a.random.every((b) => b === a.random[0])) throw new Error("an admin key needs 32 random bytes from a secure source");
  let bin = "";
  for (const b of a.random) bin += String.fromCharCode(b);
  const key = `pak_${a.id}_${btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
  if (!/^pak_[a-z0-9][a-z0-9-]{1,38}[a-z0-9]_[A-Za-z0-9_-]{43}$/.test(key)) throw new Error("internal: the key does not have its own shape");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  let sha256 = "";
  for (const b of digest) sha256 += b.toString(16).padStart(2, "0");
  const expires = new Date(a.now + a.days * 86400000).toISOString().slice(0, 10);
  return { key, entry: adminKeyEntry({ id: a.id, sha256, scopes: [...new Set(a.scopes)], expires }), expires };
}

/** A new key and its ADMIN_KEYS entry (npm run cloud:admin-key): the key is shown once and never stored. */
export async function newAdminKey(a: { id: string; scopes: AdminScope[]; days: number; now: Date }): Promise<{ key: string; entry: string; expires: string }> {
  return adminKeyOf({ id: a.id, scopes: a.scopes, days: a.days, now: a.now.getTime(), random: secureRandomBytes(32), allScopes: ADMIN_SCOPES, maxDays: ADMIN_KEY_MAX_DAYS });
}

export const ADMIN_KEYS_SEEN_SCHEMA = "CREATE TABLE IF NOT EXISTS admin_keys_seen (sha256 TEXT PRIMARY KEY, id TEXT NOT NULL, first_seen TEXT NOT NULL, removed_at TEXT)";
/** Each configuration revision seen ("serial:<n>" in ADMIN_KEYS) with the SHA-256 of the keys it lists. */
export const ADMIN_KEYS_CONFIG_SCHEMA = "CREATE TABLE IF NOT EXISTS admin_keys_config (serial INTEGER PRIMARY KEY, sha256 TEXT NOT NULL, first_seen TEXT NOT NULL)";

/** The last configuration value observed per database in this isolate: a change of value (either way) observes again. */
const observed = new WeakMap<Sql, { value: string; removed: Map<string, string> }>();

/**
 * Records the admin keys this configuration lists (and the legacy token's hash while it is set), and, when this
 * configuration may remove (a serial no lower than any seen, at least one key, nothing skipped), marks every key seen
 * before that it no longer lists as removed, from now on, for good. Returns each removed key's hash with the day it was
 * removed. Runs again whenever the configuration value differs from the last one this isolate observed (a new value of
 * the secret also starts a new Worker version, so a new isolate); the daily job calls it with `fresh` too.
 */
export async function observeAdminKeys(sql: Sql, cfg: { adminKeys?: string | undefined; adminTokenSha256: string }, now: Date, fresh = false): Promise<Map<string, string>> {
  const value = `${cfg.adminKeys ?? ""}|${cfg.adminTokenSha256}`;
  const had = observed.get(sql);
  if (had && had.value === value && !fresh) return had.removed;
  const observe = async () => {
    await sql.run(ADMIN_KEYS_SEEN_SCHEMA);
    await sql.run(ADMIN_KEYS_CONFIG_SCHEMA);
    const parsed = parseAdminKeys(cfg.adminKeys);
    const listed = new Map(parsed.keys.map((k) => [k.sha256, k.id]));
    if (/^[0-9a-f]{64}$/.test(cfg.adminTokenSha256)) listed.set(cfg.adminTokenSha256, "legacy");
    const iso = now.toISOString();
    // May this configuration remove? Its serial is recorded first, so a newer one's keys are inserted only after its
    // serial is there: an older configuration's removal (conditioned on no higher serial) can never reach them.
    let removes: number | null = null;
    let why = "";
    if (parsed.skipped.length) why = `entr${parsed.skipped.length === 1 ? "y" : "ies"} ${parsed.skipped.join(" ")} could not be read`;
    else if (!parsed.keys.length) why = "ADMIN_KEYS lists no key (empty or unset)";
    else if (parsed.serial === null) why = "ADMIN_KEYS has no serial:<n> entry";
    else {
      const digest = await sha256Hex([...listed.keys()].sort().join(","));
      await sql.run("INSERT OR IGNORE INTO admin_keys_config (serial, sha256, first_seen) VALUES (?, ?, ?)", [parsed.serial, digest, iso]);
      const same = await sql.first<{ sha256: string }>("SELECT sha256 FROM admin_keys_config WHERE serial = ?", [parsed.serial]);
      const newer = await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM admin_keys_config WHERE serial > ?", [parsed.serial]);
      if (same?.sha256 !== digest) {
        why = `serial ${parsed.serial} was seen before with other keys`;
        logEvent("error", "admin_keys_serial_reused", { serial: parsed.serial, note: "raise serial:<n> in ADMIN_KEYS on every change; this configuration removes no key" }, now);
      } else if ((newer?.n ?? 0) > 0) why = `serial ${parsed.serial} is older than one seen before (an isolate on the old secret, or a rollback)`;
      else removes = parsed.serial;
    }
    const seen = await sql.all<{ sha256: string; id: string; removed_at: string | null }>("SELECT sha256, id, removed_at FROM admin_keys_seen");
    const known = new Set(seen.map((r) => r.sha256));
    for (const [sha, id] of listed) if (!known.has(sha)) await sql.run("INSERT OR IGNORE INTO admin_keys_seen (sha256, id, first_seen, removed_at) VALUES (?, ?, ?, NULL)", [sha, id, iso]);
    const removed = new Map<string, string>();
    let notInferred = 0;
    for (const r of seen) {
      if (r.removed_at) {
        removed.set(r.sha256, r.removed_at);
        if (listed.has(r.sha256)) logEvent("error", "admin.key_returned", { admin_key_id: r.id, removed_at: r.removed_at, note: "a removed admin key is listed again (a rollback to an older Worker version, or an old copy of the secret): it is refused; make a new key" }, now);
      } else if (!listed.has(r.sha256)) {
        if (removes === null) { notInferred++; continue; }
        // Only the first removal counts (a concurrent isolate that also saw it gone does not move the day), and only
        // while no configuration newer than this one has been seen.
        const done = await sql.run("UPDATE admin_keys_seen SET removed_at = ? WHERE sha256 = ? AND removed_at IS NULL AND NOT EXISTS (SELECT 1 FROM admin_keys_config WHERE serial > ?)", [iso, r.sha256, removes]);
        // Another request or isolate marked it first: it is removed all the same, on that day.
        const at = done.changes === 1 ? iso : (await sql.first<{ removed_at: string | null }>("SELECT removed_at FROM admin_keys_seen WHERE sha256 = ?", [r.sha256]))?.removed_at;
        if (at) removed.set(r.sha256, at);
      }
    }
    // An error, not a warning: production must see that a key taken out of ADMIN_KEYS is not refused yet.
    if (notInferred) logEvent("error", "admin_keys_removal_not_inferred", { keys: notInferred, why, note: "keys seen before and not listed now are not marked removed: set ADMIN_KEYS complete, with serial:<n> raised" }, now);
    return removed;
  };
  // A removal is for good, and requests overlap: a slower one that read the table before a key was marked never takes
  // back what another has seen meanwhile. What is kept is the union, read again after the wait.
  const removed = await observe();
  for (const [sha, at] of observed.get(sql)?.removed ?? []) if (!removed.has(sha)) removed.set(sha, at);
  observed.set(sql, { value, removed });
  return removed;
}

const removedSinceWords = (day: string) => `this admin key was removed from ADMIN_KEYS on ${day.slice(0, 10)} and does not come back; make a new one (npm run cloud:admin-key)`;

/** Whether a key's last day (YYYY-MM-DD, UTC) is over: it works all of that day, as the page that made it says. */
const pastLastDay = (lastDay: string, now: Date): boolean => now.toISOString().slice(0, 10) > lastDay;

/** A live admin key's SHA-256 for this admin id (in ADMIN_KEYS, unexpired, never removed), or null: what a passkey sign-in binds to. */
export async function liveAdminKeySha(cfg: { adminKeys?: string | undefined; adminTokenSha256: string; sql?: Sql }, adminId: string, now: Date): Promise<string | null> {
  const key = parseAdminKeys(cfg.adminKeys).keys.find((k) => k.id === adminId);
  if (!key || pastLastDay(key.expires, now)) return null;
  if (cfg.sql && (await observeAdminKeys(cfg.sql, cfg, now)).get(key.sha256)) return null;
  return key.sha256;
}

export type AdminDecision = { ok: true; id: string; /** A code by e-mail let them in (./adminMail.ts): MAIL_ROUTES only, and no passkey is asked for. */ via?: "mail" } | { ok: false; status: 401 | 403; why: string; id: string | null };

/**
 * Whether a request's bearer is a live admin key with the route's scope (or, while it is set, the legacy token). The
 * key named by its id is looked up, then its hash compared in constant time; an unknown id costs the same hash.
 */
export async function platformAdmin(cfg: { adminKeys?: string | undefined; adminTokenSha256: string; sql?: Sql; sessionSecret?: string }, authorization: string | null, route: string, now: Date): Promise<AdminDecision> {
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
  if (!token) return { ok: false, status: 401, why: "platform admin only", id: null };
  // 18 Dec 2026: an admin session from a sign-in with the admin's passkey alone (./adminPasskeys.ts adminSignIn). It is
  // as good as the key it is bound to, and no better: that key's entry must still be in ADMIN_KEYS, unchanged (the same
  // SHA-256), unexpired and never removed; its scopes are the key's.
  const mailed = token.startsWith("pam.");
  if (mailed || token.startsWith("pas.")) {
    const s = cfg.sessionSecret ? await (mailed ? mailSessionOf : adminSessionOf)(cfg.sessionSecret, token, now) : null;
    if (!s) return { ok: false, status: 401, why: "the admin session is not valid or has ended: sign in again with your passkey", id: null };
    if (mailed && !MAIL_ROUTES.has(route)) return { ok: false, status: 403, why: FACE_NEEDED, id: s.a };
    const key = parseAdminKeys(cfg.adminKeys).keys.find((k) => k.id === s.a);
    if (!key || !sameString(key.sha256, s.h)) return { ok: false, status: 401, why: "this admin's key changed or was removed: sign in again (a new key comes with a new passkey)", id: s.a };
    const day = cfg.sql ? (await observeAdminKeys(cfg.sql, cfg, now)).get(key.sha256) ?? null : null;
    if (day) return { ok: false, status: 401, why: removedSinceWords(day), id: key.id };
    if (pastLastDay(key.expires, now)) return { ok: false, status: 401, why: `this admin key expired after its last day, ${key.expires}; make a new one (npm run cloud:admin-key)`, id: key.id };
    const scope = ADMIN_ROUTE_SCOPES[route];
    const allowed = scope === "any" || (scope ? key.scopes.has(scope) : ADMIN_SCOPES.every((x) => key.scopes.has(x)));
    if (!allowed) return { ok: false, status: 403, why: `this admin key may not do this (it needs the ${scope ?? "every"} scope)`, id: key.id };
    return { ok: true, id: key.id, ...(mailed ? { via: "mail" as const } : {}) };
  }
  const hash = await sha256Hex(token);
  // A key removed from the configuration earlier stays refused, whatever the configuration lists now. D1 is read only
  // for a token that matches a listed key or the legacy hash: a junk bearer costs no database round trip.
  const gone = async (): Promise<string | null> => (cfg.sql ? (await observeAdminKeys(cfg.sql, cfg, now)).get(hash) ?? null : null);
  const removedSince = removedSinceWords;
  const scope = ADMIN_ROUTE_SCOPES[route];
  const m = TOKEN.exec(token);
  if (m) {
    const { keys, skipped } = parseAdminKeys(cfg.adminKeys);
    if (skipped.length) logEvent("error", "admin_keys_malformed", { entries: skipped.join(" ") }, now);
    const key = keys.find((k) => k.id === m[1]);
    if (!key || !sameString(hash, key.sha256)) return { ok: false, status: 401, why: "platform admin only", id: m[1]! };
    const day = await gone();
    if (day) return { ok: false, status: 401, why: removedSince(day), id: key.id };
    if (pastLastDay(key.expires, now)) return { ok: false, status: 401, why: `this admin key expired after its last day, ${key.expires}; make a new one (npm run cloud:admin-key)`, id: key.id };
    const allowed = scope === "any" || (scope ? key.scopes.has(scope) : ADMIN_SCOPES.every((s) => key.scopes.has(s)));
    if (!allowed) return { ok: false, status: 403, why: `this admin key may not do this (it needs the ${scope ?? "every"} scope)`, id: key.id };
    return { ok: true, id: key.id };
  }
  // The single token of before (ADMIN_TOKEN_SHA256), while it is still set: every scope, a warning on each use.
  if (cfg.adminTokenSha256 && sameString(hash, cfg.adminTokenSha256)) {
    const day = await gone();
    if (day) return { ok: false, status: 401, why: removedSince(day), id: null };
    // A named admin has a passkey here (26 Dec 2026): the shared token is over, for good.
    if (cfg.sql && await anyAdminPasskey(cfg.sql)) {
      logEvent("error", "admin.legacy_token_refused", { route, note: "a named admin has a passkey: the shared token no longer works; delete ADMIN_TOKEN_SHA256" }, now);
      return { ok: false, status: 401, why: "the shared admin token no longer works: a named admin has a passkey here; use that admin's key or passkey", id: "legacy" };
    }
    logEvent("warn", "admin.legacy_token_used", { route, note: "move to ADMIN_KEYS (docs/runbook.md, Platform admin keys) and delete ADMIN_TOKEN_SHA256" }, now);
    return { ok: true, id: "legacy" };
  }
  return { ok: false, status: 401, why: "platform admin only", id: null };
}
