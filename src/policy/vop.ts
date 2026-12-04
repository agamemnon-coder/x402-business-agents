// Verification of Payee (docs/security/fraud-defense.md, "2. Verification of Payee"). Before the first payment to an
// account, or the first after the account changed, the payee's bank is asked whether the name we would pay is the name
// on the account. The outcomes follow the EPC Verification Of Payee Scheme Rulebook (EPC218-23; read in version 2.0,
// issued 27 November 2026, effective 28 November 2027, section 1 "Step 3" to "Step 5"): a Match, a Close Match (the
// responding PSP "shall provide ... the name of the Payment Counterparty associated with the ... Payment Account"), a
// No Match, and "Verification check not possible". What this does with each:
//
//   match          nothing: the rules that were there before decide, as they did
//   close_match    held for the CFO, with the name the bank returned shown beside the name on the invoice
//   no_match       held for the CFO
//   not_possible   held for the CFO when payee.vop_not_possible is "hold" (the default once VoP is on)
//   no check       held for the CFO: with VoP on, a first payment with no answer on record is never paid alone
//
// "Held" means never approved by code alone (approveWithinLimit, src/policy/approvals.ts): the CFO sees why and decides
// with the passkey, as for any payment above the limit. A match approves nothing; no answer ever lets anything through
// that did not pass before. payee.vop is off by default; turning it off again loosens (src/policy/fraudDefenseRule.ts).
//
// Which provider answers is behind VopProvider; no real one is connected (the test fake is test/fakes/vop.ts). The
// signed payee check of terms v2 (src/policy/payeeCheck.ts) and Airwallex's verify_account before a payee is proposed
// (src/airwallex/payeeName.ts) stay as they are: this adds a check at the payment, where the account is paid.

import { createHash } from "node:crypto";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import type { NameCheck } from "../airwallex/payeeName.js";
import { VOP_KEY, VOP_NOT_POSSIBLE_KEY } from "./fraudDefenseRule.js";
import { payeeCheckMaxAgeHours } from "./payeeCheck.js";
import { paymentOf } from "./paymentOf.js";
import { paidBefore } from "./secondKey.js";

export { VOP_KEY, VOP_NOT_POSSIBLE_KEY };
export const VOP_HELD = "payment.vop_held";
/** The four outcomes of the EPC scheme, as Purser names them. */
export const VOP_RESULTS = ["match", "close_match", "no_match", "not_possible"] as const;
export type VopResult = (typeof VOP_RESULTS)[number];

export interface VopRequest { name: string; iban: string; bic: string | null }
export interface VopAnswer { result: VopResult; matchedName: string | null; reason: string | null; providerRef: string }

/** A Verification of Payee provider: a bank, a payment institution or a scheme hub that answers in the EPC's four outcomes. */
export interface VopProvider {
  /** A short name for the record ("airwallex", "fake"). */
  readonly id: string;
  verify(r: VopRequest): Promise<unknown>;
}

/**
 * The answer as Purser accepts it: whatever the provider sent is data, parsed here. A close match must carry the name
 * the bank returned (the rulebook's Step 3); a name on any other outcome is dropped.
 */
export const VopAnswerSchema = z.object({
  result: z.enum(VOP_RESULTS),
  matchedName: z.string().trim().min(1).max(140).nullable().default(null),
  reason: z.string().trim().regex(/^[A-Z0-9_]{2,40}$/).nullable().default(null),
  providerRef: z.string().trim().regex(/^[A-Za-z0-9._:-]{1,80}$/),
}).transform((a) => ({ ...a, matchedName: a.result === "close_match" ? a.matchedName : null }))
  .refine((a) => a.result !== "close_match" || a.matchedName !== null, { message: "a close match carries the name the payee's bank holds" });

export const VOP_TABLES = `
CREATE TABLE IF NOT EXISTS vop_checks (
  check_id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  account_sha256 TEXT NOT NULL,
  account_last4 TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('match', 'close_match', 'no_match', 'not_possible')),
  matched_name TEXT,
  reason TEXT,
  provider TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  checked_by TEXT NOT NULL,
  checked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS vop_checks_account ON vop_checks (vendor, account_sha256, checked_at);`;
