// What the company's own ledger knows for two of the fraud checks (./fraudChecks.ts): the credit notes that name a bill, and
// the call-backs in which another supplier said an account is not theirs. Read only; no column and no table of its own.

import { accountMark } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { sameName } from "../policy/fraudCore.js";
import type { FraudFacts } from "./fraudChecks.js";
import type { ApReading } from "./reading.js";
import type { ApInvoiceRow } from "./store.js";

/** The credit notes and denials that are about this bill. `selfId`: its own id, once it has one. */
export function fraudFacts(db: DB, r: ApReading, accountSha256: string | null, selfId: string | null): FraudFacts {
  const notes = r.vendor && r.invoice_no
    ? db.prepare("SELECT id, vendor, currency, total, credits_no FROM ap_invoices WHERE doc_kind = 'credit_note' AND credits_no IS NOT NULL AND currency = ? AND status NOT IN ('rejected', 'blocked') ORDER BY received_at, id").all(r.currency) as { id: string; vendor: string; currency: string; total: string; credits_no: string }[]
    : [];
  // The call-back's tables come with the first call-back (src/policy/callbackVerify.ts ensureCallbackTables).
  const called = accountSha256 && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'callback_tasks'").get()
    ? db.prepare("SELECT task_id, vendor FROM callback_tasks WHERE account_sha256 = ? AND status = 'FAILED' AND outcome = 'DENIED_BY_SUPPLIER' ORDER BY opened_at, task_id").all(accountMark(db, accountSha256)) as { task_id: string; vendor: string }[]
    : [];
  return {
    credits: notes.filter((n) => n.id !== selfId && sameInvoiceNo(n.credits_no, r.invoice_no) && sameName(n.vendor, r.vendor)).map(({ id, currency, total }) => ({ id, currency, total })),
    denials: called.filter((t) => !sameName(t.vendor, r.vendor)).map((t) => ({ task: t.task_id, supplier: t.vendor })),
  };
}

/** The bills not yet filed for payment that a credit note names: they are checked again when it comes in. None for a blocked or rejected note. */
export function creditedBills(db: DB, note: Pick<ApInvoiceRow, "id" | "doc_kind" | "status" | "vendor" | "currency" | "credits_no">): string[] {
  const no = note.credits_no;
  if (note.doc_kind !== "credit_note" || !no || !note.vendor || note.status === "blocked" || note.status === "rejected") return [];
  return (db.prepare("SELECT id, vendor, invoice_no FROM ap_invoices WHERE doc_kind = 'invoice' AND currency = ? AND status IN ('ready', 'needs_review', 'needs_vendor') ORDER BY received_at, id").all(note.currency) as { id: string; vendor: string; invoice_no: string }[])
    .filter((x) => x.id !== note.id && sameInvoiceNo(x.invoice_no, no) && sameName(x.vendor, note.vendor)).map((x) => x.id);
}
