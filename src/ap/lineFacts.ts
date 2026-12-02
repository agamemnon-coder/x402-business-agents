// What the payables agents' cores (src/ap/checkerCore.ts, payerCore.ts, coderCore.ts) and /try/sign's live agent line
// (worker/src/agentLine.ts, which re-exports these) share to check the numbers in a model's sentence: money as the page
// writes it, the forms of a day and a time, and what is left once code's numbers are taken out. Pure, Worker-safe, no
// import at all. In worker/src/agentLine.ts until 2 December; here so the money path's core does not import the relay
// Worker (test/money-core-boundary.test.ts).

/**
 * Money as the page writes it (its amt()/eur() in src/try/sign.ts; test/try-agent-line.test.ts runs both and compares):
 * the currency code, a space, the whole part grouped by commas, the cents: "EUR 1,850.00", "EUR 25,000.00".
 */
export function moneyForPeople(currency: string, amount: string): string {
  const [whole, cents] = amount.split(".");
  return `${currency} ${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${cents === undefined ? "" : `.${cents}`}`;
}

/** What a reason may contain that has a digit in it: code's amounts, references and dates, each only as written here. */
export interface Given { amounts: readonly string[]; references: readonly string[] }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A day the ways a sentence may write it: 2026-11-12, 12 November 2026, 12 November, November 12, 12 Nov. */
export const dayForms = (iso: string): string[] => {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return [iso];
  const name = MONTHS[m - 1]!;
  return [iso, `${d} ${name} ${y}`, `${name} ${d}, ${y}`, `${d} ${name}`, `${name} ${d}`, `${d} ${name.slice(0, 3)}`];
};

/** A time the ways a sentence may write it: whole, or its time of day ("12:44:52Z", "12:44:52", "12:44"). */
export const timeForms = (iso: string): string[] => {
  const m = /T(\d{2}):(\d{2}):(\d{2})Z$/.exec(iso);
  return m ? [iso, `${m[1]}:${m[2]}:${m[3]}Z`, `${m[1]}:${m[2]}:${m[3]}`, `${m[1]}:${m[2]}`] : [iso];
};

/** What is left in the sentence once code's amounts and references are taken out that still looks like money, or null. */
export function strayIn(sentence: string, given: Given): string | null {
  // A currency next to a number must be one of code's amounts as written ("USD 1,850.00" for a EUR invoice is not);
  // a currency named apart from any number ("a USD floor of 3000.00", "free euros") is no amount.
  const amounts = new Set(given.amounts);
  const CUR = String.raw`(?:EUR|USD|GBP|CHF|JPY|euros?|dollars?|[€$£¥₹¢])`;
  for (const m of sentence.matchAll(new RegExp(String.raw`${CUR}\s?\d[\d,.]*\d|\d[\d,.]*\d\s?${CUR}(?![a-z])`, "gi"))) {
    if (!amounts.has(m[0])) return m[0];
  }
  let rest = sentence;
  for (const t of [...given.amounts, ...given.references].sort((a, b) => b.length - a.length)) rest = rest.split(t).join(" | ");
  const m = /\d[\d,.:-]*|\b(?:thousand|hundred|million|billion|grand)\b/i.exec(rest);
  return m ? m[0].trim().replace(/[.,:-]+$/, "") || m[0].trim() : null;
}
