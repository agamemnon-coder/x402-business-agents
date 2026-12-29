// The platform owner's phone at a new security alarm (24 Dec 2026). Before, an alarm was a row and a line in a log
// (./securityLog.ts), so one at night was found the next time somebody looked. It goes to the topic the owner already has
// for sign-ins and feedback (OPERATOR_NTFY_URL). Web Push (./headless/push.ts) reaches a company's own approvers only: a
// platform admin has no device there, and this Worker has no key for it.
//
//   loud    tampering, a planted key, an integrity alarm, and a change to who runs or recovers Purser (LOUD_ADMIN).
//   quiet   everything a stranger can set off from outside: wrong keys, refusals, rate limits, bad webhook signatures, a
//           canary in a mailed invoice, any honeytoken the owner did not list in PLANTED_HONEYTOKENS. Nor what every new
//           company does once (startsAfresh).
//
// The push names the rule and says to read the log: no company, no id, no detail, because the topic is another service's.
// A standing finding raised again (recordFinding, daily) gives none. At most one per rule per hour; what comes in that
// hour is told by one push after it. The alarm is noted in the database with the event, also inside a company's engine;
// it is sent with the request that raised it, or by the next scheduled run (every five minutes on Purser Cloud). It stays
// noted until the topic took it: a send that failed or stopped half way is tried again. Without a topic nothing is sent,
// and the log says so, once an hour. Never throws.
//
// An alarm nobody has seen comes back (P20-031, 26 Dec 2026): half an hour after its push, and every half hour, at most
// AGAIN times, to the same topic and to a second one if the owner set it (OPERATOR_SECOND_NTFY_URL). It stops when a named
// admin signs in to Purser's console or confirms an act there with their passkey after the alarm: that is what the push
// asks for, and nobody but a holder of an admin passkey can do it. When, and who, is kept per alarm (alarm_watch), and the
// log says how long it took. A change to who is an admin is the exception: whoever made it may be the one who should be
// seen, so no sign-in quiets it, and it comes back once.
import { bump } from "./auth.js";
import { egressAllowed } from "./egress.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { oncePerDb } from "./oncePerDb.js";
import type { SecurityEvent } from "./securityLog.js";
import type { Sql } from "./store.js";
import { windowStart, type AlarmRule } from "../../src/lib/securityEvents.js";

const SCHEMA = ["CREATE TABLE IF NOT EXISTS alarm_pushes (rule TEXT PRIMARY KEY, pending INTEGER NOT NULL, not_before TEXT NOT NULL)",
  // One row per alarm that went out: since when, how often it came back, when it comes back next, and who saw it when.
  "CREATE TABLE IF NOT EXISTS alarm_watch (rule TEXT NOT NULL, since TEXT NOT NULL, again INTEGER NOT NULL, again_at TEXT NOT NULL, seen_at TEXT, seen_by TEXT, PRIMARY KEY (rule, since))"];
const pushTable = oncePerDb(SCHEMA);
const EVERY_MS = 3_600_000;
/** How long one run has the rule to itself; its send ends well within it. */
const CLAIM_MS = 60_000;

/** Each loud rule and the whole text of its push. */
const WORDS = {
  tamper: "Something signed was changed. Read the security log.",
  honeytoken: "A planted key was tried. Read the security log.",
  integrity: "A protection did not do its job. Read the security log.",
  admin: "A new admin passkey, an owner recovery or the freeze. Not you? Read the security log and remove that admin key.",
} as const;
type LoudRule = keyof typeof WORDS;
const AGAIN_MS = 30 * 60_000;
/** How often an alarm nobody has seen comes back. */
const AGAIN: Record<LoudRule, number> = { tamper: 3, honeytoken: 3, integrity: 3, admin: 1 };
const AGAIN_WORDS = " Nobody has said they have seen this. Sign in to Purser's console with your admin passkey, and it stops.";
const AGAIN_ADMIN = " This is told twice, whoever signs in. If it was you, there is nothing to do.";
/** The act of a signed-in admin that only their passkey can do (./adminPasskeys.ts); the sign-in itself comes from ./securityAudit.ts. */
const PASSKEY_ACT = "POST /v1/admin/step-up";
/** The admin's own actions that change who can act for Purser or a company; the rest of the admin's work is no alarm. */
const LOUD_ADMIN: ReadonlySet<string> = new Set(["POST /v1/admin/passkey", "POST /v1/admin/freeze", "POST /v1/admin/tenants/{id}/recovery", "POST /v1/admin/tenants/{id}/recovery/{request}/approve"]);
const isLoud = (name: string): name is LoudRule => Object.hasOwn(WORDS, name);

