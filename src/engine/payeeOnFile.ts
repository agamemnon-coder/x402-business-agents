// The whole account number on file for the supplier a payment pays, shown and said beside the terms a person signs
// (24 Dec 2026; docs/accessibility.md). It is never part of what is signed: the terms hold the account's last four, and
// the supplier's row its last four and SHA-256. The number is read from where the ledger holds it whole (a new
// supplier's or a changed account's own approved request, or an invoice as read) and given only when it hashes to the
// account on file and ends as the terms say. Reads only.
import { accountMark, sameAccount } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn, type SealedColumn } from "../db/sealedColumns.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../lib/ibanSha.js";
import { accountKey, type BankDetails } from "../payouts/routes.js";

/** match: the whole number on file; differs: the supplier's account on file is not the one in the terms; none: no whole number on file. */
export type PayeeOnFile = { state: "match"; account: string } | { state: "differs" } | { state: "none" };

type Row = { beneficiary_id: string; name: string; iban_sha256: string; iban_last4: string; details_json: string | null };
const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? v as Record<string, unknown> : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const bare = (v: unknown): string => str(v).replace(/[\s-]/g, "").toUpperCase();
const parsed = (json: string | null): Record<string, unknown> => { try { return rec(JSON.parse(json ?? "{}")); } catch { return {}; } };

/**
 * The whole number of the account on file, or null: one that does not hash to it is never given. An IBAN hashes to
 * itself, so wherever it is read it is that IBAN. The hash of an account written in other ways (a US number with or
 * without its leading zeros, a UK one as an IBAN or as a sort code and number: accountKey) stands for all of them: then
 * only the request that made the record on file says how it is written, as the audit log names it.
 */
function wholeNumber(db: DB, b: Row): string | null {
  const itself = (number: string) => (number && sameAccount(db, ibanSha(number), b.iban_sha256) ? number : null);
  const made = db.prepare("SELECT event, subject FROM audit_log WHERE event IN ('payee.added', 'payee.changed') AND json_extract(payload_json, '$.beneficiary_id') = ? ORDER BY seq DESC LIMIT 1").get(b.beneficiary_id) as { event: string; subject: string | null } | undefined;
  const add = made?.event === "payee.added" ? db.prepare("SELECT add_id, details_json FROM payee_adds WHERE add_id = ? AND vendor = ? AND status = 'APPLIED'").get(made.subject, b.name) as { add_id: string; details_json: string | null } | undefined : undefined;
  if (add?.details_json) {
    const d = parsed(openColumn(db, "payee_adds.details_json", add.add_id, add.details_json)) as Partial<BankDetails> as BankDetails;
    let key = ""; try { key = accountKey(d); } catch { /* unreadable details prove nothing */ }
    if (key && sameAccount(db, ibanSha(key), b.iban_sha256)) return bare(d.iban) || bare(d.accountNumber) || null;
  }
  for (const a of db.prepare("SELECT 'payee_adds.iban' AS of, add_id AS id, iban FROM payee_adds WHERE vendor = ? AND status = 'APPLIED' UNION ALL SELECT 'payee_changes.new_iban', change_id, new_iban FROM payee_changes WHERE vendor = ? AND status = 'APPLIED'").all(b.name, b.name) as { of: SealedColumn; id: string; iban: string }[]) {
    const hit = itself(bare(openColumn(db, a.of, a.id, a.iban)));
    if (hit) return hit;
  }
  for (const i of db.prepare("SELECT invoice_no, extracted_json FROM invoices WHERE iban_sha256 = ? ORDER BY rowid DESC LIMIT 5").all(accountMark(db, b.iban_sha256)) as { invoice_no: string; extracted_json: string | null }[]) {
    const hit = itself(bare(parsed(i.extracted_json === null ? null : openColumn(db, "invoices.extracted_json", i.invoice_no, i.extracted_json)).iban));
    if (hit) return hit;
  }
  return null;
}

/** Where the ledger keeps accounts encrypted and one does not open now, no whole number is shown. */
function one(db: DB, t: Record<string, unknown>): PayeeOnFile | null {
  try { return asked(db, t); } catch (e) { if (e instanceof DocUnopenable) return { state: "none" }; throw e; }
}

function asked(db: DB, t: Record<string, unknown>): PayeeOnFile | null {
  const payee = t.kind === "bank_file_payment" ? rec(t.creditor) : t;
  const id = str(payee.beneficiary_id), name = (str(payee.beneficiary_name) || str(payee.name)).trim();
  // An account without an IBAN is signed as "account …6789, ABA 021000021 (US)" (src/payouts/routes.ts maskAccount).
  // A US number may have one to four digits: then those are the whole number.
  const signedAs = str(payee.account), ends = /…([0-9A-Za-z]{1,4})(?![0-9A-Za-z])/.exec(signedAs)?.[1] ?? str(payee.iban_last4);
  if (!id || !ends) return null;
  const rows = db.prepare("SELECT beneficiary_id, name, iban_sha256, iban_last4, details_json FROM beneficiaries WHERE status = 'ACTIVE' AND (beneficiary_id = ? OR name = ?)").all(id, name) as Row[];
  if (!rows.length) return { state: "none" };
  const signed = rows.find((r) => r.beneficiary_id === id);
  if (!signed) return { state: "differs" };
  // What else the terms sign of the account: its bank beside the last four, or (a bank file) its hash.
  const now = str(parsed(signed.details_json).account), hash = str(payee.iban_sha256);
  if ((signedAs && now ? now !== signedAs : signed.iban_last4 !== ends) || (hash && !sameAccount(db, hash, signed.iban_sha256))) return { state: "differs" };
  const account = wholeNumber(db, signed);
  return account && (ends.length < 4 ? account === ends : account.endsWith(ends)) ? { state: "match", account } : { state: "none" };
}

/** One answer for each payment in the terms (a batch: each line, in order); empty when they pay no supplier on file. */
export function payeeOnFile(db: DB, terms: Record<string, unknown>): PayeeOnFile[] {
  if (terms.kind === "payment_batch") return (Array.isArray(terms.lines) ? terms.lines : []).map((l) => one(db, rec(rec(l).terms)) ?? { state: "none" });
  const o = one(db, terms);
  return o ? [o] : [];
}
