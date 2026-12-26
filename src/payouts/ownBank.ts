// Paying from the company's own bank, as Purser Cloud's pages use it (22 Dec 2026). The rail is src/payouts/bankFile.ts
// and stays the only way such a payment is planned, signed and filed; this file adds what a page needs around it:
//
//   - the company's own account (bank_file.debtor_*), set by an owner: a published test IBAN only, with an audit row that
//     carries its last four digits, never the number;
//   - planFromOwnBank: an invoice of the payables inbox put on the payment ledger as read, then proposeBankFilePayment.
//     It only refuses more than that function does, and is never paid alone (src/ap/pay.ts);
//   - ownBankState: what is known of a filed file, read from what the bank's statements recorded
//     (src/payouts/statementRecon.ts). FILED is never read as paid: only a statement line that shows exactly what was signed
//     says the bank booked it. It changes nothing: the payout row stays FILED, and the invoice and the books stay as they are.
//
// Test money only: a pilot company's file is never uploaded to a bank.

import { sameAccount, storeAccount } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn, sealColumn } from "../db/sealedColumns.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { checkInvoice, ibanSha } from "../agents/invoice.js";
import { closedPayoutRefusal, invoiceAlreadyHandled, type NegotiatedPayment } from "../agents/euroBill.js";
import type { AirwallexRail } from "../airwallex/port.js";
import type { FraudFinding } from "../policy/fraud.js";
import { INVOICE_PROPOSAL_TTL_MS } from "../config/policy.js";
import { plainIban } from "../config/testIbans.js";
import { ibanValid } from "../lib/iban.js";
import { BANK_FILE_BIC, ownAccountProblem, sepaText } from "../lib/sepaAccount.js";
import { FILE_GIVEN_BACK, type BankAnswer, type FlaggedLine, type OwnBankStateName } from "../lib/ownBankWords.js";
import { fromCents } from "../lib/money.js";
import { maybeThisFile } from "./unmatchedLines.js";
import { sha256Hex } from "../lib/terms.js";
import { signedTerms, type ProposalRow } from "../policy/approvals.js";
import { sanctionsCreateHold } from "../compliance/sanctions/gate.js";
import { callbackRefusal } from "../policy/callbackVerify.js";
import { canaryHoldWords } from "../policy/canary.js";
import { cooldownMinutes, planningFor } from "../policy/cooldownRule.js";
import { guardHoldRefusal } from "../policy/guardHold.js";
import { invoiceRefusal } from "../policy/letGo.js";
import { counterpartyAllowed, halt } from "../policy/rules.js";
import { signerStopped } from "../policy/signedApproval.js";
import { payeeCheckOnRecord, vopRefusal } from "../policy/vop.js";
import { bankFileAsSigned, bankFileDebtor, bankFileHoldReason, bankFileOf, DEBTOR_KEYS, proposeBankFilePayment, type BankFileDocument, type BankFileTerms } from "./bankFile.js";
import { outsideOf, ownBankRefusal } from "./outside.js";
import { payoutBeneficiary } from "./plan.js";
import { planRequestId } from "./requestId.js";
import { RECON_FLAGS, type ReconOutcome } from "./statementRecon.js";
import { fileToThrow, thrownAway } from "./thrownAway.js";

/** The audit row of a change of the company's own account. */
export const OWN_ACCOUNT_EVENT = "bank_file.account_set";

/** The company's own account as a page shows it: its last four digits only. */
export interface OwnAccountView {
  set: boolean;
  name: string | null;
  iban_last4: string | null;
  bic: string | null;
  set_at: string | null;
  /** Files made from it that no statement line has settled yet: a statement of another account can't settle them. */
  waiting: number;
}

/** The filed files no statement line says anything final about. */
const waitingFiles = (db: DB): number => (db.prepare("SELECT proposal_id FROM bank_files").all() as { proposal_id: string }[])
  .filter((f) => ["filed", "pending"].includes(ownBankState(db, f.proposal_id)!.state)).length;

export function ownAccountView(db: DB): OwnAccountView {
  const d = bankFileDebtor(db);
  if (!d.ok) return { set: false, name: null, iban_last4: null, bic: null, set_at: null, waiting: 0 };
  const at = db.prepare("SELECT updated_at FROM settings WHERE key = ?").get(DEBTOR_KEYS.iban) as { updated_at: string | null } | undefined;
  return { set: true, name: d.debtor.name, iban_last4: d.debtor.iban.slice(-4), bic: d.debtor.bic, set_at: at?.updated_at ?? null, waiting: waitingFiles(db) };
}