const NEW_COMPANY_MS = 24 * 3_600_000;

/**
 * What a new or a sandbox company does and no protection failed at: its audit checkpoints start (first_use, in its first day),
 * and payments are signed while it has never chosen who hears about them (./alerts.ts noChannelYet). Both stay in the security log and
 * every owner is told of them; they are no integrity alarm of the company. The same events later, or after a channel was
 * removed or lost, count.
 */
export const startsAfresh = (d: Record<string, unknown>, at: string, createdAt: string | null): boolean =>
  (d.what === "confirmation_undelivered" && d.no_channel_yet === "yes")
  || (d.what === "audit_checkpoint_reset" && d.reason === "first_use" && Number(d.stored) === 0 && createdAt !== null && Date.parse(at) - Date.parse(createdAt) < NEW_COMPANY_MS);

/** The same for an event as it is raised. A company that cannot be read counts as an old one: the push goes out. */
export async function firstDay(sql: Sql, e: SecurityEvent, now: Date): Promise<boolean> {
  if (e.kind !== "integrity.alarm" || !e.detail) return false;
  const created = e.detail.reason === "first_use" && e.tenant ? await sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", [e.tenant]).catch(() => null) : null;
  return startsAfresh(e.detail, now.toISOString(), created?.created_at ?? null);
}

