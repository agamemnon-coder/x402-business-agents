// What a company's own records in Purser Cloud hold, for the console's Shadow mode, Approvals register and Suppliers
// pages (12 Dec 2026; cloud/src/consoleShadow.ts, consoleRegister.ts, consoleSuppliers.ts), and the two things the
// company brings to make them its own (the pilot made for real invoices, 12 Dec):
//
//   GET  /v1/shadow/decisions     for each invoice Purser read, what Purser would have decided (payable within the CFO's
//                                 limit, held for review by its checks, needs the CFO's signature) beside what the company
//                                 did; agreement only where a person decided, never Purser's own hold
//   POST /v1/shadow/marks         what the company did with one invoice in its own process (paid, would pay, rejected)
//   POST /v1/shadow/import        its payments file (invoice number, amount, date): paid in its own process
//   GET  /v1/approvals/register   every approval and signature decision of the audit log: who, when, the terms hash,
//                                 the amount, the outcome; newest first, paged by `before`
//   GET  /v1/suppliers/summary    the suppliers: invoice count, totals per currency (integer cents), last invoice, status
//   POST /v1/suppliers/import     the company's supplier list (name, IBAN or its last four, country)
//
// Nothing here approves, pays, releases a hold or puts a supplier on file. The three writes are a signed-in person's
// statements, kept in the company's own tables (shadow_marks, supplier_list); a supplier on the list still waits for a
// person's check and the CFO's passkey like every new supplier (src/ap/vendors.ts). Every read and write goes through the
// tenant-scoped data layer (cloud/src/tenant.ts TenantDb adds tenant_id to every query, invariant 4). What the records
// and the files hold is data, never instructions (invariant 6): every body and audit payload is parsed with zod first and
// what does not parse counts as absent; a CSV's cells are read as text, one rule per column, and a file with a row that
// does not read is refused whole. Supplier names and invoice numbers are supplier-written text; the console sets them as
// text. Money is integer cents; a total that is not a plain decimal amount is left out and counted, never guessed. A full
// IBAN is never stored: its last four and the account's hash only.
import { z } from "zod";
import { AccountKeyAway, isFingerprint, sameStoredAccount, type Marker } from "./accountMarks.js";
import { AuthError, type Caller } from "./auth.js";
import { bySeq } from "./billState.js";
import { sha256Hex } from "./crypto.js";
import { supplierKey, withOwn, type OwnAnswer } from "./ownInvoice.js";
import { notYetABill } from "../../src/lib/statementMark.js";
import { checkFigures, HELD_STATUSES, heldByChecks, holdingFindings, loadInvoices, parsedBody, READ_MAX, READ_ROWS, type Invoice, type InvoiceBody, type InvoiceRow } from "./pilotFigures.js";
import { PRACTICE_ALONE_LIMIT } from "../../src/config/practice.js";
import { creditStands } from "../../src/lib/creditNote.js";
import { markedWith } from "../../src/lib/accountForm.js";
import { ACCOUNT_TOKEN, sameAccountToken } from "../../src/lib/accountToken.js";
import { requireOwnInvoicesOpen } from "./pilotAgreement.js";
import { BadRequest } from "./read.js";
import type { Sql } from "./store.js";
import type { TenantDb, Where } from "./tenant.js";

/** The most one answer lists (test/cloud-list-caps.test.ts holds every GET to 200). */
export const VALUE_LIST_CAP = 200;

/** A write of the value pages refused, in words and a code (nothing was written). */
export class ValueRefused extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

/** The practice limit switched on and off again (src/policy/practiceAlone.ts, the same two events: test/cloud-value-routes.test.ts). */
export const PRACTICE_LIMIT_ON = "practice.limit_on", PRACTICE_LIMIT_OFF = "practice.limit_off";

/** The audit events that are an approval or signature decision on a proposal (src/policy/approvals.ts). */
export const APPROVAL_EVENTS = ["proposal.approved", "proposal.rejected", "proposal.cosigned", "proposal.factor_signed", "proposal.within_limit", "approval.too_late"] as const;
type ApprovalEvent = (typeof APPROVAL_EVENTS)[number];

const OUTCOME: Record<ApprovalEvent, { code: string; words: string }> = {
  "proposal.approved": { code: "approved", words: "Approved: the exact terms signed" },
  "proposal.rejected": { code: "rejected", words: "Rejected" },
  "proposal.cosigned": { code: "cosigned", words: "First of two signatures" },
  "proposal.factor_signed": { code: "factor_signed", words: "First of two keys" },
  "proposal.within_limit": { code: "within_limit", words: "Within the limit to pay alone: approved by Purser's code, no signature needed" },
  "approval.too_late": { code: "too_late", words: "Signed after the terms expired: refused" },
};

// ---- Parsing what the records hold ------------------------------------------------------------------------------------

