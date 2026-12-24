// Paying from the company's own bank, as Purser Cloud's pages use it (22 Dec 2026). The rail is src/payouts/bankFile.ts
// and stays the only way such a payment is planned, signed and filed; this file adds what a page needs around it:
//
//   - the company's own account (bank_file.debtor_*), set by an owner: a published test IBAN only, with an audit row that
//     carries its last four digits, never the number;
//   - planFromOwnBank: an invoice of the payables inbox put on the payment ledger as read, then proposeBankFilePayment.
//     It only refuses more than that function does, and is never paid alone (src/ap/pay.ts);
//   - what is known of a filed file, and whether the books follow it, is in ./ownBankState.ts. The payout row stays FILED.
//
// Test money only: a pilot company's file is never uploaded to a bank.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { checkInvoice, ibanSha } from "../agents/invoice.js";
import { closedPayoutRefusal, type NegotiatedPayment } from "../agents/euroBill.js";
import type { AirwallexRail } from "../airwallex/port.js";
import type { FraudFinding } from "../policy/fraud.js";
import { INVOICE_PROPOSAL_TTL_MS } from "../config/policy.js";
import { plainIban } from "../config/testIbans.js";
import { ibanValid } from "../lib/iban.js";
import { BANK_FILE_BIC, ownAccountProblem, sepaText } from "../lib/sepaAccount.js";
import type { BankAnswer } from "../lib/ownBankWords.js";
import { maybeThisFile } from "./unmatchedLines.js";
import { sha256Hex } from "../lib/terms.js";
import type { ProposalRow } from "../policy/approvals.js";
import { sanctionsCreateHold } from "../compliance/sanctions/gate.js";
import { callbackRefusal } from "../policy/callbackVerify.js";
import { canaryHoldWords } from "../policy/canary.js";
import { cooldownMinutes, planningFor } from "../policy/cooldownRule.js";
import { guardHoldRefusal } from "../policy/guardHold.js";
import { invoiceRefusal } from "../policy/letGo.js";
import { counterpartyAllowed, halt } from "../policy/rules.js";
import { payeeCheckOnRecord, vopRefusal } from "../policy/vop.js";
import { bankFileDebtor, DEBTOR_KEYS, proposeBankFilePayment, type BankFileDocument, type BankFileTerms } from "./bankFile.js";
import { outsideOf, ownBankRefusal } from "./outside.js";
import { payoutBeneficiary } from "./plan.js";
import { planRequestId } from "./requestId.js";
import { asks, linesOf, openFlags, ownBankState, type OwnBankState } from "./ownBankState.js";

export { openFlags, ownBankState, reopens, type OwnBankState } from "./ownBankState.js";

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
  const ask = () => closedPayoutRefusal(db, rail, inv.invoice_no, now);
  const closed = await (outside?.payeeAtAirwallex(beneficiaryId) ? outside.atAirwallex(ask) : ask());
  if (closed) return no(closed);
  const rid = planRequestId(db, { invoice_no: inv.invoice_no, vendor: inv.vendor });
  if (!rid.ok) return no(rid.reason);
  const before = await ownBankRefusal(outside, { requestId: rid.requestId, beneficiaryId });
  if (before) return no(before.words);

  const sha = ibanSha(iban), doc = sha256Hex(documentText), read = JSON.stringify({ ...inv, iban });
  db.prepare("INSERT OR IGNORE INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECEIVED')")
    .run(inv.invoice_no, inv.vendor, inv.amount, inv.currency, inv.due_date, sha, inv.bic, beneficiaryId, doc, read);
  const row = db.prepare("SELECT vendor, amount, currency, due_date, iban_sha256, beneficiary_id, doc_sha256 FROM invoices WHERE invoice_no = ?").get(inv.invoice_no) as
    { vendor: string; amount: string; currency: string; due_date: string; iban_sha256: string; beneficiary_id: string | null; doc_sha256: string };
  const same = row.vendor === inv.vendor && row.amount === inv.amount && row.currency === inv.currency && row.due_date === inv.due_date && row.iban_sha256 === sha && row.beneficiary_id === beneficiaryId && row.doc_sha256 === doc;
  if (!same) return no("Purser's payment records hold an earlier version of this invoice (another amount, day, account or document), so no bank file is planned from it: a person checks which one is right");
  // A supplier payment planned earlier put this same invoice there without its IBAN (src/payouts/plan.ts).
  db.prepare("UPDATE invoices SET extracted_json = ? WHERE invoice_no = ? AND json_extract(extracted_json, '$.iban') IS NULL").run(read, inv.invoice_no);

  // A bank's answer only when there is one, still good when the last moment to sign has come; else "not_checked", and the page says so.
  const lastMoment = new Date(now.getTime() + planningFor(cooldownMinutes(db), INVOICE_PROPOSAL_TTL_MS).ttlMs);
  const payeeCheck = payeeCheckOnRecord(db, ben.name, ben.iban_sha256, now, lastMoment);
  if (payeeCheck.result === "no_match") return no(`the bank of ${ben.name} answered that this name does not belong to this account: nothing is planned until a person checks the supplier`);
  const out = proposeBankFilePayment(db, { invoiceNo: inv.invoice_no, payeeCheck, ...(document ? { document } : {}) }, now);
  return out.kind === "refused" ? no(out.reason) : out;
}

