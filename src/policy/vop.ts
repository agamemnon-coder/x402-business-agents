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
//   not_possible   the bank's own "cannot verify" (CANNOT_VERIFY): held for the CFO when payee.vop_not_possible is
//                  "hold" (the default once VoP is on); any other reason (another kind of holder, no name result, an
//                  unknown or unreadable answer) held whatever it says; the bank not asked (a stand-in, or
//                  EXTERNAL_SERVICE_UNAVAILABLE) is no answer, held and asked again
//   no check       held for the CFO: with VoP on, a first payment with no answer on record is never paid alone
//
// "Held" means never approved by code alone (approveWithinLimit, src/policy/approvals.ts): the CFO sees why and decides
// with the passkey, as for any payment above the limit. A match approves nothing; no answer ever lets anything through
// that did not pass before. payee.vop is off by default; turning it off again loosens (src/policy/fraudDefenseRule.ts).
//
// Round 7 (21 Dec): the payables flow asks before code decides (vopBeforePaying, from src/ap/pay.ts), and with payee.vop
// on the execution guard refuses any payment, signed or not, to an account whose latest answer is a no match
// (vopRefusal). Which provider answers is behind VopProvider: vopProviderFromNames reads Airwallex's account
// verification as the EPC outcomes; no live answer has been seen (the test fake is test/fakes/vop.ts). The
// signed payee check of terms v2 (src/policy/payeeCheck.ts) and Airwallex's verify_account before a payee is proposed
// (src/airwallex/payeeName.ts) stay as they are: this adds a check at the payment, where the account is paid.

import { accountMark, sameAccount, storeAccount } from "../db/accountMark.js";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import type { NameCheck, PayeeNameVerifier } from "../airwallex/payeeName.js";
import type { PayeeCheck } from "../lib/terms.js";
import { BATCH_KIND } from "./batchLines.js";
import { VOP_KEY, VOP_NOT_POSSIBLE_KEY } from "./fraudDefenseRule.js";
import { payeeCheckMaxAgeHours } from "./payeeCheck.js";
import { paymentOf, PAYMENT_KINDS } from "./paymentOf.js";
import { paidBefore } from "./secondKey.js";

export { VOP_KEY, VOP_NOT_POSSIBLE_KEY };
export const VOP_HELD = "payment.vop_held";
/** The execution guard's refusal: a no match on record for the account the terms pay (vopRefusal). */
export const VOP_REFUSED = "Verification of Payee";
/** What a no match means next, said wherever it holds or refuses: a signature does not pay it. */
const NO_MATCH_NEXT = `a signature will not pay it while this answer stands (the execution guard refuses it); a person asks the payee's bank again (the payables page's "ask the bank again", or npm run payables -- ask-bank) once the supplier has corrected its name or account, or the CFO turns Verification of Payee off in the policy with the passkey`;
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
/**
 * The one "not possible" that payee.vop_not_possible "allow" lets through (seventh review, item 1): the payee's bank's
 * own answer that it cannot verify the name (Airwallex's CANNOT_VERIFY; the EPC scheme's "verification check not
 * possible"). Every other not possible (an answer for another kind of holder, no name result, a partial match with no
 * name, an unknown or unreadable answer) holds for the CFO whatever the policy says.
 */
