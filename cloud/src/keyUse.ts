// The use of the keys that matter, counted, and told when it is unusual (P04-024, 25 Dec 2026):
//   approval  an approval key signed something the engine accepted (POST /v1/engine/proposals/{id}/approve): the passkey's
//             public credential id. Counted per key and hour, so the company sees how often each of its keys signs.
//   policy, agreement, callback, card, action (26 Dec 2026)   every other act a person's passkey signs: a policy change, an
//             agent's passport or who may prepare payments, a call-back's outcome, a card action, and an owner's act that ends
//             a hold or sets the own account. Counted once per ceremony that was accepted; a refused one is not.
//   sealing   a company's data key was opened with this cloud's sealing key (./tenantDek.ts). A key an isolate has open is
//             not opened again, so this counts openings, not reads.
//
// Unusual, by plain rules and no model (unusualUse):
//   asleep    a passkey signs that signed nothing of any kind for ASLEEP_DAYS;
//   burst     more in one hour than BURST[kind].floor and than BURST[kind].times the busiest hour of the 30 days before.
// A passkey's goes to every owner (./ownerNotice.ts: the security event, the signed webhook, the evidence sink outside
// Purser, the e-mail), once a day per key and reason; a sealing key's is an integrity alarm of the platform, once a day, and
// not the company's own: its Security page would call it a safeguard that failed, and the company can do nothing about it.
//
// It counts and tells; it never holds or approves a payment, and a count that fails is logged and stops nothing. What it
// cannot see: a copy of the key and of the database used elsewhere, and a writer of this database, who can change the
// counts; the notices that went out stay out.
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import { recordFinding } from "./securityLog.js";
import type { Sql } from "./store.js";

const DAY_MS = 86_400_000;
/** What a person's passkey signs. */
export type PasskeyUse = "approval" | "policy" | "agreement" | "callback" | "card" | "action";
export type KeyUseKind = PasskeyUse | "sealing";
export type Unusual = "asleep" | "burst";
export const ASLEEP_DAYS = 90;
export const BURST: Readonly<Record<KeyUseKind, { floor: number; times: number }>> = { approval: { floor: 10, times: 3 }, policy: { floor: 5, times: 3 }, agreement: { floor: 5, times: 3 }, callback: { floor: 15, times: 3 }, card: { floor: 10, times: 3 }, action: { floor: 15, times: 3 }, sealing: { floor: 60, times: 5 } };
/** The counts are kept this long: a year of use, and some. An approval key's last use is kept past it, or a key asleep for longer would look new. */
export const KEY_USE_KEEP_DAYS = 400;

/** Also in cloud/migrations/0156_key_kinds_and_places.sql and 0001_init.sql, for a database made before. */
const table = oncePerDb(["CREATE TABLE IF NOT EXISTS key_uses (tenant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('approval', 'policy', 'agreement', 'callback', 'card', 'action', 'sealing')), key_id TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), last_at TEXT NOT NULL, unusual TEXT, PRIMARY KEY (tenant_id, kind, key_id, hour))"]);
/** An hour, as rows name it: 2026-12-25T10. */
const hourOf = (d: Date) => d.toISOString().slice(0, 13);

/** Why this hour's use stands out from the key's own past, or null. */
export function unusualUse(kind: KeyUseKind, u: { thisHour: number; busiestBefore: number; lastBefore: string | null }, now: Date): Unusual | null {
  if (kind !== "sealing" && u.lastBefore !== null && now.getTime() - Date.parse(u.lastBefore) >= ASLEEP_DAYS * DAY_MS) return "asleep";
  const b = BURST[kind];
  return u.thisHour > b.floor && u.thisHour > b.times * u.busiestBefore ? "burst" : null;
}

/** Counts one use and says why it is unusual, once a day per key and reason; null otherwise. Throws when the database does. */
export async function countKeyUse(sql: Sql, tenantId: string, kind: KeyUseKind, keyId: string, now: Date): Promise<{ why: Unusual; this_hour: number; last_before: string | null } | null> {
  await table(sql);
  const at = [tenantId, kind, keyId], hour = hourOf(now), iso = now.toISOString();
  // A passkey is asleep when it signed nothing at all: a yearly policy change by a key that pays every day is no surprise.
  const lastBefore = (await sql.first<{ at: string | null }>("SELECT MAX(last_at) AS at FROM key_uses WHERE tenant_id = ? AND (kind = 'sealing') = (? = 'sealing') AND key_id = ?", at))?.at ?? null;
  await sql.run("INSERT INTO key_uses (tenant_id, kind, key_id, hour, n, last_at) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(tenant_id, kind, key_id, hour) DO UPDATE SET n = key_uses.n + 1, last_at = excluded.last_at", [...at, hour, iso]);
  const thisHour = (await sql.first<{ n: number }>("SELECT n FROM key_uses WHERE tenant_id = ? AND kind = ? AND key_id = ? AND hour = ?", [...at, hour]))?.n ?? 1;
  const busiest = thisHour > BURST[kind].floor
    ? (await sql.first<{ n: number | null }>("SELECT MAX(n) AS n FROM key_uses WHERE tenant_id = ? AND kind = ? AND key_id = ? AND hour < ? AND hour >= ?", [...at, hour, hourOf(new Date(now.getTime() - 30 * DAY_MS))]))?.n ?? 0 : 0;
  const why = unusualUse(kind, { thisHour, busiestBefore: busiest, lastBefore }, now);
  if (!why) return null;
  // One statement: of two uses at once, one tells.
  const first = (await sql.run("UPDATE key_uses SET unusual = ? WHERE tenant_id = ? AND kind = ? AND key_id = ? AND hour = ? AND unusual IS NULL AND NOT EXISTS (SELECT 1 FROM key_uses k WHERE k.tenant_id = ? AND k.kind = ? AND k.key_id = ? AND k.unusual = ? AND k.hour > ?)",
    [why, ...at, hour, ...at, why, hourOf(new Date(now.getTime() - DAY_MS))])).changes === 1;
  return first ? { why, this_hour: thisHour, last_before: lastBefore } : null;
}

