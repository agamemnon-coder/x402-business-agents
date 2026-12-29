// New-payee cooling-off (4 Dec). Invoice fraud does not need a forged signature: it needs one payment to an account the
// fraudster controls, and the classic way in is a "change of bank details" letter. The change itself already goes
// through a person and the CFO (src/policy/payeeChange.ts, E3; a new payee through src/ap/vendors.ts payee_add). This
// adds what banks do after such a change, at the execution guard:
//
//   - a waiting period: a new payee account, or a payee's changed account, is not paid more than a small amount until
//     payee.cooling_hours have passed since the change was applied (the secure clock's "waiting" time,
//     src/time/secureClock.ts, so a clock set forward does not end it early). The period recorded when the change was
//     applied and the policy's now: the longer counts, so lowering the policy shortens nothing already started without
//     a policy change, and that loosening is approved with Face ID (src/policy/loosens.ts);
//   - optional micro-verification (payee.micro_verify on): one cent to the new account, with a reference code only the
//     account holder sees on their statement; a person enters the code the payee read back on a contact the company
//     already had. Until then the account stays cooling, whatever the time;
//   - the CFO's own confirmation of the change, which shows the old account beside the new one (the payee_change terms:
//     old_iban_last4 and the new IBAN; four eyes at any amount): the guard checks that the change behind a cooling
//     account was approved with signatures that still verify (src/policy/signedApproval.ts), not only recorded.
//
// No agent, tool or model output can shorten any of it: there is no call that ends a cooling-off early; the code's
// confirmation takes a person (actor "human"), a code that matches the one sent, and a parsed input (zod). Everything is
// in the ledger (payee_cooling), so a restart forgets nothing.

import { sameAccount, storeAccount } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { AirwallexRail } from "../airwallex/port.js";
import { toCents } from "../lib/money.js";
import { companyKey } from "../payouts/requestId.js";
import { practicePayee } from "./testSupplier.js";
import { payeeAtBankRefusal } from "./payeeAtBank.js";
import { ibanSha } from "../agents/invoice.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { BATCH_KIND } from "./batchLines.js";
import { supplierPaymentEur } from "./fourEyes.js";
import { paymentOf, PAYMENT_KINDS } from "./paymentOf.js";
import { approvalSignatureRefusal } from "./signedApproval.js";
import { COOLING_HOURS_KEY, COOLING_SMALL_KEY, MICRO_VERIFY_KEY } from "./paymentControlsRule.js";
import { enrolmentSealKey } from "../passkey/seal.js";
import { counterpartyAllowed, paused } from "./rules.js";
import { stopped } from "./velocity.js";
import { haltWords } from "./emergencyStop.js";
import { canaryOfTerms } from "./canary.js";
import { guardHoldRefusal } from "./guardHold.js";

export { COOLING_HOURS_KEY, COOLING_SMALL_KEY, MICRO_VERIFY_KEY };
/** What a cooling account may still be paid when the policy names no amount: nothing but the micro-verification. */
export const COOLING_SMALL_DEFAULT = "0.00";
/** The micro-verification's amount: one cent, fixed here, never taken from terms, input or a model. */
export const MICRO_AMOUNT_CENTS = 1;
const MICRO_MAX_ATTEMPTS = 5;
/** How every refusal of a payment to a cooling account begins. */
export const COOLING_REFUSED = "cooling-off";