/**
 * Sets the company's own account for bank files. Who may ask is the route's to check (a signed-in owner, after a fresh
 * passkey assertion); `by` is their id. A payment already proposed keeps the account its terms were signed with.
 */
export function setOwnAccount(db: DB, a: { name: string; iban: string; bic: string; by: string }, now = new Date()): { ok: true; account: OwnAccountView } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  const name = sepaText(a.name, 70), iban = plainIban(a.iban), bic = plainIban(a.bic);
  const wrong = ownAccountProblem(a);
  if (wrong) return no(wrong);
  return db.transaction(() => {
    const before = ownAccountView(db);
    const put = db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at");
    for (const [key, value] of [[DEBTOR_KEYS.name, name], [DEBTOR_KEYS.iban, iban], [DEBTOR_KEYS.bic, bic]] as const) put.run(key, value, now.toISOString());
    // Not setSetting: its row carries the value itself, and the full account number is written in no log.
    audit(db, "human", OWN_ACCOUNT_EVENT, "company", { name, iban_last4: iban.slice(-4), bic, before_last4: before.iban_last4, by: a.by }, now);
    return { ok: true as const, account: ownAccountView(db) };
  }).immediate();
}

export type OwnBankOutcome = { kind: "proposed"; proposal: ProposalRow; terms: BankFileTerms } | { kind: "escalated"; reason: string; fraud?: FraudFinding };

/** An inbox invoice as the planners take it (src/ap/pay.ts preparePayment): the ledger's number, the reading and its document. */
export interface OwnBankInvoice { invoice_no: string; vendor: string; amount: string; currency: string; due_date: string; iban: string; bic: string; reference: string }

/**
 * Plans an inbox invoice as a payment from the company's own bank. The invoice goes on the payment ledger as read, as
 * the other routes put it there; then proposeBankFilePayment makes the proposal, with every check of its own. Refused
 * here, before that: no own account, terms agreed by negotiation (this route's terms carry no agreement), a payee the
 * invoice check refuses, no BIC on file, a payout of this bill the bank may still hold, and a ledger row that is not
 * this invoice as read (the proposal takes its amount from that row). `document`: its total line and what a person
 * changed in what was read, for the terms the CFO signs.
 */