const failed = (kind: KeyUseKind, tenantId: string, e: unknown) => logEvent("error", "key_use_not_counted", { tenant: tenantId, kind, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });

const SIGNED: Readonly<Record<PasskeyUse, string>> = { approval: "payments", policy: "changes of the rules", agreement: "agreements", callback: "call-backs", card: "card actions", action: "decisions on held bills" };
/** A person's passkey signed something that was taken: an approval above all, and since 26 Dec 2026 the rest. Never throws. */
export async function notePasskeyUse(sql: Sql, tenantId: string, kind: PasskeyUse, u: { keyId: string; person: string; ref: string }, now: Date, tell: (kind: string, detail: Record<string, string | null>) => Promise<void>): Promise<void> {
  if (kind === "approval") return noteApprovalKeyUse(sql, tenantId, { keyId: u.keyId, person: u.person, proposal: u.ref }, now, tell);
  try {
    const r = await countKeyUse(sql, tenantId, kind, u.keyId, now);
    if (r) await tell("passkey.unusual_use", { person: u.person, credential: u.keyId.slice(0, 12), about: u.ref.slice(0, 80),
      what: r.why === "asleep" ? `this passkey signed nothing for ${ASLEEP_DAYS} days or more, and signs now` : `this passkey signed ${r.this_hour} ${SIGNED[kind]} within the hour, far more than before`, last_before: r.last_before });
  } catch (e) { failed(kind, tenantId, e); }
}

/** An approval key signed and the engine took it. `tell` reaches every owner. Never throws: an approval is not held up by its count. */
export async function noteApprovalKeyUse(sql: Sql, tenantId: string, u: { keyId: string; person: string; proposal: string }, now: Date, tell: (kind: string, detail: Record<string, string | null>) => Promise<void>): Promise<void> {
  try {
    const r = await countKeyUse(sql, tenantId, "approval", u.keyId, now);
    if (!r) return;
    await tell("approval_key.unusual_use", { person: u.person, credential: u.keyId.slice(0, 12), proposal: u.proposal,
      what: r.why === "asleep" ? `this key signed nothing for ${ASLEEP_DAYS} days or more, and signs now` : `this key signed ${r.this_hour} times within the hour, far more than before`, last_before: r.last_before });
  } catch (e) { failed("approval", tenantId, e); }
}

let sealingOn = false;
/** Whether the openings of data keys are counted: on in the deployed Worker and engines (./sealingEnv.ts). */
export function useKeyUseLog(on: boolean): void { sealingOn = on; }

/** This cloud's sealing key opened a company's data key. Never throws. */
export async function noteSealingKeyUse(sql: Sql, tenantId: string, kekId: string, now: Date = new Date()): Promise<void> {
  if (!sealingOn) return;
  try {
    const r = await countKeyUse(sql, tenantId, "sealing", kekId, now);
    if (r) await recordFinding(sql, { tenant: "platform", what: "sealing_key_use_unusual", key: { company: tenantId, kek_id: kekId, day: now.toISOString().slice(0, 10) },
      event: { kind: "integrity.alarm", actor: "purser", detail: { what: "sealing_key_use_unusual", company: tenantId, kek_id: kekId, this_hour: r.this_hour } } }, now);
  } catch (e) { failed("sealing", tenantId, e); }
}

/** One company's keys and their use, for its signed-in owner (GET /v1/security/key-use): per key and day, newest first. */
export async function keyUseOf(sql: Sql, tenantId: string, now: Date, days = 90): Promise<{ kind: KeyUseKind; key_id: string; day: string; uses: number; last_at: string; unusual: string | null }[]> {
  await table(sql);
  return sql.all("SELECT kind, key_id, substr(hour, 1, 10) AS day, SUM(n) AS uses, MAX(last_at) AS last_at, MAX(unusual) AS unusual FROM key_uses WHERE tenant_id = ? AND hour >= ? GROUP BY kind, key_id, substr(hour, 1, 10) ORDER BY day DESC, kind, key_id LIMIT 2000",
    [tenantId, hourOf(new Date(now.getTime() - days * DAY_MS))]);
}

/** The daily job: counts past KEY_USE_KEEP_DAYS go, but the last of each passkey and kind. */
export async function pruneKeyUses(sql: Sql, now: Date): Promise<number> {
  await table(sql);
  return (await sql.run("DELETE FROM key_uses WHERE hour < ? AND NOT (kind <> 'sealing' AND hour = (SELECT MAX(k.hour) FROM key_uses k WHERE k.tenant_id = key_uses.tenant_id AND k.kind = key_uses.kind AND k.key_id = key_uses.key_id))", [hourOf(new Date(now.getTime() - KEY_USE_KEEP_DAYS * DAY_MS))])).changes;
}
