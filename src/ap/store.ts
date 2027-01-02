// Payables: the ledger rows of supplier invoices (ap_invoices) and how they are read back. Every write to an invoice's
// status goes through setStatus, which records the change in the audit log.

import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn } from "../db/sealedColumns.js";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { CodedLine, EnforcedCoding } from "./coderCore.js";
import type { ApReading } from "./reading.js";
import { paidElsewhereAll, paidElsewhereOf } from "../policy/paidOutside.js";

// An invoice's states and what the checks find are plain data: defined with the checks' core (src/ap/checkerCore.ts).
import type { ApStatus, Finding } from "./checkerCore.js";
export type { ApStatus, Finding } from "./checkerCore.js";

interface Row {
  id: string; doc_sha256: string; doc_kind: string; classified_by: string; vendor: string; invoice_no: string; issue_date: string; due_date: string; currency: string;
  subtotal: string; tax: string; total: string; iban_last4: string; bic: string; reading_json: string; read_by: string;
  gl_account: string; gl_rule: string; cost_centre: string; status: ApStatus; findings_json: string; proposal_id: string | null;
  review_note: string | null; review_by: string | null;
  credit_accepted_at: string | null; credit_accepted_by: string | null;
  /** The invoice a credit note credits, by its number; only on one that names it. */
  credits_no?: string | null;
  /** In the books from before they waited for the supplier (src/ap/books.ts bookable); only on one that is. */
  booked_before?: number | null;
  received_at: string; updated_at: string; paid_at: string | null;
}

/** The Coder's enforced coding as ap_codings keeps it: each line also carries the description code read for it. */
export type StoredCoding = Omit<EnforcedCoding, "lines"> & { lines: (CodedLine & { description?: string; own_account?: string })[];
  /** A person changed the booking (src/ap/changeBooking.ts): who, when and why. */
  changed?: { by: string; at: string; reason: string };
  /** Code booked it as a person booked an earlier bill of this supplier (src/ap/coderAgent.ts personsBooking): which bill, who and when. */
  remembered?: { invoice_id: string; by: string; at: string } };

/** `coding`: the Coder's stored coding (src/ap/coderAgent.ts), only on an invoice that has one; the gl_ fields stay the engine's own default. */
/** `unopened`: its reading, or what a person corrected of it, is kept encrypted and does not open now. Asking for `reading` then throws DocUnopenable: it can be listed, read by its other columns and rejected, never checked, filed for payment or changed. A payment filed before goes by its own signed terms. */
export type ApInvoiceRow = Omit<Row, "reading_json" | "findings_json"> & { reading: ApReading; findings: Finding[]; coding?: StoredCoding; unopened?: true };

/** What people corrected of one invoice, or of all (src/ap/correct.ts), as stored. */
interface Fixed { invoice_id: string; n: number; before_json: string; after_json: string }
const fixes = (db: DB, id?: string): Fixed[] => {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_corrections'").get()) return [];
  const cols = "SELECT invoice_id, n, before_json, after_json FROM ap_corrections";
  return (id === undefined ? db.prepare(cols).all() : db.prepare(`${cols} WHERE invoice_id = ?`).all(id)) as Fixed[];
};

/** `elsewhere`: a person closed it as paid another way (its row says blocked; src/ap/paidElsewhere.ts), so that is how it reads. */
const shape = (db: DB, r: Row, coding: StoredCoding | null | undefined, fixed: readonly Fixed[], elsewhere: boolean): ApInvoiceRow => {
  const { reading_json, findings_json, ...rest } = r;
  // The months an invoice printed (ap_invoices.period, 19 Nov) are for the checks' history only (src/ap/checks.ts): the
  // row people and the API read is what it was.
  delete (rest as { period?: unknown }).period;
  delete (rest as { lines?: unknown }).lines;
  delete (rest as { own_issue_date?: unknown }).own_issue_date;
  if (!rest.credits_no) delete rest.credits_no;
  if (!rest.booked_before) delete rest.booked_before;
  const row = { ...rest, ...(elsewhere ? { status: "paid_elsewhere" as const } : {}), findings: JSON.parse(findings_json) as Finding[], ...(coding ? { coding } : {}) };
  let text: string;
  try {
    text = openColumn(db, "ap_invoices.reading_json", r.id, reading_json);
    // A correction that does not open holds this invoice as its reading would: it is what the CFO is shown beside the payment,
    // and the bill it was first read as. Only this one: the rest of the company's go on
    // (their checks read what is left of it: ./correct.ts remainsOf).
    for (const x of fixed) { openColumn(db, "ap_corrections.before_json", [x.invoice_id, x.n], x.before_json); openColumn(db, "ap_corrections.after_json", [x.invoice_id, x.n], x.after_json); }
  } catch (e) {
    if (!(e instanceof DocUnopenable)) throw e;
    // Not enumerable, so a copy of the row carries no reading instead of throwing: what uses one has to ask this row.
    return Object.defineProperty({ ...row, unopened: true as const }, "reading", { enumerable: false, get(): never { throw e; } }) as unknown as ApInvoiceRow;
  }
  return { ...row, reading: JSON.parse(text) as ApReading };
};