export async function planFromOwnBank(db: DB, rail: AirwallexRail, inv: OwnBankInvoice, documentText: string, negotiated: NegotiatedPayment | undefined, now = new Date(), document?: BankFileDocument): Promise<OwnBankOutcome> {
  const no = (reason: string, fraud?: FraudFinding): OwnBankOutcome => {
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason, route: "own_bank" }, now);
    return { kind: "escalated", reason, ...(fraud ? { fraud } : {}) };
  };
  const own = bankFileDebtor(db);
  if (!own.ok) return no("your company's own bank account is not set yet: an owner sets it under Settings, then this bill can be paid from it");
  if (inv.currency !== "EUR") return no(`a payment from your own bank is in EUR; this invoice is in ${inv.currency}`);
  if (negotiated) return no("this bill was agreed by negotiation, and a payment from your own bank can't carry that agreement in what you sign: pay it on Purser's usual route");
  const iban = plainIban(inv.iban);
  if (!ibanValid(iban)) return no(`the invoice shows no valid IBAN, so no bank file can be made for ${inv.vendor}`);
  if (ibanSha(iban) === ibanSha(own.debtor.iban)) return no("the invoice asks to pay your company's own account: a person checks it first");

  // The payee on file, as the route it would otherwise take checks it: a supplier added through the inbox, or one on file.
  const added = payoutBeneficiary(db, inv.vendor);
  let beneficiaryId: string;
  if (added) {
    if (!counterpartyAllowed(db, added.name)) return no(`${added.name} is blocked by the CFO policy`);
    const h = halt(db, now);
    if (h) return no(h.by === "freeze" ? "the CFO pulled the emergency stop" : h.words);
    beneficiaryId = added.beneficiary_id;
  } else {
    const check = checkInvoice(db, { ...inv, iban }, documentText);
    if (!check.ok) return no(check.reason, check.fraud);
    beneficiaryId = check.beneficiaryId;
  }
  const ben = db.prepare("SELECT name, iban_sha256, bic FROM beneficiaries WHERE beneficiary_id = ?").get(beneficiaryId) as { name: string; iban_sha256: string; bic: string };
  if (!BANK_FILE_BIC.test(ben.bic)) return no(`${ben.name} has no BIC on file, and a bank file needs one: it is read from the invoice when the supplier is added. Pay this bill on Purser's usual route`);
  // A payout of this bill the bank may still hold: one this ledger closed, asked where the payee is held; then what a
  // restored ledger no longer knows of, a file made before or a payment Airwallex holds (./outside.ts).
  const outside = outsideOf(rail);
  const ask = () => closedPayoutRefusal(db, rail, { invoice_no: inv.invoice_no, vendor: inv.vendor }, now);
  const closed = await (outside?.payeeAtAirwallex(beneficiaryId) ? outside.atAirwallex(ask) : ask());
  if (closed) return no(closed);
  const rid = planRequestId(db, { invoice_no: inv.invoice_no, vendor: inv.vendor });
  if (!rid.ok) return no(rid.reason);
  const before = await ownBankRefusal(outside, { requestId: rid.requestId, beneficiaryId });
  if (before) return no(before.words);

  const sha = storeAccount(db, ibanSha(iban)), doc = sha256Hex(documentText), read = sealColumn(db, "invoices.extracted_json", inv.invoice_no, JSON.stringify({ ...inv, iban }));
  db.prepare("INSERT OR IGNORE INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECEIVED')")
    .run(inv.invoice_no, inv.vendor, inv.amount, inv.currency, inv.due_date, sha, inv.bic, beneficiaryId, doc, read);
  const row = db.prepare("SELECT vendor, amount, currency, due_date, iban_sha256, beneficiary_id, doc_sha256 FROM invoices WHERE invoice_no = ?").get(inv.invoice_no) as
    { vendor: string; amount: string; currency: string; due_date: string; iban_sha256: string; beneficiary_id: string | null; doc_sha256: string };
  const same = row.vendor === inv.vendor && row.amount === inv.amount && row.currency === inv.currency && row.due_date === inv.due_date && sameAccount(db, row.iban_sha256, sha) && row.beneficiary_id === beneficiaryId && row.doc_sha256 === doc;
  // 24 Dec 2026: the terms of a request that ran out barred the bill for good once it was corrected, or, without a due
  // date, from the next day on. They are replaced only while nothing of this bill can still be paid.
  if (!same && !replaceLapsed(db, { ...inv, iban_sha256: sha, beneficiary_id: beneficiaryId, doc_sha256: doc, read }, now)) return no("Purser's payment records hold an earlier version of this invoice (another amount, day, account or document), so no bank file is planned from it: a person checks which one is right");
  // A supplier payment planned earlier put this same invoice there without its IBAN (src/payouts/plan.ts).
  const kept = (db.prepare("SELECT extracted_json AS j FROM invoices WHERE invoice_no = ?").get(inv.invoice_no) as { j: string | null }).j;
  if (kept && !(JSON.parse(openColumn(db, "invoices.extracted_json", inv.invoice_no, kept)) as { iban?: unknown }).iban) db.prepare("UPDATE invoices SET extracted_json = ? WHERE invoice_no = ? AND extracted_json = ?").run(read, inv.invoice_no, kept);

  // A bank's answer only when there is one, still good when the last moment to sign has come; else "not_checked", and the page says so.
  const lastMoment = new Date(now.getTime() + planningFor(cooldownMinutes(db), INVOICE_PROPOSAL_TTL_MS).ttlMs);
  const payeeCheck = payeeCheckOnRecord(db, ben.name, ben.iban_sha256, now, lastMoment);
  if (payeeCheck.result === "no_match") return no(`the bank of ${ben.name} answered that this name does not belong to this account: nothing is planned until a person checks the supplier`);
  const out = proposeBankFilePayment(db, { invoiceNo: inv.invoice_no, payeeCheck, ...(document ? { document } : {}) }, now);
  return out.kind === "refused" ? no(out.reason) : out;
}

/**
 * Puts this reading of a bill in the place of the one an earlier request left on the payment ledger, and says so in the
 * audit log; false, and nothing changes, unless every request for the bill ran out unsigned (EXPIRED, SUPERSEDED, or past
 * its last moment) and no payout of it, so no bank file either, was ever written, whatever became of it. Unsigned is read
 * from the signatures on record, its own or its batch's, never from the status: a signed request can run out too.
 */
