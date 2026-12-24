// The bank's camt.053 statement (src/payouts/camt053.ts). The input is the file's bytes. Findings: anything thrown but
// Camt053Refused; an amount that is not a whole, non-negative number of cents; an entry whose transactions do not add
// up to it or are in another currency; or an entry the document does not hold.
import { Camt053Refused, parseCamt053 } from "../../src/payouts/camt053.js";
import { Finding } from "./util.js";

export function fuzz(data: Buffer): void {
  let doc: ReturnType<typeof parseCamt053>;
  try { doc = parseCamt053(data); } catch (e) {
    if (e instanceof Camt053Refused) return;
    throw new Finding("the statement reader threw something other than its own refusal", e);
  }
  const text = data.toString("utf8");
  for (const s of doc.statements) for (const n of s.entries) {
    for (const x of [n, ...n.transactions]) {
      if (!Number.isSafeInteger(x.amountCents) || x.amountCents < 0) throw new Finding(`an amount of ${x.amountCents} cents`);
      if (x.currency !== n.currency) throw new Finding(`a transaction in ${x.currency} in an entry in ${n.currency}`);
    }
    if (n.transactions.length && n.transactions.reduce((a, t) => a + t.amountCents, 0) !== n.amountCents) throw new Finding("the transactions do not add up to their entry");
    if (!text.includes(n.creditDebit)) throw new Finding(`${n.creditDebit} is not written in the document`);
  }
}
