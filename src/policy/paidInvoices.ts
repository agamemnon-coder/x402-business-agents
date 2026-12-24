// Which invoices a proposal pays, for the holds that must reach a payment filed anywhere (src/policy/cloneHold.ts, third
// review F6; src/policy/debitHold.ts): by its own id and each line's of a batch, and by the number and supplier in the
// signed terms, since a bank file payment is filed from the ledger and never linked to the inbox's invoice.

import type { DB } from "../db/open.js";
import { ledgerParts, sameInvoiceNo } from "../lib/invoiceKey.js";
import { batchLinesOf } from "./batchLines.js";

export interface PaidInvoices {
  /** The proposal and, of a batch, each line's proposal. */
  ids: ReadonlySet<string>;
  /**
   * Whether the terms name this supplier's invoice: its number however punctuated ("BTX 2026 21"), bare or as the inbox
   * files it ("BTX-2026-21 · Bergtex Textil GmbH"), or as the bill a negotiation's agreed invoice stands for.
   */
  names(invoiceNo: string | null, vendor: string | null): boolean;
}

/** The terms of a proposal and of each line of a batch, as stored. */
function termsOf(db: DB, proposalId: string): Record<string, unknown>[] {
  const p = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string } | undefined;
  if (!p) return [];
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return []; }
  const lines = Array.isArray(t.lines) ? (t.lines as { terms?: Record<string, unknown> }[]).map((l) => l.terms ?? {}) : [];
  return [t, ...lines];
}

const payeeOf = (t: Record<string, unknown>): unknown => t.vendor ?? (t.creditor as { name?: unknown } | undefined)?.name ?? t.beneficiary_name;
/** The number and supplier one payment's stored terms name; none for a batch, whose lines each have their own proposal. */
export function billsNamed(termsJson: string): { no: string; vendor: string }[] {
  const t = JSON.parse(termsJson) as Record<string, unknown>, vendor = payeeOf(t);
  return typeof t.invoice_no === "string" && t.invoice_no && typeof vendor === "string" ? [{ no: ledgerParts(t.invoice_no).no, vendor }] : [];
}

export function paidInvoices(db: DB, proposalId: string): PaidInvoices {
  let lines: string[];
  try { lines = batchLinesOf(db, proposalId).map((l) => l.proposal_id); } catch { lines = []; }
  const ids = new Set([proposalId, ...lines]);
  const named = [...ids].flatMap((id) => termsOf(db, id));
  const same = (a: unknown, b: string | null) => typeof a === "string" && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  return {
    ids,
    names: (invoiceNo, vendor) => named.some((t) => {
      const payee = payeeOf(t);
      if (!invoiceNo || !same(payee, vendor)) return false;
      return [t.invoice_no, (t.negotiation as { original_invoice_no?: unknown } | null | undefined)?.original_invoice_no]
        .some((no) => typeof no === "string" && no !== "" && (sameInvoiceNo(no, invoiceNo) || sameInvoiceNo(ledgerParts(no).no, invoiceNo)));
    }),
  };
}
