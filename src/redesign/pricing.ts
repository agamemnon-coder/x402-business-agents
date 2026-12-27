// The platform fee's own facts: what a fee per payout was in the two sandbox runs, read from their run records and
// labelled test values, and how it fits the percentage in the CFO's policy, in one line (feeLine), which
// docs/business/model.md and docs/after-the-kit.md say word for word. The /pricing page went on 13 November (it answers
// with a redirect to /business) and its code on 27 December 2026, with the pilot prices: no price is set.

import { PRICING, percentOfBps } from "../config/pricing.js";
import { repoText } from "./productPage.js";

export interface FeeRun { day: string; payout: string; fee: string; record: string }

/**
 * The connected-accounts run in the Airwallex sandbox: the payout made on a test company's behalf and the fee Airwallex
 * accepted with it, as its run record has them. Read from the record's own lines: its day from the heading, the two
 * amounts from the row of the payout call. A record that no longer says them is an error, never a guess.
 */
export function feeRun(text: string = repoText(PRICING.platformFee.runRecord)): FeeRun {
  const day = /^# [^\n]*\((\d{1,2} [A-Z][a-z]+) \d{4}\)/.exec(text)?.[1];
  // The payout's own row: "POST /transfers/create with x-on-behalf-of: EUR 5.00 … | … application_fees: EUR 0.05 (TRANSFER)".
  const row = /`POST \/transfers\/create` with `x-on-behalf-of`: (EUR \d+\.\d{2}),[^|\n]*application_fee_options[^|\n]*\|[^|\n]*`application_fees`: (EUR \d+\.\d{2}) \(TRANSFER\)/.exec(text);
  if (!day || !row || !/\*\*`PAID`\*\*/.test(text)) throw new Error(`${PRICING.platformFee.runRecord}: the payout, its fee or its day is not in the record as expected`);
  return { day, payout: row[1]!, fee: row[2]!, record: PRICING.platformFee.runRecord };
}

/**
 * The end-to-end run in the Airwallex sandbox later that day (three test companies): the one payout that went PAID and
 * the fee taken with it, read from that payout's row in the record's own table. Never a guess.
 */
export function e2eFeeRun(text: string = repoText(PRICING.platformFee.e2eRecord)): FeeRun {
  const day = /^# [^\n]*\((\d{1,2} [A-Z][a-z]+) \d{4}\)/.exec(text)?.[1];
  // "| SANDBOXTEST | `593c…`, EUR 4.84 | **PAID** (sandbox simulation SENT, PAID) | EUR 0.02, SETTLED, to `acct_…` | EUR 2.69 |"
  const row = /^\| [A-Z]+ \| `[0-9a-f-]+`, (EUR \d+\.\d{2}) \| \*\*PAID\*\*[^|\n]*\| (EUR \d+\.\d{2}), SETTLED,/m.exec(text);
  if (!day || !row) throw new Error(`${PRICING.platformFee.e2eRecord}: the paid payout, its fee or its day is not in the record as expected`);
  return { day, payout: row[1]!, fee: row[2]!, record: PRICING.platformFee.e2eRecord };
}

const centsOf = (eur: string) => Math.round(Number(eur.replace("EUR ", "")) * 100);

export interface FeeFacts { cap: string; fixed: FeeRun & { percent: string }; policy: FeeRun & { percent: string } }

/**
 * How the two test fees fit the percentage, worked out from the records and the code's own figures, never typed:
 * - the ceiling is the paying code's (PRICING.platformFee.capBps: FEE_BPS_CAP in src/airwallex/platform.ts);
 * - the first run passed a fixed fee straight to the payout code: its share of the payout is worked out here, and must
 *   be a whole number of basis points at or under the ceiling;
 * - the end-to-end run took the rate from its test policy (PRICING.platformFee.testPolicyBps, which src/e2e/setup.ts
 *   sets): that rate of the payout, rounded to the cent as the paying code rounds it (platformFeeCents in
 *   src/airwallex/binding.ts), must be the fee in the record.
 * A record or a rate that no longer fits is an error, so the line below is never wrong in silence.
 */
export function feeFacts(first: FeeRun = feeRun(), second: FeeRun = e2eFeeRun()): FeeFacts {
  const { capBps, testPolicyBps } = PRICING.platformFee;
  const fixedBps = (centsOf(first.fee) * 10_000) / centsOf(first.payout);
  if (!Number.isInteger(fixedBps) || fixedBps > capBps) throw new Error(`${first.record}: ${first.fee} on ${first.payout} is not a whole rate at or under the ceiling`);
  if (Math.round((centsOf(second.payout) * testPolicyBps) / 10_000) !== centsOf(second.fee)) throw new Error(`${second.record}: ${second.fee} is not ${percentOfBps(testPolicyBps)} of ${second.payout}, rounded to the cent`);
  return { cap: percentOfBps(capBps), fixed: { ...first, percent: percentOfBps(fixedBps) }, policy: { ...second, percent: percentOfBps(testPolicyBps) } };
}

/**
 * The one line that reconciles the fixed test fees with the percentage (the panel's review, 12 Nov). The same words in
 * docs/business/model.md and in docs/after-the-kit.md.
 */
export function feeLine(f: FeeFacts = feeFacts()): string {
  return `The fee is a percentage of each payout: the CFO signs the rate in the policy, and code keeps it at or under ${f.cap}, rounds it to the cent and sends it to Airwallex as a fixed amount. The two sandbox runs used test values, not prices: ${f.fixed.fee} on ${f.fixed.payout} (${f.fixed.percent}, a fixed test fee set for that run) and ${f.policy.fee} on ${f.policy.payout} (the test policy's ${f.policy.percent}, rounded to the cent).`;
}
