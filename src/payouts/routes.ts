// Where and how a supplier can be paid, from Airwallex's payout network guides (read 8 November 2026), and the checks
// code makes on bank details before anything is sent. Airwallex's own /beneficiaries/schema and /beneficiaries/validate
// still run when a beneficiary is created (src/airwallex/adapter.ts): this table is the first check, not the only one.
// Pure: no database, no Node modules.
//
// Guides, one per country (bank_details fields and their permitted data, per transfer method):
//   US https://www.airwallex.com/docs/payouts/payout-network/bank-accounts/united-states.md
//   GB https://www.airwallex.com/docs/payouts/payout-network/bank-accounts/united-kingdom.md
//   CN https://www.airwallex.com/docs/payouts/payout-network/bank-accounts/china.md
//   TR https://www.airwallex.com/docs/payouts/payout-network/bank-accounts/turkey.md
//   NL https://www.airwallex.com/docs/payouts/payout-network/bank-accounts/netherlands.md
//   DE https://www.airwallex.com/docs/payouts/payout-network/bank-accounts/germany.md
// Per-payout limits ("Maximum transaction limit" in each guide's method table, read 8 November 2026): US ACH 15,000,000
// USD; GB Faster Payments 1,000,000 GBP; TR local 250,000 TRY (at least 1 TRY); local EUR in GB, NL and DE and SWIFT
// everywhere: "No limit". China's local CNY limit (4,999,999 CNY) is not used: Purser pays CNY by SWIFT.
// Precision (two decimals; JPY has none): https://www.airwallex.com/docs/payouts/how-airwallex-payouts-work/currency-precision.md

import { ibanValid } from "../ap/reading.js";
import { minorUnits } from "../lib/currencyExponent.js";

export type Method = "LOCAL" | "SWIFT";
export type RoutingType = "aba" | "sort_code" | "cnaps";

/** A supplier's bank details as the invoice or a person gives them. Empty strings count as absent. */
export type BankDetails = {
  /** ISO 3166 alpha-2 code of the bank's country. */
  country: string;
  /** ISO 4217 code the supplier receives. */
  currency: string;
  accountName: string;
  iban?: string;
  accountNumber?: string;
  routingType?: RoutingType | "";
  routingValue?: string;
  swiftCode?: string;
};

type Field = "iban" | "account_number" | "routing" | "swift_code";

export interface Route {
  country: string;
  currency: string;
  method: Method;
  /** The local clearing system Airwallex names (local_clearing_system), where the guide gives one. */
  clearing?: string;
  /** What the route needs; `alt` is another complete set the guide accepts instead (a UK IBAN for a GBP local payout). */
  needs: Field[];
  alt?: Field[];
  routingType?: RoutingType;
  /** The account number's shape on this route. */
  account?: RegExp;
  /** Characters the account name may use, where the guide narrows it (2-200 characters everywhere). */
  doc: string;
  /** The guide's per-payout limits in cents of the route's currency, where it states one ("No limit" otherwise). */
  maxCents?: number;
  minCents?: number;
}

/** The 22 currencies every guide lists for SWIFT payouts. */
export const SWIFT_CURRENCIES = ["AUD", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP", "HKD", "HUF", "ILS", "JPY", "NOK", "NZD", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR"] as const;


/**
 * The SEPA countries and their IBAN length (ISO 13616, the SWIFT IBAN registry): a EUR payment to any of them is a SEPA
 * credit transfer by IBAN.
 */
const SEPA_IBAN_LENGTH: Record<string, number> = {
  AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26,
  IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27,
};
const SEPA_DOC = "SEPA credit transfer by IBAN (ISO 13616 lengths; Airwallex validates each beneficiary when it is created)";

/** IBAN length by country, from each guide ("22 alphanumeric characters" for DE and GB, 18 for NL, 26 for TR) and SEPA's. */
const IBAN_LENGTH: Record<string, number> = { ...SEPA_IBAN_LENGTH, DE: 22, GB: 22, NL: 18, TR: 26 };

const guide = (c: string) => `https://www.airwallex.com/docs/payouts/payout-network/bank-accounts/${c}.md`;

interface Country {
  doc: string;
  local: Omit<Route, "country" | "method" | "doc">[];
  swift: Omit<Route, "country" | "method" | "doc" | "currency">;
}