function replaceLapsed(db: DB, x: OwnBankInvoice & { iban_sha256: string; beneficiary_id: string; doc_sha256: string; read: string }, now: Date): boolean {
  return db.transaction((): boolean => {
    if (invoiceAlreadyHandled(db, x.invoice_no, now, undefined, { vendor: x.vendor, accountSha256: x.iban_sha256 })) return false;
    if (db.prepare("SELECT 1 FROM transfers WHERE invoice_no = ?").get(x.invoice_no)) return false;
    if (db.prepare("SELECT 1 FROM proposals WHERE json_extract(terms_json, '$.invoice_no') = ? AND NOT (status IN ('EXPIRED', 'SUPERSEDED') OR (status = 'PENDING_APPROVAL' AND expires_at <= ?))").get(x.invoice_no, now.toISOString())) return false;
    if (db.prepare(`WITH asked AS (SELECT proposal_id AS id FROM proposals WHERE json_extract(terms_json, '$.invoice_no') = ?)
      SELECT 1 FROM (SELECT proposal_id FROM approvals UNION ALL SELECT proposal_id FROM cosignatures)
      WHERE proposal_id IN (SELECT id FROM asked UNION ALL SELECT batch_id FROM batch_lines WHERE proposal_id IN (SELECT id FROM asked)) LIMIT 1`).get(x.invoice_no)) return false;
    const before = db.prepare("SELECT amount, due_date, doc_sha256 FROM invoices WHERE invoice_no = ? AND vendor = ? AND status = 'RECEIVED'").get(x.invoice_no, x.vendor) as { amount: string; due_date: string; doc_sha256: string } | undefined;
    if (!before) return false;
    db.prepare("UPDATE invoices SET amount = ?, currency = ?, due_date = ?, iban_sha256 = ?, bic = ?, beneficiary_id = ?, doc_sha256 = ?, extracted_json = ? WHERE invoice_no = ?")
      .run(x.amount, x.currency, x.due_date, x.iban_sha256, x.bic, x.beneficiary_id, x.doc_sha256, x.read, x.invoice_no);
    audit(db, "treasury", "invoice.terms_replaced", x.invoice_no, { from: before, to: { amount: x.amount, due_date: x.due_date, doc_sha256: x.doc_sha256 }, why: "every earlier request for this bill ran out unsigned and no payout of it was ever written" }, now);
    return true;
  }).immediate();
}

/**
 * What Purser knows of a filed bank file. `filed`: written and handed out, not paid. `confirmed`: the bank paid it, by an
 * owner's own record of what the bank said. `unpaid`: an owner recorded that it did not, while another line still shows the
 * payment (booked before a flagged return, or pending), so the file stays closed.
 */
export interface OwnBankState {
  state: OwnBankStateName;
  filed_at: string;
  /** The day the bank gave for what the state says (booked, returned), or null. */
  on: string | null;
  /** state check: the last flag a person reads, and what the line said (last four digits at most). */
  flag: ReconOutcome | null;
  detail: string | null;
  /** state check: every line that asks for a check, as an owner signs for them. */
  lines?: FlaggedLine[];
  /** state check: "the bank did not pay it" would hand the same file out again; absent while another line keeps it closed. */
  reopens?: true;
  /** state filed: the file may never go out again (fileStopped); an owner's "the bank has nothing of it" gives the bill back. */
  stopped?: true;
  /** state filed: an owner recorded that the bank did not pay it, so the file is open again; the bank may still hold it. */
  reopened?: true;
  /** state filed: the file an owner may still say was never uploaded (./thrownAway.ts), by its SHA-256. */
  throw_sha256?: string;
}

interface LineRow { entry_key: string; outcome: ReconOutcome; entry_status: string; credit_debit: string; reversal: number; expected_amount_cents: number | null; amount_cents: number; currency: string; booking_date: string | null; detail: string; recorded_at: string; answer: BankAnswer | null; cleared_at: string | null }
/** Every statement line on record for this payment, with what an owner answered about it: "paid" once said counts for good. */
const linesOf = (db: DB, proposalId: string): LineRow[] =>
  db.prepare(`SELECT e.entry_key, e.outcome, e.entry_status, e.credit_debit, e.reversal, e.expected_amount_cents, e.amount_cents, e.currency, e.booking_date, e.detail, e.recorded_at, c.answer, c.cleared_at FROM bank_statement_entries e
      LEFT JOIN bank_statement_clears c ON c.entry_key = e.entry_key AND (c.answer = 'paid' OR NOT EXISTS (SELECT 1 FROM bank_statement_clears p WHERE p.entry_key = e.entry_key AND p.answer = 'paid'))
      WHERE e.proposal_id = ? ORDER BY e.rowid`).all(proposalId) as LineRow[];
