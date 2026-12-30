// What the ERP sync sends from Purser's own ledger today, mapped to the canonical model: the payees on the allowlist as
// vendors, the invoices, the PAID payouts as payments, and the GL journal's other money movements as journal entries.
// The payables inbox (src/ap) feeds its invoices through the same model (below); the bookkeeping core (src/ledger) does
// not feed it yet.
//
// An inbox invoice takes its PDF along (the file the inbox stored, by its sha256), so the ERP holds the document with
// the booking. An invoice whose stored file is not on this machine (a ledger moved or copied without its files), or
// whose file is no longer the document that was read, is not sent without it: its item says why (`blocked`) and the
// sync runner fails it with that reason. One already sent stays as it is: the file is not part of what is compared.
//
// Honest limits of this feed: the Treasury flow's own invoices carry no issue date (the due date stands in) and no VAT split (the
// amount is booked as one line with VAT treatment NONE); movements in Metal's test token (USDZ) are not ISO currencies,
// so no ERP can hold them and they are left out; opening balances are the accountant's, not sent.

import { markedWith } from "../lib/accountForm.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { journal as glJournal } from "../accounting/gl.js";
import { bankAccountFor, bookable, dutchSupplier } from "../ap/books.js";
import { billOfPayout, byLedgerNo } from "../ap/bill.js";
import { apInvoices, type ApInvoiceRow } from "../ap/store.js";
import { VENDOR_GL } from "../config/gl.js";
import type { DB } from "../db/open.js";
import { businessDay } from "../lib/businessDay.js";
import { toCents } from "../lib/money.js";
import type { JournalEntry, Payment, PurchaseInvoice, Vendor } from "./model.js";
import type { SyncItem } from "./sync.js";

const ISO = /^[A-Z]{3}$/;
/**
 * The day of a movement as the ERP gets it, the one in the Netherlands (src/lib/businessDay.ts), and what until 24 Dec 2026
 * was sent instead, where that differs: the UTC day. A moment that is no date is left as it reads, for the sync to refuse.
 */
const dayOf = (at: string): { date: string; sent: { sentDay?: string } } => {
  const utc = at.slice(0, 10), date = Number.isNaN(Date.parse(at)) ? utc : businessDay(at);
  return { date, sent: date === utc ? {} : { sentDay: utc } };
};
/** The expense account the GL journal books a transfer's fee to (src/accounting/gl.ts). */
const TRANSFER_FEE_GL = "6800";
const MONEY = /^\d+\.\d{2}$/;

/**
 * The VAT an inbox invoice carries, as an ERP code: Dutch 21% or 9% when the invoice's own tax is that share of the
 * rest of its total (within a cent), so it is reclaimed; anything else (no VAT, another country's VAT) is no Dutch VAT, booked
 * with the cost.
 */
export function apVat(a: ApInvoiceRow): { code: "NL21" | "NL9" | "NONE"; netCents: number; vatCents: number } {
  const total = toCents(a.total);
  // A supplier abroad charged its own country's VAT, whatever the rate: not Dutch VAT (round 3 review, 17 Nov).
  if (!dutchSupplier(a.reading?.vat_id)) return { code: "NONE", netCents: total, vatCents: 0 };
  if (!MONEY.test(a.tax) || !MONEY.test(a.subtotal)) return { code: "NONE", netCents: total, vatCents: 0 };
  const vat = toCents(a.tax);
  // The whole amount but its VAT: a line of shipping or a discount is part of it, so the printed subtotal may not be all.
  const net = total - vat;
  if (vat <= 0 || net <= 0) return { code: "NONE", netCents: total, vatCents: 0 };
  for (const [code, rate] of [["NL21", 21], ["NL9", 9]] as const) if (Math.abs(Math.round((net * rate) / 100) - vat) <= 1) return { code, netCents: net, vatCents: vat };
  return { code: "NONE", netCents: total, vatCents: 0 };
}

/**
 * The PDF the inbox stored for a document: the file, checked against the hash the invoice was read from. Nothing when
 * the inbox holds no document under that hash; a reason (`blocked`) when it does but the file is gone or differs.
 */
