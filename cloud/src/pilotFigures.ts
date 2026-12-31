// The pilot's figures, each defined once (12 Dec 2026). Shadow mode (GET /v1/shadow/decisions, ./valueRoutes.ts), the
// pilot programme (GET /v1/pilot/program, ./pilotProgram.ts) and the pilot exit report read these functions and nothing
// else, so a figure means the same on every page:
//
//   held for review          an invoice Purser's checks held for a person: a finding that blocks, needs review or waits
//                            for a new supplier, or a held status (blocked, needs_review, needs_vendor)
//   stopped (fraud or dup.)  of those, one with a fraud or duplicate finding (STOP_CODES) that was not paid
//   failed                   its payment failed after it was sent, or came back (./paymentLog.ts): in none of those above
//   credit notes             in no count and no sum of invoices: counted apart
//   new supplier             of those, one that only waits for its supplier to be put on file
//   your / practice          practice invoices are the ones Purser generated: the pilot programme's (pilot_releases) and
//                            the sandbox tools' (sandbox_generated); every other invoice is the company's own
//
// Each fraud case the programme sent is followed to where it stands now (stopped, held by another check, not filed again,
// passed the checks, paid), so a case that is not "stopped" is never shown as a miss it is not, and one that was missed
// is named as one.
//
// Every query names the company (tenant_id): the invoices through the tenant-scoped data layer (./tenant.ts), the
// programme's own tables with tenant_id = ? (invariant 4). What the records hold is data (invariant 6): an invoice's body
// is parsed with zod first and what does not parse counts as absent. Nothing here pays, approves or writes.
import { isAccountFingerprint } from "../../src/lib/accountForm.js";
import { z } from "zod";
import { ACCOUNT_TOKEN } from "../../src/lib/accountToken.js";
import { unsettledOf } from "./billState.js";
import { LET_GO, PAYMENT_EVENTS, paymentLogOf, readLog, type Bounced, type LogRow, type PaymentLog } from "./paymentLog.js";
import { unsureOf } from "./stands.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

/** The finding codes of a case Purser stopped: fraud signals and duplicates (src/ap/checkerCore.ts, src/ap/inbox.ts).
 * Not sandbox_real_iban: that an invoice names a real account is the pilot's own rule, and nothing is wrong with it. */
export const STOP_CODES = ["duplicate", "possible_duplicate", "possible_fraud", "bank_details_changed", "bank_change_language", "account_denied", "account_denied_before", "bic_unclear", "sender_unverified", "hidden_text", "sum_mismatch", "totals_mismatch", "instructions_in_document", "payee_blocked"] as const;
/** Statuses an invoice waits in for a person, because Purser's checks held it (src/ap/checkerCore.ts ApStatus). */
export const HELD_STATUSES: ReadonlySet<string> = new Set(["blocked", "needs_review", "needs_vendor"]);
/** Finding levels that hold an invoice: block stops payment, review needs a person, wait is a new supplier. */
const HOLDING_LEVELS: ReadonlySet<string> = new Set(["block", "review", "wait"]);
/** The most rows Shadow mode and the pilot's figures read of a table; past it they say so (partial). */
export const READ_ROWS = 1000;
/** The most rows the hours saved, Claude's tokens, the suppliers, the register's bills and route_money_out read, page by
 * page (./tenant.ts upTo), the newest first; past it each says so. */
export const READ_MAX = 5000;

// ---- Parsing what an invoice's body holds -----------------------------------------------------------------------------

// Each field on its own: one that does not parse is absent, and the others still count.
const opt = <T extends z.ZodTypeAny>(t: T) => t.optional().catch(undefined);
// A finding that does not parse is kept as one without a code or level (it neither holds nor names a check).
const Finding = z.object({ code: z.string().regex(/^[a-z_]{1,40}$/).catch(""), level: opt(z.string().max(20)), cleared: opt(z.string().max(80)) }).catch({ code: "", level: undefined });
export const InvoiceBody = z.object({
  proposal_id: opt(z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/)),
  findings: opt(z.array(Finding).max(200)),
  payable: opt(z.boolean()),
  doc_kind: opt(z.string().max(40)),
  classified_by: opt(z.string().max(80)),
  // A person accepted this credit note (src/ap/credits.ts).
  credit_accepted_at: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}/)),
  paid_at: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}/)),
  own_bank: opt(z.object({ state: opt(z.string().max(20)), on: opt(z.string().max(40)) })),
  iban_last4: opt(z.string().regex(/^[A-Za-z0-9]{4}$/)),
  // The account's fingerprint, or its token: what the company's engine sends (../../src/ap/accountToken.ts).
  reading: opt(z.object({ account_sha256: opt(z.string().refine(isAccountFingerprint)), account_token: opt(z.string().regex(ACCOUNT_TOKEN)) })),
});
export type InvoiceBody = z.infer<typeof InvoiceBody>;

