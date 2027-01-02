// The read API: everything the company's apps, its accountant and its ERP connectors ask for, as JSON. Reports are
// computed by the same functions the runner uses (src/ledger/reports.ts), over the cloud's copy of the ledger.

import { paidTwice, unsureOf } from "./stands.js";
import { creditStands } from "../../src/lib/creditNote.js";
import { isBill } from "../../src/lib/isBill.js";
import { ageingFrom, balanceSheetFrom, isClosingKey, profitAndLossFrom, quarterRange, trialFrom, vatOverviewFrom, type PostedLine } from "../../src/ledger/reports.js";
import { BILLS_TO_COME } from "../../src/ledger/accounts.js";
import { totalsOf, type TxRow } from "../../src/money/registerShape.js";
import type { Cond, TenantDb, Where } from "./tenant.js";

export class BadRequest extends Error { readonly status: number = 400; }
/** A document the malware scan refused (./engine/inboxRefusal.ts): 422, or 503 while the virus check does not answer. */
export class FileRefused extends BadRequest { constructor(override readonly status: 422 | 503, message: string) { super(message); } }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: string | null, what: string): string | null => {
  if (v === null || v === "") return null;
  if (!DAY.test(v)) throw new BadRequest(`${what} must be a day like 2026-11-30`);
  return v;
};

export interface Page<T> { items: T[]; next_cursor: string | null }

/** Cursor pagination over a sortable key: the cursor is the last key of the page before. */
export async function paged<T extends Record<string, unknown>>(db: TenantDb, table: Parameters<TenantDb["select"]>[0], key: string, where: Where, q: URLSearchParams, shape: (r: T) => unknown): Promise<Page<unknown>> {
  const limit = Math.max(1, Math.min(200, Number(q.get("limit") ?? 50) || 50));
  const cursor = q.get("cursor");
  const w: Where = { ...where, ...(cursor ? { [key]: { op: ">", v: cursor } as Cond } : {}) };
  const rows = await db.select<T>(table, w, { order: [key], limit: limit + 1 });
  const more = rows.length > limit;
  const items = rows.slice(0, limit);
  return { items: items.map(shape), next_cursor: more ? String(items[items.length - 1]![key]) : null };
}

const parse = (r: { body_json: string }) => JSON.parse(r.body_json) as Record<string, unknown>;

export async function listInvoices(db: TenantDb, q: URLSearchParams): Promise<Page<unknown>> {
  const where: Where = {};
  const status = q.get("status");
  if (status) {
    if (!/^[a-z_]{2,40}$/.test(status)) throw new BadRequest("status is a word like ready or paid");
    where.status = status;
  }
  const from = day(q.get("due_from"), "due_from");
  const to = day(q.get("due_to"), "due_to");
  // Two bounds on one column: filtered after the read, inside the page's own window.
  if (from) where.due_date = { op: ">=", v: from };
  const page = await paged<{ id: string; version: number; body_json: string; due_date: string }>(db, "invoices", "id", where, q, (r) => ({ ...parse(r), id: r.id, version: r.version }));
  if (to) page.items = page.items.filter((i) => String((i as { due_date?: string }).due_date ?? "") <= to);
  return page;
}

export async function oneInvoice(db: TenantDb, id: string): Promise<unknown | null> {
  const r = await db.one<{ id: string; version: number; body_json: string }>("invoices", { id });
  if (!r) return null;
  const history = await db.select<{ version: number; replaced_at: string }>("object_history", { kind: "invoice", id }, { order: ["version"] });
  const body = parse(r) as Record<string, unknown>;
  // Why its payment was paid as it was, or refused (src/payouts/rationale.ts): the newest payment.rationale audit row of
  // its payment, as the runner or the engine stored it; null before there is one.
  const pid = typeof body.proposal_id === "string" ? body.proposal_id : null;
  const why = pid ? (await db.select<{ payload_json: string }>("audit_rows", { event: "payment.rationale", subject: pid }, { order: ["seq"], desc: true, limit: 1 }))[0] : undefined;
  const rationale = ((): unknown => { try { return why ? JSON.parse(why.payload_json) : null; } catch { return null; } })();
  return { ...body, id: r.id, version: r.version, earlier_versions: history.map((h) => ({ version: h.version, replaced_at: h.replaced_at })), rationale };
}

