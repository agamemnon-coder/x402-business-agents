// What an engine whose company key is not accepted (./companyKeyKept.ts) held before it opened: the stops, frozen payees
// and revoked keys of its ledger, which may be another company's. They stand in that engine, but they are not written to
// D1 under this company: they would be in its export, and the right engine, opening later, would stop on them. What a
// person does in the engine after it opened is this company's and is written. Once the key is accepted, all of it is.
//
// Which is which is kept in the engine's own ledger, by company, at the first open that is refused: a stop or a revoked
// key D1 refused is still a person's of this company when the engine opens again, and never one it held.
import type { DB } from "../../../src/db/open.js";

/** Why this engine's ledger may not be this company's, or null (./companyKeyKept.ts); a D1 that did not say is no null. */
export type OtherLedger = () => Promise<string | null>;
export interface HeldAtOpen { ids: Set<string>; otherLedger: OtherLedger }

const TABLE = "CREATE TABLE IF NOT EXISTS engine_refused_open (tenant_id TEXT NOT NULL, what TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (tenant_id, what))";
/** The ids held at the first refused open, by kind; and the stop a person asked for where one of those stood already (./stopsKept.ts). */
type What = "stops" | "keys" | "own_stop";

/** What this ledger noted for this company since it was refused, or null. */
export function refusedNote<T>(db: DB, tenantId: string, what: What): T | null {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'engine_refused_open'").get()) return null;
  const r = db.prepare("SELECT json FROM engine_refused_open WHERE tenant_id = ? AND what = ?").get(tenantId, what) as { json: string } | undefined;
  return r ? JSON.parse(r.json) as T : null;
}

export function noteRefused(db: DB, tenantId: string, what: What, value: unknown): void {
  db.exec(TABLE);
  db.prepare("INSERT INTO engine_refused_open (tenant_id, what, json) VALUES (?, ?, ?) ON CONFLICT(tenant_id, what) DO UPDATE SET json = excluded.json").run(tenantId, what, JSON.stringify(value));
}

/**
 * At the open: which of `ids`, what the ledger holds and D1 does not, are held back unless the key is accepted. The first
 * refused open notes them all, also when there are none; a later one holds back only those. An accepted one forgets the note.
 */
export async function heldAtOpen(a: { db: DB; tenantId: string; what: "stops" | "keys"; otherLedger: OtherLedger | null; ids: readonly string[] }): Promise<HeldAtOpen | null> {
  if (!a.otherLedger) return null;
  const first = refusedNote<string[]>(a.db, a.tenantId, a.what);
  if (!await a.otherLedger()) {
    if (first) a.db.prepare("DELETE FROM engine_refused_open WHERE tenant_id = ? AND what IN (?, ?)").run(a.tenantId, a.what, a.what === "stops" ? "own_stop" : a.what);
    return null;
  }
  if (!first) noteRefused(a.db, a.tenantId, a.what, a.ids);
  return { ids: new Set(first ? a.ids.filter((id) => first.includes(id)) : a.ids), otherLedger: a.otherLedger };
}

/** Which of these ids may be written to D1 now: all but the ones held back, and those too once the key is accepted. */
export async function writable(held: HeldAtOpen | null, ids: readonly string[]): Promise<Set<string>> {
  if (held && ids.some((id) => held.ids.has(id))) {
    if (await held.otherLedger()) return new Set(ids.filter((id) => !held.ids.has(id)));
    held.ids.clear();
  }
  return new Set(ids);
}