export const CANNOT_VERIFY = "CANNOT_VERIFY";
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
    if (!b || b.name !== a.vendor || !sameAccount(db, b.iban_sha256, ibanSha(iban))) throw new Error(`the account asked about is not ${a.vendor}'s beneficiary ${a.beneficiaryId} on file; nothing was asked`);
  }
  const raw = await provider.verify({ name: a.vendor, iban, bic: a.bic ?? null });
  const parsed = VopAnswerSchema.safeParse(raw);
  // An answer Purser cannot read is recorded as "not possible": it never counts as a match.
  const ans: VopAnswer = parsed.success ? parsed.data : { result: "not_possible", matchedName: null, reason: "UNREADABLE_ANSWER", providerRef: "unreadable" };
  const n = (db.prepare("SELECT COUNT(*) AS n FROM vop_checks").get() as { n: number }).n;
  const row: VopCheckRow = { check_id: `V-${String(n + 1).padStart(4, "0")}`, vendor: a.vendor, account_sha256: accountMark(db, ibanSha(iban)), account_last4: iban.slice(-4), result: ans.result, matched_name: ans.matchedName, reason: ans.reason, provider: provider.id.slice(0, 40), provider_ref: ans.providerRef, checked_by: String(by), checked_at: now.toISOString() };
  db.transaction(() => {
    storeAccount(db, ibanSha(iban));
    db.prepare("INSERT INTO vop_checks (check_id, vendor, account_sha256, account_last4, result, matched_name, reason, provider, provider_ref, checked_by, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(row.check_id, row.vendor, row.account_sha256, row.account_last4, row.result, row.matched_name, row.reason, row.provider, row.provider_ref, row.checked_by, row.checked_at);
    audit(db, by, "vop.checked", row.check_id, { vendor: row.vendor, account_last4: row.account_last4, result: row.result, matched_name: row.matched_name, reason: row.reason, provider: row.provider, provider_ref: row.provider_ref }, now);
  }).immediate();
  return row;
}

/**
 * Airwallex's account verification (src/airwallex/payeeName.ts, POST /beneficiaries/verify_account) read as the EPC
 * outcomes, for when a company wires it in: FULL_MATCH a match, PARTIAL_MATCH a close match with the name returned,
 * NOT_MATCHED or an account that does not exist a no match, anything else not possible with its reason named:
 * CANNOT_VERIFY (the bank's own "cannot verify", the only one "allow" passes), EXTERNAL_SERVICE_UNAVAILABLE (no answer:
 * asked again), the match code itself (FULL_MATCH_INCORRECT_TYPE, PARTIAL_MATCH_INCORRECT_TYPE), PARTIAL_MATCH_NO_NAME,
 * NO_NAME_RESULT, or the unknown code. Used by vopProviderFromNames.
 */