const asks = (l: LineRow) => l.answer === null && RECON_FLAGS.has(l.outcome);

/**
 * What the bank booked of this payment in part and did not send back, in cents; 0 when it booked none or all of it. The
 * money is gone whatever an owner answers about the line, so while it stands the file is never handed out again and the
 * bill is not given back: the whole would be paid on top of the part. Only the bank's own line that returns it ends that.
 */
export function partPaidCents(db: DB, proposalId: string): number {
  const sum = (ls: LineRow[]) => ls.reduce((n, l) => n + l.amount_cents, 0);
  const lines = linesOf(db, proposalId).filter((l) => l.entry_status === "BOOK" && ["amount_mismatch", "duplicate_booking", "returned", "return_reversed"].includes(l.outcome));
  // What left: a booked part, and a return the bank took back again (return_reversed).
  const out = lines.filter((l) => l.credit_debit === "DBIT" && (l.reversal === 1 || (l.expected_amount_cents !== null && l.amount_cents < l.expected_amount_cents)));
  return out.some((l) => l.reversal === 0) ? Math.max(0, sum(out) - sum(lines.filter((l) => l.credit_debit === "CRDT"))) : 0;
}

/** Read from the statement lines recorded for this payment; null when no file was made. An unanswered flag wins: a person reads it first. */
export function ownBankState(db: DB, proposalId: string): OwnBankState | null {
  const file = bankFileOf(db, proposalId);
  if (!file) return null;
  if (thrownAway(db, proposalId)) return { state: "thrown_away", filed_at: file.filed_at, on: null, flag: null, detail: null };
  const all = linesOf(db, proposalId);
  const last = (o: ReconOutcome) => all.filter((l) => l.answer === null && l.outcome === o).at(-1);
  const said = (answer: BankAnswer) => all.filter((l) => l.answer === answer).sort((x, y) => (x.cleared_at! < y.cleared_at! ? -1 : 1)).at(-1);
  const after = (answer: LineRow | undefined, l: LineRow) => !!answer && answer.cleared_at! >= l.recorded_at;
  const say = (state: OwnBankStateName, l?: { booking_date: string | null }): OwnBankState => ({ state, filed_at: file.filed_at, on: l?.booking_date ?? null, flag: null, detail: null });
  const flag = all.filter(asks).at(-1);
  if (flag) return { ...say("check", flag), flag: flag.outcome, detail: flag.detail, lines: openFlags(db, proposalId, "paid"), ...(!givenBack(db, proposalId) && reopens(db, proposalId) ? { reopens: true as const } : {}) };
  const returned = last("returned"), booked = last("booked"), pending = last("pending"), paid = said("paid"), denied = paid ? undefined : said("not_paid");
  // Money back stands, unless an owner recorded after it that the bank did pay (a return the bank took back).
  if (returned && !after(paid, returned)) return say("returned", returned);
  // Booked stands, unless an owner recorded after it that the bank did not pay (a return whose line was flagged).
  if (booked && !after(denied, booked)) return say("booked", booked);
  if (paid) return say("confirmed");
  if (pending && !booked && !after(denied, pending)) return say("pending", pending);
  if (booked || pending || partPaidCents(db, proposalId) > 0) return say("unpaid");
  if (givenBack(db, proposalId)) return say("given_back");
  // A file that may never go out again has its own way out (givesBack); any other one can be thrown away.
  // Whether it is stopped cannot be told while its account does not open: then only what was true before is offered.
  const stopped = ((): boolean => { try { return fileStopped(db, proposalId) !== null; } catch (e) { if (e instanceof DocUnopenable) return false; throw e; } })(), may = stopped ? null : fileToThrow(db, proposalId);
  return { ...say("filed"), ...(all.length ? { reopened: true as const } : {}), ...(stopped ? { stopped: true as const } : {}), ...(may?.ok ? { throw_sha256: may.xml_sha256 } : {}) };
}

/** The audit row of a file an owner gave back. */
export const FILE_GIVEN_BACK_EVENT = "bank_file.given_back";
const givenBack = (db: DB, proposalId: string): boolean =>
  !!db.prepare("SELECT 1 FROM bank_files b JOIN transfers t ON t.request_id = b.request_id WHERE b.proposal_id = ? AND t.status = 'CANCELLED' AND t.failure_type = ?").get(proposalId, FILE_GIVEN_BACK);