/** A named admin used their passkey: every alarm that went out before it has been seen. Kept with who and when. */
export async function alarmsSeen(sql: Sql, admin: string, now: Date): Promise<void> {
  try {
    await pushTable(sql);
    const open = await sql.all<{ rule: string; since: string }>("SELECT rule, since FROM alarm_watch WHERE seen_at IS NULL AND rule <> 'admin' AND since <= ?", [now.toISOString()]);
    for (const a of open) {
      if ((await sql.run("UPDATE alarm_watch SET seen_at = ?, seen_by = ? WHERE rule = ? AND since = ? AND seen_at IS NULL", [now.toISOString(), admin, a.rule, a.since])).changes === 1) logEvent("info", "alarm_seen", { rule: a.rule, admin, after_minutes: Math.round((now.getTime() - Date.parse(a.since)) / 60_000) }, now);
    }
  } catch (x) {
    // Not kept: the alarm comes back once more than it had to, never once less.
    logEvent("error", "alarm_seen_not_kept", { error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
  }
}

/** Notes a push for each loud rule this event is a new alarm of. `rules` empty: an event recorded without an alarm. */
export async function noteAlarmPush(sql: Sql, e: SecurityEvent, now: Date, rules: readonly AlarmRule[]): Promise<void> {
  if (e.kind === "admin.action" && e.route === PASSKEY_ACT && /^platform:./.test(e.actor ?? "")) await alarmsSeen(sql, e.actor!.slice("platform:".length), now);
  if (!rules.length || e.quiet || e.detail?.standing === true || (e.kind === "tamper.alarm" && e.detail?.what === "canary_tripped")) return;
  const hit = rules.filter((r) => isLoud(r.name) && r.kinds.includes(e.kind)).map((r) => ({ name: r.name, threshold: r.threshold, windowSec: r.windowSec }));
  if (e.kind === "admin.action" && LOUD_ADMIN.has(e.route ?? "")) hit.push({ name: "admin", threshold: 1, windowSec: 600 });
  if (!hit.length || (await firstDay(sql, e, now))) return;
  try {
    await pushTable(sql);
    for (const r of hit) {
      // Its own count, without the standing repeats: one that came first in the window never hides a new alarm.
      if (r.threshold > 1 && (await bump(sql, `secpush:${r.name}`, windowStart(now, r.windowSec), e.times ?? 1)) < r.threshold) continue;
      const note = () => sql.run("INSERT INTO alarm_pushes (rule, pending, not_before) VALUES (?, 1, '') ON CONFLICT(rule) DO UPDATE SET pending = alarm_pushes.pending + 1", [r.name]);
      // A second try: a standing finding is new only once, so its push is not left to one write.
      await note().catch(note);
    }
  } catch (x) {
    logEvent("error", "alarm_push_not_noted", { kind: e.kind, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
  }
}

type Topic = { url: string; token?: string };
export interface AlarmPushEnv { sql: Sql; outbound?: Outbound | undefined; operatorNtfy?: Topic | undefined; /** A second person, or a second way to the same one: told only when an alarm comes back. */ operatorSecond?: Topic | undefined }

/** One push to one topic; the topic's status, 0 without an answer. */
async function pushTo(outbound: Outbound, to: Topic, title: string, body: string): Promise<number> {
  try {
    return (await outbound(to.url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), body,
      headers: { "content-type": "text/plain; charset=utf-8", title, tags: "rotating_light", priority: "urgent", ...(to.token ? { authorization: `Bearer ${to.token}` } : {}) } })).status;
  } catch { return 0; }
}
const taken = (status: number): boolean => status >= 200 && status < 300;

/** The alarms nobody has seen, once more to every topic there is. Counted when one of them took it. */
async function tellAgain(env: AlarmPushEnv, now: Date): Promise<void> {
  const { sql, outbound } = env, iso = now.toISOString(), topics = [env.operatorNtfy, env.operatorSecond].filter((t): t is Topic => Boolean(t?.url && egressAllowed(t.url)));
  if (!outbound || !topics.length) return;
  for (const a of await sql.all<{ rule: string; since: string; again: number }>("SELECT rule, since, again FROM alarm_watch WHERE seen_at IS NULL AND again_at <= ? ORDER BY since, rule", [iso])) {
    if (!isLoud(a.rule) || a.again >= AGAIN[a.rule]) continue;
    const next = (ms: number) => new Date(now.getTime() + ms).toISOString();
    // Claimed as a first push is: of two runs at the same moment, one tells.
    if ((await sql.run("UPDATE alarm_watch SET again_at = ? WHERE rule = ? AND since = ? AND seen_at IS NULL AND again_at <= ?", [next(CLAIM_MS), a.rule, a.since, iso])).changes !== 1) continue;
    const answers = await Promise.all(topics.map((t) => pushTo(outbound, t, "Purser: security alarm, not seen yet", WORDS[a.rule as LoudRule] + (a.rule === "admin" ? AGAIN_ADMIN : AGAIN_WORDS))));
    if (!answers.some(taken)) { logEvent("error", "alarm_push_failed", { rule: a.rule, status: answers[0] ?? 0, again: true }, now); continue; }
    await sql.run("UPDATE alarm_watch SET again = again + 1, again_at = ? WHERE rule = ? AND since = ?", [next(AGAIN_MS), a.rule, a.since]);
  }
}

/** Sends what is noted and due; answers how many the topic took. */
export async function sendAlarmPushes(env: AlarmPushEnv, now: Date): Promise<{ sent: number }> {
  const { sql, outbound, operatorNtfy: topic } = env, iso = now.toISOString(), after = (ms: number) => new Date(now.getTime() + ms).toISOString();
  const usable = Boolean(outbound && topic?.url && egressAllowed(topic.url));
  let sent = 0;
  try {
    await pushTable(sql);
    for (const { rule, pending } of await sql.all<{ rule: string; pending: number }>("SELECT rule, pending FROM alarm_pushes WHERE pending > 0 AND not_before <= ? ORDER BY rule", [iso])) {
      if (!isLoud(rule)) continue;
      // Claimed in one conditional write: of two runs at the same moment, one sends. It stays pending until it was taken.
      const claim = after(usable ? CLAIM_MS : EVERY_MS);
      if ((await sql.run("UPDATE alarm_pushes SET not_before = ? WHERE rule = ? AND pending > 0 AND not_before <= ?", [claim, rule, iso])).changes !== 1) continue;
      if (!usable) {
        logEvent("error", "alarm_push_off", { rule, note: "no push was sent: OPERATOR_NTFY_URL is not set to a public https address" }, now);
        continue;
      }
      const status = await pushTo(outbound!, topic!, "Purser: security alarm", WORDS[rule]);
      // Not taken: due again once the claim ends. An answer lost on the way can so give one push too many, never one too few.
      if (!taken(status)) { logEvent("error", "alarm_push_failed", { rule, status }, now); continue; }
      sent++;
      // Only what this push told: an alarm that came meanwhile stays, for the next one.
      await sql.run("UPDATE alarm_pushes SET pending = pending - ?, not_before = ? WHERE rule = ? AND not_before = ?", [pending, after(EVERY_MS), rule, claim]);
      // Watched from now on. One of the same rule that is still unseen is the same watch, begun again: never two reminders.
      if ((await sql.run("UPDATE alarm_watch SET again = 0, again_at = ? WHERE rule = ? AND seen_at IS NULL", [after(AGAIN_MS), rule])).changes === 0) await sql.run("INSERT INTO alarm_watch (rule, since, again, again_at) VALUES (?, ?, 0, ?) ON CONFLICT(rule, since) DO NOTHING", [rule, iso, after(AGAIN_MS)]);
    }
    await tellAgain(env, now);
  } catch (x) {
    logEvent("error", "alarm_push_failed", { error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
  }
  return { sent };
}
