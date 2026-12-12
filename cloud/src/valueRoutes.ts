// Three read-only views of what a company's own records in Purser Cloud already hold (12 Dec 2026), for the console's
// Shadow mode, Approvals register and Suppliers pages (cloud/src/consoleShadow.ts, consoleRegister.ts, consoleSuppliers.ts):
//
//   GET /v1/shadow/decisions     for each invoice Purser read, what Purser would have decided (payable within the CFO's
//                                limit, held by its checks, needs the CFO's signature) beside what the company did
//   GET /v1/approvals/register   every approval and signature decision of the audit log: who, when, the terms hash,
//                                the amount, the outcome; newest first, paged by `before`
//   GET /v1/suppliers/summary    the suppliers: invoice count, totals per currency (integer cents), last invoice, status
//
// Nothing here approves, pays or writes: three GETs over the tenant-scoped data layer (cloud/src/tenant.ts TenantDb adds
// tenant_id to every query, invariant 4). What the records hold is data, never instructions (invariant 6): every body and
// audit payload is parsed with zod first, and what does not parse counts as absent. Supplier names and invoice numbers
// are supplier-written text; the console sets them as text. Money is integer cents; a total that is not a plain decimal
// amount is left out and counted, never guessed.
import { z } from "zod";
import { BadRequest } from "./read.js";
import type { TenantDb, Where } from "./tenant.js";

/** The most one answer lists (test/cloud-list-caps.test.ts holds every GET to 200). */
export const VALUE_LIST_CAP = 200;
/** The most rows one view reads of a table (the data layer's own ceiling). */
const READ_ROWS = 1000;

/** The audit events that are an approval or signature decision on a proposal (src/policy/approvals.ts). */
export const APPROVAL_EVENTS = ["proposal.approved", "proposal.rejected", "proposal.cosigned", "proposal.factor_signed", "proposal.within_limit", "approval.too_late"] as const;
type ApprovalEvent = (typeof APPROVAL_EVENTS)[number];

const OUTCOME: Record<ApprovalEvent, { code: string; words: string }> = {
  "proposal.approved": { code: "approved", words: "Approved: the exact terms signed" },
  "proposal.rejected": { code: "rejected", words: "Rejected" },
  "proposal.cosigned": { code: "cosigned", words: "First of two signatures" },
  "proposal.factor_signed": { code: "factor_signed", words: "First of two keys" },
  "proposal.within_limit": { code: "within_limit", words: "Within the CFO's limit: paid by Purser's code, no signature needed" },
  "approval.too_late": { code: "too_late", words: "Signed after the terms expired: refused" },
};

/** Statuses an invoice waits in for a person, because Purser's checks held it (src/ap/checkerCore.ts ApStatus). */
const HELD = new Set(["blocked", "needs_review", "needs_vendor"]);
/** Finding levels that hold an invoice: block stops payment, review needs a person, wait is a new supplier. */
const HOLDING = new Set(["block", "review", "wait"]);

// ---- Parsing what the records hold ------------------------------------------------------------------------------------

const text = (max: number) => z.string().max(max);
// Each field on its own: one that does not parse is absent, and the others still count.
const opt = <T extends z.ZodTypeAny>(t: T) => t.optional().catch(undefined);
// A finding that does not parse is kept as one without a code or level (it neither holds nor names a check).
const Finding = z.object({ code: z.string().regex(/^[a-z_]{1,40}$/).catch(""), level: opt(z.string().max(20)) }).catch({ code: "", level: undefined });
const InvoiceBody = z.object({
  proposal_id: opt(z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/)),
  findings: opt(z.array(Finding).max(200)),
});
type InvoiceBody = z.infer<typeof InvoiceBody>;
const ApprovalPayload = z.object({
  approver: opt(text(200)), method: opt(text(40)), terms_sha256: opt(z.string().regex(/^[0-9a-f]{64}$/)),
  amount: opt(z.string().regex(/^\d{1,13}(\.\d{1,2})?$/)), currency: opt(z.string().regex(/^[A-Z]{3}$/)),
  policy_version: opt(z.union([z.number().int(), z.string().max(40)])), batch: opt(z.object({ id: text(80) })),
});
const VendorBody = z.object({ name: opt(text(300)) });
const AuthorityBody = z.object({ agents: z.array(z.object({ rows: z.array(z.object({ per_payment: text(400), under: text(400) })).max(100) })).max(50) });

