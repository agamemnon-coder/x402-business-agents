// What terms v3 (kit11.approval-terms/v3, P08-014 and P08-015) bind, kind by kind. Every v3 kind carries its purpose
// (kind), the company (tenant: the ledger's identity, src/fraudmodel/gate.ts ledgerTenant), the CFO policy in force when
// it was filed (policy_version: the SHA-256 of the policy's rules, src/policy/versions.ts policySha) and its expiry.
// A kind that moves money also names, at fixed paths in its own fields, the amount and currency, the payee and the bank
// details, and its fee, FX and attempt explicitly: present as a value or as null, never left out, so absent and "none"
// cannot be read two ways. Amounts are decimal strings in the currency's exponent (src/lib/currencyExponent.ts); the
// terms are canonicalised by the one encoder (src/lib/canonicalJson.ts, profile no-numbers).
//
// Pure: no ledger, no clock. The execution guard that compares these with the ledger is src/policy/termsV3.ts.

import { minorUnits } from "./currencyExponent.js";

/** A field's path inside the terms: "a.b" for nested members, "a[].b" for each element of a list. */
type Path = string;

export interface MoneyBinding {
  /** The amount: a decimal string, or (a batch) a map of currency to decimal string. */
  amount: Path;
  /** The amount's currency; null when the amount is a map by currency. */
  currency: Path | null;
  /** Who receives the money. "@self": the company's own balances (a conversion); "@lines": each line's own payee. */
  payee: Path[];
  /** The bank details the money goes to (account, IBAN, BIC, beneficiary). */
  bank: Path[];
  /** Fees the kind carries: each present, a value or null. */
  fee: Path[];
  /** The FX rate or quote: present, a value or null. */
  fx: Path[];
  /** Whether the kind carries `attempt`: which payout of this bill the request id is ("1" the first). */
  attempt: boolean;
}

export interface KindBinding {
  /** What the kind is for, in words: the purpose its `kind` binds. */
  purpose: string;
  /** Null: the kind moves no money (a policy, a payee's details, a test). */
  money: MoneyBinding | null;
  /** A kind that moves no money but names a payee or bank details (a payee added or changed). */
  payee?: Path[];
  bank?: Path[];
  /** Members the kind must carry besides (a bank file's payee check). */
  required?: Path[];
}

const NONE: Pick<MoneyBinding, "bank" | "fee" | "fx" | "attempt"> = { bank: [], fee: [], fx: [], attempt: false };

/** Every kind filed as v3, with what it binds. A kind not listed here is never filed or run as v3. */
export const TERMS_BINDINGS: Readonly<Record<string, KindBinding>> = {
  supplier_payment: { purpose: "pay a supplier's invoice through Airwallex", money: { amount: "amount", currency: "currency", payee: ["beneficiary_name"], bank: ["account", "beneficiary_id", "method"], fee: ["fee_reserve", "platform_fee"], fx: ["conversion"], attempt: true } },
  invoice_payment: { purpose: "pay an invoice in euros", money: { amount: "amount", currency: "currency", payee: ["beneficiary_name"], bank: ["iban_last4", "bic", "beneficiary_id"], fee: ["fee_max"], fx: ["conversion"], attempt: true } },
  bank_file_payment: { purpose: "pay an invoice by a SEPA bank file", money: { amount: "amount", currency: "currency", payee: ["creditor.name"], bank: ["creditor.iban_last4", "creditor.iban_sha256", "creditor.bic"], fee: [], fx: [], attempt: true }, required: ["payee_check"] },
  fx_conversion: { purpose: "convert between the company's own balances", money: { ...NONE, amount: "buy_amount", currency: "buy_currency", payee: ["@self"], fx: ["indicative_rate", "sell_max"] } },
  payment_batch: { purpose: "pay a list of signed payments together", money: { ...NONE, amount: "totals", currency: null, payee: ["@lines"] } },
  refund_batch: { purpose: "refund a customer's sales", money: { ...NONE, amount: "total", currency: "currency", payee: ["customer", "refunds[].to"] } },
  mandate_replace: { purpose: "replace agents' spending mandates", money: { ...NONE, amount: "total_budget", currency: "currency", payee: ["steps[].payees"] } },
  token_financing: { purpose: "finance a tokenized invoice", money: { ...NONE, amount: "advance", currency: "currency", payee: ["financier"], fee: ["cost", "discount_bps"] } },
  task_card: { purpose: "issue a single-use card for one task", money: { ...NONE, amount: "amount", currency: "currency", payee: ["merchant_categories"] } },
  agent_onboard: { purpose: "give an outside agent a card", money: { ...NONE, amount: "card.monthly", currency: "card.currency", payee: ["agent_id"] } },
  policy_change: { purpose: "change the CFO policy", money: null },
  payee_add: { purpose: "add a payee's bank account", money: null, payee: ["vendor"], bank: ["account", "bank.method"] },
  payee_change: { purpose: "change a payee's bank account", money: null, payee: ["vendor"], bank: ["new_iban", "new_bic"] },
  dev_test: { purpose: "test the approval; moves no money", money: null },
};

