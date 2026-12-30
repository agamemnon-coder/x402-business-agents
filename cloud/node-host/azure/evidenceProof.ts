// One proof as a company takes it with it, and the steps of its check. Purser takes them (./evidence.ts), and so does anybody on a
// computer of their own (../../scripts/evidenceCheck.ts). A check answers "verified", "not_verified" or "not_known", and never the
// first when something could not be asked or was not given.
//
// WHAT "verified" SAYS is one sentence (verifiedSays), and nothing more: what was compared with the first entry about that payment in
// the ledger with that certificate. WHOM A CHECK CATCHES is one table, in infra/azure/services/evidence.md: each cell of it has
// one test of its own (test/azure-evidence.test.ts).
//
// WHICH LEDGER, WHICH COMPANY and WHICH PAYMENT are for the reader to say, as they noted them: whoever made the file, or holds the
// server, wrote those in it themselves.
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { z } from "zod";
import { COLLECTION, Entry, entryOf, entryText, Facts, nameOf, refOf, type PaymentFacts } from "./evidenceEntry.js";
import { LEDGER_NAME } from "./evidenceLedger.js";
import { fingerprint, ledgerCertificate, Receipt, receiptProblem, signedByLedger } from "./evidenceReceipt.js";

const Proof = z.object({
  format: z.literal("purser.evidence-proof/v1"),
  /** The ledger's name in Azure, and its certificate when the receipt was fetched: exactly one, to compare with the noted one. */
  ledger: z.string().regex(LEDGER_NAME), certificate: z.string().max(8_000).refine((s) => ledgerCertificate(s) !== null), collection: z.literal(COLLECTION),
  facts: Facts, entry: Entry, receipt: Receipt,
}).strict();
export type Proof = z.infer<typeof Proof>;

/** A file's JSON, when it says each thing once and nothing in it can be passed over. JSON.parse takes the last of two fields with one
 *  name and says nothing of the first, which is the one a person reads; and a copy of an object, such as zod's, leaves out a field named
 *  "__proto__" without a word, so what stands in it would be neither compared nor hashed. Throws. */
