// Payables, part 2: the checks every invoice passes before it can be paid, each with a plain reason. Code decides
// here; a model's reading only feeds it, and only after readingCheck. The order of precedence is fixed: anything that
// blocks makes the invoice blocked; else anything a person must look at makes it needs_review; else a supplier not on
// file makes it needs_vendor; else it is ready. Warnings are shown and change nothing.
//
// The checks themselves are pure functions over an invoice case (src/ap/checkerCore.ts codeFindings): one
// implementation for this ledger, for the Checker agent's tools and for a Worker. Every database lookup is here: this
// module builds the case from the ledger (invoiceCase) and hands it over.

import { createHash } from "node:crypto";
import { deniedByAnother } from "../policy/callbackVerify.js";
import { accountMark } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn } from "../db/sealedColumns.js";
import type { Precedent } from "../learning/precedent.js";
import { invoicePrecedents } from "../learning/records.js";
import { ibanSha } from "../agents/invoice.js";
import { COMPANY } from "../config/brand.js";
import type { DB } from "../db/open.js";
import { canonicalJson } from "../lib/canonicalJson.js";
import { REAL_IBAN_FINDING } from "../lib/holdClear.js";
import { invoiceKey, sameInvoiceNo } from "../lib/invoiceKey.js";
import { fromCents, toCents } from "../lib/money.js";
import { floorCents, fundingCurrency } from "../payouts/plan.js";
import { payableCurrency, SWIFT_CURRENCIES } from "../payouts/routes.js";
import { collectsOf, debitRelease } from "../policy/debitHold.js";
import { openedAgain, paidElsewhereAll } from "../policy/paidOutside.js";
import { policyValue } from "../policy/rules.js";
import { orderExpected, ordersNow } from "./purchaseOrders.js";
import { aloneLimit, checkWindows } from "../world/settings.js";
import { suppliersOnFile } from "./bank.js";
import { contractExpected } from "./contract.js";
import { corrections, remainsOf, type Remains } from "./correct.js";
import { accountOfReading, amountAgainstExpected, codeFindings, payableAccount, sameSupplierAs, statusOf, type ApStatus, type ExpectedAmount, type Finding, type HistoryInvoice, type InvoiceCase } from "./checkerCore.js";
import { fraudFacts } from "./fraudFacts.js";
import { handledInLedger } from "./ledgerKey.js";
import { mailFindings, mailWarnedSince, mailWarningOf, type MailWarning } from "./mailWords.js";
import type { ApReading } from "./reading.js";
import { READ_FROM_SCAN_SQL, readByModel } from "../lib/readBy.js";
import { vatOf } from "./vatExpected.js";

export { statusOf } from "./checkerCore.js";

export interface CheckContext {
  docSha: string;
  now: Date;
  /** The invoice being checked again, so it is not its own duplicate. */
  selfId?: string;
  /** With selfId: read for the first time now, so every invoice already there came before it, whenever its file came in. */
  arrivesNow?: boolean;
  /** The same supplier's invoices it was found to be a copy of before (sameSupplierCopies): checked against those again. */
  copyOf?: string[];
  /** Set when the document had no text to read: why. */
  noText?: string;
  /** The text is a model's transcription of a scan. With selfId, known from the ledger too. */
  scan?: true;
  /** Its fields were read and not all of its words (src/ap/textBounds.ts). */
  notInFull?: true;
  /** The values a person's correction replaced are being checked (src/ap/correct.ts): judged as when they came in. */
  asFirstRead?: boolean;
  /** An e-invoice's notes beside its items (./peppol.ts itemNotes). */
  itemNotes?: readonly string[];
  /** The company the invoice is read under, when it is not the runner's own (a /try test company, 20 Nov). */
  companyName?: string;
}

/**
 * The payees the CFO's policy blocks, by name: every `counterparty:<name>` setting that says blocked. The set form of
 * counterpartyAllowed (src/policy/rules.ts), which asks the same setting for one name.
 */
export function blockedPayees(db: DB): string[] {
  const prefix = "counterparty:";
  return (db.prepare("SELECT key FROM settings WHERE substr(key, 1, ?) = ? AND value = 'blocked' ORDER BY key").all(prefix.length, prefix) as { key: string }[]).map((r) => r.key.slice(prefix.length));
}