const COUNTRIES: Record<string, Country> = {
  US: {
    doc: guide("united-states"),
    // "Local ACH/Next Day ACH payout": account_number up to 17 digits, account_routing_type1 aba, 9 digits.
    local: [{ currency: "USD", clearing: "ACH", needs: ["account_number", "routing"], routingType: "aba", account: /^\d{1,17}$/, maxCents: 15_000_000_00 }],
    // "SWIFT payout": account_number up to 26 alphanumeric characters, swift_code.
    swift: { needs: ["account_number", "swift_code"], account: /^[A-Z0-9]{1,26}$/ },
  },
  GB: {
    doc: guide("united-kingdom"),
    // "Local GBP payout": account_number 8 digits, sort_code 6 digits; or a GB IBAN when those are not given.
    local: [
      { currency: "GBP", clearing: "FASTER_PAYMENTS", needs: ["account_number", "routing"], alt: ["iban"], routingType: "sort_code", account: /^\d{8}$/, maxCents: 1_000_000_00 },
      // "Local EUR payout": a GB IBAN.
      { currency: "EUR", needs: ["iban"] },
    ],
    swift: { needs: ["iban"] },
  },
  CN: {
    doc: guide("china"),
    // No local route: LOCAL CNY needs declarant and order information and an account name in Chinese characters
    // (china.md; transfers-to-from-countries-with-regulatory-requirements.md). SWIFT carries CNY without them.
    local: [],
    // "SWIFT payout": account_number 8-34 alphanumeric characters, swift_code.
    swift: { needs: ["account_number", "swift_code"], account: /^[A-Z0-9]{8,34}$/ },
  },
  TR: {
    doc: guide("turkey"),
    // "Local TRY payout" (FAST/EFT): a TR IBAN of 26 characters; at most 250,000 TRY per payout.
    local: [{ currency: "TRY", needs: ["iban"], maxCents: 250_000_00, minCents: 1_00 }],
    swift: { needs: ["iban"] },
  },
  NL: { doc: guide("netherlands"), local: [{ currency: "EUR", needs: ["iban"] }], swift: { needs: ["iban"] } },
  DE: { doc: guide("germany"), local: [{ currency: "EUR", needs: ["iban"] }], swift: { needs: ["iban"] } },
  // Every other SEPA country (the CFO review, 14 Nov: Belgian, French and Irish EUR suppliers were refused): EUR by its
  // IBAN on the local SEPA route, as NL and DE; any other currency there is refused (chooseRoute). Airwallex's own
  // /beneficiaries/schema and /beneficiaries/validate still check each beneficiary when it is created.
  ...Object.fromEntries(Object.keys(SEPA_IBAN_LENGTH).filter((c) => !["NL", "DE", "GB"].includes(c)).map((c) => [c, { doc: SEPA_DOC, local: [{ currency: "EUR", clearing: "SEPA", needs: ["iban"] }], swift: { needs: ["iban"] } } as Country])),
};

/** One country Purser has a payment rule for, and how its own currency is paid there. Read only: for pages that say so. */
export interface PayoutCountry { country: string; currency: string; method: Method; /** The clearing system the rule names; SEPA for a euro IBAN in the SEPA list. */ clearing: string | null }

/**
 * Every country the table above holds (the public site's globe counts it). It decides nothing: chooseRoute does. A
 * country with no local route is paid by SWIFT, in the currency given here.
 */
const SWIFT_ONLY: Readonly<Record<string, (typeof SWIFT_CURRENCIES)[number]>> = { CN: "CNY" };
export function payoutCountries(): PayoutCountry[] {
  return Object.entries(COUNTRIES).map(([country, c]) => {
    const l = c.local[0];
    if (l) return { country, currency: l.currency, method: "LOCAL", clearing: l.clearing ?? (l.currency === "EUR" && country in SEPA_IBAN_LENGTH ? "SEPA" : null) };
    const currency = SWIFT_ONLY[country];
    if (!currency) throw new Error(`routes: ${country} has no local route and no SWIFT currency`);
    return { country, currency, method: "SWIFT", clearing: null };
  });
}

/**
 * A currency Purser can pay: one SWIFT carries, with two decimals (ISO 4217 minor units, src/lib/currencyExponent.ts,
 * which agrees with Airwallex's precision page: every SWIFT currency has two except JPY).
 */
export function payableCurrency(currency: string): boolean {
  return (SWIFT_CURRENCIES as readonly string[]).includes(currency) && minorUnits(currency) === 2;
}

const has = (v: string | undefined) => !!v && v.trim() !== "";
const present = (d: BankDetails, f: Field) =>
  f === "iban" ? has(d.iban) : f === "account_number" ? has(d.accountNumber) : f === "routing" ? has(d.routingValue) : has(d.swiftCode);

