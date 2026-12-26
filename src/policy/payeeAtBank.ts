// The payee at Airwallex, read right before every create (24 Dec 2026). A transfer names its payee by Airwallex's
// beneficiary id only, so an account changed behind that id, at Airwallex, after the CFO signed, was paid without anyone
// noticing: the submit seal (src/policy/submitSeal.ts) reads Purser's ledger, not the bank. This check reads the
// beneficiary by its id and compares it with the row on file the signed terms were made from:
//   - the account: the SHA-256 of its account key (src/payouts/routes.ts accountKey) or, for a payee filed by its IBAN,
//     of the IBAN; spaces and capitals make no difference;
//   - the bank's routing number and BIC, where the file has them; the currency; the transfer method.
// Different, or not readable: nothing is sent, an audit row says which with the last four digits only, and the bill waits
// for a person (src/ap/pay.ts syncPayments). When no supplier's account can be read any more, that is told once, as what it
// most likely is (payeesUnreadable): a bill held for it alone is free at the next check after an account was read, and
// still needs the approver's own signature (never code alone) and a new read. An answer that contradicts the file anywhere is
// another account, never "unreadable". It can only refuse. A payout Airwallex already holds is looked up and
// adopted before this check, so a resume never needs the read.

import { plainAccountSha } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { audit } from "../audit/log.js";
import { OtherPayee, type PayeeRead } from "../airwallex/port.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../lib/ibanSha.js";
import { abaOf, accountKey, type BankDetails } from "../payouts/routes.js";

/** The finding on the bill, and the first word of the refusal. */
export const PAYEE_AT_BANK = "payee_at_bank";
/** The finding instead of it while no supplier's account can be read at all: a change or a fault at Airwallex, not this supplier. */
export const PAYEES_UNREADABLE = "payees_unreadable";
/** The audit row of a refusal, by proposal. */
export const PAYEE_AT_BANK_EVENT = "payee.at_bank_refused";
/** The audit row of the first account read well after one that could not be. */
export const PAYEE_READ_AGAIN_EVENT = "payee.at_bank_readable";

/** What stays on a bill held for PAYEES_UNREADABLE once an account was read again: the approver signs it, code never pays it alone. */
export const FREED_AFTER_UNREADABLE = "no supplier's account could be read at Airwallex when this bill was about to be paid; one was read again since. This supplier's own is read right before the payment, and the approver signs it";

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

/** An account number with its digits hidden: signs no account number has, four or more X in a row, or only its last digits. */
export const maskedAccount = (s: string | null | undefined): boolean => { const p = plain(s); return !!p && (/[^A-Z0-9]/.test(p) || /X{4,}/.test(p) || p.length <= 4); };

/**
 * Why an answer says nothing about the account, or null: no account in it, one with its digits hidden, no currency or no
 * transfer method. That is an answer in another form than Purser reads, not another account; nothing is sent on it either.
 */
export function payeeUnusable(at: PayeeRead): string | null {
  if (!plain(at.iban) && !plain(at.accountNumber)) return "no account in the answer";
  if (maskedAccount(at.iban) || maskedAccount(at.accountNumber)) return "the account number is hidden";
  if (!plain(at.currency)) return "no currency in the answer";
  return at.methods.length ? null : "no transfer method in the answer";
}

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

/** The countries where an IBAN ends with the account number itself. */
const NUMBER_ENDS_IBAN = /^(AT|CH|DE|GB|IE|LU|NL)$/;
/** Jersey, Guernsey and the Isle of Man have British IBANs. */
const land = (s: unknown): string => { const c = typeof s === "string" ? plain(s) : ""; return /^(JE|GG|IM)$/.test(c) ? "GB" : c; };
/** What the file says beside the hash (its masked words: maskAccount in src/payouts/routes.ts): its country, how an IBAN starts, its routing number or sort code, and whether it is filed by account number. */
function onRecord(file: OnFile): { country: string; start: string; sort: string; aba: string; key: string; byNumber: boolean } {
  let d: { country?: unknown; account?: unknown; aba?: unknown; account_key_sha256?: unknown } = {};
  try { d = JSON.parse(file.details_json || "{}") as typeof d; } catch { /* said by payeeDifferences */ }
  const words = typeof d.account === "string" ? d.account : "", start = /^IBAN ([A-Z]{2}\d{2})/.exec(words)?.[1] ?? "";
  return {
    country: land(d.country) || start.slice(0, 2) || land(/\(([A-Z]{2})\)$/.exec(words)?.[1]) || land(bic(file.bic).slice(4, 6)),
    start, sort: plain(/sort code ([\d-]{8})/.exec(words)?.[1]), aba: typeof d.aba === "string" && d.aba ? plain(d.aba) : /\bABA (\d{9})\b/.exec(words)?.[1] ?? "",
    key: typeof d.account_key_sha256 === "string" ? d.account_key_sha256 : "", byNumber: !!words && !start && /account/.test(words),
  };
}