const text = (max: number) => z.string().max(max);
// Each field on its own: one that does not parse is absent, and the others still count.
const opt = <T extends z.ZodTypeAny>(t: T) => t.optional().catch(undefined);
const ApprovalPayload = z.object({
  approver: opt(text(200)), method: opt(text(40)), terms_sha256: opt(z.string().regex(/^[0-9a-f]{64}$/)),
  amount: opt(z.string().regex(/^\d{1,13}(\.\d{1,2})?$/)), currency: opt(z.string().regex(/^[A-Z]{3}$/)),
  policy_version: opt(z.union([z.number().int(), z.string().max(40)])), batch: opt(z.object({ id: text(80) })),
});
/** What a proposal was filed for (src/policy/proposalParties.ts, src/policy/batch.ts batch.filed): whom it pays, how much, of what kind. */
const FiledPayload = z.object({
  kind: opt(text(60)), terms_sha256: opt(z.string().regex(/^[0-9a-f]{64}$/)), payees: opt(z.array(text(200)).max(500)), eur: opt(z.string().regex(/^\d{1,13}\.\d{2}$/)),
  totals: opt(z.record(z.string().regex(/^[A-Z]{3}$/), z.string().regex(/^\d{1,13}\.\d{2}$/))), lines: opt(z.array(z.object({ proposal_id: text(80) })).max(500)),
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

interface AuditRow { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string; row_hash: string }

// ---- Shadow mode ------------------------------------------------------------------------------------------------------

export type Would = "payable" | "held" | "needs_cfo";
/**
 * What the company did. A person's decision: in its own process (marked by a person: paid, would have paid, rejected;
 * or paid in the payments file it imported), or in Purser (the CFO signed, a person rejected, a person released a hold).
 * Not a person's decision: Purser's own hold, Purser's code paying within the limit, waiting, open.
 */
export type Did = "marked_paid" | "marked_would_pay" | "marked_rejected" | "csv_paid" | "paid_signed" | "signed" | "released" | "rejected"
  | "paid_alone" | "paid" | "waiting_cfo" | "held" | "unsure" | "open" | "other";
export type Match = "agree" | "differs" | "pending" | "unverified";

const WOULD_WORDS: Record<Would, string> = { payable: "Payable within the limit to pay alone", held: "Held for review by Purser's checks", needs_cfo: "Needs the CFO's signature" };
const DID_WORDS: Record<Did, string> = {
  marked_paid: "Paid in your own process (marked by a person)", marked_would_pay: "Would have paid in your own process (marked by a person)",
  marked_rejected: "Rejected in your own process (marked by a person)", csv_paid: "Paid in your own process (your payments file)",
  paid_signed: "Paid after the CFO signed the exact terms", signed: "The CFO signed the exact terms", released: "A person released Purser's hold",
  rejected: "Rejected by a person", paid_alone: "Paid by Purser's code within the limit to pay alone: no person decided", paid: "Paid, with no decision on record",
  waiting_cfo: "Waiting for the CFO's signature", held: "Held by Purser, waiting for a person", unsure: "A payment of it may already be out: it may have been paid. Look at the bank first", open: "Not decided yet", other: "Other",
};
/** A person's decision, to pay or to reject, or none. */
const DECISION: Partial<Record<Did, "pay" | "reject">> = {
  marked_paid: "pay", marked_would_pay: "pay", csv_paid: "pay", paid_signed: "pay", signed: "pay", released: "pay", marked_rejected: "reject", rejected: "reject",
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

/** What a person decided on one invoice, outside the approval events: the company's own mark, its payments file, a person's release or rejection in Purser. */
export interface PersonFacts { mark?: "paid" | "would_pay" | "rejected"; csvPaid?: boolean; released?: boolean; rejectedByPerson?: boolean }

/**
 * What Purser would have decided for one invoice, from its checks' findings and the decisions recorded on its proposal:
 * held for review when its checks held it (./pilotFigures.ts heldByChecks); payable when its payment was approved by code
 * within the CFO's limit, or its total is within the limit the records state; otherwise it needs the CFO's passkey over
 * its exact terms. `did`: what the company did, a person's decision first (its own process, then Purser's records).
 * Agreement counts only where a person decided: Purser's own hold, or its code paying within the limit, is not the
 * company agreeing with Purser.
 */
export function shadowOf(inv: { status: string; currency: string; total: string; unsure: boolean }, body: InvoiceBody | null, events: Set<string>, limit: { currency: string; cents: number } | null, person: PersonFacts = {}, own: OwnAnswer | null = null): { would: Would; why: string; did: Did; match: Match } {
  // A sandbox company's own invoice is judged as its page judges it (./ownInvoice.ts): without the stop for a real account.
  const checked = own?.say === "pay" ? { status: "ready", findings: [] } : own ? { status: inv.status, findings: (body?.findings ?? []).filter((f) => f.code !== "sandbox_real_iban" && f.code !== "new_supplier") } : { status: inv.status, findings: body?.findings ?? [] };
  const holding = holdingFindings(checked);
  const cents = toCents(inv.total);
  let would: Would, why: string;
  if (own?.say === "check") { would = "held"; why = "check the account with the supplier first"; }
  else if (heldByChecks(checked)) { would = "held"; why = holding.length ? `checks: ${[...new Set(holding.map((f) => f.code || "unnamed"))].slice(0, 6).join(", ")}` : own?.say === "hold" && own.code ? `checks: ${own.code}` : `held as ${inv.status.replace(/_/g, " ")}`; }
  else if (events.has("proposal.within_limit")) { would = "payable"; why = "approved by code within the limit to pay alone"; }
  else if (limit && cents !== null && inv.currency === limit.currency && cents <= limit.cents) { would = "payable"; why = `within the limit on record (${limit.currency} ${fromCents(limit.cents)})`; }
  else if (limit) { would = "needs_cfo"; why = cents === null ? "its total is not a plain amount: the CFO signs" : inv.currency === limit.currency ? `above the limit on record (${limit.currency} ${fromCents(limit.cents)})` : `in ${inv.currency}, not the limit's currency (${limit.currency})`; }
  else { would = "needs_cfo"; why = "no limit to pay alone on record: the CFO signs every invoice"; }
  // A bill a person closed as paid another way (./engine/outsideRoutes.ts) is one they say they paid: no second mark is needed.
  const did: Did = person.mark === "paid" || inv.status === "paid_elsewhere" ? "marked_paid" : person.mark === "would_pay" ? "marked_would_pay" : person.mark === "rejected" ? "marked_rejected"
    : person.csvPaid ? "csv_paid"
      : inv.status === "paid" ? (events.has("proposal.approved") ? "paid_signed" : events.has("proposal.within_limit") ? "paid_alone" : "paid")
        : events.has("proposal.rejected") || person.rejectedByPerson ? "rejected"
          : events.has("proposal.approved") ? "signed"
            : person.released ? "released"
              : inv.unsure ? "unsure"
              : inv.status === "waiting_cfo" ? "waiting_cfo"
                : HELD_STATUSES.has(inv.status) ? "held"
                  : inv.status === "ready" ? "open" : "other";
  const decision = DECISION[did];
  const heldByStatusOnly = would === "held" && !holding.length && !own;
  const match: Match = !decision ? (did === "paid" ? "unverified" : "pending")
    // Held only by its status: Purser's "would" is read from the same records as what was done, so it proves nothing.
    : heldByStatusOnly ? "unverified"
      : would === "held" ? (decision === "reject" ? "agree" : "differs")
        // Payable alone: a person paying agrees, rejecting does not. Needs the CFO: Purser left it to the CFO, so a
        // person's decision either way is the decision Purser asked for.
        : would === "payable" ? (decision === "pay" ? "agree" : "differs") : "agree";
  return { would, why, did, match };
}

async function approvalRows(db: TenantDb, where: Where = {}, limit = READ_ROWS): Promise<AuditRow[]> {
  return db.select<AuditRow>("audit_rows", { event: { in: [...APPROVAL_EVENTS] }, ...where }, { order: ["seq"], desc: true, limit });
}

/** A person's own actions on invoices in Purser's audit log: a hold released, an invoice rejected (actor human). */
const PERSON_EVENTS = ["ap.status", "ap.words_released", "ap.duplicate_cleared"] as const;
const StatusPayload = z.object({ from: opt(z.string().max(40)), to: opt(z.string().max(40)) });

interface MarkRow { id: string; source: "mark" | "csv"; invoice_id: string | null; invoice_no: string | null; did: "paid" | "would_pay" | "rejected"; amount_cents: number | null; paid_on: string | null; by_user: string; at: string }

/** The decision facts per invoice id: the company's marks, its payments file matched by invoice number, a person's actions. */
async function personFacts(db: TenantDb, invoices: readonly Invoice[]): Promise<{ facts: Map<string, PersonFacts & { csvAmountDiffers?: boolean }>; csv: { rows: number; matched: number; unmatched: number; ambiguous: number }; partial: boolean }> {
  const facts = new Map<string, PersonFacts & { csvAmountDiffers?: boolean }>();
  const fact = (id: string) => { let f = facts.get(id); if (!f) { f = {}; facts.set(id, f); } return f; };
  const marks = await db.select<MarkRow>("shadow_marks", {}, { order: ["at"], limit: READ_ROWS });
  const byNo = new Map<string, Invoice[]>();
  for (const i of invoices) { const k = noKey(i.row.invoice_no); if (k) byNo.set(k, [...(byNo.get(k) ?? []), i]); }
  const csv = { rows: 0, matched: 0, unmatched: 0, ambiguous: 0 };
  for (const m of marks) {
    if (m.source === "mark" && m.invoice_id) { fact(m.invoice_id).mark = m.did; continue; }
    if (m.source !== "csv") continue;
    csv.rows++;
    const hits = byNo.get(noKey(m.invoice_no ?? "")) ?? [];
    if (hits.length === 0) { csv.unmatched++; continue; }
    if (hits.length > 1) { csv.ambiguous++; continue; }
    csv.matched++;
    const f = fact(hits[0]!.row.id);
    f.csvPaid = true;
    const total = toCents(hits[0]!.row.total);
    if (m.amount_cents !== null && total !== null && total !== m.amount_cents) f.csvAmountDiffers = true;
  }
  const ids = invoices.map((i) => i.row.id);
  const acts = ids.length ? await db.upTo<AuditRow>("audit_rows", { event: { in: [...PERSON_EVENTS] }, actor: "human" }, { order: ["seq"], desc: true, max: READ_MAX }) : { rows: [], cut: false };
  const known = new Set(ids);
  for (const a of acts.rows) {
    if (!a.subject || !known.has(a.subject)) continue;
    if (a.event !== "ap.status") { fact(a.subject).released = true; continue; }
    const p = StatusPayload.safeParse(json(a.payload_json));
    if (!p.success) continue;
    if (p.data.to === "rejected") fact(a.subject).rejectedByPerson = true;
    else if (p.data.from && HELD_STATUSES.has(p.data.from) && p.data.to === "ready") fact(a.subject).released = true;
  }
  return { facts, csv, partial: acts.cut };
}

/** An invoice number as compared: case, spaces and leading or trailing punctuation do not matter. */
const noKey = (no: string): string => no.normalize("NFKC").toUpperCase().replace(/\s+/g, "").replace(/^[^A-Z0-9]+|[^A-Z0-9]+$/g, "");

type Summary = { invoices: number; agree: number; differs: number; pending: number; unverified: number; would: Record<Would, number> };
const emptySummary = (): Summary => ({ invoices: 0, agree: 0, differs: 0, pending: 0, unverified: 0, would: { payable: 0, held: 0, needs_cfo: 0 } });

export async function shadowDecisions(db: TenantDb, sql: Sql): Promise<unknown> {
  const { invoices, partial } = await loadInvoices(db, sql);
  const approvals = await approvalRows(db);
  const byProposal = new Map<string, Set<string>>();
  for (const a of approvals) if (a.subject) { const s = byProposal.get(a.subject) ?? new Set<string>(); s.add(a.event); byProposal.set(a.subject, s); }
  const map = (await db.select<{ body_json: string }>("authority_maps", {}, { order: ["at"], desc: true, limit: 1 }))[0];
  const limit = map ? aloneLimitOf(json(map.body_json)) : null;
  // The practice limit of a sandbox company (src/policy/practiceAlone.ts), while it is on: for invoices Purser made itself that no check notes anything about.
  const said = limit ? undefined : (await db.select<{ event: string }>("audit_rows", { event: { in: [PRACTICE_LIMIT_ON, PRACTICE_LIMIT_OFF] } }, { order: ["seq"], desc: true, limit: 1 }))[0];
  const practice = said?.event === PRACTICE_LIMIT_ON ? { currency: PRACTICE_ALONE_LIMIT.currency, cents: PRACTICE_ALONE_LIMIT.cents } : null;
  const { facts, csv, partial: actsCut } = await personFacts(db, invoices);
  const summary = { ...emptySummary(), groups: { yours: emptySummary(), practice: emptySummary() } };
  const own = new Map((await withOwn(db, invoices.map((i) => ({ ...(json(i.row.body_json) as object | null ?? {}), id: i.row.id, status: i.row.status, vendor: i.row.vendor })))).flatMap((i) => (i.own ? [[i.id, i.own] as const] : [])));
  const items = invoices.map((i) => {
    const r = i.row, body = i.body;
    const events = (body?.proposal_id && byProposal.get(body.proposal_id)) || new Set<string>();
    const f = facts.get(r.id) ?? {};
    const within = practice && i.group === "practice" && !(body?.findings ?? []).length && r.currency === practice.currency && (toCents(r.total) ?? Infinity) <= practice.cents ? practice : null;
    const s = shadowOf({ ...r, unsure: !!i.unsure }, body, events, limit ?? within, f, own.get(r.id) ?? null);
    // A credit note is no invoice: listed, and in no count.
    if (!i.credit) for (const t of [summary, summary.groups[i.group]]) { t.invoices++; t[s.match]++; t.would[s.would]++; }
    return {
      invoice_id: r.id, invoice_no: clean(r.invoice_no, 120), vendor: clean(r.vendor, 200), currency: CUR.test(r.currency) ? r.currency : null, total: r.total, total_cents: toCents(r.total),
      received_at: r.received_at, status: r.status, group: i.group, would: s.would, would_words: WOULD_WORDS[s.would], why: s.why, did: s.did, did_words: DID_WORDS[s.did], match: s.match,
      own: own.get(r.id)?.say ?? null, mark: f.mark ?? null, csv_amount_differs: !!f.csvAmountDiffers,
    };
  });
  return {
    items: items.slice(0, VALUE_LIST_CAP), more: items.length > VALUE_LIST_CAP, summary,
    // The checks' figures, defined once (./pilotFigures.ts): the pilot programme and the exit report show the same.
    checks: checkFigures(invoices),
    // The company's payments file: its rows, those matched to one invoice by number, and those that match none or several.
    payments_file: csv,
    // The rows read, against the cap: at the cap, older invoices and their approvals are left out and the counts are partial.
    read_rows: { invoices: invoices.length, approvals: approvals.length, cap: READ_ROWS, partial: partial || actsCut || approvals.length >= READ_ROWS },
    limit: limit ? { currency: limit.currency, amount: fromCents(limit.cents), source: "the company's authority map, as last pushed" } : null,
    how: "Purser's decision from its checks' findings and the decisions recorded on each payment; what your company did from a person's decision only: what a person marked or your payments file shows from your own process, or a person's signature, rejection or release in Purser. Purser's own hold and its code paying within the limit are not counted as agreement. Read only: nothing is paid or approved by it.",
  };
}

// ---- What the company did, in its own process (a signed-in person) -----------------------------------------------------

export const MARKS_MAX = 1000;
export const CSV_MAX_BYTES = 200_000;
export const ShadowMark = z.object({ invoice_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/), did: z.enum(["paid", "would_pay", "rejected"]) }).strict();
export const CsvBody = z.object({ csv: z.string().min(1).max(CSV_MAX_BYTES) }).strict();

/** The signed-in person behind a write: what the company did, and its supplier list, name a person; a key is refused. */
export function valuePerson(c: Caller): string {
  if (c.kind !== "session" || !c.user) throw new AuthError(403, "only a signed-in person says what the company did or brings its suppliers; a key cannot");
  return c.user;
}

/** One invoice's mark: what the company did with it in its own process (one per invoice; a new mark replaces it). */
export async function markInvoice(db: TenantDb, caller: Caller, b: z.infer<typeof ShadowMark>, now: Date): Promise<{ invoice_id: string; did: string; at: string }> {
  const user = valuePerson(caller);
  if (!(await db.one<{ id: string }>("invoices", { id: b.invoice_id }))) throw new ValueRefused(404, "not_found", `no invoice ${b.invoice_id} in this company's records; nothing was marked`);
  const at = now.toISOString(), id = `m_${b.invoice_id}`;
  const had = await db.one<{ id: string }>("shadow_marks", { id });
  if (!had && (await db.count("shadow_marks")) >= MARKS_MAX) throw new ValueRefused(409, "marks_full", `the company has ${MARKS_MAX} marks and payments already; nothing was marked`);
  await db.apply([db.callerGuard(caller, at), had
    ? db.update("shadow_marks", { id, source: "mark" }, { did: b.did, by_user: user, at })
    : db.insert("shadow_marks", { id, source: "mark", invoice_id: b.invoice_id, invoice_no: null, did: b.did, amount_cents: null, paid_on: null, by_user: user, at })]);
  return { invoice_id: b.invoice_id, did: b.did, at };
}

/** A CSV's rows: RFC 4180 quoting, a comma or a semicolon between cells; the first row names the columns. A quote never closed is refused. */
export function csvRows(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g) ?? []).length > (firstLine.match(/,/g) ?? []).length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === "\"") { if (src[i + 1] === "\"") { cell += "\""; i++; } else quoted = false; } else cell += ch;
    } else if (ch === "\"" && cell === "") quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && src[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; }
    else cell += ch;
  }
  // Everything after a quote that is never closed is one cell: rows would be missing without a word.
  if (quoted) throw new BadRequest("a quote (\") in the file is opened and never closed; nothing was imported");
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