/** The audit row of a check an owner cleared. */
export const CHECK_CLEARED_EVENT = "bank_statement.check_cleared";

/**
 * An owner asked the bank about the flagged lines: it paid the bill, or it did not. Who may ask is the route's to check (a
 * signed-in owner, their passkey over exactly this answer and `flags`). The lines stay as recorded and the payout row
 * stays FILED, so the bill takes no second file and no payment on any route. "paid" closes the file for good, also after
 * an earlier "not_paid", which stays on record beside it; only "not_paid" may hand the same file out again (fileReadRefusal).
 */
export function clearOwnBankCheck(db: DB, a: { proposal_id: string; flags: readonly string[]; answer: BankAnswer; reason: string; by: string }, now = new Date()): { ok: true; state: OwnBankState } | { ok: false; reason: string } {
  return db.transaction((): { ok: true; state: OwnBankState } | { ok: false; reason: string } => {
    const open = openFlags(db, a.proposal_id, a.answer);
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

/** What is said with a file that is handed out, or null. */
export function fileWarning(db: DB, proposalId: string): string | null {
  const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as BankFileTerms;
  const bill = db.prepare("SELECT issue_date FROM ap_invoices WHERE proposal_id = ? LIMIT 1").get(proposalId) as { issue_date: string | null } | undefined;
  const says = [
    ownBankState(db, proposalId)?.reopened ? FILE_AGAIN_WARNING : null,
    maybeThisFile(db, { total: t.amount, currency: "EUR", iban_sha256: t.creditor.iban_sha256, issue_date: bill?.issue_date ?? null }) ? FILE_MAYBE_WARNING : null,
  ].filter((x) => x !== null);
  return says.length ? says.join(". ") : null;
}

/**
 * Why the file may not be handed out now, or null: the emergency stop, a payee blocked since, a hold or a frozen payee
 * of Sentinel Guard (../policy/guardHold.ts), what became known of the bill or the payee after the file was made (the
 * supplier collects it itself, the bill was rejected or copied, the supplier or its bank said the account is not theirs, a
 * canary, the sanctions list: handing it out is when the money can leave, so the executors' questions before a send are
 * asked here again), and any line of a bank
 * statement on record for this payment, whatever it says (pending, booked, returned, flagged, or answered with "the bank
 * paid it"): the bank has the file then, and a second upload would pay it again. Only when an owner recorded of every
 * line that the bank did not pay is the same file handed out again.
 */
export function fileReadRefusal(db: DB, proposalId: string, now = new Date()): string | null {
  const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as BankFileTerms;
  if (halt(db, now)) return "the emergency stop is on: the file is not handed out until it is lifted";
  if (!counterpartyAllowed(db, t.creditor.name)) return `${t.creditor.name} is blocked by the CFO policy: the file is not handed out`;
  const guarded = guardHoldRefusal(db, proposalId, t);
  if (guarded) return `${guarded}: the file is not handed out until then`;
  const since = invoiceRefusal(db, proposalId, { replacement: true }) ?? callbackRefusal(db, t) ?? vopRefusal(db, t) ?? canaryHoldWords(db, t) ?? sanctionsCreateHold(db, proposalId, t, now);
  if (since) return `${since}: the file is not handed out`;
  const lines = linesOf(db, proposalId);
  if (lines.some(asks)) return "your bank's statement shows something else than was signed: the file is not handed out until an owner has checked it";
  if (lines.some((l) => l.answer === "paid")) return "an owner recorded that your bank paid this: the file is not handed out again, so it is not paid twice";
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
