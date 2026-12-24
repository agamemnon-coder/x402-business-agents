// The payee at Airwallex, read right before every create (24 Dec 2026). A transfer names its payee by Airwallex's
// beneficiary id only, so an account changed behind that id, at Airwallex, after the CFO signed, was paid without anyone
// noticing: the submit seal (src/policy/submitSeal.ts) reads Purser's ledger, not the bank. This check reads the
// beneficiary by its id and compares it with the row on file the signed terms were made from:
//   - the account: the SHA-256 of its account key (src/payouts/routes.ts accountKey) or, for a payee filed by its IBAN,
//     of the IBAN; spaces and capitals make no difference;
//   - the bank's routing number and BIC, where the file has them; the currency; the transfer method.
// Different, or not readable: nothing is sent, an audit row says which with the last four digits only, and the bill waits
// for a person (src/ap/pay.ts syncPayments). It can only refuse. A payout Airwallex already holds is looked up and
// adopted before this check, so a resume never needs the read.

import { audit } from "../audit/log.js";
import type { PayeeRead } from "../airwallex/port.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../lib/ibanSha.js";
import { abaOf, accountKey, type BankDetails } from "../payouts/routes.js";

/** The finding on the bill, and the first word of the refusal. */
export const PAYEE_AT_BANK = "payee_at_bank";
/** The audit row of a refusal, by proposal. */
export const PAYEE_AT_BANK_EVENT = "payee.at_bank_refused";

/** A rail that reads one payee by the id the ledger knows; `requestId` says which bank the payout goes to (Purser Cloud). */
export interface PayeeReader { readPayee(beneficiaryId: string, requestId?: string): Promise<PayeeRead> }
export interface PaidPayee { proposal_id: string; beneficiary_id: string; transfer_request_id: string }
interface OnFile { iban_last4: string; iban_sha256: string; bic: string; currency: string; method: string; details_json?: string | null }

const plain = (s: string | null | undefined) => (s ?? "").replace(/[\s-]/g, "").toUpperCase();
/** A BIC of 8 characters is its head office: the same as with XXX behind it. */
const bic = (s: string | null | undefined) => { const b = plain(s); return b.length === 8 ? `${b}XXX` : b; };
/**
 * Whether a national number given beside an IBAN is that IBAN's own. A British or Irish IBAN has fixed places: 4 letters of
 * the bank, 6 digits of the sort code, 8 of the account, compared whole. Elsewhere the number is a part of the IBAN after
 * its country and check digits.
 */
const own = (iban: string | null | undefined, part: string | null | undefined, which: "account" | "routing") =>
  (/^(GB|IE)/.test(plain(iban)) ? !plain(part) || plain(part) === (which === "account" ? plain(iban).slice(14) : plain(iban).slice(8, 14)) : within(iban, part));
const within = (iban: string | null | undefined, part: string | null | undefined) => { const p = plain(part).replace(/^0+/, ""); return !plain(part) || (p.length >= 4 && plain(iban).slice(4).includes(p)); };
const last4 = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").slice(-4);

