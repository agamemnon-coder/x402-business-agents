// A sign-in from a browser or a country this person has not used in the last 90 days, and a session that turns up somewhere
// else than where it was signed in (P08-035; ASVS 5.0 V6.3.5, V8.2.4; 26 Dec 2026). A session is a bearer token: the
// likeliest first step of an attack on a small company is a stolen one. So:
//   - the person and every owner are told, once per browser and country (./ownerNotice.ts), with no link in it;
//   - until its person confirms with their passkey, such a session makes no setting less strict, no key, no export, no new
//     person: every route of ./stepUp.ts asks for a passkey check made in that session, and its sign-in does not count.
// It never blocks a sign-in, ends a session or touches an approval, which takes the approval passkey as always.
//
// What is kept: the browser's name (Chrome, Safari, Firefox, Edge or other) and the country Cloudflare saw, per person, for
// 90 days; and per live session where it was signed in. No score, no travel speed, no address, no version, no device. A first
// sign-in ever is not strange: there is nothing to compare it with. A person who travels is asked for their passkey once more.
import type { Caller } from "./auth.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const PLACE_KEEP_DAYS = 90;
const DAY_MS = 86_400_000;
/** Also in cloud/migrations/0156_key_kinds_and_places.sql and 0001_init.sql. */
export const PLACES_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS sign_in_places (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, browser TEXT NOT NULL, country TEXT NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, first_session TEXT NOT NULL, strange INTEGER NOT NULL CHECK (strange IN (0, 1)), PRIMARY KEY (tenant_id, user_id, browser, country))",
  "CREATE TABLE IF NOT EXISTS session_places (session_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, browser TEXT NOT NULL, country TEXT NOT NULL, at TEXT NOT NULL)",
];
const tables = oncePerDb(PLACES_SCHEMA);

export interface Place { browser: string; country: string }

/** Where a request comes from, as coarse as this: the browser's name and Cloudflare's country ("" when it does not say; T1 is Tor, a place of its own). */
export function placeOf(h: Headers): Place {
  const ua = h.get("user-agent") ?? "", cc = h.get("cf-ipcountry") ?? "";
  return { browser: /Edg(?:A|iOS)?\//.test(ua) ? "Edge" : /(?:Firefox|FxiOS)\//.test(ua) ? "Firefox" : /(?:Chrome|CriOS)\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "other",
    country: /^(?:[A-Z]{2}|T1)$/.test(cc) && cc !== "XX" ? cc : "" };
}

/** A country that is not known says nothing against one that is. */
const samePlace = (a: Place, b: Place): boolean => a.browser === b.browser && (a.country === b.country || !a.country || !b.country);

/** Sessions this isolate placed already (their ids are random), with where they were signed in and whether that was new: no read per request. */
const placed = new Map<string, Place & { strange: boolean }>();
const MAX_PLACED = 5_000;

/**
 * Whether this signed-in caller is somewhere new. `tell` is called once for a browser and country not seen before. A
 * database that fails is logged and counts as strange: the person is asked for their passkey, nothing more.
 */
export async function strangeSession(sql: Sql, c: Pick<Caller, "tenantId" | "kind" | "user" | "sessionId">, here: Place, now: Date, tell: (p: Place) => Promise<void>): Promise<boolean> {
  if (c.kind !== "session" || !c.user || !c.sessionId) return false;
  const at = placed.get(c.sessionId);
  if (at && samePlace(at, here)) return at.strange;
  try {
    await tables(sql);
    const iso = now.toISOString(), who = [c.tenantId, c.user];
    await sql.run("INSERT INTO session_places (session_id, tenant_id, user_id, browser, country, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(session_id) DO NOTHING", [c.sessionId, ...who, here.browser, here.country, iso]);
    const signedIn = (await sql.first<Place>("SELECT browser, country FROM session_places WHERE session_id = ? AND tenant_id = ? AND user_id = ?", [c.sessionId, ...who]));
    if (!signedIn) return true;
    // One statement decides whether it is new and strange, so of a page's many first requests one tells, and all agree.
    const since = new Date(now.getTime() - PLACE_KEEP_DAYS * DAY_MS).toISOString();
    const fresh = (await sql.run("INSERT INTO sign_in_places (tenant_id, user_id, browser, country, first_at, last_at, first_session, strange) SELECT ?, ?, ?, ?, ?, ?, ?, EXISTS (SELECT 1 FROM sign_in_places WHERE tenant_id = ? AND user_id = ? AND last_at > ?) WHERE 1 ON CONFLICT(tenant_id, user_id, browser, country) DO NOTHING",
      [...who, here.browser, here.country, iso, iso, c.sessionId, ...who, since])).changes === 1;
    const row = await sql.first<{ first_session: string; strange: number }>("SELECT first_session, strange FROM sign_in_places WHERE tenant_id = ? AND user_id = ? AND browser = ? AND country = ?", [...who, here.browser, here.country]);
    const moved = !samePlace(signedIn, here), strange = moved || (row?.strange === 1 && row.first_session === c.sessionId);
    if (!fresh && !moved) await sql.run("UPDATE sign_in_places SET last_at = ? WHERE tenant_id = ? AND user_id = ? AND browser = ? AND country = ?", [iso, ...who, here.browser, here.country]);
    // Only where it was signed in is kept for the next request: a session seen elsewhere is looked at again each time.
    if (!moved) { if (placed.size >= MAX_PLACED) placed.clear(); placed.set(c.sessionId, { ...signedIn, strange }); }
    if (fresh && row?.strange === 1) await tell(here);
    return strange;
  } catch (e) {
    logEvent("error", "sign_in_place_not_read", { tenant: c.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    return true;
  }
}

/** The daily job: what was not used for 90 days goes, and where sessions were signed in once those are long over. */
export async function prunePlaces(sql: Sql, now: Date): Promise<number> {
  await tables(sql);
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
  return (await sql.run("DELETE FROM sign_in_places WHERE last_at < ?", [before(PLACE_KEEP_DAYS)])).changes + (await sql.run("DELETE FROM session_places WHERE at < ?", [before(2)])).changes;
}