/** The column of each wanted name, from the header row (case and spaces do not matter); a missing one is refused. */
function columns(header: string[], want: Record<string, readonly string[]>, optional: readonly string[] = []): Record<string, number> {
  const h = header.map((x) => x.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const out: Record<string, number> = {};
  for (const [k, names] of Object.entries(want)) {
    const i = h.findIndex((x) => names.includes(x));
    if (i < 0 && !optional.includes(k)) throw new BadRequest(`the first row names the columns: ${Object.values(want).map((n) => n[0]).join(", ")} (no "${names[0]}" column found); nothing was imported`);
    out[k] = i;
  }
  return out;
}

/**
 * A cell's text, control characters made spaces; null when it is longer than `max`, so an over-long name or number is
 * refused, never cut short (two names cut to the same text would merge two suppliers).
 */
const cellText = (s: string | undefined, max: number): string | null => { const t = clean(s ?? "", 100_000); return t.length > max ? null : t; };
/** An amount as integer cents: digits, and a point or a comma before at most two decimals; nothing else. */
export function amountCents(s: string): number | null {
  const m = /^(\d{1,13})(?:[.,](\d{1,2}))?$/.exec(s.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : null;
}
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

const payId = (no: string, day: string, cents: number | null): string => `c_${noKey(no)}_${day}_${cents}`;

/** The company's payments file (invoice number, amount, date paid): each row recorded as paid in its own process. */
export async function importPayments(db: TenantDb, caller: Caller, csv: string, now: Date): Promise<{ rows: number; added: number; already: number }> {
  const user = valuePerson(caller);
  const rows = csvRows(csv);
  if (rows.length < 2) throw new BadRequest("the file has no payments under its header row (invoice_no, amount, date); nothing was imported");
  if (rows.length - 1 > MARKS_MAX) throw new BadRequest(`at most ${MARKS_MAX} payments in one file; nothing was imported`);
  const col = columns(rows[0]!, { invoice_no: ["invoice_no", "invoice", "invoice_number", "number", "factuurnummer"], amount: ["amount", "total", "bedrag"], date: ["date", "paid_on", "paid", "datum"] });
  const wrong: string[] = [];
  const parsed = rows.slice(1).map((r, i) => {
    const cell = cellText(r[col.invoice_no!], 120), no = cell ?? "", amt = amountCents(r[col.amount!] ?? ""), day = (r[col.date!] ?? "").trim();
    if (cell === null) wrong.push(`row ${i + 2}: the invoice number is longer than 120 characters`);
    else if (!no || !/[A-Za-z0-9]/.test(no)) wrong.push(`row ${i + 2}: no invoice number`);
    if (amt === null) wrong.push(`row ${i + 2}: the amount is digits with at most two decimals, like 1309.50`);
    if (!isDay(day)) wrong.push(`row ${i + 2}: the date is YYYY-MM-DD`);
    return { no, amt, day };
  });
  if (wrong.length) throw new BadRequest(`${wrong.slice(0, 5).join("; ")}${wrong.length > 5 ? `; and ${wrong.length - 5} more` : ""}; nothing was imported`);
  const at = now.toISOString();
  const ids = parsed.map((p) => payId(p.no, p.day, p.amt));
  // Known by what each row holds, not by its id: before 24 Dec 2026 a long number was cut in the id.
  const existing = new Set((await db.select<{ invoice_no: string | null; paid_on: string | null; amount_cents: number | null }>("shadow_marks", { source: "csv" }, { limit: READ_ROWS })).map((r) => payId(r.invoice_no ?? "", r.paid_on ?? "", r.amount_cents)));
  const fresh = [...new Map(parsed.map((p, i) => [ids[i]!, p] as const)).entries()].filter(([id]) => !existing.has(id));
  if ((await db.count("shadow_marks")) + fresh.length > MARKS_MAX) throw new BadRequest(`the company would hold more than ${MARKS_MAX} marks and payments; nothing was imported`);
  await db.apply([db.callerGuard(caller, at), ...fresh.map(([id, p]) => db.insert("shadow_marks", { id, source: "csv", invoice_id: null, invoice_no: p.no, did: "paid", amount_cents: p.amt, paid_on: p.day, by_user: user, at }))]);
  return { rows: parsed.length, added: fresh.length, already: parsed.length - fresh.length };
}

// ---- The approvals register -------------------------------------------------------------------------------------------

interface Filed { sha: string | null; kind: string | null; payees: string[]; money: { currency: string; cents: number | null } | null; payments: number | null }
/** What each of these proposals was filed for, from the audit log's own rows; one with no such row is not in the answer. */
async function filedFor(db: TenantDb, ids: string[]): Promise<Map<string, Filed>> {
  const out = new Map<string, Filed>(), lines = new Map<string, string[]>(), names = new Map<string, string[]>();
  const read = async (subjects: string[]): Promise<void> => {
    for (let i = 0; i < subjects.length; i += 60) for (const r of bySeq(await db.select<{ seq: number; event: string; subject: string; payload_json: string }>("audit_rows", { event: { in: ["proposal.created", "batch.filed"] }, subject: { in: subjects.slice(i, i + 60) } }))) {
      const p = parsed(FiledPayload, r.payload_json), was = out.get(r.subject); if (!p) continue;
      const total = Object.entries(p.totals ?? {}), money = p.eur ? { currency: "EUR", cents: toCents(p.eur) } : total.length === 1 ? { currency: total[0]![0], cents: toCents(total[0]![1]) } : null;
      out.set(r.subject, { sha: p.terms_sha256 ?? was?.sha ?? null, kind: p.kind ?? was?.kind ?? null, payees: p.payees ?? was?.payees ?? [], money: money ?? was?.money ?? null, payments: p.lines?.length ?? was?.payments ?? null });
      if (p.payees) names.set(r.subject, p.payees);
      if (p.lines) lines.set(r.subject, p.lines.map((l) => l.proposal_id));
    }
  };
  await read(ids);
  // A batch names its lines, and each line whom it pays.
  await read([...new Set([...lines.values()].flat())].filter((id) => !out.has(id)));
  for (const [id, ls] of lines) { const f = out.get(id)!; if (!f.payees.length) f.payees = [...new Set(ls.flatMap((l) => names.get(l) ?? []))]; }
  return out;
}

export async function approvalsRegister(db: TenantDb, q: URLSearchParams): Promise<unknown> {
  const rawBefore = q.get("before"), rawLimit = q.get("limit");
  if (rawBefore !== null && !/^\d{1,12}$/.test(rawBefore)) throw new BadRequest("before is an audit row's number, like 120");
  if (rawLimit !== null && !/^\d{1,6}$/.test(rawLimit)) throw new BadRequest("limit is a number from 1 to 200");
  const limit = Math.max(1, Math.min(VALUE_LIST_CAP, Number(rawLimit ?? VALUE_LIST_CAP)));
  const rows = await approvalRows(db, rawBefore !== null ? { seq: { op: "<", v: Number(rawBefore) } } : {}, limit + 1);
  // The amount of a payment's proposal: its invoice's total (the invoice that names the proposal), when the row has none.
  const { rows: invoices, cut } = await db.upTo<InvoiceRow>("invoices", {}, { order: ["received_at", "id"], desc: true, max: READ_MAX });
  const byProposal = new Map<string, InvoiceRow>();
  for (const r of invoices) { const b = parsedBody(r.body_json); if (b?.proposal_id && !byProposal.has(b.proposal_id)) byProposal.set(b.proposal_id, r); }
  const shown = rows.slice(0, limit), filed = await filedFor(db, [...new Set(shown.flatMap((a) => (a.subject && !byProposal.has(a.subject) ? [a.subject] : [])))]);
  const items = shown.map((a) => {
    const p = parsed(ApprovalPayload, a.payload_json);
    const inv = a.subject ? byProposal.get(a.subject) : undefined;
    const fromRow = p?.amount && p.currency ? { currency: p.currency, cents: toCents(p.amount) } : null;
    // The amount the row itself records is the signed one; otherwise the invoice's total, labelled as such (a payment
    // can be signed for less, an agreed early-payment discount), never shown as the amount signed.
    // No invoice names it any more (it was paid by a later request), or it is a batch: what was filed under these exact terms.
    const f = inv || !a.subject ? undefined : filed.get(a.subject), asked = f && (!p?.terms_sha256 || p.terms_sha256 === f.sha) ? f : undefined;
    const money = fromRow ?? (inv ? { currency: inv.currency, cents: toCents(inv.total) } : asked?.money ?? null);
    const amountSource = fromRow ? "terms" : inv ? "invoice_total" : asked?.money ? "filed" : null;
    const cur = money && CUR.test(money.currency) ? money.currency : null;
    const o = OUTCOME[a.event as ApprovalEvent] ?? { code: "other", words: a.event };
    return {
      seq: a.seq, at: a.ts, event: a.event, outcome: o.code, outcome_words: o.words,
      who: clean(p?.approver ?? (a.actor === "system" ? "Purser's code" : a.actor), 200), method: p?.method ? clean(p.method, 40) : null,
      proposal_id: a.subject ? clean(a.subject, 120) : null, terms_sha256: p?.terms_sha256 ?? null, policy_version: typeof p?.policy_version === "string" ? clean(p.policy_version, 40) : p?.policy_version ?? null, batch: p?.batch ? clean(p.batch.id, 80) : null,
      currency: cur, amount_cents: cur ? money?.cents ?? null : null, amount: cur && money && money.cents !== null ? fromCents(money.cents) : null, amount_source: cur && money?.cents != null ? amountSource : null,
      invoice_id: inv ? clean(inv.id, 120) : null, invoice_no: inv ? clean(inv.invoice_no, 120) : null, vendor: inv ? clean(inv.vendor, 200) : asked?.payees.length ? clean(asked.payees.slice(0, 3).join(", ") + (asked.payees.length > 3 ? ", ..." : ""), 200) : null, kind: asked?.kind ?? null, payments: asked?.payments ?? null, row_hash: a.row_hash,
    };
  });
  return { items, more: rows.length > limit, next_before: rows.length > limit ? items.at(-1)!.seq : null, events: APPROVAL_EVENTS,
    // Past the cap, a decision on an older invoice stands without its invoice and the invoice's total.
    read_rows: { invoices: invoices.length, cap: READ_MAX, partial: cut } };
}

// ---- Suppliers ----------------------------------------------------------------------------------------------------------

// Asked when it is used: ./ownInvoice.ts and this file reach each other, so its value may not be there yet while they load.
const key = (name: string): string => supplierKey(name);

interface ListRow { id: string; name: string; name_key: string; country: string; iban_last4: string; iban_sha256: string | null; imported_at: string; imported_by: string }

/**
 * The account key Purser hashes an IBAN by (src/payouts/routes.ts accountKey: a UK IBAN as its sort code and account
 * number, any other as written without spaces, upper case), hashed as src/agents/invoice.ts ibanSha does: the hash an
 * invoice's reading carries in the engine. It is never stored here: it becomes a mark under the company's own key
 * (./accountMarks.ts), or where its accounts are not marked the company's engine makes a token of it (src/ap/accountToken.ts).
 * Two of either compare without this database holding the IBAN, or a hash that can be tried back to it.
 */
export async function accountSha(iban: string): Promise<string> {
  const i = iban.replace(/[\s-]/g, "").toUpperCase();
  return sha256Hex(i.startsWith("GB") && i.length === 22 ? `GB:${i.slice(8, 14)}:${i.slice(14)}` : i);
}
/** An IBAN by its shape and ISO 13616 check digits (mod 97), never kept. */
export function ibanValid(iban: string): boolean {
  const i = iban.replace(/[\s-]/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(i)) return false;
  let r = 0;
  for (const ch of i.slice(4) + i.slice(0, 4)) { const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55); for (const d of v) r = (r * 10 + Number(d)) % 97; }
  return r === 1;
}

export const SUPPLIERS_MAX = 1000;

/** In the place of a token, for a company without an engine to make one: a full IBAN was given, and only its last four are kept. */
export const FULL_GIVEN = "full";
const HASH = /^[0-9a-f]{64}$/;
/** The hashes' tokens, from the company's engine. */
export type AccountTokens = (hashes: string[]) => Promise<string[]>;

/**
 * The company's supplier list from a CSV (name, IBAN or its last four, country): new names added; a name already on the
 * list with the same account and country is left as it is. An account (or country) that differs from the one listed is
 * refused, never overwritten: a list whose account an import could swap would show a fraudster's account as "as on your
 * list"; a changed bank account is checked and called back on its own page. A full IBAN is checked (mod 97, its country
 * against the one given) and kept only as its last four and its mark or token: never stored, never in an answer. Over-long
 * names are refused, not cut. A supplier on the list is not on file: its first invoice still waits for a person's check
 * and the CFO's passkey over the new payee (src/ap/vendors.ts), as every new supplier's does.
 */
export async function importSuppliers(db: TenantDb, caller: Caller, csv: string, now: Date, tokens?: AccountTokens): Promise<{ rows: number; added: number; unchanged: number; listed: number; on_file_rule: string }> {
  const user = valuePerson(caller);
  const rows = csvRows(csv);
  if (rows.length < 2) throw new BadRequest("the file has no suppliers under its header row (name, iban, country); nothing was imported");
  if (rows.length - 1 > SUPPLIERS_MAX) throw new BadRequest(`at most ${SUPPLIERS_MAX} suppliers in one file; nothing was imported`);
  const col = columns(rows[0]!, { name: ["name", "supplier", "leverancier", "naam"], iban: ["iban", "iban_last4", "account", "rekening"], country: ["country", "land"] }, ["country"]);
  let mark: Marker | null;
  const have = new Map((await db.select<ListRow>("supplier_list", {}, { limit: READ_ROWS })).map((r) => [r.name_key, r] as const));
  try {
    mark = await db.accountMarker(true);
    // A mark this company's key did not make refuses the whole file: nothing on the list could be compared.
    if (mark) for (const { iban_sha256: v } of have.values()) if (v && markedWith(v) !== null) mark(v);
  } catch (e) {
    if (!(e instanceof AccountKeyAway)) throw e;
    throw new BadRequest("the key your suppliers' accounts are kept under is not available now, so the file cannot be compared with your list; nothing was imported, try again later");
  }
  const wrong: string[] = [];
  type P = { name: string; k: string; country: string; last4: string; sha: string | null; row: number };
  const read: P[] = [], tokenOf = new Map<string, string>();
  const twin = (a: P, b: P) => a.last4 === b.last4 && a.sha === b.sha && a.country === b.country;
  /**
   * The same account as the one listed: by its mark, its token, or the hash a row from before 25 December 2026 still holds.
   * One that cannot be compared (another ledger's key, or only its last four kept) is taken for the same when its last four
   * are: what is listed stays as it is. A stored value of no known form is never the same.
   */
  const asListed = (a: P, b: ListRow): boolean => {
    const v = b.iban_sha256;
    if (a.last4 !== b.iban_last4 || a.country !== b.country || (a.sha === null) !== (v === null)) return false;
    if (a.sha === null || v === null) return true;
    if (HASH.test(v)) return a.sha === v;
    if (markedWith(v) !== null) return mark ? mark(a.sha) === v : true;
    return ACCOUNT_TOKEN.test(v) ? sameAccountToken(tokenOf.get(a.sha), v) ?? true : v === FULL_GIVEN;
  };
  for (const [i, r] of rows.slice(1).entries()) {
    const n = i + 2, name = cellText(r[col.name!], 140), acct = (r[col.iban!] ?? "").replace(/[\s-]/g, "").toUpperCase();
    let country = col.country! >= 0 ? (r[col.country!] ?? "").trim().toUpperCase() : "";
    if (name === null) { wrong.push(`row ${n}: the name is longer than 140 characters`); continue; }
    if (!name) { wrong.push(`row ${n}: no name`); continue; }
    let last4: string, sha: string | null = null;
    if (/^[A-Z0-9]{4}$/.test(acct)) last4 = acct;
    else if (ibanValid(acct)) {
      if (country && country !== acct.slice(0, 2)) { wrong.push(`row ${n}: the country is not the IBAN's own (its first two letters)`); continue; }
      last4 = acct.slice(-4); sha = await accountSha(acct); country = acct.slice(0, 2);
    } else { wrong.push(`row ${n}: the account is a full IBAN (its check digits are wrong or it is cut short) or its last four characters`); continue; }
    if (!/^[A-Z]{2}$/.test(country)) { wrong.push(`row ${n}: the country is two letters, like NL`); continue; }
    read.push({ name, k: key(name), country, last4, sha, row: n });
  }
  const hashes = [...new Set([...read.map((p) => p.sha), ...[...have.values()].map((l) => l.iban_sha256)].filter((h): h is string => h !== null && HASH.test(h)))];
  // Under the company's own key a mark needs no engine; a token already listed is compared with the engine's all the same.
  if (tokens && hashes.length && (!mark || [...have.values()].some((l) => ACCOUNT_TOKEN.test(l.iban_sha256 ?? "")))) {
    let made: string[] = [];
    try { made = await tokens(hashes); } catch { /* said below */ }
    if (made.length !== hashes.length || !made.every((t) => ACCOUNT_TOKEN.test(t))) throw new BadRequest("the company's engine did not answer, so the accounts could not be compared or kept safely; nothing was imported: try again in a minute");
    made.forEach((t, i) => tokenOf.set(hashes[i]!, t));
  }
  const parsed = new Map<string, P>();
  for (const p of read) {
    const twice = parsed.get(p.k), listed = have.get(p.k);
    if (twice && !twin(p, twice)) { wrong.push(`row ${p.row}: the same supplier as row ${twice.row} with another account or country`); continue; }
    if (listed && !asListed(p, listed)) { wrong.push(`row ${p.row}: listed on ${listed.imported_at.slice(0, 10)} with another account or country; an import never changes a listed account (a changed bank account is checked and called back on its own page)`); continue; }
    parsed.set(p.k, p);
  }
  if (wrong.length) throw new BadRequest(`${wrong.slice(0, 5).join("; ")}${wrong.length > 5 ? `; and ${wrong.length - 5} more` : ""}; nothing was imported`);
  const fresh = [...parsed.values()].filter((p) => !have.has(p.k));
  if (have.size + fresh.length > SUPPLIERS_MAX) throw new BadRequest(`the list would hold more than ${SUPPLIERS_MAX} suppliers; nothing was imported`);
  const at = now.toISOString(), kept = (h: string | null) => (h === null ? null : mark ? mark(h) : tokenOf.get(h) ?? FULL_GIVEN);
  // A hash from before 25 December 2026 becomes a token with the first import after it (a mark by the daily job, ./accountMarks.ts
  // markOldAccounts), and a token of the very account in this file a mark, once the company's accounts are marked.
  const old: { id: string; to: string | null }[] = [];
  for (const [k, l] of have) {
    const v = l.iban_sha256, p = parsed.get(k);
    if (v === null) continue;
    if (HASH.test(v)) { if (!mark && tokenOf.has(v)) old.push({ id: l.id, to: kept(v) }); }
    else if (mark && p?.sha && sameAccountToken(tokenOf.get(p.sha), v)) old.push({ id: l.id, to: kept(p.sha) });
  }
  if (fresh.length || old.length) await db.apply([db.callerGuard(caller, at), ...old.map((l) => db.update("supplier_list", { id: l.id }, { iban_sha256: l.to })), ...fresh.map((p) => db.insert("supplier_list", { id: `sl_${crypto.randomUUID()}`, name: p.name, name_key: p.k, country: p.country, iban_last4: p.last4, iban_sha256: kept(p.sha), imported_at: at, imported_by: user }))]);
  return {
    rows: rows.length - 1, added: fresh.length, unchanged: parsed.size - fresh.length, listed: have.size + fresh.length,
    on_file_rule: "On your list is not on file: a new supplier's first invoice still waits for a person's check of its bank details and the CFO's passkey over the new payee. A listed account is never changed by an import.",
  };
}

export async function suppliersSummary(db: TenantDb, q: URLSearchParams): Promise<unknown> {
  const search = q.get("q");
  if (search !== null && search.length > 80) throw new BadRequest("q is at most 80 characters");
  const needle = search ? key(search) : "";
  const { rows: vendors, cut: vendorsCut } = await db.upTo<{ id: string; name: string; status: string; body_json: string }>("vendors", {}, { order: ["name", "id"], max: READ_MAX });
  const { rows: invoices, cut: invoicesCut } = await db.upTo<InvoiceRow>("invoices", {}, { order: ["received_at", "id"], desc: true, max: READ_MAX });
  // The list never holds more than one read gives (SUPPLIERS_MAX, held to by the import).
  const list = await db.select<ListRow>("supplier_list", {}, { order: ["name"], limit: SUPPLIERS_MAX });
  interface Sup { name: string; on_file: boolean; vendor_id: string | null; status: string; listed: ListRow | null; invoices: number; /** Credit notes that stand, and of those the ones nobody accepted yet. */ credits: number; credits_open: number; held: number; paid: number; unreadable: number; totals: Map<string, { cents: number; count: number }>; last: { invoice_id: string; invoice_no: string; received_at: string; currency: string; total: string; status: string; last4: string | null; account: string | null } | null }
  const sups = new Map<string, Sup>();
  const sup = (name: string): Sup => {
    const k = key(name);
    let s = sups.get(k);
    if (!s) { s = { name: clean(name, 200), on_file: false, vendor_id: null, status: "not_on_file", listed: null, invoices: 0, credits: 0, credits_open: 0, held: 0, paid: 0, unreadable: 0, totals: new Map(), last: null }; sups.set(k, s); }
    return s;
  };
  for (const v of vendors) {
    const b = parsed(VendorBody, v.body_json);
    const s = sup(v.name || b?.name || v.id);
    s.on_file = true; s.vendor_id = v.id; s.status = /^[a-z_ -]{1,40}$/i.test(v.status) ? v.status.toLowerCase() : "on_file";
  }
  for (const l of list) { const s = sup(l.name); s.listed = l; if (!s.on_file) s.status = "on_your_list"; }
  for (const r of invoices) {
    if (!r.vendor) continue;
    const b = parsedBody(r.body_json);
    // A statement of account is no invoice of theirs: it lists the ones that are counted here already.
    if (b && notYetABill({ ...b, status: r.status })) continue;
    const s = sup(r.vendor), credit = b?.doc_kind === "credit_note";
    // A credit note is no invoice of theirs to pay: counted apart, taken off the total once a person accepted it, and not in
    // it before. One that was rejected counts nowhere.
    if (credit) {
      const stands = creditStands({ doc_kind: "credit_note", status: r.status, findings: b?.findings?.map((f) => ({ code: f.code, level: f.level ?? "" })) }), c = toCents(r.total);
      if (!stands) continue;
      s.credits++;
      if (!b?.credit_accepted_at) { s.credits_open++; continue; }
      if (c === null || !/^[A-Z]{3}$/.test(r.currency)) s.unreadable++;
      else { const t = s.totals.get(r.currency) ?? { cents: 0, count: 0 }; t.cents -= c; s.totals.set(r.currency, t); }
      continue;
    }
    s.invoices++;
    if (HELD_STATUSES.has(r.status)) s.held++;
    if (r.status === "paid") s.paid++;
    const c = toCents(r.total);
    if (c === null || !/^[A-Z]{3}$/.test(r.currency)) s.unreadable++;
    else { const t = s.totals.get(r.currency) ?? { cents: 0, count: 0 }; t.cents += c; t.count++; s.totals.set(r.currency, t); }
    if (!s.last || r.received_at > s.last.received_at) {
      s.last = { invoice_id: r.id, invoice_no: clean(r.invoice_no, 120), received_at: r.received_at, currency: r.currency, total: r.total, status: r.status, last4: b?.iban_last4?.toUpperCase() ?? null, account: b?.reading?.account_token ?? b?.reading?.account_sha256 ?? null };
    }
  }
  // The account the last invoice asks to be paid to, against the one the company listed: its token or its mark when both
  // have one, else its last four: other digits are another account, the same ones say it is the same only of a supplier
  // listed by them alone. A difference is said; it changes nothing (the checks hold such an invoice on their own).
  const account = async (s: Sup): Promise<"matches" | "differs" | "not_compared"> => {
    if (!s.listed || !s.last) return "not_compared";
    const a = s.listed.iban_sha256, b = s.last.account;
    const same = a && b ? sameAccountToken(a, b) ?? (isFingerprint(a) && isFingerprint(b) ? await sameStoredAccount(a, b, () => db.accountMarker()) : null) : null;
    if (same !== null) return same ? "matches" : "differs";
    if (!s.last.last4) return "not_compared";
    if (s.listed.iban_last4 !== s.last.last4) return "differs";
    // Listed with a full IBAN, and read with none, or one that cannot be compared (another ledger's key, or the key is away): not told by four digits.
    return a ? "not_compared" : "matches";
  };
  // Who listed each supplier, by name (an erased person is said as such, never their old name).
  const names = new Map<string, string>();
  for (const u of new Set(list.map((l) => l.imported_by))) { const p = await db.one<{ display_name: string; erased_at: string | null }>("users", { id: u }); names.set(u, !p ? "a person no longer here" : p.erased_at ? "an erased person" : clean(p.display_name, 120)); }
  const all = [...sups.values()].filter((s) => !needle || key(s.name).includes(needle))
    .sort((a, b) => (b.last?.received_at ?? "").localeCompare(a.last?.received_at ?? "") || a.name.localeCompare(b.name));
  return {
    items: await Promise.all(all.slice(0, VALUE_LIST_CAP).map(async (s) => ({
      name: s.name, on_file: s.on_file, vendor_id: s.vendor_id, status: s.status, invoices: s.invoices, credits: s.credits, credits_open: s.credits_open, held: s.held, paid: s.paid, unreadable_totals: s.unreadable,
      listed: s.listed ? { country: s.listed.country, iban_last4: s.listed.iban_last4, account: await account(s), listed_by: names.get(s.listed.imported_by) ?? "a person no longer here", listed_at: s.listed.imported_at } : null,
      totals: [...s.totals.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([currency, t]) => ({ currency, cents: t.cents, amount: `${t.cents < 0 ? "-" : ""}${fromCents(Math.abs(t.cents))}`, count: t.count })),
      last_invoice: s.last ? { invoice_id: s.last.invoice_id, invoice_no: s.last.invoice_no, received_at: s.last.received_at, currency: s.last.currency, total: s.last.total, status: s.last.status } : null,
    }))),
    total: all.length, listed: list.length, more: all.length > VALUE_LIST_CAP, read_rows: { vendors: vendors.length, invoices: invoices.length, cap: READ_MAX, partial: vendorsCut || invoicesCut },
  };
}

// ---- The routes -------------------------------------------------------------------------------------------------------

export interface ValueCtx { url: URL; db: TenantDb | null; now: Date; caller: Caller | null; env: { sql: Sql; engine?: ((tenantId: string) => { accountTokens(hashes: string[]): Promise<string[]> }) | undefined } }
export interface ValueKit<C extends ValueCtx> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
export interface ValueRoute<C extends ValueCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "ap"; run: (c: C) => Promise<Response> }