/**
 * Why a file that was made may never be handed out again, or null (24 Dec 2026): the key that signed it was revoked, it
 * was signed before a person released a bill its supplier collects itself (signerStopped asks both), or its supplier's
 * account on file is no longer the one that was signed. The same questions the file's making asks
 * (./bankFile.ts executeBankFile). The way out is givesBack.
 */
export function fileStopped(db: DB, proposalId: string): string | null {
  const stopped = signerStopped(db, proposalId);
  if (stopped) return stopped;
  const c = (JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as BankFileTerms).creditor;
  const b = db.prepare("SELECT status, iban_sha256, bic FROM beneficiaries WHERE beneficiary_id = ?").get(c.beneficiary_id) as { status: string; iban_sha256: string; bic: string } | undefined;
  return b && b.status === "ACTIVE" && sameAccount(db, b.iban_sha256, c.iban_sha256) && b.bic === c.bic ? null : `the signed account of ${c.name} is no longer the one on file`;
}

/**
 * Whether an owner's "my bank has nothing of it" ends such a file and gives its bill back: only a stopped file, and only
 * while no bank statement line says the bank had it (none at all, or each answered with "did not pay"). The bill then
 * needs a new proposal and a new signature, under its next request id; the old file is never handed out again.
 */
export const givesBack = (db: DB, proposalId: string): boolean =>
  !!db.prepare("SELECT 1 FROM bank_files b JOIN transfers t ON t.request_id = b.request_id WHERE b.proposal_id = ? AND t.status = 'FILED'").get(proposalId)
  && partPaidCents(db, proposalId) === 0 && linesOf(db, proposalId).every((l) => l.answer === "not_paid") && fileStopped(db, proposalId) !== null;

/** The audit row of a check an owner cleared. */
export const CHECK_CLEARED_EVENT = "bank_statement.check_cleared";

/**
 * The lines an owner's passkey is asked over for this answer, so a new line is never cleared unseen: the flagged ones
 * nobody answered yet. When there are none, "the bank paid it" may still put a wrong "did not pay" right: then the lines
 * that carry that answer. Never the reverse.
 */
export function openFlags(db: DB, proposalId: string, answer: BankAnswer): FlaggedLine[] {
  // A file that was thrown away takes no answer, and neither does a line that named a file after it was given back: the
  // bill stays closed for a person (./rowConflict.ts), whatever would be said.
  if (thrownAway(db, proposalId)) return [];
  const all = linesOf(db, proposalId).filter((l) => !db.prepare("SELECT 1 FROM audit_log WHERE event = 'bank_statement.after_thrown_away' AND subject = ?").get(l.entry_key)), open = all.filter(asks);
  return (open.length || answer === "not_paid" ? open : all.filter((l) => l.answer === "not_paid"))
    .map((l) => ({ key: l.entry_key, flag: l.outcome, amount: fromCents(l.amount_cents), currency: l.currency, on: l.booking_date }))
    .sort((x, y) => (x.key < y.key ? -1 : 1));
}

/** Whether "the bank did not pay it" about the lines that ask now would hand the file out again: no other line keeps it closed. */
export const reopens = (db: DB, proposalId: string): boolean => partPaidCents(db, proposalId) === 0 && linesOf(db, proposalId).every((l) => asks(l) || l.answer === "not_paid");

/**
 * An owner asked the bank about the flagged lines: it paid the bill, or it did not. Who may ask is the route's to check (a
 * signed-in owner, their passkey over exactly this answer and `flags`). The lines stay as recorded and the payout row
 * stays FILED, so the bill takes no second file and no payment on any route. "paid" closes the file for good, also after
 * an earlier "not_paid", which stays on record beside it; only "not_paid" may hand the same file out again (fileReadRefusal).
 * With no line to ask about, "not_paid" for a file that may never go out again (givesBack) gives the bill back instead.
 */
