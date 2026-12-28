// The platform owner's second way in: a code by e-mail (27 Dec 2026; the owner, who stood before a closed door on the
// evening before the first pilot: "just do it with a one-time code from my mail"). Face ID (./adminPasskeys.ts) stays the
// first way, and the only one for what weighs.
//
//   - The code goes to ADMIN_MAIL alone, an address in the deployment's configuration: never to one from the request.
//     The page says the same whether a mail went out or not, so nobody learns here if there is an admin.
//   - Eight digits, ten minutes, five tries, used once, and only in the browser that asked for it: the code in the mail
//     is worth nothing without the id that browser got. At most five mails an hour, whoever asks.
//   - What it opens is an hour of looking, and making pilot keys (MAIL_ROUTES): the list of companies, how far each got,
//     the alarms, the testers' notes and who asked for a pilot. A pilot key is a test company, on test money. Everything else, such as the
//     freeze, a recovery, taking a key back or a real pilot company, answers 403 admin_face_needed.
//   - It names the admin with a passkey and a live key in ADMIN_KEYS, and ends at once when that key goes, as a sign-in
//     with the passkey does. No such admin: no mail.
import { ADMIN_CHALLENGES_SCHEMA, ADMIN_PASSKEYS_SCHEMA, AdminPasskeyRefused } from "./adminPasskeys.js";
import { withinRate } from "./auth.js";
import { hmacB64u, randomToken, signedPayload, toB64u } from "./crypto.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const MAIL_CODE_TTL_MS = 10 * 60_000, MAIL_SESSION_TTL_MS = 60 * 60_000;
export const MAIL_CODE_TRIES = 5, MAIL_CODES_PER_HOUR = 20, MAIL_CODES_PER_ADDRESS = 4;
/** Codes a day for all networks nobody logged in from before, together: under the day's mails to one address (./mailOut.ts), so some are always left for a known one. */
export const MAIL_CODES_STRANGERS_DAY = 15;
/** What a session from a mailed code may do. A new company through it is a test company only (mailMayMake). */
export const MAIL_ROUTES: ReadonlySet<string> = new Set(["GET /v1/admin/companies", "GET /v1/admin/progress", "GET /v1/admin/progress/{id}",
  "GET /v1/admin/pilot/ends", "GET /v1/admin/security-log", "GET /v1/admin/feedback", "POST /v1/admin/tenants",
  // Who asked for a pilot, and answering them (28 Dec 2026): a code by e-mail opened the same list at /inbox before.
  "GET /v1/admin/pilot-requests", "POST /v1/admin/pilot-requests/{reference}"]);
export const FACE_NEEDED = "for this you log in with Face ID: a code by e-mail only shows, and makes pilot keys";

/**
 * The networks an admin logged in from, as keyed marks (never an address), for ninety days (28 Dec 2026): the codes of an
 * hour are shared by everybody who presses the button, so strangers on some networks together could leave none. Whoever
 * asks from a network known here has their own four, whatever the rest did.
 */
const KNOWN_SCHEMA = "CREATE TABLE IF NOT EXISTS platform_admin_networks (mark TEXT PRIMARY KEY, seen_at TEXT NOT NULL)";
const KNOWN_DAYS = 90;
const tables = oncePerDb([ADMIN_PASSKEYS_SCHEMA, ADMIN_CHALLENGES_SCHEMA, KNOWN_SCHEMA]);
const markOf = (secret: string, from: string) => hmacB64u(`purser/admin-network/v1:${secret}`, from);
export async function rememberNetwork(sql: Sql, secret: string, from: string, now: Date): Promise<void> {
  if (!secret || from === "unknown") return;
  await tables(sql);
  await sql.run("DELETE FROM platform_admin_networks WHERE seen_at < ?", [new Date(now.getTime() - KNOWN_DAYS * 86_400_000).toISOString()]);
  await sql.run("INSERT INTO platform_admin_networks (mark, seen_at) VALUES (?, ?) ON CONFLICT (mark) DO UPDATE SET seen_at = excluded.seen_at", [await markOf(secret, from), now.toISOString()]);
}
async function knownNetwork(sql: Sql, secret: string, from: string, now: Date): Promise<boolean> {
  return !!(await sql.first("SELECT 1 AS ok FROM platform_admin_networks WHERE mark = ? AND seen_at >= ?", [await markOf(secret, from), new Date(now.getTime() - KNOWN_DAYS * 86_400_000).toISOString()]));
}
const PURPOSE = "mail";
const refused = () => new AdminPasskeyRefused(401, "admin_code", "that code is wrong, used or too old: ask for a new one");
const codeMac = (secret: string, id: string, code: string) => hmacB64u(`purser/admin-mail-code/v1:${secret}`, `${id}|${code}`);

/** Eight digits, each as likely as the next (a draw past the last whole hundred million is drawn again). */
function newCode(): string {
  for (;;) { const n = crypto.getRandomValues(new Uint32Array(1))[0]!; if (n < 4_200_000_000) return String(n % 100_000_000).padStart(8, "0"); }
}

/** The admin a mailed code stands for: the newest passkey whose admin still has a live key. */
async function mailedAdmin(sql: Sql, entry: (adminId: string) => Promise<string | null>): Promise<{ id: string; keySha: string } | null> {
  for (const r of await sql.all<{ admin_id: string }>("SELECT admin_id FROM platform_admin_passkeys ORDER BY created_at DESC, admin_id LIMIT 20")) {
    const keySha = await entry(r.admin_id);
    if (keySha) return { id: r.admin_id, keySha };
  }
  return null;
}