export function ensureVopTables(db: DB): void { db.exec(VOP_TABLES); }

export interface VopCheckRow { check_id: string; vendor: string; account_sha256: string; account_last4: string; result: VopResult; matched_name: string | null; reason: string | null; provider: string; provider_ref: string; checked_by: string; checked_at: string }

const setting = (db: DB, key: string): string => {
  try { return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? ""; } catch { return ""; }
};
export const vopOn = (db: DB): boolean => setting(db, VOP_KEY) === "on";
/** "allow" only when the CFO chose it; anything else, unset included, holds. */
const holdNotPossible = (db: DB): boolean => setting(db, VOP_NOT_POSSIBLE_KEY) !== "allow";
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;

/**
 * Asks the provider about this payee's name and account and records the answer. When a beneficiary is named, the IBAN
 * must be the one Purser holds for it (by its SHA-256): a check of another account never stands for this one.
 */
export async function runVop(db: DB, provider: VopProvider, a: { vendor: string; iban: string; bic?: string | null; beneficiaryId?: string }, by: Actor, now = new Date()): Promise<VopCheckRow> {
  ensureVopTables(db);
  const iban = a.iban.replace(/\s+/g, "").toUpperCase();
  if (!IBAN.test(iban)) throw new Error("not an IBAN; nothing was asked");
  if (a.beneficiaryId) {
    const b = db.prepare("SELECT name, iban_sha256 FROM beneficiaries WHERE beneficiary_id = ?").get(a.beneficiaryId) as { name: string; iban_sha256: string } | undefined;
    if (!b || b.name !== a.vendor || b.iban_sha256 !== ibanSha(iban)) throw new Error(`the account asked about is not ${a.vendor}'s beneficiary ${a.beneficiaryId} on file; nothing was asked`);
  }
  const raw = await provider.verify({ name: a.vendor, iban, bic: a.bic ?? null });
  const parsed = VopAnswerSchema.safeParse(raw);
  // An answer Purser cannot read is recorded as "not possible": it never counts as a match.
  const ans: VopAnswer = parsed.success ? parsed.data : { result: "not_possible", matchedName: null, reason: "UNREADABLE_ANSWER", providerRef: "unreadable" };
  const n = (db.prepare("SELECT COUNT(*) AS n FROM vop_checks").get() as { n: number }).n;
  const row: VopCheckRow = { check_id: `V-${String(n + 1).padStart(4, "0")}`, vendor: a.vendor, account_sha256: ibanSha(iban), account_last4: iban.slice(-4), result: ans.result, matched_name: ans.matchedName, reason: ans.reason, provider: provider.id.slice(0, 40), provider_ref: ans.providerRef, checked_by: String(by), checked_at: now.toISOString() };
  db.transaction(() => {
    db.prepare("INSERT INTO vop_checks (check_id, vendor, account_sha256, account_last4, result, matched_name, reason, provider, provider_ref, checked_by, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(row.check_id, row.vendor, row.account_sha256, row.account_last4, row.result, row.matched_name, row.reason, row.provider, row.provider_ref, row.checked_by, row.checked_at);
    audit(db, by, "vop.checked", row.check_id, { vendor: row.vendor, account_last4: row.account_last4, result: row.result, matched_name: row.matched_name, reason: row.reason, provider: row.provider, provider_ref: row.provider_ref }, now);
  }).immediate();
  return row;
}

/**
 * Airwallex's account verification (src/airwallex/payeeName.ts, POST /beneficiaries/verify_account) read as the EPC
 * outcomes, for when a company wires it in: FULL_MATCH a match, PARTIAL_MATCH a close match with the name returned,
 * NOT_MATCHED or an account that does not exist a no match, anything else not possible. Nothing calls this yet.
 */
export function vopFromAirwallex(c: NameCheck, ref: string): VopAnswer {
  const providerRef = /^[A-Za-z0-9._:-]{1,80}$/.test(ref) ? ref : createHash("sha256").update(ref).digest("hex").slice(0, 32);
  if (c.code === "VERIFIED" && c.match === "FULL_MATCH") return { result: "match", matchedName: null, reason: null, providerRef };
  if (c.code === "VERIFIED" && c.match === "PARTIAL_MATCH" && c.resolvedName) return { result: "close_match", matchedName: c.resolvedName, reason: null, providerRef };
  if ((c.code === "VERIFIED" && c.match === "NOT_MATCHED") || c.code === "INVALID") return { result: "no_match", matchedName: null, reason: c.code === "INVALID" ? "ACCOUNT_INVALID" : null, providerRef };
  return { result: "not_possible", matchedName: null, reason: /^[A-Z0-9_]{2,40}$/.test(c.code) ? c.code : null, providerRef };
}

/** When the account a beneficiary is became the payee's (a payee change or a new payee), or null for an older one. */
function changedAt(db: DB, beneficiaryId: string): string | null {
  try {
    return (db.prepare("SELECT started_at FROM payee_cooling WHERE beneficiary_id = ?").get(beneficiaryId) as { started_at: string } | undefined)?.started_at ?? null;
  } catch { return null; }
}

/** Whether a payment to this beneficiary was executed (approved) after `since` (any time when null). */
function paidSince(db: DB, beneficiaryId: string, since: string | null): boolean {
  return paidBefore(db).some((x) => x.beneficiary_id === beneficiaryId && (since === null || x.first_at >= since));
}

/**
 * Why this payment is held for the CFO under Verification of Payee, in words (the returned name shown), or null. Asked
 * by approveWithinLimit; off unless payee.vop is "on".
 */
export function vopHold(db: DB, p: { kind: string; terms_json: string }, now = new Date()): string | null {
  if (!vopOn(db)) return null;
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return "Verification of Payee: the terms cannot be read, so the CFO signs it"; }
  const pay = paymentOf(String(t.kind ?? p.kind), t);
  if (!pay) return null;
  const who = String(pay.beneficiary_name ?? pay.vendor ?? "the payee");
  const ben = pay.beneficiary_id ? (db.prepare("SELECT name, iban_sha256, iban_last4 FROM beneficiaries WHERE beneficiary_id = ?").get(pay.beneficiary_id) as { name: string; iban_sha256: string; iban_last4: string } | undefined) : undefined;
  if (!ben || !pay.beneficiary_id) return `Verification of Payee: the payment names no account on file for ${who}, so it cannot be checked; the CFO signs it`;
  const since = changedAt(db, pay.beneficiary_id);
  // Neither a first payment to the account nor the first after its change: VoP has nothing to add.
  if (paidSince(db, pay.beneficiary_id, since)) return null;
  ensureVopTables(db);
  const maxAge = payeeCheckMaxAgeHours(db) * 3_600_000;
  const last = db.prepare("SELECT * FROM vop_checks WHERE vendor = ? AND account_sha256 = ? ORDER BY checked_at DESC, check_id DESC LIMIT 1").get(ben.name, ben.iban_sha256) as VopCheckRow | undefined;
  const first = since ? "the first payment since the account changed" : "the first payment to this account";
  if (!last || (since && last.checked_at < since) || now.getTime() - Date.parse(last.checked_at) > maxAge) return `Verification of Payee: ${first} (…${ben.iban_last4}) has no current answer from the payee's bank on record, so the CFO signs it`;
  if (last.result === "match") return null;
  if (last.result === "close_match") return `Verification of Payee: close match (${last.check_id}): the payee's bank holds …${ben.iban_last4} as "${last.matched_name}", not "${ben.name}"; the CFO decides`;
  if (last.result === "no_match") return `Verification of Payee: no match (${last.check_id}): the payee's bank says …${ben.iban_last4} is not "${ben.name}"'s; the CFO decides`;
  return holdNotPossible(db) ? `Verification of Payee: verification check not possible (${last.check_id}${last.reason ? `, ${last.reason}` : ""}) for …${ben.iban_last4}; the policy holds it for the CFO` : null;
}