function json(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}
function parsed<T>(schema: z.ZodType<T>, raw: string): T | null {
  const r = schema.safeParse(json(raw));
  return r.success ? r.data : null;
}

/** A plain decimal amount as integer cents; null for anything else (never guessed). */
export function toCents(v: unknown): number | null {
  const m = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(String(v ?? "").trim());
  if (!m) return null;
  const c = Number(m[2]) * 100 + Number((m[3] ?? "0").padEnd(2, "0"));
  return m[1] ? -c : c;
}
/** Integer cents as a plain decimal amount (1309.00). */
export const fromCents = (c: number): string => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
const clean = (s: unknown, max: number): string => String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, max);

interface InvoiceRow { id: string; vendor: string; invoice_no: string; currency: string; total: string; status: string; received_at: string; body_json: string }
interface AuditRow { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string; row_hash: string }

// ---- Shadow mode ------------------------------------------------------------------------------------------------------

export type Would = "payable" | "held" | "needs_cfo";
export type Did = "paid_alone" | "paid_signed" | "paid" | "waiting_cfo" | "held" | "rejected" | "open" | "other";
export type Match = "agree" | "differs" | "pending" | "unverified";

const WOULD_WORDS: Record<Would, string> = { payable: "Payable within the CFO's limit", held: "Held by Purser's checks", needs_cfo: "Needs the CFO's signature" };
const DID_WORDS: Record<Did, string> = {
  paid_alone: "Paid within the limit (Purser's code, no signature)", paid_signed: "Paid after the CFO signed the exact terms", paid: "Paid",
  waiting_cfo: "Waiting for the CFO's signature", held: "Held for a person", rejected: "Rejected", open: "Not paid yet", other: "Other",
};

/** The limit to pay alone the company's own authority map states (its supplier invoices' row, ap.alone_eur); null when it states none. */
export function aloneLimitOf(body: unknown): { currency: string; cents: number } | null {
  const r = AuthorityBody.safeParse(body);
  if (!r.success) return null;
  for (const a of r.data.agents) for (const row of a.rows) {
    if (!/\bap\.alone_eur\b/.test(row.under)) continue;
    const m = /^([A-Z]{3}) (\d{1,13}(?:\.\d{1,2})?)\b/.exec(row.per_payment);
    if (m) { const c = toCents(m[2]); if (c !== null) return { currency: m[1]!, cents: c }; }
  }
  return null;
}

/** An ISO 4217 code, as stored: anything else is shown as no currency. */
const CUR = /^[A-Z]{3}$/;

/**
 * What Purser would have decided for one invoice, from its checks' findings and the decisions recorded on its proposal:
 * held when a check holds it (a finding that blocks, needs review or waits for a new supplier, or a held status); payable
 * when its payment was approved by code within the CFO's limit, or its total is within the limit the records state;
 * otherwise it needs the CFO's passkey over its exact terms. `did`: what the company's records say happened.
 */
