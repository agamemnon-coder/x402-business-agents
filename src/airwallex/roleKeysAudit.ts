// Which scoped Airwallex keys a runner holds, recorded in its audit log (controls A8, 5 Dec 2026: "not recorded
// whether the role keys are set"). At each start, once the role keys passed assertRoleKeys (./keyScopes.ts), the runner
// writes an airwallex.role_keys row naming, per role, whether it runs on its own scoped key, falls back to the general
// key, or has none; a row only when that differs from the last one recorded, so the log shows each change and when.
// Whether a variable is set is all that is read: never a key's value, its length or a hash of it.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ROLE_ENV, ROLES, type AirwallexRole } from "./keyScopes.js";

export const ROLE_KEYS_EVENT = "airwallex.role_keys";
export type RoleKeyState = "own scoped key" | "general key (fallback)" | "none";

const set = (v: string | undefined) => typeof v === "string" && v.trim().length > 0;

/** Each role's key as the environment has it, without reading any value beyond whether it is set. */
export function roleKeyStates(env: Record<string, string | undefined>): Record<AirwallexRole, RoleKeyState> {
  const general = set(env.AIRWALLEX_API_KEY);
  return Object.fromEntries(ROLES.map((r) => [r, set(env[ROLE_ENV[r]]) ? "own scoped key" : general ? "general key (fallback)" : "none"])) as Record<AirwallexRole, RoleKeyState>;
}

/** Records the roles' keys when they changed since the last record; answers whether a row was written. */
export function recordRoleKeys(db: DB, env: Record<string, string | undefined>, now = new Date()): boolean {
  const states = roleKeyStates(env);
  const last = db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq DESC LIMIT 1").get(ROLE_KEYS_EVENT) as { payload_json: string } | undefined;
  const payload = { roles: states, all_scoped: ROLES.every((r) => states[r] === "own scoped key"), origin: null };
  if (last) {
    const norm = (o: unknown) => JSON.stringify(Object.entries((o ?? {}) as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
    try { if (norm((JSON.parse(last.payload_json) as { roles?: unknown }).roles) === norm(states)) return false; } catch { /* recorded again below */ }
  }
  audit(db, "system", ROLE_KEYS_EVENT, null, payload, now);
  return true;
}
