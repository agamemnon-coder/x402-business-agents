// Bank-agnostic execution (v1.7.0): the "bank file" rail. An approved bank_file_payment is executed as one SEPA credit
// transfer file (ISO 20022 pain.001.001.09) that the company uploads to, or its ERP hands to, its own bank. Purser calls
// no bank here: the file is the payout, and the company's bank sends it. The money path is the one every rail payout
// takes (CLAUDE.md, invariants 1 to 3):
//
//   - the CFO signs SHA-256 of the exact terms with a passkey (terms v2, src/lib/terms.ts): the amount, the supplier's
//     account (its last four digits, its BIC and the SHA-256 of the full IBAN), the company's own account (in full), the
//     reference, the requested execution date and the payee check (Verification of Payee, src/policy/payeeCheck.ts);
//   - the file is made only through the execution guard: hashFirst (src/policy/hashFirst.ts) and beginExecution
//     (src/policy/approvals.ts) re-hash the stored terms against the approved hash, verify the stored passkey signature
//     over them, refuse an expired approval, wait out the CFO's cancel window, and refuse a no_match or stale payee check;
//     then this file's own preconditions: the payee on file, the IBAN from the invoice hashing to the signed hash, no
//     hold (bankFileHoldReason: the invoice payment's own, the treasury velocity stop, a pause, a revoked agent and the
//     paying entity included), and no other live payout of the same bill (the one-live-payout-per-bill index guards it
//     in the ledger too);
//   - the CFO's policy asks of it what it asks of an invoice payment of the same money (2 Dec): the four-eyes threshold,
//     the second key, two people for an amount far above what the payee is usually paid, one payee history across
//     both rails (src/policy/paymentOf.ts);
//   - never paid twice: the payout row is written SUBMITTING under the bill's request id (src/payouts/requestId.ts),
//     then FILED with the file, in one transaction; the file is stored, and a second request returns the same bytes.
//     MsgId, PmtInfId and EndToEndId are derived from the terms hash, CreDtTm is the approval's time and the full hash is
//     in the remittance, so one approval can only ever yield one file (pain001 is a pure function of what was signed).
//
// What it does not do (docs/integrations/bank-file.md): it does not send the file (no EBICS, no bank API), it does not see
// the company's bank balance (the bank refuses an uncovered file, Purser does not check one), and it does not learn
// whether the bank executed it: FILED means written and handed out, not paid. Test IBANs only in this repository.

import type { BatchTransferRail } from "../airwallex/batchTransfers.js";
import { refuseFileIfInUnknownBatch } from "./openBatches.js";
import { sameAccount } from "../db/accountMark.js";
import { openColumn, sealColumn } from "../db/sealedColumns.js";
import { createHash } from "node:crypto";
import { audit } from "../audit/log.js";
import { BANK_FILE_BIC, sepaText } from "../lib/sepaAccount.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import { invoiceAlreadyHandled, otherPayoutForBill, PROPOSAL_ID_PENDING, type CorrectedTerm } from "../agents/euroBill.js";
import { INVOICE_PROPOSAL_TTL_MS } from "../config/policy.js";
import { businessDay } from "../lib/businessDay.js";
import { ibanValid } from "../lib/iban.js";
import { toCents, fromCents } from "../lib/money.js";
import { sha256Hex, payeeCheckProblem, type PayeeCheck, type Terms } from "../lib/terms.js";
import { termsEnvelopeV3 } from "../policy/termsV3.js";
import { beginExecution, closeAsStale, createProposal, finishExecution, ProposalRefused, resuming, signedExpiry, type ProposalRow } from "../policy/approvals.js";
import { cooldownMinutes, planningFor } from "../policy/cooldownRule.js";
import { haltWords } from "../policy/emergencyStop.js";
import { recordBlocked, recordLookupClear } from "../policy/blocked.js";
import { hashFirst } from "../policy/hashFirst.js";
import { signerStopped } from "../policy/signedApproval.js";
import { secureTimes } from "../time/secureClock.js";
import { entityRefusal } from "../policy/entities.js";
import { authorize } from "../policy/principals.js";
import { corridorRefusalFor, counterpartyAllowed, paused } from "../policy/rules.js";
import { bankCountries } from "../policy/corridorRule.js";
import { stopped } from "../policy/velocity.js";
import { closedAtAirwallexRefusal, ownBankRefusal, SENT_WORDS, type OutsidePayouts } from "./outside.js";
import { planRequestId } from "./requestId.js";

