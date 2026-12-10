// Telling the owner about the alarm pause at once (X-PLAN-053; src/policy/alarmPause.ts): through the owner's existing
// alert channels, the uptime monitor's (src/ops/uptime.ts: an ntfy topic, an e-mail sending service's webhook, a
// Slack-compatible webhook; their URLs and tokens are secrets in the environment, never in the repository). Every notice
// is audited as alarm_pause.notified with which channels took it, never a URL or a token (invariant 7). With no channel
// set nothing is sent and the audit row says so; the pause holds all the same, and /health raises it (src/ops/health.ts),
// which the uptime probe pages on.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ALARM_PAUSE_EVENTS, ALARM_PAUSE_KEY, ALARM_PAUSES_PER_DAY, type AlarmPause } from "../policy/alarmPause.js";
import type { FetchLike } from "./syntheticChecks.js";
import { alertingFrom, deliver, type Delivery, type Notice } from "./uptime.js";

export interface OwnerNotice { key: string; kind: Notice["kind"]; subject: string; text: string }
/** Sends one notice to the owner's channels; answers each channel's delivery (or none when no channel is set). */
export type OwnerNotify = (n: OwnerNotice, now: Date) => Promise<Delivery[]>;

/** The owner's channels as the environment sets them (UPTIME_NTFY_URL and the others), over the fetch handed in. */
export function ownerChannels(env: Record<string, unknown>, fetchFn: FetchLike): OwnerNotify {
  const alerting = alertingFrom(env);
  return async (n, now) => (alerting.list.length ? deliver({ id: n.key, key: n.key, kind: n.kind, at: now.toISOString(), subject: n.subject, text: n.text }, alerting.list, fetchFn) : []);
}

const LIFT = `To lift it earlier: npm run policy -- set ${ALARM_PAUSE_KEY} off, then approve with your passkey (nothing else lifts it).`;

/** The owner's words for each moment of a pause: armed, not armed (the limit), ended by itself, lifted. */
export function alarmPauseNotice(e:
  | { what: "armed"; pause: AlarmPause }
  | { what: "limited"; trigger: string; reason: string; armed_24h: number; window_ends: string }
  | { what: "expired" | "lifted"; pause: AlarmPause }): OwnerNotice {
  switch (e.what) {
    case "armed": return {
      key: `${e.pause.id}:armed`, kind: "alert",
      subject: `Purser: every payment paused by a critical alarm until ${e.pause.until}`,
      text: [`A critical alarm (${e.pause.trigger}) paused every payment automatically at ${e.pause.armed_at}.`, e.pause.reason, `It ends by itself at ${e.pause.until} (at most one hour). ${LIFT}`,
        "Sentinel Guard also proposes the emergency stop: only your passkey pulls it. The pause never pulls or lifts the emergency stop."].join("\n"),
    };
    case "limited": return {
      // One per limit window (it ends when the oldest of those pauses leaves the 24 hours): notifyOwner sends a key once.
      key: `limited:${e.window_ends}`, kind: "alert",
      subject: "Purser: critical alarm, payments NOT paused (the automatic pause's daily limit is reached)",
      text: [`A critical alarm (${e.trigger}): ${e.reason}`, `Payments were paused automatically ${e.armed_24h} times in the last 24 hours, the most allowed (${ALARM_PAUSES_PER_DAY}), so nothing was paused this time.`,
        "The emergency stop is proposed for your decision: approve it with your passkey to stop every payment."].join("\n"),
    };
    case "expired": return {
      key: `${e.pause.id}:expired`, kind: "recovery", subject: "Purser: the alarm pause ended by itself; payments may run again",
      text: `The pause armed at ${e.pause.armed_at} (${e.pause.trigger}) ended at ${e.pause.until}. Every other check, the emergency stop included, still applies.`,
    };
    case "lifted": return {
      key: `${e.pause.id}:lifted`, kind: "recovery", subject: "Purser: the alarm pause was lifted with your passkey",
      text: `The pause armed at ${e.pause.armed_at} (${e.pause.trigger}) was lifted before ${e.pause.until} by a policy change approved with the owner's passkey.`,
    };
  }
}

/** Sends a notice once per key and audits what went out (channels and outcomes only). Never throws: the pause does not wait on it. */
export async function notifyOwner(db: DB, notify: OwnerNotify | undefined, n: OwnerNotice, subject: string, now: Date): Promise<Delivery[]> {
  // Once per notice key: the same notice (a pause, or a limit window) is never sent twice.
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.notice') = ? LIMIT 1").get(ALARM_PAUSE_EVENTS.notified, n.key.slice(0, 200))) return [];
  let out: Delivery[] = [];
  let error: string | null = null;
  try { out = notify ? await notify(n, now) : []; } catch (e) { error = `could not send (${(e as Error)?.name ?? "Error"})`; }
  audit(db, "system", ALARM_PAUSE_EVENTS.notified, subject.slice(0, 200), {
    notice: n.key.slice(0, 200), kind: n.kind,
    delivered: out.map((d) => ({ channel: d.channel, ok: d.ok, status: d.status })),
    note: error ?? (out.length ? null : "no alert channel is set (UPTIME_NTFY_URL, UPTIME_EMAIL_WEBHOOK_URL or UPTIME_SLACK_WEBHOOK_URL); /health raises the pause"),
  }, now);
  return out;
}
