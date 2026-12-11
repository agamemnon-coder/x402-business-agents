// Purchase orders and goods receipts (P13-011, three-way match). A company records an order (its number, the supplier,
// the amount) and what arrived against it; an invoice that names an open order of the same supplier, as a whole word
// of its text, is checked against what was RECEIVED: src/ap/checks.ts hands it to the checks as the expected amount
// (source purchase_order), and codeRequires (src/ap/checkerCore.ts) holds an invoice that asks more than that for a
// person. Nothing received yet is EUR 0.00 expected: the whole invoice waits. Order numbers, names and amounts are data,
// checked here (zod) before anything is written; every change is in the audit log.
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { skeleton } from "../policy/fraudCore.js";
import type { ExpectedAmount } from "./checkerCore.js";

export class PoRefused extends Error {}

// Starts and ends with a letter or digit: the words an invoice is read in drop trailing punctuation (words()).
const PO_NO = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/._-]{1,38}[A-Za-z0-9]$/, "an order number of 3 to 40 letters, digits and / . _ -, starting and ending with a letter or digit");
const AMOUNT = z.string().regex(/^\d{1,12}\.\d{2}$/, "an amount like 1850.00");
const NewOrder = z.object({ po_no: PO_NO, vendor: z.string().trim().min(2).max(200), currency: z.string().regex(/^[A-Z]{3}$/), amount: AMOUNT, by: z.string().min(1).max(80) }).strict();
const Receipt = z.object({ po_no: PO_NO, amount: AMOUNT, by: z.string().min(1).max(80) }).strict();

