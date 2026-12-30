// One conversion per bill (24 Dec 2026). A payment that has to buy its currency first converts under a request id of
// its own, written to money_steps as STARTED before the bank is called. When the answer never comes, the bank may have
// converted or not. Such a conversion is UNANSWERED, and what this file keeps is one rule:
//
//   while a bill has an unanswered conversion, nothing more is converted for that bill: not by a new plan, a new
//   proposal or an execution, whatever closed the payment the conversion belonged to.
//
// "That bill" is found as the duplicate guards find it (sameBill, src/lib/invoiceKey.ts), never by the proposal's id.
// Unanswered is read from the step alone, not from the hold on its money or the proposal's status, so nothing that frees
// a hold or closes a proposal can lose it. Only an answer ends it:
//
//   - a look-up under its own request id finds it: it is recorded and its hold goes, as the payment itself would do;
//   - a look-up that succeeds finds nothing once the quote's own time is over: the bank cannot make it any more. That is
//     written on the step and the hold goes;
//   - or it is known at the first send that nothing was made (refused outright, or never sent: src/executors/convertOnce.ts).
//
// A look-up that fails answers nothing. The ordinary sync asks (src/ap/pay.ts syncPayments), read only and without the
// payment's signature, once the payment can no longer be tried again itself; until then its own re-run asks. Planning the
// bill asks too. When the bank keeps failing, a person reads why on the invoice, and nothing is paid.
import { accountMark } from "../db/accountMark.js";
import { AirwallexError } from "../airwallex/client.js";
import type { Conversion } from "../airwallex/port.js";
import { failureWords } from "../airwallex/routedRail.js";
import { audit } from "../audit/log.js";
import { sentUnread } from "../payouts/sentBeforeRestore.js";
import type { DB } from "../db/open.js";
import { negotiatedOriginal, partyOf, sameBill, type LedgerBill } from "../lib/invoiceKey.js";
import { fromCents } from "../lib/money.js";
import { releasePayout } from "./payoutLock.js";
import { NOT_SENT, saysNothing } from "./outsideRecord.js";
import { finishStep } from "./saga.js";
import { payoutUnderWay } from "./signedApproval.js";

/** The invoice finding that says a conversion for the bill has no answer yet. */
export const CONVERSION_UNANSWERED = "conversion_unanswered";
/** After the quote's own time: a call sent in its last moment has ended by then (the client waits 30 seconds). */
export const ANSWER_GRACE_MS = 60_000;
/** The payments of one bill that may convert for it. */
const KINDS = "('invoice_payment', 'supplier_payment')";
const FINAL: ReadonlySet<string> = new Set(["SETTLED", "CANCELLED", "FAILED"]);

/** The bank as these look-ups use it: they only read. */
export interface ConversionLookup { findConversionByRequestId(requestId: string): Promise<Conversion | undefined> }

interface PaymentTerms {
  invoice_no: string; vendor?: string; negotiation?: { original_invoice_no?: string } | null;
  conversion?: { request_id: string; quote_id: string; valid_to: string; buy_currency: string; buy_amount: string; sell_currency: string; sell_amount: string } | null;
}
interface Unanswered { proposalId: string; notSent: boolean; key: string; status: string; expiresAt: string; sentAt: string; sha: string; terms: PaymentTerms }

/** The bill these terms pay, as the duplicate guards compare it. */
export function billOf(db: DB, t: { invoice_no: string; vendor?: string | null; negotiation?: { original_invoice_no?: string } | null }, accountSha256?: string): LedgerBill {
  return { no: t.invoice_no, party: { ...partyOf(db, t.invoice_no), ...(t.vendor ? { vendor: t.vendor } : {}), ...(accountSha256 ? { accountSha256: accountMark(db, accountSha256) } : {}) }, original: t.negotiation?.original_invoice_no ?? negotiatedOriginal(db, t.invoice_no) };
}