export function vopFromAirwallex(c: NameCheck, ref: string): VopAnswer {
  const providerRef = /^[A-Za-z0-9._:-]{1,80}$/.test(ref) ? ref : createHash("sha256").update(ref).digest("hex").slice(0, 32);
  if (c.code === "VERIFIED" && c.match === "FULL_MATCH") return { result: "match", matchedName: null, reason: null, providerRef };
  if (c.code === "VERIFIED" && c.match === "PARTIAL_MATCH" && c.resolvedName) return { result: "close_match", matchedName: c.resolvedName, reason: null, providerRef };
  // A name result of NOT_MATCHED is the bank's no match, whether the code says VERIFIED or CANNOT_VERIFY (eighth review, item 2).
  if (((c.code === "VERIFIED" || c.code === CANNOT_VERIFY) && c.match === "NOT_MATCHED") || c.code === "INVALID") return { result: "no_match", matchedName: null, reason: c.code === "INVALID" ? "ACCOUNT_INVALID" : null, providerRef };
  // CANNOT_VERIFY (the one reason "allow" passes) comes only from the answer's own code with no name result; a match
  // text saying it, or the code with a name result that contradicts it, is an unknown answer, which holds.
  const named = (r: string) => (/^[A-Z0-9_]{2,40}$/.test(r) && r !== CANNOT_VERIFY ? r : "UNKNOWN_ANSWER");
  if (c.code === "VERIFIED") return { result: "not_possible", matchedName: null, reason: c.match === "PARTIAL_MATCH" ? "PARTIAL_MATCH_NO_NAME" : c.match ? named(c.match) : "NO_NAME_RESULT", providerRef };
  if (c.code === CANNOT_VERIFY) return { result: "not_possible", matchedName: null, reason: c.match ? "UNKNOWN_ANSWER" : CANNOT_VERIFY, providerRef };
  return { result: "not_possible", matchedName: null, reason: named(c.code), providerRef };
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

/** A payment's account as Verification of Payee reads it: the beneficiary on file, and whether its first payment (or first since a change) is still to come. */
interface VopTarget { who: string; beneficiaryId: string; name: string; ibanSha256: string; ibanLast4: string; since: string | null }

/** The beneficiary these terms pay, from the beneficiaries on file; null when they name none (or no payment). */
function beneficiaryOf(db: DB, kind: string, t: Record<string, unknown>): { who: string; ben: { beneficiary_id: string; name: string; iban_sha256: string; iban_last4: string } | null } | null {
  const pay = paymentOf(kind, t);
  if (!pay) return null;
  const who = String(pay.beneficiary_name ?? pay.vendor ?? "the payee");
  if (!pay.beneficiary_id) return { who, ben: null };
  const b = db.prepare("SELECT beneficiary_id, name, iban_sha256, iban_last4 FROM beneficiaries WHERE beneficiary_id = ?").get(pay.beneficiary_id) as { beneficiary_id: string; name: string; iban_sha256: string; iban_last4: string } | undefined;
  return { who, ben: b ?? null };
}

/**
 * A row in which the payee's bank was never asked (sixth review, item 1): a stand-in answered (no gateway, Airwallex
 * switched off or missing, or its call failed and the verifier fell back), recorded as not possible, BANK_NOT_ASKED;
 * or the bank's service did not answer (EXTERNAL_SERVICE_UNAVAILABLE, seventh review): ask again.
 * It is no answer: it never counts as the bank's "not possible" (which the CFO may allow), so it holds whatever
 * payee.vop_not_possible says and the bank is asked again next time.
 */
// The reason never counts on a no match: that stays a no match (eighth review, item 1). On any other row it is no answer.
const NOT_ASKED = "(provider = 'stand-in' OR (result <> 'no_match' AND COALESCE(reason, '') IN ('BANK_NOT_ASKED', 'EXTERNAL_SERVICE_UNAVAILABLE')))";

/** The latest answer of the payee's bank on record for this name and account (a row where it was not asked is none), or undefined. */
function lastAnswer(db: DB, name: string, ibanSha256: string): VopCheckRow | undefined {
  ensureVopTables(db);
  return db.prepare(`SELECT * FROM vop_checks WHERE vendor = ? AND account_sha256 = ? AND NOT ${NOT_ASKED} ORDER BY checked_at DESC, check_id DESC LIMIT 1`).get(name, accountMark(db, ibanSha256)) as VopCheckRow | undefined;
}

/** The latest row in which the payee's bank was not asked, newer than its latest answer, or undefined. */
function notAskedSince(db: DB, name: string, ibanSha256: string, answer: VopCheckRow | undefined): VopCheckRow | undefined {
  ensureVopTables(db);
  const r = db.prepare(`SELECT * FROM vop_checks WHERE vendor = ? AND account_sha256 = ? AND ${NOT_ASKED} ORDER BY checked_at DESC, check_id DESC LIMIT 1`).get(name, accountMark(db, ibanSha256)) as VopCheckRow | undefined;
  return r && (!answer || r.checked_at > answer.checked_at || (r.checked_at === answer.checked_at && r.check_id > answer.check_id)) ? r : undefined;
}

/** The latest match or no match of the payee's bank on record for this name and account (the answers that settle whose the account is), or undefined. */
function lastConclusive(db: DB, name: string, ibanSha256: string): VopCheckRow | undefined {
  ensureVopTables(db);
  return db.prepare(`SELECT * FROM vop_checks WHERE vendor = ? AND account_sha256 = ? AND result IN ('match', 'no_match') AND NOT ${NOT_ASKED} ORDER BY checked_at DESC, check_id DESC LIMIT 1`).get(name, accountMark(db, ibanSha256)) as VopCheckRow | undefined;
}

/** What the payee's bank said about one name and account, as a page shows it: no hash, no provider reference, no person. */
export interface VopStanding {
  bank: { check_id: string; result: VopResult; matched_name: string | null; checked_at: string } | null;
  /** The latest conclusive answer is a no match: nothing is paid to the account while payee.vop is on. */
  no_match: boolean;
  /** A question after `bank` that did not reach the payee's bank. */
  not_asked: { check_id: string; checked_at: string } | null;
}
/** Reads only: the answers on record for this name and account. */
export function vopStanding(db: DB, name: string, ibanSha256: string): VopStanding {
  const last = lastAnswer(db, name, ibanSha256), missed = notAskedSince(db, name, ibanSha256, last);
  return {
    bank: last ? { check_id: last.check_id, result: last.result, matched_name: last.matched_name, checked_at: last.checked_at } : null,
    no_match: lastConclusive(db, name, ibanSha256)?.result === "no_match",
    not_asked: missed ? { check_id: missed.check_id, checked_at: missed.checked_at } : null,
  };
}

/**
 * The payee check signed into a bank file payment's terms (src/payouts/bankFile.ts), from the answers on record: a no match
 * whenever it is the latest conclusive answer; a match or a close match that is still current at `until`; and otherwise
 * not_checked, which claims nothing. Reads only: nobody is asked.
 */
export function payeeCheckOnRecord(db: DB, name: string, ibanSha256: string, now: Date, until: Date): PayeeCheck {
  const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  const no = lastConclusive(db, name, ibanSha256), last = lastAnswer(db, name, ibanSha256);
  const row = no?.result === "no_match" ? no : current(db, last, null, until) && (last.result === "match" || last.result === "close_match") ? last : null;
  if (!row) return { result: "not_checked", checked_at: iso(now), provider_ref: "none" };
  return { result: row.result as "match" | "close_match" | "no_match", checked_at: iso(new Date(row.checked_at)), provider_ref: row.check_id };
}

/** Whether the answer on record is current for this account: there, younger than the policy allows, and not from before a change. */
function current(db: DB, last: VopCheckRow | undefined, since: string | null, now: Date): last is VopCheckRow {
  if (!last) return false;
  if (since && last.checked_at < since) return false;
  return now.getTime() - Date.parse(last.checked_at) <= payeeCheckMaxAgeHours(db) * 3_600_000;
}

/**
 * The account these terms pay when Verification of Payee has something to say about it: the first payment to it, or
 * the first since it changed. null: no payment, an account already paid since, or none on file (vopHold names that).
 */
function firstPaymentTarget(db: DB, kind: string, t: Record<string, unknown>): VopTarget | "no_account" | null {
  const b = beneficiaryOf(db, kind, t);
  if (!b) return null;
  if (!b.ben) return "no_account";
  const since = changedAt(db, b.ben.beneficiary_id);
  // Neither a first payment to the account nor the first after its change: VoP has nothing to add.
  if (paidSince(db, b.ben.beneficiary_id, since)) return null;
  return { who: b.who, beneficiaryId: b.ben.beneficiary_id, name: b.ben.name, ibanSha256: b.ben.iban_sha256, ibanLast4: b.ben.iban_last4, since };
}

/**
 * Why this payment is held for the CFO under Verification of Payee, in words (the returned name shown), or null. Asked
 * by approveWithinLimit; off unless payee.vop is "on".
 */
export function vopHold(db: DB, p: { kind: string; terms_json: string }, now = new Date()): string | null {
  if (!vopOn(db)) return null;
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return "Verification of Payee: the terms cannot be read, so the CFO signs it"; }
  const target = firstPaymentTarget(db, String(t.kind ?? p.kind), t);
  if (target === null) return null;
  if (target === "no_account") {
    const who = beneficiaryOf(db, String(t.kind ?? p.kind), t)?.who ?? "the payee";
    return `Verification of Payee: the payment names no account on file for ${who}, so it cannot be checked; the CFO signs it`;
  }
  const last = lastAnswer(db, target.name, target.ibanSha256);
  const first = target.since ? "the first payment since the account changed" : "the first payment to this account";
  if (!current(db, last, target.since, now)) {
    const notAsked = notAskedSince(db, target.name, target.ibanSha256, last);
    if (notAsked && notAsked.provider !== "stand-in" && notAsked.reason === "EXTERNAL_SERVICE_UNAVAILABLE") {
      return `Verification of Payee: ${first} (…${target.ibanLast4}): the payee's bank service did not answer (${notAsked.check_id}): try again later; until it answers, the CFO signs it`;
    }
    return notAsked
      ? `Verification of Payee: ${first} (…${target.ibanLast4}): the payee's bank was not asked (${notAsked.check_id}: Airwallex was switched off, missing, or gave an error), so there is no answer and the CFO signs it`
      : `Verification of Payee: ${first} (…${target.ibanLast4}) has no current answer from the payee's bank on record, so the CFO signs it`;
  }
  if (last.result === "match") return null;
  if (last.result === "close_match") return `Verification of Payee: close match (${last.check_id}): the payee's bank holds …${target.ibanLast4} as "${last.matched_name}", not "${target.name}"; the CFO decides`;
  if (last.result === "no_match") return `Verification of Payee: no match (${last.check_id}): the payee's bank says …${target.ibanLast4} is not "${target.name}"'s; ${NO_MATCH_NEXT}`;
  // "allow" lets through the bank's own "cannot verify" only; any other not possible holds (seventh review, item 1).
  if (last.reason !== CANNOT_VERIFY) return `Verification of Payee: no usable answer from the payee's bank (${last.check_id}${last.reason ? `, ${last.reason}` : ""}) for …${target.ibanLast4}, so the CFO signs it`;
  return holdNotPossible(db) ? `Verification of Payee: verification check not possible (${last.check_id}, ${last.reason}) for …${target.ibanLast4}; the policy holds it for the CFO` : null;
}