export const BANK_FILE_KIND = "bank_file_payment";
export const BANK_FILE_FORMAT = "pain.001.001.09";
/** The payout row's method for a bank file: never sent to Airwallex, never looked up there (transfer_id stays null). */
export const BANK_FILE_METHOD = "BANK_FILE";
/** The company's own account a bank file is paid from: CFO settings, not secrets (an IBAN and a BIC). */
export const DEBTOR_KEYS = { name: "bank_file.debtor_name", iban: "bank_file.debtor_iban", bic: "bank_file.debtor_bic" } as const;

interface BankFileBase extends Terms {
  kind: typeof BANK_FILE_KIND;
  invoice_no: string;
  vendor: string;
  amount: string;
  currency: "EUR";
  /** The supplier's account: what the CFO reads (last four, BIC) and what binds the full IBAN (its SHA-256). */
  creditor: { name: string; iban_last4: string; iban_sha256: string; bic: string; beneficiary_id: string };
  /** The company's own account the file debits, in full: the CFO signs where the money leaves from. */
  debtor: { name: string; iban: string; bic: string };
  reference: string;
  requested_execution_date: string;
  transfer_request_id: string;
  rail: "bank_file";
  format: typeof BANK_FILE_FORMAT;
  payee_check: PayeeCheck;
  evidence: { type: string; ref: string; sha256: string }[];
  test_money: true;
}
/** Optional terms stand beside the base: a `Terms` value is never undefined, so an absent one is left out, never written. */
export type BankFileTerms = BankFileBase & {
  /** A bill of the payables inbox: the supplier's own total line and its currency, and each field a person changed, as read and as it is now. */
  document_total_line?: string;
  document_currency?: string;
  document_corrected?: CorrectedTerm[];
};
/** What the inbox knows of the document (src/ap/pay.ts), as the other payments' terms carry it (src/agents/euroBill.ts). */
export interface BankFileDocument { total_line: string; currency: string; corrected?: CorrectedTerm[] }

