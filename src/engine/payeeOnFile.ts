// The whole account number on file for the supplier a payment pays, shown and said beside the terms a person signs
// (24 Dec 2026; docs/accessibility.md). It is never part of what is signed: the terms hold the account's last four, and
// the supplier's row its last four and SHA-256. The number is read from where the ledger holds it whole (a new
// supplier's or a changed account's own approved request, or an invoice as read) and given only when it hashes to the
// account on file and ends as the terms say. Reads only.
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

/** The whole number whose hash is the account on file, or null: one that does not hash to it is never given. */
function wholeNumber(db: DB, b: Row): string | null {
  const proven = (number: string, key = number) => (number && (ibanSha(number) === b.iban_sha256 || ibanSha(key) === b.iban_sha256) ? number : null);
  for (const a of db.prepare("SELECT iban, details_json FROM payee_adds WHERE vendor = ? AND status = 'APPLIED'").all(b.name) as { iban: string; details_json: string | null }[]) {
    const d = parsed(a.details_json) as Partial<BankDetails>;
    const n = bare(a.iban) || bare(d.iban) || bare(d.accountNumber);
    let key = n;
    if (a.details_json) try { key = accountKey(d as BankDetails); } catch { /* unreadable details: the number's own hash decides */ }
    const hit = proven(n, key);
    if (hit) return hit;
  }
  for (const c of db.prepare("SELECT new_iban FROM payee_changes WHERE vendor = ? AND status = 'APPLIED'").all(b.name) as { new_iban: string }[]) {
    const hit = proven(bare(c.new_iban));
    if (hit) return hit;
  }
  for (const i of db.prepare("SELECT extracted_json FROM invoices WHERE iban_sha256 = ? ORDER BY rowid DESC LIMIT 5").all(b.iban_sha256) as { extracted_json: string | null }[]) {
    const hit = proven(bare(parsed(i.extracted_json).iban));
    if (hit) return hit;
  }
  return null;
}

function one(db: DB, t: Record<string, unknown>): PayeeOnFile | null {
  const payee = t.kind === "bank_file_payment" ? rec(t.creditor) : t;
  const id = str(payee.beneficiary_id), name = (str(payee.beneficiary_name) || str(payee.name)).trim();
  // An account without an IBAN is signed as "account …6789, ABA 021000021 (US)" (src/payouts/routes.ts maskAccount).
  const signedAs = str(payee.account), last4 = str(payee.iban_last4) || (/…([0-9A-Za-z]{4})(?![0-9A-Za-z])/.exec(signedAs)?.[1] ?? "");
  if (!id || !last4) return null;
  const rows = db.prepare("SELECT beneficiary_id, name, iban_sha256, iban_last4, details_json FROM beneficiaries WHERE status = 'ACTIVE' AND (beneficiary_id = ? OR name = ?)").all(id, name) as Row[];
  if (!rows.length) return { state: "none" };
  const signed = rows.find((r) => r.beneficiary_id === id);
  if (!signed || signed.iban_last4 !== last4) return { state: "differs" };
  // What else the terms sign of the account: its bank beside the last four, or (a bank file) its hash.
  const now = str(parsed(signed.details_json).account), hash = str(payee.iban_sha256);
  if ((signedAs && now && now !== signedAs) || (hash && hash !== signed.iban_sha256)) return { state: "differs" };
  const account = wholeNumber(db, signed);
  return account?.endsWith(last4) ? { state: "match", account } : { state: "none" };
}

/** One answer for each payment in the terms (a batch: each line, in order); empty when they pay no supplier on file. */
export function payeeOnFile(db: DB, terms: Record<string, unknown>): PayeeOnFile[] {
  if (terms.kind === "payment_batch") return (Array.isArray(terms.lines) ? terms.lines : []).map((l) => one(db, rec(rec(l).terms)) ?? { state: "none" });
  const o = one(db, terms);
  return o ? [o] : [];
}