/**
 * The amount this supplier's invoice is expected to ask (P13-011): the stricter of what was received against its
 * purchase order (src/ap/purchaseOrders.ts) and what a contract says, where the engine holds one (Kit 11's licence fee,
 * src/config/policy.ts). Naming an order never loosens a contract: in the same currency the lower amount counts; in
 * another, the contract's, and the currency mismatch goes to the CFO.
 */
function expectedFor(db: DB, r: ApReading, text: string, selfId: string | null): ExpectedAmount | null {
  const contract = contractExpected(r.vendor);
  const ordered = orderExpected(db, r.vendor, text, r.currency, selfId);
  if (!ordered) return contract;
  if (!contract) return ordered;
  if (ordered.currency !== contract.currency) return contract;
  return toCents(ordered.amount) < toCents(contract.amount) ? ordered : contract;
}

/** The account an earlier invoice asked for. Where its reading does not open, that is said: never "it named none". */
function accountRead(db: DB, id: string, json: string): Pick<HistoryInvoice, "accountKey" | "accountUnread" | "vat"> {
  try { const r = JSON.parse(openColumn(db, "ap_invoices.reading_json", id, json)) as ApReading; return { accountKey: accountOfReading(r), vat: vatOf(r) }; } catch (e) {
    if (!(e instanceof DocUnopenable)) throw e;
    return { accountKey: null, accountUnread: true };
  }
}

/**
 * An invoice whose corrections do not open now: as it stands, which its own reading says, and as it was first read, from
 * what is left of them (src/ap/correct.ts remainsOf). A value that is nowhere to be read is named as such, never left out.
 */
function notOpened(x: HistoryInvoice, left: Remains): HistoryInvoice[] {
  if (!left.identityAt) return [x];
  const f = left.first, now: HistoryInvoice = { ...x, comparedAt: left.identityAt };
  if (left.unread) return [now];
  const lost = (["vendor", "invoice_no", "currency", "total"] as const).filter((k) => f[k] === null);
  // The account it was first read with stands nowhere else (the log has its last four); a BIC can be a part of it.
  const account: Pick<HistoryInvoice, "accountKey" | "accountUnread"> = left.changed.includes("iban") || left.changed.includes("bic") ? { accountKey: null, accountUnread: true } : {
    accountKey: x.accountKey, ...(x.accountUnread ? { accountUnread: true as const } : {}) };
  return [now, { ...x, vendor: f.vendor ?? x.vendor, invoiceNo: f.invoice_no ?? x.invoiceNo, total: f.total ?? x.total, currency: f.currency ?? x.currency, ...account, asRead: true, ...(lost.length ? { firstUnread: lost } : {}) }];
}

/** Whether an invoice was read from a scan (src/ap/scan.ts): its readings are kept beside it, and its reader says so. */
const IS_SCAN = `(${READ_FROM_SCAN_SQL} OR EXISTS (SELECT 1 FROM ap_scan_readings s WHERE s.invoice_id = ap_invoices.id))`;

/**
 * What the checks make of a sandbox company's own bill without the stop for its real account (24 Dec 2026): blocked only
 * where another check blocks it. Null for every other invoice.
 */
const ownStateOf = (status: ApStatus, findings: readonly Finding[]): ApStatus | null =>
  status === "blocked" && findings.some((f) => f.code === REAL_IBAN_FINDING) ? statusOf(findings.filter((f) => f.code !== REAL_IBAN_FINDING)) : null;