/** Every conversion of a payment that was started and has no answer on record. */
function unanswered(db: DB): Unanswered[] {
  const rows = db.prepare(`SELECT m.action_id, m.key, m.updated_at, m.detail_json, p.status, p.expires_at, p.terms_sha256, p.terms_json FROM money_steps m JOIN proposals p ON p.proposal_id = m.action_id
    WHERE m.step = 'conversion' AND m.status = 'STARTED' AND p.kind IN ${KINDS} AND NOT EXISTS (SELECT 1 FROM fx_conversions f WHERE f.request_id = m.key) ORDER BY m.action_id`)
    .all() as { action_id: string; key: string; updated_at: string; detail_json: string | null; status: string; expires_at: string; terms_sha256: string; terms_json: string }[];
  // One marked as not sent counts while its payment still runs: it may be sent any moment.
  return rows.map((r) => ({ ...r, notSent: r.detail_json === NOT_SENT })).filter((r) => !saysNothing(r.detail_json) && !(r.notSent && r.status !== "EXECUTING"))
    .map((r) => ({ proposalId: r.action_id, notSent: r.notSent, key: r.key, status: r.status, expiresAt: r.expires_at, sentAt: r.updated_at, sha: r.terms_sha256, terms: JSON.parse(r.terms_json) as PaymentTerms }));
}

/** Whether this payment, or a line of this batch, has a conversion the bank has not answered for. */
export function conversionUnanswered(db: DB, proposalId: string): boolean {
  const open = unanswered(db).filter((c) => !c.notSent);
  if (!open.length) return false;
  const ids = new Set([proposalId]);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'batch_lines'").get()) {
    for (const l of db.prepare("SELECT proposal_id FROM batch_lines WHERE batch_id = ?").all(proposalId) as { proposal_id: string }[]) ids.add(l.proposal_id);
  }
  return open.some((c) => ids.has(c.proposalId));
}

/**
 * Whether a payment past its signature, or a batch with its lines, may have reached the bank: a payout that may have gone
 * out (also of one restored to before it was sent, src/payouts/sentBeforeRestore.ts), or a FAILED one's conversion with
 * no answer. Everything that closes a failed payment, or offers its bill again, asks this first.
 */
export function mayHaveReachedBank(db: DB, proposalId: string): boolean {
  const p = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string } | undefined;
  if (!p || p.status === "PENDING_APPROVAL") return false;
  return payoutUnderWay(db, proposalId) !== null || sentUnread(db, proposalId) || (p.status === "FAILED" && conversionUnanswered(db, proposalId));
}

const wordsOf = (c: Unanswered): string => {
  const v = c.terms.conversion;
  return `a conversion for this bill (${v ? `${v.sell_currency} ${v.sell_amount} to ${v.buy_currency} ${v.buy_amount}, ` : ""}${c.proposalId}) was sent to the bank and its answer never came`;
};

/** Why nothing may be converted for this bill now, or null: one of its payments (never `own`) has an unanswered conversion. `failed`: why each could not be looked up. */
export function unansweredRefusal(db: DB, bill: LedgerBill, own?: string, failed: ReadonlyMap<string, string> = new Map()): string | null {
  const c = unanswered(db).find((x) => x.proposalId !== own && sameBill(billOf(db, x.terms), bill));
  if (!c) return null;
  const why = failed.get(c.key);
  return `${wordsOf(c)}${why ? `, and asking the bank again failed (${why})` : ""}; nothing more is converted for this bill until the bank answers`;
}

/** Whether a conversion sent at `sentAt` on a quote valid to `validTo` can no longer be made. */
export const conversionOver = (validTo: string, sentAt: string, now: Date): boolean => {
  const ends = Math.max(Date.parse(validTo), Date.parse(sentAt));
  return Number.isFinite(ends) && ends + ANSWER_GRACE_MS < now.getTime();
};

/** When this payment's unanswered conversion was sent and until when its quote is good, or null when it has none. */
export function conversionSentAt(db: DB, proposalId: string): { at: string; validTo: string } | null {
  const c = unanswered(db).find((x) => x.proposalId === proposalId);
  return c ? { at: c.sentAt, validTo: c.terms.conversion?.valid_to ?? c.expiresAt } : null;
}

/** Writes on the step that nothing was converted, and why, and lets its money go. */
export function recordNothingConverted(db: DB, proposalId: string, key: string, why: string, now: Date): void {
  db.transaction(() => {
    const said = db.prepare("UPDATE money_steps SET detail_json = ?, updated_at = ? WHERE action_id = ? AND step = 'conversion' AND key = ? AND status = 'STARTED'")
      .run(JSON.stringify({ nothing_converted: why.slice(0, 300) }), now.toISOString(), proposalId, key);
    if (said.changes !== 1) return;
    releasePayout(db, key);
    answered(db, proposalId, now);
    audit(db, "awx-executor", "fx.nothing_converted", key, { proposal_id: proposalId, request_id: key, why: why.slice(0, 300) }, now);
  })();
}

