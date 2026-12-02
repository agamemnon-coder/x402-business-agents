// Purser as an Airwallex platform, the part the policy and the executors read (2 December, out of
// src/airwallex/platform.ts so the money path's core does not import the platform's API client): the switches, the
// connected account's id format and the cap on Purser's fee. Pure: no client, no network. src/airwallex/platform.ts
// re-exports all of it, so its importers are unchanged.

/** An Airwallex account id as the platform docs write it (acct_…); nothing else may go into a header or a row. */
export const ACCOUNT_ID = /^acct_[A-Za-z0-9_-]{4,64}$/;

export const platformOn = (env: Record<string, string | undefined> = process.env) => env.AIRWALLEX_PLATFORM === "on";
export const platformFeeOn = (env: Record<string, string | undefined> = process.env) => platformOn(env) && env.AIRWALLEX_PLATFORM_FEE === "on";

/**
 * Purser's fee per payout, at most this many basis points (1.00%), whatever the CFO policy says (red team 6: a fee of
 * 10000 bps doubled every payout). The CFO sets the fee within it as policy (platform.fee_bps), with Face ID.
 */
export const FEE_BPS_CAP = 100;
