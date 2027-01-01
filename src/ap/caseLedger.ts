// What the Caseworker's log and the ledger say of a held invoice (1 January 2027; docs/casework.md). Only read here: whether it was
// worked out as it stands now, and what a person is then shown. Each order and each invoice it names is looked up again by its id, in
// this company's own ledger; an order of another supplier, a closed one or one that is gone is not shown, and neither is the step.
import { createHash } from "node:crypto";
import type { DB } from "../db/open.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { fromCents } from "../lib/money.js";
import { ownBankState } from "../payouts/ownBank.js";
import { sameName } from "../policy/fraudCore.js";
import { candidates, CASE_STEPS, workable, type CaseFile, type CaseMade, type CaseStep, type CaseTwin, type CaseWhy, VAT_NOTE } from "./caseCore.js";
import { caseAct, caseMail, caseSays, type CaseFact, type CaseGround, type CaseView } from "./caseWords.js";
import { plainCents } from "./checkerCore.js";
import { contentSha256 } from "./holdClearance.js";
import { sameLines } from "./period.js";
import { drawnBy, openOrdersOf, ORDER_CLOSED, ordersNow, PO_LINKED } from "./purchaseOrders.js";
import { apInvoice, type ApInvoiceRow } from "./store.js";

export const CASE_MADE = "ap.case_made";