/**
 * Verification of Payee in the payables flow (round 7, docs/security/fraud-defense.md): asked for a payment just filed,
 * before code decides whether it is paid alone, with the IBAN the caller has in hand (the invoice's). It asks only when
 * payee.vop is on and this is the first payment to the account (or the first since it changed) with no current answer
 * on record; the IBAN must be the beneficiary's on file (runVop refuses another, asking nothing). What it records can
 * only hold the payment (vopHold, vopRefusal): a match lets the rules that were there before decide. Returns the check
 * it recorded, or null when nothing needed asking. A provider that throws records nothing: with no answer, it holds.
 */
export async function vopBeforePaying(db: DB, provider: VopProvider, a: { proposalId: string; iban: string; bic?: string | null }, by: Actor, now = new Date()): Promise<VopCheckRow | null> {
  if (!vopOn(db)) return null;
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(a.proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p) throw new Error(`no proposal ${a.proposalId}; nothing was asked`);
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return null; }
  const target = firstPaymentTarget(db, String(t.kind ?? p.kind), t);
  if (target === null || target === "no_account") return null;
  if (current(db, lastAnswer(db, target.name, target.ibanSha256), target.since, now)) return null;
  return runVop(db, provider, { vendor: target.name, iban: a.iban, bic: a.bic ?? null, beneficiaryId: target.beneficiaryId }, by, now);
}

