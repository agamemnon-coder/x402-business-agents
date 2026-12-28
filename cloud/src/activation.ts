// Who hears about payments waits before it starts to (security review item 1, 30 Nov). A stolen session or key that adds
// its own alert target, signed webhook or chat hook would hear what the CFO approves; one that replaces the real target
// would also keep the CFO from hearing. So a new or changed target hears nothing for a while (24 hours unless the
// deployment says otherwise: ALERT_TARGET_DELAY_HOURS), every owner is told at once (cloud/src/app.ts), and a second
// owner, with their own fresh passkey assertion, may confirm it sooner. The owner who made the change cannot confirm it,
// and since 24 December neither can an account, a passkey, a role or a name that was not there a day before the change:
// it could be the same person's own (./deciders.ts noSecond, the rule of what one person makes less strict). Who made the
// change is held to the same day, so that turning the order round gives nobody a second self. Behind a change made with
// an API key stands the person who made that key.
//
// One row per pending target in target_activations: alert.<target id>, chat.<slack|teams>, webhook.main. No row is live:
// targets set before this change keep working, and a deployment with 0 hours writes none.
import { noSecond, type NoSecond } from "./deciders.js";
import type { Sql } from "./store.js";

/** A confirmation refused: nothing waits under that id (404), or the one who made the change asks (409). */
export class ActivationRefused extends Error {
  constructor(readonly status: 404 | 409, message: string, readonly code: NoSecond | null = null) { super(message); }
}

/** The deployed default: a new or changed target hears nothing for a day. */
export const TARGET_ACTIVATION_HOURS = 24;

export type ActivationId = `alert.${string}` | `chat.${"slack" | "teams"}` | "webhook.main" | "evidence.main";
export interface Pending { id: string; active_from: string; created_by: string; created_at: string }

/**
 * Starts the wait of a new or changed target, before the target itself is written (so it is never live in between).
 * Returns when it starts to hear, or null when it is live at once (0 hours).
 */
export async function startActivation(sql: Sql, tenantId: string, id: ActivationId, by: string, now: Date, hours: number): Promise<string | null> {
  if (!(hours > 0)) {
    await sql.run("DELETE FROM target_activations WHERE tenant_id = ? AND id = ?", [tenantId, id]);
    return null;
  }
  const from = new Date(now.getTime() + hours * 3_600_000).toISOString();
  await sql.run(`INSERT INTO target_activations (tenant_id, id, active_from, created_by, created_at, confirmed_by, confirmed_at) VALUES (?, ?, ?, ?, ?, NULL, NULL)
    ON CONFLICT(tenant_id, id) DO UPDATE SET active_from = excluded.active_from, created_by = excluded.created_by, created_at = excluded.created_at, confirmed_by = NULL, confirmed_at = NULL`, [tenantId, id, from, by, now.toISOString()]);
  return from;
}

/** The targets of the company still waiting, by id. */
export async function pendingActivations(sql: Sql, tenantId: string, now: Date): Promise<Pending[]> {
  return sql.all<Pending>("SELECT id, active_from, created_by, created_at FROM target_activations WHERE tenant_id = ? AND active_from > ? ORDER BY created_at, id", [tenantId, now.toISOString()]);
}

/** When a target starts to hear, if it has not yet: null when it is live. */
export async function pendingUntil(sql: Sql, tenantId: string, id: ActivationId, now: Date): Promise<string | null> {
  const r = await sql.first<{ active_from: string }>("SELECT active_from FROM target_activations WHERE tenant_id = ? AND id = ?", [tenantId, id]);
  return r && r.active_from > now.toISOString() ? r.active_from : null;
}

/** A target removed: its wait goes with it. */
export async function dropActivation(sql: Sql, tenantId: string, id: ActivationId): Promise<void> {
  await sql.run("DELETE FROM target_activations WHERE tenant_id = ? AND id = ?", [tenantId, id]);
}

const NOT_SECOND: Record<NoSecond, string> = {
  own_change: "you made this change, or an account with your name or a key without a person did: another owner confirms it, with their own passkey (or it starts to hear when its wait ends)",
  too_new: "whoever confirms this sooner decided here, with this same passkey and under this same name, for a day before the change; you did not yet. It starts to hear when its wait ends",
  asker_renamed: "whoever made this change got another name here less than a day before, or since. So nobody confirms it sooner: it starts to hear when its wait ends",
  asker_new: "whoever made this change, or the passkey they made it with, was here for less than a day. So nobody confirms it sooner: it starts to hear when its wait ends",
};

/** A second owner, with the passkey they just used, confirms a waiting target: it hears from now on. */
export async function confirmActivation(sql: Sql, tenantId: string, id: string, by: { person: string; passkey: string }, now: Date): Promise<{ confirmed: string; active_from: string }> {
  const r = await sql.first<{ created_by: string; created_at: string; active_from: string }>("SELECT created_by, created_at, active_from FROM target_activations WHERE tenant_id = ? AND id = ?", [tenantId, id]);
  if (!r || r.active_from <= now.toISOString()) throw new ActivationRefused(404, "nothing waits under this id: it is live already, or was removed");
  const why = await noSecond(sql, tenantId, { person: by.person, passkey: { id: by.passkey }, asker: r.created_by, then: [], asked: new Date(r.created_at) });
  if (why) throw new ActivationRefused(409, NOT_SECOND[why], why);
  const iso = now.toISOString();
  const done = await sql.run("UPDATE target_activations SET active_from = ?, confirmed_by = ?, confirmed_at = ? WHERE tenant_id = ? AND id = ? AND active_from = ? AND created_at = ?", [iso, by.person, iso, tenantId, id, r.active_from, r.created_at]);
  if (done.changes !== 1) throw new ActivationRefused(409, "the target changed meanwhile; look again");
  return { confirmed: id, active_from: iso };
}
