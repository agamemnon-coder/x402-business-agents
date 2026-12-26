// P13-045 and P13-051: the reconciliation's exceptions queue and the daily close. Every difference the reconciliation
// finds (src/finance/reconcile.ts) becomes an exception, once (by its area and reference), until a person signs it off.
// A person takes it (its owner); ANOTHER person signs it off, with a note: the one who looked into it does not close
// it alone. A difference found again after its sign-off is a new exception. Nothing here changes money or the books:
// the queue records who owns what and who closed it, in the audit log as well. An exception nobody took for a day is a
// warning on /health (recon_exception_unowned). The daily close of a day holds only when a reconciliation ran that day
// and no exception from that day or before is open; it is recorded once (close.daily).
//
// Each has a day it must be dealt with (P25-027): one day where money may be wrong at the bank, three where the bank could
// not be asked or the difference is a card's or a fee's. In Purser Cloud the engine records them (src/engine/host.ts
// reconcile), a signed-in person takes one and another signs it off, told apart by their accounts and not by their names,
// and a day that passed raises one alarm.
//
// Where exactly one person can sign (the caller says so: ../../cloud/src/deciders.ts), nobody else could ever close one.
// That person then closes it alone, with their passkey over exactly this difference (differenceSha256), a day after they
// took it and after it last changed; the record says that one person closed it. With a second signer it takes two again.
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
/** The accounts behind the two names (Purser Cloud), when a passed day was told, when what it says last changed, and "1" when one person closed it. Added to a ledger from before. */
const LATER = ["owner_user", "resolved_user", "told_at", "changed_at", "closed_alone"] as const;
const ensure = (db: DB) => { db.exec(TABLE);
  const have = new Set((db.prepare("PRAGMA table_info(recon_exceptions)").all() as { name: string }[]).map((c) => c.name));
  for (const c of LATER) if (!have.has(c)) db.exec(`ALTER TABLE recon_exceptions ADD COLUMN ${c} TEXT`); db.exec("CREATE INDEX IF NOT EXISTS recon_exceptions_open ON recon_exceptions (status, area, ref)"); };

/** A day an exception nobody took may wait before /health warns. */
export const UNOWNED_AFTER_MS = 24 * 3_600_000;
const PERSON = /^[A-Za-z][A-Za-z0-9 ._@-]{0,79}$/;
const NOT_A_PERSON = new Set(["system", "claude", "treasury", "sourcing", "support", "checker", "payer", "controller", "books", "cli"]);
const person = (who: string, what: string) => {
  const w = who.trim();
  if (!PERSON.test(w) || NOT_A_PERSON.has(w.toLowerCase()) || w.toLowerCase().startsWith("ext:")) throw new ExceptionRefused(`${what} is a person's name, not ${JSON.stringify(who.slice(0, 40))}`);
  return w;
};

export interface ReconException { id: string; area: string; ref: string; ledger: string; outside: string; first_seen: string; last_seen: string; times_seen: number; status: "OPEN" | "RESOLVED"; owner: string | null; assigned_at: string | null; resolved_by: string | null; resolved_at: string | null; note: string | null; owner_user?: string | null; resolved_user?: string | null; told_at?: string | null; changed_at?: string | null; closed_alone?: string | null }

/** The bank did not answer: no difference yet, and it says nothing against one that was found before. */
const unread = (x: { outside: string }): boolean => /could not be (read|confirmed)/.test(x.outside);

export type Severity = "high" | "medium";
/** Money that may be wrong at the bank, or at the chain, comes first; a bank that could not be asked and a card's line after. */
export const severityOf = (x: { area: string; outside: string }): Severity =>
  (x.area === "airwallex transfer" || x.area === "metal") && !unread(x) ? "high" : "medium";
export const DUE_DAYS: Readonly<Record<Severity, number>> = { high: 1, medium: 3 };
export const dueAt = (x: { area: string; outside: string; first_seen: string }): string => new Date(Date.parse(x.first_seen) + DUE_DAYS[severityOf(x)] * 86_400_000).toISOString();

