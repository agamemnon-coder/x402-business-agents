// P13-024: where supplier payouts may go, as CFO policy: the bank countries, the currencies and the rails (LOCAL or
// SWIFT). Pure (no database, no Node modules), so the CFO policy's rules (src/policy/rules.ts), what loosens them
// (src/policy/loosens.ts, which the relay Worker reads too), the plan (src/payouts/plan.ts) and the execution
// (src/executors/supplierPayment.ts holdReason) decide it with the same code.
//
//   payout.countries    the banks' countries (ISO 3166 alpha-2), e.g. "DE,NL"; empty: any country Purser has a guide for
//   payout.currencies   the currencies (ISO 4217), e.g. "EUR"; empty: any currency Purser can pay
//   payout.methods      the rails, "LOCAL" and/or "SWIFT"; empty: both
//
// Narrowing tightens. Widening, clearing (empty is no limit) or anything unreadable loosens: the CFO's passkey. A
// stored value that cannot be read refuses every payout.

export const PAYOUT_COUNTRIES_KEY = "payout.countries";
export const PAYOUT_CURRENCIES_KEY = "payout.currencies";
export const PAYOUT_METHODS_KEY = "payout.methods";
export const CORRIDOR_KEYS = [PAYOUT_COUNTRIES_KEY, PAYOUT_CURRENCIES_KEY, PAYOUT_METHODS_KEY] as const;

const SHAPES: Record<string, { what: string; words: string; re: RegExp; example: string }> = {
  [PAYOUT_COUNTRIES_KEY]: { what: "bank country", words: "payout countries", re: /^[A-Z]{2}$/, example: "DE,NL" },
  [PAYOUT_CURRENCIES_KEY]: { what: "currency", words: "payout currencies", re: /^[A-Z]{3}$/, example: "EUR,USD" },
  [PAYOUT_METHODS_KEY]: { what: "rail", words: "payout rails", re: /^(LOCAL|SWIFT)$/, example: "LOCAL,SWIFT" },
};

const items = (s: string): string[] => s.split(",").map((x) => x.trim()).filter((x) => x !== "");

/** Why `v` cannot be the value of a corridor key, or null (also null for any other key). Empty is no limit. */
export function corridorListProblem(key: string, v: string): string | null {
  const shape = SHAPES[key];
  if (!shape) return null;
  const list = items(v);
  const wrong = list.find((x) => !shape.re.test(x));
  if (wrong) return `${JSON.stringify(wrong.slice(0, 12))} is no ${shape.what}, e.g. ${shape.example}`;
  const twice = list.find((x, i) => list.indexOf(x) !== i);
  return twice ? `${twice} is named twice` : null;
}

/** Whether changing a corridor key loosens the policy; null for any other key. */
export function corridorLoosens(key: string, from: string, to: string): boolean | null {
  if (!SHAPES[key]) return null;
  if (corridorListProblem(key, to) !== null) return true;
  const [f, t] = [items(from), items(to)];
  // From a value that cannot be read (it refused every payout) to anything else loosens: the CFO's passkey.
  if (corridorListProblem(key, from) !== null) return true;
  if (t.length === 0) return f.length > 0;
  if (f.length === 0) return false;
  return t.some((x) => !f.includes(x));
}

/** Why the CFO policy refuses a payout on this corridor, or null. `v`: the three keys' stored values. */
export function corridorRefusal(v: { countries: string; currencies: string; methods: string }, p: { country: string; currency: string; method: string }): string | null {
  const checks: [string, string, string, (allowed: string[], got: string) => string][] = [
    [PAYOUT_COUNTRIES_KEY, v.countries, p.country, (a, g) => `the CFO policy pays suppliers' banks only in ${a.join(", ")}, not in ${g}`],
    [PAYOUT_CURRENCIES_KEY, v.currencies, p.currency, (a, g) => `the CFO policy pays suppliers only in ${a.join(", ")}, not in ${g}`],
    [PAYOUT_METHODS_KEY, v.methods, p.method, (a, g) => `the CFO policy pays suppliers only by ${a.join(" or ")}, not by ${g}`],
  ];
  for (const [key, value, got, words] of checks) {
    if (corridorListProblem(key, value) !== null) return `the CFO policy's ${SHAPES[key]!.words} cannot be read; nothing is paid until the CFO sets them again`;
    const allowed = items(value);
    if (allowed.length > 0 && !allowed.includes(got)) return words(allowed, got || "(none)");
  }
  return null;
}

/**
 * The countries a payment to this account lands in, for the corridor check: the IBAN's (ISO 13616, its first two
 * letters: where the money lands) and the BIC's (ISO 9362, letters 5 and 6), each once. None known gives [""], which a
 * country limit refuses.
 */
export function bankCountries(iban: string | null | undefined, bic: string | null | undefined): string[] {
  const out = new Set<string>();
  const i = String(iban ?? "").replace(/\s+/g, "").toUpperCase().match(/^([A-Z]{2})\d{2}/)?.[1];
  if (i) out.add(i);
  const b = String(bic ?? "").trim().toUpperCase().match(/^[A-Z]{4}([A-Z]{2})[A-Z0-9]{2}([A-Z0-9]{3})?$/)?.[1];
  if (b) out.add(b);
  return out.size ? [...out] : [""];
}
