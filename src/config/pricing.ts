// What Purser costs, in one place: not set yet (the owner, 27 December 2026). The pilot prices of 12 November are gone:
// no customer had seen them. The business lines (PRICE_LINE in src/config/brand.ts: the README in full, /proof, the
// deck), docs/business/model.md and the tests read the one sentence from here, so no page can say a price of its own.
// When a price is decided it is put here, in whole euro cents, never floats.

import { FEE_BPS_CAP } from "../airwallex/platform.js";

export const PRICING = {
  /**
   * The platform fee: a small fee per payout, collected through Airwallex connected accounts. Its rate is not a price
   * set here: it is a percentage in the policy the CFO signs (platform.fee_bps, src/policy/rules.ts), and code never
   * lets it pass `capBps` (FEE_BPS_CAP, src/airwallex/platform.ts). What ran is in the two run records of 10 November;
   * the pages and docs read the test fees and the test payouts from them and label them test values.
   */
  platformFee: {
    name: "Platform fee",
    /** The first sandbox payout with a fee: a fixed test fee passed straight to the payout code. */
    runRecord: "docs/runs/2026-11-10-connected-accounts-sandbox.md",
    /** The end-to-end sandbox run later that day: the fee came from the test policy's rate. */
    e2eRecord: "docs/runs/2026-11-10-platform-e2e.md",
    /** The most the fee can be, in basis points of the payout: the ceiling the paying code enforces. */
    capBps: FEE_BPS_CAP,
    /** The rate in the test policy of the end-to-end run (src/e2e/setup.ts sets it from here). A test value, not a price. */
    testPolicyBps: 50,
  },
} as const;

/** Basis points as a percentage with two decimals: 50 is "0.50%". */
export function percentOfBps(bps: number): string {
  if (!Number.isFinite(bps) || bps < 0) throw new Error(`not a rate in basis points: ${bps}`);
  return `${(bps / 100).toFixed(2)}%`;
}

/** What the line about the price is called wherever it is said. */
export const PRICING_LABEL = "Price";
/** The one sentence about the price. Said word for word wherever the price comes up; it holds no figure. */
export const PRICING_LINE = "not set yet. The first pilots are free, with test money, and show what fits: a price per job, a subscription or a small fee per payout.";
/** The sentence with its label, as docs/business/model.md and docs/after-the-kit.md state it. */
export const PRICING_STATEMENT = /* @__PURE__ */ (() => `${PRICING_LABEL}: ${PRICING_LINE}` as const)();