/** Asks for a code: an id for this browser, and a mail when there is somebody to send it to. `send` answers whether it went. */
export async function askMailCode(sql: Sql, secret: string, a: { now: Date; /** The network address that asks: each has its own few, so a stranger who presses the button uses up their own and not the owner's. */ from: string; entry: (adminId: string) => Promise<string | null>; send: ((code: string, id: string) => Promise<boolean>) | null }): Promise<{ challenge_id: string; expires_at: string; sent: boolean }> {
  await tables(sql);
  const id = `am${randomToken(18).replace(/[^A-Za-z0-9]/g, "x")}`, expires_at = new Date(a.now.getTime() + MAIL_CODE_TTL_MS).toISOString();
  const no = { challenge_id: id, expires_at, sent: false };
  if (!secret || !a.send || !(await withinRate(sql, `admin-mail:${a.from}`, a.now, { windowSec: 3600, max: MAIL_CODES_PER_ADDRESS }))) return no;
  if (!(await knownNetwork(sql, secret, a.from, a.now)) && (!(await withinRate(sql, "admin-mail", a.now, { windowSec: 3600, max: MAIL_CODES_PER_HOUR })) || !(await withinRate(sql, "admin-mail-day", a.now, { windowSec: 86_400, max: MAIL_CODES_STRANGERS_DAY })))) return no;
  const who = await mailedAdmin(sql, a.entry);
  if (!who) return no;
  const code = newCode();
  await sql.run("DELETE FROM platform_admin_challenges WHERE expires_at < ?", [a.now.toISOString()]);
  // An older code stays good in the browser that asked for it: or anybody could end the owner's by pressing the button.
  await sql.run("INSERT INTO platform_admin_challenges (id, admin_id, purpose, challenge, expires_at) VALUES (?, ?, ?, ?, ?)", [id, who.id, PURPOSE, await codeMac(secret, id, code), expires_at]);
  return { ...no, sent: await a.send(code, id) };
}

/** The code, typed in the browser that asked: an hour's session for its admin, or 401. The write decides, so it works once. */
export async function mailSignIn(sql: Sql, secret: string, a: { challengeId: string; code: string; now: Date; entry: (adminId: string) => Promise<string | null> }): Promise<{ admin: string; session: string; session_expires_at: string }> {
  await tables(sql);
  const iso = a.now.toISOString(), code = a.code.replace(/[\s-]/g, "");
  if (!secret || !/^am[A-Za-z0-9]{10,60}$/.test(a.challengeId) || !/^\d{8}$/.test(code)) throw refused();
  if (!(await withinRate(sql, `admin-mail-try:${a.challengeId}`, a.now, { windowSec: 86_400, max: MAIL_CODE_TRIES }))) throw refused();
  const r = await sql.run("UPDATE platform_admin_challenges SET used_at = ? WHERE id = ? AND purpose = ? AND challenge = ? AND used_at IS NULL AND expires_at > ?", [iso, a.challengeId, PURPOSE, await codeMac(secret, a.challengeId, code), iso]);
  if (r.changes !== 1) throw refused();
  const admin = (await sql.first<{ admin_id: string }>("SELECT admin_id FROM platform_admin_challenges WHERE id = ?", [a.challengeId]))!.admin_id;
  const keySha = await a.entry(admin);
  if (!keySha) throw new AdminPasskeyRefused(401, "admin_key_gone", `admin ${admin} has no live admin key (removed or expired)`);
  const exp = a.now.getTime() + MAIL_SESSION_TTL_MS, body = toB64u(new TextEncoder().encode(JSON.stringify({ a: admin, h: keySha, exp })));
  return { admin, session: `pam.${body}.${await hmacB64u(`admin-mail-session:${secret}`, body)}`, session_expires_at: new Date(exp).toISOString() };
}

/** A mailed code's session: its admin and key hash, or null. Signed under its own name, so it never passes for a passkey's. */
export async function mailSessionOf(secret: string, token: string, now: Date): Promise<{ a: string; h: string } | null> {
  if (!secret || !token.startsWith("pam.") || token.length > 1000) return null;
  const p = await signedPayload(`admin-mail-session:${secret}`, "pam", token, Infinity) as { a?: unknown; h?: unknown; exp?: unknown } | null;
  if (!p || typeof p.a !== "string" || typeof p.h !== "string" || typeof p.exp !== "number") return null;
  return p.exp > now.getTime() && p.exp - now.getTime() <= MAIL_SESSION_TTL_MS ? { a: p.a, h: p.h } : null;
}

/** What a mailed code's session may make: a test company, never a pilot company (that one has a business identity check). */
export const mailMayMake = (b: { sandbox?: boolean | undefined; pilot?: boolean | undefined; kyb?: unknown }): boolean => b.sandbox === true && !b.pilot && b.kyb === undefined;

/** The mail: the code, how long it works, and what to do when somebody else asked. No link: nothing in it can be clicked wrong. */
export const codeMail = (code: string): { subject: string; text: string } => ({
  subject: `Purser: your code is ${code.slice(0, 4)} ${code.slice(4)}`,
  text: `Your code to log in to Purser's own page: ${code.slice(0, 4)} ${code.slice(4)}\n\nType it on the page where you asked for it. It works once, for ten minutes.\n\nDid you not ask for it? Then do nothing: without this code nobody gets in. Never give it to anyone, not even to somebody who says they are from Purser.`,
});
