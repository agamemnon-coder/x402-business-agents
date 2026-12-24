// The platform owner's phone at a new security alarm (24 Dec 2026). Before, an alarm was a row and a line in a log
// (./securityLog.ts), so one at night was found the next time somebody looked. It goes to the topic the owner already has
// for sign-ins and feedback (OPERATOR_NTFY_URL). Web Push (./headless/push.ts) reaches a company's own approvers only: a
// platform admin has no device there, and this Worker has no key for it.
//
//   loud    tampering, a planted key, an integrity alarm, and a change to who runs or recovers Purser (LOUD_ADMIN).
//   quiet   everything a stranger can set off from outside: wrong keys, refusals, rate limits, bad webhook signatures.
//
// The push names the rule and says to read the log: no company, no id, no detail, because the topic is another service's.
// A standing finding raised again (recordFinding, daily) gives none. At most one per rule per hour; what comes in that
// hour is told by one push after it. The alarm is noted in the database with the event, also inside a company's engine;
// it is sent with the request that raised it, or by the next scheduled run (every five minutes on Purser Cloud). One the
// topic did not take is tried again. Without a topic nothing is sent, and the log says so. Never throws.
import { bump } from "./auth.js";
import { egressAllowed } from "./egress.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { oncePerDb } from "./oncePerDb.js";
import type { SecurityEvent } from "./securityLog.js";
import type { Sql } from "./store.js";
import { windowStart, type AlarmRule } from "../../src/lib/securityEvents.js";

const SCHEMA = ["CREATE TABLE IF NOT EXISTS alarm_pushes (rule TEXT PRIMARY KEY, pending_at TEXT, sent_at TEXT)"];
const pushTable = oncePerDb(SCHEMA);
const EVERY_MS = 3_600_000;

/** Each loud rule and the whole text of its push. */
const WORDS = {
  tamper: "Something signed was changed. Read the security log.",
  honeytoken: "A planted key was tried. Read the security log.",
  integrity: "A protection did not do its job. Read the security log.",
  admin: "A new admin passkey, an owner recovery or the freeze. Not you? Read the security log and remove that admin key.",
} as const;
type LoudRule = keyof typeof WORDS;
/** The admin's own actions that change who can act for Purser or a company; the rest of the admin's work is no alarm. */
const LOUD_ADMIN: ReadonlySet<string> = new Set(["POST /v1/admin/passkey", "POST /v1/admin/freeze", "POST /v1/admin/tenants/{id}/recovery", "POST /v1/admin/tenants/{id}/recovery/{request}/approve"]);
const isLoud = (name: string): name is LoudRule => Object.hasOwn(WORDS, name);

/** Notes a push for each loud rule this event is a new alarm of. `rules` empty: an event recorded without an alarm. */
export async function noteAlarmPush(sql: Sql, e: SecurityEvent, now: Date, rules: readonly AlarmRule[]): Promise<void> {
  if (!rules.length || e.detail?.standing === true) return;
  const hit = rules.filter((r) => isLoud(r.name) && r.kinds.includes(e.kind)).map((r) => ({ name: r.name, threshold: r.threshold, windowSec: r.windowSec }));
  if (e.kind === "admin.action" && LOUD_ADMIN.has(e.route ?? "")) hit.push({ name: "admin", threshold: 1, windowSec: 600 });
  if (!hit.length) return;
  try {
    await pushTable(sql);
    for (const r of hit) {
      // Its own count, without the standing repeats: one that came first in the window never hides a new alarm.
      if (r.threshold > 1 && (await bump(sql, `secpush:${r.name}`, windowStart(now, r.windowSec), 1)) < r.threshold) continue;
      await sql.run("INSERT INTO alarm_pushes (rule, pending_at, sent_at) VALUES (?, ?, NULL) ON CONFLICT(rule) DO UPDATE SET pending_at = COALESCE(alarm_pushes.pending_at, excluded.pending_at)", [r.name, now.toISOString()]);
    }
  } catch (x) {
    logEvent("error", "alarm_push_not_noted", { kind: e.kind, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
  }
}

export interface AlarmPushEnv { sql: Sql; outbound?: Outbound | undefined; operatorNtfy?: { url: string; token?: string } | undefined }

/** Sends what is noted and due; answers how many the topic took. */
export async function sendAlarmPushes(env: AlarmPushEnv, now: Date): Promise<{ sent: number }> {
  const { sql, outbound, operatorNtfy: topic } = env, iso = now.toISOString();
  let sent = 0;
  try {
    await pushTable(sql);
    const cutoff = new Date(now.getTime() - EVERY_MS).toISOString();
    for (const { rule, sent_at } of await sql.all<{ rule: string; sent_at: string | null }>("SELECT rule, sent_at FROM alarm_pushes WHERE pending_at IS NOT NULL AND (sent_at IS NULL OR sent_at <= ?) ORDER BY rule", [cutoff])) {
      if (!isLoud(rule)) continue;
      if (!outbound || !topic?.url || !egressAllowed(topic.url)) {
        await sql.run("UPDATE alarm_pushes SET pending_at = NULL WHERE rule = ?", [rule]);
        logEvent("error", "alarm_push_off", { rule, note: "no push was sent: OPERATOR_NTFY_URL is not set to a public https address" }, now);
        continue;
      }
      // Claimed in one conditional write: of two runs at the same moment, one sends.
      if ((await sql.run("UPDATE alarm_pushes SET sent_at = ?, pending_at = NULL WHERE rule = ? AND pending_at IS NOT NULL AND (sent_at IS NULL OR sent_at <= ?)", [iso, rule, cutoff])).changes !== 1) continue;
      let status = 0;
      try {
        status = (await outbound(topic.url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), body: WORDS[rule],
          headers: { "content-type": "text/plain; charset=utf-8", title: "Purser: security alarm", tags: "rotating_light", priority: "urgent", ...(topic.token ? { authorization: `Bearer ${topic.token}` } : {}) } })).status;
      } catch { /* no answer: status 0 */ }
      if (status >= 200 && status < 300) { sent++; continue; }
      // Not taken: due again on the next run. An answer that was lost on the way can so give one push too many, never one too few.
      await sql.run("UPDATE alarm_pushes SET pending_at = COALESCE(pending_at, ?), sent_at = ? WHERE rule = ? AND sent_at = ?", [iso, sent_at, rule, iso]);
      logEvent("error", "alarm_push_failed", { rule, status }, now);
    }
  } catch (x) {
    logEvent("error", "alarm_push_failed", { error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
  }
  return { sent };
}
