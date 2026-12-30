// One proof as a company takes it with it, and the check of it. The same check runs in Purser (./evidence.ts) and on anybody's
// own computer (../../scripts/evidenceCheck.ts). It answers "verified", "not_verified" or "not_known", and never the first when
// something could not be asked.
//
// WHAT "verified" SHOWS: the ledger with this name has taken in these hashes, and what Purser's books say of the payment today
// still has the same ones: the same exact terms, the same signature, the same payout, the same invoice file. Whoever changed one
// of them afterwards cannot make THIS ledger say so. On somebody's own computer the books are looked at only when a dossier is given.
//
// WHICH LEDGER is the other half of it. A name can be given to another ledger once the first is deleted, and Purser's own check runs on
// Purser's own server. So against whoever holds that server and can make a ledger, it takes a certificate that was noted earlier
// where they cannot reach it, or a proof's file that was kept there.
//
// WHICH PAYMENT is the third. The ledger is searched by the company's id and the payment's, and a proof's file brings both along. So
// "nothing earlier for the same one" says something only to whoever knows those two from elsewhere and holds them against it.
//
// WHAT IT DOES NOT SHOW: that the payment was right, or that a bank moved money; when it was written (a ledger's receipt holds no
// time, only an order); that Purser wrote down every payment (one it left out is not there to be found; the day's hash of
// the whole audit log is what an auditor lays beside it); that what was written was true at that moment. And whoever owns the
// Azure subscription can delete the whole ledger, never one line of it: then nothing can be asked there any more.
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { z } from "zod";
import { COLLECTION, Entry, entryOf, entryText, Facts, nameOf } from "./evidenceEntry.js";
import { fingerprint, Receipt, receiptProblem, signedByLedger } from "./evidenceReceipt.js";

export const Proof = z.object({
  format: z.literal("purser.evidence-proof/v1"),
  /** The ledger's name in Azure, and the certificate Microsoft named for it when the receipt was fetched: to compare, not to trust. */
  ledger: z.string().max(40), certificate: z.string().max(8_000), collection: z.literal(COLLECTION),
  facts: Facts, entry: Entry, receipt: Receipt,
}).strict();
export type Proof = z.infer<typeof Proof>;

export type Verdict = "verified" | "not_verified" | "not_known";
/** `ok` null: it could not be asked, or nobody asked. */
export interface Step { what: "named" | "facts" | "books" | "receipt" | "ledger_certificate" | "ledger_now"; ok: boolean | null; says: string }

/** One thing that is wrong makes it not verified; one thing that is not known, not known. */
export const verdictOf = (steps: readonly Step[]): Verdict => (steps.some((s) => s.ok === false) ? "not_verified" : !steps.length || steps.some((s) => s.ok === null) ? "not_known" : "verified");

/** Whether the facts are those the entry is the hash of. */
export function factsStep(p: Pick<Proof, "facts" | "entry">): Step {
  const ok = entryText(entryOf(p.facts)) === entryText(p.entry);
  return { what: "facts", ok, says: ok ? "the kept facts have the hash that was written" : "the kept facts are not the ones that were written: they were changed since" };
}
/** Whether what the books say now is what was written. `now` null: they could not be asked, and `why`. */
export function booksStep(facts: Facts, now: Facts | null, why = "Purser's books were not looked at"): Step {
  if (!now) return { what: "books", ok: null, says: why };
  const ok = jcs(facts as unknown as Json) === jcs(now as unknown as Json);
  if (ok) return { what: "books", ok, says: "Purser's books say the same today" };
  const then = facts as Record<string, unknown>, today = now as Record<string, unknown>;
  const other = Object.keys(then).filter((k) => JSON.stringify(then[k]) !== JSON.stringify(today[k]));
  // A payment that came back and is paid anew takes its invoice along: no longer with this one, which is no change of it.
  if (other.join() === "invoices" && (today.invoices as string[]).length === 0) return { what: "books", ok: null, says: "Purser's books say the same today, but the invoice is with another payment now" };
  return { what: "books", ok, says: `Purser's books say something else today (${other.join(", ")})` };
}
/** What is said when the ledger's list has this entry, and has it first. Of logs that is less: another state of them has an id of its own. */
export const firstSays = (f: Facts): string => `the ledger holds it today, and nothing earlier for ${nameOf(f)}${f.schema === "purser.evidence-logs/v1" ? "; another state of these logs would be an entry of its own, and was not looked for" : ""}`;
/** The receipt itself, and whose it is. `certificate`: the one Microsoft names for the ledger now; null when it could not be asked. */
export function receiptSteps(p: Pick<Proof, "entry" | "receipt">, certificate: string | null, why = "the ledger's certificate was not asked of Microsoft", whose = "that Microsoft names now"): Step[] {
  const problem = receiptProblem(p.receipt, { collection: COLLECTION, contents: entryText(p.entry), transaction: p.receipt.transactionId });
  const own: Step = { what: "receipt", ok: problem === null, says: problem === null ? `the receipt is whole, for this entry, as transaction ${p.receipt.transactionId}` : `the receipt does not hold: ${problem}` };
  if (certificate === null) return [own, { what: "ledger_certificate", ok: null, says: why }];
  const ok = signedByLedger(p.receipt, certificate);
  return [own, { what: "ledger_certificate", ok, says: ok ? `it is signed by the ledger ${whose} (certificate ${fingerprint(certificate) ?? ""})` : `it is not signed by the ledger ${whose}` }];
}