export const PAYEE_COOLING_TABLES = `
CREATE TABLE IF NOT EXISTS payee_cooling (
  cooling_id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  beneficiary_id TEXT NOT NULL UNIQUE,
  account_sha256 TEXT NOT NULL,
  account_last4 TEXT NOT NULL,
  bic TEXT,
  old_beneficiary_id TEXT,
  old_account_last4 TEXT,
  old_bic TEXT,
  reason TEXT NOT NULL CHECK (reason IN ('new_payee', 'account_change')),
  source_proposal_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  hours INTEGER NOT NULL CHECK (hours >= 0),
  small_eur TEXT NOT NULL,
  micro_required INTEGER NOT NULL CHECK (micro_required IN (0, 1)),
  micro_status TEXT NOT NULL CHECK (micro_status IN ('NONE', 'SUBMITTING', 'SENT', 'CONFIRMED', 'LOCKED')),
  micro_request_id TEXT,
  micro_code_sha256 TEXT,
  micro_transfer_id TEXT,
  micro_attempts INTEGER NOT NULL DEFAULT 0,
  micro_confirmed_by TEXT,
  micro_confirmed_how TEXT,
  micro_confirmed_at TEXT
);`;
export function ensurePayeeCoolingTables(db: DB): void { db.exec(PAYEE_COOLING_TABLES); }

export interface CoolingRow {
  cooling_id: string; vendor: string; beneficiary_id: string; account_sha256: string; account_last4: string; bic: string | null;
  old_beneficiary_id: string | null; old_account_last4: string | null; old_bic: string | null; reason: "new_payee" | "account_change";
  source_proposal_id: string; started_at: string; hours: number; small_eur: string; micro_required: number;
  micro_status: "NONE" | "SUBMITTING" | "SENT" | "CONFIRMED" | "LOCKED"; micro_request_id: string | null; micro_code_sha256: string | null;
  micro_transfer_id: string | null; micro_attempts: number; micro_confirmed_by: string | null; micro_confirmed_how: string | null; micro_confirmed_at: string | null;
}

const setting = (db: DB, key: string): string => {
  try { return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? ""; } catch { return ""; }
};
/** The period the policy sets now, in whole hours; anything unreadable is 0 (the period recorded at the change still holds). */
export function coolingHours(db: DB): number {
  const v = setting(db, COOLING_HOURS_KEY);
  return /^\d{1,4}$/.test(v) ? Number(v) : 0;
}
function smallEur(db: DB): string {
  const v = setting(db, COOLING_SMALL_KEY);
  return /^\d{1,9}\.\d{2}$/.test(v) ? v : COOLING_SMALL_DEFAULT;
}
const microOn = (db: DB) => setting(db, MICRO_VERIFY_KEY) === "on";

/**
 * Starts the cooling-off of an account Purser has just made a payee's (inside the transaction that made it ACTIVE:
 * executePayeeChange, executePayeeAdd). Recorded even with the policy off, with the period then in force, so turning
 * the policy on later covers the changes it would have covered.
 */
export function startCooling(db: DB, a: { vendor: string; beneficiaryId: string; accountSha256: string; accountLast4: string; bic?: string | null; oldBeneficiaryId?: string | null; reason: "new_payee" | "account_change"; sourceProposalId: string }, now = new Date()): CoolingRow {
  ensurePayeeCoolingTables(db);
  const old = a.oldBeneficiaryId ? (db.prepare("SELECT iban_last4, bic FROM beneficiaries WHERE beneficiary_id = ?").get(a.oldBeneficiaryId) as { iban_last4: string; bic: string } | undefined) : undefined;
  const n = (db.prepare("SELECT COUNT(*) AS n FROM payee_cooling").get() as { n: number }).n;
  const id = `C-${String(n + 1).padStart(4, "0")}`;
  const hours = coolingHours(db);
  db.prepare(`INSERT INTO payee_cooling (cooling_id, vendor, beneficiary_id, account_sha256, account_last4, bic, old_beneficiary_id, old_account_last4, old_bic, reason, source_proposal_id, started_at, hours, small_eur, micro_required, micro_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NONE')
    ON CONFLICT(beneficiary_id) DO UPDATE SET started_at = excluded.started_at, hours = MAX(payee_cooling.hours, excluded.hours), source_proposal_id = excluded.source_proposal_id, reason = excluded.reason,
      old_beneficiary_id = excluded.old_beneficiary_id, old_account_last4 = excluded.old_account_last4, old_bic = excluded.old_bic, micro_required = MAX(payee_cooling.micro_required, excluded.micro_required)`)
    .run(id, a.vendor, a.beneficiaryId, storeAccount(db, a.accountSha256), a.accountLast4, a.bic ?? null, a.oldBeneficiaryId ?? null, old?.iban_last4 ?? null, old?.bic ?? null, a.reason, a.sourceProposalId, now.toISOString(), hours, smallEur(db), microOn(db) ? 1 : 0);
  const row = db.prepare("SELECT * FROM payee_cooling WHERE beneficiary_id = ?").get(a.beneficiaryId) as CoolingRow;
  audit(db, "system", "payee.cooling_started", row.cooling_id, { vendor: a.vendor, reason: a.reason, from_last4: row.old_account_last4, to_last4: a.accountLast4, hours: row.hours, micro_required: row.micro_required === 1, source_proposal_id: a.sourceProposalId }, now);
  return row;
}

