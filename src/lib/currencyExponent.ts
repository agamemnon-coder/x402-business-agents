// Currency exponents (ISO 4217 minor units) and what Purser's two-decimal money can say in each (P13-006).
//
// Purser writes every amount as integer hundredths of the major unit: cents in code, a two-decimal string in terms
// (src/lib/money.ts). That is exact for a currency with two minor units. For a currency with none (JPY, KRW, ...) the
// hundredths must be a whole number of units: "1500.50" JPY is no amount a bank can pay. For a currency with three
// (KWD, BHD, OMR, ...) two decimals cannot say every amount, so Purser pays none of them rather than round one. A
// currency not in this table is refused: no exponent is guessed.
//
// Payouts take two-decimal currencies only (src/payouts/routes.ts payableCurrency reads this table); this module is
// what says why, and what the executors re-check before any transfer (exponentProblem).

/** ISO 4217 minor units of the currencies Purser meets: every SWIFT payout currency, and the zero- and three-decimal ones. */
export const MINOR_UNITS: Readonly<Record<string, 0 | 2 | 3>> = {
  AUD: 2, CAD: 2, CHF: 2, CNY: 2, CZK: 2, DKK: 2, EUR: 2, GBP: 2, HKD: 2, HUF: 2, ILS: 2, NOK: 2, NZD: 2, PLN: 2, RON: 2,
  SEK: 2, SGD: 2, THB: 2, TRY: 2, USD: 2, ZAR: 2, INR: 2, MXN: 2, BRL: 2, AED: 2,
  JPY: 0, KRW: 0, CLP: 0, ISK: 0, VND: 0, UGX: 0, PYG: 0, XOF: 0, XAF: 0,
  KWD: 3, BHD: 3, OMR: 3, JOD: 3, TND: 3, LYD: 3, IQD: 3,
};

/** The currency's minor units, or null when Purser does not know them. */
export function minorUnits(currency: string): 0 | 2 | 3 | null {
  return Object.hasOwn(MINOR_UNITS, currency) ? MINOR_UNITS[currency]! : null;
}

/**
 * Why `cents` (hundredths of the major unit, Purser's form) is not an exact amount of `currency`, or null when it is:
 * an unknown currency, a three-decimal currency, or a fraction of a unit of a currency that has no minor unit.
 */
export function exponentProblem(cents: number, currency: string): string | null {
  if (!Number.isSafeInteger(cents) || cents < 0) return `not a non-negative integer cent amount: ${cents}`;
  const units = minorUnits(currency);
  if (units === null) return `${currency || "(no currency)"} is not a currency whose minor units Purser knows (ISO 4217); nothing is paid in it`;
  if (units === 3) return `${currency} has three decimals (ISO 4217) and Purser writes two: not every ${currency} amount can be said exactly, so nothing is paid in it`;
  if (units === 0 && cents % 100 !== 0) return `${currency} has no minor unit (ISO 4217): ${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")} is not a whole number of ${currency}`;
  return null;
}
