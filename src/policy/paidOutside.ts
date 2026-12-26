// A bill paid outside Purser (24 Dec 2026): closed by a person as "already paid another way" (ap_paid_elsewhere, written by
// src/ap/paidElsewhere.ts). It can only stop a payment. outsideRefusal is asked wherever a bill let go is (./letGo.ts: the
// execution guard, the executors right before a create at the bank, a file for the own bank) and before code approves
// within the limit, for every payment, whatever filed it: a bank file or a line of a batch never names the inbox's
// invoice. Nothing here pays, approves, closes or releases a payment.

import { accountMark } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { ledgerParts, negotiatedOriginal, sameBill, type LedgerBill } from "../lib/invoiceKey.js";
import { batchLinesOf } from "./batchLines.js";
import { PAYMENT_KINDS } from "./paymentOf.js";

export type PaidHow = "card" | "direct_debit" | "own_bank";
export const PAID_HOW: readonly PaidHow[] = ["card", "direct_debit", "own_bank"];

/** One bill's record of being paid outside Purser. `paid_on` null: the day is not known. */
export interface PaidElsewhere {
  invoice_id: string; how: PaidHow; paid_on: string | null; invoice_no: string; original_no: string | null; vendor: string; account_sha256: string | null;
  was: string; closed_by: string; closed_at: string;
}

const has = (db: DB, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

/** The open records, by invoice. A ledger opened without the table (read only, by an older build) has none. */
export function paidElsewhereAll(db: DB): Map<string, PaidElsewhere> {
  if (!has(db, "ap_paid_elsewhere")) return new Map();
  const rows = db.prepare("SELECT invoice_id, how, paid_on, invoice_no, original_no, vendor, account_sha256, was, closed_by, closed_at FROM ap_paid_elsewhere WHERE reopened_at IS NULL ORDER BY record_id").all() as PaidElsewhere[];
  return new Map(rows.map((r) => [r.invoice_id, r]));
}

/** For a query on ap_invoices rows: whether the row is a bill closed as paid another way (its own status says blocked). */
export const paidElsewhereSql = (db: DB): string => (has(db, "ap_paid_elsewhere") ? "id IN (SELECT invoice_id FROM ap_paid_elsewhere WHERE reopened_at IS NULL)" : "0");

/** The open record of one invoice, or null. */
export function paidElsewhereOf(db: DB, invoiceId: string): PaidElsewhere | null {
  if (!has(db, "ap_paid_elsewhere")) return null;
  return (db.prepare("SELECT invoice_id, how, paid_on, invoice_no, original_no, vendor, account_sha256, was, closed_by, closed_at FROM ap_paid_elsewhere WHERE invoice_id = ? AND reopened_at IS NULL").get(invoiceId) as PaidElsewhere | undefined) ?? null;
}

/** The words on a bill that was closed as paid another way and opened again, or null: whatever its amount, the CFO signs it. */
export function openedAgain(db: DB, invoiceId: string): string | null {
  if (!has(db, "ap_paid_elsewhere")) return null;
  const r = db.prepare("SELECT how, reopened_at FROM ap_paid_elsewhere WHERE invoice_id = ? AND reopened_at IS NOT NULL ORDER BY record_id DESC LIMIT 1").get(invoiceId) as { how: PaidHow; reopened_at: string } | undefined;
  return r ? `a person closed it as paid ${HOW_WORDS[r.how]} and opened it again on ${r.reopened_at.slice(0, 10)}: the CFO signs its payment, whatever the amount` : null;
}

// --- the guard -----------------------------------------------------------------------------------------------------

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** The bills named inside these terms: the terms' own, and each line's of a batch. Terms that pay nobody name none. */
function billsOf(db: DB, proposalId: string): LedgerBill[] {
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p) return [];
  const t = JSON.parse(p.terms_json) as Record<string, unknown>;
  const lines = Array.isArray(t.lines) ? (t.lines as { kind?: unknown; terms?: Record<string, unknown> }[]) : [];
  const all = [{ kind: String(t.kind ?? p.kind), t }, ...lines.map((l) => ({ kind: String(l.kind ?? l.terms?.kind), t: l.terms ?? {} }))];
  return all.filter((x) => PAYMENT_KINDS.has(x.kind)).flatMap(({ t: terms }): LedgerBill[] => {
    const no = text(terms.invoice_no);
    if (!no) return [];
    const creditor = (terms.creditor ?? {}) as Record<string, unknown>;
    const benId = text(terms.beneficiary_id) ?? text(creditor.beneficiary_id);
    const ben = benId ? (db.prepare("SELECT name, iban_sha256 FROM beneficiaries WHERE beneficiary_id = ?").get(benId) as { name: string; iban_sha256: string } | undefined) : undefined;
    const vendor = text(terms.vendor) ?? text(terms.beneficiary_name) ?? text(creditor.name) ?? text(terms.payee) ?? ledgerParts(no).vendor ?? ben?.name ?? null;
    // Not on file (a file for the own bank): the account its signed terms name, as this ledger keeps one.
    const named = text(creditor.iban_sha256);
    const original = text((terms.negotiation as { original_invoice_no?: unknown } | null | undefined)?.original_invoice_no);
    return [{ no, party: { vendor, accountSha256: ben?.iban_sha256 ?? (named ? accountMark(db, named) : null) }, original: original ?? negotiatedOriginal(db, no) }];
  });
}