/** What an answer that is incomplete or partly hidden still contradicts: the parts it left out are taken from the file, a hidden account is judged by what it shows. */
function contradictions(file: OnFile, at: PayeeRead): string[] {
  const seen4 = (s: string | null | undefined) => /\d{4}$/.exec(plain(s))?.[0] ?? null;
  const known = onRecord(file), hidden = { iban: maskedAccount(at.iban), number: maskedAccount(at.accountNumber) }, out: string[] = [];
  // A routing value that is there but says not of which kind is of the file's kind.
  const given = /^\d+$/.test(plain(at.routingValue)), kind = known.sort ? "sort_code" : known.aba ? "aba" : null;
  const filled: PayeeRead = {
    ...at, currency: plain(at.currency) ? at.currency : file.currency, methods: at.methods.length ? at.methods : [file.method],
    country: plain(at.country) ? at.country : known.country, bic: plain(at.bic) ? at.bic : file.bic,
    routingType: given ? at.routingType || kind : kind, routingValue: given ? at.routingValue : known.sort || known.aba || null,
  };
  if ((plain(at.iban) && !hidden.iban) || (plain(at.accountNumber) && !hidden.number && !plain(at.iban))) {
    // Beside a whole IBAN only what the answer itself gives counts: nothing of the file is put next to it.
    const beside = plain(at.iban) && !given ? { routingType: known.aba ? "aba" : null, routingValue: known.aba || null } : {};
    const n = { ...filled, ...beside, ...(hidden.number ? { accountNumber: null } : {}) };
    out.push(...payeeDifferences(file, n));
    const four = hidden.number ? seen4(at.accountNumber) : null, whole = plain(at.iban);
    if (four && !out.some((x) => x.startsWith("the account")) && !(/^(GB|IE)/.test(whole) ? whole.endsWith(four) : whole.includes(four))) out.push("the account (a second account number beside the IBAN)");
    return out;
  }
  // No whole account to compare: what is still shown, and every other part that was given.
  const ours4 = last4(file.iban_last4), number = plain(at.accountNumber), iban = plain(at.iban);
  // The last digits of an IBAN are its account number's own only where its country writes them so.
  const same4 = known.byNumber || NUMBER_ENDS_IBAN.test(known.country);
  const start = /^[A-Z]{2}\d{2}/.exec(iban)?.[0] ?? "", letters = /^[A-WYZ]{2}/.exec(iban)?.[0] ?? "", lands = [land(at.country), letters].filter(Boolean);
  const sort = given && filled.routingType === "sort_code" ? plain(at.routingValue) : "";
  // A whole number beside a hidden IBAN is compared by the hash it is filed under: one filed by number, or a British IBAN's own number once its sort code is known.
  const byHash = number && !hidden.number && (known.byNumber || (known.country === "GB" && !!known.key && !!sort));
  const keys = byHash ? [ibanSha(number), ibanSha(accountKey({ country: land(filled.country), currency: "", accountName: "", iban: "", accountNumber: number, routingType: (filled.routingType ?? "") as BankDetails["routingType"], routingValue: filled.routingValue ?? "", swiftCode: "" }))] : [];
  if (sort && known.sort && sort !== known.sort) out.push("the bank's sort code");
  const other = [
    seen4(iban) && seen4(iban) !== ours4 && (!known.byNumber || NUMBER_ENDS_IBAN.test(lands[0] ?? "")),
    same4 && seen4(number) && seen4(number) !== ours4,
    byHash && !out.length && !keys.some((k) => k === file.iban_sha256 || k === known.key),
    start && known.start && start !== known.start,
    known.country && lands.some((x) => x !== known.country),
  ];
  if (other.some(Boolean)) out.unshift("the account");
  return [...out, ...payeeDifferences(file, filled).filter((x) => !x.startsWith("the account"))];
}