export interface CaseRow extends CaseMade { by: "code" | "model"; model: string | null; at: string; sha: string; down: boolean }
/** The newest row of this invoice, or null. Only what has the shape of one counts. */
export function lastRow(db: DB, id: string): CaseRow | null {
  const r = db.prepare("SELECT ts, payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(CASE_MADE, id) as { ts: string; payload_json: string } | undefined;
  if (!r) return null;
  const p = JSON.parse(r.payload_json) as Record<string, unknown>, step = p["step"] as CaseStep;
  if (!CASE_STEPS.includes(step) || typeof p["case_sha256"] !== "string") return null;
  return { step, why: p["why"] as CaseWhy, about: typeof p["about"] === "string" ? p["about"] : null, by: p["by"] === "model" ? "model" : "code", model: typeof p["model"] === "string" ? p["model"] : null, ...(p["several"] === true ? { several: true as const } : {}), at: r.ts, sha: p["case_sha256"], down: p["down"] === true };
}
/** Whether the Caseworker looked at it, or a person said which order it is for: it is then never paid without anybody pressing Pay. */
export const workedOn = (db: DB, id: string): boolean => !!db.prepare("SELECT 1 FROM audit_log WHERE subject = ? AND event IN (?, ?) LIMIT 1").get(id, CASE_MADE, PO_LINKED);

const namesTwins = (inv: ApInvoiceRow): string[] => [...new Set(inv.findings.filter((f) => f.code === "possible_duplicate" && f.level === "review").flatMap((f) => f.twin_of ?? f.of ?? []))];
/** The invoices a check named, as the ledger has them now: of this supplier, and not refused. */
/** Where the other one stands, as its sentence says it: what the company's own bank said of its file goes before the file's own state. */
function standsAt(db: DB, t: ApInvoiceRow): string {
  const said = t.status === "waiting_cfo" && t.proposal_id ? ownBankState(db, t.proposal_id)?.state : undefined;
  return said === "booked" || said === "confirmed" ? "paid" : said === "returned" ? "sent_back" : said === "check" || said === "unpaid" ? "unsure" : t.status;
}
function twinsOf(db: DB, inv: ApInvoiceRow): CaseTwin[] {
  const lines = (id: string): string[] | null => { const r = db.prepare("SELECT lines FROM ap_invoices WHERE id = ?").get(id) as { lines: string | null } | undefined; return r?.lines ? (JSON.parse(r.lines) as string[]) : null; }, mine = lines(inv.id);
  return namesTwins(inv).flatMap((id): CaseTwin[] => {
    const t = apInvoice(db, id), its = t && lines(id);
    if (!t || t.id === inv.id || t.unopened || t.status === "rejected" || !sameName(t.vendor, inv.vendor)) return [];
    return [{ id: t.id, invoice_no: t.invoice_no, currency: t.currency, total: plainCents(t.total), issue_date: t.issue_date, received_at: t.received_at, status: standsAt(db, t), same_no: !!inv.invoice_no && sameInvoiceNo(t.invoice_no, inv.invoice_no),
      same_lines: mine?.length && its?.length ? sameLines(mine, its) : null }];
  });
}

/** Everything a step rests on, as one hash: another one, and what was worked out before says nothing any more. */
export function caseSha256(db: DB, inv: ApInvoiceRow): string {
  return createHash("sha256").update(`purser/case/v1\n${JSON.stringify([inv.id, inv.doc_sha256, contentSha256(inv), inv.status, inv.doc_kind, inv.findings.filter((f) => f.level !== "warn" || f.code === VAT_NOTE).map((f) => [f.code, f.level, f.detail, f.of ?? f.twin_of ?? ""]), ordersNow(db, inv.vendor, inv.id), openOrdersOf(db, inv.vendor, "", inv.id).named, twinsOf(db, inv).map((t) => ({ ...t, status: "" }))])}`).digest("hex");
}

export const fileOf = (db: DB, inv: ApInvoiceRow, reasons: string[], text: string): CaseFile => {
  const o = openOrdersOf(db, inv.vendor, text, inv.id);
  return { invoice: { id: inv.id, vendor: inv.vendor, invoice_no: inv.invoice_no, issue_date: inv.issue_date, currency: inv.currency, total: plainCents(inv.total), subtotal: plainCents(inv.reading.subtotal), text }, reasons, orders: o.orders, named: o.named, unsure: o.unsure, ...((shut) => (shut ? { shut } : {}))(inv.findings.find((f) => f.code === ORDER_CLOSED && f.level === "review")?.po_no), ...(inv.findings.some((f) => f.code === VAT_NOTE) ? { vat_note: true as const } : {}), closed: o.closed.map((x) => x.po_no), twins: twinsOf(db, inv) };
};

/** What a person is shown of this invoice, or null: nothing was worked out, or it is not the same case any more. */
export function caseOf(db: DB, inv: ApInvoiceRow, company: string): CaseView | null {
  if (inv.unopened || !workable(inv)) return null;
  const r = lastRow(db, inv.id);
  if (!r || r.step === "cannot_tell" || r.sha !== caseSha256(db, inv)) return null;
  // Looked up again, by its id, in this company's own ledger: an order of this supplier that is open, an invoice a check named.
  const file = fileOf(db, inv, [], ""), copy = r.step === "same_bill" || r.why === "other_amount" || r.why === "bought_twice", old = r.why === "closed_order" || r.why === "order_shut" ? openOrdersOf(db, inv.vendor, "", inv.id).closed.find((o) => o.po_no === r.about) : undefined;
  const order = r.about && !copy ? file.orders.find((o) => o.po_no === r.about) : undefined, twin = r.about && copy ? file.twins.find((t) => t.id === r.about) : undefined;
  if ((r.about && !order && !twin && !old) || file.invoice.total === null) return null;
  const g: CaseGround = { invoice: { invoice_no: inv.invoice_no, currency: inv.currency, total: file.invoice.total, subtotal: file.invoice.subtotal, account_ending: inv.iban_last4 }, order: order ? { ...order, also_on: drawnBy(db, order.po_no, inv.id), waiting: drawnBy(db, order.po_no, inv.id).filter((id) => apInvoice(db, id)?.status === "needs_review") } : null, closed: old?.po_no ?? null, twin: twin ?? null, fitting: candidates(file).map((o) => o.po_no), vendor: inv.vendor };
  const en = caseSays(r, g, "en"), nl = caseSays(r, g, "nl");
  if (!en || !nl) return null;
  const a = caseMail(r, g, company, "en"), b = caseMail(r, g, company, "nl"), facts: CaseFact[] = [];
  if (g.order) facts.push({ kind: "order", id: g.order.po_no, currency: g.order.currency, ordered: fromCents(g.order.ordered), received: fromCents(g.order.received), on_others: fromCents(g.order.drawn), also_on: g.order.also_on.slice(0, 5) });
  if (old) facts.push({ kind: "order", id: old.po_no, currency: old.currency, ordered: fromCents(old.ordered), received: fromCents(old.received), on_others: "0.00", also_on: [], closed: true });
  if (twin) facts.push({ kind: "invoice", id: twin.id, no: twin.invoice_no, currency: twin.currency, total: twin.total === null ? "" : fromCents(twin.total), date: twin.issue_date || twin.received_at.slice(0, 10), status: twin.status });
  return { step: r.step, why: r.why, by: r.by, model: r.model, made_at: r.at, facts, says: { en, nl }, act: caseAct(r, g), mail: a && b ? { en: a, nl: b } : null, note: a && b ? `Asked: ${en.h} ${en.p}`.slice(0, 480) : null };
}
