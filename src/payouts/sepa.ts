// SEPA as the default rail for a EUR payment to an IBAN in a SEPA country (30 Nov): the local EUR route of the payout
// guides (chooseRoute in ./routes.ts), on the invoice path as on the supplier path. What the rail is, is decided by the
// payee on file, never by the invoice alone:
//   - a payee on file with a SWIFT beneficiary is paid by SWIFT until a LOCAL beneficiary is added for it through the
//     payee-add flow (src/ap/vendors.ts, the CFO's passkey); Purser never re-routes an existing beneficiary on its own;
//   - a payee on file with a LOCAL beneficiary is paid on the local route, SEPA for EUR, when chooseRoute still gives it.
// The signed terms name the rail and the fee reserve, so a rail change is a change of terms: refused at execution like
// any other (src/executors/invoicePayment.ts payeeReason; the terms hash, src/policy/approvals.ts).
//
// The fee: for EUR on SEPA the default reserve (src/policy/rules.ts feeReserveDefaultCents, since the merge of 30 Nov)
// and the engine hold back what the sandbox really charged: EUR 2.69 on a EUR 4.84 SEPA payout, 10 November 2026
// (docs/runs/2026-11-10-platform-e2e.md; docs/go-live.md, "Live sandbox confirmation of fees"). The CFO's own
// `fee_reserve.LOCAL.EUR`, once set, wins. Pure but for the policy read.

import type { DB } from "../db/open.js";
import { toCents } from "../lib/money.js";
import { freeEurCents, planInvoice, type InvoicePlan, type TreasuryState } from "../policy/treasury.js";
import { chooseRoute, type Method } from "./routes.js";

/** Airwallex sandbox's fee on a EUR SEPA payout, 10 November 2026 (docs/runs/2026-11-10-platform-e2e.md). */
export const SEPA_FEE_ESTIMATE_EUR_CENTS = 269;

/** The CFO's own reserve for a LOCAL EUR payout, when one is set (settings `fee_reserve.LOCAL.EUR`); null otherwise. */
function cfoLocalEurReserve(db: DB): number | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'fee_reserve.LOCAL.EUR'").get() as { value: string } | undefined;
  if (!row || row.value.trim() === "") return null;
  try { return toCents(row.value); } catch { return null; }
}

/** What is held back for a SEPA payout's fee: the CFO's `fee_reserve.LOCAL.EUR` once set, else the sandbox's EUR 2.69. */
export function sepaFeeReserveCents(db: DB): number {
  return cfoLocalEurReserve(db) ?? SEPA_FEE_ESTIMATE_EUR_CENTS;
}

/** The route the payout guides give a EUR (or other) payment to this IBAN: LOCAL (SEPA for EUR) or SWIFT, or why none. */
export function routeForIban(iban: string, currency: string): ReturnType<typeof chooseRoute> {
  const i = iban.replace(/\s+/g, "").toUpperCase();
  return chooseRoute({ country: i.slice(0, 2), currency, accountName: "on file", iban: i });
}

/** The rail an invoice to a payee on file is paid on, the clearing it names, and the fee reserve the terms carry. */
export type InvoiceRail = { ok: true; method: Method; clearing: string | null } | { ok: false; reason: string };

/**
 * The rail for an invoice paid to the payee on file (`onFile`, the beneficiary's method in the ledger):
 * - SWIFT on file: SWIFT, whatever the IBAN's country (never re-routed without a payee change the CFO signs);
 * - LOCAL on file: the local route, when the guides still give one for this IBAN and currency (SEPA for EUR); a LOCAL
 *   beneficiary that cannot carry it (another currency, a country outside SEPA) is refused, never sent by SWIFT instead.
 */
export function invoiceRail(onFile: string | null | undefined, iban: string, currency: string): InvoiceRail {
  if (onFile !== "LOCAL") return { ok: true, method: "SWIFT", clearing: null };
  const r = routeForIban(iban, currency);
  if (!r.ok) return { ok: false, reason: r.reason };
  if (r.route.method !== "LOCAL") {
    return { ok: false, reason: `the payee's account on file is a local (SEPA) beneficiary, but a ${currency} payment to an IBAN in ${r.route.country} goes by ${r.route.method}; nothing is planned until a person adds the account for that route` };
  }
  return { ok: true, method: "LOCAL", clearing: r.route.clearing ?? "SEPA" };
}

/** The fee reserve the invoice path signs for on this rail, given the SWIFT reserve it would hold otherwise. */
export function invoiceFeeReserveCents(db: DB, method: Method, swiftReserveCents: number): number {
  return method === "LOCAL" ? sepaFeeReserveCents(db) : swiftReserveCents;
}

/**
 * The invoice path's plan on its rail: SWIFT is src/policy/treasury.ts planInvoice as before (its reserve at least the
 * EUR 20.00 ceiling); SEPA is the same plan with SEPA's own reserve, which that function refuses as below SWIFT's.
 */
export function planInvoiceOnRail(invoiceEurCents: number, s: TreasuryState, feeReserve: number, method: Method): InvoicePlan {
  if (method === "SWIFT") return planInvoice(invoiceEurCents, s, feeReserve);
  if (!Number.isSafeInteger(invoiceEurCents) || invoiceEurCents <= 0) throw new Error(`bad invoice amount: ${invoiceEurCents}`);
  if (!Number.isSafeInteger(feeReserve) || feeReserve < 0) throw new Error(`bad fee reserve: ${feeReserve}`);
  const need = invoiceEurCents + feeReserve;
  const free = freeEurCents(s);
  if (free < 0) return { kind: "underfunded", needEurCents: need, freeEurCents: free };
  if (free >= need) return { kind: "pay_from_eur", needEurCents: need, freeEurCents: free };
  return { kind: "convert_shortfall", needEurCents: need, freeEurCents: free, buyEurCents: need - free };
}

/** The rail a payment's terms name, as the cash check calls it. */
export const cashRailOf = (method: unknown): "bank_swift" | "bank_local" => (method === "LOCAL" ? "bank_local" : "bank_swift");