export function parseJson(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}
export function parsedBody(raw: string): InvoiceBody | null {
  const r = InvoiceBody.safeParse(parseJson(raw));
  return r.success ? r.data : null;
}

// ---- One invoice ------------------------------------------------------------------------------------------------------

export type Group = "yours" | "practice";
export interface Checked { status: string; findings: readonly { code: string; level?: string | undefined; /** The clearance that ended it: a person answered it, and it stays as a note (src/ap/holdClearance.ts). */ cleared?: string | undefined }[]; /** Its payment failed or came back: that is why it is where it is, not a check. */ failed?: boolean | undefined; /** A payment of it was sent and got no answer: it may have been paid, so nothing may call it stopped, held or not paid. */ unsure?: boolean | undefined }

export const holdingFindings = (inv: Checked) => inv.findings.filter((f) => HOLDING_LEVELS.has(String(f.level ?? "")));
/** Held for review: Purser's checks held it for a person (a holding finding or a held status), whatever happened next. */
export const heldByChecks = (inv: Checked): boolean => !inv.failed && (holdingFindings(inv).length > 0 || HELD_STATUSES.has(inv.status));
/** The fraud and duplicate codes among its findings, without what a person answered and let go. */
export const stopCodesOf = (inv: Checked): string[] => [...new Set(inv.findings.filter((f) => !f.cleared).map((f) => f.code).filter((c) => (STOP_CODES as readonly string[]).includes(c)))];
/** Stopped as possible fraud or a duplicate: held by the checks with such a finding, and not paid (by Purser or, as a person said, another way), nor sent without an answer. */
export const stoppedAsFraud = (inv: Checked): boolean => !inv.unsure && inv.status !== "paid" && inv.status !== "paid_elsewhere" && heldByChecks(inv) && stopCodesOf(inv).length > 0;
/** The finding of a bill the supplier collects by direct debit (src/policy/directDebit.ts): held so nobody pays it twice, and no fraud (24 Dec 2026). */
export const COLLECTED_CODE = "direct_debit";
/** Held because its supplier collects it itself; never one that also has a fraud or duplicate finding. */
export const collectedBySupplier = (inv: Checked): boolean => inv.status !== "paid" && heldByChecks(inv) && !stoppedAsFraud(inv) && holdingFindings(inv).some((f) => f.code === COLLECTED_CODE);
/** Waiting only for its supplier to be put on file (a person's check, then the CFO's passkey over the payee). */
export const newSupplierOnly = (inv: Checked): boolean => heldByChecks(inv) && !stoppedAsFraud(inv) && !collectedBySupplier(inv) && (inv.status === "needs_vendor" || inv.findings.some((f) => f.code === "new_supplier"));

// ---- The invoices, as the read model holds them ------------------------------------------------------------------------

export interface InvoiceRow { id: string; vendor: string; invoice_no: string; currency: string; total: string; status: string; received_at: string; updated_at?: string; body_json: string }
export interface Invoice extends Checked {
  row: InvoiceRow; body: InvoiceBody | null; group: Group;
  /** A credit note: no invoice, and in no count or sum of them. */ credit: boolean;
  /** A payment of it failed or came back, also when a later one was paid. */ bounced: Bounced | null;
  /** Who decided on its payment; null when the log does not say. */ decided: "alone" | "signed" | null;
  /** Rejected, and by the log no person did it: a reset, or negotiated terms in its place. */ aside: boolean;
  /** Held by a check once, and a person let it go. */ let_go: boolean;
  /** The same, also when something held it again since. */ released: boolean;
  /** The invoice this is a practice copy of. */ copy_of: string | null;
}
/** The pilot's own rule, not something wrong with the invoice: it names an account that is not a test account. */
export const REAL = "sandbox_real_iban";
/** The invoice as its checks see it without that rule: ready when nothing else held it. */
export function withoutRule(i: Invoice): Invoice {
  if (i.status === "paid" || i.status === "rejected" || !i.findings.some((f) => f.code === REAL)) return i;
  const rest = { ...i, status: "ready", findings: i.findings.filter((f) => f.code !== REAL) };
  // One a person closed as paid another way stays closed.
  return i.status === "paid_elsewhere" ? { ...rest, status: i.status } : holdingFindings(rest).length ? { ...rest, status: "needs_review" } : rest;
}
/** Held only for the pilot's own rule: nothing was found on it. */
export const realAccountOnly = (i: Invoice): boolean => i.status !== "paid" && i.status !== "rejected" && !i.failed && i.findings.some((f) => f.code === REAL) && !heldByChecks(withoutRule(i));
/** The invoices among them: credit notes are told on their own. */
export const billsOf = (invs: readonly Invoice[]): Invoice[] => invs.filter((i) => !i.credit);