/** Every invoice the ledger holds, as a check compares with them. `about`: the invoice being checked, for a rejection's reason. */
export function ledgerHistory(db: DB, about: { selfId?: string | undefined; invoiceNo?: string; fixed?: ReturnType<typeof corrections> } = {}): HistoryInvoice[] {
  const fixed = about.fixed ?? corrections(db);
  const why = db.prepare("SELECT json_extract(payload_json, '$.reason') AS reason FROM audit_log WHERE subject = ? AND event = 'ap.status' ORDER BY seq DESC LIMIT 1");
  // Each negotiation's agreed invoice and the bill as issued it replaces (src/engine/host.ts recordNegotiated).
  const negotiated = new Map((db.prepare("SELECT subject, json_extract(payload_json, '$.original_invoice_no') AS original FROM audit_log WHERE event = 'ap.negotiated' ORDER BY seq").all() as { subject: string; original: unknown }[])
    .filter((x) => typeof x.original === "string" && x.original).map((x) => [x.subject, x.original as string]));
  // What people corrected (src/ap/correct.ts): from its correction an invoice counts as the one it was made, and beside that
  // as the one it was first read as, so another copy of the same document is still found.
  // Paid another way (src/ap/paidElsewhere.ts): its row says blocked, but it is a bill of the company like a paid one.
  const elsewhere = paidElsewhereAll(db);
  return (db.prepare(`SELECT id, vendor, invoice_no, total, currency, issue_date, own_issue_date, ${IS_SCAN} AS scan, read_by, received_at, status, doc_kind, findings_json, reading_json, period, lines FROM ap_invoices ORDER BY received_at, id`).all() as
    { id: string; vendor: string; invoice_no: string; total: string; currency: string; issue_date: string; own_issue_date: string | null; scan: number; read_by: string; received_at: string; status: ApStatus; doc_kind: string; findings_json: string; reading_json: string; period: string | null; lines: string | null }[])
    .map((x): HistoryInvoice => ({
      ...((): { rejectedCopyOf?: string[] } => { const of = x.status === "rejected" ? numberCopies(JSON.parse(x.findings_json) as Finding[]) : []; return of.length ? { rejectedCopyOf: of } : {}; })(),
      id: x.id, vendor: x.vendor, invoiceNo: x.invoice_no, total: x.total, currency: x.currency, issueDate: x.issue_date, receivedAt: x.received_at, state: elsewhere.has(x.id) ? "paid_elsewhere" : x.status,
      ...((s) => (s && !elsewhere.has(x.id) ? { ownState: s } : {}))(ownStateOf(x.status, JSON.parse(x.findings_json) as Finding[])),
      // The date the parser read, kept since 22 Dec 2026; before that, an invoice code read was dated by code, and one a
      // model read says so (null: the day it came in counts too, src/ap/checkerCore.ts).
      // A scan's text is a model's own transcription: the parser read no date of its own in it, whatever was kept.
      ownIssueDate: x.scan ? "" : x.own_issue_date ?? (readByModel(x.read_by) ? null : x.issue_date),
      ...(x.scan ? { scan: true as const } : {}),
      ...(x.doc_kind === "credit_note" ? { creditNote: true as const } : {}),
      ...accountRead(db, x.id, x.reading_json),
      // The months it printed that it bills for (src/ap/period.ts), kept when it came in; null for invoices from before.
      period: x.period && !x.scan ? (JSON.parse(x.period) as string[]) : null,
      // The lines it printed (src/ap/period.ts itemLines), kept when it came in (19 Nov, third round); null for invoices from before.
      lines: x.lines && !x.scan ? (JSON.parse(x.lines) as string[]) : null,
      ...(negotiated.has(x.id) ? { negotiatedFrom: negotiated.get(x.id)! } : {}),
      blockedAsDuplicate: x.status === "blocked" && !elsewhere.has(x.id) && (JSON.parse(x.findings_json) as Finding[]).some((y) => y.code === "duplicate"),
      // A person's reason is looked up only for a rejected invoice under this invoice's number: the one the checks cite.
      rejectedWhy: x.status === "rejected" && x.id !== about.selfId && !!about.invoiceNo && sameInvoiceNo(x.invoice_no, about.invoiceNo)
        ? (why.get(x.id) as { reason: string | null } | undefined)?.reason ?? null
        : null,
    }))
    .flatMap((x): HistoryInvoice[] => {
      const c = fixed.get(x.id);
      if (c === null) return notOpened(x, remainsOf(db, x.id));
      if (!c?.identityAt) return [x];
      const r = c.first.reading, { accountUnread: _now, ...rest } = x;
      return [{ ...x, comparedAt: c.identityAt }, ...(c.unread ? [] : [{ ...rest, vendor: r.vendor, invoiceNo: r.invoice_no, total: r.total, currency: r.currency, accountKey: accountOfReading(r), asRead: true as const }])];
    });
}

/** What a mail says, with the accounts it writes in this ledger's own form of a fingerprint (src/db/accountMark.ts): as they are kept, and compared. */
export const markedMail = <W extends MailWarning | null | undefined>(db: DB, w: W): W =>
  (w?.accounts ? { ...w, accounts: w.accounts.map((a) => ({ ...a, sha256: accountMark(db, a.sha256) })) } : w);

