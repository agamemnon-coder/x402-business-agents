// What the company's own ledger knows for two of the fraud checks (./fraudChecks.ts): the credit notes that name a bill, and
// the call-backs in which another supplier said an account is not theirs. Read only; no column and no table of its own.
//
// A credit note that named a bill keeps naming it: also once a person refused the note, took it out of the books or
// corrected it. Only an owner's passkey over that very reason ends it for the bill (./holdClearance.ts). Two do not count: a
// note that was blocked from the day it came in as something worse than a copy or a wrong sum (a suspected fraud), and one the
// sandbox's reset archived. A second copy adds nothing to the first, but only where that first one counts itself.

import { accountMark } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { creditStands } from "../lib/creditNote.js";
import { invoiceKeyLoose, sameInvoiceNo } from "../lib/invoiceKey.js";
import { sameName } from "../policy/fraudCore.js";
import { creditedFinding, creditHead } from "./creditFinding.js";
import type { FraudFacts } from "./fraudChecks.js";
import type { ApReading } from "./reading.js";
import type { ApInvoiceRow, Finding } from "./store.js";

/** What tells which bill a document is, or which one it names. */
interface Said { doc_kind: string; vendor: string; invoice_no: string; currency: string; total: string; credits_no: string | null }
type Row = Said & { id: string; status: string; findings_json: string };
const COLUMNS = "id, doc_kind, status, vendor, invoice_no, currency, total, credits_no, findings_json";
type Names = Pick<Said, "vendor" | "invoice_no" | "currency">;

interface Logged { ts: string; actor: string; event: string; p: { status?: string; to?: string; reason?: string; fields?: { field?: string; from?: string }[] } }
const log = (db: DB, id: string): Logged[] =>
  (db.prepare("SELECT ts, actor, event, payload_json FROM audit_log WHERE subject = ? AND event IN ('ap.received', 'ap.status', 'ap.corrected') ORDER BY seq").all(id) as { ts: string; actor: string; event: string; payload_json: string }[])
    .map(({ payload_json, ...x }) => ({ ...x, p: JSON.parse(payload_json) as Logged["p"] }));

/** The documents a person corrected: only those have more than one version. */
const corrected = (db: DB): Set<string> => new Set((db.prepare("SELECT DISTINCT subject FROM audit_log WHERE event = 'ap.corrected'").all() as { subject: string }[]).map((x) => x.subject));

/**
 * A document as it stands and as it stood before each correction, the latest first. From the audit log, which has every
 * corrected field as it was (src/ap/correct.ts): so it answers too while the corrections themselves do not open.
 */
function versions(now: Said, rows: readonly Logged[]): Said[] {
  const out = [now];
  for (const r of rows.filter((x) => x.event === "ap.corrected").reverse()) {
    const was = { ...out.at(-1)! };
    for (const { field, from } of r.p.fields ?? []) {
      if (typeof from !== "string") continue;
      if (field === "vendor" || field === "invoice_no" || field === "currency" || field === "total") was[field] = from;
      else if (field === "credits_invoice_no") was.credits_no = from || null;
      else if (field === "credit_note") was.doc_kind = from ? "credit_note" : "invoice";
    }
    out.push(was);
  }
  return out;
}

/** The sandbox's reset put it aside with every other unpaid document (src/engine/host.ts sandboxReset): nobody refused it. */
const archived = (rows: readonly Logged[]): boolean => {
  const last = rows.filter((x) => x.event === "ap.status").at(-1);
  return last?.actor === "system" && last.p.to === "rejected" && /^sandbox reset by /.test(last.p.reason ?? "");
};
/**
 * Whether a credit note counts for the bill it names: it stands (creditStands, the rule by which one is accepted and booked:
 * a test company's block for a real bank account is no reason against it), or it stood before a person refused it or a
 * check blocked it.
 */
const counts = (n: Pick<Row, "status" | "findings_json">, rows: readonly Logged[]): boolean => {
  const findings = JSON.parse(n.findings_json) as Finding[];
  // A refused one is asked as it was when it was refused: what the checks had found on it stays with it.
  const stood = creditStands({ doc_kind: "credit_note", status: n.status === "rejected" ? "blocked" : n.status, findings });
  return (n.status !== "rejected" && stood) || (!archived(rows) && (stood || rows.some((x) => { const at = x.event === "ap.received" ? x.p.status : x.event === "ap.status" ? x.p.to : undefined; return !!at && at !== "blocked" && at !== "rejected"; })));
};

const names = (n: Said, bill: Names): boolean =>
  n.doc_kind === "credit_note" && !!n.credits_no && !!n.vendor && n.currency === bill.currency && sameInvoiceNo(n.credits_no, bill.invoice_no) && sameName(n.vendor, bill.vendor);

/** Which of two documents came first, by their ids: AP-9999 before AP-10000. */
const before = (a: string, b: string): boolean => a.length < b.length || (a.length === b.length && a < b);

/** What a credit note may be blocked for and still say that its bill was credited: its number is on file, or its amounts do not add up. */
const STILL_SAYS = new Set(["duplicate", "sum_mismatch"]);