const billOf = (r: Pick<PaidElsewhere, "invoice_no" | "original_no" | "vendor" | "account_sha256">): LedgerBill => ({ no: r.invoice_no, original: r.original_no, party: { vendor: r.vendor || null, accountSha256: r.account_sha256 } });

/** Ended with nothing sent. NEEDS_REAPPROVAL too: it never runs; a new payment is filed instead. */
const OVER: ReadonlySet<string> = new Set(["REJECTED", "EXPIRED", "SUPERSEDED", "NEEDS_REAPPROVAL"]);

/** The payment that already names this bill and is filed, signed, under way or done (whatever filed it), or null. */
export function paymentNaming(db: DB, bill: Pick<PaidElsewhere, "invoice_no" | "original_no" | "vendor" | "account_sha256">, now: Date): { proposal_id: string; status: string } | null {
  const mine = billOf(bill);
  const kinds = [...PAYMENT_KINDS];
  const rows = db.prepare(`SELECT proposal_id, status, expires_at FROM proposals WHERE kind IN (${kinds.map(() => "?").join(", ")}) ORDER BY created_at DESC`).all(...kinds) as { proposal_id: string; status: string; expires_at: string }[];
  return rows.find((p) => !OVER.has(p.status) && !(p.status === "PENDING_APPROVAL" && Date.parse(p.expires_at) <= now.getTime()) && billsOf(db, p.proposal_id).some((x) => sameBill(x, mine))) ?? null;
}

/**
 * Why this proposal may not run, or be approved by code, because a bill it pays is closed as paid another way, or null.
 * Records that are there but cannot be read refuse: they never let a payment through.
 */
export function outsideRefusal(db: DB, proposalId: string): string | null {
  try {
    const closed = [...paidElsewhereAll(db).values()];
    if (!closed.length) return null;
    const bills = billsOf(db, proposalId);
    const ids = new Set([proposalId, ...batchLinesOf(db, proposalId).map((l) => l.proposal_id)]);
    const linked = (db.prepare("SELECT id, proposal_id FROM ap_invoices WHERE proposal_id IS NOT NULL").all() as { id: string; proposal_id: string }[]).filter((r) => ids.has(r.proposal_id)).map((r) => r.id);
    const bill = closed.find((c) => linked.includes(c.invoice_id) || bills.some((x) => sameBill(x, billOf(c))));
    return bill ? `invoice ${bill.invoice_id} was already paid another way (${HOW_WORDS[bill.how]}), a person said on ${bill.closed_at.slice(0, 10)}. Nothing is paid until a person opens it again` : null;
  } catch (e) {
    return `whether this is paid outside Purser cannot be read (${(e as Error).message.slice(0, 120)}); nothing is paid until a person looks`;
  }
}

/** How a bill was paid, in the words of the books and the records (the portal has its own, in both languages). */
export const HOW_WORDS: Readonly<Record<PaidHow, string>> = { card: "by card", direct_debit: "by direct debit", own_bank: "from the company's own bank" };