/**
 * A Verification of Payee provider on Airwallex's account verification (POST /beneficiaries/verify_account, the
 * verifier src/airwallex/payeeName.ts already uses before a payee is proposed), its answer read as the EPC outcomes by
 * vopFromAirwallex. A stand-in verifier (a test world's bank) is recorded as "stand-in", never as Airwallex.
 */
export function vopProviderFromNames(verifier: PayeeNameVerifier): VopProvider {
  // Read after each call: a verifier that falls back (src/engine/awxActions.ts ActVerifier) says which answered.
  const idNow = () => (verifier.source === "stand-in" ? "stand-in" : "airwallex");
  return {
    get id() { return idNow(); },
    async verify(r: VopRequest): Promise<unknown> {
      const c = await verifier.verifyAccount({ name: r.name, entity: "COMPANY", country: r.iban.slice(0, 2), currency: "EUR", iban: r.iban });
      // Drawn at random since 24 Dec 2026: a hash of the name and the IBAN gave the IBAN back, and nothing compared it.
      const ref = `${idNow()}:${randomBytes(16).toString("hex")}`;
      // A stand-in's answer (a test world's bank, or a fallback when Airwallex was not asked) is never the payee's bank's:
      // recorded as not possible, so it never counts as a match nor lifts a no match.
      if (idNow() === "stand-in") return { result: "not_possible", matchedName: null, reason: "BANK_NOT_ASKED", providerRef: ref };
      return vopFromAirwallex(c, ref);
    },
  };
}