/** Units that are not ISO 4217 currencies but are signed as one: the test chain's token, two decimals as written. */
const TOKEN_UNITS: Readonly<Record<string, 2>> = { USDZ: 2 };
const TENANT = /^[0-9a-f]{32}$/;
const POLICY_VERSION = /^[0-9a-f]{64}$/;
const ATTEMPT = /^[1-9]\d{0,2}$/;
/** A decimal string: digits, a point, two decimals (Purser's form, src/lib/money.ts), at most 12 integer digits. */
const AMOUNT = /^(0|[1-9]\d{0,11})\.\d{2}$/;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** The values at a path ("a.b", "a[].b"); a missing member yields nothing, and a list at the end yields its elements. */
function valuesAt(t: unknown, path: Path): unknown[] {
  let at: unknown[] = [t];
  const parts = path.split(".");
  parts.forEach((part, i) => {
    const each = part.endsWith("[]");
    const key = each ? part.slice(0, -2) : part;
    const next: unknown[] = [];
    for (const v of at) {
      if (!isObj(v) || !Object.hasOwn(v, key)) continue;
      const got = v[key];
      if (Array.isArray(got) && (each || i === parts.length - 1)) next.push(...got);
      else if (!each) next.push(got);
    }
    at = next;
  });
  return at;
}

/** Why `amount` is not an exact amount of `currency` as signed, or null when it is. */
function amountProblem(amount: unknown, currency: unknown, where: string): string | null {
  if (typeof currency !== "string" || !/^[A-Z]{3,4}$/.test(currency)) return `${where}: the currency must be a code of three capital letters (or a known token)`;
  if (typeof amount !== "string" || !AMOUNT.test(amount)) return `${where}: the amount must be a decimal string with two decimals, not ${JSON.stringify(amount)}`;
  if (Object.hasOwn(TOKEN_UNITS, currency)) return null;
  const units = minorUnits(currency);
  if (units === null) return `${where}: ${currency} is not a currency whose minor units Purser knows (ISO 4217)`;
  if (units === 3) return `${where}: ${currency} has three decimals and Purser signs two; nothing is signed in it`;
  if (units === 0 && !amount.endsWith(".00")) return `${where}: ${currency} has no minor unit: ${amount} is not a whole number of ${currency}`;
  return null;
}

/** The amounts a kind moves, each with its currency, as bound (empty for a kind that moves none). */
function amountsOf(t: Record<string, unknown>, m: MoneyBinding): { amount: unknown; currency: unknown; path: Path }[] {
  const [amount] = valuesAt(t, m.amount);
  if (m.currency === null) return isObj(amount) ? Object.keys(amount).sort().map((c) => ({ amount: amount[c], currency: c, path: `${m.amount}.${c}` })) : [{ amount, currency: undefined, path: m.amount }];
  return [{ amount, currency: valuesAt(t, m.currency)[0], path: m.amount }];
}

const presentText = (vs: unknown[]) => vs.length > 0 && vs.every((v) => typeof v === "string" && v.trim().length > 0);

