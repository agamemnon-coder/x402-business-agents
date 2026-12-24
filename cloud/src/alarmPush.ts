// The platform owner's phone at a new security alarm (24 Dec 2026). Before, an alarm was a row and a line in a log
// (./securityLog.ts), so one at night was found the next time somebody looked. It goes to the topic the owner already has
// for sign-ins and feedback (OPERATOR_NTFY_URL). Web Push (./headless/push.ts) reaches a company's own approvers only: a
// platform admin has no device there, and this Worker has no key for it.
//
//   loud    tampering, a planted key, an integrity alarm, and a change to who runs or recovers Purser (LOUD_ADMIN).
//   quiet   everything a stranger can set off from outside: wrong keys, refusals, rate limits, bad webhook signatures, a
//           canary in a mailed invoice, and, with PLANTED_HONEYTOKENS set, any key not on that list.
//
// The push names the rule and says to read the log: no company, no id, no detail, because the topic is another service's.
// A standing finding raised again (recordFinding, daily) gives none. At most one per rule per hour; what comes in that
// hour is told by one push after it. The alarm is noted in the database with the event, also inside a company's engine;
// it is sent with the request that raised it, or by the next scheduled run (every five minutes on Purser Cloud). It stays
// noted until the topic took it: a send that failed or stopped half way is tried again. Without a topic nothing is sent,
// and the log says so, once an hour. Never throws.
import { bump } from "./auth.js";
import { egressAllowed } from "./egress.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { oncePerDb } from "./oncePerDb.js";
import type { SecurityEvent } from "./securityLog.js";
import type { Sql } from "./store.js";
import { windowStart, type AlarmRule } from "../../src/lib/securityEvents.js";

const SCHEMA = ["CREATE TABLE IF NOT EXISTS alarm_pushes (rule TEXT PRIMARY KEY, pending INTEGER NOT NULL, not_before TEXT NOT NULL)"];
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
/** The admin's own actions that change who can act for Purser or a company; the rest of the admin's work is no alarm. */
const LOUD_ADMIN: ReadonlySet<string> = new Set(["POST /v1/admin/passkey", "POST /v1/admin/freeze", "POST /v1/admin/tenants/{id}/recovery", "POST /v1/admin/tenants/{id}/recovery/{request}/approve"]);
const isLoud = (name: string): name is LoudRule => Object.hasOwn(WORDS, name);

/** Notes a push for each loud rule this event is a new alarm of. `rules` empty: an event recorded without an alarm. */
export async function noteAlarmPush(sql: Sql, e: SecurityEvent, now: Date, rules: readonly AlarmRule[]): Promise<void> {
  if (!rules.length || e.quiet || e.detail?.standing === true || (e.kind === "tamper.alarm" && e.detail?.what === "canary_tripped")) return;
  const hit = rules.filter((r) => isLoud(r.name) && r.kinds.includes(e.kind)).map((r) => ({ name: r.name, threshold: r.threshold, windowSec: r.windowSec }));
  if (e.kind === "admin.action" && LOUD_ADMIN.has(e.route ?? "")) hit.push({ name: "admin", threshold: 1, windowSec: 600 });
  if (!hit.length) return;
  try {
    await pushTable(sql);
    for (const r of hit) {
      // Its own count, without the standing repeats: one that came first in the window never hides a new alarm.
      if (r.threshold > 1 && (await bump(sql, `secpush:${r.name}`, windowStart(now, r.windowSec), 1)) < r.threshold) continue;
      const note = () => sql.run("INSERT INTO alarm_pushes (rule, pending, not_before) VALUES (?, 1, '') ON CONFLICT(rule) DO UPDATE SET pending = alarm_pushes.pending + 1", [r.name]);
      // A second try: a standing finding is new only once, so its push is not left to one write.
      await note().catch(note);
    }
  } catch (x) {
    logEvent("error", "alarm_push_not_noted", { kind: e.kind, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
  }
}

export interface AlarmPushEnv { sql: Sql; outbound?: Outbound | undefined; operatorNtfy?: { url: string; token?: string } | undefined }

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
      let status = 0;
      try {
        status = (await outbound!(topic!.url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), body: WORDS[rule],
          headers: { "content-type": "text/plain; charset=utf-8", title: "Purser: security alarm", tags: "rotating_light", priority: "urgent", ...(topic!.token ? { authorization: `Bearer ${topic!.token}` } : {}) } })).status;
      } catch { /* no answer: status 0 */ }
      // Not taken: due again once the claim ends. An answer lost on the way can so give one push too many, never one too few.
      if (status < 200 || status >= 300) { logEvent("error", "alarm_push_failed", { rule, status }, now); continue; }
      sent++;
      // Only what this push told: an alarm that came meanwhile stays, for the next one.
      await sql.run("UPDATE alarm_pushes SET pending = pending - ?, not_before = ? WHERE rule = ? AND not_before = ?", [pending, after(EVERY_MS), rule, claim]);
    }
  } catch (x) {
    logEvent("error", "alarm_push_failed", { error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
  }
  return { sent };
}