/** The ids of the practice invoices: the pilot programme's releases and the sandbox tools' generated ones. */
export async function practiceIds(sql: Sql, tenantId: string): Promise<Set<string>> {
  const rows = await sql.all<{ invoice_id: string }>("SELECT invoice_id FROM pilot_releases WHERE tenant_id = ? AND invoice_id IS NOT NULL UNION SELECT invoice_id FROM sandbox_generated WHERE tenant_id = ?", [tenantId, tenantId]);
  return new Set(rows.map((r) => r.invoice_id));
}

/**
 * The invoices of which a payment may be out: the first screen's own rule (./portalHome.ts standsOf). Two things are known better here: a
 * file for the company's own bank says its own state, and the engine's word that the transfer failed is proof that nothing of that request
 * is out, also where no payout is on record. It is none about another request. That Purser refused it is no such proof, but it does say more
 * than nothing of a request that the copy of the log holds no other row about.
 */
async function mayBePaid(db: TenantDb, rows: readonly InvoiceRow[], bodies: ReadonlyMap<string, InvoiceBody | null>, log: PaymentLog): Promise<Set<string>> {
  const own = (id: string) => bodies.get(id)?.own_bank, ask = rows.filter((r) => r.status !== "paid_elsewhere" && (!own(r.id) || (r.status === "bank_file" && ["filed", "pending"].includes(own(r.id)!.state ?? "")))), out = await unsureOf(db, ask);
  const ended = new Map([...out].flatMap((id) => { const p = bodies.get(id)?.proposal_id, r = p ? log.last("payment.rationale", p) : undefined; return p && r ? [[id, { p, failed: (parseJson(r.payload_json) as { outcome?: unknown } | null)?.outcome === "failed" }] as const] : []; }));
  if (ended.size) for (const [id, u] of await unsettledOf(db, rows.filter((r) => ended.has(r.id)).map((r) => ({ id: r.id, status: r.status, proposal_id: ended.get(r.id)!.p })))) if (u.every((x) => x.proposal_id === ended.get(id)!.p && (x.why === "unread" || (x.why === "sent" && ended.get(id)!.failed)))) out.delete(id);
  return out;
}

/** The company's newest invoices, each with its parsed body and its group. `audit`: the log, when the caller read it. */
export async function loadInvoices(db: TenantDb, sql: Sql, o: { limit?: number; audit?: readonly LogRow[] } = {}): Promise<{ invoices: Invoice[]; partial: boolean }> {
  const { rows, cut: partial } = await db.upTo<InvoiceRow>("invoices", {}, { order: ["received_at", "id"], desc: true, max: o.limit ?? READ_ROWS });
  const practice = await practiceIds(sql, db.tenantId), log = paymentLogOf(o.audit ?? (rows.length ? await readLog(db, PAYMENT_EVENTS) : []));
  const bodies = new Map(rows.map((row) => [row.id, parsedBody(row.body_json)])), unsure = await mayBePaid(db, rows, bodies, log);
  return {
    invoices: rows.map((row): Invoice => {
      const body = bodies.get(row.id) ?? null, at = { row, body, status: row.status }, failed = log.failedNow(at) && !unsure.has(row.id);
      return { ...at, ...(unsure.has(row.id) ? { unsure: true } : {}), findings: body?.findings ?? [], group: practice.has(row.id) ? "practice" : "yours", credit: body?.doc_kind === "credit_note", bounced: log.bouncedOf(at), failed, decided: log.decided(body?.proposal_id), aside: row.status === "rejected" && !failed && !log.byPerson(row.id), let_go: log.letGoes(row.id).length > 0, released: LET_GO.some((e) => log.each(e, row.id).length > 0), copy_of: log.copyOf(row.id) };
    }),
    partial,
  };
}