/**
 * A credit note blocked for its number or its sums alone still says something of the bill it names. Only a second copy adds
 * nothing: the paper that has its number names that same bill, came first, and counts for it itself. Asked of that one in the
 * same way, always of an earlier one, so of all that carry a number at least one counts.
 */
function blockedCounts(db: DB, n: Row, rows: readonly Logged[], bill: Names): boolean {
  const blocks = (JSON.parse(n.findings_json) as Finding[]).filter((f) => f.level === "block" && f.code !== "sandbox_real_iban");
  if ((n.status !== "blocked" && n.status !== "rejected") || archived(rows) || !blocks.length || !blocks.every((f) => STILL_SAYS.has(f.code))) return false;
  return !blocks.some((f) => {
    const o = f.code === "duplicate" && f.of && before(f.of, n.id) ? db.prepare(`SELECT ${COLUMNS} FROM ap_invoices WHERE id = ?`).get(f.of) as Row | undefined : undefined;
    if (!o) return false;
    const its = log(db, o.id);
    return versions(o, its).some((v) => names(v, bill)) && (counts(o, its) || blockedCounts(db, o, its, bill));
  });
}

/** The credit notes that name this bill or named it before they were corrected, each with its amount as it named the bill last. */
function creditsOf(db: DB, bill: Names, selfId: string | null): { id: string; currency: string; total: string }[] {
  if (!bill.vendor || !bill.invoice_no) return [];
  const fixed = corrected(db);
  return (db.prepare(`SELECT ${COLUMNS} FROM ap_invoices WHERE doc_kind = 'credit_note' ORDER BY received_at, id`).all() as Row[]).flatMap((n) => {
    if (n.id === selfId || !(names(n, bill) || fixed.has(n.id))) return [];
    const rows = log(db, n.id), said = versions(n, rows).find((v) => names(v, bill));
    return said && (counts(n, rows) || blockedCounts(db, n, rows, bill)) ? [{ id: n.id, currency: said.currency, total: said.total }] : [];
  });
}

/** The credit notes and denials that are about this bill. `selfId`: its own id, once it has one. */
export function fraudFacts(db: DB, r: ApReading, accountSha256: string | null, selfId: string | null): FraudFacts {
  // The call-back's tables come with the first call-back (src/policy/callbackVerify.ts ensureCallbackTables).
  const called = accountSha256 && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'callback_tasks'").get()
    ? db.prepare("SELECT task_id, vendor FROM callback_tasks WHERE account_sha256 = ? AND status = 'FAILED' AND outcome = 'DENIED_BY_SUPPLIER' ORDER BY opened_at, task_id").all(accountMark(db, accountSha256)) as { task_id: string; vendor: string }[]
    : [];
  return {
    credits: creditsOf(db, r, selfId),
    denials: called.filter((t) => !sameName(t.vendor, r.vendor)).map((t) => ({ task: t.task_id, supplier: t.vendor })),
  };
}

/** The bills not yet filed for payment that a credit note names, or named before a correction: they are checked again when it comes in or changes. None for a note that does not count. */
export function creditedBills(db: DB, note: Pick<ApInvoiceRow, "id">): string[] {
  const n = db.prepare(`SELECT ${COLUMNS} FROM ap_invoices WHERE id = ?`).get(note.id) as Row | undefined;
  if (n?.doc_kind !== "credit_note") return [];
  const rows = log(db, n.id), said = versions(n, rows).filter((v) => !!v.credits_no);
  const stood = counts(n, rows);
  if (!said.length) return [];
  const fixed = corrected(db);
  return (db.prepare(`SELECT ${COLUMNS} FROM ap_invoices WHERE doc_kind = 'invoice' AND status IN ('ready', 'needs_review', 'needs_vendor') ORDER BY received_at, id`).all() as Row[])
    // A bill under a corrected number is still the one it was first read as (src/ap/correct.ts STAYS).
    .filter((b) => b.id !== n.id && (fixed.has(b.id) ? versions(b, log(db, b.id)) : [b]).some((v) => said.some((x) => names(x, v)) && (stood || blockedCounts(db, n, rows, v)))).map((b) => b.id);
}

/**
 * What every credit note that counts for this bill says of it, in the words the checks give it: the bill as it stands and as
 * it stood before each correction. From the rows and the audit log alone, so it answers while a document does not open.
 */
export function creditFindings(db: DB, billId: string): Finding[] {
  const b = db.prepare(`SELECT ${COLUMNS} FROM ap_invoices WHERE id = ?`).get(billId) as Row | undefined;
  if (b?.doc_kind !== "invoice") return [];
  const all = versions(b, log(db, b.id)), first = all.at(-1)!, out: Finding[] = [];
  for (const v of [b, first, ...all]) for (const n of creditsOf(db, v, b.id)) {
    if (out.some((f) => f.of === n.id)) continue;
    const read = v === first && v !== b, f = creditedFinding(n, read ? first : b);
    out.push(read ? { ...f, detail: `as it was first read: ${f.detail}` } : f);
  }
  return out;
}