export async function invoiceDocument(db: TenantDb, id: string): Promise<{ blob_key: string; filename: string; mime: string } | null> {
  const inv = await db.one<{ doc_sha256: string }>("invoices", { id });
  if (!inv) return null;
  return db.one<{ blob_key: string; filename: string; mime: string }>("documents", { sha256: inv.doc_sha256 });
}

export async function listVendors(db: TenantDb, q: URLSearchParams): Promise<Page<unknown>> {
  return paged<{ id: string; version: number; body_json: string }>(db, "vendors", "id", {}, q, (r) => ({ ...parse(r), id: r.id, version: r.version }));
}

export async function listPayments(db: TenantDb, q: URLSearchParams): Promise<Page<unknown>> {
  return paged<{ id: string; version: number; body_json: string }>(db, "payments", "id", {}, q, (r) => ({ ...parse(r), id: r.id, version: r.version }));
}

export async function ledgerEntries(db: TenantDb, q: URLSearchParams): Promise<Page<unknown>> {
  const from = day(q.get("from"), "from");
  const to = day(q.get("to"), "to");
  const limit = Math.max(1, Math.min(200, Number(q.get("limit") ?? 50) || 50));
  // The date bounds are in the query (red team round 4: filtered after a 1,000-entry window, a window with nothing in
  // range ended the list early with no cursor, and later entries were never returned).
  const cursor = Number(q.get("cursor") ?? 0) || 0;
  const where: Where = { entry_id: { op: ">", v: cursor } };
  const rows = await db.select<{ entry_id: number; posting_date: string; entry_json: string }>("ledger_entries", where, { order: ["entry_id"], limit: 1000 });
  const fit: typeof rows = [];
  let last = cursor;
  for (let page = rows; ;) {
    for (const r of page) { last = r.entry_id; if ((!from || r.posting_date >= from) && (!to || r.posting_date <= to)) { fit.push(r); if (fit.length > limit) break; } }
    if (fit.length > limit || page.length < 1000) break;
    page = await db.select<{ entry_id: number; posting_date: string; entry_json: string }>("ledger_entries", { entry_id: { op: ">", v: last } }, { order: ["entry_id"], limit: 1000 });
  }
  const items = fit.slice(0, limit);
  const more = fit.length > limit;
  return { items: items.map((r) => JSON.parse(r.entry_json) as unknown), next_cursor: more ? String(items[items.length - 1]!.entry_id) : null };
}

async function lines(db: TenantDb): Promise<PostedLine[]> {
  const all = await db.select<PostedLine & { entry_id: number }>("ledger_lines", {}, { order: ["entry_id", "line_no"] });
  // A year close's lines are marked as the runner marks them, so P&L and VAT leave them out here too.
  const entries = await db.select<{ entry_id: number; entry_json: string }>("ledger_entries", {}, { order: ["entry_id"] });
  const of = new Map(entries.map((e) => [e.entry_id, JSON.parse(e.entry_json) as { source_key?: string | null; reverses?: number | null }]));
  return all.map((l) => ({ ...l, closing: isClosingKey(of.get(l.entry_id)?.source_key), reverses: of.get(l.entry_id)?.reverses ?? null }));
}

export async function report(db: TenantDb, name: string, q: URLSearchParams, now: Date = new Date()): Promise<unknown> {
  const all = await lines(db);
  const today = now.toISOString().slice(0, 10);
  switch (name) {
    case "trial": return { to: day(q.get("to"), "to") ?? today, rows: trialFrom(all, day(q.get("to"), "to") ?? undefined) };
    case "pnl": {
      const from = day(q.get("from"), "from") ?? `${today.slice(0, 4)}-01-01`;
      const to = day(q.get("to"), "to") ?? today;
      return { from, to, by_currency: profitAndLossFrom(all, { from, to }) };
    }
    case "balance": { const to = day(q.get("to"), "to") ?? today; return { to, by_currency: balanceSheetFrom(all, to) }; }
    case "vat": {
      const quarter = q.get("quarter") ?? "";
      try { quarterRange(quarter); } catch (e) { throw new BadRequest((e as Error).message); }
      return vatOverviewFrom(all, quarter);
    }
    case "payables": return ageingFrom(all, "payables", day(q.get("as_of"), "as_of") ?? today);
    case "receivables": return ageingFrom(all, "receivables", day(q.get("as_of"), "as_of") ?? today);
    default: throw new BadRequest(`no report ${name}`);
  }
}