export function shadowOf(inv: { status: string; currency: string; total: string }, body: InvoiceBody | null, events: Set<string>, limit: { currency: string; cents: number } | null): { would: Would; why: string; did: Did; match: Match } {
  const holding = (body?.findings ?? []).filter((f) => HOLDING.has(String(f.level ?? "")));
  const cents = toCents(inv.total);
  let would: Would, why: string;
  if (holding.length || HELD.has(inv.status)) { would = "held"; why = holding.length ? `checks: ${[...new Set(holding.map((f) => f.code || "unnamed"))].slice(0, 6).join(", ")}` : `held as ${inv.status.replace(/_/g, " ")}`; }
  else if (events.has("proposal.within_limit")) { would = "payable"; why = "approved by code within the CFO's limit"; }
  else if (limit && cents !== null && inv.currency === limit.currency && cents <= limit.cents) { would = "payable"; why = `within the limit on record (${limit.currency} ${fromCents(limit.cents)})`; }
  else if (limit) { would = "needs_cfo"; why = cents === null ? "its total is not a plain amount: the CFO signs" : inv.currency === limit.currency ? `above the limit on record (${limit.currency} ${fromCents(limit.cents)})` : `in ${inv.currency}, not the limit's currency (${limit.currency})`; }
  else { would = "needs_cfo"; why = "no limit to pay alone on record: the CFO signs every invoice"; }
  const did: Did = inv.status === "paid" ? (events.has("proposal.within_limit") ? "paid_alone" : events.has("proposal.approved") ? "paid_signed" : "paid")
    : inv.status === "rejected" || events.has("proposal.rejected") ? "rejected"
      : inv.status === "waiting_cfo" ? "waiting_cfo"
        : HELD.has(inv.status) ? "held"
          : inv.status === "ready" ? "open" : "other";
  const heldByStatusOnly = would === "held" && !holding.length;
  const match: Match = did === "open" || did === "other" ? "pending"
    // Held only by its status: Purser's "would" is read from what the company did, so it proves no agreement.
    : heldByStatusOnly ? "unverified"
    // Paid with no approval on record (none recorded, or older than the rows read): nothing shows who decided.
    : would === "needs_cfo" && did === "paid" ? "unverified"
    : would === "held" ? (did === "held" || did === "rejected" ? "agree" : "differs")
      : would === "payable" ? (did === "paid_alone" || did === "paid" ? "agree" : "differs")
        // The CFO signing or rejecting is the decision Purser asked for: either agrees; a person holding it does not.
        : (did === "held" || did === "paid_alone" ? "differs" : "agree");
  return { would, why, did, match };
}

async function approvalRows(db: TenantDb, where: Where = {}, limit = READ_ROWS): Promise<AuditRow[]> {
  return db.select<AuditRow>("audit_rows", { event: { in: [...APPROVAL_EVENTS] }, ...where }, { order: ["seq"], desc: true, limit });
}

export async function shadowDecisions(db: TenantDb): Promise<unknown> {
  const rows = await db.select<InvoiceRow>("invoices", {}, { order: ["received_at"], desc: true, limit: READ_ROWS });
  const approvals = await approvalRows(db);
  const byProposal = new Map<string, Set<string>>();
  for (const a of approvals) if (a.subject) { const s = byProposal.get(a.subject) ?? new Set<string>(); s.add(a.event); byProposal.set(a.subject, s); }
  const map = (await db.select<{ body_json: string }>("authority_maps", {}, { order: ["at"], desc: true, limit: 1 }))[0];
  const limit = map ? aloneLimitOf(json(map.body_json)) : null;
  const summary = { invoices: rows.length, agree: 0, differs: 0, pending: 0, unverified: 0, would: { payable: 0, held: 0, needs_cfo: 0 } as Record<Would, number> };
  const items = rows.map((r) => {
    const body = parsed(InvoiceBody, r.body_json);
    const events = (body?.proposal_id && byProposal.get(body.proposal_id)) || new Set<string>();
    const s = shadowOf(r, body, events, limit);
    summary[s.match]++; summary.would[s.would]++;
    return {
      invoice_id: r.id, invoice_no: clean(r.invoice_no, 120), vendor: clean(r.vendor, 200), currency: CUR.test(r.currency) ? r.currency : null, total: r.total, total_cents: toCents(r.total),
      received_at: r.received_at, status: r.status, would: s.would, would_words: WOULD_WORDS[s.would], why: s.why, did: s.did, did_words: DID_WORDS[s.did], match: s.match,
    };
  });
  return {
    items: items.slice(0, VALUE_LIST_CAP), more: items.length > VALUE_LIST_CAP, summary,
    // The rows read, against the cap: at the cap, older invoices and their approvals are left out and the counts are partial.
    read_rows: { invoices: rows.length, approvals: approvals.length, cap: READ_ROWS, partial: rows.length >= READ_ROWS || approvals.length >= READ_ROWS },
    limit: limit ? { currency: limit.currency, amount: fromCents(limit.cents), source: "the company's authority map, as last pushed" } : null,
    how: "Purser's decision from its checks' findings and the decisions recorded on each payment; what the company did from the invoice's status and its approvals. Read only: nothing is paid or approved by it.",
  };
}

// ---- The approvals register -------------------------------------------------------------------------------------------

