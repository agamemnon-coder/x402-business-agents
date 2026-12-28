// Which of code's own checks passed on an invoice (14 Nov, the jury; 28 Dec 2026, the live pilot): only a check that really
// compared something and left no finding is named. One that did not run, or had nothing to compare, is in no list.
// Each code in one plain sentence: docs/engine-events.md ("ap.checks").
import { ibanValid } from "../lib/iban.js";
import { toCents } from "../lib/money.js";
import { payableAccount } from "./checkerCore.js";
import type { ApReading } from "./reading.js";

/** The three an invoice's page has listed since 14 Nov (InvoiceView.checks_passed). */
export type SupplierCheck = "not_paid_before" | "bank_on_file" | "known_supplier";
export type PassedCheck = SupplierCheck | "amounts_add_up" | "account_number_valid" | "no_hidden_text" | "sender_verified";

const MONEY = /^\d+\.\d{2}$/;
const COPY = ["duplicate", "possible_duplicate", "rejected_before", "negotiated_before", "direct_debit", "old_invoice", "rejected_renumbered", "credited_by_note"];
const PAYEE = ["possible_fraud", "new_supplier", "account_denied", "account_denied_before"];
const SUMS = ["sum_mismatch", "totals_mismatch", "ambiguous_total", "vat_unclear", "missing_fields", "no_text"];
const HIDDEN = ["hidden_text", "text_not_checked", "text_under_picture", "no_text"];

export function supplierChecks(i: { vendor: string; invoice_no: string; reading: ApReading }, found: ReadonlySet<string>): SupplierCheck[] {
  const none = (codes: readonly string[]) => !codes.some((c) => found.has(c)), out: SupplierCheck[] = [];
  if (i.vendor && i.invoice_no && none(COPY)) out.push("not_paid_before");
  if (i.vendor && payableAccount(i.reading) !== null && none(PAYEE)) out.push("bank_on_file", "known_supplier");
  return out;
}

/**
 * Every check that passed on what was read. `pdf`: the walk for text a person does not see went over this PDF's own words
 * (never a scan, a photo or an e-invoice). `sender`: the e-mail's verdict, as the mail server gave it; absent for an upload.
 */
export function passedChecks(reading: ApReading, codes: Iterable<string>, seen: { pdf: boolean; sender?: string | undefined }): PassedCheck[] {
  const found = new Set(codes), none = (list: readonly string[]) => !list.some((c) => found.has(c));
  const out: PassedCheck[] = found.has("no_text") ? [] : supplierChecks({ vendor: reading.vendor, invoice_no: reading.invoice_no, reading }, found);
  const sums = [reading.subtotal, reading.tax, reading.total];
  if (none(SUMS) && sums.every((x) => MONEY.test(x)) && toCents(reading.subtotal) + toCents(reading.tax) === toCents(reading.total)) out.push("amounts_add_up");
  if (reading.iban && ibanValid(reading.iban) && none(["iban_invalid", "bank_details_invalid", "no_text"])) out.push("account_number_valid");
  if (seen.pdf && none(HIDDEN)) out.push("no_hidden_text");
  if (seen.sender?.startsWith("pass") && !found.has("sender_unverified")) out.push("sender_verified");
  return out;
}