/**
 * What an own bill is compared with, as one hash (24 Dec 2026): the company's other bills of that supplier, and any with
 * its number, each with where it stands; one whose reading does not open may be that supplier's too; the pairs a person
 * answered; the payment ledger; credit notes and call-backs about it; what the e-mails it came in warn of; its supplier's open
 * purchase orders and what is left on each; the limits and the windows. Kept with the bill when it
 * is checked (Finding.compared), in the ledger's own form of a fingerprint: it is taken over an account. While it is still
 * this, the check's answer still holds; anything else, and the bill is checked again before Purser says anything of it
 * (src/ap/ownBills.ts).
 */
export function comparedSha(db: DB, inv: { id: string; reading: ApReading; doc_sha256: string }, now: Date, history: readonly HistoryInvoice[] = ledgerHistory(db)): string {
  const r = inv.reading, key = r.invoice_no ? invoiceKey(r.invoice_no) : null, same = sameSupplierAs(r), known = new Map<string, boolean>();
  const party = (x: HistoryInvoice): boolean => { const k = `${x.vendor}\n${x.accountKey ?? ""}`; let is = known.get(k); if (is === undefined) known.set(k, is = same(x)); return is; };
  const others = history.filter((x) => x.id !== inv.id && ((key !== null && invoiceKey(x.invoiceNo) === key) || party(x) || x.accountUnread)).map(({ rejectedWhy: _why, ...x }) => ({ ...x, state: x.ownState ?? x.state }));
  const account = payableAccount(r), mark = account ? accountMark(db, ibanSha(account)) : null;
  return accountMark(db, createHash("sha256").update(`purser/own-bill-compared/v1\n${canonicalJson(JSON.parse(JSON.stringify({
    id: inv.id, reading: r, others, cleared: clearedPairs(db, inv.id).sort(), limit: aloneLimit(db), twoPeople: policyValue(db, "approval.four_eyes_eur"), windows: checkWindows(db),
    ledger: r.invoice_no ? handledInLedger(db, r.invoice_no, r.vendor, now, mark) : null,
    known: fraudFacts(db, r, mark, inv.id), denied: mark ? deniedByAnother(db, r.vendor, mark)?.task_id ?? null : null, mail: markedMail(db, mailWarningOf(db, inv.doc_sha256)), orders: ordersNow(db, r.vendor, inv.id) ?? undefined,
  })))}`, "utf8").digest("hex"), "own-bill");
}

/** The invoices a person said this one is no copy of, from either side of the pair (22 Dec 2026: an earlier invoice meets its later copy too). */
const clearedPairs = (db: DB, id: string): string[] =>
  (db.prepare("SELECT twin_id FROM ap_duplicate_clearances WHERE invoice_id = ? UNION SELECT invoice_id FROM ap_duplicate_clearances WHERE twin_id = ?").all(id, id) as { twin_id: string }[]).map((x) => x.twin_id);

/** The company a ledger is read under, by its open database: an invoice that is checked again (a copy that came, a correction, a hold that ended) is read as when it came in, whoever asks for it. */
const READ_UNDER = new WeakMap<DB, { name: string; country?: string }>();
export const useCompany = (db: DB, company: { name: string; country?: string }): void => { READ_UNDER.set(db, company); };

/**
 * The case the checks run on, and the Checker agent decides on: the reading and the document's text, with everything
 * the ledger knows that a decision needs. Plain data: nothing in it is a database handle, and a supplier's account is
 * in it as the ledger keeps it (a hash and its last four characters).
 */
