// What a person must see before deciding by hand on the runner (npm run approve -- … --reject, the local page): who is
// paid, how much, and on which account, read from the stored terms and from nothing else. Words for a person, no decision.

type Obj = Record<string, unknown>;
export interface TermsFacts { payee: string; amount: string; account: string }

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");
/** One line of a person's terminal: a name in the terms is a supplier's words, so no control or invisible character of it is printed. */
const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").slice(0, 200).trim();
const first = (t: Obj, keys: readonly string[]) => { for (const k of keys) { const v = oneLine(text(t[k])); if (v) return v; } return ""; };

function one(t: Obj): TermsFacts {
  const currency = first(t, ["currency"]);
  const value = first(t, ["amount", "total"]);
  const last4 = first(t, ["iban_last4", "account_last4"]);
  // One step of a mandate replacement: an agent's budget, and the addresses it may pay.
  if (Array.isArray(t.payees)) return { payee: `the ${first(t, ["agent"])} mandate may pay`, amount: `up to ${first(t, ["cap"])} per payment, ${first(t, ["budget"])} in total`, account: oneLine(t.payees.map(text).join(", ")) };
  return {
    payee: first(t, ["beneficiary_name", "payee_name", "vendor", "merchant", "customer", "payee"]) || (isObj(t.payee) ? first(t.payee, ["name"]) : ""),
    amount: value ? `${currency ? `${currency} ` : ""}${value}` : "",
    account: first(t, ["payee_iban", "iban", "new_iban"]) || (last4 ? `…${last4}` : "") || first(t, ["account", "to", "address"]) || first(t, ["beneficiary_id", "new_beneficiary_id"]),
  };
}

/** The payment, or each payment of a list (a batch's lines, a refund's), in the terms' own order. Changes are given as what they change. */
export function termsFacts(terms: unknown): TermsFacts[] {
  if (!isObj(terms)) return [];
  if (Array.isArray(terms.changes)) return terms.changes.filter(isObj).map((c) => ({ payee: `nobody, it changes a setting: ${first(c, ["label", "key"])}`, amount: `${first(c, ["from"]) || "not set"} to ${first(c, ["to"]) || "not set"}`, account: "" }));
  const list = [terms.lines, terms.refunds, terms.steps].find((x): x is unknown[] => Array.isArray(x) && x.length > 0);
  if (!list) return [one(terms)];
  const whole = one(terms);
  return list.filter(isObj).map((l) => { const f = one(isObj(l.terms) ? l.terms : l); return { payee: f.payee || whole.payee, amount: f.amount || whole.amount, account: f.account || whole.account }; });
}

export const factsLines = (terms: unknown): string[] => termsFacts(terms).map((f) => `payee ${f.payee || "not named in the terms"}; amount ${f.amount || "none in the terms"}; account ${f.account || "none in the terms"}`);
