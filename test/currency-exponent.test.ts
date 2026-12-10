// P13-006: currency exponents and the FX slippage limit. Purser writes money as two-decimal hundredths; a currency with
// no minor unit (JPY) takes only whole units, one with three (KWD) is never paid, an unknown one is refused
// (src/lib/currencyExponent.ts). A conversion's signed maximum may be at most FX_MAX_SLIPPAGE_BPS above its indicative
// amount (src/treasury/fxCore.ts), refused when filed and again before the executor asks for a quote. Each refusal is
// checked where money would move: signed terms that break it never reach a transfer or a conversion.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { exponentProblem, minorUnits } from "../src/lib/currencyExponent.js";
import { payableCurrency, SWIFT_CURRENCIES } from "../src/payouts/routes.js";
import { createProposal } from "../src/policy/approvals.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { executeFxConversion } from "../src/executors/fxConversion.js";
import { FX_MAX_SLIPPAGE_BPS, slippageProblem } from "../src/treasury/fxCore.js";
import type { PayoutRail } from "../src/airwallex/port.js";
import { approveSigned } from "./support/signedApproval.js";

const now = new Date("2026-12-10T09:00:00Z");
const later = new Date(now.getTime() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");

/** A rail that records every call and answers balances only: nothing past a balance read may be reached. */
function recordingRail(): { rail: PayoutRail; calls: string[] } {
  const calls: string[] = [];
  const rail = new Proxy({}, {
    get: (_t, name: string) => async () => {
      calls.push(name);
      if (name === "balancesAll") return { EUR: { availableCents: 10_000_000, pendingCents: 0, reservedCents: 0 }, JPY: { availableCents: 10_000_000, pendingCents: 0, reservedCents: 0 } };
      if (name === "findConversionByRequestId" || name === "findTransferByRequestId") return undefined;
      throw new Error(`the rail was asked to ${name}`);
    },
  }) as unknown as PayoutRail;
  return { rail, calls };
}

function file(db: DB, terms: Record<string, unknown>): string {
  const p = createProposal(db, { terms: { schema: TERMS_SCHEMA, proposal_id: "P-PENDING", expires_at: later, ...terms } as Terms, createdBy: "treasury", assignId: true }, now);
  expect(approveSigned(db, p.proposal_id, now)).toBe("APPROVED");
  return p.proposal_id;
}

describe("currency exponents (ISO 4217)", () => {
  it("knows every SWIFT payout currency's minor units, and refuses to guess one it does not know", () => {
    for (const c of SWIFT_CURRENCIES) expect(minorUnits(c)).not.toBeNull();
    expect([minorUnits("EUR"), minorUnits("JPY"), minorUnits("KWD"), minorUnits("XYZ"), minorUnits("constructor")]).toEqual([2, 0, 3, null, null]);
  });

  it("takes any cent amount of a two-decimal currency and whole units of a zero-decimal one", () => {
    expect(exponentProblem(185_001, "EUR")).toBeNull();
    expect(exponentProblem(150_000, "JPY")).toBeNull();
  });

  it("refuses a fraction of a unit of a zero-decimal currency, any three-decimal currency, and an unknown one", () => {
    expect(exponentProblem(150_050, "JPY")).toBe("JPY has no minor unit (ISO 4217): 1500.50 is not a whole number of JPY");
    expect(exponentProblem(100, "KWD")).toBe("KWD has three decimals (ISO 4217) and Purser writes two: not every KWD amount can be said exactly, so nothing is paid in it");
    expect(exponentProblem(100, "XYZ")).toBe("XYZ is not a currency whose minor units Purser knows (ISO 4217); nothing is paid in it");
    expect(exponentProblem(-1, "EUR")).toBe("not a non-negative integer cent amount: -1");
    expect(exponentProblem(0.5, "EUR")).toBe("not a non-negative integer cent amount: 0.5");
  });

  it("pays only two-decimal currencies: JPY, KWD and unknown currencies are not payable", () => {
    expect(payableCurrency("EUR")).toBe(true);
    for (const c of ["JPY", "KWD", "BHD", "XYZ"]) expect(payableCurrency(c)).toBe(false);
  });

  it("a signed supplier payment of a fraction of a yen never reaches a transfer or a conversion", async () => {
    const db = openDb(":memory:");
    const id = file(db, { kind: "supplier_payment", invoice_no: "JP-1", vendor: "Kyoto Weaving KK", amount: "1500.50", currency: "JPY", method: "SWIFT", clearing: "SWIFT", beneficiary_id: "ben-jp", beneficiary_name: "Kyoto Weaving KK", account: "JP-0001", fee_reserve: "0.00", reference: "JP-1", reason: "goods_purchased", transfer_request_id: "00000000-0000-5000-8000-000000000001", balances_before: {}, floors: {}, evidence: [] });
    const { rail, calls } = recordingRail();
    await expect(executeSupplierPayment(db, rail, null, id, () => now)).rejects.toThrow(`${id}: JPY has no minor unit (ISO 4217): 1500.50 is not a whole number of JPY`);
    expect(calls.filter((c) => c !== "balancesAll")).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });

  it("a signed supplier payment converting into a three-decimal currency is refused the same way", async () => {
    const db = openDb(":memory:");
    const id = file(db, { kind: "supplier_payment", invoice_no: "KW-1", vendor: "Gulf Trading WLL", amount: "100.00", currency: "EUR", method: "SWIFT", clearing: "SWIFT", beneficiary_id: "ben-kw", beneficiary_name: "Gulf Trading WLL", account: "KW-0001", fee_reserve: "0.00", reference: "KW-1", reason: "goods_purchased", transfer_request_id: "00000000-0000-5000-8000-000000000002", conversion: { request_id: "c-1", quote_id: "q-1", client_rate: "0.33", valid_to: later, buy_currency: "EUR", buy_amount: "100.00", sell_currency: "KWD", sell_amount: "33.00" }, balances_before: {}, floors: {}, evidence: [] });
    const { rail, calls } = recordingRail();
    await expect(executeSupplierPayment(db, rail, null, id, () => now)).rejects.toThrow(/KWD has three decimals/);
    expect(calls.filter((c) => c !== "balancesAll")).toEqual([]);
  });
});

describe("the FX slippage limit", () => {
  it("allows a signed maximum up to the limit above the indicative amount, rounded up to the cent, and no further", () => {
    expect(FX_MAX_SLIPPAGE_BPS).toBe(200);
    expect(slippageProblem({ indicative_sell: "460.00", sell_max: "469.20", sell_currency: "EUR" })).toBeNull();
    expect(slippageProblem({ indicative_sell: "460.00", sell_max: "469.21", sell_currency: "EUR" })).toBe("the signed maximum EUR 469.21 is more than 2.00% above the indicative EUR 460.00 (at most EUR 469.20): the CFO's slippage limit");
    expect(slippageProblem({ indicative_sell: "0.01", sell_max: "0.02", sell_currency: "EUR" })).toBeNull();
    expect(slippageProblem({ indicative_sell: "0.01", sell_max: "0.03", sell_currency: "EUR" })).toBe("the signed maximum EUR 0.03 is more than 2.00% above the indicative EUR 0.01 (at most EUR 0.02): the CFO's slippage limit");
    expect(slippageProblem({ indicative_sell: "460.00", sell_max: "459.99", sell_currency: "EUR" })).toBe("the signed maximum EUR 459.99 is below the indicative EUR 460.00: a malformed conversion");
    expect(slippageProblem({ indicative_sell: "four", sell_max: "469.20", sell_currency: "EUR" })).toBe("the conversion's amounts are not two-decimal amounts");
  });

  it("a signed conversion whose maximum is past the limit asks for no quote and converts nothing", async () => {
    const db = openDb(":memory:");
    const id = file(db, { kind: "fx_conversion", buy_currency: "USD", buy_amount: "500.00", sell_currency: "EUR", sell_max: "480.00", indicative_sell: "460.00", indicative_rate: "0.92", rate_at: now.toISOString(), rate_source: "stand-in", conversion_request_id: "11111111-1111-4111-8111-111111111111", reason: "test", forecast_as_of: "2026-12-10", forecast_sha256: "0".repeat(64), money: "test money (Airwallex sandbox)" });
    const { rail, calls } = recordingRail();
    await expect(executeFxConversion(db, rail, id, () => now)).rejects.toThrow(`${id}: the signed maximum EUR 480.00 is more than 2.00% above the indicative EUR 460.00 (at most EUR 469.20): the CFO's slippage limit`);
    expect(calls).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM fx_conversions").get()).toEqual({ n: 0 });
  });

  it("a signed conversion into a zero-decimal currency for a fraction of a unit is refused before any quote", async () => {
    const db = openDb(":memory:");
    const id = file(db, { kind: "fx_conversion", buy_currency: "JPY", buy_amount: "1500.50", sell_currency: "EUR", sell_max: "9.30", indicative_sell: "9.20", indicative_rate: "0.0061", rate_at: now.toISOString(), rate_source: "stand-in", conversion_request_id: "22222222-2222-4222-8222-222222222222", reason: "test", forecast_as_of: "2026-12-10", forecast_sha256: "0".repeat(64), money: "test money (Airwallex sandbox)" });
    const { rail, calls } = recordingRail();
    await expect(executeFxConversion(db, rail, id, () => now)).rejects.toThrow(/JPY has no minor unit/);
    expect(calls).toEqual([]);
  });
});
