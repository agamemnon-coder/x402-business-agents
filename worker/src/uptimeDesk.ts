// The uptime monitor's store (src/ops/uptime.ts): the "uptime" instance of the relay's Durable Object keeps every probe
// for 31 days, each alert's state, and each notice with what each channel answered. Only the five-minute cron runs a
// round (worker/src/index.ts, scheduled → uptimeRun, an RPC method no HTTP request reaches); /status/uptime.json reads.
//
// A notice goes out once: its id carries the alert's incident number and is the table's key, so a second run (or a
// retry after a lost answer) never sends a new one for the same incident. A channel that did not take it is tried again
// on the next rounds, up to MAX_ATTEMPTS, never past a day. With no channel set (or one set wrongly) nothing is sent and
// nothing is dropped: the notices wait, and alerting.ok is false with the reason, until the owner sets one.

import { alertingFrom, deliver, evaluate, incidentId, probeOnce, REPEAT_MARK, repeatNotice, transitions, uptimeStatus, type AlertState, type Alerting, type Delivery, type Notice, type UptimeStatus } from "../../src/ops/uptime.js";
import type { CheckRow, FetchLike } from "../../src/ops/syntheticChecks.js";
import type { Sql } from "./core.js";

const KEEP_MS = 31 * 86_400_000;
export const MAX_ATTEMPTS = 6;
const NOTICE_TTL_MS = 86_400_000;

export class UptimeDesk {
  private readonly now: () => number;

  constructor(private readonly sql: Sql, private readonly opts: { fetch: FetchLike; env: Record<string, unknown>; now?: () => number; log?: (line: string) => void }) {
    this.now = opts.now ?? (() => Date.now());
    sql.exec(`CREATE TABLE IF NOT EXISTS uptime_probes (
      at_ms INTEGER NOT NULL, at TEXT NOT NULL, target TEXT NOT NULL, status INTEGER NOT NULL, ms INTEGER NOT NULL, ok INTEGER NOT NULL, error TEXT
    )`);
    sql.exec("CREATE INDEX IF NOT EXISTS uptime_probes_at ON uptime_probes (at_ms)");
    sql.exec("CREATE TABLE IF NOT EXISTS uptime_alerts (key TEXT PRIMARY KEY, firing INTEGER NOT NULL, since TEXT NOT NULL, summary TEXT NOT NULL, incident INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS uptime_seen (id TEXT PRIMARY KEY)");
    sql.exec(`CREATE TABLE IF NOT EXISTS uptime_notices (
      id TEXT PRIMARY KEY, key TEXT NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL, at_ms INTEGER NOT NULL, headline TEXT NOT NULL, words TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, deliveries TEXT NOT NULL DEFAULT '[]'
    )`);
  }

  private seen(): Set<string> { return new Set((this.sql.exec("SELECT id FROM uptime_seen").toArray() as { id: string }[]).map((r) => r.id)); }
  /** The owner saw this incident: it is not told again. False when it no longer stands. */
  markSeen(id: string): boolean {
    if (!this.alerts().some((a) => a.firing && incidentId(a) === id)) return false;
    this.sql.exec("INSERT OR IGNORE INTO uptime_seen (id) VALUES (?)", id);
    this.sql.exec("UPDATE uptime_notices SET done = 2 WHERE done = 0 AND id LIKE ?", `%${REPEAT_MARK}%`);
    return true;
  }
  /** The alarms that stand, each with whether the owner has seen it (for /inbox; the public page does not say it). */
  open(): (AlertState & { seen: boolean })[] { const seen = this.seen(); return this.alerts().filter((a) => a.firing).map((a) => ({ ...a, seen: seen.has(incidentId(a)) })); }

  private alerting(): Alerting { return alertingFrom(this.opts.env); }

  private rows(fromMs: number): CheckRow[] {
    return (this.sql.exec("SELECT at, target, status, ms, ok, error FROM uptime_probes WHERE at_ms > ? ORDER BY at_ms, rowid", fromMs).toArray() as { at: string; target: string; status: number; ms: number; ok: number; error: string | null }[])
      .map((r) => ({ at: r.at, target: r.target, status: r.status, ms: r.ms, ok: r.ok === 1, error: r.error }));
  }

  private alerts(): AlertState[] {
    return (this.sql.exec("SELECT key, firing, since, summary, incident FROM uptime_alerts ORDER BY key").toArray() as { key: string; firing: number; since: string; summary: string; incident: number }[])
      .map((a) => ({ ...a, firing: a.firing === 1 }));
  }