export function clearOwnBankCheck(db: DB, a: { proposal_id: string; flags: readonly string[]; answer: BankAnswer; reason: string; by: string }, now = new Date()): { ok: true; state: OwnBankState } | { ok: false; reason: string } {
  return db.transaction((): { ok: true; state: OwnBankState } | { ok: false; reason: string } => {
    const open = openFlags(db, a.proposal_id, a.answer);
    if (!open.length && !a.flags.length && a.answer === "not_paid" && givesBack(db, a.proposal_id)) {
      const why = fileStopped(db, a.proposal_id)!, file = bankFileOf(db, a.proposal_id)!;
      db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = ?, failure_reason = ?, updated_at = ? WHERE request_id = ? AND status = 'FILED'").run(FILE_GIVEN_BACK, why.slice(0, 300), now.toISOString(), file.request_id);
      audit(db, "human", FILE_GIVEN_BACK_EVENT, file.request_id, { proposal_id: a.proposal_id, msg_id: file.msg_id, why: why.slice(0, 300), answer: a.answer, reason: a.reason, by: a.by, moves_money: false }, now);
      return { ok: true, state: ownBankState(db, a.proposal_id)! };
    }
    if (!open.length) return { ok: false, reason: "no line of a bank statement asks for a check on this payment" };
    if (open.map((f) => f.key).join(",") !== a.flags.join(",")) return { ok: false, reason: "another bank statement line came in since: read it first" };
    const corrects = linesOf(db, a.proposal_id).some((l) => l.answer === "not_paid" && open.some((f) => f.key === l.entry_key));
    const put = db.prepare("INSERT INTO bank_statement_clears (entry_key, proposal_id, answer, reason, cleared_by, cleared_at) VALUES (?, ?, ?, ?, ?, ?)");
    for (const f of open) put.run(f.key, a.proposal_id, a.answer, a.reason, a.by, now.toISOString());
    audit(db, "human", CHECK_CLEARED_EVENT, a.proposal_id, { proposal_id: a.proposal_id, lines: open.map((f) => f.flag), answer: a.answer, ...(corrects ? { corrects: "not_paid" } : {}), reason: a.reason, by: a.by, moves_money: false }, now);
    return { ok: true, state: ownBankState(db, a.proposal_id)! };
  }).immediate();
}

/** The audit row of a file handed out: which payment and to whom, never an account. */
export const FILE_READ_EVENT = "bank_file.downloaded";

/** Said with a file that is open again after "the bank did not pay it". */
export const FILE_AGAIN_WARNING = "your bank may still hold this payment: a second upload can pay it twice. Upload this file only when your bank said it has nothing of it";
/** Said with a file while the statement shows an unnamed payment that may be this one (./unmatchedLines.ts). */
export const FILE_MAYBE_WARNING = "your bank's statement shows a payment of this amount without Purser's reference. This may be this payment: ask your bank before you upload this file";

/** Whether the statement shows an unnamed payment that may be this file's (./unmatchedLines.ts): said, never decided on. */
export function fileMaybeBooked(db: DB, proposalId: string): boolean {
  const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as BankFileTerms;
  const bill = db.prepare("SELECT issue_date FROM ap_invoices WHERE proposal_id = ? LIMIT 1").get(proposalId) as { issue_date: string | null } | undefined;
  return maybeThisFile(db, { total: t.amount, currency: "EUR", iban_sha256: t.creditor.iban_sha256, issue_date: bill?.issue_date ?? null });
}

/** What is said with a file that is handed out, or null. */
export function fileWarning(db: DB, proposalId: string): string | null {
  const says = [
    ownBankState(db, proposalId)?.reopened ? FILE_AGAIN_WARNING : null,
    fileMaybeBooked(db, proposalId) ? FILE_MAYBE_WARNING : null,
  ].filter((x) => x !== null);
  return says.length ? says.join(". ") : null;
}

/**
 * Why the file may not be handed out now, or null: a file that was thrown away, the emergency stop, a payee blocked since, a hold or a frozen payee
 * of Sentinel Guard (../policy/guardHold.ts), what became known of the bill or the payee after the file was made (the
 * supplier collects it itself, the bill was rejected or copied, the supplier or its bank said the account is not theirs, a
 * canary, the sanctions list, the key that signed it revoked, the supplier's account replaced: handing it out is when the money can leave, so the executors' questions before a send are
 * asked here again), the payee's account replaced or the signing key revoked since, and any line of a bank
 * statement on record for this payment, whatever it says (pending, booked, returned, flagged, or answered with "the bank
 * paid it"): the bank has the file then, and a second upload would pay it again. Only when an owner recorded of every
 * line that the bank did not pay is the same file handed out again.
 */
