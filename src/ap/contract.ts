// What a contract says a supplier's invoice asks, where the engine holds one (Kit 11's licence fee, src/config/policy.ts).
// Pure: src/ap/checks.ts asks it for the ledger's case, src/rob/judge.ts for /rob's bill in the browser.
import { CONTRACTED_EUR_CENTS } from "../config/policy.js";
import { fromCents } from "../lib/money.js";
import { skeleton } from "../policy/fraudCore.js";
import type { ExpectedAmount } from "./checkerCore.js";

export function contractExpected(vendor: string): ExpectedAmount | null {
  const cents = Object.entries(CONTRACTED_EUR_CENTS).find(([name]) => skeleton(name) === skeleton(vendor))?.[1];
  return cents !== undefined ? { source: "contract", currency: "EUR", amount: fromCents(cents) } : null;
}
