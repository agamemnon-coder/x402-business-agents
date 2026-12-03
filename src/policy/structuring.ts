// Structuring (salami) detection over a company's ledger: what src/policy/structuringCore.ts's pure rule is fed, read from
// the proposals, approvals and payees on file, and the CFO's window. Asked by approveWithinLimit (src/policy/approvals.ts),
// the one place code approves a payment without a person, on the runner and in Purser Cloud's engine alike (each over its
// own company's ledger: one Durable Object, one SQLite, per company, so another company's payments are never read).
//
// CFO policy: ap.structuring_hours, the window in hours (24, 48, 72, 168, 336 or 720; default 72). A shorter window
// loosens (src/policy/loosens.ts), so the phone may only lengthen it; shortening it is a change the CFO signs.

import { sha256Hex } from "../lib/terms.js";
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { accountKey, type BankDetails } from "../payouts/routes.js";
import { policyValue } from "./rules.js";
import type { PaymentTerms } from "./secondKey.js";
import { SCOPE_WORDS, structuringFinding, type PayeeProfile, type StructuringScope, type WindowPayment } from "./structuringCore.js";
import { STRUCTURING_HOURS_CHOICES, STRUCTURING_HOURS_DEFAULT, STRUCTURING_KEY } from "./structuringRule.js";
import { plainCents } from "./withinLimit.js";

/** The audit row of a payment the structuring check sent to the CFO. */
export const STRUCTURING_HELD = "payment.structuring_held";

const HOUR = 3_600_000;
const sha = (s: string) => sha256Hex(s.replace(/\s+/g, "").toUpperCase());

/** The CFO's window in hours: a choice the policy allows, else the default (an unreadable value never shortens it). */
export function structuringHours(db: DB): number {
  const v = policyValue(db, STRUCTURING_KEY);
  return Number(STRUCTURING_HOURS_CHOICES.includes(v) ? v : STRUCTURING_HOURS_DEFAULT);
}

/**
 * How many characters of an IBAN name its bank and branch (the country, the check digits, then the national bank and
 * branch codes, ISO 13616 national formats). A country not listed: the first four characters of its BBAN, at least the
 * bank in every format, wider than a branch (it clusters more, which only sends more payments to the CFO).
 */
const IBAN_BANK_BRANCH: Record<string, number> = {
  AT: 9, BE: 7, CH: 9, DE: 12, DK: 8, ES: 12, FI: 7, FR: 14, GB: 14, IE: 14, IT: 15, LU: 7, NL: 8, NO: 8, PL: 12, PT: 12, SE: 7,
};

/** The bank and branch of an account key (src/payouts/routes.ts accountKey) or of bank details, or null. */
export function bankBranchOf(a: string | Partial<BankDetails>): string | null {
  if (typeof a !== "string") {
    if (a.iban) return bankBranchOf(a.iban);
    if (a.routingType && a.routingValue) return `${(a.country ?? "").toUpperCase()}:${a.routingType.toUpperCase()}:${a.routingValue.replace(/[\s-]/g, "")}`;
    return null;
  }
  const k = a.replace(/[\s-]/g, "").toUpperCase();
  // accountKey's UK form, GB:<sort code>:<account>: the sort code is the bank and branch.
  const uk = /^([A-Z]{2}):(\d{6}):/.exec(k);
  if (uk) return `${uk[1]}:SORT:${uk[2]}`;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(k)) return null;
  const cc = k.slice(0, 2);
  // A UK IBAN's sort code, written the same way as accountKey's, so either form of one account clusters together.
  if (cc === "GB" && k.length === 22) return `GB:SORT:${k.slice(8, 14)}`;
  const n = IBAN_BANK_BRANCH[cc] ?? 8;
  return `${cc}:${k.slice(4, n)}`;
}

interface Beneficiary { beneficiary_id: string; name: string; iban_sha256: string; details_json: string | null }