export function fileReadRefusal(db: DB, proposalId: string, now = new Date()): string | null {
  // The file is what was signed, to the byte: the terms still have the signed hash and the file still says them.
  const signed = signedTerms<BankFileTerms>(db, proposalId), file = bankFileOf(db, proposalId);
  if (!signed.ok || !file || !bankFileAsSigned(file, signed.terms, signed.sha256)) return "this file is no longer what was signed: it is not handed out. Do not pay from it, and tell Purser";
  const t = signed.terms;
  if (thrownAway(db, proposalId)) return "an owner recorded that this file was not uploaded and is thrown away: it is not handed out again";
  if (halt(db, now)) return "the emergency stop is on: the file is not handed out until it is lifted";
  if (!counterpartyAllowed(db, t.creditor.name)) return `${t.creditor.name} is blocked by the CFO policy: the file is not handed out`;
  // What the executor asks before it makes the file is asked again, since only now can the money leave: first the two an
  // owner can end (fileStopped, givesBack), so its words name the way out.
  if (givenBack(db, proposalId)) return "an owner recorded that your bank has nothing of this file, and the bill was given back: the file is not handed out again";
  const over = fileStopped(db, proposalId);
  if (over) return `${over}: the file is not handed out again. Do not upload a copy you already have; if your bank has one, ask your bank to stop it. When your bank says it has nothing of it, an owner records that with their passkey; the bill can then be paid with a new signature`;
  const held = bankFileHoldReason(db, t, now);
  if (held) return `${held.replace(/; nothing is filed.*$/, "")}: the file is not handed out`;
  const guarded = guardHoldRefusal(db, proposalId, t);
  if (guarded) return `${guarded}: the file is not handed out until then`;
  const since = invoiceRefusal(db, proposalId, { replacement: true }) ?? callbackRefusal(db, t) ?? vopRefusal(db, t) ?? canaryHoldWords(db, t) ?? sanctionsCreateHold(db, proposalId, t, now);
  if (since) return `${since}: the file is not handed out`;
  const lines = linesOf(db, proposalId);
  if (lines.some(asks)) return "your bank's statement shows something else than was signed: the file is not handed out until an owner has checked it";
  if (lines.some((l) => l.answer === "paid")) return "an owner recorded that your bank paid this: the file is not handed out again, so it is not paid twice";
  const part = partPaidCents(db, proposalId);
  if (part > 0) return `your bank booked part of this payment (EUR ${fromCents(part)}): the file is not handed out again, so nothing is paid on top of it. A person settles the rest with the supplier`;
  return lines.some((l) => l.answer === null) ? "your bank's statement already shows this payment: the file is not handed out again, so it is not paid twice" : null;
}

/** What a person reads before signing, in the company's language; accounts by their last four digits. */
export function bankFileFacts(t: BankFileTerms, lang: "en" | "nl"): { facts: [string, string][]; warnings: string[] } {
  const nl = lang === "nl", w = (en: string, dutch: string) => (nl ? dutch : en);
  const [whole, cents] = t.amount.split(".") as [string, string];
  const amount = `EUR ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, nl ? "." : ",")}${nl ? "," : "."}${cents}`;
  const c = t.payee_check, when = `${c.checked_at.slice(0, 10)} ${c.checked_at.slice(11, 16)} UTC`;
  const checked = c.result === "match" ? w(`The bank says the name matches (${when})`, `De bank zegt dat de naam klopt (${when})`)
    : c.result === "close_match" ? w(`The bank says the name nearly matches (${when})`, `De bank zegt dat de naam bijna klopt (${when})`)
      : c.result === "no_match" ? w("The bank says the name does not match", "De bank zegt dat de naam niet klopt") : w("Not checked with their bank", "Niet gecontroleerd bij hun bank");
  return {
    facts: [
      [w("Amount", "Bedrag"), amount],
      [w("Pays", "Betaalt"), `${t.creditor.name}, ${w("account ending", "rekening eindigend op")} ${t.creditor.iban_last4}`],
      [w("From", "Van"), `${t.debtor.name}, ${w("your own account ending", "je eigen rekening eindigend op")} ${t.debtor.iban.slice(-4)}`],
      [w("Payee's name", "Naam van de ontvanger"), checked],
      [w("How", "Hoe"), w("A test file for your own bank. Purser sends it nowhere", "Een testbestand voor je eigen bank. Purser verstuurt het nergens heen")],
      [w("Invoice", "Factuur"), t.invoice_no],
      [w("Reference", "Kenmerk"), t.reference],
      [w("Payment day", "Betaaldag"), t.requested_execution_date],
    ],
    warnings: c.result === "close_match" ? [w("The payee's bank says the name nearly matches the account. Check who you pay.", "De bank van de ontvanger zegt dat de naam bijna bij de rekening past. Controleer wie je betaalt.")] : [],
  };
}