/** Marks a conversion that no run has sent as not sent, unless its step says so already. */
export function conversionNotSent(db: DB, proposalId: string, key: string): void {
  db.prepare("UPDATE money_steps SET detail_json = ? WHERE action_id = ? AND step = 'conversion' AND key = ? AND status = 'STARTED' AND detail_json IS NULL").run(NOT_SENT, proposalId, key);
}

/** Marks the conversion as sent (again) now, right before the create: an earlier "nothing converted" no longer counts. */
export function conversionSent(db: DB, proposalId: string, key: string, now: Date): void {
  db.prepare("UPDATE money_steps SET detail_json = NULL, updated_at = ? WHERE action_id = ? AND step = 'conversion' AND key = ? AND status = 'STARTED'").run(now.toISOString(), proposalId, key);
}

/** Records a conversion the look-up found, as the payment's own re-run would: the ledger has it, the step is done, its money is free. */
function recordFound(db: DB, c: Unanswered, found: Conversion, now: Date): void {
  const buy = fromCents(found.buyAmountCents), sell = fromCents(found.sellAmountCents), v = c.terms.conversion!;
  db.prepare("UPDATE fx_quotes SET used_by_conversion = ? WHERE quote_id = ? AND used_by_conversion IS NULL").run(c.key, v.quote_id);
  db.prepare("INSERT OR IGNORE INTO fx_conversions (conversion_id, quote_id, request_id, buy_amount, sell_amount, status, approval_sha256) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(found.conversionId, v.quote_id, c.key, buy, sell, found.status, c.sha);
  finishStep(db, c.proposalId, "conversion", { conversionId: found.conversionId, buyAmountCents: found.buyAmountCents, sellAmountCents: found.sellAmountCents, status: found.status, adopted: true }, now);
  releasePayout(db, c.key);
  answered(db, c.proposalId, now);
  audit(db, "awx-executor", "fx.adopted", found.conversionId, { quote_id: v.quote_id, request_id: c.key, buy: `${v.buy_currency} ${buy}`, sell: `${v.sell_currency} ${sell}`, status: found.status, approval_sha256: c.sha, by: "a look-up after its answer was lost" }, now);
}

/**
 * Asks the bank for the conversions it never answered for, read only, and records each answer. For one bill (`bill`),
 * every one of its own; else those whose payment can no longer be tried again itself. One that cannot be looked up
 * stays as it is and stops no other. Answers why each of those failed, by request id.
 */
export async function answerConversions(db: DB, bank: ConversionLookup, now: Date, bill?: LedgerBill): Promise<Map<string, string>> {
  const failed = new Map<string, string>();
  for (const c of unanswered(db)) {
    if (c.status === "EXECUTING" || !c.terms.conversion) continue;
    if (bill ? !sameBill(billOf(db, c.terms), bill) : c.status === "FAILED" && Date.parse(c.expiresAt) > now.getTime()) continue;
    let found: Conversion | undefined;
    try {
      found = await bank.findConversionByRequestId(c.key);
    } catch (e) {
      const why = lookupWords(e);
      failed.set(c.key, why);
      noteFailed(db, c, why, now);
      continue;
    }
    db.transaction(() => {
      // Its own payment may have run, or sent it again, while the bank was asked: then this answer is not about that.
      const still = unanswered(db).find((x) => x.key === c.key);
      if (!still || still.status === "EXECUTING" || still.sentAt !== c.sentAt) return;
      if (found) recordFound(db, still, found, now);
      else if (conversionOver(c.terms.conversion!.valid_to, still.sentAt, now)) recordNothingConverted(db, c.proposalId, c.key, "the bank holds no conversion under its request id, and its quote is over", now);
    })();
  }
  return failed;
}

/** Why a look-up failed, without the call's own trace id: the same failure reads the same every time. */
const lookupWords = (e: unknown): string => (e instanceof AirwallexError ? `the bank answered HTTP ${e.status}${e.code ? ` ${e.code}` : ""}` : failureWords(e)).slice(0, 200);

/** The invoices that wait for this payment, with their findings. */
function waiting(db: DB, proposalId: string): { id: string; findings: { code: string; level: string; detail: string }[] }[] {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get()) return [];
  return (db.prepare("SELECT id, findings_json FROM ap_invoices WHERE proposal_id = ?").all(proposalId) as { id: string; findings_json: string }[])
    .map((i) => ({ id: i.id, findings: JSON.parse(i.findings_json || "[]") as { code: string; level: string; detail: string }[] }));
}
const keepFindings = (db: DB, id: string, findings: object[], now: Date) =>
  db.prepare("UPDATE ap_invoices SET findings_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(findings), now.toISOString(), id);

/** The bank answered: what the invoice said about the conversion goes. */
export function answered(db: DB, proposalId: string, now: Date): void {
  for (const i of waiting(db, proposalId)) if (i.findings.some((f) => f.code === CONVERSION_UNANSWERED)) keepFindings(db, i.id, i.findings.filter((f) => f.code !== CONVERSION_UNANSWERED), now);
}

/** The look-up failed: a person reads it on the invoice, and the audit log has it once per reason. */
function noteFailed(db: DB, c: Unanswered, why: string, now: Date): void {
  const detail = `${wordsOf(c)}. Asking the bank again failed (${why}). Nothing is paid or converted for it until the bank answers; Purser asks again by itself`;
  db.transaction(() => {
    for (const i of waiting(db, c.proposalId)) {
      if (!i.findings.some((f) => f.code === CONVERSION_UNANSWERED && f.detail === detail)) keepFindings(db, i.id, [...i.findings.filter((f) => f.code !== CONVERSION_UNANSWERED), { code: CONVERSION_UNANSWERED, level: "review", detail }], now);
    }
    if (!db.prepare("SELECT 1 FROM audit_log WHERE event = 'fx.lookup_failed' AND subject = ? AND json_extract(payload_json, '$.why') = ?").get(c.key, why)) {
      audit(db, "system", "fx.lookup_failed", c.key, { proposal_id: c.proposalId, request_id: c.key, why }, now);
    }
  })();
}

/**
 * Why a plan may not convert for this bill now, or null: the bank is asked first. An unanswered conversion refuses it, and
 * so does one the bank made for the bill, not paid out since, whose money is not in yet: that money pays the bill.
 */
export async function convertRefusal(db: DB, bank: ConversionLookup, bill: LedgerBill, now: Date): Promise<string | null> {
  const failed = await answerConversions(db, bank, now, bill), open = unansweredRefusal(db, bill, undefined, failed);
  if (open) return open;
  const made = (db.prepare("SELECT conversion_id, request_id, status, buy_amount FROM fx_conversions").all() as { conversion_id: string; request_id: string; status: string; buy_amount: string }[]).filter((f) => !FINAL.has(f.status));
  for (const f of made) {
    const p = db.prepare(`SELECT terms_json FROM proposals WHERE kind IN ${KINDS} AND status <> 'EXECUTED' AND json_extract(terms_json, '$.conversion.request_id') = ?`).get(f.request_id) as { terms_json: string } | undefined;
    if (!p) continue;
    const terms = JSON.parse(p.terms_json) as PaymentTerms;
    if (!sameBill(billOf(db, terms), bill)) continue;
    let why = "";
    try {
      const at = await bank.findConversionByRequestId(f.request_id);
      if (at && FINAL.has(at.status)) {
        db.transaction(() => {
          if (db.prepare("UPDATE fx_conversions SET status = ? WHERE conversion_id = ? AND status = ?").run(at.status, f.conversion_id, f.status).changes === 1) audit(db, "system", "fx.conversion_status", f.conversion_id, { from: f.status, to: at.status, by: "look_up" }, now);
        })();
        continue;
      }
    } catch (e) { why = `, and asking the bank failed (${lookupWords(e)})`; }
    return `${terms.conversion!.buy_currency} ${f.buy_amount} was bought for this bill already and is not in yet (conversion ${f.conversion_id}, ${f.status}${why}); nothing more is converted for this bill until it is`;
  }
  return null;
}
