// The conversion step of a payment (invoicePayment.ts, supplierPayment.ts), run so that the bank converts once for a
// bill (src/policy/conversions.ts): the create is sent only when no earlier send can still be made, and "nothing was
// converted" is written down only when that is known.
import { AirwallexError } from "../airwallex/client.js";
import { ActCapReached, ActOff, HeldBeforeCreate, refusedOutright } from "../airwallex/routedRail.js";
import type { Conversion } from "../airwallex/port.js";
import type { DB } from "../db/open.js";
import { recordExceptions } from "../finance/exceptions.js";
import { conversionNotSent, conversionOver, conversionSent, conversionUnanswered, recordNothingConverted } from "../policy/conversions.js";

/** The stand-in bank's refusals, which carry a code and no HTTP status. */
const STAND_IN_REFUSALS: ReadonlySet<string> = new Set(["expired_quote", "invalid_quote", "balance_insufficient"]);

/** Whether this error says for certain that the create made nothing: refused outright, or never sent. Anything else does not say. */
export const nothingMade = (e: unknown): boolean =>
  refusedOutright(e) || e instanceof HeldBeforeCreate || e instanceof ActOff || e instanceof ActCapReached
  || (!(e instanceof AirwallexError) && STAND_IN_REFUSALS.has(String((e as { code?: unknown } | null)?.code)));

/**
 * A payout row that stands before its exchange is on record: only in a ledger put back to an earlier copy, which was told
 * that this payment went to the bank (src/payouts/sentBeforeRestore.ts). Its bill's later payments are then looked up
 * before the exchange as well, and so is the exchange itself, which the bank may have made.
 */
export const sentBeforeExchange = (db: DB, t: { transfer_request_id: string; conversion?: { request_id: string } | null }): boolean => !!t.conversion
  && !!db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(t.transfer_request_id) && !db.prepare("SELECT 1 FROM fx_conversions WHERE request_id = ?").get(t.conversion.request_id);

export interface Convert {
  proposalId: string; requestId: string; validTo: string;
  /** Whether the step was started before this run (src/policy/saga.ts step), or the ledger was put back (sentBeforeExchange). */
  retry: boolean;
  now: () => Date;
  find: () => Promise<Conversion | undefined>;
  /** What the host asks before the checks below (./beforeCreate.ts askedFirst); what it refuses goes to `before`. */
  first: () => Promise<string | null>;
  /** The checks right before the create (holds; on a retry, the floor and the hold on its money again), and `kept`: why it may not be made, from `first`. */
  before: (again: boolean, kept: string | null) => Promise<void> | void;
  create: () => Promise<Conversion>;
}

export async function convertOnce(db: DB, c: Convert): Promise<{ conversionId: string; buyAmountCents: number; sellAmountCents: number; status: string; adopted: boolean }> {
  // An earlier run may have sent it: only a look-up answers, whatever this run is told from here on.
  const open = c.retry && conversionUnanswered(db, c.proposalId);
  const sentAt = c.retry ? (db.prepare("SELECT updated_at FROM money_steps WHERE action_id = ? AND step = 'conversion'").get(c.proposalId) as { updated_at: string }).updated_at : "";
  const out = (m: Conversion, adopted: boolean) => ({ conversionId: m.conversionId, buyAmountCents: m.buyAmountCents, sellAmountCents: m.sellAmountCents, status: m.status, adopted });
  if (c.retry) {
    const found = await c.find();
    if (found) return out(found, true);
  }
  // Said before the wait: a run that ends in it leaves no question for the bank, and its payment can be closed (src/policy/saga.ts).
  if (!open) conversionNotSent(db, c.proposalId, c.requestId);
  const kept = await c.first();
  if (c.retry && Date.parse(c.validTo) <= c.now().getTime()) {
    if (open && conversionOver(c.validTo, sentAt, c.now())) recordNothingConverted(db, c.proposalId, c.requestId, "the bank holds no conversion under its request id, and its quote is over", c.now());
    throw new Error(`the conversion's quote expired at ${c.validTo}; nothing more is converted on this approval, a new proposal is needed`);
  }
  const nothing = (e: unknown) => { if (!open) recordNothingConverted(db, c.proposalId, c.requestId, (e as Error).message, c.now()); };
  try { await c.before(c.retry, kept); } catch (e) { nothing(e); throw e; }
  conversionSent(db, c.proposalId, c.requestId, c.now());
  try { return out(await c.create(), false); } catch (e) { if (nothingMade(e)) nothing(e); throw e; }
}

/** A payout was taken over whose own exchange is in no book here: it was made in a life that this ledger forgot. Open for a person, like every other difference with the bank (src/finance/exceptions.ts). */
export function noteExchangeMissing(db: DB, t: { proposal_id: string; conversion?: { sell_currency: string; buy_currency: string; buy_amount: string } | null }, transferId: string, now: Date): void {
  recordExceptions(db, [{
    area: "airwallex ledger", ref: transferId, ledger: `${t.proposal_id}: its payout was taken over, and no exchange for it is in the books`,
    outside: `the payout went out, so an exchange from ${t.conversion?.sell_currency ?? "another currency"} to ${t.conversion?.buy_currency ?? "its own"} may have been made for it: look it up at Airwallex and add it to the books`,
  }], now);
}