/** Who a payment's terms pay, as the pure rule clusters payees; read from the payees on file. */
export function payeeProfile(db: DB, t: PaymentTerms, cache = new Map<string, PayeeProfile>()): PayeeProfile {
  // As samePayee: terms that name neither a beneficiary nor a supplier are no one's payment, and match no other.
  const payee = t.beneficiary_id ? `ben:${t.beneficiary_id}` : t.vendor ? `vendor:${t.vendor}` : null;
  const key = payee ?? "";
  const known = payee ? cache.get(key) : undefined;
  if (known) return known;
  const out: PayeeProfile = { payee, accountSha256: null, bankBranch: null, addedAt: null };
  try {
    const b = t.beneficiary_id ? db.prepare("SELECT beneficiary_id, name, iban_sha256, details_json FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as Beneficiary | undefined : undefined;
    if (b) {
      let details: { account_key_sha256?: unknown; aba?: unknown; country?: unknown } = {};
      try { details = b.details_json ? JSON.parse(b.details_json) as typeof details : {}; } catch { details = {}; }
      out.accountSha256 = typeof details.account_key_sha256 === "string" ? details.account_key_sha256 : b.iban_sha256;
      out.bankBranch = bankBranchOfPayee(db, b, out.accountSha256) ?? (typeof details.aba === "string" ? `${String(details.country ?? "US")}:ABA:${details.aba}` : null);
      const added = db.prepare("SELECT ts FROM audit_log WHERE event IN ('payee.added', 'payee.changed') AND json_extract(payload_json, '$.beneficiary_id') = ? ORDER BY seq DESC LIMIT 1").get(b.beneficiary_id) as { ts: string } | undefined;
      const at = added ? Date.parse(added.ts) : NaN;
      out.addedAt = Number.isFinite(at) ? at : null;
    }
  } catch { /* a ledger without the payee tables: the payee is its own cluster */ }
  if (payee) cache.set(key, out);
  return out;
}

/**
 * The bank and branch of a payee's account: the full account is kept only in the request that added it (payee_adds) or
 * changed it (payee_changes), so it is read there, and used only when it hashes to the account on file.
 */
function bankBranchOfPayee(db: DB, b: Beneficiary, accountSha256: string): string | null {
  const adds = db.prepare("SELECT iban, details_json FROM payee_adds WHERE vendor = ? AND status = 'APPLIED' ORDER BY created_at DESC").all(b.name.trim()) as { iban: string; details_json: string | null }[];
  for (const a of adds) {
    let bank: Partial<BankDetails>;
    try { bank = a.details_json ? JSON.parse(a.details_json) as Partial<BankDetails> : {}; } catch { bank = {}; }
    const details: BankDetails = { country: bank.country ?? a.iban.slice(0, 2), currency: bank.currency ?? "EUR", accountName: bank.accountName ?? b.name, ...(bank.iban || a.iban ? { iban: bank.iban || a.iban } : {}), ...(bank.accountNumber ? { accountNumber: bank.accountNumber } : {}), ...(bank.routingType ? { routingType: bank.routingType } : {}), ...(bank.routingValue ? { routingValue: bank.routingValue } : {}) };
    let k: string;
    try { k = accountKey(details); } catch { continue; }
    if (sha(k) === accountSha256 || (details.iban && sha(details.iban) === accountSha256)) return bankBranchOf(details);
  }
  const changes = db.prepare("SELECT new_iban FROM payee_changes WHERE vendor = ? AND status = 'APPLIED' ORDER BY created_at DESC").all(b.name.trim()) as { new_iban: string }[];
  for (const c of changes) if (sha(c.new_iban) === accountSha256) return bankBranchOf(c.new_iban);
  return null;
}

/**
 * Every payment approved (by code or by a person) within the window before `now`, in the currency, each read as whom it
 * pays and when it was approved; this payment aside. A payment approved that may still move money counts: approved,
 * executing, executed or failed (a failed payout can be replaced under the same approval).
 */
export function approvedInWindow(db: DB, self: string, currency: string, windowMs: number, now: Date): WindowPayment[] {
  const rows = db.prepare(`SELECT p.terms_json, MIN(a.created_at) AS at FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id AND a.decision = 'APPROVED'
    WHERE a.created_at > ? AND a.created_at <= ? AND p.proposal_id != ?
      AND p.kind IN ('invoice_payment', 'supplier_payment') AND p.status IN ('APPROVED', 'EXECUTING', 'EXECUTED', 'FAILED')
    GROUP BY p.proposal_id`).all(new Date(now.getTime() - windowMs).toISOString(), now.toISOString(), self) as { terms_json: string; at: string }[];
  const cache = new Map<string, PayeeProfile>();
  const out: WindowPayment[] = [];
  for (const r of rows) {
    let t: PaymentTerms;
    try { t = JSON.parse(r.terms_json) as PaymentTerms; } catch { continue; }
    const c = typeof t.amount === "string" ? plainCents(t.amount) : null;
    if (t.currency !== currency || c === null) continue;
    out.push({ ...payeeProfile(db, t, cache), cents: c, at: Date.parse(r.at) });
  }
  return out;
}

/**
 * Why this payment, within the limit to pay alone, still goes to the CFO as part of a structured whole; null when it
 * does not. `amount` is in the limit's currency (approveWithinLimit has checked that already).
 */
export function structuringRefusal(db: DB, a: { proposalId: string; terms: PaymentTerms; amount: string; limit: { currency: string; amount: string } }, now: Date): { scope: StructuringScope; reason: string } | null {
  const hours = structuringHours(db);
  const windowMs = hours * HOUR;
  const limitCents = plainCents(a.limit.amount);
  const c = plainCents(a.amount);
  if (limitCents === null || c === null) return null;
  const f = structuringFinding({
    payment: { ...payeeProfile(db, a.terms), cents: c },
    history: approvedInWindow(db, a.proposalId, a.limit.currency, windowMs, now),
    limitCents, now: now.getTime(), windowMs,
  });
  if (!f) return null;
  const cur = a.limit.currency;
  return {
    scope: f.scope,
    reason: `structuring: ${f.count} payment${f.count === 1 ? "" : "s"} each within the limit ${SCOPE_WORDS[f.scope]} in the last ${hours} hours (${cur} ${fromCents(f.windowCents)}), with this one ${cur} ${fromCents(f.totalCents)}, above the ${cur} ${fromCents(f.limitCents)} the agent may pay alone: the CFO signs it`,
  };
}
