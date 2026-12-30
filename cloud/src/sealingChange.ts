// A planned change of this cloud's own sealing keys (P04-022, 25 Dec 2026; docs/security/key-management.md, "Changing the
// sealing key without its old value"): OAUTH_TOKEN_KEY, which wraps every company's data keys, and PURSER_DEK_PQ_KEY, their
// hybrid layer. A Worker secret cannot be read back, so a rotation that needs the old value as *_PREVIOUS cannot be done
// where nobody kept it. Here the next key is set beside the current one, and the Worker, which still has both, does the rest.
//
//   begin     the owner makes a key, keeps it offline, and sets it as <setting>_NEXT with its public id, made from that same
//             copy, as <setting>_NEXT_ID (npm run sealing-key). Any mismatch, and nothing changes (./sealed.ts plannedKeyring).
//   move      new data keys are wrapped under the next key at once; the daily job wraps the others again, REWRAP_PER_RUN a run,
//             each opened again and compared before it replaces the old wrapping (./tenantDek.ts), and moves what the old
//             key itself still seals. A key this database names and this cloud does not have stops the moving of data keys.
//   say       report, below: how much still needs the old key, and the day from which it may go. Only the count of what is
//             stored decides, made fresh each time; a database put back to before the change counts again.
//   end       the owner sets <setting> to the next key's value and takes the two _NEXT settings away.
//
// The old key is kept KEEP_DAYS after the last thing needed it: D1 can be put back to a moment that long ago, and what
// stood there then opens only with it. This says when; it never takes a key away.
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import { fieldKeys, SEALED_FIELDS } from "./sealedFields.js";
import { recordSecurityEvent } from "./securityLog.js";
import type { Sql } from "./store.js";
import { dekPqIds, foreignSealingKeys } from "./tenantDek.js";

/** How far back Cloudflare can put a D1 database (Time Travel). */
export const KEEP_DAYS = 30;
export type SealingSetting = "OAUTH_TOKEN_KEY" | "PURSER_DEK_PQ_KEY";

/** Also in cloud/migrations/0110_sealing_key_changes.sql and 0001_init.sql, for a database made before. */
const changes = oncePerDb(["CREATE TABLE IF NOT EXISTS sealing_key_changes (setting TEXT NOT NULL CHECK (setting IN ('OAUTH_TOKEN_KEY', 'PURSER_DEK_PQ_KEY')), to_id TEXT NOT NULL, from_id TEXT NOT NULL, began_at TEXT NOT NULL, moved INTEGER NOT NULL DEFAULT 0 CHECK (moved >= 0), free_since TEXT, PRIMARY KEY (setting, to_id, from_id))"]);

export interface SealingKeyReport {
  setting: SealingSetting;
  /** none: no next key is set. waiting: one is set and not used (why). stopped: it is used, and nothing moves (why). moving; then free: nothing stored needs the old key. */
  state: "none" | "waiting" | "stopped" | "moving" | "free";
  why: string | null;
  /** Public ids of the keys; they tell nothing of them. */
  now: string | null; old: string | null;
  /** What is stored now and opens only with the old key: companies' data keys, and values it sealed itself. */
  data_keys: number; values: number;
  began_at: string | null; moved: number;
  /** From this day the old key may go, when nothing needed it since; null while something does. */
  old_key_may_go: string | null;
  may_go_now: boolean;
}

const SELF_SEALED: readonly (readonly [string, string])[] = [
  ...Object.entries(SEALED_FIELDS), ["oauth_connections", "access_sealed"], ["oauth_connections", "refresh_sealed"],
  ["books_connections", "access_sealed"], ["books_connections", "refresh_sealed"], ["oauth_revocations", "token_sealed"], ["oauth_states", "verifier_sealed"],
];