/** Why `t` is not well-formed v3 terms of a kind with a v3 binding, or null when it is. Checks form only, not the ledger. */
export function termsV3Problem(t: Record<string, unknown>): string | null {
  if (typeof t.kind !== "string" || !Object.hasOwn(TERMS_BINDINGS, t.kind)) return `v3 terms of kind ${String(t.kind)}: a kind with no v3 binding is never signed as v3`;
  const b = TERMS_BINDINGS[t.kind]!;
  if (typeof t.tenant !== "string" || !TENANT.test(t.tenant)) return "v3 terms carry tenant: the company's ledger identity, 32 lowercase hex characters";
  if (typeof t.policy_version !== "string" || !POLICY_VERSION.test(t.policy_version)) return "v3 terms carry policy_version: the SHA-256 of the CFO policy in force at filing, 64 lowercase hex characters";
  if (typeof t.expires_at !== "string") return "v3 terms carry expires_at";
  for (const p of b.required ?? []) if (valuesAt(t, p).length === 0) return `v3 ${t.kind} terms carry ${p}`;
  for (const p of [...(b.payee ?? []), ...(b.bank ?? [])]) if (!presentText(valuesAt(t, p))) return `v3 ${t.kind} terms name ${p}`;
  const m = b.money;
  if (!m) return null;
  const amounts = amountsOf(t, m);
  if (amounts.length === 0) return `v3 ${t.kind} terms carry an amount at ${m.amount}`;
  for (const a of amounts) {
    const why = amountProblem(a.amount, a.currency, `v3 ${t.kind} terms, ${a.path}`);
    if (why) return why;
  }
  for (const p of m.payee) {
    if (p === "@self") continue;
    if (p === "@lines") {
      const lines = Array.isArray(t.lines) ? t.lines : null;
      if (!lines) return `v3 ${t.kind} terms carry lines`;
      for (const l of lines) {
        const lt = isObj(l) && isObj(l.terms) ? l.terms : null;
        if (!lt || lt.schema !== t.schema) return `v3 ${t.kind} terms hold only v3 lines`;
        // Each line keeps the policy it was filed under (its own execution guard compares it); the company must be one.
        if (lt.tenant !== t.tenant) return `a line of v3 ${t.kind} terms is of another company`;
        const why = termsV3Problem(lt);
        if (why) return `a line: ${why}`;
      }
      continue;
    }
    if (!presentText(valuesAt(t, p))) return `v3 ${t.kind} terms name the payee at ${p}`;
  }
  for (const p of m.bank) if (!presentText(valuesAt(t, p))) return `v3 ${t.kind} terms name the bank detail ${p}`;
  // Explicit: present, as a value or null. Absent and "none" are one meaning with two forms, so absent is refused.
  for (const p of [...m.fee, ...m.fx]) if (!Object.hasOwn(t, p)) return `v3 ${t.kind} terms carry ${p} (null when there is none)`;
  if (m.attempt && (typeof t.attempt !== "string" || !ATTEMPT.test(t.attempt))) return `v3 ${t.kind} terms carry attempt: which payout of this bill, "1" the first, as a decimal string`;
  return null;
}

/** What v3 terms bind, read at their kind's paths: for the approval screen, the guard and the tests. */
export interface Bound {
  kind: string;
  purpose: string;
  tenant: string;
  policy_version: string;
  expires_at: string;
  amounts: { amount: string; currency: string }[];
  payee: string[];
  bank: string[];
  attempt: string | null;
}

export function boundOf(t: Record<string, unknown>): Bound {
  const kind = String(t.kind);
  const b = TERMS_BINDINGS[kind];
  const m = b?.money ?? null;
  const texts = (paths: Path[]) => paths.flatMap((p) => (p === "@self" ? ["the company's own balances"] : p === "@lines" ? (Array.isArray(t.lines) ? t.lines.flatMap((l) => (isObj(l) && isObj(l.terms) ? boundOf(l.terms).payee : [])) : []) : valuesAt(t, p).map(String)));
  return {
    kind, purpose: b?.purpose ?? "", tenant: String(t.tenant ?? ""), policy_version: String(t.policy_version ?? ""), expires_at: String(t.expires_at ?? ""),
    amounts: m ? amountsOf(t, m).map((a) => ({ amount: String(a.amount), currency: String(a.currency) })) : [],
    payee: texts(m?.payee ?? b?.payee ?? []),
    bank: texts([...(m?.bank ?? []), ...(b?.bank ?? [])]),
    attempt: typeof t.attempt === "string" ? t.attempt : null,
  };
}