const refused = (kit: { json(status: number, body: unknown): Response }, e: unknown): Response => {
  if (e instanceof ValueRefused) return kit.json(e.status, { error: e.message, code: e.code });
  throw e;
};

/** The request bodies the OpenAPI document shows (cloud/src/app.ts BODIES). */
export const VALUE_BODIES: Record<string, z.ZodType> = { "POST /v1/shadow/marks": ShadowMark, "POST /v1/shadow/import": CsvBody, "POST /v1/suppliers/import": CsvBody };

export function valueRoutes<C extends ValueCtx>(kit: ValueKit<C>): ValueRoute<C>[] {
  return [
    { method: "GET", path: "/v1/shadow/decisions", summary: "Shadow mode: for the newest invoices Purser read (at most 200 listed, `more` beyond), what Purser would have decided (payable within the CFO's limit, held for review by its checks, or needs the CFO's signature, with why) beside what the company did, and whether they agree. Agreement counts only where a person decided: in the company's own process (a mark, POST /v1/shadow/marks, or its payments file, POST /v1/shadow/import) or in Purser (the CFO signed, a person rejected or released a hold); Purser's own hold and its code paying within the limit are `pending`, never agreement. Each item's `group` (yours or practice: the invoices Purser generated); the counts, per group too; `checks`, the checks' figures defined once (held for review, stopped as fraud or duplicate, new supplier; the same as GET /v1/pilot/program's); the payments file's rows matched; the limit to pay alone the company's authority map states (null when none). Reads only.", need: "read", run: async (c) =>
      kit.json(200, await shadowDecisions(c.db!, c.env.sql)) },
    { method: "POST", path: "/v1/shadow/marks", summary: "What the company did with one invoice in its own process, as a signed-in person says (a key is refused, 403): { invoice_id, did: paid, would_pay or rejected }; one per invoice, a new one replaces it. An invoice not in the company's records is 404 not_found; more than 1,000 marks and payments, 409 marks_full. It pays, approves and releases nothing: Shadow mode compares Purser with it.", need: "ap", run: async (c) => {
      try { return kit.json(200, await markInvoice(c.db!, c.caller!, await kit.body(c, ShadowMark, 1000), c.now)); } catch (e) { return refused(kit, e); }
    } },
    { method: "POST", path: "/v1/shadow/import", summary: "The company's payments file, from a signed-in person (session only: a key is refused, 403; no fresh passkey: it records what happened and moves no money): { csv } (at most 200 KB), its first row naming the columns invoice_no, amount and date (YYYY-MM-DD); a comma or a semicolon between cells. Each row is recorded as paid in the company's own process (amount in integer cents) and matched to an invoice by its number in Shadow mode; a row seen before is not added again. Any row that does not read (no number, an amount that is not digits with at most two decimals, a date that is not a day) refuses the whole file (400, the rows named); nothing is paid or approved by it.", need: "ap", run: async (c) => {
      // The company's own records: not before its agreement is recorded (./pilotAgreement.ts).
      await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
      return kit.json(200, await importPayments(c.db!, c.caller!, (await kit.body(c, CsvBody, CSV_MAX_BYTES + 1000)).csv, c.now));
    } },
    { method: "GET", path: "/v1/approvals/register", summary: "The approvals register: every approval and signature decision in the company's audit log (approved, rejected, first of two signatures or keys, within the CFO's limit by code, signed too late), newest first: who, when, the method, the terms' SHA-256, the amount (integer cents) and its invoice, the outcome, the audit row's number and hash. `limit` (1 to 200, the default) and `before` (an audit row's number) page it; `next_before` is the next page's. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await approvalsRegister(c.db!, c.url.searchParams)) },
    { method: "GET", path: "/v1/suppliers/summary", summary: "The suppliers, from the company's suppliers on file, its own supplier list and its invoices: each one's invoice count (held and paid among them), totals per currency in integer cents, the last invoice and status (its status on file, on_your_list, or not_on_file), and for a listed one its country, the account's last four and whether the last invoice's account matches it (by the account's hash when both have one, else its last four); the most recent first, at most 200 (`more` beyond). `q` (at most 80 characters) searches by name. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await suppliersSummary(c.db!, c.url.searchParams)) },
    { method: "POST", path: "/v1/suppliers/import", summary: "The company's supplier list, from a signed-in person with a fresh passkey assertion (session only: a key is refused, 403): { csv } (at most 200 KB), its first row naming the columns name, iban and country (a full IBAN, checked by its check digits and kept only as its last four and the account's SHA-256, or its last four; the country, two letters, may come from the IBAN). A name already listed with the same account and country is left as it is; with another account or country the whole file is refused (400): an import never changes a listed account (a changed bank account is checked and called back on its own page). Any row that does not read refuses the whole file (400, the rows named). On the list is not on file: a new supplier's first invoice still waits for a person's check of its bank details and the CFO's passkey over the new payee (src/ap/vendors.ts); nothing is paid, approved or added at the bank by it.", need: "ap", run: async (c) => {
      await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
      return kit.json(200, await importSuppliers(c.db!, c.caller!, (await kit.body(c, CsvBody, CSV_MAX_BYTES + 1000)).csv, c.now, c.env.engine ? async (h) => c.env.engine!(c.caller!.tenantId).accountTokens(h) : undefined));
    } },
  ];
}
