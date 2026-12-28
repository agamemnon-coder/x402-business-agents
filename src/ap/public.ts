// An inbox invoice as it leaves the runner's own process: on the local JSON routes (src/servers/payables.ts) and in the
// cloud push (src/cloudsync/client.ts). The reading's account is masked like everywhere else, the last four and the
// account's hash (the same hash the ledger keeps for the supplier's account), never the full IBAN or account number
// (screenshot pass S5, seam review L2). In the cloud push the hash is a token (./accountToken.ts). The full account stays in the ledger and on the CFO's phone for a new supplier.

import { ibanSha } from "../agents/invoice.js";
import { reviewIsAi } from "../lib/aiMark.js";
import { accountKey, payableCurrency } from "../payouts/routes.js";
import { bankFromReading } from "./bank.js";
import { findingsTold } from "./notRead.js";
import type { ApReading } from "./reading.js";
import { STATUS_WORDS } from "./review.js";
import type { ApInvoiceRow } from "./store.js";

const last4 = (s: string) => (s ? `…${s.replace(/\s+/g, "").slice(-4)}` : "");

function accountSha(r: ApReading): string {
  try {
    const key = r.iban || r.account_number ? accountKey(bankFromReading(r)) : "";
    return key ? ibanSha(key) : "";
  } catch {
    return "";
  }
}

/** The reading with its account masked, and the account's hash beside it ("" when it names no account). */
export function maskedReading(r: ApReading): ApReading & { account_sha256: string } {
  return { ...r, iban: last4(r.iban), account_number: last4(r.account_number), account_sha256: accountSha(r) };
}

/** What the row's own columns say, where the reading does not open now: no VAT number, no account but its last four, no fingerprint. */
const unopenedReading = (i: ApInvoiceRow): ApReading & { account_sha256: string } => ({
  vendor: i.vendor, vat_id: "", invoice_no: i.invoice_no, issue_date: i.issue_date, due_date: i.due_date, currency: i.currency, subtotal: i.subtotal, tax: i.tax, total: i.total,
  iban: last4(i.iban_last4), bic: i.bic, account_number: "", routing_type: "", routing_value: "", bank_country: "", reference: "", gl_account: i.gl_account, account_sha256: "" });

/**
 * An inbox invoice as the JSON routes and the cloud receive it: the reading masked, the status in plain words, and
 * whether Purser can pay it now (ready, in any currency it pays: supplier payments pay more than EUR; S4).
 */
export function publicInvoice(inv: ApInvoiceRow): Omit<ApInvoiceRow, "reading"> & { reading: ApReading & { account_sha256: string }; status_words: string; payable: boolean; ai_generated: boolean } {
  return { ...inv, findings: findingsTold(inv), reading: inv.unopened ? unopenedReading(inv) : maskedReading(inv.reading), status_words: STATUS_WORDS[inv.status] ?? inv.status.replace(/_/g, " "), payable: !inv.unopened && inv.status === "ready" && inv.doc_kind !== "credit_note" && payableCurrency(inv.currency),
    // EU AI Act Art. 50(2) (v1.7.0): whether the review note is a model's text (src/lib/aiMark.ts).
    ai_generated: !!inv.review_note && reviewIsAi(inv.review_by) };
}