function coolingOf(db: DB, beneficiaryId: string | undefined): CoolingRow | null {
  if (!beneficiaryId) return null;
  try {
    return (db.prepare("SELECT * FROM payee_cooling WHERE beneficiary_id = ?").get(beneficiaryId) as CoolingRow | undefined) ?? null;
  } catch { return null; }
}

export function coolingById(db: DB, coolingId: string): CoolingRow {
  ensurePayeeCoolingTables(db);
  const r = db.prepare("SELECT * FROM payee_cooling WHERE cooling_id = ?").get(coolingId) as CoolingRow | undefined;
  if (!r) throw new Error(`no cooling-off ${coolingId}`);
  return r;
}

/** When an account's cooling-off ends on the clock (the longer of the recorded period and the policy's now), and whether a code is still owed. */
export function coolingState(db: DB, r: CoolingRow): { until: string; microOwed: boolean; small: string } {
  const hours = Math.max(r.hours, coolingHours(db));
  const until = new Date(Date.parse(r.started_at) + hours * 3_600_000).toISOString();
  const microOwed = (r.micro_required === 1 || microOn(db)) && r.micro_status !== "CONFIRMED";
  // The smaller of the recorded and the policy's small amount: raising it later frees nothing already cooling.
  const small = toCents(r.small_eur) <= toCents(smallEur(db)) ? r.small_eur : smallEur(db);
  return { until, microOwed, small };
}

/** One payment's euro cents, or null when its terms state none (counted as above any small amount). */
function paymentEurCents(kind: string, t: Record<string, unknown>): number | null {
  if (kind === "bank_file_payment") return typeof t.amount === "string" && /^\d+\.\d{2}$/.test(t.amount) ? toCents(t.amount) : null;
  const v = supplierPaymentEur(JSON.stringify(t));
  return v === null ? null : toCents(v);
}

/**
 * Why the change behind a cooling account does not stand, or null: the proposal that made the account the payee's ran
 * (EXECUTED), is a payee change or a new payee for this vendor (and, for a change, this very account), its stored terms
 * still hash to the hash that was approved, and the approval stands on its signatures (approvalSignatureRefusal).
 */
