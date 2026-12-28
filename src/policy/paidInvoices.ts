// Which invoices a proposal pays, for the holds that must reach a payment filed anywhere (src/policy/cloneHold.ts, third
// review F6; src/policy/debitHold.ts): by its own id and each line's of a batch, and by the number and supplier in the
// signed terms, since a bank file payment is filed from the ledger and never linked to the inbox's invoice.

import type { DB } from "../db/open.js";
import { ledgerParts, sameInvoiceNo } from "../lib/invoiceKey.js";
import { batchLinesOf } from "./batchLines.js";
import { sameName } from "./fraudCore.js";

export interface PaidInvoices {
  /** The proposal and, of a batch, each line's proposal. */
  ids: ReadonlySet<string>;
  /**
   * Whether the terms name this supplier's invoice: its number however punctuated ("BTX 2026 21"), bare or as the inbox
   * files it ("BTX-2026-21 · Bergtex Textil GmbH"), or as the bill a negotiation's agreed invoice stands for. The supplier
   * as people write its name ("X B.V." is "X BV" and "X"), by the one function the checks and the holds use (./fraudCore.ts
   * sameName). So wide a match is for a hold or a refusal only: never ask this to release a hold, or to say a bill was paid.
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

export function paidInvoices(db: DB, proposalId: string): PaidInvoices {
  let lines: string[];
  try { lines = batchLinesOf(db, proposalId).map((l) => l.proposal_id); } catch { lines = []; }
  const ids = new Set([proposalId, ...lines]);
  const named = [...ids].flatMap((id) => termsOf(db, id));
  return {
    ids,
    names: (invoiceNo, vendor) => named.some((t) => {
      const payee = t.vendor ?? (t.creditor as { name?: unknown } | undefined)?.name ?? t.beneficiary_name;
      if (!invoiceNo || !vendor || typeof payee !== "string" || !payee || !sameName(payee, vendor)) return false;
      return [t.invoice_no, (t.negotiation as { original_invoice_no?: unknown } | null | undefined)?.original_invoice_no]
        .some((no) => typeof no === "string" && no !== "" && (sameInvoiceNo(no, invoiceNo) || sameInvoiceNo(ledgerParts(no).no, invoiceNo)));
    }),
  };
}