  /** One round (the cron's): probe, store, evaluate, record the transitions, then send what waits. */
  async run(): Promise<{ probes: number; failed: number; notices: number; alerting_ok: boolean }> {
    const rows = await probeOnce(this.opts.fetch, this.now);
    for (const r of rows) this.sql.exec("INSERT INTO uptime_probes (at_ms, at, target, status, ms, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?)", Date.parse(r.at), r.at, r.target, r.status, r.ms, r.ok ? 1 : 0, r.error);
    const now = this.now();
    this.sql.exec("DELETE FROM uptime_probes WHERE at_ms < ?", now - KEEP_MS);
    const { next, notices } = transitions(this.alerts(), evaluate(this.rows(now - KEEP_MS), now), now);
    for (const a of next) this.sql.exec("INSERT INTO uptime_alerts (key, firing, since, summary, incident) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET firing = excluded.firing, since = excluded.since, summary = excluded.summary, incident = excluded.incident", a.key, a.firing ? 1 : 0, a.since, a.summary, a.incident);
    // The id is the key: a notice already recorded is never recorded (or sent) again.
    for (const n of notices) this.sql.exec("INSERT OR IGNORE INTO uptime_notices (id, key, kind, at, at_ms, headline, words) VALUES (?, ?, ?, ?, ?, ?, ?)", n.id, n.key, n.kind, n.at, Date.parse(n.at), n.subject, n.text);
    for (const id of this.seen()) if (!next.some((a) => a.firing && incidentId(a) === id)) this.sql.exec("DELETE FROM uptime_seen WHERE id = ?", id);
    // A reminder is only worth its own moment: one that was not taken is dropped at the next, and none waits for a channel.
    const again = this.alerting().ok ? repeatNotice(next, this.seen(), now) : null;
    this.sql.exec("UPDATE uptime_notices SET done = 2 WHERE done = 0 AND id LIKE ? AND id <> ?", `%${REPEAT_MARK}%`, again?.id ?? "");
    if (again) this.sql.exec("INSERT OR IGNORE INTO uptime_notices (id, key, kind, at, at_ms, headline, words) VALUES (?, ?, ?, ?, ?, ?, ?)", again.id, again.key, again.kind, again.at, now, again.subject, again.text);
    this.sql.exec("DELETE FROM uptime_notices WHERE at_ms < ?", now - KEEP_MS);
    const alerting = await this.sendPending(now);
    return { probes: rows.length, failed: rows.filter((r) => !r.ok).length, notices: notices.length, alerting_ok: alerting.ok };
  }

  /** Each notice not yet taken by every channel, to the channels that have not taken it. Nothing is sent while alerting is not ok. */
  private async sendPending(now: number): Promise<Alerting> {
    const alerting = this.alerting();
    const log = this.opts.log ?? ((l: string) => console.error(l));
    const pending = this.sql.exec("SELECT id, key, kind, at, at_ms, headline AS subject, words AS text, attempts, deliveries FROM uptime_notices WHERE done = 0 ORDER BY at_ms, id").toArray() as (Notice & { at_ms: number; attempts: number; deliveries: string })[];
    if (!alerting.ok) {
      // Fails closed and visibly: the notices wait, the log says why on every round, /status/uptime.json shows it.
      log(`uptime.alerting_off ${JSON.stringify({ problems: alerting.problems, waiting: pending.length })}`);
      return alerting;
    }
    for (const n of pending) {
      if (now - n.at_ms > NOTICE_TTL_MS || n.attempts >= MAX_ATTEMPTS) {
        this.sql.exec("UPDATE uptime_notices SET done = 2 WHERE id = ?", n.id);
        log(`uptime.notice_given_up ${JSON.stringify({ id: n.id, attempts: n.attempts })}`);
        continue;
      }
      const before = JSON.parse(n.deliveries) as Delivery[];
      const taken = new Set(before.filter((d) => d.ok).map((d) => d.channel));
      const results = await deliver(n, alerting.list.filter((c) => !taken.has(c.kind)), this.opts.fetch);
      const all = [...before.filter((d) => d.ok), ...results];
      const done = alerting.list.every((c) => all.some((d) => d.channel === c.kind && d.ok));
      this.sql.exec("UPDATE uptime_notices SET attempts = attempts + 1, done = ?, deliveries = ? WHERE id = ?", done ? 1 : 0, JSON.stringify(all), n.id);
      for (const d of results.filter((x) => !x.ok)) log(`uptime.delivery_failed ${JSON.stringify({ id: n.id, channel: d.channel, error: d.error })}`);
    }
    return alerting;
  }

  /** What /status/uptime.json shows: the probes, the objectives, the open alerts, the latest notices (subjects only). */
  status(): UptimeStatus {
    const now = this.now();
    const notices = (this.sql.exec("SELECT id, kind, at, headline AS subject, done, deliveries FROM uptime_notices WHERE id NOT LIKE ? ORDER BY at_ms DESC, id LIMIT 20", `%${REPEAT_MARK}%`).toArray() as { id: string; kind: "alert" | "recovery"; at: string; subject: string; done: number; deliveries: string }[])
      .map((n) => ({ id: n.id, kind: n.kind, at: n.at, subject: n.subject, delivered: n.done === 1, deliveries: JSON.parse(n.deliveries) as Delivery[] }));
    return uptimeStatus(this.rows(now - KEEP_MS), now, { from: "the kit11 Worker (Cloudflare cron, every 5 minutes)", alerting: this.alerting(), alerts: this.alerts(), notices });
  }
}