function sourceRefusal(db: DB, r: CoolingRow): string | null {
  // A practice supplier has no proposal behind it (./testSupplier.ts): the engine's own record of it is its source, and its wait stays.
  if (practicePayee(db, r.beneficiary_id)) return null;
  const p = db.prepare("SELECT kind, terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(r.source_proposal_id) as { kind: string; terms_json: string; terms_sha256: string; status: string } | undefined;
  const a = db.prepare("SELECT approved_sha256 FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(r.source_proposal_id) as { approved_sha256: string } | undefined;
  if (!p || !a) return `${r.source_proposal_id} has no approval`;
  let t: { kind?: unknown; vendor?: unknown; new_iban?: unknown };
  try {
    t = JSON.parse(p.terms_json) as typeof t;
    const h = termsHash(t as Terms);
    if (h !== p.terms_sha256 || h !== a.approved_sha256) return `${r.source_proposal_id}: the stored terms do not hash to the approved hash`;
  } catch { return `${r.source_proposal_id}: the stored terms cannot be read`; }
  if (p.status !== "EXECUTED") return `${r.source_proposal_id} is ${p.status}, not a change that was applied`;
  if ((t.kind !== "payee_change" && t.kind !== "payee_add") || t.vendor !== r.vendor) return `${r.source_proposal_id} is not ${r.vendor}'s bank-detail change`;
  let same: boolean;
  try { same = t.kind !== "payee_change" || (typeof t.new_iban === "string" && sameAccount(db, ibanSha(t.new_iban), r.account_sha256)); } catch (e) {
    if (!(e instanceof DocUnopenable)) throw e;
    return `whether ${r.source_proposal_id} changed ${r.vendor}'s account to …${r.account_last4} cannot be told now: ${e.message}`;
  }
  if (!same) return `${r.source_proposal_id} changed ${r.vendor}'s account to another account than …${r.account_last4}`;
  return approvalSignatureRefusal(db, r.source_proposal_id);
}

/** Why one payment line may not be paid now (its account is cooling and it is above the small amount), or null. */
function lineRefusal(db: DB, kind: string, terms: Record<string, unknown>, waiting: Date): string | null {
  if (!PAYMENT_KINDS.has(kind)) return null;
  const t = paymentOf(kind, terms);
  if (!t) return null;
  const r = coolingOf(db, t.beneficiary_id);
  if (!r) return null;
  const s = coolingState(db, r);
  // Off (no period recorded or set, no code owed): as before this control.
  if (Math.max(r.hours, coolingHours(db)) === 0 && !s.microOwed) return null;
  // The CFO's confirmation of the change behind this account, showing the old account beside the new one, must still
  // verify: a cooling row whose change nobody signed is no change Purser made.
  const signed = sourceRefusal(db, r);
  if (signed) return `${COOLING_REFUSED}: ${r.vendor}'s account …${r.account_last4} was ${r.reason === "account_change" ? `changed from …${r.old_account_last4 ?? "?"}` : "added"} by ${r.source_proposal_id}, whose CFO approval does not verify (${signed.slice(0, 200)}); nothing is paid to it`;
  const cents = paymentEurCents(kind, t as Record<string, unknown>);
  if (cents !== null && cents <= toCents(s.small)) return null;
  const waitingOver = waiting.getTime() >= Date.parse(s.until);
  if (waitingOver && !s.microOwed) return null;
  const what = r.reason === "account_change" ? `changed from …${r.old_account_last4 ?? "?"} to …${r.account_last4}` : `added (…${r.account_last4})`;
  const why = [!waitingOver ? `it cools off until ${s.until}` : null, s.microOwed ? "the payee has not confirmed the micro-verification code" : null].filter(Boolean).join(" and ");
  return `${COOLING_REFUSED}: ${r.vendor}'s account was ${what} at ${r.started_at}; ${why}, so no payment above EUR ${s.small} goes to it yet (an agent or a model cannot shorten this)`;
}

/** The execution guard's check (src/policy/approvals.ts): a payment, or any line of a batch, to an account still cooling. */
export function coolingRefusal(db: DB, terms: Record<string, unknown>, waiting: Date): string | null {
  const kind = String(terms.kind ?? "");
  if (kind === BATCH_KIND) {
    const lines = Array.isArray(terms.lines) ? (terms.lines as { kind?: unknown; terms?: Record<string, unknown> }[]) : [];
    for (const l of lines) {
      const why = lineRefusal(db, String(l.kind), { ...(l.terms ?? {}), kind: String(l.kind) }, waiting);
      if (why) return why;
    }
    return null;
  }
  return lineRefusal(db, kind, terms, waiting);
}

/** What the CFO is shown of a cooling account: the old account beside the new one, the change that made it, the wait. */
export function accountChangeView(db: DB, coolingId: string): { vendor: string; reason: string; old: { last4: string | null; bic: string | null }; new: { last4: string; bic: string | null }; approved_by: string | null; until: string; micro: string } {
  const r = coolingById(db, coolingId);
  const a = db.prepare("SELECT approver FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(r.source_proposal_id) as { approver: string } | undefined;
  const s = coolingState(db, r);
  return { vendor: r.vendor, reason: r.reason, old: { last4: r.old_account_last4, bic: r.old_bic }, new: { last4: r.account_last4, bic: r.bic }, approved_by: a?.approver ?? null, until: s.until, micro: r.micro_status };
}

// --- micro-verification --------------------------------------------------------------------------------------------

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** How a stored code check begins (4 Dec review, L2); a bare 64-hex value is an earlier row's plain SHA-256. */
const CODE_MAC = "hmac-sha256:";
const MICRO_SALT = Buffer.from("purser/payee-micro-verify", "utf8");

/**
 * The micro-verification's own key (4 Dec review, L2), derived with HKDF-SHA256 as Purser derives its other keys
 * (src/keylog/head.ts, cloud/src/engine/checkpoints.ts) from key material it already has: the company's key, and the
 * enrolment seal key when the runner has one (src/passkey/seal.ts), which is held outside the ledger. So with a seal key
 * configured, neither the code nor its stored check can be worked out from the database alone: the 30-bit code is no
 * longer one plain SHA-256 away from a database reader. Without one (Purser Cloud's engine, where only the engine's own
 * code writes the Durable Object's storage), the company's key is all there is, and the check is keyed by it.
 */
function microKey(db: DB): Buffer {
  const seal = enrolmentSealKey();
  const ikm = Buffer.concat([Buffer.from(companyKey(db), "hex"), Buffer.from(seal ?? "", "utf8")]);
  return Buffer.from(hkdfSync("sha256", ikm, MICRO_SALT, seal ? "micro-verify/v2/sealed" : "micro-verify/v2", 32));
}

/** The code the payee reads on their statement: derived from the micro key and this cooling-off, so a resend carries the same. */
function microCode(db: DB, r: CoolingRow): string {
  // A row whose check is an earlier plain SHA-256 keeps the code it was given (from the company's key), so a resend
  // after an ambiguous answer carries the same code as its stored check.
  const legacy = r.micro_code_sha256 !== null && !r.micro_code_sha256.startsWith(CODE_MAC);
  const key = legacy ? Buffer.from(companyKey(db), "hex") : microKey(db);
  const mac = createHmac("sha256", key).update(`purser:micro-verify:1:${r.cooling_id}:${r.beneficiary_id}`).digest();
  return Array.from(mac.subarray(0, 6), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

/** The stored check of a code: an HMAC under the micro key, never a plain hash of a 30-bit code. */
function codeCheck(db: DB, coolingId: string, code: string): string {
  return CODE_MAC + createHmac("sha256", microKey(db)).update(`purser:micro-verify:check:1:${coolingId}:${code}`).digest("hex");
}

/** Whether `code` is the one sent, against the stored check (an HMAC, or an earlier row's plain SHA-256), in constant time. */
function codeMatches(db: DB, r: CoolingRow, code: string): boolean {
  const stored = r.micro_code_sha256 ?? "";
  const want = stored.startsWith(CODE_MAC) ? codeCheck(db, r.cooling_id, code) : sha256(code);
  const [a, b] = [Buffer.from(want, "utf8"), Buffer.from(stored, "utf8")];
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Why no micro-verification may be sent now (4 Dec review, L2), or null: the holds the executors check before a create
 * at the bank (src/executors/invoicePayment.ts holdReason): the emergency stop, the treasury agent stopped or paused,
 * the payee blocked by the CFO policy, a canary account behind the payee, and the payee frozen by Sentinel Guard.
 */
function microHoldReason(db: DB, r: CoolingRow): string | null {
  const halted = haltWords(db);
  if (halted) return halted;
  if (stopped(db, "treasury")) return "the treasury agent was stopped automatically (velocity limit); nothing is paid until the CFO lifts the stop";
  if (paused(db, "treasury")) return "the treasury agent is paused by the CFO; nothing is paid until the CFO resumes it with Face ID";
  if (!counterpartyAllowed(db, r.vendor)) return `${r.vendor} is blocked by the CFO policy; nothing is paid`;
  const canary = canaryOfTerms(db, { beneficiary_id: r.beneficiary_id });
  if (canary) return `the account behind ${r.vendor}'s payee is a canary account (${canary.id}); nothing is paid, a person looks first`;
  // Sentinel Guard froze the payee, by its name or an account of it: not even the cent.
  return guardHoldRefusal(db, r.cooling_id, { vendor: r.vendor, beneficiary_id: r.beneficiary_id });
}
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** A request id in Airwallex's UUID shape, from the company's key and this cooling-off: one micro payment per account, ever. */
function microRequestId(db: DB, r: CoolingRow): string {
  const h = createHash("sha256").update(`purser:micro-verify:1:${companyKey(db)}:${r.cooling_id}:${r.beneficiary_id}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Sends the micro-verification: one cent to the cooling account with the code in its reference. Started by a person.
 * The row is SUBMITTING, with its request id, before the bank is called; after an ambiguous answer the next call
 * adopts only exactly this payment (same request id, same payee, one cent), so it is never sent twice.
 */
export async function sendMicroVerification(db: DB, rail: Pick<AirwallexRail, "createTransfer" | "findTransferByRequestIdStrict" | "readPayee">, coolingId: string, actor: Actor, now = new Date()): Promise<{ transfer_id: string; reference: string }> {
  if (actor !== "human") throw new Error("only a person starts a micro-verification");
  const r = coolingById(db, coolingId);
  if (r.micro_status === "CONFIRMED" || r.micro_status === "LOCKED" || r.micro_status === "SENT") throw new Error(`${coolingId}'s micro-verification is ${r.micro_status.toLowerCase()}; nothing is sent again`);
  // The holds every payment executor checks before the bank (L2): nothing is written and the rail is not called.
  const refuseIfHeld = () => {
    const held = microHoldReason(db, r);
    if (!held) return;
    db.transaction(() => { audit(db, "system", "payee.micro_held", coolingId, { vendor: r.vendor, beneficiary_id: r.beneficiary_id, reason: held.slice(0, 300) }, now); }).immediate();
    throw new Error(`${coolingId}'s micro-verification is not sent: ${held}`);
  };
  refuseIfHeld();
  const requestId = r.micro_request_id ?? microRequestId(db, r);
  const code = microCode(db, r);
  const reference = `PURSER VERIFY ${code}`;
  if (r.micro_status === "NONE") {
    db.transaction(() => {
      const u = db.prepare("UPDATE payee_cooling SET micro_status = 'SUBMITTING', micro_request_id = ?, micro_code_sha256 = ? WHERE cooling_id = ? AND micro_status = 'NONE'").run(requestId, codeCheck(db, coolingId, code), coolingId);
      if (u.changes !== 1) throw new Error(`${coolingId}'s micro-verification is already under way`);
      audit(db, "human", "payee.micro_submitting", coolingId, { vendor: r.vendor, beneficiary_id: r.beneficiary_id, amount_cents: MICRO_AMOUNT_CENTS, request_id: requestId }, now);
    }).immediate();
  }
  const isThis = (t: { beneficiaryId?: string | null; amountCents: number; status: string }) => t.beneficiaryId === r.beneficiary_id && t.amountCents === MICRO_AMOUNT_CENTS && !["FAILED", "CANCELLED", "APPROVAL_REJECTED"].includes(t.status);
  const found = await rail.findTransferByRequestIdStrict(requestId);
  if (found && !isThis(found)) throw new Error(`a transfer with ${coolingId}'s request id is not this micro-verification; a person compares the ledger with Airwallex`);
  // Asked again after the look-up, right before the create; the row stays SUBMITTING, for the next call to look up first.
  if (!found) {
    // The cent goes to the account on file, or nowhere (./payeeAtBank.ts).
    const atBank = await payeeAtBankRefusal(db, rail, { proposal_id: coolingId, beneficiary_id: r.beneficiary_id, transfer_request_id: requestId });
    refuseIfHeld();
    if (atBank) throw new Error(`${coolingId}'s micro-verification is not sent: ${atBank}`);
  }
  const t = found ?? await rail.createTransfer({
    requestId, beneficiaryId: r.beneficiary_id, amountCents: MICRO_AMOUNT_CENTS, currency: "EUR", sourceCurrency: "EUR", reference,
    reason: "account verification", approvalSha256: sha256(JSON.stringify({ kind: "payee_micro_verify", cooling_id: coolingId, beneficiary_id: r.beneficiary_id, amount_cents: MICRO_AMOUNT_CENTS })),
  });
  db.transaction(() => {
    db.prepare("UPDATE payee_cooling SET micro_status = 'SENT', micro_transfer_id = ? WHERE cooling_id = ? AND micro_status = 'SUBMITTING'").run(t.id, coolingId);
    audit(db, "awx-executor", "payee.micro_sent", coolingId, { vendor: r.vendor, transfer_id: t.id, amount_cents: MICRO_AMOUNT_CENTS }, now);
  }).immediate();
  return { transfer_id: t.id, reference };
}

const ConfirmSchema = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-HJ-NP-Z2-9]{6}$/), by: z.string().trim().min(2).max(120), how: z.string().trim().min(20).max(500) });

/**
 * A person records the code the payee read back from the one-cent payment on their statement, on a contact the company
 * already had. An agent, a tool or a model never does (refused and recorded); five wrong codes lock the account until a
 * new change is made.
 */
export function confirmMicroVerification(db: DB, coolingId: string, input: unknown, actor: Actor, now = new Date()): CoolingRow {
  const r = coolingById(db, coolingId);
  if (actor !== "human") {
    audit(db, "system", "payee.cooling_refused", coolingId, { actor: String(actor).slice(0, 40), why: "only a person confirms a micro-verification" }, now);
    throw new Error(`only a person confirms a micro-verification; ${String(actor)} cannot mark ${r.vendor}'s account verified`);
  }
  const c = ConfirmSchema.parse(input);
  if (r.micro_status !== "SENT") throw new Error(`${coolingId}'s micro-verification is ${r.micro_status.toLowerCase()}, not waiting for a code`);
  if (!codeMatches(db, r, c.code)) {
    const attempts = r.micro_attempts + 1;
    db.transaction(() => {
      db.prepare("UPDATE payee_cooling SET micro_attempts = ?, micro_status = ? WHERE cooling_id = ?").run(attempts, attempts >= MICRO_MAX_ATTEMPTS ? "LOCKED" : "SENT", coolingId);
      audit(db, "human", "payee.micro_wrong_code", coolingId, { attempts, locked: attempts >= MICRO_MAX_ATTEMPTS }, now);
    }).immediate();
    throw new Error(attempts >= MICRO_MAX_ATTEMPTS ? `${MICRO_MAX_ATTEMPTS} wrong codes: ${r.vendor}'s new account is locked; a new bank-detail change is needed` : "that is not the code sent to the account");
  }
  db.transaction(() => {
    db.prepare("UPDATE payee_cooling SET micro_status = 'CONFIRMED', micro_confirmed_by = ?, micro_confirmed_how = ?, micro_confirmed_at = ? WHERE cooling_id = ? AND micro_status = 'SENT'").run(c.by, c.how, now.toISOString(), coolingId);
    audit(db, "human", "payee.micro_confirmed", coolingId, { vendor: r.vendor, by: c.by, how: c.how }, now);
  }).immediate();
  return coolingById(db, coolingId);
}
