// Whom a payment's terms pay, by name and by account: one reading for the sanctions screening
// (src/compliance/sanctions/gate.ts) and Sentinel Guard's frozen payees (./guardHold.ts), whatever the kind of payment:
// one invoice, a file for the company's own bank, or a batch with every one of its lines.
import { accountMark } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../lib/ibanSha.js";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, 300) : null);
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});

/** The beneficiary on file these terms name, or null (also in a ledger without beneficiaries). */
function onFile(db: DB, t: Rec): { name: string | null; iban_sha256: string | null } | null {
  const id = str(t.beneficiary_id) ?? str(rec(t.creditor).beneficiary_id);
  if (!id) return null;
  try { return (db.prepare("SELECT name, iban_sha256 FROM beneficiaries WHERE beneficiary_id = ?").get(id) as { name: string | null; iban_sha256: string | null } | undefined) ?? null; } catch { return null; }
}

/** Reads one payment's terms and, for a batch, each of its lines'. A policy change pays nobody. */
function each(terms: unknown, read: (t: Rec) => (string | null)[], depth = 0): string[] {
  const t = rec(terms);
  if (depth > 2 || t.kind === "policy_change") return [];
  const out = read(t).filter((v): v is string => v !== null);
  if (Array.isArray(t.lines)) for (const l of t.lines) out.push(...each(rec(l).terms, read, depth + 1));
  return [...new Set(out)];
}

/**
 * The payee names a payment's terms carry (and a batch's lines), with the beneficiary's account holder name on file. An
 * agent's purchase names its merchant as { name, url, country } (src/airi/purchase.ts, src/icc/purchase.ts), an open
 * banking payment its creditor_name (src/openBanking/pis.ts).
 */
export function payeeNamesOf(db: DB, terms: unknown): string[] {
  return each(terms, (t) => [
    ...[t.vendor, t.beneficiary_name, t.payee, t.merchant, rec(t.merchant).name, t.supplier_name, t.creditor_name, rec(t.creditor).name].map(str).filter((n) => n !== null && !/^0x[0-9a-fA-F]{40}$/.test(n)),
    str(onFile(db, t)?.name),
  ]);
}

/** The accounts a payment's terms pay (SHA-256 of each): the one in the terms, and the one on file for its beneficiary. */
export function payeeAccountsOf(db: DB, terms: unknown): string[] {
  // As the ledger writes an account (src/db/accountMark.ts); where that cannot be made it throws: no payee here reads as not frozen.
  return each(terms, (t) => [str(t.iban_sha256), str(rec(t.creditor).iban_sha256), str(onFile(db, t)?.iban_sha256), typeof t.creditor_iban === "string" ? ibanSha(t.creditor_iban) : null].map((v) => (v === null ? null : accountMark(db, v))));
}

/** The addresses a payment names as its payee (an Alta payment's). */
export function payeeAddressesIn(terms: unknown): string[] {
  return each(terms, (t) => [t.to, t.payee, t.pay_to].map(str).filter((a) => a !== null && /^0x[0-9a-fA-F]{40}$/.test(a)));
}