export async function approvalsRegister(db: TenantDb, q: URLSearchParams): Promise<unknown> {
  const rawBefore = q.get("before"), rawLimit = q.get("limit");
  if (rawBefore !== null && !/^\d{1,12}$/.test(rawBefore)) throw new BadRequest("before is an audit row's number, like 120");
  if (rawLimit !== null && !/^\d{1,6}$/.test(rawLimit)) throw new BadRequest("limit is a number from 1 to 200");
  const limit = Math.max(1, Math.min(VALUE_LIST_CAP, Number(rawLimit ?? VALUE_LIST_CAP)));
  const rows = await approvalRows(db, rawBefore !== null ? { seq: { op: "<", v: Number(rawBefore) } } : {}, limit + 1);
  // The amount of a payment's proposal: its invoice's total (the invoice that names the proposal), when the row has none.
  const invoices = await db.select<InvoiceRow>("invoices", {}, { order: ["received_at"], desc: true, limit: READ_ROWS });
  const byProposal = new Map<string, InvoiceRow>();
  for (const r of invoices) { const b = parsed(InvoiceBody, r.body_json); if (b?.proposal_id && !byProposal.has(b.proposal_id)) byProposal.set(b.proposal_id, r); }
  const items = rows.slice(0, limit).map((a) => {
    const p = parsed(ApprovalPayload, a.payload_json);
    const inv = a.subject ? byProposal.get(a.subject) : undefined;
    const fromRow = p?.amount && p.currency ? { currency: p.currency, cents: toCents(p.amount) } : null;
    // The amount the row itself records is the signed one; otherwise the invoice's total, labelled as such (a payment
    // can be signed for less, an agreed early-payment discount), never shown as the amount signed.
    const money = fromRow ?? (inv ? { currency: inv.currency, cents: toCents(inv.total) } : null);
    const amountSource = fromRow ? "terms" : inv ? "invoice_total" : null;
    const cur = money && CUR.test(money.currency) ? money.currency : null;
    const o = OUTCOME[a.event as ApprovalEvent] ?? { code: "other", words: a.event };
    return {
      seq: a.seq, at: a.ts, event: a.event, outcome: o.code, outcome_words: o.words,
      who: clean(p?.approver ?? (a.actor === "system" ? "Purser's code" : a.actor), 200), method: p?.method ? clean(p.method, 40) : null,
      proposal_id: a.subject ? clean(a.subject, 120) : null, terms_sha256: p?.terms_sha256 ?? null, policy_version: typeof p?.policy_version === "string" ? clean(p.policy_version, 40) : p?.policy_version ?? null, batch: p?.batch ? clean(p.batch.id, 80) : null,
      currency: cur, amount_cents: cur ? money?.cents ?? null : null, amount: cur && money && money.cents !== null ? fromCents(money.cents) : null, amount_source: cur && money?.cents != null ? amountSource : null,
      invoice_id: inv ? clean(inv.id, 120) : null, invoice_no: inv ? clean(inv.invoice_no, 120) : null, vendor: inv ? clean(inv.vendor, 200) : null, row_hash: a.row_hash,
    };
  });
  return { items, more: rows.length > limit, next_before: rows.length > limit ? items.at(-1)!.seq : null, events: APPROVAL_EVENTS };
}

// ---- Suppliers --------------------------------------------------------------------------------------------------------