export function invoiceCase(db: DB, r: ApReading, text: string, ctx: CheckContext): InvoiceCase {
  const self = ctx.selfId ? (db.prepare(`SELECT received_at, findings_json, ${IS_SCAN} AS scan FROM ap_invoices WHERE id = ?`).get(ctx.selfId) as { received_at: string; findings_json: string; scan: number } | undefined) : undefined;
  // The account's hash, as the ledger keeps a supplier's (only of details that route and check out: red team round 3).
  const account = payableAccount(r);
  const accountSha256 = account ? accountMark(db, ibanSha(account)) : null;

  const fixed = corrections(db);
  const mine = ctx.selfId && !ctx.asFirstRead ? fixed.get(ctx.selfId) : undefined;
  if (mine === null) throw new DocUnopenable(`what a person corrected of ${ctx.selfId} does not open: it is not checked, and nothing of it is paid`);
  const history = ledgerHistory(db, { selfId: ctx.selfId, invoiceNo: r.invoice_no, fixed });

  // Name, hash and last four as the fraud check has always read them (suppliersOnFile), with each account's BIC and currency.
  // 19 Nov, second round: and a US account's ABA routing number, kept beside its hash since then (src/ap/vendors.ts).
  const more = new Map((db.prepare("SELECT beneficiary_id, bic, currency, json_extract(details_json, '$.aba') AS aba FROM beneficiaries WHERE status = 'ACTIVE'").all() as { beneficiary_id: string; bic: string; currency: string; aba: string | null }[]).map((b) => [b.beneficiary_id, b]));
  const suppliers = suppliersOnFile(db).map((b) => {
    const m = more.get(b.beneficiary_id);
    return { id: b.beneficiary_id, name: b.name, accountSha256: b.iban_sha256, last4: b.iban_last4, bic: m?.bic ?? "", currency: m?.currency ?? "", ...(m?.aba ? { aba: m.aba } : {}) };
  });

  const blocked = blockedPayees(db);
  const floors = [...new Set([fundingCurrency(db), r.currency].filter(payableCurrency))];
  const pending = r.vendor ? db.prepare("SELECT add_id, status FROM payee_adds WHERE vendor = ? AND status <> 'APPLIED' ORDER BY created_at DESC").get(r.vendor) as { add_id: string; status: string } | undefined : undefined;
  const denied = accountSha256 ? deniedByAnother(db, r.vendor, accountSha256) : null;
  const collects = ctx.docSha ? collectsOf(db, ctx.docSha) : null;
  const mail = ctx.docSha ? mailWarningOf(db, ctx.docSha) : null;
  const mailSays = mail ? mailFindings(markedMail(db, mail), accountSha256) : [];

  return {
    invoice: { id: ctx.selfId ?? null, reading: r, text, ...(ctx.noText ? { noText: ctx.noText } : {}), ...(ctx.itemNotes?.length ? { itemNotes: ctx.itemNotes } : {}), ...(ctx.scan || self?.scan ? { scan: true as const } : {}), ...(ctx.notInFull ? { notInFull: true as const } : {}), receivedAt: ctx.arrivesNow ? null : self?.received_at ?? null, accountSha256, ...(collects ? { collects } : {}),
      ...(mailSays.length ? { mail: { says: mailSays, sinceRelease: !!ctx.selfId && mailWarnedSince(db, ctx.selfId, ctx.docSha) } } : {}),
      // A corrected one counts from its correction, not from its first arrival.
      ...(ctx.arrivesNow && self ? { firstReceivedAt: mine?.identityAt ?? self.received_at } : {}), ...(ctx.copyOf?.length ? { copyOf: ctx.copyOf } : {}),
      ...(self && (JSON.parse(self.findings_json) as Finding[]).some((f) => f.code === REAL_IBAN_FINDING) ? { ownAccount: true as const } : {}),
      ...(mine?.identityAt ? { comparedAt: mine.identityAt } : {}), ...(mine?.unread ? { typedDate: r.issue_date } : {}),
      ...(mine?.typedReference ? { typedReference: true as const } : {}) },
    company: ((of) => ({ name: ctx.companyName ?? of?.name ?? process.env.KIT11_COMPANY ?? COMPANY, ...(of?.country ? { country: of.country } : {}) }))(READ_UNDER.get(db)),
    policy: {
      // The CFO's limit to pay an invoice alone: none unless the company sets one (a test company of /try: TRY_ALONE_LIMIT),
      // so every payment waits for the CFO's Face ID; within a limit, src/ap/pay.ts lets the agent pay alone (payAlone).
      aloneLimit: aloneLimit(db),
      // The amount from which two people must sign, for the split check: absent when the company set none.
      ...((): { twoPeopleAbove?: { currency: string; amount: string } } => { const v = policyValue(db, "approval.four_eyes_eur"); return /^\d+\.\d{2}$/.test(v) ? { twoPeopleAbove: { currency: "EUR", amount: v } } : {}; })(),
      // 19 Nov, second round: the company's own windows for the duplicate and split checks, where it set them.
      windows: checkWindows(db),
      cashFloors: Object.fromEntries(floors.map((cur) => [cur, fromCents(floorCents(db, cur))])),
      payees: { allowed: [...new Set(suppliers.map((s) => s.name))].filter((name) => !blocked.includes(name)), blocked },
      currencies: SWIFT_CURRENCIES.filter(payableCurrency),
    },
    suppliers,
    history,
    // Already paid or on its way through the payment ledger, under the supplier's number for it (src/ap/ledgerKey.ts).
    alreadyInLedger: r.invoice_no ? handledInLedger(db, r.invoice_no, r.vendor, ctx.now, accountSha256) : null,
    // What this ledger knows of credit notes that name this bill and of this account (24 Dec 2026).
    known: fraudFacts(db, r, accountSha256, ctx.selfId ?? null),
    ...(denied ? { deniedBy: { vendor: denied.vendor, task: denied.task_id } } : {}),
    supplierRequest: pending ? { id: pending.add_id, status: pending.status } : null,
    clearedTwins: ctx.selfId ? clearedPairs(db, ctx.selfId) : [],
    expected: expectedFor(db, r, text, ctx.selfId ?? null),
    today: ctx.now.toISOString().slice(0, 10),
    // A person's release of what the screen flagged in its words, after reading it (src/ap/inbox.ts releaseFlaggedWords).
    released: ctx.selfId ? releasedWords(db, ctx.selfId) : null,
    releasedDebit: ctx.selfId ? debitRelease(db, ctx.selfId) : null,
    ...((): { openedAgain?: string } => { const o = ctx.selfId ? openedAgain(db, ctx.selfId) : null; return o ? { openedAgain: o } : {}; })(),
    // The CFO's past decisions on this supplier and amount band, for the Checker agent (code's checks never read them).
    ...((): { precedents?: Precedent[] } => { const p = invoicePrecedents(db, ctx.selfId ?? null, r, ctx.now.toISOString()); return p.length ? { precedents: p } : {}; })(),
  };
}