/** The payables picture from the cloud's invoices: open per currency, due soon, overdue, blocked, spend per supplier. */
export async function insights(db: TenantDb, now: Date): Promise<unknown> {
  const rows = (await db.select<{ id: string; body_json: string; status: string; currency: string; total: string; due_date: string; vendor: string; updated_at: string }>("invoices", {}, { order: ["id"] }));
  // A payment of it may already be out, so it may have been paid, so it is not open, not due, and waits for no signature. Said apart, where there is one.
  const lost = await unsureOf(db, rows.filter((r) => r.status !== "paid" && r.status !== "paid_elsewhere")), unsure = rows.filter((r) => lost.has(r.id));
  // Closed as paid another way, so it is in none of these either; a payment by Purser may be out as well.
  const both = await paidTwice(db, rows.filter((r) => r.status === "paid_elsewhere").map((r) => { const p = (JSON.parse(r.body_json) as { proposal_id?: unknown }).proposal_id; return { id: r.id, status: r.status, proposal_id: typeof p === "string" ? p : null }; })), twice = rows.filter((r) => both.has(r.id));
  const today = now.toISOString().slice(0, 10);
  const plus = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString().slice(0, 10);
  const cents = (t: string) => (/^\d+\.\d{2}$/.test(t) ? Math.round(Number(t) * 100) : 0);
  // A credit note is never open to pay: it is set against the same supplier's open invoices in its currency (down to
  // zero), shown as its own line (src/ap/credits.ts does the same on the runner).
  const isCredit = (r: (typeof rows)[number]) => (JSON.parse(r.body_json) as { doc_kind?: string }).doc_kind === "credit_note";
  // Only a credit note a person accepted on the runner counts (red team round 4: an unverified one zeroed what was open).
  const accepted = (r: (typeof rows)[number]) => !!(JSON.parse(r.body_json) as { credit_accepted_at?: unknown }).credit_accepted_at;
  // Only bills are owed: a receipt or a reminder that waits for a look is under waiting (src/lib/isBill.ts).
  const open = rows.filter((r) => isBill(JSON.parse(r.body_json) as Parameters<typeof isBill>[0]) && !["paid", "paid_elsewhere", "rejected", "blocked"].includes(r.status) && !lost.has(r.id));
  // Open, and in no book: the ledger's payables are less by these (src/ap/books.ts waitsForSupplier).
  // One a person booked as owed at the year's end is in the books on 2110 (src/accounting/monthEnd.ts), under its own number.
  const owedOn = new Map<string, number>(), numberOf = (no: string, vendor: string, currency: string): string => `${no.trim()} · ${vendor.trim()}|${currency}`;
  if (open.some((r) => r.status === "needs_vendor")) for (const l of await db.select<{ doc_ref: string | null; currency: string; debit_cents: number; credit_cents: number }>("ledger_lines", { account: BILLS_TO_COME })) owedOn.set(`${l.doc_ref ?? ""}|${l.currency}`, (owedOn.get(`${l.doc_ref ?? ""}|${l.currency}`) ?? 0) + l.credit_cents - l.debit_cents);
  const unaccepted = open.filter((r) => { const b = JSON.parse(r.body_json) as { booked_before?: unknown; invoice_no?: string }; return r.status === "needs_vendor" && !b.booked_before && !owedOn.get(numberOf(b.invoice_no ?? "", r.vendor, r.currency)); });
  const sum = (rs: typeof rows) => rs.reduce<Record<string, number>>((m, r) => ({ ...m, [r.currency]: (m[r.currency] ?? 0) + cents(r.total) }), {});
  const owed = new Map<string, number>();
  for (const r of open) owed.set(`${r.vendor.toLowerCase()}|${r.currency}`, (owed.get(`${r.vendor.toLowerCase()}|${r.currency}`) ?? 0) + cents(r.total));
  const credit = new Map<string, number>();
  for (const r of rows.filter((x) => isCredit(x) && accepted(x) && creditStands({ ...(JSON.parse(x.body_json) as { doc_kind?: string }), status: x.status }))) credit.set(`${r.vendor.toLowerCase()}|${r.currency}`, (credit.get(`${r.vendor.toLowerCase()}|${r.currency}`) ?? 0) + cents(r.total));
  const credits: Record<string, number> = {};
  for (const [k, c] of credit) { const used = Math.min(c, owed.get(k) ?? 0); const cur = k.slice(k.lastIndexOf("|") + 1); if (used > 0) credits[cur] = (credits[cur] ?? 0) + used; }
  const openNet = Object.fromEntries(Object.entries(sum(open)).map(([cur, v]) => [cur, v - (credits[cur] ?? 0)]));
  const blocked: Record<string, number> = {};
  for (const r of rows.filter((x) => x.status === "blocked" && !lost.has(x.id))) {
    const findings = (JSON.parse(r.body_json) as { findings?: { code: string; level: string }[] }).findings ?? [];
    for (const f of findings.filter((x) => x.level === "block")) blocked[f.code] = (blocked[f.code] ?? 0) + 1;
  }
  const since = plus(-90);
  const spend: Record<string, Record<string, number>> = {};
  for (const r of rows.filter((x) => x.status === "paid" && x.updated_at.slice(0, 10) >= since)) {
    const v = (spend[r.vendor] ??= {});
    v[r.currency] = (v[r.currency] ?? 0) + cents(r.total);
  }
  return {
    as_of: today,
    open_cents: sum(open),
    credits_cents: credits,
    open_net_cents: openNet,
    due_7_days_cents: sum(open.filter((r) => r.due_date >= today && r.due_date <= plus(7))),
    due_30_days_cents: sum(open.filter((r) => r.due_date >= today && r.due_date <= plus(30))),
    overdue_cents: sum(open.filter((r) => r.due_date && r.due_date < today)),
    waiting: { for_cfo: rows.filter((r) => r.status === "waiting_cfo" && !lost.has(r.id)).length, for_supplier_check: rows.filter((r) => r.status === "needs_vendor" && !lost.has(r.id)).length, for_a_person: rows.filter((r) => r.status === "needs_review" && !lost.has(r.id) && !(isCredit(r) && accepted(r))).length },
    ...(unaccepted.length ? { not_in_books: { count: unaccepted.length, cents: sum(unaccepted), say: "Nobody accepted the supplier of these yet, so they are not in the books: not in what is owed, the costs or the VAT." } } : {}),
    ...(unsure.length ? { may_be_paid: { count: unsure.length, cents: sum(unsure), say: "A payment of these may already be out: look at the bank first, and do not pay them again." } } : {}),
    ...(twice.length ? { maybe_paid_twice: { count: twice.length, cents: sum(twice), say: "A person closed these as paid another way, and a payment by Purser may be out as well: look at the bank whether they were paid twice." } } : {}),
    blocked_by_reason: blocked,
    spend_90_days_cents: spend,
  };
}