/**
 * How long after it was last found a signed-off difference is still the same one (Purser Cloud compares hourly): two
 * people said what it is, and it stays as it was. Gone for longer and back, or changed at all, it is a new exception.
 */
export const SAME_STANDING_MS = 3 * 3_600_000;

/** Records the differences of one reconciliation: an open exception per area and reference, counted when seen again. */
export function recordExceptions(db: DB, differences: readonly Difference[], now: Date, o: { standingMs?: number } = {}): void {
  ensure(db);
  const iso = now.toISOString();
  db.transaction(() => {
    for (const d of differences) {
      const open = db.prepare("SELECT id, ledger, outside FROM recon_exceptions WHERE status = 'OPEN' AND area = ? AND ref = ?").get(d.area, d.ref) as { id: string; ledger: string; outside: string } | undefined;
      // What the bank said stands while it does not answer.
      if (open && unread(d) && !unread(open)) { db.prepare("UPDATE recon_exceptions SET last_seen = ?, times_seen = times_seen + 1 WHERE id = ?").run(iso, open.id); continue; }
      if (open) { db.prepare("UPDATE recon_exceptions SET last_seen = ?, times_seen = times_seen + 1, ledger = ?, outside = ?, changed_at = CASE WHEN ledger = ? AND outside = ? THEN changed_at ELSE ? END WHERE id = ?").run(iso, d.ledger.slice(0, 300), d.outside.slice(0, 300), d.ledger.slice(0, 300), d.outside.slice(0, 300), iso, open.id); continue; }
      if (o.standingMs) {
        const stood = db.prepare("SELECT id FROM recon_exceptions WHERE status = 'RESOLVED' AND area = ? AND ref = ? AND ledger = ? AND outside = ? AND last_seen >= ? ORDER BY last_seen DESC LIMIT 1")
          .get(d.area, d.ref.slice(0, 120), d.ledger.slice(0, 300), d.outside.slice(0, 300), new Date(now.getTime() - o.standingMs).toISOString()) as { id: string } | undefined;
        if (stood) { db.prepare("UPDATE recon_exceptions SET last_seen = ?, times_seen = times_seen + 1 WHERE id = ?").run(iso, stood.id); continue; }
      }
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

/**
 * The payouts the bank answered for now, and says the same of: one that waited only because it had not answered is over, and
 * no person is asked about it. A difference that was found is never closed here, whatever the bank says later.
 */
export function closeAnswered(db: DB, area: string, same: readonly string[], now: Date): void {
  const refs = new Set(same);
  for (const x of openExceptions(db)) {
    if (x.area !== area || !refs.has(x.ref) || !unread(x)) continue;
    const note = "the bank answered and says the same";
    db.prepare("UPDATE recon_exceptions SET status = 'RESOLVED', resolved_by = 'purser', resolved_at = ?, note = ? WHERE id = ? AND status = 'OPEN'").run(now.toISOString(), note, x.id);
    audit(db, "system", "recon.exception_resolved", x.id, { by: "purser", owner: x.owner, note }, now);
  }
}

/** A person takes the exception (or gives it to another person). `user`: the signed-in account, which takes it for itself. */
export function assignException(db: DB, id: string, a: { owner: string; by: string; user?: string }, now: Date): void {
  getOpen(db, id);
  const owner = a.user ? a.owner.trim().slice(0, 80) : person(a.owner, "the owner"), by = a.user ? owner : person(a.by, "who assigns it");
  db.prepare("UPDATE recon_exceptions SET owner = ?, owner_user = ?, assigned_at = ? WHERE id = ? AND status = 'OPEN'").run(owner, a.user ?? null, now.toISOString(), id);
  audit(db, "human", "recon.exception_assigned", id, { owner, by, ...(a.user ? { user: a.user } : {}) }, now);
}

/** How long the only person who can sign waits before closing one alone. */
export const ALONE_WAIT_MS = 24 * 3_600_000;
/** What that person's passkey is about: this difference, as it stands. The page makes the same from the row it shows (cloud/src/consoleRecon.ts rxSha). */
export const differenceSha256 = (x: { id: string; area: string; ref: string; ledger: string; outside: string }): string =>
  createHash("sha256").update(`purser/difference/v1\n${JSON.stringify([x.id, x.area, x.ref, x.ledger, x.outside])}`).digest("hex");
/** From when who took it may close it alone, or null: nobody took it with an account. */
export const aloneFrom = (x: ReconException): string | null =>
  x.owner_user && x.assigned_at ? new Date(Math.max(Date.parse(x.assigned_at), Date.parse(x.changed_at ?? x.assigned_at)) + ALONE_WAIT_MS).toISOString() : null;

/**
 * The only person who can sign closes the difference they took, a day later, over exactly what it says (`sha256`). The
 * caller has checked that nobody else can sign and that the passkey signed this hash; the rest is refused here.
 */
export function resolveAlone(db: DB, id: string, a: { by: string; user: string; note: string; sha256: string }, now: Date): void {
  const x = getOpen(db, id), note = a.note.trim().slice(0, 500), from = aloneFrom(x), by = a.by.trim().slice(0, 80);
  if (note.length < 3) throw new ExceptionRefused("a sign-off needs a note: what it was and what was done");
  if (x.owner_user !== a.user || !from) throw new ExceptionRefused("you take it first, and close it 24 hours later");
  if (differenceSha256(x) !== a.sha256) throw new ExceptionRefused("this difference changed since you looked: look at it again");
  if (now.toISOString() < from) throw new ExceptionRefused(`you are the only one who can sign here: you can close it 24 hours after you took it or it changed, from ${from}`);
  db.prepare("UPDATE recon_exceptions SET status = 'RESOLVED', resolved_by = ?, resolved_user = ?, resolved_at = ?, note = ?, closed_alone = '1' WHERE id = ? AND status = 'OPEN'").run(by, a.user, now.toISOString(), note, id);
  audit(db, "human", "recon.exception_resolved", id, { by, owner: x.owner, note, user: a.user, people: 1, difference_sha256: a.sha256 }, now);
}

/** Another person than its owner signs the exception off, with a note saying what it was and what was done. */
export function resolveException(db: DB, id: string, a: { by: string; note: string; user?: string }, now: Date): void {
  const x = getOpen(db, id);
  const by = a.user ? a.by.trim().slice(0, 80) : person(a.by, "who signs it off");
  const note = a.note.trim();
  if (note.length < 3) throw new ExceptionRefused("a sign-off needs a note: what it was and what was done");
  if (!x.owner) throw new ExceptionRefused("a person takes it first (its owner); another person signs it off");
  if (a.user && x.owner_user ? x.owner_user === a.user : x.owner.toLowerCase() === by.toLowerCase()) throw new ExceptionRefused(`${by} owns this exception: another person signs it off`);
  db.prepare("UPDATE recon_exceptions SET status = 'RESOLVED', resolved_by = ?, resolved_user = ?, resolved_at = ?, note = ? WHERE id = ? AND status = 'OPEN'").run(by, a.user ?? null, now.toISOString(), note.slice(0, 500), id);
  audit(db, "human", "recon.exception_resolved", id, { by, owner: x.owner, note: note.slice(0, 500), ...(a.user ? { user: a.user } : {}) }, now);
}

/** The open ones whose day has passed and of which nobody was told yet; `told` records that somebody was, so each is told once. */
export function overdueExceptions(db: DB, now: Date, told: readonly string[] = []): ReconException[] {
  ensure(db);
  for (const id of told) db.prepare("UPDATE recon_exceptions SET told_at = ? WHERE id = ? AND told_at IS NULL").run(now.toISOString(), id);
  return openExceptions(db).filter((x) => !x.told_at && dueAt(x) <= now.toISOString());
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