/**
 * What an answer about the payee says: what differs from the file, else why nothing can be told from it, else null (the
 * same). A difference always comes first; a part that was only left out is none.
 */
export function payeeVerdict(file: OnFile, at: PayeeRead): { differs: string[] } | { unusable: string } | null {
  const unusable = payeeUnusable(at);
  if (!unusable && !payeeDifferences(file, at).length) return null;
  const differs = contradictions(file, at);
  return differs.length ? { differs } : { unusable: unusable ?? "a part of the account is missing in the answer" };
}

/** Whether a failed read looks like Airwallex being out of reach for everyone: not an answer about this one payee (it is gone, or another one came). */
function outageLike(e: unknown): boolean {
  // Nor that Airwallex was never asked: the sandbox is off for this payment (src/airwallex/routedRail.ts ActOff).
  if (e instanceof OtherPayee || (e as { code?: unknown } | null)?.code === "awx_off") return false;
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status !== "number" || status < 400 || status >= 500 || [401, 403, 408, 429].includes(status);
}

/**
 * While no supplier's account can be read: since when, and how many were tried. Two or more different payees could not
 * be read, by a failure that is not about one payee, and none was read since; null otherwise. From the audit log, so it ends with the first account that is read.
 */
export function payeesUnreadable(db: DB): { since: string; payees: number } | null {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'").get()) return null;
  const r = db.prepare(`SELECT MIN(ts) AS since, COUNT(DISTINCT json_extract(payload_json, '$.beneficiary_id')) AS payees FROM audit_log
    WHERE event = ? AND json_extract(payload_json, '$.outage') = 1 AND seq > ${LAST_READ}`).get(PAYEE_AT_BANK_EVENT, PAYEE_READ_AGAIN_EVENT, PAYEE_AT_BANK_EVENT) as { since: string | null; payees: number };
  return r.since && r.payees >= 2 ? { since: r.since, payees: r.payees } : null;
}
/** The last row that shows an account was read: read well again, or read and found to be another one. */
const LAST_READ = "(SELECT COALESCE(MAX(seq), 0) FROM audit_log WHERE event = ? OR (event = ? AND json_extract(payload_json, '$.unreadable') IS NULL))";

/** The last row of this payee that says it was read and the same. */
const LAST_SAME = "(SELECT COALESCE(MAX(seq), 0) FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.beneficiary_id') = ?)";
/** Notes that an account was read and is the one on file, if the last one, or this payee's last one, was not. */
function readAgain(db: DB, t: PaidPayee): void {
  const failed = db.prepare(`SELECT 1 FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.unreadable') = 1 AND seq > ${LAST_READ} LIMIT 1`).get(PAYEE_AT_BANK_EVENT, PAYEE_READ_AGAIN_EVENT, PAYEE_AT_BANK_EVENT);
  const its = db.prepare(`SELECT 1 FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.beneficiary_id') = ? AND seq > ${LAST_SAME} LIMIT 1`).get(PAYEE_AT_BANK_EVENT, t.beneficiary_id, PAYEE_READ_AGAIN_EVENT, t.beneficiary_id);
  if (failed || its) audit(db, "awx-executor", PAYEE_READ_AGAIN_EVENT, t.proposal_id, { proposal_id: t.proposal_id, beneficiary_id: t.beneficiary_id });
}

/** The row on file with its accounts' plain hashes; "away" while they do not open. */
function plainOnFile(db: DB, r: OnFile): OnFile | "away" {
  try {
    const d = ((): Record<string, unknown> | null => { try { return JSON.parse(r.details_json || "{}") as Record<string, unknown>; } catch { return null; } })();
    const key = d?.account_key_sha256;
    return { ...r, iban_sha256: plainAccountSha(db, r.iban_sha256), ...(typeof key === "string" ? { details_json: JSON.stringify({ ...d, account_key_sha256: plainAccountSha(db, key) }) } : {}) };
  } catch (e) { if (e instanceof DocUnopenable) return "away"; throw e; }
}