export function readJson(text: string): unknown {
  const raw: unknown = JSON.parse(text, (name, value: unknown) => { if (name === "__proto__") throw new Error("it has a field named __proto__, which a program can pass over"); return value; });
  // The same text without its spaces, each string in its one writing.
  if (text.replace(/"[^"\\]*(?:\\.[^"\\]*)*"|\s+/g, (m) => (m.startsWith('"') ? JSON.stringify(JSON.parse(m)) : "")) !== JSON.stringify(raw)) throw new Error("it has a field twice, or a number in another writing");
  return raw;
}

/** A proof's file, when it holds exactly what a proof has and nothing beside it, at any depth. */
export function readProof(text: string): Proof | null {
  try {
    const raw = readJson(text), p = Proof.parse(raw);
    return jcs(raw as Json) === jcs(p as unknown as Json) ? p : null;
  } catch { return null; }
}

export type Verdict = "verified" | "not_verified" | "not_known";
/** `ok` null: it could not be asked, or was not given. */
export interface Step { what: "named" | "facts" | "books" | "receipt" | "ledger_certificate" | "ledger_now"; ok: boolean | null; says: string }

/** One thing that is wrong makes it not verified; one thing that is not known, not known. */
export const verdictOf = (steps: readonly Step[]): Verdict => (steps.some((s) => s.ok === false) ? "not_verified" : !steps.length || steps.some((s) => s.ok === null) ? "not_known" : "verified");

/** What approved the payment, no more than is so: a payment that Purser's code approved bears no person's signature (approvalBasis, src/policy/signedApproval.ts). */
function approvalWords({ by, signed_in }: PaymentFacts["approval"]): string {
  switch (by) {
    case "passkey": return "passkey signatures that approved them";
    case "batch": return `terms and passkey signatures of ${signed_in ?? "another"}, the batch it was signed in`;
    case "limit": return `terms and passkey signatures of ${signed_in ?? "another"}, which set the limit within which Purser's code approved it (no person's signature approved this payment itself)`;
    case "code": return "approval by Purser's code, within a limit that nobody signed (no person's signature approved this payment)";
  }
}
/** What "verified" says, whole. `books`: whose words were laid beside the entry, or for logs which parts; `noted`: whose word the certificate is. */
export function verifiedSays(f: Facts, o: { ledger: string; certificate: string; books: string; noted: string }): string {
  const where = `the first entry about ${nameOf(f)} in the ledger ${o.ledger}, whose certificate ${fingerprint(o.certificate) ?? ""} is the one ${o.noted}`;
  return f.schema === "purser.evidence-payment/v1"
    ? `verified: ${o.books} the same exact terms (SHA-256 ${f.terms_sha256}), ${approvalWords(f.approval)}, payouts as far as the payment's dossier lists them (the ids, amount, currency and status of each) and invoice files as ${where}.`
    : `verified: beside ${where}, ${o.books}.`;
}

/** Whether it is about the one the reader means. `how`: where to say which one that is. */
export function namedStep(what: "company" | "payment", mine: string | null, its: string, how: string): Step {
  // Quoted, and letter by letter: a space at an end is a difference too.
  if (mine === null) return { what: "named", ok: null, says: `you did not say which ${what} you mean, as you noted it (${how}): this is about "${its}"` };
  return { what: "named", ok: mine === its, says: mine === its ? `it is about the ${what} you named, "${mine}"` : `it is about the ${what} "${its}", not about "${mine}", which you named` };
}
/** Whether the facts are those the entry is the hash of. */
export function factsStep(p: Pick<Proof, "facts" | "entry">): Step {
  const ok = entryText(entryOf(p.facts)) === entryText(p.entry);
  return { what: "facts", ok, says: ok ? "the kept facts have the hash that was written" : "the kept facts are not the ones that were written: they were changed since" };
}
/** What became of the payouts since: one that stands otherwise, and one that was not there. */
function payoutWords(then: PaymentFacts["payouts"], now: PaymentFacts["payouts"]): string {
  const said = then.flatMap((p) => { const n = now.find((x) => x.request_id === p.request_id); return n && n.status !== p.status ? [`its payout was ${p.status} then and is ${n.status} now`] : []; });
  const more = now.filter((x) => !then.some((p) => p.request_id === x.request_id)).length;
  return [...said, ...(more ? [`it has ${more} more now than were written: sent again after one failed or came back, or put in by somebody`] : [])].join("; ");
}
/** Whether what the books say now is what was written, and which part is not. */
export function booksStep(then: Facts, now: Facts, whose: string): Step {
  if (jcs(then as unknown as Json) === jcs(now as unknown as Json)) return { what: "books", ok: true, says: `${whose} the same as what was written` };
  const was = then as Record<string, unknown>, is = now as Record<string, unknown>;
  const other = Object.keys(was).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(is[k]));
  const paid = "payouts" in then && "payouts" in now ? payoutWords(then.payouts, now.payouts) : "";
  return { what: "books", ok: false, says: `${whose} something else than what was written (${other.join(", ")})${paid && `: ${paid}`}` };
}
export function receiptStep(p: Pick<Proof, "entry" | "receipt">): Step {
  const problem = receiptProblem(p.receipt, { collection: COLLECTION, contents: entryText(p.entry), transaction: p.receipt.transactionId });
  return { what: "receipt", ok: problem === null, says: problem === null ? `the receipt is whole, for this entry, as transaction ${p.receipt.transactionId}` : `the receipt does not hold: ${problem}` };
}
export function signedStep(receipt: Receipt, certificate: string, whose: string): Step {
  const ok = signedByLedger(receipt, certificate);
  return { what: "ledger_certificate", ok, says: ok ? `it is signed by the ledger with the certificate ${whose}` : `it is not signed by the ledger with the certificate ${whose}` };
}
/** Whether the ledger's list has this very entry, and has it first. Of logs that is less: another state of them has an id of its own. */
export function firstStep(p: Pick<Proof, "entry" | "facts">, transaction: string, first: { sha256: string; tx: string } | null): Step {
  const ok = first?.sha256 === p.entry.sha256 && first.tx === transaction;
  return { what: "ledger_now", ok, says: ok ? `the ledger holds it today, and nothing earlier for ${nameOf(p.facts)}${p.facts.schema === "purser.evidence-logs/v1" ? `; logs of another length than ${refOf(p.facts)} would be an entry of their own, and were not looked for` : ""}` : first ? `the ledger's first entry for this one is another (transaction ${first.tx})` : "the ledger does not hold it" };
}
