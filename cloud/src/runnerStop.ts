// What a company's own runner last said of its stops (an outside reading, 24 Dec 2026). A company that runs Purser itself
// pulls the emergency stop there, and this Purser Cloud's engine for the same company never hears of it. The runner's
// health report comes with every sync (./monitor.ts receiveReport, only the runner sends one) and names a standing stop
// by its code; that is read here, no new channel. No report: no runner of its own, and the engine's word is all there is.

import { ALARM_PAUSE_MS } from "../../src/lib/alarmPauseCore.js";
import type { Sql } from "./store.js";

/** A runner that pays syncs within the hour (its account binding lasts no longer): older than this, its word is old. */
export const RUNNER_SILENT_MS = 60 * 60_000;

export type RunnerStop = "emergency_stop" | "person_stop" | "alarm_pause";
export interface RunnerWord { reported_at: string; stop: RunnerStop | null; silent: boolean }

/** The runner's last report, or null when none ever came. Throws when it cannot be read: the caller refuses. */
export async function runnerWord(sql: Sql, tenantId: string, now: Date): Promise<RunnerWord | null> {
  const row = await sql.first<{ at: string; alerts_json: string }>("SELECT at, alerts_json FROM runner_health WHERE tenant_id = ? AND id = 'latest'", [tenantId]);
  if (!row) return null;
  const codes = new Set((JSON.parse(row.alerts_json) as { code: string }[]).map((a) => a.code));
  const age = now.getTime() - Date.parse(row.at);
  const stop = codes.has("emergency_stop") ? "emergency_stop" : codes.has("person_stop") ? "person_stop"
    // A pause ends by itself: one reported longer ago than it can last is over.
    : codes.has("alarm_pause") && !(age > ALARM_PAUSE_MS) ? "alarm_pause" : null;
  return { reported_at: row.at, stop, silent: !(Math.abs(age) <= RUNNER_SILENT_MS) };
}

/** Said with a spend check's answer when the runner has been silent: a stop pulled there since is not known here. Null: it reported lately, or there is none. */
export async function stopUnknown(sql: Sql, tenantId: string, now: Date): Promise<string | null> {
  const w = await runnerWord(sql, tenantId, now).catch(() => undefined);
  if (w === undefined) return "whether the company's own Purser is stopped could not be read";
  return w?.silent ? `the company's own Purser last reported at ${w.reported_at}: an emergency stop pulled there since is not known here` : null;
}