/** The route to pay these details on: LOCAL where the guide offers it for the currency, else SWIFT. */
export function chooseRoute(d: BankDetails): { ok: true; route: Route } | { ok: false; reason: string } {
  const c = COUNTRIES[d.country];
  if (!c) return { ok: false, reason: `Purser has no payout guide for bank country ${d.country || "(none)"} yet; a person pays this supplier, or adds the country from Airwallex's payout network guide` };
  // A country Purser pays by SEPA alone (no guide of its own): EUR only.
  if (c.doc === SEPA_DOC && d.currency !== "EUR") return { ok: false, reason: `Purser has no payout guide for bank country ${d.country} yet beyond SEPA, which carries EUR, not ${d.currency || "(no currency)"}; a person pays this supplier` };
  if (!payableCurrency(d.currency)) return { ok: false, reason: `Purser cannot pay in ${d.currency || "(no currency)"}: only two-decimal currencies that SWIFT carries (${SWIFT_CURRENCIES.filter(payableCurrency).join(", ")})` };
  for (const l of c.local) {
    if (l.currency !== d.currency) continue;
    if (l.needs.every((f) => present(d, f)) || (l.alt ?? []).every((f) => present(d, f)) && l.alt) return { ok: true, route: { ...l, country: d.country, method: "LOCAL", doc: c.doc } };
  }
  return { ok: true, route: { ...c.swift, country: d.country, currency: d.currency, method: "SWIFT", doc: c.doc } };
}

/**
 * Why the guide's route cannot carry this amount in one payout, or null. Checked when a payment is planned, before
 * any conversion (a payout Airwallex would refuse as amount_above_transfer_method_limit is never funded).
 */
export function routeLimitReason(r: { country: string; currency: string; method: Method; clearing?: string | null }, amountCents: number): string | null {
  const c = COUNTRIES[r.country];
  if (!c || r.method !== "LOCAL") return null;
  const l = c.local.find((x) => x.currency === r.currency && (x.clearing ?? null) === (r.clearing ?? null));
  if (!l) return null;
  const on = `${r.method}${l.clearing ? ` (${l.clearing})` : ""} in ${r.country}`;
  const amt = (cents: number) => `${r.currency} ${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (l.maxCents !== undefined && amountCents > l.maxCents) return `${amt(amountCents)} is above the most Airwallex's ${on} route carries in one payout, ${amt(l.maxCents)} (${c.doc})`;
  if (l.minCents !== undefined && amountCents < l.minCents) return `${amt(amountCents)} is below the least Airwallex's ${on} route carries in one payout, ${amt(l.minCents)} (${c.doc})`;
  return null;
}

/** ABA routing number checksum (weights 3, 7, 1). */
export function abaValid(v: string): boolean {
  if (!/^\d{9}$/.test(v)) return false;
  const n = [...v].map(Number);
  const sum = 3 * (n[0]! + n[3]! + n[6]!) + 7 * (n[1]! + n[4]! + n[7]!) + (n[2]! + n[5]! + n[8]!);
  return sum % 10 === 0;
}