// The transactions register (src/money/register.ts), as the runner last pushed it: newest first, filtered, paged.
const RAIL = /^[a-z_]{2,40}$/;
const REC = new Set(["matched", "missing_booking", "missing_rail_record", "amount_mismatch", "not_applicable"]);

function txWhere(q: URLSearchParams): { where: Where; to: string | null } {
  const where: Where = {};
  const rail = q.get("rail");
  if (rail) { if (!RAIL.test(rail)) throw new BadRequest("rail is a word like airwallex_transfer or metal"); where.rail = rail; }
  const cur = q.get("currency");
  if (cur) { if (!/^[A-Z]{3,4}$/.test(cur)) throw new BadRequest("currency is a code like EUR"); where.currency = cur; }
  const rec = q.get("reconciliation");
  if (rec) { if (!REC.has(rec)) throw new BadRequest("reconciliation is matched, missing_booking, missing_rail_record, amount_mismatch or not_applicable"); where.reconciliation = rec; }
  const moved = q.get("moved");
  if (moved) { if (!["true", "false"].includes(moved)) throw new BadRequest("moved is true or false"); where.moved = moved === "true" ? 1 : 0; }
  const from = day(q.get("from"), "from");
  if (from) where.at = { op: ">=", v: from };
  return { where, to: day(q.get("to"), "to") };
}

