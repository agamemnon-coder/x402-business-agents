// What an owner took back, from a ledger's own records (P05-033): the laptops reported lost, their notary keys, and the withdrawn
// measurements. The engine in Purser Cloud answers it (src/engine/host.ts notaryTakenBack); ./trustList.ts signs and sends it.
import type { DB } from "../db/open.js";

/** A table that is not there yet holds nothing. Any other error is one: a list that silently leaves lines out is worse than none. */
const rows = <T>(db: DB, sql: string): T[] => { try { return db.prepare(sql).all() as T[]; } catch (e) { if (/no such table/i.test((e as Error).message)) return []; throw e; } };

export interface TakenBack { revocations: { key_id: string; kind: "notary" | "device"; device: string; company: string; revoked_at: string; report_sha256: string }[]; withdrawn: string[] }
/** What is withdrawn on this ledger now, in a fixed order: two calls that found the same say the same. */
export function takenBack(db: DB, company: string): TakenBack {
  const keys = rows<{ key_id: string; device: string; revoked_at: string; report_sha256: string }>(db, "SELECT key_id, device, revoked_at, report_sha256 FROM notary_key_revocations ORDER BY key_id");
  const devices = rows<{ device: string; revoked_at: string; report_sha256: string }>(db, "SELECT device, revoked_at, report_sha256 FROM notary_device_revocations ORDER BY device");
  return {
    revocations: [...devices.map((d) => ({ key_id: `device:${d.device}`, kind: "device" as const, ...d, company })), ...keys.map((k) => ({ ...k, kind: "notary" as const, company }))],
    withdrawn: rows<{ value: string }>(db, "SELECT value FROM notary_withdrawn_measurements ORDER BY value").map((r) => r.value),
  };
}

/** How many laptops this ledger knows: one that knows none cannot say what was taken back. */
export const laptopsEnrolled = (db: DB): number => rows<{ n: number }>(db, "SELECT COUNT(*) AS n FROM notary_device_policies")[0]?.n ?? 0;
