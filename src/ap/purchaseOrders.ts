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
import { legalName, skeleton } from "../policy/fraudCore.js";
import { namesOrder } from "./caseCore.js";
import type { ExpectedAmount } from "./checkerCore.js";

export class PoRefused extends Error {}

// Starts and ends with a letter or digit: the words an invoice is read in drop trailing punctuation (words()).
const PO_NO = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/._-]{1,38}[A-Za-z0-9]$/, "an order number of 3 to 40 letters, digits and / . _ -, starting and ending with a letter or digit");
const AMOUNT = z.string().regex(/^\d{1,12}\.\d{2}$/, "an amount like 1850.00");
const NewOrder = z.object({ po_no: PO_NO, vendor: z.string().trim().min(2).max(200), currency: z.string().regex(/^[A-Z]{3}$/), amount: AMOUNT, by: z.string().min(1).max(80) }).strict();
const Link = z.object({ invoice_id: z.string().regex(/^AP-\d{1,9}$/, "is an invoice"), po_no: PO_NO, by: z.string().min(1).max(80) }).strict();
const Unlink = Link.omit({ po_no: true });
/** `seen`: what was noted as received when the person looked; another sum since, and nothing is written. */
const Receipt = z.object({ po_no: PO_NO, amount: AMOUNT, seen: AMOUNT.optional(), by: z.string().min(1).max(80) }).strict();