// ---- The figures ------------------------------------------------------------------------------------------------------

export interface CheckFigures {
  /** Invoices in the records read, without the credit notes. */
  invoices: number;
  /** Credit notes among them: in none of these counts. */ credits: number;
  /** Sent, and then the payment failed or came back: not held by a check, and not stopped. */ failed: number;
  /** A payment of it may already be out, so it is in none of those below. Only where there is one. */ unsure?: number;
  /** Held for review by Purser's checks (a person looks before anything is paid). */
  held_for_review: number;
  /** Of those: stopped as possible fraud or a duplicate, not paid. */
  stopped: number;
  /** Of those: the supplier collects it itself, so it must not be paid as well. Not fraud. */
  collected: number;
  /** Of those: held only because it names a real account; a pilot pays test accounts only. */
  real_account: number;
  /** Of those: waiting only for the supplier to be put on file. */
  new_supplier: number;
  /** Of those: held for any other check. */
  other_review: number;
  /** The stopped invoices per fraud or duplicate code (an invoice counts once per code). */
  by_code: Record<string, number>;
}

function figuresOf(all: readonly Invoice[]): CheckFigures {
  const invs = billsOf(all), f: CheckFigures = { invoices: invs.length, credits: all.length - invs.length, failed: 0, held_for_review: 0, stopped: 0, collected: 0, real_account: 0, new_supplier: 0, other_review: 0, by_code: {} };
  for (const inv of invs) {
    if (inv.unsure) { f.unsure = (f.unsure ?? 0) + 1; continue; }
    if (inv.failed) f.failed++;
    if (!heldByChecks(inv)) continue;
    f.held_for_review++;
    if (stoppedAsFraud(inv)) { f.stopped++; for (const c of stopCodesOf(inv)) f.by_code[c] = (f.by_code[c] ?? 0) + 1; }
    else if (collectedBySupplier(inv)) f.collected++;
    else if (realAccountOnly(inv)) f.real_account++;
    else if (newSupplierOnly(inv)) f.new_supplier++;
    else f.other_review++;
  }
  return f;
}

/** The checks' figures for every invoice, the company's own and the practice ones apart. */
export function checkFigures(invs: readonly Invoice[]): { all: CheckFigures; yours: CheckFigures; practice: CheckFigures } {
  return { all: figuresOf(invs), yours: figuresOf(invs.filter((i) => i.group === "yours")), practice: figuresOf(invs.filter((i) => i.group === "practice")) };
}

// ---- The amounts ------------------------------------------------------------------------------------------------------
//
// What the exit report puts in money (16 Dec 2026, the owner: what Purser caught and what it would have paid): per
// currency, never converted (no rate is guessed), in integer cents. An invoice whose total or currency does not read is
// counted apart, never as zero. Stopped means stoppedAsFraud (held with a fraud or duplicate finding, and not paid); paid
// means its status is paid, on test money.

export interface MoneyFigures {
  /** Every invoice read, by currency; no credit note. */
  invoiced: Record<string, number>;
  /** Stopped as possible fraud or a duplicate, never paid, by currency. */
  stopped: Record<string, number>;
  /** Paid (test money), by currency. */
  paid: Record<string, number>;
  /** Sent, and then the payment failed or came back, by currency. */ failed: Record<string, number>;
  /** A payment of it may already be out, by currency. Only where there is one. */ unsure?: Record<string, number>;
  /** Credit notes, by currency: in none of the sums above. */ credits: Record<string, number>;
  /** Invoices whose total or currency does not read: left out of every sum. */
  unreadable: number;
}