export interface BankFile { proposal_id: string; request_id: string; terms_sha256: string; msg_id: string; xml: string; xml_sha256: string; filed_at: string }
export type BankFileResult = BankFile & { again: boolean };

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const setting = (db: DB, key: string) => ((db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? "").trim();

/** The company's own account for bank files, or why there is none. */
export function bankFileDebtor(db: DB): { ok: true; debtor: BankFileTerms["debtor"] } | { ok: false; reason: string } {
  const name = setting(db, DEBTOR_KEYS.name);
  const iban = setting(db, DEBTOR_KEYS.iban).replace(/\s+/g, "").toUpperCase();
  const bic = setting(db, DEBTOR_KEYS.bic).toUpperCase();
  const missing = Object.values(DEBTOR_KEYS).filter((k) => !setting(db, k));
  if (missing.length) return { ok: false, reason: `the company's own account for bank files is not set (${missing.join(", ")})` };
  if (!ibanValid(iban)) return { ok: false, reason: `${DEBTOR_KEYS.iban} is not a valid IBAN` };
  if (!BANK_FILE_BIC.test(bic)) return { ok: false, reason: `${DEBTOR_KEYS.bic} is not a BIC` };
  return { ok: true, debtor: { name: sepaText(name, 70), iban, bic } };
}

/** The full IBAN of an invoice as read (its extracted_json), when it hashes to `iban_sha256`; null otherwise. */
function invoiceIban(db: DB, invoiceNo: string): { iban: string | null; sha: string | null } {
  const r = db.prepare("SELECT extracted_json, iban_sha256 FROM invoices WHERE invoice_no = ?").get(invoiceNo) as { extracted_json: string | null; iban_sha256: string } | undefined;
  if (!r) return { iban: null, sha: null };
  // Opened outside the catch: a reading that does not open is an error, never "no IBAN was read".
  const text = r.extracted_json ? openColumn(db, "invoices.extracted_json", invoiceNo, r.extracted_json) : "{}";
  let iban: unknown;
  try { iban = (JSON.parse(text) as { iban?: unknown }).iban; } catch { iban = undefined; }
  return { iban: typeof iban === "string" ? iban.replace(/\s+/g, "").toUpperCase() : null, sha: r.iban_sha256 };
}

/**
 * Plans an invoice on file as a bank_file_payment for the CFO's passkey: the payee on file (an ACTIVE beneficiary whose
 * account hash is the invoice's), the full IBAN from the invoice as read (hashing to it), the company's own account from
 * the settings, the payee check the caller made, and the bill's request id. Files the proposal; moves nothing.
 */
export function proposeBankFilePayment(db: DB, a: { invoiceNo: string; payeeCheck: PayeeCheck; document?: BankFileDocument }, now = new Date()): { kind: "proposed"; proposal: ProposalRow; terms: BankFileTerms } | { kind: "refused"; reason: string } {
  const no = (reason: string) => ({ kind: "refused" as const, reason });
  const inv = db.prepare("SELECT invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json FROM invoices WHERE invoice_no = ?").get(a.invoiceNo) as
    { invoice_no: string; vendor: string; amount: string; currency: string; due_date: string; iban_sha256: string; bic: string; beneficiary_id: string | null; doc_sha256: string; extracted_json: string | null } | undefined;
  if (!inv) return no(`no invoice ${a.invoiceNo} on file`);
  if (inv.currency !== "EUR") return no(`a SEPA credit transfer is in EUR; invoice ${inv.invoice_no} is in ${inv.currency}`);
  let cents: number;
  try { cents = toCents(inv.amount); } catch { return no(`invoice ${inv.invoice_no}'s amount ${inv.amount} is not money`); }
  if (cents <= 0) return no(`invoice ${inv.invoice_no}'s amount is not above zero`);
  const ben = inv.beneficiary_id ? (db.prepare("SELECT beneficiary_id, name, iban_last4, iban_sha256, bic, status FROM beneficiaries WHERE beneficiary_id = ?").get(inv.beneficiary_id) as
    { beneficiary_id: string; name: string; iban_last4: string; iban_sha256: string; bic: string; status: string } | undefined) : undefined;
  if (!ben || ben.status !== "ACTIVE") return no(`invoice ${inv.invoice_no} has no payee on file; a person adds the supplier first (payee_add, the CFO's passkey)`);
  const { iban } = invoiceIban(db, inv.invoice_no);
  if (!iban || !ibanValid(iban)) return no(`invoice ${inv.invoice_no} carries no valid IBAN as read`);
  if (!sameAccount(db, ben.iban_sha256, ibanSha(iban)) || !sameAccount(db, inv.iban_sha256, ibanSha(iban))) return no(`the IBAN ending ${iban.slice(-4)} on invoice ${inv.invoice_no} is not the account on file for ${ben.name}; nothing is planned`);
  if (!BANK_FILE_BIC.test(ben.bic)) return no(`the payee on file has no BIC Purser can put in a SEPA file (${ben.bic || "none"})`);
  // Where payouts may go (P13-024): a SEPA file pays EUR by the local rail, to the IBAN's and the BIC's countries.
  const corridor = corridorRefusalFor(db, bankCountries(iban, ben.bic), "EUR", "LOCAL");
  if (corridor) return no(`${corridor}; nothing is planned`);
  const pc = payeeCheckProblem(a.payeeCheck);
  if (pc) return no(pc);
  const debtor = bankFileDebtor(db);
  if (!debtor.ok) return no(debtor.reason);
  // A bank file names no paying legal entity: a company that holds entities is refused here, as its executor refuses it.
  const entity = entityRefusal(db, {}, "treasury");
  if (entity) return no(entity);
  const rid = planRequestId(db, { invoice_no: inv.invoice_no, vendor: inv.vendor });
  if (!rid.ok) return no(rid.reason);
  let read: { reference?: unknown } = {};
  const text = inv.extracted_json ? openColumn(db, "invoices.extracted_json", inv.invoice_no, inv.extracted_json) : "{}";
  try { read = JSON.parse(text) as typeof read; } catch { read = {}; }
  // The bank's own day: a file asked for a day that is over is moved or refused.
  const today = businessDay(now);
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const ttl = planningFor(cooldownMinutes(db), INVOICE_PROPOSAL_TTL_MS).ttlMs;
  const terms: BankFileTerms = {
    ...termsEnvelopeV3(db), kind: BANK_FILE_KIND, proposal_id: PROPOSAL_ID_PENDING, expires_at: iso(now.getTime() + ttl),
    invoice_no: inv.invoice_no, vendor: inv.vendor, amount: fromCents(cents), currency: "EUR",
    // What the owner signs names the account by its plain SHA-256 (matched with both rows above), never by this ledger's
    // mark of it: the same bytes in every ledger, and what the file's own IBAN is checked with.
    creditor: { name: ben.name, iban_last4: iban.slice(-4), iban_sha256: ibanSha(iban), bic: ben.bic, beneficiary_id: ben.beneficiary_id },
    debtor: debtor.debtor,
    reference: sepaText(typeof read.reference === "string" && read.reference.trim() ? read.reference : inv.invoice_no, 68),
    requested_execution_date: /^\d{4}-\d{2}-\d{2}$/.test(inv.due_date) && inv.due_date > today ? inv.due_date : today,
    transfer_request_id: rid.requestId, attempt: rid.attempt, rail: "bank_file", format: BANK_FILE_FORMAT,
    payee_check: { ...a.payeeCheck },
    evidence: [{ type: "invoice", ref: inv.invoice_no, sha256: inv.doc_sha256 }],
    test_money: true,
    ...(a.document ? { document_total_line: a.document.total_line.slice(0, 120), document_currency: a.document.currency, ...(a.document.corrected?.length ? { document_corrected: a.document.corrected } : {}) } : {}),
  };
  try {
    const proposal = createProposal(db, { terms, createdBy: "treasury", evidence: terms.evidence, assignId: true,
      guard: (tx) => invoiceAlreadyHandled(tx, inv.invoice_no, now, undefined, { vendor: inv.vendor, accountSha256: inv.iban_sha256 }) }, now);
    return { kind: "proposed", proposal, terms: JSON.parse(proposal.terms_json) as BankFileTerms };
  } catch (e) {
    if (e instanceof ProposalRefused) return no(e.reason);
    throw e;
  }
}

/** The ids the file carries, derived from the terms hash: the same approval, the same ids. */
export function bankFileIds(termsSha256: string, requestId: string): { msgId: string; pmtInfId: string; endToEndId: string; instrId: string } {
  return {
    msgId: `PURSER-${sha(`purser:bank-file:msg:1:${termsSha256}`).slice(0, 28)}`,
    pmtInfId: `PURSER-${sha(`purser:bank-file:pmtinf:1:${termsSha256}`).slice(0, 28)}`,
    endToEndId: termsSha256.slice(0, 35),
    instrId: requestId.replace(/-/g, "").slice(0, 35),
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const el = (name: string, body: string, attrs = "") => `<${name}${attrs}>${body}</${name}>`;
const txt = (name: string, value: string, attrs = "") => el(name, esc(value), attrs);

/**
 * The pain.001.001.09 file of signed terms: a pure function of the terms, their hash, the approval's time and the
 * supplier's full IBAN (which must hash to the signed creditor.iban_sha256). One transaction, one payment information.
 */
export function pain001(t: BankFileTerms, termsSha256: string, approvedAt: string, creditorIban: string): { xml: string; msgId: string } {
  if (ibanSha(creditorIban) !== t.creditor.iban_sha256) throw new Error("the supplier's IBAN does not hash to the signed account; no file is made");
  const ids = bankFileIds(termsSha256, t.transfer_request_id);
  const amount = fromCents(toCents(t.amount));
  const created = new Date(approvedAt).toISOString().replace(/\.\d{3}Z$/, "Z");
  const agent = (bic: string) => el("FinInstnId", txt("BICFI", bic));
  const remittance = `${sepaText(t.reference, 68)} PURSER ${termsSha256}`.slice(0, 140);
  const header = el("GrpHdr", txt("MsgId", ids.msgId) + txt("CreDtTm", created) + txt("NbOfTxs", "1") + txt("CtrlSum", amount) + el("InitgPty", txt("Nm", sepaText(t.debtor.name, 70))));
  const tx = el("CdtTrfTxInf",
    el("PmtId", txt("InstrId", ids.instrId) + txt("EndToEndId", ids.endToEndId))
    + el("Amt", txt("InstdAmt", amount, ' Ccy="EUR"'))
    + el("CdtrAgt", agent(t.creditor.bic))
    + el("Cdtr", txt("Nm", sepaText(t.creditor.name, 70)))
    + el("CdtrAcct", el("Id", txt("IBAN", creditorIban)))
    + el("RmtInf", txt("Ustrd", remittance)));
  const pmt = el("PmtInf",
    txt("PmtInfId", ids.pmtInfId) + txt("PmtMtd", "TRF") + txt("BtchBookg", "false") + txt("NbOfTxs", "1") + txt("CtrlSum", amount)
    + el("PmtTpInf", el("SvcLvl", txt("Cd", "SEPA")))
    + el("ReqdExctnDt", txt("Dt", t.requested_execution_date))
    + el("Dbtr", txt("Nm", sepaText(t.debtor.name, 70)))
    + el("DbtrAcct", el("Id", txt("IBAN", t.debtor.iban)))
    + el("DbtrAgt", agent(t.debtor.bic))
    + txt("ChrgBr", "SLEV")
    + tx);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:${BANK_FILE_FORMAT}">${el("CstmrCdtTrfInitn", header + pmt)}</Document>\n`;
  return { xml, msgId: ids.msgId };
}

/** The file an approved bank_file_payment was executed as, or null. */
export function bankFileOf(db: DB, proposalId: string): BankFile | null {
  const f = db.prepare("SELECT proposal_id, request_id, terms_sha256, msg_id, xml, xml_sha256, filed_at FROM bank_files WHERE proposal_id = ?").get(proposalId) as BankFile | undefined;
  if (!f) return null;
  const xml = openColumn(db, "bank_files.xml", proposalId, f.xml);
  return { ...f, xml };
}

/**
 * Whether a file on record still says what was signed: its bytes have the hash it was filed with, and its amount, its two
 * accounts and its end-to-end id are those of the signed terms. Asked each time the file is handed out (./ownBank.ts).
 */
export function bankFileAsSigned(f: BankFile, t: BankFileTerms, termsSha256: string): boolean {
  if (f.terms_sha256 !== termsSha256 || f.request_id !== t.transfer_request_id || sha256Hex(f.xml) !== f.xml_sha256) return false;
  const all = (name: string) => [...f.xml.matchAll(new RegExp(`<${name}(?: [^>]*)?>([^<]*)</${name}>`, "g"))].map((m) => m[1]!);
  const [from, to, ...more] = all("IBAN");
  const one = (name: string, value: string) => { const v = all(name); return v.length === 1 && v[0] === value; };
  return from === t.debtor.iban && to !== undefined && more.length === 0 && ibanSha(to) === t.creditor.iban_sha256
    && one("InstdAmt", fromCents(toCents(t.amount))) && f.xml.includes('<InstdAmt Ccy="EUR">') && one("EndToEndId", bankFileIds(termsSha256, t.transfer_request_id).endToEndId);
}

/**
 * Why nothing may be filed now, or null: the holds the invoice payment's executor checks before money moves
 * (src/executors/invoicePayment.ts holdReason; 2 Dec, the bank file rail skipped four of them): a payee the CFO blocked,
 * the emergency stop, the treasury agent stopped by its velocity limit or paused by the CFO, its identity revoked or
 * expired, and the paying legal entity (src/policy/entities.ts: a company that holds entities pays only from one the CFO
 * lets the treasury agent pay from; a bank file names none, so it is refused there until it can).
 */
export function bankFileHoldReason(db: DB, t: BankFileTerms, at: Date): string | null {
  if (!counterpartyAllowed(db, t.creditor.name)) return `${t.creditor.name} is blocked by the CFO policy; nothing is filed`;
  const halted = haltWords(db, at);
  if (halted) return halted;
  if (stopped(db, "treasury")) return "the treasury agent was stopped automatically (velocity limit); nothing is filed until the CFO lifts the stop";
  if (paused(db, "treasury")) return "the treasury agent is paused by the CFO; nothing is filed until the CFO resumes it with Face ID";
  // The treasury agent's identity (B5): still active, and allowed to pay a bank beneficiary in euros.
  const denied = authorize(db, "treasury", { currency: "EUR", payee: "beneficiaries" }, at);
  if (denied) return `${denied}; nothing is filed`;
  const entity = entityRefusal(db, t, "treasury");
  if (entity) return `${entity}; nothing is filed`;
  // Where payouts may go (P13-024), as the CFO policy says now: the IBAN as read (when it hashes to the approved
  // account) and the BIC, EUR by the local rail.
  const { iban, sha } = invoiceIban(db, t.invoice_no);
  // 24 Dec 2026: an IBAN that was read and is not the approved account's refuses. It counted as none read, and the
  // countries were then the BIC's alone.
  if (iban && !(sha && ibanSha(iban) === t.creditor.iban_sha256 && sameAccount(db, sha, t.creditor.iban_sha256))) return `the IBAN read from invoice ${t.invoice_no} is not the account that was signed; nothing is filed`;
  const corridor = corridorRefusalFor(db, bankCountries(iban, t.creditor.bic), "EUR", "LOCAL");
  return corridor ? `${corridor}; nothing is filed` : null;
}

/** The bill's own id in the inbox, or "" for a payment no inbox invoice made. */
const billIdOf = (db: DB, proposalId: string): string =>
  (db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ?").get(proposalId) as { id: string } | undefined)?.id ?? "";

/**
 * Executes an approved bank_file_payment: the execution guard, then the payout row SUBMITTING and FILED with the file in
 * one transaction, then the proposal EXECUTED. Asked again, it returns the file it made (again: true) and makes nothing.
 * `outside`: what the host keeps outside the ledger (./outside.ts). With it, a bill paid or filed before that a restored
 * ledger forgot gets no file, and the file's request id is written there before the file is made.
 */
/**
 * A payment from the company's own bank that was begun and has no file yet (a crash in between, or a pilot that ended
 * there), or null when it is not one. `late`: why its file may not be made any more, though it was signed: the time the
 * CFO signed for is over, or the key that signed has stopped. A restart's resume asks no other payment for these (its
 * payout may be at the bank already); here nothing went anywhere, so the signature must still count.
 */
export function begunWithoutFile(db: DB, proposalId: string, now: Date): { late: string | null } | null {
  const p = db.prepare("SELECT kind, status, terms_json, expires_at FROM proposals WHERE proposal_id = ?").get(proposalId) as Pick<ProposalRow, "kind" | "status" | "terms_json" | "expires_at"> | undefined;
  if (!p || p.kind !== BANK_FILE_KIND || p.status !== "EXECUTING" || bankFileOf(db, proposalId)) return null;
  const until = signedExpiry(p);
  if (!(Date.parse(until) > secureTimes(db, now).expiry.getTime())) return { late: `${proposalId} expired at ${until}, before its file was made; nothing was made, and the bill needs a new signature` };
  const stopped = signerStopped(db, proposalId);
  return { late: stopped ? `${stopped}; no file was made, and the bill needs a new signature` : null };
}

export async function executeBankFile(db: DB, proposalId: string, now = new Date(), outside: OutsidePayouts | null = null, batches?: () => Promise<BatchTransferRail | null>): Promise<BankFileResult> {
  const filed = bankFileOf(db, proposalId);
  if (filed) {
    // Unanswered: the download asks again (src/engine/host.ts bankFile), and hands nothing out before it is noted.
    await outside?.made({ requestId: filed.request_id, termsSha256: filed.terms_sha256, at: now }).catch(() => undefined);
    // A crash between the file and the proposal's last step left it EXECUTING: finished now, with the same file.
    const st = (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string } | undefined)?.status;
    if (st === "EXECUTING") finishExecution(db, proposalId, "EXECUTED", { request_id: filed.request_id, msg_id: filed.msg_id, xml_sha256: filed.xml_sha256, status: "FILED" }, now);
    return { ...filed, again: true };
  }
  // Begun before a crash and too late now: closed for good, so an old signature makes no file weeks later.
  const tooLate = resuming.has(db, proposalId) ? begunWithoutFile(db, proposalId, now)?.late : null;
  if (tooLate) {
    const h = db.prepare("SELECT terms_sha256 AS h, json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals WHERE proposal_id = ?").get(proposalId) as { h: string; r: string };
    db.transaction(() => {
      // A row of a file that was never made (it is written with the file, in one step, so none is expected) frees the bill.
      db.prepare("UPDATE transfers SET status = 'FAILED', updated_at = ? WHERE request_id = ? AND method = ? AND status = 'SUBMITTING'").run(now.toISOString(), h.r, BANK_FILE_METHOD);
      closeAsStale(db, proposalId, { error: tooLate }, { resuming: true }, now);
    }).immediate();
    // Its note outside the ledger goes with it (only one of a file never made does); else it keeps the bill for a person.
    await outside?.drop({ requestId: h.r, termsSha256: h.h }).catch(() => undefined);
    throw new Error(tooLate);
  }
  // No new file after a pilot's last day, whatever was signed or begun before it: it stays as it is, and is made when the
  // pilot gets more days. A restart's resume comes here too, so a crash between "begun" and "file made" is no way round.
  const ended = await outside?.over?.();
  if (ended) throw new Error(ended);
  // Hash first: changed, unsigned, expired, held or unchecked terms reach nothing, not even the file.
  hashFirst(db, proposalId, now);
  // A bill that was found in a batch at Airwallex that this ledger does not hold (`batches`: how this host reads them; without it, no end of one can be seen).
  await refuseFileIfInUnknownBatch(db, batches, proposalId);
  const termsSha = (db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string }).terms_sha256;
  if (outside) {
    const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as BankFileTerms;
    const why = await ownBankRefusal(outside, { requestId: t.transfer_request_id, beneficiaryId: t.creditor.beneficiary_id, own: termsSha })
      ?? await closedAtAirwallexRefusal(db, outside, { bill: { invoice_no: t.invoice_no, vendor: t.vendor }, beneficiaryId: t.creditor.beneficiary_id }, now);
    now = outside.now?.() ?? now;
    if (why) { recordBlocked(db, proposalId, why.words, now, why.check); throw new Error(why.words); }
    // Asked and answered: no other file and nothing in Purser's own record of what went to Airwallex. What Airwallex itself
    // once answered is over only where it was asked again, so where it holds the payee.
    recordLookupClear(db, proposalId, ["filed_at_own_bank", outside.payeeAtAirwallex(t.creditor.beneficiary_id) ? "paid_before_restore" : { check: "paid_before_restore", reason: SENT_WORDS }], now);
  }
  let creditorIban = "";
  const terms = beginExecution<BankFileTerms>(db, proposalId, (t) => {
    if (t.kind !== BANK_FILE_KIND || t.rail !== "bank_file" || t.format !== BANK_FILE_FORMAT) throw new Error(`${proposalId} is not a bank file payment`);
    if (!/^[0-9a-f]{64}$/.test(t.creditor.iban_sha256)) throw new Error(`${proposalId} names the supplier's account by no SHA-256; no file is made of it`);
    if (t.currency !== "EUR") throw new Error(`${proposalId}: a SEPA credit transfer is in EUR, not ${String(t.currency)}`);
    const held = bankFileHoldReason(db, t, now);
    if (held) throw new Error(held);
    const b = db.prepare("SELECT status, iban_sha256, bic FROM beneficiaries WHERE beneficiary_id = ?").get(t.creditor.beneficiary_id) as { status: string; iban_sha256: string; bic: string } | undefined;
    if (!b || b.status !== "ACTIVE" || !sameAccount(db, b.iban_sha256, t.creditor.iban_sha256) || b.bic !== t.creditor.bic) throw new Error(`the approved account of ${t.creditor.name} is no longer the one on file; nothing is filed (a new proposal pays it)`);
    const other = otherPayoutForBill(db, t, termsSha);
    if (other) throw new Error(`invoice ${t.invoice_no} ${other.status === "PAID" ? "already is paid" : `already has a payout (${other.status})`}; nothing is filed`);
    const mine = db.prepare("SELECT status, method FROM transfers WHERE request_id = ?").get(t.transfer_request_id) as { status: string; method: string } | undefined;
    if (mine && (mine.method !== BANK_FILE_METHOD || mine.status !== "SUBMITTING")) throw new Error(`the payout ${t.transfer_request_id} is already ${mine.status} (${mine.method}); nothing is filed again under it`);
    const { iban } = invoiceIban(db, t.invoice_no);
    if (!iban || ibanSha(iban) !== t.creditor.iban_sha256) throw new Error(`the IBAN of invoice ${t.invoice_no} as read does not hash to the signed account; nothing is filed`);
    creditorIban = iban;
  }, now);

  const approvedAt = (db.prepare("SELECT created_at FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { created_at: string }).created_at;
  let file: BankFile, kept = false, late: string | null = null;
  const mark = { requestId: terms.transfer_request_id, termsSha256: termsSha };
  try {
    // Outside the ledger first, so a ledger restored to before this moment still finds that a file was made.
    if (outside) kept = await outside.keep({ ...mark, billId: billIdOf(db, proposalId), at: now });
    // Asked again after that wait, the last one before the file is made: a last day that passed meanwhile holds.
    late = (await outside?.over?.()) ?? null;
    if (late) throw new Error(late);
    const { xml, msgId } = pain001(terms, termsSha, approvedAt, creditorIban);
    file = { proposal_id: proposalId, request_id: terms.transfer_request_id, terms_sha256: termsSha, msg_id: msgId, xml, xml_sha256: sha256Hex(xml), filed_at: now.toISOString() };
    db.transaction(() => {
      // SUBMITTING first, as every payout row is, then FILED with the file: one transaction, since nothing outside is called.
      db.prepare("INSERT OR IGNORE INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (NULL, ?, ?, ?, 'EUR', ?, '0.00', 'SUBMITTING', ?, ?)")
        .run(terms.transfer_request_id, terms.invoice_no, terms.amount, BANK_FILE_METHOD, termsSha, now.toISOString());
      audit(db, "system", "bank_file.submitting", terms.transfer_request_id, { proposal_id: proposalId, invoice_no: terms.invoice_no, amount: `EUR ${terms.amount}`, approval_sha256: termsSha }, now);
      db.prepare("INSERT INTO bank_files (proposal_id, request_id, terms_sha256, msg_id, xml, xml_sha256, filed_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(file.proposal_id, file.request_id, file.terms_sha256, file.msg_id, sealColumn(db, "bank_files.xml", file.proposal_id, file.xml), file.xml_sha256, file.filed_at);
      const moved = db.prepare("UPDATE transfers SET status = 'FILED', updated_at = ? WHERE request_id = ? AND status = 'SUBMITTING' AND method = ?").run(now.toISOString(), terms.transfer_request_id, BANK_FILE_METHOD);
      if (moved.changes !== 1) throw new Error(`the payout ${terms.transfer_request_id} is not SUBMITTING; nothing is filed`);
      audit(db, "system", "bank_file.filed", terms.transfer_request_id, { proposal_id: proposalId, msg_id: file.msg_id, xml_sha256: file.xml_sha256, format: BANK_FILE_FORMAT, approval_sha256: termsSha }, now);
    }).immediate();
  } catch (err) {
    // Past the last day it stays begun, not failed: with more days the next resume makes its one file.
    if (!late) finishExecution(db, proposalId, "FAILED", { error: (err as Error).message.slice(0, 300) }, now);
    // No file stands: the note this run wrote goes. If it cannot, it stays, and only a person clears the way for the bill.
    if (outside && kept) await outside.drop(mark).catch(() => undefined);
    throw err;
  }
  finishExecution(db, proposalId, "EXECUTED", { request_id: file.request_id, msg_id: file.msg_id, xml_sha256: file.xml_sha256, status: "FILED" }, now);
  // The file may be handed out from here on. Unanswered: the download asks again before it hands anything out.
  await outside?.made({ ...mark, at: now }).catch(() => undefined);
  return { ...file, again: false };
}