// A ledger opened without the schema's latest tables (read-only, by an older build) has no codings to read.
const hasCodings = (db: DB) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_codings'").get();
// 22 Dec 2026: a coding made before a person corrected what was read (src/ap/correct.ts) codes other amounts: it stays on
// record and is no longer this invoice's; the books take the engine's own default.
const stands = (db: DB) => (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_corrections'").get() ? " NOT EXISTS (SELECT 1 FROM ap_corrections x WHERE x.invoice_id = ap_codings.invoice_id AND x.at >= ap_codings.coded_at)" : " 1");
// 24 Dec 2026: the same for a booking a person changed (src/ap/changeBooking.ts), but only when the correction touched what
// it was made on: an amount, the currency, the supplier or the kind of document. A corrected number or date leaves it.
const changeStands = (db: DB) => (stands(db) === " 1" ? " 1" : " NOT EXISTS (SELECT 1 FROM ap_corrections x, json_each(x.changed_json) f WHERE x.invoice_id = ap_booking_changes.invoice_id AND x.at >= ap_booking_changes.changed_at AND f.value IN ('subtotal', 'tax', 'total', 'currency', 'vendor', 'credit_note'))");
const parsed = (json: string): StoredCoding | null => {
  try {
    const c = JSON.parse(json) as StoredCoding;
    return c && Array.isArray(c.lines) ? c : null;
  } catch {
    return null;
  }
};

/** Every booking a person changed, the newest last: it stands before the Coder's. */
interface Change { invoice_id: string; coding_json: string; changed_by: string; changed_at: string; reason: string }
const hasChanges = (db: DB) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_booking_changes'").get();
const changedCoding = (r: Change): StoredCoding | null => { const c = parsed(r.coding_json); return c && { ...c, changed: { by: r.changed_by, at: r.changed_at, reason: r.reason } }; };

/** The bookings a person changed that still stand, one per invoice, the newest change first. */
export function changedBookings(db: DB): { invoice_id: string; coding: StoredCoding }[] {
  if (!hasChanges(db)) return [];
  const rows = db.prepare(`SELECT * FROM ap_booking_changes WHERE id IN (SELECT MAX(id) FROM ap_booking_changes WHERE${changeStands(db)} GROUP BY invoice_id) ORDER BY id DESC`).all() as Change[];
  return rows.flatMap((r) => { const coding = changedCoding(r); return coding ? [{ invoice_id: r.invoice_id, coding }] : []; });
}

/** The coding an invoice is booked by, or null: the last one a person changed, else the one the Coder stored. */
export function storedCoding(db: DB, id: string): StoredCoding | null {
  const own = hasChanges(db) ? db.prepare(`SELECT * FROM ap_booking_changes WHERE invoice_id = ? AND${changeStands(db)} ORDER BY id DESC LIMIT 1`).get(id) as Change | undefined : undefined;
  return own ? changedCoding(own) : codersCoding(db, id);
}

/** The Coder's own coding of an invoice, whatever a person changed since, or null. */
export function codersCoding(db: DB, id: string): StoredCoding | null {
  if (!hasCodings(db)) return null;
  const r = db.prepare(`SELECT coding_json FROM ap_codings WHERE invoice_id = ? AND${stands(db)}`).get(id) as { coding_json: string } | undefined;
  return r ? parsed(r.coding_json) : null;
}

export function apInvoice(db: DB, id: string): ApInvoiceRow | null {
  const r = db.prepare("SELECT * FROM ap_invoices WHERE id = ?").get(id) as Row | undefined;
  return r ? shape(db, r, storedCoding(db, id), fixes(db, id), paidElsewhereOf(db, id) !== null) : null;
}

export function apInvoices(db: DB, filter: { status?: ApStatus } = {}): ApInvoiceRow[] {
  const elsewhere = paidElsewhereAll(db);
  const rows = filter.status
    ? db.prepare("SELECT * FROM ap_invoices WHERE status = ? ORDER BY received_at, id").all(filter.status === "paid_elsewhere" ? "blocked" : filter.status)
    : db.prepare("SELECT * FROM ap_invoices ORDER BY received_at, id").all();
  const codings = new Map((hasCodings(db) ? db.prepare(`SELECT invoice_id, coding_json FROM ap_codings WHERE${stands(db)}`).all() as { invoice_id: string; coding_json: string }[] : []).map((c) => [c.invoice_id, parsed(c.coding_json)]));
  for (const c of hasChanges(db) ? db.prepare(`SELECT * FROM ap_booking_changes WHERE${changeStands(db)} ORDER BY id`).all() as Change[] : []) codings.set(c.invoice_id, changedCoding(c));
  const fixed = new Map<string, Fixed[]>();
  for (const x of fixes(db)) fixed.set(x.invoice_id, [...(fixed.get(x.invoice_id) ?? []), x]);
  return (rows as Row[]).map((r) => shape(db, r, codings.get(r.id), fixed.get(r.id) ?? [], elsewhere.has(r.id))).filter((r) => !filter.status || r.status === filter.status);
}

/** The next free number. `held`: numbers given to documents still being read (src/engine/host.ts), which nobody else takes. */
export function nextApId(db: DB, held?: ReadonlySet<string>): string {
  let n = (db.prepare("SELECT COUNT(*) AS n FROM ap_invoices").get() as { n: number }).n;
  const taken = db.prepare("SELECT 1 FROM ap_invoices WHERE id = ?");
  for (;;) {
    const id = `AP-${String(++n).padStart(4, "0")}`;
    if (!held?.has(id) && !taken.get(id)) return id;
  }
}

/** Closes the new suppliers asked for from this invoice that no proposal was filed for. One that was filed is the CFO's. */
export function closeUnproposedAdds(db: DB, invoiceId: string, by: Actor, reason: string, now = new Date()): void {
  for (const add of db.prepare("SELECT add_id, vendor, status FROM payee_adds WHERE source = ? AND proposal_id IS NULL AND status IN ('REQUESTED', 'VERIFIED')").all(invoiceId) as { add_id: string; vendor: string; status: string }[]) {
    // Filed for the CFO by another process since the read: it stays.
    if (!db.prepare("UPDATE payee_adds SET status = 'CLOSED' WHERE add_id = ? AND proposal_id IS NULL AND status IN ('REQUESTED', 'VERIFIED')").run(add.add_id).changes) continue;
    audit(db, by, "payee.add_closed", add.add_id, { vendor: add.vendor, was: add.status.toLowerCase(), invoice_id: invoiceId, reason }, now);
  }
}

/** Whether a bill was ever in the ledger, and so perhaps in a file, or went to a bookkeeping package. */
const wasBooked = (db: DB, id: string): boolean => !!db.prepare("SELECT 1 FROM ap_sink_events WHERE invoice_id = ? AND event = 'accrual'").get(id)
  || !!db.prepare("SELECT 1 FROM ledger_entries WHERE source_key = ? OR source_key LIKE ?").get(`ap-accrual|${id}`, `ap-accrual|${id}@v%`);

/** Moves an invoice to a new status (with its findings, if they changed), and says so in the audit log. */
export function setStatus(db: DB, id: string, status: ApStatus, by: Actor, extra: { findings?: Finding[]; proposal_id?: string | null; paid_at?: string; reason?: string } = {}, now = new Date()): ApInvoiceRow {
  const before = apInvoice(db, id);
  if (!before) throw new Error(`no payables invoice ${id}`);
  // Closed by a person as paid another way: only opening it again changes it (src/ap/paidElsewhere.ts).
  if (before.status === "paid_elsewhere") throw new Error(`${id} was already paid another way: a person opens it again first`);
  db.transaction(() => {
    db.prepare("UPDATE ap_invoices SET status = ?, findings_json = COALESCE(?, findings_json), proposal_id = CASE WHEN ? THEN ? ELSE proposal_id END, paid_at = COALESCE(?, paid_at), updated_at = ? WHERE id = ?")
      .run(status, extra.findings ? JSON.stringify(extra.findings) : null, extra.proposal_id !== undefined ? 1 : 0, extra.proposal_id ?? null, extra.paid_at ?? null, now.toISOString(), id);
    // A bill that stood in the books, or was handed to a bookkeeping package, stays there when its supplier is to be accepted again: the debt is no less.
    if (status === "needs_vendor" && before.status !== "needs_vendor" && wasBooked(db, id)) db.prepare("UPDATE ap_invoices SET booked_before = 1 WHERE id = ?").run(id);
    // A new supplier asked for from it and not filed yet ends with it: the supplier may be asked for from its next invoice.
    if (status === "rejected" || status === "paid") closeUnproposedAdds(db, id, by, `the invoice it was asked for from is ${status}`, now);
    if (before.status !== status) audit(db, by, "ap.status", id, { from: before.status, to: status, ...(extra.reason ? { reason: extra.reason } : {}), ...(extra.proposal_id ? { proposal_id: extra.proposal_id } : {}) }, now);
  }).immediate();
  return apInvoice(db, id)!;
}