/** Values the old key (`id`) sealed itself: v2 names its key, v1 does not and counts. One of a third key opens with neither and waits for nothing here. */
async function sealedByOld(sql: Sql, id: string): Promise<number> {
  let n = 0;
  for (const [table, col] of SELF_SEALED) {
    try {
      n += (await sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE substr(${col}, 1, 3) = 'v1.' OR (substr(${col}, 1, 3) = 'v2.' AND substr(${col}, 1, 12) = ?)`, [`v2.${id}.`]))?.n ?? 0;
    } catch (e) {
      // A table made on first use may not be there yet. Anything else is never counted as nothing: the report fails.
      if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  return n;
}

interface Pair { now: string | null; old: string | null; planned: boolean; refused: string | null }

/** The report for the platform operator, read from what is stored now (GET /v1/admin/sealing-keys). Changes nothing. */
export async function sealingKeyReport(sql: Sql, now: Date): Promise<SealingKeyReport[]> {
  await changes(sql);
  const keys = await fieldKeys().catch(() => null);
  const ring = keys?.ring ?? null;
  // A post-quantum key that does not read is said where it is needed (./tenantDek.ts).
  const pq = await dekPqIds().catch(() => null);
  const missing = ring ? await foreignSealingKeys(sql, ring).catch(() => ["not known"]) : [];
  const count = async (q: string, p: string) => (await sql.first<{ n: number }>(q, [p]))?.n ?? 0;
  const one = async (setting: SealingSetting, k: Pair, left: () => Promise<{ data_keys: number; values: number }>): Promise<SealingKeyReport> => {
    const r: SealingKeyReport = { setting, state: k.refused ? "waiting" : "none", why: k.refused, now: k.now, old: null, data_keys: 0, values: 0, began_at: null, moved: 0, old_key_may_go: null, may_go_now: false };
    if (!k.planned || !k.now || !k.old) return r;
    const n = await left();
    const row = await sql.first<{ began_at: string; moved: number; free_since: string | null }>("SELECT began_at, moved, free_since FROM sealing_key_changes WHERE setting = ? AND to_id = ? AND from_id = ?", [setting, k.now, k.old]);
    const free = !missing.length && n.data_keys + n.values === 0;
    // Only the daily job writes free_since, after a run that found nothing left: until then no day is given.
    const from = free && row?.free_since ? new Date(Date.parse(row.free_since) + KEEP_DAYS * 86_400_000).toISOString() : null;
    return { ...r, ...n, state: missing.length ? "stopped" : free ? "free" : "moving", old: k.old, began_at: row?.began_at ?? null, moved: row?.moved ?? 0,
      why: missing.length ? `the database names a sealing key this cloud does not have (${missing.join(", ")}): put that key back first, nothing moves until then` : null,
      old_key_may_go: from, may_go_now: from !== null && now.toISOString() >= from };
  };
  return [
    await one("OAUTH_TOKEN_KEY", { now: ring?.current.id ?? null, old: ring?.previous?.id ?? null, planned: ring?.planned === true, refused: keys?.refused ?? null }, async () => ({
      data_keys: await count("SELECT COUNT(*) AS n FROM tenant_deks WHERE kek_id = ?", ring!.previous!.id), values: await sealedByOld(sql, ring!.previous!.id) })),
    await one("PURSER_DEK_PQ_KEY", { now: pq?.current ?? null, old: pq?.previous ?? null, planned: pq?.planned === true, refused: pq?.refused ?? null }, async () => ({
      data_keys: await count("SELECT COUNT(*) AS n FROM tenant_deks WHERE substr(wrapped, 1, 12) = ?", `w2.${pq!.previous}.`), values: 0 })),
  ];
}

/**
 * The daily job's step after it moved what it could: how far each planned change is, kept and logged, with an event in
 * the platform's security log when one begins and when nothing needs the old key any more.
 */
export async function noteSealingChanges(sql: Sql, now: Date, moved: Record<SealingSetting, number>): Promise<SealingKeyReport[]> {
  const iso = now.toISOString();
  for (const r of await sealingKeyReport(sql, now)) {
    if (!r.now || !r.old) continue;
    const id = [r.setting, r.now, r.old];
    const began = (await sql.run("INSERT INTO sealing_key_changes (setting, to_id, from_id, began_at) VALUES (?, ?, ?, ?) ON CONFLICT(setting, to_id, from_id) DO NOTHING", [...id, iso])).changes === 1;
    // Needed again (a database put back, a row an older Worker wrote), or something still moved in this run: the days start over.
    if (r.state !== "free" || moved[r.setting] > 0) await sql.run("UPDATE sealing_key_changes SET free_since = NULL, moved = moved + ? WHERE setting = ? AND to_id = ? AND from_id = ?", [moved[r.setting], ...id]);
    const freed = r.state === "free" && (await sql.run("UPDATE sealing_key_changes SET free_since = ? WHERE setting = ? AND to_id = ? AND from_id = ? AND free_since IS NULL", [iso, ...id])).changes === 1;
    for (const what of [...(began ? ["sealing_key_change_began"] : []), ...(freed ? ["sealing_key_change_done"] : [])]) await recordSecurityEvent(sql, { kind: "admin.action", actor: "purser", detail: { what, setting: r.setting, to_id: r.now, from_id: r.old } }, now);
  }
  const said = (await sealingKeyReport(sql, now)).filter((r) => r.state !== "none");
  for (const r of said) logEvent(r.state === "stopped" || r.state === "waiting" ? "error" : "info", "sealing_key_change", { ...r });
  return said;
}