function parsed<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new PoRefused(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

interface OrderRow { po_no: string; vendor: string; currency: string; ordered_cents: number; received_cents: number; status: "OPEN" | "CLOSED" }

export function addPurchaseOrder(db: DB, a: z.input<typeof NewOrder>, now: Date): void {
  const o = parsed(NewOrder, a);
  const cents = toCents(o.amount);
  if (cents <= 0) throw new PoRefused("an order is for more than nothing");
  if (db.prepare("SELECT 1 FROM purchase_orders WHERE upper(po_no) = upper(?)").get(o.po_no)) throw new PoRefused(`purchase order ${o.po_no} is already recorded`);
  const iso = now.toISOString();
  db.transaction(() => {
    db.prepare("INSERT INTO purchase_orders (po_no, vendor, currency, ordered_cents, received_cents, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 'OPEN', ?, ?, ?)")
      .run(o.po_no, o.vendor, o.currency, cents, o.by, iso, iso);
    audit(db, "human", "po.added", o.po_no, { vendor: o.vendor, currency: o.currency, amount: o.amount, by: o.by }, now);
  })();
}

export function recordReceipt(db: DB, a: z.input<typeof Receipt>, now: Date): void {
  const r = parsed(Receipt, a);
  const cents = toCents(r.amount);
  if (cents <= 0) throw new PoRefused("a receipt is for more than nothing");
  const o = db.prepare("SELECT * FROM purchase_orders WHERE upper(po_no) = upper(?) AND status = 'OPEN'").get(r.po_no) as OrderRow | undefined;
  if (!o) throw new PoRefused(`no open purchase order ${r.po_no}`);
  if (o.received_cents + cents > o.ordered_cents) throw new PoRefused(`${o.currency} ${fromCents(o.received_cents + cents)} received would be more than was ordered (${o.currency} ${fromCents(o.ordered_cents)})`);
  db.transaction(() => {
    db.prepare("UPDATE purchase_orders SET received_cents = received_cents + ?, updated_at = ? WHERE po_no = ?").run(cents, now.toISOString(), o.po_no);
    audit(db, "human", "po.received", o.po_no, { amount: r.amount, currency: o.currency, by: r.by }, now);
  })();
}

export function closePurchaseOrder(db: DB, a: { po_no: string; by: string }, now: Date): void {
  const po = parsed(PO_NO, a.po_no);
  const changed = db.prepare("UPDATE purchase_orders SET status = 'CLOSED', updated_at = ? WHERE upper(po_no) = upper(?) AND status = 'OPEN'").run(now.toISOString(), po).changes;
  if (changed !== 1) throw new PoRefused(`no open purchase order ${po}`);
  audit(db, "human", "po.closed", po, { by: a.by.slice(0, 80) }, now);
}

/** The words of a text, split on anything but letters, digits and / . _ - (an order number's own characters), upper case. */
const words = (text: string): Set<string> => new Set(text.toUpperCase().split(/[^A-Z0-9/._-]+/).map((w) => w.replace(/[._/-]+$/, "")).filter(Boolean));

const hasTables = (db: DB) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'purchase_order_invoices'").get();

/** The supplier's open orders, and those of them the text names as a whole word. */
function ordersFor(db: DB, vendor: string, text: string): { open: OrderRow[]; named: OrderRow[] } {
  const open = (db.prepare("SELECT * FROM purchase_orders WHERE status = 'OPEN' ORDER BY po_no").all() as OrderRow[]).filter((o) => skeleton(o.vendor) === skeleton(vendor));
  const w = words(text);
  return { open, named: open.filter((o) => w.has(o.po_no.toUpperCase())) };
}

/** Cents of an order already drawn by other invoices (not rejected), so a receipt is drawn down once. */
function drawn(db: DB, poNo: string, selfId: string | null): number {
  const r = db.prepare(`SELECT COALESCE(SUM(l.cents), 0) AS n FROM purchase_order_invoices l LEFT JOIN ap_invoices a ON a.id = l.invoice_id
    WHERE l.po_no = ? AND l.invoice_id <> ? AND COALESCE(a.status, '') <> 'rejected'`).get(poNo, selfId ?? "") as { n: number };
  return r.n;
}

/**
 * What an invoice of `vendor` (in `currency`, the reading's) whose text is `text` is expected to ask, from the
 * supplier's open purchase orders; null only when the supplier has none. Three-way match: the one order it names, as
 * received so far less what other invoices already drew on it. A supplier with an open order whose invoice names none
 * of them, or more than one, expects nothing (EUR 0.00): a person sees which order it is for (the supplier cannot turn
 * the check off by leaving the number out). `selfId`: this invoice, when it is already stored (its own draw is not
 * counted against it).
 */
export function orderExpected(db: DB, vendor: string, text: string, currency = "", selfId: string | null = null): ExpectedAmount | null {
  if (!hasTables(db)) return null;
  const { open, named } = ordersFor(db, vendor, text);
  if (open.length === 0) return null;
  if (named.length !== 1) {
    const cur = /^[A-Z]{3}$/.test(currency) ? currency : open[0]!.currency;
    const reference = named.length === 0 ? `none of the supplier's open orders (${open.map((o) => o.po_no).join(", ")}) is named` : `it names ${named.length} open orders (${named.map((o) => o.po_no).join(", ")})`;
    return { source: "purchase_order", currency: cur, amount: "0.00", reference };
  }
  const o = named[0]!;
  const before = drawn(db, o.po_no, selfId);
  const left = Math.max(0, o.received_cents - before);
  const got = o.received_cents === 0 ? "nothing received yet"
    : o.received_cents === o.ordered_cents ? "received in full"
    : `${o.currency} ${fromCents(o.received_cents)} of ${o.currency} ${fromCents(o.ordered_cents)} received`;
  const reference = `${o.po_no}, ${got}${before > 0 ? `, ${o.currency} ${fromCents(before)} already invoiced` : ""}`;
  return { source: "purchase_order", currency: o.currency, amount: fromCents(left), reference };
}

/**
 * Records that a stored invoice draws on the one open order it names (its total, in the order's currency), once. An
 * invoice naming none, or several, draws on none. Called by the inbox right after the invoice is stored.
 */
export function linkInvoiceToOrder(db: DB, invoiceId: string, vendor: string, text: string, total: string, currency: string, now: Date): void {
  if (!hasTables(db)) return;
  const { named } = ordersFor(db, vendor, text);
  if (named.length !== 1) return;
  const o = named[0]!;
  // A total in the order's currency draws itself; one in another currency, or not readable, draws everything the order
  // has left, so no later invoice is checked against a receipt this one may already claim.
  const cents = o.currency === currency && /^\d{1,12}\.\d{2}$/.test(total) ? toCents(total) : Math.max(0, o.ordered_cents - drawn(db, o.po_no, invoiceId));
  db.prepare("INSERT OR IGNORE INTO purchase_order_invoices (invoice_id, po_no, cents, at) VALUES (?, ?, ?, ?)").run(invoiceId, o.po_no, cents, now.toISOString());
}