/** The provider from the environment: Airwallex's verification when its sandbox keys are set, else null (nothing is asked, so a first payment holds). */
export async function vopProviderFromEnv(): Promise<VopProvider | null> {
  const { payeeVerifierFromEnv } = await import("../airwallex/payeeName.js");
  const v = await payeeVerifierFromEnv();
  return v ? vopProviderFromNames(v) : null;
}


/**
 * A person asks the payee's bank again about one beneficiary's account (round 7, second review B4): after a no match,
 * when the supplier corrected the name its bank holds, or the account. Only a person ("human"): an agent, a tool or a
 * model is refused and recorded, and nothing is asked. The IBAN must be the beneficiary's on file (runVop). Audited as
 * vop.asked_again. The answer is recorded like any other: a match lifts the no match, anything else does not.
 */
export async function askPayeeBankAgain(db: DB, provider: VopProvider, a: { beneficiaryId: string; iban: string; bic?: string | null; person: string }, actor: Actor, now = new Date()): Promise<VopCheckRow> {
  if (actor !== "human") {
    audit(db, "system", "vop.ask_again_refused", a.beneficiaryId.slice(0, 60), { actor: String(actor).slice(0, 40), why: "only a person asks the payee's bank again" }, now);
    throw new Error(`only a person asks the payee's bank again; ${String(actor)} cannot`);
  }
  const person = a.person.trim();
  if (!person || person.length > 100) throw new Error("say who asks (at most 100 characters)");
  const b = db.prepare("SELECT name FROM beneficiaries WHERE beneficiary_id = ?").get(a.beneficiaryId) as { name: string } | undefined;
  if (!b) throw new Error(`no beneficiary ${a.beneficiaryId}; nothing was asked`);
  const row = await runVop(db, provider, { vendor: b.name, iban: a.iban, bic: a.bic ?? null, beneficiaryId: a.beneficiaryId }, "human", now);
  audit(db, "human", "vop.asked_again", row.check_id, { beneficiary_id: a.beneficiaryId, vendor: b.name, account_last4: row.account_last4, result: row.result, by: person }, now);
  return row;
}

function lineVopRefusal(db: DB, kind: string, t: Record<string, unknown>): string | null {
  if (!PAYMENT_KINDS.has(kind)) return null;
  const b = beneficiaryOf(db, kind, t);
  if (!b?.ben) return null;
  // The latest CONCLUSIVE answer counts: a no match stands until the payee's bank answers a match. A later "not
  // possible", an unreadable answer (recorded as not possible) or a close match says nothing that lifts it.
  const last = lastConclusive(db, b.ben.name, b.ben.iban_sha256);
  if (last?.result !== "no_match") return null;
  return `${VOP_REFUSED}: the payee's bank answered no match (${last.check_id}, ${last.checked_at}) for "${b.ben.name}" and the account …${b.ben.iban_last4}: the account is not the supplier's by its own bank's word; nothing is paid to it; ${NO_MATCH_NEXT}`;
}

/**
 * The execution guard's check (src/policy/approvals.ts beginExecution), with payee.vop on: a payment, or any line of a
 * batch, to an account whose latest conclusive Verification of Payee answer (a match or a no match) is a no match is
 * refused, whoever signed it; a later close match or "not possible" does not lift it. The CFO's
 * passkey says the CFO wants these terms paid; it does not make the account the supplier's when the payee's own bank says
 * it is not (the EPC rulebook's warning: funds "to a Payment Account not held by the Payment Counterparty"). A newer
 * match lifts it; so does payee.vop off, a loosening the CFO signs. It only refuses; it never lets anything through.
 */
export function vopRefusal(db: DB, terms: Record<string, unknown>): string | null {
  if (!vopOn(db)) return null;
  const kind = String(terms.kind ?? "");
  if (kind === BATCH_KIND) {
    const lines = Array.isArray(terms.lines) ? (terms.lines as { kind?: unknown; terms?: Record<string, unknown> }[]) : [];
    for (const l of lines) {
      const why = lineVopRefusal(db, String(l.kind), { ...(l.terms ?? {}), kind: String(l.kind) });
      if (why) return why;
    }
    return null;
  }
  return lineVopRefusal(db, kind, terms);
}