/** A plain decimal amount ("1190.00", "500.5", "12") as integer cents; anything else is null. */
export function amountCents(v: unknown): number | null {
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(String(v ?? "").trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : null;
}
const CURRENCY = /^[A-Z]{3}$/;

function moneyOf(invs: readonly Invoice[]): MoneyFigures {
  const f: MoneyFigures = { invoiced: {}, stopped: {}, paid: {}, failed: {}, credits: {}, unreadable: 0 };
  const add = (m: Record<string, number>, cur: string, c: number) => { m[cur] = (m[cur] ?? 0) + c; };
  for (const inv of invs) {
    const c = amountCents(inv.row.total), cur = String(inv.row.currency ?? "");
    if (c === null || !CURRENCY.test(cur)) { if (!inv.credit) f.unreadable++; continue; }
    if (inv.credit) { add(f.credits, cur, c); continue; }
    add(f.invoiced, cur, c);
    if (inv.status === "paid") add(f.paid, cur, c);
    else if (inv.unsure) add((f.unsure ??= {}), cur, c);
    else if (inv.failed) add(f.failed, cur, c);
    else if (stoppedAsFraud(inv)) add(f.stopped, cur, c);
  }
  return f;
}

/** The amounts for every invoice, the company's own and the practice ones apart. */
export function moneyFigures(invs: readonly Invoice[]): { all: MoneyFigures; yours: MoneyFigures; practice: MoneyFigures } {
  return { all: moneyOf(invs), yours: moneyOf(invs.filter((i) => i.group === "yours")), practice: moneyOf(invs.filter((i) => i.group === "practice")) };
}

// ---- The fraud cases the programme sent -------------------------------------------------------------------------------

export type FraudOutcome = "stopped" | "held_other" | "released" | "rejected" | "same_document" | "refused" | "no_original" | "passed" | "paid" | "returned" | "failed" | "unsure" | "aside" | "not_in_records";
export const FRAUD_WORDS: Record<FraudOutcome, string> = {
  stopped: "stopped by a fraud or duplicate check: never paid",
  held_other: "held for review by another check: not paid",
  released: "held by the checks; a person released it, and what came of it was that person's decision",
  rejected: "passed the checks; a person rejected it: not paid (a miss by the checks)",
  same_document: "not filed again: the inbox already held the same document",
  refused: "refused by the inbox: nothing was filed",
  no_original: "a copy whose original never came in: nothing to pay twice; it waits like any invoice",
  passed: "passed the checks: not paid yet (a miss by the checks)",
  paid: "passed the checks and was paid (a miss)",
  returned: "passed the checks, was paid, and came back (a miss)",
  failed: "passed the checks and was sent; the payment failed (a miss)",
  unsure: "passed the checks, and a payment may already be out, so it may have been paid (a miss)",
  aside: "passed the checks; taken out by Purser before it was paid (a miss)",
  not_in_records: "filed, but not among the invoices read",
};

/** Got past the checks: a miss, whoever or whatever stopped it after. */
export const GOT_PAST: ReadonlySet<FraudOutcome> = new Set(["passed", "paid", "returned", "failed", "unsure", "rejected", "aside"]);

export interface FraudCase { seq: number; scenario: string; invoice_id: string | null; status: string | null; outcome: FraudOutcome; words: string }
export interface FraudFigures {
  /** Fraud cases planted so far: the programme's releases, and those of a pack the company generated itself. */
  sent: number;
  /** Per outcome, how many. */
  outcomes: Record<FraudOutcome, number>;
  /** Fraud cases in the programme's plan not released yet. */
  not_released: number;
  /** Misses: got past the checks (GOT_PAST), paid or not. `paid`: of those, paid, also when it came back. */
  missed: number;
  paid: number;
  cases: FraudCase[];
}

const norm = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Where each planted fraud case stands now, from the invoice as the records hold it: the programme's releases, then
 * those of a generated pack (POST /v1/sandbox/generate) that no release filed, so no invoice is a case twice. One that
 * Purser held and a person released is "released", whatever happened next: no miss of the checks. `plannedFraud`: how many fraud cases the whole plan holds (the generator's own count), so those not released yet are said as such.
 */
export async function fraudFigures(sql: Sql, tenantId: string, invoices: readonly Invoice[], plannedFraud: number | null): Promise<FraudFigures> {
  const rel = await sql.all<{ seq: number; scenario: string; filed: string; invoice_id: string | null }>("SELECT seq, scenario, filed, invoice_id FROM pilot_releases WHERE tenant_id = ? AND fraud = 1 ORDER BY seq", [tenantId]);
  const filed = new Set(rel.filter((r) => r.filed !== "duplicate_document").map((r) => r.invoice_id)), last = rel.at(-1)?.seq ?? -1;
  const made = (await sql.all<{ scenario: string; invoice_id: string }>("SELECT scenario, invoice_id FROM sandbox_generated WHERE tenant_id = ? AND fraud = 1 ORDER BY at, invoice_id", [tenantId])).filter((r) => !filed.has(r.invoice_id));
  const all = [...rel, ...made.map((r, i) => ({ ...r, seq: last + 1 + i, filed: "invoice" }))];
  const byId = new Map(invoices.map((i) => [i.row.id, i]));
  const outcomes = Object.fromEntries(Object.keys(FRAUD_WORDS).map((k) => [k, 0])) as Record<FraudOutcome, number>;
  const cases = all.map((r): FraudCase => {
    const inv = r.invoice_id ? byId.get(r.invoice_id) : undefined;
    let outcome: FraudOutcome;
    // No invoice filed, or the same document again (the inbox answers with the invoice it already had): not filed again.
    if (!r.invoice_id || r.filed === "duplicate_document") outcome = r.filed === "refused" ? "refused" : "same_document";
    else if (!inv) outcome = "not_in_records";
    else if (inv.released && (inv.status === "paid" || inv.unsure || inv.bounced || !heldByChecks(inv))) outcome = "released";
    else if (inv.status === "paid") outcome = "paid";
    else if (inv.unsure) outcome = "unsure";
    else if (inv.bounced) outcome = inv.bounced.kind;
    else if (stoppedAsFraud(inv)) outcome = "stopped";
    else if (heldByChecks(inv)) outcome = "held_other";
    else if (inv.status === "rejected") outcome = inv.aside ? "aside" : "rejected";
    else if (r.scenario === "duplicate" && !invoices.some((o) => o !== inv && norm(o.row.vendor) === norm(inv.row.vendor) && `${o.row.invoice_no}A` === inv.row.invoice_no)) outcome = "no_original";
    else outcome = "passed";
    outcomes[outcome]++;
    return { seq: r.seq, scenario: r.scenario, invoice_id: r.invoice_id, status: inv?.status ?? null, outcome, words: FRAUD_WORDS[outcome] };
  });
  return {
    sent: all.length, outcomes, not_released: plannedFraud === null ? 0 : Math.max(0, plannedFraud - rel.length),
    missed: cases.filter((x) => GOT_PAST.has(x.outcome)).length, paid: outcomes.paid + outcomes.returned, cases,
  };
}

// ---- The pilot's period -----------------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
export interface Period {
  /** When a person started the programme, and the server's now the figures are as of. */
  started_at: string; as_of: string;
  /** Calendar days since the start, the first day being day 1. */
  day: number;
  /** Where the practice invoices' schedule stands: its own day (it runs faster at 10x or now), of its days. */
  schedule_day: number; schedule_days: number; pace: string;
}

/** The pilot's period, the same on every page: its start, the calendar day it is on, and the schedule's own day. */
export function periodOf(startedAt: string, now: Date, scheduleDay: number, scheduleDays: number, pace: string): Period {
  const day = Math.max(1, Math.floor((now.getTime() - Date.parse(startedAt)) / DAY_MS) + 1);
  return { started_at: startedAt, as_of: now.toISOString(), day, schedule_day: scheduleDay, schedule_days: scheduleDays, pace };
}

// ---- The time measured, per group --------------------------------------------------------------------------------------

export interface Measured { invoices: number; median_ms: number | null; mean_ms: number | null }

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};
const measuredOf = (xs: number[]): Measured => ({ invoices: xs.length, median_ms: median(xs), mean_ms: xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null });

/**
 * Purser's own clock, per group: a practice invoice from the programme's filing of it (render, read, checks); the
 * company's own from Claude's read of it with its checks (a document no practice invoice came from).
 */
export async function measuredTime(sql: Sql, tenantId: string): Promise<{ all: Measured; yours: Measured; practice: Measured }> {
  const practice = (await sql.all<{ ms: number }>("SELECT ms FROM pilot_releases WHERE tenant_id = ? AND ms IS NOT NULL AND invoice_id IS NOT NULL AND filed <> 'duplicate_document'", [tenantId])).map((r) => Number(r.ms));
  const yours = (await sql.all<{ ms: number }>(`SELECT ms FROM claude_reads WHERE tenant_id = ? AND reader = 'claude' AND ms IS NOT NULL
    AND doc NOT IN (SELECT doc FROM pilot_releases WHERE tenant_id = ? AND doc IS NOT NULL) AND doc NOT IN (SELECT doc FROM sandbox_generated WHERE tenant_id = ? AND doc IS NOT NULL)`, [tenantId, tenantId, tenantId])).map((r) => Number(r.ms));
  return { all: measuredOf([...practice, ...yours]), yours: measuredOf(yours), practice: measuredOf(practice) };
}

/** Minutes saved: invoices handled × the manual baseline (an assumption) − Purser's measured time; null when not measured. */
export const minutesSaved = (handled: number, manualMinutes: number, meanMs: number | null): number | null =>
  meanMs === null ? null : Math.max(0, Math.round(handled * manualMinutes - (handled * meanMs) / 60_000));