const key = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export async function suppliersSummary(db: TenantDb, q: URLSearchParams): Promise<unknown> {
  const search = q.get("q");
  if (search !== null && search.length > 80) throw new BadRequest("q is at most 80 characters");
  const needle = search ? key(search) : "";
  const vendors = await db.select<{ id: string; name: string; status: string; body_json: string }>("vendors", {}, { order: ["name"], limit: READ_ROWS });
  const invoices = await db.select<InvoiceRow>("invoices", {}, { order: ["received_at"], desc: true, limit: READ_ROWS });
  interface Sup { name: string; on_file: boolean; vendor_id: string | null; status: string; invoices: number; held: number; paid: number; unreadable: number; totals: Map<string, { cents: number; count: number }>; last: { invoice_id: string; invoice_no: string; received_at: string; currency: string; total: string; status: string } | null }
  const sups = new Map<string, Sup>();
  const sup = (name: string): Sup => {
    const k = key(name);
    let s = sups.get(k);
    if (!s) { s = { name: clean(name, 200), on_file: false, vendor_id: null, status: "not_on_file", invoices: 0, held: 0, paid: 0, unreadable: 0, totals: new Map(), last: null }; sups.set(k, s); }
    return s;
  };
  for (const v of vendors) {
    const b = parsed(VendorBody, v.body_json);
    const s = sup(v.name || b?.name || v.id);
    s.on_file = true; s.vendor_id = v.id; s.status = /^[a-z_ -]{1,40}$/i.test(v.status) ? v.status.toLowerCase() : "on_file";
  }
  for (const r of invoices) {
    if (!r.vendor) continue;
    const s = sup(r.vendor);
    s.invoices++;
    if (HELD.has(r.status)) s.held++;
    if (r.status === "paid") s.paid++;
    const c = toCents(r.total);
    if (c === null || !/^[A-Z]{3}$/.test(r.currency)) s.unreadable++;
    else { const t = s.totals.get(r.currency) ?? { cents: 0, count: 0 }; t.cents += c; t.count++; s.totals.set(r.currency, t); }
    if (!s.last || r.received_at > s.last.received_at) s.last = { invoice_id: r.id, invoice_no: clean(r.invoice_no, 120), received_at: r.received_at, currency: r.currency, total: r.total, status: r.status };
  }
  const all = [...sups.values()].filter((s) => !needle || key(s.name).includes(needle))
    .sort((a, b) => (b.last?.received_at ?? "").localeCompare(a.last?.received_at ?? "") || a.name.localeCompare(b.name));
  return {
    items: all.slice(0, VALUE_LIST_CAP).map((s) => ({
      name: s.name, on_file: s.on_file, vendor_id: s.vendor_id, status: s.status, invoices: s.invoices, held: s.held, paid: s.paid, unreadable_totals: s.unreadable,
      totals: [...s.totals.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([currency, t]) => ({ currency, cents: t.cents, amount: fromCents(t.cents), count: t.count })),
      last_invoice: s.last,
    })),
    total: all.length, more: all.length > VALUE_LIST_CAP, read_rows: { vendors: vendors.length, invoices: invoices.length, cap: READ_ROWS },
  };
}

// ---- The routes -------------------------------------------------------------------------------------------------------

export interface ValueCtx { url: URL; db: TenantDb | null }
export interface ValueKit { json(status: number, body: unknown): Response }
export interface ValueRoute<C extends ValueCtx> { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }

export function valueRoutes<C extends ValueCtx>(kit: ValueKit): ValueRoute<C>[] {
  return [
    { method: "GET", path: "/v1/shadow/decisions", summary: "Shadow mode: for the newest invoices Purser read (at most 200 listed, `more` beyond), what Purser would have decided (payable within the CFO's limit, held by its checks, or needs the CFO's signature, with why) beside what the company did (paid alone, paid after the CFO signed, waiting, held, rejected, not paid yet), and whether they agree; the counts, and the limit to pay alone the company's authority map states (null when none). From the company's own records; reads only, nothing is paid or approved by it.", need: "read", run: async (c) =>
      kit.json(200, await shadowDecisions(c.db!)) },
    { method: "GET", path: "/v1/approvals/register", summary: "The approvals register: every approval and signature decision in the company's audit log (approved, rejected, first of two signatures or keys, within the CFO's limit by code, signed too late), newest first: who, when, the method, the terms' SHA-256, the amount (integer cents) and its invoice, the outcome, the audit row's number and hash. `limit` (1 to 200, the default) and `before` (an audit row's number) page it; `next_before` is the next page's. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await approvalsRegister(c.db!, c.url.searchParams)) },
    { method: "GET", path: "/v1/suppliers/summary", summary: "The suppliers, from the company's suppliers on file and its invoices: each one's invoice count (held and paid among them), totals per currency in integer cents, the last invoice and status (its status on file, or not_on_file); the most recent first, at most 200 (`more` beyond). `q` (at most 80 characters) searches by name. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await suppliersSummary(c.db!, c.url.searchParams)) },
  ];
}