/** Those no owner carried on with: their passkey was about that note and its amount (./holdClearance.ts). */
export const openCredits = (db: DB, bill: Pick<ApInvoiceRow, "id" | "findings">): Finding[] =>
  creditFindings(db, bill.id).filter((f) => !bill.findings.some((x) => x.code === f.code && x.of === f.of && !!x.cleared && creditHead(x.detail) === creditHead(f.detail)));

/** The findings with these credit notes among them, each once and as a hold. */
export const withCredits = (findings: readonly Finding[], open: readonly Finding[]): Finding[] => [...findings.filter((f) => !open.some((x) => x.code === f.code && x.of === f.of)), ...open];

/**
 * The credit notes that held this bill before and are not among what the checks found now: a bill corrected twice, a note
 * that was read again as something else; and one that names it as it stood between two corrections. They hold it all the same, in the words they had, with the bill's own total as it is.
 */
export function keptCredits(db: DB, billId: string, before: readonly Finding[], found: readonly Finding[], pays: string): Finding[] {
  const kept = before.filter((f) => f.code === "credited_by_note" && !!f.of && !found.some((x) => x.code === f.code && x.of === f.of) && !archived(log(db, f.of)))
    .map((f) => ({ ...f, detail: f.detail.replace(/(: carrying on pays the full ).+\.$/, `$1${pays}.`) }));
  return [...kept, ...creditFindings(db, billId).filter((f) => ![...found, ...kept].some((x) => x.code === f.code && x.of === f.of))];
}

/** A bill that a credit note may name. */
export interface CreditNamed { id: string; invoice_no: string; vendor: string; linked: string | null; findings_json: string }
/** The read of every bill's number, for creditNamed (a test counts it). */
export const CREDIT_NAMED = "SELECT id, invoice_no FROM ap_invoices WHERE doc_kind = 'invoice'";
/**
 * The bills with a number that some credit note names or named, whatever the supplier: few in any ledger, so what is dear
 * (comparing suppliers' names, reading the audit log) is asked of these alone. A corrected bill counts under each number it had.
 */
export function creditNamed(db: DB): CreditNamed[] {
  // A ledger without an inbox (a runner that only pays) has no credit notes.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get()) return [];
  const notes = db.prepare(`SELECT ${COLUMNS} FROM ap_invoices WHERE doc_kind = 'credit_note'`).all() as Row[];
  if (!notes.length) return [];
  const fixed = corrected(db), said = (r: Row): Said[] => (fixed.has(r.id) ? versions(r, log(db, r.id)) : [r]);
  const keys = new Set(notes.flatMap(said).flatMap((v) => (v.credits_no ? [invoiceKeyLoose(v.credits_no)] : [])));
  if (!keys.size) return [];
  const one = db.prepare(`SELECT ${COLUMNS}, proposal_id AS linked FROM ap_invoices WHERE id = ?`), out: CreditNamed[] = [];
  for (const b of db.prepare(`${CREDIT_NAMED} ORDER BY received_at, id`).all() as { id: string; invoice_no: string }[]) {
    if (!fixed.has(b.id) && !keys.has(invoiceKeyLoose(b.invoice_no))) continue;
    const r = one.get(b.id) as Row & { linked: string | null };
    if (said(r).some((v) => keys.has(invoiceKeyLoose(v.invoice_no)))) out.push({ id: r.id, invoice_no: r.invoice_no, vendor: r.vendor, linked: r.linked, findings_json: r.findings_json });
  }
  return out;
}

/** The bills that wait because this credit note names them, for its own page: not one an owner carried on with. */
export const heldByCredit = (db: DB, noteId: string): string[] =>
  (db.prepare("SELECT id, findings_json FROM ap_invoices WHERE doc_kind = 'invoice' AND status IN ('needs_review', 'needs_vendor') AND instr(findings_json, '\"credited_by_note\"') > 0 ORDER BY received_at, id").all() as { id: string; findings_json: string }[])
    .filter((b) => (JSON.parse(b.findings_json) as Finding[]).some((f) => f.code === "credited_by_note" && f.of === noteId && !f.cleared)).map((b) => b.id);

/** What became of a credit note that still holds this bill, for the page: refused, or corrected so that it names it no more. Null while it stands and names it. */
export function creditNow(db: DB, billId: string, noteId: string): { id: string; is: "refused" | "corrected"; at: string } | null {
  const one = db.prepare(`SELECT ${COLUMNS} FROM ap_invoices WHERE id = ?`), n = one.get(noteId) as Row | undefined, bill = one.get(billId) as Row | undefined;
  if (!n || !bill) return null;
  const rows = log(db, noteId), at = (event: string) => rows.filter((x) => x.event === event).at(-1)?.ts;
  const refused = n.status === "rejected" ? at("ap.status") : undefined, changed = versions(bill, log(db, billId)).some((v) => names(n, v)) ? undefined : at("ap.corrected");
  return refused ? { id: noteId, is: "refused", at: refused } : changed ? { id: noteId, is: "corrected", at: changed } : null;
}
