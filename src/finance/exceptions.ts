// P13-045 and P13-051: the reconciliation's exceptions queue and the daily close. Every difference the reconciliation
// finds (src/finance/reconcile.ts) becomes an exception, once (by its area and reference), until a person signs it off.
// A person takes it (its owner); ANOTHER person signs it off, with a note: the one who looked into it does not close
// it alone. A difference found again after its sign-off is a new exception. Nothing here changes money or the books:
// the queue records who owns what and who closed it, in the audit log as well. An exception nobody took for a day is a
// warning on /health (recon_exception_unowned). The daily close of a day holds only when a reconciliation ran that day
// and no exception from that day or before is open; it is recorded once (close.daily).
import { createHash } from "node:crypto";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { Difference } from "./reconcileTransfers.js";

export class ExceptionRefused extends Error {}

const TABLE = `CREATE TABLE IF NOT EXISTS recon_exceptions (
  id TEXT PRIMARY KEY, area TEXT NOT NULL, ref TEXT NOT NULL, ledger TEXT NOT NULL, outside TEXT NOT NULL,
  first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, times_seen INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'RESOLVED')), owner TEXT, assigned_at TEXT,
  resolved_by TEXT, resolved_at TEXT, note TEXT)`;
const ensure = (db: DB) => { db.exec(TABLE); db.exec("CREATE INDEX IF NOT EXISTS recon_exceptions_open ON recon_exceptions (status, area, ref)"); };

/** A day an exception nobody took may wait before /health warns. */
export const UNOWNED_AFTER_MS = 24 * 3_600_000;
const PERSON = /^[A-Za-z][A-Za-z0-9 ._@-]{0,79}$/;
const NOT_A_PERSON = new Set(["system", "claude", "treasury", "sourcing", "support", "checker", "payer", "controller", "books", "cli"]);
const person = (who: string, what: string) => {
  const w = who.trim();
  if (!PERSON.test(w) || NOT_A_PERSON.has(w.toLowerCase()) || w.toLowerCase().startsWith("ext:")) throw new ExceptionRefused(`${what} is a person's name, not ${JSON.stringify(who.slice(0, 40))}`);
  return w;
};

export interface ReconException { id: string; area: string; ref: string; ledger: string; outside: string; first_seen: string; last_seen: string; times_seen: number; status: "OPEN" | "RESOLVED"; owner: string | null; assigned_at: string | null; resolved_by: string | null; resolved_at: string | null; note: string | null }

/** Records the differences of one reconciliation: an open exception per area and reference, counted when seen again. */
export function recordExceptions(db: DB, differences: readonly Difference[], now: Date): void {
  ensure(db);
  const iso = now.toISOString();
  db.transaction(() => {
    for (const d of differences) {
      const open = db.prepare("SELECT id FROM recon_exceptions WHERE status = 'OPEN' AND area = ? AND ref = ?").get(d.area, d.ref) as { id: string } | undefined;
      if (open) { db.prepare("UPDATE recon_exceptions SET last_seen = ?, times_seen = times_seen + 1, ledger = ?, outside = ? WHERE id = ?").run(iso, d.ledger.slice(0, 300), d.outside.slice(0, 300), open.id); continue; }
      const id = `rx_${createHash("sha256").update(`${d.area}|${d.ref}|${iso}`).digest("hex").slice(0, 16)}`;
      db.prepare("INSERT OR IGNORE INTO recon_exceptions (id, area, ref, ledger, outside, first_seen, last_seen, times_seen, status) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'OPEN')")
        .run(id, d.area, d.ref.slice(0, 120), d.ledger.slice(0, 300), d.outside.slice(0, 300), iso, iso);
      audit(db, "system", "recon.exception_opened", id, { area: d.area, ref: d.ref.slice(0, 120) }, now);
    }
  })();
}

export function openExceptions(db: DB): ReconException[] {
  ensure(db);
  return db.prepare("SELECT * FROM recon_exceptions WHERE status = 'OPEN' ORDER BY first_seen, id").all() as ReconException[];
}