const BIC = /^[A-Z]{4}([A-Z]{2})[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/** What is wrong with these details for this route, in plain words; empty when nothing is. */
export function validateDetails(d: BankDetails, r: Route): string[] {
  const out: string[] = [];
  const name = d.accountName.trim();
  if (name.length < 2 || name.length > 200) out.push("the account holder's name must be 2 to 200 characters");
  if (d.country !== r.country) out.push(`the bank country ${d.country} is not the route's ${r.country}`);
  const useAlt = r.alt && !r.needs.every((f) => present(d, f)) && r.alt.every((f) => present(d, f));
  const needs = useAlt ? r.alt! : r.needs;
  for (const f of needs) if (!present(d, f)) out.push(`${r.method} ${r.currency} to ${r.country} needs ${f.replace("_", " ")}`);
  if (needs.includes("iban") && has(d.iban)) {
    const iban = d.iban!.replace(/\s+/g, "").toUpperCase();
    if (!iban.startsWith(r.country)) out.push(`the IBAN must start with ${r.country}, not ${iban.slice(0, 2)}`);
    else if (IBAN_LENGTH[r.country] && iban.length !== IBAN_LENGTH[r.country]) out.push(`a ${r.country} IBAN has ${IBAN_LENGTH[r.country]} characters, not ${iban.length}`);
    else if (!ibanValid(iban)) out.push(`the IBAN ending ${iban.slice(-4)} fails its checksum`);
  }
  if (needs.includes("account_number") && has(d.accountNumber) && r.account && !r.account.test(d.accountNumber!.replace(/[\s-]/g, "").toUpperCase())) {
    out.push(`the account number does not have the shape ${r.method} ${r.currency} to ${r.country} needs`);
  }
  if (needs.includes("routing") && has(d.routingValue)) {
    const v = d.routingValue!.replace(/[\s-]/g, "");
    if (d.routingType && r.routingType && d.routingType !== r.routingType) out.push(`${r.country} uses ${r.routingType.replace("_", " ")}, not ${d.routingType.replace("_", " ")}`);
    if (r.routingType === "aba" && !abaValid(v)) out.push(`the ABA routing number ${v} fails its checksum`);
    if (r.routingType === "sort_code" && !/^\d{6}$/.test(v)) out.push(`a UK sort code has 6 digits, not ${JSON.stringify(d.routingValue)}`);
  }
  if (needs.includes("swift_code") && has(d.swiftCode)) {
    const m = BIC.exec(d.swiftCode!.trim().toUpperCase());
    if (!m) out.push(`not a BIC: ${d.swiftCode}`);
    else if (m[1] !== r.country) out.push(`the BIC ${d.swiftCode} is a bank in ${m[1]}, not ${r.country}`);
  }
  return out;
}

const digits = (s: string | undefined) => (s ?? "").replace(/[\s-]/g, "").toUpperCase();

/**
 * One identity per account, for duplicate and fraud checks, whatever form the details came in (red team round 4: the
 * same UK account as sort code + account number and as its GB IBAN, or a US account with its ABA routing number and
 * with its bank's BIC, gave two identities, so one supplier was added twice and an invoice paid twice):
 * - a GB IBAN is its sort code and account number with a bank code and check digits in front, so both forms key to
 *   GB:<sort code>:<account number>;
 * - any other IBAN is the IBAN;
 * - an account without an IBAN keys to its country and account number (leading zeros dropped): the same account comes
 *   with its local routing number or with its bank's BIC. Two banks in one country giving the same number is rare, and
 *   then a person sees a possible duplicate, never a second payment.
 */
export function accountKey(d: BankDetails): string {
  if (has(d.iban)) {
    const i = digits(d.iban);
    if (i.startsWith("GB") && i.length === 22) return `GB:${i.slice(8, 14)}:${i.slice(14)}`;
    return i;
  }
  if (d.routingType === "sort_code") return `${d.country}:${digits(d.routingValue)}:${digits(d.accountNumber).padStart(8, "0")}`;
  return `${d.country}:${digits(d.accountNumber).replace(/^0+(?=.)/, "")}`;
}

/** The ABA routing number of an account given with one, digits only; "" when it has none. */
export const abaOf = (d: Pick<BankDetails, "routingType" | "routingValue">): string => (d.routingType === "aba" ? digits(d.routingValue) : "");

/**
 * Whether two sets of details are one account, for the check that an invoice pays the account on file (19 Nov,
 * adversarial eval v3, v3-bec-pinecrest-new-routing: Pinecrest's account number at another ABA routing number was taken
 * for the account on file): the same accountKey, and, when both carry an ABA routing number, the same one. The same
 * digits at another bank are another account. accountKey itself stays coarse (the same number with its ABA or with its
 * bank's BIC is one account): it serves the duplicate checks, where matching more is the safe side; here matching less is.
 */
export function sameAccount(a: BankDetails, b: BankDetails): boolean {
  let ka: string, kb: string;
  try { ka = accountKey(a); kb = accountKey(b); } catch { return false; }
  if (!ka || digits(ka) !== digits(kb)) return false;
  const ra = abaOf(a), rb = abaOf(b);
  return !ra || !rb || ra === rb;
}

/** The account as the CFO sees it in the terms: enough to recognise it, not enough to reuse it. */
export function maskAccount(d: BankDetails): string {
  if (has(d.iban)) { const i = digits(d.iban); return `IBAN ${i.slice(0, 4)}…${i.slice(-4)}`; }
  const acct = `account …${digits(d.accountNumber).slice(-4)}`;
  if (d.routingType === "aba") return `${acct}, ABA ${digits(d.routingValue)} (${d.country})`;
  if (d.routingType === "sort_code") { const s = digits(d.routingValue); return `${acct}, sort code ${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)} (${d.country})`; }
  return `${acct}, BIC ${digits(d.swiftCode)} (${d.country})`;
}

/**
 * The longest payment reference Purser sends, on every route it pays: SWIFT carries four lines of 35 characters of
 * remittance information (MT103 field 70), and the Airwallex sandbox's transfer validation accepted 140 on 9 November
 * 2026. No shorter limit is documented for a route Purser pays, so none is assumed (red team round 4: the cap could
 * never fire, because readings were cut to 120 first).
 */
export const MAX_REFERENCE = 140;
/** Why a payment reference cannot be sent as it is, or null. */
export function referenceProblem(reference: string): string | null {
  const n = [...reference].length;
  if (!reference.trim()) return "the payment has no reference";
  if (n > MAX_REFERENCE) return `the payment reference is ${n} characters, too long: SWIFT carries ${MAX_REFERENCE} at most (4 lines of 35); a person shortens it before it is paid`;
  return null;
}