/** Why nothing may be sent to this payee now, or null: the account behind its id at Airwallex is the one on file. */
export async function payeeAtBankRefusal(db: DB, rail: PayeeReader, t: PaidPayee): Promise<string | null> {
  const row = db.prepare("SELECT * FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as OnFile | undefined;
  // Airwallex answers with an account; a converted ledger holds the mark of one, whose hash it opens here.
  const file = row && plainOnFile(db, row);
  if (file === "away") return `${PAYEE_AT_BANK}: the payee's account on file cannot be read now; nothing is sent until it can be`;
  if (!file) return `${PAYEE_AT_BANK}: the signed payee ${t.beneficiary_id} is not on file; nothing is sent`;
  const refuse = (why: string, extra: Record<string, unknown>) => {
    audit(db, "awx-executor", PAYEE_AT_BANK_EVENT, t.proposal_id, { proposal_id: t.proposal_id, request_id: t.transfer_request_id, beneficiary_id: t.beneficiary_id, account_on_file_last4: file.iban_last4, ...extra });
    return `${PAYEE_AT_BANK}: ${why}; nothing is sent, a person checks it with the supplier first`;
  };
  let at: PayeeRead;
  try {
    at = await rail.readPayee(t.beneficiary_id, t.transfer_request_id);
    if (at.id !== t.beneficiary_id) throw new OtherPayee();
  } catch (e) {
    // The error's kind only: an answer may quote bank details.
    return refuse("the payee's account could not be read at Airwallex", { unreadable: true, ...(outageLike(e) ? { outage: true } : {}), error: (e as { name?: string }).name ?? "Error" });
  }
  const says = payeeVerdict(file, at);
  if (!says) { readAgain(db, t); return null; }
  if ("unusable" in says) return refuse(`the payee's account could not be read at Airwallex (${says.unusable})`, { unreadable: true, outage: true, error: says.unusable });
  const { differs } = says;
  const theirs = last4(plain(at.iban) || plain(at.accountNumber));
  return refuse(`the payee at Airwallex is not the one on file any more: ${differs.join(", ")} (on file ending ${file.iban_last4}, at Airwallex ending ${theirs || "unknown"})`, { differs, account_at_airwallex_last4: theirs || null });
}

/**
 * Why this payment was not sent, for the bill it pays; null when no send of it was refused here. Another account found
 * once stays the reason, whatever a later read says: for this payment, and for its payee until that one is read well again.
 */
export function payeeAtBankFinding(db: DB, proposalId: string): { code: string; level: "review"; detail: string; payment?: string; differs?: true } | null {
  const mine = db.prepare("SELECT seq, payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY json_extract(payload_json, '$.differs') IS NULL, json_extract(payload_json, '$.outage') IS NOT NULL, seq DESC LIMIT 1").get(PAYEE_AT_BANK_EVENT, proposalId) as { payload_json: string } | undefined;
  if (!mine) return null;
  type Row = { beneficiary_id?: string; unreadable?: boolean; outage?: boolean; differs?: string[]; account_on_file_last4?: string; account_at_airwallex_last4?: string | null };
  let p = JSON.parse(mine.payload_json) as Row;
  if (!p.differs) {
    const other = db.prepare(`SELECT payload_json FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.beneficiary_id') = ? AND json_extract(payload_json, '$.differs') IS NOT NULL AND seq > ${LAST_SAME} ORDER BY seq DESC LIMIT 1`)
      .get(PAYEE_AT_BANK_EVENT, p.beneficiary_id ?? "", PAYEE_READ_AGAIN_EVENT, p.beneficiary_id ?? "") as { payload_json: string } | undefined;
    if (other) p = JSON.parse(other.payload_json) as Row;
  }
  const all = payeesUnreadable(db);
  if (p.outage && all) return { code: PAYEES_UNREADABLE, level: "review", payment: proposalId, detail: `none of the ${all.payees} suppliers' accounts Purser tried at Airwallex since ${all.since.slice(0, 16).replace("T", " ")} UTC could be read, so nothing was sent. Most likely something changed or broke at Airwallex; check there that nobody changed your suppliers' accounts. Once an account is read again, check this bill again: the approver then signs it anew` };
  const detail = p.unreadable
    ? `the supplier's account (ending ${p.account_on_file_last4}) could not be read at Airwallex right before ${proposalId} was sent, so nothing was sent; it is read again before any payment`
    : `right before ${proposalId} was sent, Airwallex had another account for this supplier than the one on file: ${(p.differs ?? []).join(", ")} (on file ending ${p.account_on_file_last4}, at Airwallex ending ${p.account_at_airwallex_last4 ?? "unknown"}); nothing was sent. Call the supplier on a number you already had, and find out who changed it at Airwallex`;
  return { code: PAYEE_AT_BANK, level: "review", detail, ...(p.differs ? { differs: true as const } : {}) };
}
