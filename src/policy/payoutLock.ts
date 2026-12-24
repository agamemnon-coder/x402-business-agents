// One lock and one ledger of money spoken for, for every executor that pays out over Airwallex (Kit 11's invoice
// payments and the supplier payments). A payment reads Airwallex's balances, judges its floor against them and what
// other payments already hold, and holds its own money, all under the lock; so two payments executed at the same time,
// by either executor, never both count the same free money (red team round 3: two Kit 11 payments, or one of each,
// in parallel both broke the EUR floor). In this process: the runner executes the approvals.

import type { DB } from "../db/open.js";
import { ledgerKey } from "../db/sameLedger.js";

/**
 * One queue per ledger. Several companies' engines share one process (Purser Cloud's Durable Objects in one isolate):
 * with one queue for all, a payment of one company that never ended (its object was reset while it read a balance)
 * stopped every other company's payments there. Two handles on one ledger (one file, one object's storage) share one.
 */
const queues = new WeakMap<object, Promise<unknown>>();

/** Runs `fn` when every earlier payout step under this ledger's lock is done; the next waits for it. */
export function exclusive<T>(db: DB, fn: () => Promise<T> | T): Promise<T> {
  const ledger = ledgerKey(db);
  const run = (queues.get(ledger) ?? Promise.resolve()).then(fn, fn);
  queues.set(ledger, run.then(() => undefined, () => undefined));
  return run;
}

/**
 * Holds money for a payment being executed (a conversion on its way, a payout not yet written), under its own key. A
 * key held before by another proposal becomes this one's (30 Nov: two plans of one bill's attempt share the payout's
 * request id, src/payouts/requestId.ts), so the hold is counted, and found stuck, by the proposal that holds it now.
 */
export function holdPayout(db: DB, proposalId: string, key: string, currency: string, cents: number): void {
  db.prepare("INSERT INTO payout_reservations (key, proposal_id, currency, cents, status, updated_at) VALUES (?, ?, ?, ?, 'HELD', ?) ON CONFLICT(key) DO UPDATE SET proposal_id = excluded.proposal_id, currency = excluded.currency, cents = excluded.cents, status = 'HELD', updated_at = excluded.updated_at")
    .run(key, proposalId, currency, Math.max(0, cents), new Date().toISOString());
}

/** Lets a hold go: the money is now counted elsewhere (a conversion recorded, a payout row written) or never moved. */
export function releasePayout(db: DB, key: string): void {
  db.prepare("UPDATE payout_reservations SET status = 'RELEASED', updated_at = ? WHERE key = ? AND status = 'HELD'").run(new Date().toISOString(), key);
}

/**
 * Whether a FAILED payment, or a line of this batch, has a conversion whose answer was lost, while its time lasts: the
 * step is STARTED and its money is still held under the conversion's own request id, so the bank may have made it. Only
 * that payment's own re-run looks it up. Until its time is over it is not closed (src/policy/sendBack.ts) and its invoice
 * is not offered again (src/ap/pay.ts): a new payment would convert a second time.
 */
export function conversionUnderWay(db: DB, proposalId: string, now: Date): boolean {
  return (db.prepare(`SELECT p.expires_at FROM payout_reservations r JOIN money_steps m ON m.action_id = r.proposal_id AND m.step = 'conversion' AND m.key = r.key
    JOIN proposals p ON p.proposal_id = r.proposal_id
    WHERE (r.proposal_id = @id OR r.proposal_id IN (SELECT proposal_id FROM batch_lines WHERE batch_id = @id)) AND r.status = 'HELD' AND m.status = 'STARTED' AND p.status = 'FAILED'`)
    .all({ id: proposalId }) as { expires_at: string }[]).some((r) => Date.parse(r.expires_at) > now.getTime());
}

/** What executing payments hold in this currency (one payment's own holds can be left out). */
export function heldPayoutCents(db: DB, currency: string, exceptProposalId?: string): number {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payout_reservations'").get()) return 0;
  return (db.prepare("SELECT COALESCE(SUM(cents), 0) AS c FROM payout_reservations WHERE status = 'HELD' AND currency = ? AND proposal_id <> ?").get(currency, exceptProposalId ?? "") as { c: number }).c;
}

/**
 * Purser's fees this currency still owes: a fee goes with its payout (application_fee_options), so from the moment the
 * payout is written until Airwallex has it (the row still SUBMITTING) the fee stays spoken for, like the payout itself;
 * once Airwallex has the payout, both have left the available balance it reports. One payment's own fee can be left out.
 */
export function owedPlatformFeeCents(db: DB, currency: string, exceptProposalId?: string): number {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'platform_fees'").get()) return 0;
  const rows = db.prepare(`SELECT f.amount FROM platform_fees f JOIN transfers t ON t.request_id = f.payout_request_id
    WHERE f.currency = ? AND f.proposal_id <> ? AND f.status = 'DUE' AND t.status = 'SUBMITTING'`)
    .all(currency, exceptProposalId ?? "") as { amount: string }[];
  return rows.reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0);
}