/** What differs between the payee as Airwallex has it and the row on file: empty when it is the same account. */
export function payeeDifferences(file: OnFile, at: PayeeRead): string[] {
  const out: string[] = [];
  const bank: BankDetails = {
    country: plain(at.country), currency: plain(at.currency), accountName: "", iban: at.iban ?? "", accountNumber: at.accountNumber ?? "",
    routingType: (at.routingType ?? "") as BankDetails["routingType"], routingValue: at.routingValue ?? "", swiftCode: at.bic ?? "",
  };
  const shas = plain(at.iban) ? [ibanSha(plain(at.iban)), ibanSha(accountKey(bank))] : plain(at.accountNumber) ? [ibanSha(accountKey(bank))] : [];
  if (!shas.length) out.push("the account (none was given)");
  else if (!shas.includes(file.iban_sha256)) out.push("the account");
  // Airwallex takes an IBAN and an account number on one payee, and does not say which one it pays: beside an IBAN, the
  // account number and the bank's code must be that IBAN's own (a UK IBAN holds the sort code and the account number).
  else if (plain(at.iban) && !(own(at.iban, at.accountNumber, "account") && own(at.iban, at.routingValue, "routing"))) out.push("the account (a second account number beside the IBAN)");
  // The ABA routing number on file: kept beside the hash, or in an older row only in its masked words ("ABA 021000021").
  let aba: string | null = null;
  try {
    const d = JSON.parse(file.details_json || "{}") as { aba?: unknown; account?: unknown };
    aba = typeof d.aba === "string" && d.aba ? d.aba : /\bABA (\d{9})\b/.exec(typeof d.account === "string" ? d.account : "")?.[1] ?? null;
  } catch { out.push("the routing number (not readable on file)"); }
  const theirs = abaOf(bank);
  if (aba ? theirs !== plain(aba) : theirs) out.push("the bank's routing number");
  // An IBAN names its bank and branch by itself: beside the same IBAN an answer may leave the BIC out or name another
  // branch of that bank, never another bank. Without an IBAN the whole BIC counts.
  const [ours, his] = [bic(file.bic), bic(at.bic)];
  if (ours && (plain(at.iban) ? !!his && his.slice(0, 8) !== ours.slice(0, 8) : his !== ours)) out.push("the bank's BIC");
  if (plain(at.currency) !== plain(file.currency)) out.push("the currency");
  if (!at.methods.includes(file.method)) out.push("the transfer method");
  return out;
}

/** Why nothing may be sent to this payee now, or null: the account behind its id at Airwallex is the one on file. */
export async function payeeAtBankRefusal(db: DB, rail: PayeeReader, t: PaidPayee): Promise<string | null> {
  const file = db.prepare("SELECT * FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as OnFile | undefined;
  if (!file) return `${PAYEE_AT_BANK}: the signed payee ${t.beneficiary_id} is not on file; nothing is sent`;
  const refuse = (why: string, extra: Record<string, unknown>) => {
    audit(db, "awx-executor", PAYEE_AT_BANK_EVENT, t.proposal_id, { proposal_id: t.proposal_id, request_id: t.transfer_request_id, beneficiary_id: t.beneficiary_id, account_on_file_last4: file.iban_last4, ...extra });
    return `${PAYEE_AT_BANK}: ${why}; nothing is sent, a person checks it with the supplier first`;
  };
  let at: PayeeRead;
  try {
    at = await rail.readPayee(t.beneficiary_id, t.transfer_request_id);
    if (at.id !== t.beneficiary_id) throw new Error("another payee was answered");
  } catch (e) {
    // The error's kind only: an answer may quote bank details.
    return refuse("the payee's account could not be read at Airwallex", { unreadable: true, error: (e as { name?: string }).name ?? "Error" });
  }
  const differs = payeeDifferences(file, at);
  if (!differs.length) return null;
  const theirs = last4(plain(at.iban) || plain(at.accountNumber));
  return refuse(`the payee at Airwallex is not the one on file any more: ${differs.join(", ")} (on file ending ${file.iban_last4}, at Airwallex ending ${theirs || "unknown"})`, { differs, account_at_airwallex_last4: theirs || null });
}

/** The refusal this payment's last send met, for the bill it pays; null when it met none. */
export function payeeAtBankFinding(db: DB, proposalId: string): { code: string; level: "review"; detail: string } | null {
  const r = db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(PAYEE_AT_BANK_EVENT, proposalId) as { payload_json: string } | undefined;
  if (!r) return null;
  const p = JSON.parse(r.payload_json) as { unreadable?: boolean; differs?: string[]; account_on_file_last4?: string; account_at_airwallex_last4?: string | null };
  const detail = p.unreadable
    ? `the supplier's account (ending ${p.account_on_file_last4}) could not be read at Airwallex right before ${proposalId} was sent, so nothing was sent; it is read again before any payment`
    : `right before ${proposalId} was sent, Airwallex had another account for this supplier than the one on file: ${(p.differs ?? []).join(", ")} (on file ending ${p.account_on_file_last4}, at Airwallex ending ${p.account_at_airwallex_last4 ?? "unknown"}); nothing was sent. Call the supplier on a number you already had, and find out who changed it at Airwallex`;
  return { code: PAYEE_AT_BANK, level: "review", detail };
}