/** The same supplier's invoices these findings name as the one this is a copy of, by its number. */
const numberCopies = (findings: readonly Finding[]): string[] =>
  [...new Set(findings.filter((f) => f.of && !f.other_supplier && ["duplicate", "possible_duplicate"].includes(f.code)).map((f) => f.of!))];

/** The invoices of the same supplier these findings name as the one this is a copy of, a rejected one included. */
export const sameSupplierCopies = (findings: readonly Finding[]): string[] =>
  [...new Set(findings.filter((f) => f.of && !f.other_supplier && ["duplicate", "possible_duplicate", "rejected_before"].includes(f.code)).map((f) => f.of!))];

/** The latest release of an invoice's flagged words by a person (the audit log's ap.words_released), or null. One that names only the supplier's collection says nothing of other words (debitRelease reads that one). */
export function releasedWords(db: DB, id: string): { by: string; note: string; at: string; bic?: string } | null {
  const rows = (db.prepare("SELECT ts, payload_json FROM audit_log WHERE subject = ? AND event = 'ap.words_released' AND actor = 'human' AND NOT (json_array_length(payload_json, '$.findings') = 1 AND json_extract(payload_json, '$.findings[0]') = 'direct_debit') ORDER BY seq DESC").all(id) as { ts: string; payload_json: string }[])
    .map((x) => ({ at: x.ts, ...(JSON.parse(x.payload_json) as { by?: unknown; note?: unknown; bic?: unknown }) }));
  const p = rows[0], bic = rows.find((x) => typeof x.bic === "string")?.bic as string | undefined;
  return p && typeof p.by === "string" && typeof p.note === "string" ? { by: p.by, note: p.note, at: p.at, ...(bic ? { bic } : {}) } : null;
}

export function evaluate(db: DB, r: ApReading, text: string, ctx: CheckContext): { status: ApStatus; findings: Finding[] } {
  const findings = codeFindings(invoiceCase(db, r, text, ctx));
  return { status: statusOf(findings), findings };
}

/**
 * The invoice against its purchase order and what was received (P13-011), as a finding a person sees: more than was
 * received, or an order that is not clear, holds it; another currency is said and the CFO decides. Null when it asks no
 * more than was received, and for a supplier with no open order. The amount a contract says is the agents' to check.
 */
export function orderFinding(c: InvoiceCase): Finding | null {
  if (c.expected?.source !== "purchase_order") return null;
  const v = amountAgainstExpected(c);
  return v ? { code: "amount_not_expected", level: v.kind === "above" ? "review" : "warn", detail: v.why } : null;
}
