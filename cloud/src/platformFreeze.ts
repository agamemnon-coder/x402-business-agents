// The platform freeze (MEDIUM audit finding, 21 Dec 2026): one switch that stops every write of Purser Cloud and every
// call to the bank through kit11's gateways, for an incident on the platform itself. It may only stop: it approves,
// releases and pays nothing, and lifting it only lets each request meet its own checks again.
//
//   - Set and lifted by a platform admin, POST /v1/admin/freeze { on, reason }, with a fresh passkey step-up of that admin
//     (./adminPasskeys.ts ADMIN_PASSKEY_ROUTES), in production too; or by `npx tsx scripts/freeze.ts on|off`.
//   - While it stands, every request but a read (GET, HEAD, OPTIONS) answers 503 platform_frozen, except the sign-in
//     (/v1/auth/*) and the platform admin's own routes (/v1/admin/*), so the admin can sign in and lift it.
//   - kit11's gateways (worker/src/index.ts AwxGateway, AwxFx, AwxCards) refuse everything but a read while their own
//     PLATFORM_FREEZE is "on" (the script sets it), and this cloud's side of the gateway asks this switch before it sends.

import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const FREEZE_SCHEMA = "CREATE TABLE IF NOT EXISTS platform_freeze (id TEXT PRIMARY KEY CHECK (id = 'freeze'), on_since TEXT, by TEXT, reason TEXT, updated_at TEXT NOT NULL)";
export const FROZEN_CODE = "platform_frozen";
export const FROZEN_WORDS = "Purser Cloud is frozen by its operator for a platform incident: nothing is written, approved or paid until it is lifted; reading still works";

export interface FreezeState { on: boolean; since: string | null; by: string | null; reason: string | null }

const table = oncePerDb([FREEZE_SCHEMA]);

/** Whether the freeze stands. A table that cannot be read is not frozen (reads must keep working); the gateway's own switch still holds. */
export async function freezeState(sql: Sql): Promise<FreezeState> {
  try {
    await table(sql);
    const r = await sql.first<{ on_since: string | null; by: string | null; reason: string | null }>("SELECT on_since, by, reason FROM platform_freeze WHERE id = 'freeze'");
    return { on: !!r?.on_since, since: r?.on_since ?? null, by: r?.by ?? null, reason: r?.reason ?? null };
  } catch { return { on: false, since: null, by: null, reason: null }; }
}

/** Sets or lifts the freeze; answers the state it left. */
export async function setFreeze(sql: Sql, a: { on: boolean; by: string; reason: string; now: Date }): Promise<FreezeState> {
  await table(sql);
  const iso = a.now.toISOString();
  await sql.run("INSERT INTO platform_freeze (id, on_since, by, reason, updated_at) VALUES ('freeze', ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET on_since = excluded.on_since, by = excluded.by, reason = excluded.reason, updated_at = excluded.updated_at",
    [a.on ? iso : null, a.by.slice(0, 80), a.reason.slice(0, 300), iso]);
  return freezeState(sql);
}

/**
 * Whether a request passes a standing freeze: a read, the sign-in, the platform admin's own routes, or a trial's
 * "Delete now" (./try/pilotFive.ts; re-review, 21 Dec 2026): an erasure the visitor asked for moves no money and waits
 * for no incident.
 */
export function passesFreeze(method: string, path: string): boolean {
  return method === "GET" || method === "HEAD" || method === "OPTIONS" || path.startsWith("/v1/auth/") || path.startsWith("/v1/admin/") || (method === "POST" && path === "/v1/pilot/delete");
}