/** The columns the cloud validated and indexes; they win over anything in the stored body (red team round 4). */
interface TxColumns { id: string; at: string; rail: string; direction: string; currency: string; moved: number; reconciliation: string }
const columns = (r: TxColumns) => ({ id: r.id, at: r.at, rail: r.rail, direction: r.direction, currency: r.currency, moved: !!r.moved, reconciliation: r.reconciliation });

type TxStored = TxColumns & { sort_key: string; version: number; body_json: string };
const txBody = (r: TxStored) => ({ ...parse(r), ...columns(r), version: r.version });

/** One page, newest first: the cursor is the last row's sort key; a "to" bound is applied while the page fills. */
export async function listTransactions(db: TenantDb, q: URLSearchParams): Promise<Page<unknown>> {
  const limit = Math.max(1, Math.min(200, Number(q.get("limit") ?? 50) || 50));
  const { where, to } = txWhere(q);
  const items: { sort_key: string; body: unknown }[] = [];
  let cursor = q.get("cursor");
  for (;;) {
    const rows = await db.select<TxStored>("transactions", { ...where, ...(cursor ? { sort_key: { op: "<", v: cursor } as Cond } : {}) }, { order: ["sort_key"], desc: true, limit: 500 });
    for (const r of rows) {
      if (to && r.at.slice(0, 10) > to) continue;
      items.push({ sort_key: r.sort_key, body: txBody(r) });
      if (items.length > limit) break;
    }
    if (items.length > limit || rows.length < 500) break;
    cursor = rows[rows.length - 1]!.sort_key;
  }
  const more = items.length > limit;
  const page = items.slice(0, limit);
  return { items: page.map((x) => x.body), next_cursor: more ? page[page.length - 1]!.sort_key : null };
}

export async function oneTransaction(db: TenantDb, id: string): Promise<unknown | null> {
  const r = await db.one<TxColumns & { version: number; body_json: string }>("transactions", { id });
  if (!r) return null;
  const history = await db.select<{ version: number; replaced_at: string }>("object_history", { kind: "transaction", id }, { order: ["version"] });
  return { ...parse(r), ...columns(r), version: r.version, earlier_versions: history.map((h) => ({ version: h.version, replaced_at: h.replaced_at })) };
}

/** Every row the filters let through, newest first (for the export and the summary): each read once, 500 at a time. */
export async function allTransactions(db: TenantDb, q: URLSearchParams): Promise<TxRow[]> {
  const { where, to } = txWhere(q), out: TxRow[] = [];
  for (let cursor: string | null = null; ;) {
    const rows: TxStored[] = await db.select<TxStored>("transactions", { ...where, ...(cursor ? { sort_key: { op: "<", v: cursor } as Cond } : {}) }, { order: ["sort_key"], desc: true, limit: 500 });
    for (const r of rows) if (!to || r.at.slice(0, 10) <= to) out.push(txBody(r) as unknown as TxRow);
    if (rows.length < 500) return out;
    cursor = rows[rows.length - 1]!.sort_key;
  }
}

/** Totals per currency (money that moved only) and the checks, over the filtered rows. */
export async function transactionSummary(db: TenantDb, q: URLSearchParams): Promise<unknown> {
  const rows = await allTransactions(db, q);
  const ids = (f: string) => rows.filter((r) => r.flags.includes(f)).map((r) => r.id);
  return {
    totals: totalsOf(rows),
    check: { rows: rows.length, moved: rows.filter((r) => r.moved).length, unreconciled: rows.filter((r) => r.moved && r.reconciliation !== "matched").length,
      without_approval: ids("no_approval"), without_booking: ids("no_booking"), without_proof: ids("no_proof"), amount_mismatch: [...ids("amount_mismatch"), ...ids("booked_not_moved")] },
  };
}