function storedPdf(db: DB, sha256: string): { pdf: NonNullable<PurchaseInvoice["pdf"]> } | { blocked: string } | null {
  const doc = db.prepare("SELECT filename, path FROM ap_documents WHERE sha256 = ?").get(sha256) as { filename: string; path: string } | undefined;
  if (!doc) return null;
  const fileName = doc.filename || `${sha256.slice(0, 12)}.pdf`;
  if (!existsSync(doc.path)) return { blocked: `the PDF the inbox stored for this invoice (${fileName}) is not on this machine; the invoice is not sent without it: sync from where the inbox keeps its files` };
  const bytes = new Uint8Array(readFileSync(doc.path));
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) return { blocked: `the stored PDF (${fileName}) is no longer the document this invoice was read from (its SHA-256 differs); the invoice is not sent with another file` };
  return { pdf: { fileName, bytes } };
}

export function ledgerItems(db: DB): SyncItem[] {
  const items: SyncItem[] = [];
  for (const b of db.prepare("SELECT beneficiary_id, name, iban_last4, iban_sha256, bic, currency FROM beneficiaries WHERE status = 'ACTIVE' ORDER BY beneficiary_id").all() as
    { beneficiary_id: string; name: string; iban_last4: string; iban_sha256: string; bic: string; currency: string }[]) {
    // A supplier on a local route (FX payouts: ACH, Faster Payments, ...) may have no BIC: none is sent rather than an empty one.
    const v: Vendor = { id: b.beneficiary_id, name: b.name, ibanLast4: b.iban_last4, ...(markedWith(b.iban_sha256) === null ? { ibanSha256: b.iban_sha256 } : {}), ...(b.bic ? { bic: b.bic } : {}), currency: b.currency, ...(VENDOR_GL[b.name] ? { defaultGl: VENDOR_GL[b.name]! } : {}) };
    items.push({ kind: "vendor", object: v });
  }
  const invoices = db.prepare("SELECT invoice_no, vendor, amount, currency, due_date, beneficiary_id, doc_sha256 FROM invoices WHERE beneficiary_id IS NOT NULL ORDER BY invoice_no").all() as
    { invoice_no: string; vendor: string; amount: string; currency: string; due_date: string; beneficiary_id: string; doc_sha256: string }[];
  // The payables inbox files its invoices in the ledger as "NUM · Supplier" (src/ap/ledgerKey.ts); the ERP gets the
  // supplier's own number, issue date, VAT and expense account from the inbox, and only for an invoice the books hold
  // (bookable, not rejected). The ledger's key stays the id, so the payment still finds its invoice (red team round 3).
  const all = apInvoices(db), inbox = byLedgerNo(all), billOf = billOfPayout(db, all);
  // Two bills may carry one number: a paid one is the bill its payout was signed for.
  for (const t of db.prepare("SELECT invoice_no, approval_sha256 FROM transfers WHERE status = 'PAID'").all() as { invoice_no: string; approval_sha256: string }[]) {
    const paid = billOf(t);
    if (paid) inbox.set(t.invoice_no, paid);
  }
  for (const r of invoices) {
    const cents = toCents(r.amount);
    const a = inbox.get(r.invoice_no);
    if (a) {
      // A credit note is money back: it never goes out as a purchase, also when it stands in the books.
      if (a.status === "rejected" || a.doc_kind === "credit_note" || !bookable(a)) continue;
      const vat = apVat(a);
      const stored = storedPdf(db, a.doc_sha256);
      items.push({ kind: "invoice", object: {
        id: r.invoice_no, vendorId: r.beneficiary_id, number: a.invoice_no, issueDate: a.issue_date || r.due_date, dueDate: a.due_date || r.due_date, currency: a.currency,
        lines: [{ description: `Invoice ${a.invoice_no}, ${a.vendor}`, glAccount: a.gl_account || VENDOR_GL[r.vendor] || "6900", vatCode: vat.code, netCents: vat.netCents, vatCents: vat.vatCents, ...(a.cost_centre ? { costCentre: a.cost_centre } : {}) }],
        totals: { netCents: vat.netCents, vatCents: vat.vatCents, grossCents: vat.netCents + vat.vatCents }, documentSha256: a.doc_sha256,
        ...(stored && "pdf" in stored ? { pdf: stored.pdf } : {}),
      } satisfies PurchaseInvoice, ...(stored && "blocked" in stored ? { blocked: stored.blocked } : {}) });
      continue;
    }
    const inv: PurchaseInvoice = {
      id: r.invoice_no, vendorId: r.beneficiary_id, number: r.invoice_no, issueDate: r.due_date, dueDate: r.due_date, currency: r.currency,
      lines: [{ description: `Invoice ${r.invoice_no}, ${r.vendor}`, glAccount: VENDOR_GL[r.vendor] ?? "6900", vatCode: "NONE", netCents: cents, vatCents: 0 }],
      totals: { netCents: cents, vatCents: 0, grossCents: cents }, documentSha256: r.doc_sha256,
    };
    items.push({ kind: "invoice", object: inv });
  }
  const vendorOf = new Map(invoices.map((r) => [r.invoice_no, r.beneficiary_id]));
  // A payout that came back after PAID (src/payouts/follow.ts) keeps its payment, dated when it was paid, and gets a
  // journal entry that takes it back: an ERP that already holds the payment is corrected without anything deleted.
  for (const t of db.prepare(`SELECT t.request_id, t.transfer_id, t.invoice_no, t.amount, t.currency, t.updated_at, t.status,
    (SELECT a.ts FROM audit_log a WHERE a.event = 'transfer.returned_after_paid' AND a.subject = t.transfer_id ORDER BY a.seq DESC LIMIT 1) AS returned_at,
    (SELECT a.ts FROM audit_log a WHERE a.event = 'transfer.status' AND a.subject = t.transfer_id AND json_extract(a.payload_json, '$.status') = 'PAID' ORDER BY a.seq LIMIT 1) AS paid_at
    FROM transfers t WHERE t.status = 'PAID' OR (t.status IN ('FAILED', 'CANCELLED') AND EXISTS (SELECT 1 FROM audit_log a WHERE a.event = 'transfer.returned_after_paid' AND a.subject = t.transfer_id))
    ORDER BY t.updated_at, t.request_id`).all() as
    { request_id: string; transfer_id: string | null; invoice_no: string; amount: string; currency: string; updated_at: string; status: string; returned_at: string | null; paid_at: string | null }[]) {
    const vendorId = vendorOf.get(t.invoice_no);
    if (!vendorId) continue;
    const returned = t.status !== "PAID" && t.returned_at;
    const on = dayOf(returned ? t.paid_at ?? t.returned_at! : t.updated_at);
    const p: Payment = {
      id: t.request_id, invoiceId: t.invoice_no, vendorId, date: on.date, amountCents: toCents(t.amount), currency: t.currency,
      // The Airwallex balance it left from: EUR, USD, GBP each their own account, any other currency 1203 (FX payouts).
      bankAccount: bankAccountFor(t.currency), ...(t.transfer_id ? { airwallexTransferId: t.transfer_id } : {}),
    };
    items.push({ kind: "payment", object: p, ...on.sent });
    if (returned) {
      const cents = toCents(t.amount), came = dayOf(t.returned_at!);
      const memo = `Invoice ${t.invoice_no}: the payout came back from the supplier's bank; Airwallex refunds the amount`;
      const back: JournalEntry = {
        id: `payment-return:${t.request_id}`, date: came.date, currency: t.currency, memo, sourceRef: t.transfer_id ?? t.request_id,
        lines: [
          { glAccount: bankAccountFor(t.currency), debitCents: cents, creditCents: 0, description: memo },
          { glAccount: "2100", debitCents: 0, creditCents: cents, description: memo },
        ],
      };
      items.push({ kind: "journal", object: back, ...came.sent });
    }
  }
  // The GL journal's other movements, one balanced entry each; the id is the movement's own (source and reference).
  const seen = new Map<string, number>();
  for (const l of glJournal(db)) {
    // A payout itself goes as a payment (above); its fee does not, so it goes here (round 3 review, 17 Nov: every SWIFT
    // fee was missing in the ERP).
    const transferFee = l.source === "transfer" && l.gl_account === TRANSFER_FEE_GL;
    if ((l.source === "transfer" && !transferFee) || l.source === "opening" || !ISO.test(l.currency)) continue;
    const cents = toCents(l.amount.replace(/^-/, ""));
    if (cents === 0) continue;
    const key = transferFee ? `transfer-fee:${l.ref}` : `${l.source}:${l.ref}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    const out = l.amount.startsWith("-"), on = dayOf(l.date);
    const j: JournalEntry = {
      id: n === 1 ? key : `${key}#${n}`, date: on.date, currency: l.currency, memo: l.description, sourceRef: l.proof || l.ref,
      lines: [
        { glAccount: out ? l.gl_account : l.bank_account, debitCents: cents, creditCents: 0, description: l.description, ...(l.cost_centre ? { costCentre: l.cost_centre } : {}) },
        { glAccount: out ? l.bank_account : l.gl_account, debitCents: 0, creditCents: cents, description: l.description, ...(l.cost_centre ? { costCentre: l.cost_centre } : {}) },
      ],
    };
    items.push({ kind: "journal", object: j, ...on.sent });
  }
  return items;
}
