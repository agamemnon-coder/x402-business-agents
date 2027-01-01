// The CFO's rule for invoices that are paid by themselves (1 Jan 2027, src/engine/selfPay.ts), in a module with no imports,
// so the rules (./rules.ts), what loosens them (./loosens.ts), the engine, the cloud and the page read it
// the same way.
//
// One value holds the whole rule, in words a person can read, because the passkey signs exactly these words:
//
//   EUR 250.00 each, 5 a day, EUR 1000.00 a day        (empty: off)
//   EUR 250.00 each, 5 a day, EUR 1000.00 a day, own mail at northwind.example
//
// The second names the company's own mail domain, for a company of which Purser knows none otherwise (cloud/src/selfPayRun.ts
// ownMail): what a colleague forwards is not the supplier's, and that can only be told when the own domain is known.
//
// It gives no right to pay: an invoice still has to be one that Purser may pay without a signature (./aloneLimit.ts, or the
// practice limit), and every check of a payment is asked as always. It only says that nobody has to press "Pay" for it.

export const SELF_PAY_KEY = "ap.self_pay";
/** How the rule is named in what the CFO signs. */
export const SELF_PAY_LABEL = "Invoices that come by mail (in a sandbox also those that Purser makes itself) are paid by themselves, up to";

/** At most EUR 10,000.00 for one, 50 a day and EUR 100,000.00 a day; never less than EUR 1.00. */
export const SELF_PAY_MOST = { each_cents: 1_000_000, a_day: 50, day_cents: 10_000_000 } as const;

export interface SelfPayRule { each: string; each_cents: number; a_day: number; day: string; day_cents: number; /** The company's own mail domain, where the rule names it. */ own: string | null }

const FORM = /^EUR ((?:0|[1-9]\d{0,5})\.\d{2}) each, ([1-9]\d?) a day, EUR ((?:0|[1-9]\d{0,6})\.\d{2}) a day(?:, own mail at ((?=.{4,120}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]))?$/;
const cents = (v: string): number => Number(v.replace(".", ""));

/** The rule a value says, or null: off, or nothing that can be read. */
export function readSelfPay(value: string): SelfPayRule | null {
  const m = FORM.exec(value);
  if (!m) return null;
  const r: SelfPayRule = { each: m[1]!, each_cents: cents(m[1]!), a_day: Number(m[2]), day: m[3]!, day_cents: cents(m[3]!), own: m[4] ?? null };
  if (r.each_cents < 100 || r.each_cents > SELF_PAY_MOST.each_cents || r.a_day > SELF_PAY_MOST.a_day) return null;
  return r.day_cents < r.each_cents || r.day_cents > SELF_PAY_MOST.day_cents ? null : r;
}

/** The one written form of a rule. */
export const writeSelfPay = (each: string, aDay: number, day: string, own?: string): string => `EUR ${each} each, ${aDay} a day, EUR ${day} a day${own ? `, own mail at ${own}` : ""}`;

/** What the CFO reads before signing, in Dutch: the rule's name and its words. The signed words stay the English ones. */
export const selfPayDutch = (line: string): string => line.split(SELF_PAY_LABEL).join("Facturen die per mail komen (in een sandbox ook die Purser zelf maakt) worden vanzelf betaald, tot").replace(/EUR (\S+) each, (\d+) a day, EUR (\S+) a day/g, "EUR $1 per factuur, $2 per dag, EUR $3 per dag").replace(/, own mail at (?=[a-z0-9.-]+)/g, ", eigen mail op ").replace(/^off(?= →)|(?<=→ )off$/, "uit");

/** Why `v` cannot be the rule, or null. Empty is off. */
export function selfPayProblem(v: string): string | null {
  return v === "" || readSelfPay(v) ? null
    : `it is written like "${writeSelfPay("250.00", 5, "1000.00")}": EUR 1.00 to 10000.00 for one invoice, 1 to ${SELF_PAY_MOST.a_day} invoices a day, and for a day at least what one may be and at most EUR 100000.00; after that, where it is needed, ", own mail at " and the company's own mail domain`;
}

/** Whether a change makes the rule less strict. On where it was off, one of the three numbers up, another own domain or none any more, or anything that cannot be read. Null for any other key. */
export function selfPayLoosens(key: string, from: string, to: string): boolean | null {
  if (key !== SELF_PAY_KEY) return null;
  if (to === "") return false;
  const f = readSelfPay(from), t = readSelfPay(to);
  return !f || !t || t.each_cents > f.each_cents || t.a_day > f.a_day || t.day_cents > f.day_cents || t.own !== f.own;
}