function parsed<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new PoRefused(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

interface OrderRow { po_no: string; vendor: string; currency: string; ordered_cents: number; received_cents: number; status: "OPEN" | "CLOSED"; created_at: string }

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
  if (r.seen !== undefined && toCents(r.seen) !== o.received_cents) throw new PoRefused(`what came in on ${o.po_no} was noted by somebody else in the meantime: look at it again`);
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

/** One order as a person reads it: what was ordered, what arrived, what invoices drew on it and which. */
export interface PurchaseOrderView { po_no: string; vendor: string; currency: string; ordered: string; received: string; invoiced: string; status: "OPEN" | "CLOSED"; invoices: string[]; by: string; at: string }

/** The newest orders first, open ones before closed ones; at most `max`. */
export function purchaseOrders(db: DB, max = 500): { orders: PurchaseOrderView[]; total: number } {
  if (!hasTables(db)) return { orders: [], total: 0 };
  const rows = db.prepare("SELECT * FROM purchase_orders ORDER BY status = 'CLOSED', created_at DESC, po_no LIMIT ?").all(max) as (OrderRow & { created_by: string; created_at: string })[];
  const drew = db.prepare("SELECT l.invoice_id AS id FROM purchase_order_invoices l LEFT JOIN ap_invoices a ON a.id = l.invoice_id WHERE l.po_no = ? AND COALESCE(a.status, '') <> 'rejected' ORDER BY l.at, l.invoice_id");
  return {
    orders: rows.map((o) => ({ po_no: o.po_no, vendor: o.vendor, currency: o.currency, ordered: fromCents(o.ordered_cents), received: fromCents(o.received_cents), invoiced: fromCents(drawn(db, o.po_no, null)), status: o.status, invoices: (drew.all(o.po_no) as { id: string }[]).map((r) => r.id), by: o.created_by, at: o.created_at })),
    total: (db.prepare("SELECT COUNT(*) AS n FROM purchase_orders").get() as { n: number }).n,
  };
}

/** Whether an order recorded for one of `ordered` may be a supplier's: the same name, or one that only leaves the legal form out. */
export function ordersMayBeOf(ordered: Iterable<string>): (vendor: string) => boolean {
  const names = [...new Set(ordered)], same = new Set(names.map(skeleton)), short = new Set(names.map(legalName).filter(Boolean));
  return (vendor) => same.has(skeleton(vendor)) || short.has(legalName(vendor));
}
/** The supplier an order was recorded for, or null. */
export const orderVendor = (db: DB, poNo: string): string | null =>
  (db.prepare("SELECT vendor FROM purchase_orders WHERE upper(po_no) = upper(?)").get(poNo) as { vendor: string } | undefined)?.vendor ?? null;

/** The words of a text, split on anything but letters, digits and / . _ - (an order number's own characters), upper case. */
const words = (text: string): Set<string> => new Set(text.toUpperCase().split(/[^A-Z0-9/._-]+/).map((w) => w.replace(/[._/-]+$/, "")).filter(Boolean));

const hasTables = (db: DB) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'purchase_order_invoices'").get();

/** Every supplier name on record: the accounts on file (the replaced ones too), and the orders, closed ones too. */
function namesOnRecord(db: DB): string[] {
  let onFile: { name: string }[] = [];
  try { onFile = db.prepare("SELECT DISTINCT name FROM beneficiaries").all() as { name: string }[]; } catch { /* a ledger without beneficiaries: the orders alone */ }
  return [...onFile, ...(db.prepare("SELECT DISTINCT vendor AS name FROM purchase_orders").all() as { name: string }[])].map((r) => r.name);
}

/**
 * The supplier's open orders, and those of them the text names as a whole word. The supplier is the order's when the two
 * names read the same, or when one of them only leaves the legal form out ("Bergtex Textil" for "Bergtex Textil GmbH":
 * until 24 Dec 2026 that turned the match off) and no other supplier on record has that name with another form. Names
 * that differ in the form ("B.V." and "GmbH") are two suppliers when both are on record; when they are not, or when the
 * short name could be either of two, nobody can tell from the name: `unsure`, those orders, matched to nothing.
 */
function ordersFor(db: DB, vendor: string, text: string, status: OrderRow["status"] = "OPEN"): { open: OrderRow[]; named: OrderRow[]; unsure: OrderRow[] } {
  const all = db.prepare("SELECT * FROM purchase_orders WHERE status = ? ORDER BY po_no").all(status) as OrderRow[];
  const me = skeleton(vendor), short = legalName(vendor);
  const open: OrderRow[] = [], unsure: OrderRow[] = [];
  let record: Set<string> | null = null;
  // Each supplier's name is read once, however many orders it has (a list may bring thousands).
  const same = Object.create(null) as Record<string, string>, brief = Object.create(null) as Record<string, string>;
  for (const o of all) {
    const its = (same[o.vendor] ??= skeleton(o.vendor));
    if (its === me) { open.push(o); continue; }
    if (!short || (brief[o.vendor] ??= legalName(o.vendor)) !== short) continue;
    // The names on record that are this one with a legal form, as they read.
    record ??= new Set(namesOnRecord(db).filter((n) => legalName(n) === short).map(skeleton).filter((n) => n !== short));
    if (new Set([...record, me, its].filter((n) => n !== short)).size <= 1) open.push(o);
    else if (!(record.has(me) && record.has(its))) unsure.push(o);
  }
  const w = words(text);
  return { open, named: open.filter((o) => w.has(o.po_no.toUpperCase())), unsure };
}

/** Cents of an order already drawn by other invoices (not rejected), so a receipt is drawn down once. */
function drawn(db: DB, poNo: string, selfId: string | null): number {
  const r = db.prepare(`SELECT COALESCE(SUM(l.cents), 0) AS n FROM purchase_order_invoices l LEFT JOIN ap_invoices a ON a.id = l.invoice_id
    WHERE l.po_no = ? AND l.invoice_id <> ? AND COALESCE(a.status, '') <> 'rejected'`).get(poNo, selfId ?? "") as { n: number };
  return r.n;
}

/** The order a person said this invoice is for (linkByPerson), while that link stands: taking it back ends it, and so do a correction of the invoice and the closing of that order. */
export const PO_LINKED = "po.linked", PO_UNLINKED = "po.unlinked";
export function linkedOrder(db: DB, invoiceId: string): string | null {
  // The last word counts, not the last link: one that ended never comes back by itself.
  const said = db.prepare("SELECT event, json_extract(payload_json, '$.po_no') AS po FROM audit_log WHERE event IN (?, ?, 'ap.corrected') AND subject = ? ORDER BY seq DESC LIMIT 1").get(PO_LINKED, PO_UNLINKED, invoiceId) as { event: string; po: string | null } | undefined;
  return said?.event === PO_LINKED && said.po && db.prepare("SELECT 1 FROM purchase_order_invoices l JOIN purchase_orders o ON o.po_no = l.po_no WHERE l.invoice_id = ? AND l.po_no = ? AND o.status = 'OPEN'").get(invoiceId, said.po) ? said.po : null;
}

/** The same for its page: which order, who said so, and whether that can still be taken back (unlinkByPerson). */
export function linkedView(db: DB, inv: { id: string; status: string; proposal_id: string | null }): { po_no: string; by: string; can: boolean } | null {
  const po = hasTables(db) ? linkedOrder(db, inv.id) : null; if (!po) return null;
  const r = db.prepare("SELECT json_extract(payload_json, '$.by') AS by FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(PO_LINKED, inv.id) as { by: string | null };
  return { po_no: po, by: r.by ?? "", can: ["needs_review", "ready"].includes(inv.status) && !inv.proposal_id };
}

/**
 * The one open order an invoice is about, or null: the one its text names, else the one a person said it is for. The one answer
 * for what it may ask (orderExpected) and for what it uses up (linkInvoiceToOrder), so that no receipt carries two payments.
 */
function orderOf(db: DB, f: { open: OrderRow[]; named: OrderRow[] }, selfId: string | null): OrderRow | null {
  if (f.named.length === 1) return f.named[0]!;
  const said = selfId ? linkedOrder(db, selfId) : null;
  return (said && f.open.find((o) => o.po_no === said)) || null;
}

/** An open order of this very supplier and what is left of it, in cents. `left`: what came in and no other invoice asked; `room`: the same of what was ordered. */
export interface ClosedOrder { po_no: string; currency: string; ordered: number; received: number }
export interface OpenOrder { po_no: string; currency: string; ordered: number; received: number; drawn: number; left: number; room: number; at: string }
/**
 * The open orders that are surely this supplier's, and the one the invoice is for: named in its text, or said by a person.
 * `unsure`: there are orders of a name that may be another supplier's. Never one that is closed, or anybody else's.
 */
export function openOrdersOf(db: DB, vendor: string, text: string, selfId: string): { orders: OpenOrder[]; named: string[]; unsure: boolean; /** This supplier's closed orders, also one of a name that may be its own. */ closed: ClosedOrder[] } {
  if (!hasTables(db)) return { orders: [], named: [], unsure: false, closed: [] };
  const f = ordersFor(db, vendor, text), { open, named, unsure } = f, mine = orderOf(db, f, selfId), old = ordersFor(db, vendor, "", "CLOSED");
  const orders = open.map((o): OpenOrder => { const d = drawn(db, o.po_no, selfId); return { po_no: o.po_no, currency: o.currency, ordered: o.ordered_cents, received: o.received_cents, drawn: d, left: Math.max(0, o.received_cents - d), room: Math.max(0, o.ordered_cents - d), at: o.created_at }; });
  return { orders, named: mine ? [mine.po_no] : named.map((o) => o.po_no), unsure: unsure.length > 0, closed: [...old.open, ...old.unsure].map((o) => ({ po_no: o.po_no, currency: o.currency, ordered: o.ordered_cents, received: o.received_cents })) };
}
/** The other invoices that draw on an order, the newest first. */
export const drawnBy = (db: DB, poNo: string, selfId: string): string[] =>
  (db.prepare("SELECT l.invoice_id AS id FROM purchase_order_invoices l LEFT JOIN ap_invoices a ON a.id = l.invoice_id WHERE l.po_no = ? AND l.invoice_id <> ? AND COALESCE(a.status, '') <> 'rejected' ORDER BY l.at DESC, l.invoice_id DESC").all(poNo, selfId) as { id: string }[]).map((r) => r.id);

/**
 * A person says which order an invoice is for, where its text names none of them, or several (1 Jan 2027, docs/casework.md).
 * Only an invoice that waits for exactly that, and only an open order of this very supplier, in the same currency,
 * with that much left. It changes no amount: what the invoice may ask is still what came in on that order, less what other invoices
 * asked, and every check runs again. `text`: its words as the checks read them (./checkedWords.ts); null, and nobody can say that it names
 * none. The caller asks one at a time, so of two people the second finds what the first did.
 */
export function linkByPerson(db: DB, a: z.input<typeof Link>, text: string | null, now: Date): void {
  const l = parsed(Link, a), inv = db.prepare("SELECT vendor, currency, total, status, doc_kind, findings_json FROM ap_invoices WHERE id = ?").get(l.invoice_id) as { vendor: string; currency: string; total: string; status: string; doc_kind: string; findings_json: string } | undefined;
  if (!inv) throw new PoRefused(`no invoice ${l.invoice_id}`);
  if (inv.status !== "needs_review" || inv.doc_kind !== "invoice" || !(JSON.parse(inv.findings_json) as { code: string; level: string }[]).some((f) => (f.code === "amount_not_expected" || f.code === ORDER_CLOSED) && f.level === "review")) throw new PoRefused(`${l.invoice_id} does not wait for an order`);
  const had = linkedOrder(db, l.invoice_id);
  if (had) throw new PoRefused(`${l.invoice_id} is linked to order ${had} already`);
  if (text === null) throw new PoRefused(`the words of ${l.invoice_id} cannot be read, so nobody can tell which order it names`);
  const { open, named } = ordersFor(db, inv.vendor, text), o = open.find((x) => x.po_no.toUpperCase() === l.po_no.toUpperCase());
  if (!o) throw new PoRefused(`${l.po_no} is no open purchase order of this supplier`);
  if (named.length === 1) throw new PoRefused(`${l.invoice_id} names order ${named[0]!.po_no} itself`);
  const old = named.length ? undefined : ((c) => [...c.open, ...c.unsure].find((x) => namesOrder(text, x.po_no)))(ordersFor(db, inv.vendor, text, "CLOSED"));
  if (old) throw new PoRefused(`${l.invoice_id} names order ${old.po_no}, which is closed`);
  if (o.currency !== inv.currency) throw new PoRefused(`${o.po_no} is in ${o.currency} and this invoice is not`);
  const left = Math.max(0, o.ordered_cents - drawn(db, o.po_no, l.invoice_id));
  if (!AMOUNT.safeParse(inv.total).success || toCents(inv.total) > left) throw new PoRefused(`${l.invoice_id} asks ${inv.currency} ${inv.total}, and ${o.currency} ${fromCents(left)} is left of order ${o.po_no}`);
  db.transaction(() => {
    draw(db, l.invoice_id, o, inv.total, inv.currency, now);
    audit(db, "human", PO_LINKED, l.invoice_id, { po_no: o.po_no, vendor: o.vendor, by: l.by }, now);
  })();
}

/** A person takes a wrong link back, while nothing of the invoice is filed for payment: every check runs again, and it waits as it did. */
export function unlinkByPerson(db: DB, a: z.input<typeof Unlink>, now: Date): string {
  const l = parsed(Unlink, a), had = linkedOrder(db, l.invoice_id), inv = db.prepare("SELECT status, proposal_id FROM ap_invoices WHERE id = ?").get(l.invoice_id) as { status: string; proposal_id: string | null } | undefined;
  if (!had || !inv) throw new PoRefused(`${l.invoice_id} is linked to no order by a person`);
  if (!["needs_review", "ready"].includes(inv.status) || inv.proposal_id) throw new PoRefused(`${l.invoice_id} is filed for payment, paid or closed: its order is not changed any more`);
  db.transaction(() => {
    db.prepare("DELETE FROM purchase_order_invoices WHERE invoice_id = ?").run(l.invoice_id);
    audit(db, "human", PO_UNLINKED, l.invoice_id, { po_no: had, by: l.by }, now);
  })();
  return had;
}

/** A bill that waited for its order when that was closed (1 Jan 2027): closing an order never lets one go. A person ends this hold as any other that a look answers (src/lib/holdClear.ts). */
export const ORDER_CLOSED = "order_closed";
/**
 * That finding, for a bill that the order check holds or held when it was last checked; null: no order it may have waited for was closed since it came in, or
 * it is now about an open one that it names alone or that a person linked it to. So goods that come in on its own order, and a person's link, free it as before.
 * An order closed before the bill came in holds nothing: by the order of the audit log, for a clock may step back. `holds`: the order check holds it now too: of an open order that it names, that says more.
 * `was`: the order this finding named before; it stands also where the log does not reach back to its closing. `waits`: it waited until this very check; else
 * it did once, before a person corrected it (waitedBefore): then it holds only what did not come in, and not one that draws on an open order since.
 */
export function closedWhileHeld(db: DB, inv: { id: string; vendor: string; currency: string; total: string }, text: string, { holds, waits, was }: { holds: boolean; waits: boolean; was?: string | undefined }): { code: typeof ORDER_CLOSED; level: "review"; detail: string; po_no: string } | null {
  if (!hasTables(db)) return null;
  const f = ordersFor(db, inv.vendor, text), old = ordersFor(db, inv.vendor, text, "CLOSED"), all = [...old.open, ...old.unsure];
  if (!all.length) return null;
  const late = (db.prepare("SELECT upper(subject) AS po FROM audit_log WHERE event = 'po.closed' AND seq > COALESCE((SELECT MIN(seq) FROM audit_log WHERE event = 'ap.received' AND subject = ?), 0) ORDER BY seq DESC").all(inv.id) as { po: string }[]).map((r) => r.po);
  if (was) late.push(was.toUpperCase());
  const shut = [...new Set(late)].flatMap((po) => all.filter((o) => o.po_no.toUpperCase() === po));
  const drew = (db.prepare("SELECT po_no FROM purchase_order_invoices WHERE invoice_id = ?").get(inv.id) as { po_no: string } | undefined)?.po_no, named = shut.filter((o) => namesOrder(text, o.po_no)), its = named.find((o) => o.po_no === drew) ?? named[0];
  if (holds && f.named.length === 1) return null;
  // Open orders are left: only what its own text says of a closed one counts beside them.
  if ((f.open.length || f.unsure.length) && !its) return null;
  if (f.named.length !== 1 && linkedOrder(db, inv.id)) return null;
  if (!waits && f.open.some((o) => o.po_no === drew)) return null;
  const of = its ?? shut.find((o) => o.po_no === drew) ?? shut[0];
  if (!of) return null;
  const sure = !!its || of.po_no === drew;
  if (!waits && sure && leftFor(db, of, inv)) return null;
  const short = sure && of.currency === inv.currency && AMOUNT.safeParse(inv.total).success ? toCents(inv.total) - Math.max(0, of.received_cents - drawn(db, of.po_no, inv.id)) : 0;
  return { code: "order_closed", level: "review", po_no: of.po_no, detail: `order ${of.po_no} is closed${short > 0 ? `; ${of.currency} ${fromCents(short)} of this bill never came in` : sure ? "; a person looks whether this bill is still right" : ", and nobody said which order this bill is for"}` };
}

/** Whether a person corrected this bill while it waited for its order (./correct.ts): with another name or amount that is no more to be seen on the bill. */
export const waitedBefore = (db: DB, invoiceId: string): boolean =>
  !!db.prepare("SELECT 1 FROM audit_log WHERE event = 'ap.corrected' AND subject = ? AND json_extract(payload_json, '$.waited_for_order') = 1 LIMIT 1").get(invoiceId);
/** Whether what came in on this order, and no other bill asked, covers the bill. */
const leftFor = (db: DB, o: OrderRow, inv: { id: string | null; currency: string; total: string }): boolean =>
  o.currency === inv.currency && AMOUNT.safeParse(inv.total).success && toCents(inv.total) <= o.received_cents - drawn(db, o.po_no, inv.id);
/** The closed order that a bill names where it is about no open one, and whether its goods came in and are still to be asked for: the honest last bill. */
function closedOf(db: DB, inv: { id: string | null; vendor: string; currency: string; total: string }, text: string): { order: OrderRow; fits: boolean } | null {
  if (orderOf(db, ordersFor(db, inv.vendor, text), inv.id)) return null;
  const old = ordersFor(db, inv.vendor, text, "CLOSED"), named = old.open.filter((o) => namesOrder(text, o.po_no)), drew = inv.id ? (db.prepare("SELECT po_no FROM purchase_order_invoices WHERE invoice_id = ?").get(inv.id) as { po_no: string } | undefined)?.po_no : undefined;
  const fit = named.filter((o) => leftFor(db, o, inv)), order = fit.find((o) => o.po_no === drew) ?? fit[0] ?? named[0] ?? old.unsure.find((o) => namesOrder(text, o.po_no));
  return order ? { order, fits: fit.length > 0 } : null;
}
/** A bill that never waited and names an order that is closed (1 Jan 2027): a remark, not a hold. It is never paid without a signature; the words are the Caseworker's (./caseWords.ts). */
export function closedNote(db: DB, inv: { id: string | null; vendor: string; currency: string; total: string }, text: string): { code: typeof ORDER_CLOSED; level: "warn"; detail: string; po_no: string } | null {
  const c = hasTables(db) ? closedOf(db, inv, text) : null;
  return c && !c.fits ? { code: "order_closed", level: "warn", po_no: c.order.po_no, detail: `It names order ${c.order.po_no}, which is closed.` } : null;
}

/** Everything orderExpected reads of a supplier's open orders beside the invoice's own text; null when it has none. */
export function ordersNow(db: DB, vendor: string, selfId: string): unknown[] | null {
  if (!hasTables(db)) return null;
  const { open, unsure } = ordersFor(db, vendor, "");
  const as = (sure: boolean) => (o: OrderRow) => [o.po_no, o.vendor, o.currency, o.ordered_cents, o.received_cents, drawn(db, o.po_no, selfId), sure];
  return open.length + unsure.length ? [...open.map(as(true)), ...unsure.map(as(false))] : null;
}

/**
 * What an invoice of `vendor` (in `currency`, the reading's) whose text is `text` is expected to ask, from the
 * supplier's open purchase orders; null only when the supplier has none. Three-way match: the one order it names, as
 * received so far less what other invoices already drew on it. A supplier with an open order whose invoice names none
 * of them, or more than one, expects nothing (EUR 0.00): a person sees which order it is for (the supplier cannot turn
 * the check off by leaving the number out). The same when only orders of a supplier that may be this one are open: a
 * person says whether it is (its account on file under its own name settles it). `selfId`: this invoice, when it is already stored (its own draw is not
 * counted against it).
 */
export function orderExpected(db: DB, vendor: string, text: string, currency = "", selfId: string | null = null): ExpectedAmount | null {
  if (!hasTables(db)) return null;
  const f = ordersFor(db, vendor, text), { open, named, unsure } = f, o = orderOf(db, f, selfId);
  if (open.length === 0) {
    if (unsure.length === 0) return null;
    const cur = /^[A-Z]{3}$/.test(currency) ? currency : unsure[0]!.currency;
    return { source: "purchase_order", currency: cur, amount: "0.00", reference: `${unsure.map((o) => `${o.po_no} is for ${o.vendor}`).slice(0, 3).join(", ")}, which may be another supplier than the one on this invoice: a person looks which it is` };
  }
  if (!o) {
    // A few by number, the rest counted: a list may have brought thousands.
    const few = (l: OrderRow[]) => [...l.slice(0, 5).map((o) => o.po_no), ...(l.length > 5 ? [`+${l.length - 5}`] : [])].join(", ");
    const cur = /^[A-Z]{3}$/.test(currency) ? currency : open[0]!.currency;
    const reference = named.length === 0 ? `none of the supplier's open orders (${few(open)}) is named` : `it names ${named.length} open orders (${few(named)})`;
    return { source: "purchase_order", currency: cur, amount: "0.00", reference };
  }
  const before = drawn(db, o.po_no, selfId);
  const left = Math.max(0, o.received_cents - before);
  const got = o.received_cents === 0 ? "nothing received yet"
    : o.received_cents === o.ordered_cents ? "received in full"
    : `${o.currency} ${fromCents(o.received_cents)} of ${o.currency} ${fromCents(o.ordered_cents)} received`;
  const reference = `${o.po_no}, ${got}${before > 0 ? `, ${o.currency} ${fromCents(before)} already invoiced` : ""}`;
  return { source: "purchase_order", currency: o.currency, amount: fromCents(left), reference };
}

/**
 * Records that a stored invoice draws on the one open order it is about (orderOf: its total, in the order's currency), once. One that
 * is about none, or several, draws on nothing new: what it drew before stays drawn. When the order it is about is another one now (the
 * one it names was recorded later, or one of two was closed), what it drew moves there, in the same step as the check that says so
 * (./inbox.ts). The last bill of an order that was closed after its goods came in draws on that one, so the next bill on them is told apart. Called by the inbox right after the invoice is stored or checked.
 */
export function linkInvoiceToOrder(db: DB, invoiceId: string, vendor: string, text: string, total: string, currency: string, now: Date): void {
  if (!hasTables(db)) return;
  const last = closedOf(db, { id: invoiceId, vendor, currency, total }, text), o = orderOf(db, ordersFor(db, vendor, text), invoiceId) ?? (last?.fits ? last.order : null);
  if (o) draw(db, invoiceId, o, total, currency, now);
}
function draw(db: DB, invoiceId: string, o: OrderRow, total: string, currency: string, now: Date): void {
  // A total in the order's currency draws itself; one in another currency, or not readable, draws everything the order
  // has left, so no later invoice is checked against a receipt this one may already claim.
  const cents = o.currency === currency && /^\d{1,12}\.\d{2}$/.test(total) ? toCents(total) : Math.max(0, o.ordered_cents - drawn(db, o.po_no, invoiceId));
  db.prepare("INSERT INTO purchase_order_invoices (invoice_id, po_no, cents, at) VALUES (?, ?, ?, ?) ON CONFLICT (invoice_id) DO UPDATE SET po_no = excluded.po_no, cents = excluded.cents, at = excluded.at WHERE po_no <> excluded.po_no").run(invoiceId, o.po_no, cents, now.toISOString());
}

// ---- Import from an ERP's export (P13-011) ------------------------------------------------------------------------
//
// Orders typed one by one do not scale past a few a month. `importPurchaseOrdersCsv` takes the purchase orders an
// accounting system or ERP exports as CSV (Exact Online, AFAS, Twinfield, Xero and QuickBooks all export them): a header
// row naming at least po_no, vendor, currency and amount (and, optionally, received: what arrived against it), one order
// a row. The file is data from outside: every row is checked as one typed by hand would be (zod, the same rules), and
// the whole file goes in, or nothing does: one bad row, or an order already recorded, refuses the file with the rows'
// numbers. Each order and receipt is in the audit log as `po.added` and `po.received`, with the import named.

export const PO_IMPORT_MAX_ROWS = 5_000;
const HEADERS: Record<string, string[]> = {
  po_no: ["po_no", "po", "po number", "order", "order number", "ordernummer", "inkoopordernummer", "purchase order"],
  vendor: ["vendor", "supplier", "leverancier", "crediteur", "contact"],
  currency: ["currency", "valuta", "currency code"],
  amount: ["amount", "total", "bedrag", "totaal", "order total"],
  received: ["received", "ontvangen", "received amount"],
};

/** RFC 4180 CSV: fields in double quotes may hold commas, quotes ("") and line breaks; a comma or semicolon separates. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, "");
  const first = t.split(/\r?\n/, 1)[0] ?? "";
  const sep = (first.match(/;/g) ?? []).length > (first.match(/,/g) ?? []).length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) {
      if (ch === '"') { if (t[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(field); field = ""; if (row.some((f) => f.trim() !== "")) rows.push(row); row = []; }
    else field += ch;
  }
  if (quoted) throw new PoRefused("the CSV ends inside a quoted field");
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

/** "1850.00", "1850,00" or "1850": an amount as the rules take it ("1850.00"); thousands separators are refused, not guessed. */
const amountOf = (v: string): string => {
  const s = v.trim();
  const m = /^(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(s);
  return m ? `${m[1]}.${(m[2] ?? "").padEnd(2, "0")}` : s;
};

/**
 * Imports a CSV export of purchase orders, all or nothing. Returns what was added. Refused (PoRefused, nothing
 * written): no header with the four columns, too many rows, any row that fails the rules or repeats an order number,
 * or an order already recorded.
 */
export function importPurchaseOrdersCsv(db: DB, csv: string, a: { by: string; source: string }, now: Date): { added: number; received: number } {
  if (csv.length > 5 * 1024 * 1024) throw new PoRefused("the file is larger than 5 MB");
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new PoRefused("the CSV has no orders (a header row, then one order a row)");
  const head = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (k: string) => head.findIndex((h) => HEADERS[k]!.includes(h));
  const at = { po_no: col("po_no"), vendor: col("vendor"), currency: col("currency"), amount: col("amount"), received: col("received") };
  const lacking = (["po_no", "vendor", "currency", "amount"] as const).filter((k) => at[k] < 0);
  if (lacking.length) throw new PoRefused(`the header names no column for ${lacking.join(", ")}`);
  if (rows.length - 1 > PO_IMPORT_MAX_ROWS) throw new PoRefused(`at most ${PO_IMPORT_MAX_ROWS} orders in one file`);
  const by = `${a.by.slice(0, 50)} (import: ${a.source.replace(/[^\w .-]/g, "").slice(0, 25)})`;
  const problems: string[] = [];
  const orders: { o: z.infer<typeof NewOrder>; received: string | null; line: number }[] = [];
  const seen = new Set<string>();
  rows.slice(1).forEach((r, i) => {
    const line = i + 2, cell = (j: number) => (j >= 0 ? (r[j] ?? "").trim() : "");
    const o = NewOrder.safeParse({ po_no: cell(at.po_no), vendor: cell(at.vendor), currency: cell(at.currency).toUpperCase(), amount: amountOf(cell(at.amount)), by });
    if (!o.success) { problems.push(`row ${line}: ${o.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`); return; }
    if (toCents(o.data.amount) <= 0) { problems.push(`row ${line}: an order is for more than nothing`); return; }
    const key = o.data.po_no.toUpperCase();
    if (seen.has(key)) { problems.push(`row ${line}: order ${o.data.po_no} is in the file twice`); return; }
    seen.add(key);
    if (db.prepare("SELECT 1 FROM purchase_orders WHERE upper(po_no) = upper(?)").get(o.data.po_no)) { problems.push(`row ${line}: purchase order ${o.data.po_no} is already recorded`); return; }
    const rec = cell(at.received);
    let received: string | null = null;
    if (rec !== "" && amountOf(rec) !== "0.00") {
      if (!AMOUNT.safeParse(amountOf(rec)).success) { problems.push(`row ${line}: received is not an amount like 1850.00`); return; }
      if (toCents(amountOf(rec)) > toCents(o.data.amount)) { problems.push(`row ${line}: more received than ordered`); return; }
      received = amountOf(rec);
    }
    orders.push({ o: o.data, received, line });
  });
  if (problems.length) throw new PoRefused(`nothing was imported: ${problems.slice(0, 10).join(" | ")}${problems.length > 10 ? ` (and ${problems.length - 10} more)` : ""}`);
  let received = 0;
  db.transaction(() => {
    for (const x of orders) {
      addPurchaseOrder(db, x.o, now);
      if (x.received) { recordReceipt(db, { po_no: x.o.po_no, amount: x.received, by }, now); received++; }
    }
  })();
  return { added: orders.length, received };
}