const getOpen = (db: DB, id: string): ReconException => {
  ensure(db);
  const x = db.prepare("SELECT * FROM recon_exceptions WHERE id = ?").get(id) as ReconException | undefined;
  if (!x) throw new ExceptionRefused(`no exception ${id}`);
  if (x.status !== "OPEN") throw new ExceptionRefused(`exception ${id} is not open`);
  return x;
};

/** A person takes the exception (or gives it to another person). */
export function assignException(db: DB, id: string, a: { owner: string; by: string }, now: Date): void {
  getOpen(db, id);
  const owner = person(a.owner, "the owner"), by = person(a.by, "who assigns it");
  db.prepare("UPDATE recon_exceptions SET owner = ?, assigned_at = ? WHERE id = ? AND status = 'OPEN'").run(owner, now.toISOString(), id);
  audit(db, "human", "recon.exception_assigned", id, { owner, by }, now);
}

/** Another person than its owner signs the exception off, with a note saying what it was and what was done. */
export function resolveException(db: DB, id: string, a: { by: string; note: string }, now: Date): void {
  const x = getOpen(db, id);
  const by = person(a.by, "who signs it off");
  const note = a.note.trim();
  if (note.length < 3) throw new ExceptionRefused("a sign-off needs a note: what it was and what was done");
  if (!x.owner) throw new ExceptionRefused("a person takes it first (its owner); another person signs it off");
  if (x.owner.toLowerCase() === by.toLowerCase()) throw new ExceptionRefused(`${by} owns this exception: another person signs it off`);
  db.prepare("UPDATE recon_exceptions SET status = 'RESOLVED', resolved_by = ?, resolved_at = ?, note = ? WHERE id = ? AND status = 'OPEN'").run(by, now.toISOString(), note.slice(0, 500), id);
  audit(db, "human", "recon.exception_resolved", id, { by, owner: x.owner, note: note.slice(0, 500) }, now);
}

/** Exceptions open longer than a day with no owner (src/ops/health.ts: recon_exception_unowned). */
export function unownedExceptions(db: DB, now: Date): ReconException[] {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'recon_exceptions'").get()) return [];
  const before = new Date(now.getTime() - UNOWNED_AFTER_MS).toISOString();
  return db.prepare("SELECT * FROM recon_exceptions WHERE status = 'OPEN' AND owner IS NULL AND first_seen <= ? ORDER BY first_seen").all(before) as ReconException[];
}

/** P13-051: closes one UTC day (YYYY-MM-DD) once, when it is over, was reconciled and has nothing open. */
export function closeDay(db: DB, day: string, byWho: string, now: Date): { day: string; by: string; reconciliations: number; resolved: number } {
  ensure(db);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw new ExceptionRefused("a day is YYYY-MM-DD");
  const by = person(byWho, "who closes the day");
  const from = `${day}T00:00:00.000Z`, to = new Date(Date.parse(from) + 86_400_000).toISOString();
  if (now.toISOString() < to) throw new ExceptionRefused(`${day} is not over yet (UTC)`);
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'close.daily' AND subject = ?").get(day)) throw new ExceptionRefused(`${day} is already closed`);
  const runs = (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'reconcile.done' AND ts >= ? AND ts < ?").get(from, to) as { n: number }).n;
  if (runs === 0) throw new ExceptionRefused(`no reconciliation ran on ${day}: it cannot be closed`);
  const open = (db.prepare("SELECT COUNT(*) AS n FROM recon_exceptions WHERE status = 'OPEN' AND first_seen < ?").get(to) as { n: number }).n;
  if (open > 0) throw new ExceptionRefused(`${open} exception(s) still open from ${day} or before: each is signed off first`);
  const resolved = (db.prepare("SELECT COUNT(*) AS n FROM recon_exceptions WHERE status = 'RESOLVED' AND first_seen >= ? AND first_seen < ?").get(from, to) as { n: number }).n;
  audit(db, "human", "close.daily", day, { by, reconciliations: runs, resolved }, now);
  return { day, by, reconciliations: runs, resolved };
}
