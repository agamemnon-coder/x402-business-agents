// What goes into the ledger that only grows (./evidence.ts), and what it is the hash of.
//
//   the facts   what Purser's books say of one payment that is paid, or of one company's logs on one day: ids and hashes, no
//               name, no amount and no account number. Kept in Purser, and in the file a company takes with it.
//   the entry   {"v","id","sha256"} and nothing else. `id` says which payment or which state of the logs, as a hash, so a second
//               and different statement about the same one is seen; `sha256` is the hash of the facts.
//
// Both follow from the books alone, so after a crash, or a database put back from a copy, the same entry is made again and is
// found in the ledger instead of being written twice.
//
// A leaf: the check anyone can run (../../scripts/evidenceCheck.ts) uses this file too.
import { createHash } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { z } from "zod";
import type { PaymentDossier } from "../../../src/dossier/dossier.js";
import { canonicalTerms, type Terms } from "../../../src/lib/terms.js";

export const ENTRY_VERSION = "purser.evidence/v1";
/** The one collection of the ledger they are all in: how many there are says nothing about one company. */
export const COLLECTION = "purser-evidence-v1";

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const HEX64 = /^[0-9a-f]{64}$/;
/** A payment's id as Purser gives it (nextProposalId, src/policy/approvals.ts), in the one way it is written: the entry's id is made
 *  of it, so "P-1001 " or "P-01001" beside "P-1001" would be another payment to the ledger and the same one to a person's eye. */
export const PAYMENT_ID = /^P-(?:\d{4}|[1-9]\d{4,14})$/;
const Hash = z.string().regex(HEX64), Id = z.string().regex(/^[\x21-\x7e]{1,200}$/), Company = z.string().regex(/^t_[A-Za-z0-9_-]{6,64}$/);

const PaymentFacts = z.object({
  schema: z.literal("purser.evidence-payment/v1"), company: Company, proposal_id: z.string().regex(PAYMENT_ID), kind: Id,
  /** SHA-256 of the exact terms: what the passkey signs. */
  terms_sha256: Hash,
  /** What the approval stands on (src/policy/signedApproval.ts), and the hash of each passkey's signed answer. "code": Purser's own code
   *  approved it within a limit that nobody signed, so there is no signature. */
  approval: z.object({ by: z.enum(["passkey", "batch", "limit", "code"]), signed_in: Id.nullable(), signed_terms_sha256: Hash.nullable(), signatures: z.array(Hash).max(50) }).strict(),
  /** Every payout its dossier lists (src/dossier/dossier.ts): the one under the request id in its terms, and one sent in the place of that
   *  one, which names it. One in the books that names neither is not seen here, whatever invoice or approval it carries. Of each: Purser's
   *  own request id, the id the paying side gave it, and how it stands. The amount and currency of each are those of the terms, or there are no facts
   *  (paymentFacts): so they are in the hash of the terms, and stand here in no other way. */
  payouts: z.array(z.object({ request_id: Id, transfer_id: Id.nullable(), status: z.string().regex(/^[A-Z_]{1,40}$/) }).strict()).min(1).max(50),
  /** SHA-256 of each invoice file that was paid. */
  invoices: z.array(Hash).max(500),
}).strict();
export type PaymentFacts = z.infer<typeof PaymentFacts>;

const LogFacts = z.object({
  schema: z.literal("purser.evidence-logs/v1"), company: Company,
  /** The engine's whole audit log: how many rows, and the hash of the last, which every row before it is in. */
  audit: z.object({ rows: z.number().int().min(1), head: Hash }).strict().nullable(),
  /** The newest signed checkpoint of that log, and the newest one over the company's security events. */
  checkpoint: z.object({ n: z.number().int().min(1), id: Hash }).strict().nullable(),
  security: z.object({ n: z.number().int().min(1), id: Hash }).strict().nullable(),
}).strict();
export type LogFacts = z.infer<typeof LogFacts>;

export const Facts = z.discriminatedUnion("schema", [PaymentFacts, LogFacts]);
export type Facts = z.infer<typeof Facts>;

/** What the facts are about, by a name a person can type: a proposal's id, or how far each log was. */
export const refOf = (f: Facts): string => (f.schema === "purser.evidence-payment/v1" ? f.proposal_id : `log-${f.audit?.rows ?? 0}.checkpoint-${f.checkpoint?.n ?? 0}.security-${f.security?.n ?? 0}`);
/** The same for a person to read, whole: which payment or which logs, and whose. */
export const nameOf = (f: Facts): string => (f.schema === "purser.evidence-payment/v1" ? `the payment ${f.proposal_id} of the company ${f.company}` : `the logs of the company ${f.company}, as far as ${refOf(f)}`);
export const kindOf = (f: Facts): "payment" | "logs" => (f.schema === "purser.evidence-payment/v1" ? "payment" : "logs");

export const Entry = z.object({ v: z.literal(ENTRY_VERSION), id: Hash, sha256: Hash }).strict();
export type Entry = z.infer<typeof Entry>;

export function entryOf(f: Facts): Entry {
  return { v: ENTRY_VERSION, id: sha256([ENTRY_VERSION, kindOf(f), f.company, refOf(f)].join("\n")), sha256: sha256(jcs(f as unknown as Json)) };
}
/** The very text that is written: the receipt is held to it, letter by letter. */
export const entryText = (e: Entry): string => JSON.stringify({ v: e.v, id: e.id, sha256: e.sha256 });

/** An entry as the ledger hands it back; null for a text that is none of these. */
export function readEntry(contents: string): Entry | null {
  let raw: unknown;
  try { raw = JSON.parse(contents); } catch { return null; }
  const p = Entry.safeParse(raw);
  return p.success && entryText(p.data) === contents ? p.data : null;
}

/** Why a payment's facts cannot be stated now. It is asked about again; nothing is written meanwhile. */
export class NotYet extends Error {}

type Receipt = NonNullable<PaymentDossier["approvals"][number]["passkeys"][number]["receipt"]>;
/** One passkey's signed answer: which key, over which terms, and the signature itself. */
const signatureHash = (r: Receipt): string => sha256(jcs({ credential_id: r.credential_id, terms_sha256: r.terms_sha256, assertion: { ...r.assertion } } as unknown as Json));
/** Every one that approved it, whichever approval it stands under: one that cannot be read is not passed over. */
const signaturesOf = (d: PaymentDossier): string[] => [...new Set(d.approvals.filter((a) => a.decision === "APPROVED").flatMap((a) => a.passkeys).filter((p) => p.outcome === "APPROVED").map((p) => {
  if (!p.receipt) throw new NotYet("one of its passkey signatures cannot be read");
  return signatureHash(p.receipt);
}))].sort();

/** The hash of a dossier's terms, made here and not taken over. */
function termsHashOf(d: PaymentDossier): string {
  let hash: string;
  try { hash = sha256(canonicalTerms(d.terms.terms as unknown as Terms)); } catch { throw new NotYet("the payment's terms cannot be read"); }
  if (hash !== d.terms.sha256) throw new NotYet("the payment's terms do not have the hash the books give them");
  return hash;
}

/**
 * What a payment's dossier says of it, in hashes. `signedIn`: the dossier of the batch or of the limit it stands on, when the
 * signature is there. `since`: it was written before, and is stated again to compare, however its payouts stand now; without it, one
 * of them has to be paid. Throws NotYet when none is, or when Purser's own books do not hold together: that is no proof to keep.
 */
export function paymentFacts(company: string, d: PaymentDossier, signedIn: PaymentDossier | null, since = false): PaymentFacts {
  const hash = termsHashOf(d), s = d.signature;
  if (!s.verifies || !s.by) throw new NotYet("the approval on record does not verify in Purser's own books");
  if (s.signed_in !== null && signedIn?.payment.proposal_id !== s.signed_in) throw new NotYet("where it was signed cannot be read");
  const signatures = signaturesOf(signedIn ?? d);
  if (s.by !== "code" && !signatures.length) throw new NotYet("the passkey's signature is not in the books");
  // A payment by a file for the company's own bank stays FILED: Purser makes the file, and that bank pays.
  const done = d.payment.kind === "bank_file_payment" ? ["FILED", "PAID"] : ["PAID"];
  const all = d.rail.transfers, { amount, currency } = d.terms.terms;
  if (!all.length) throw new NotYet("no payout of it is in the books");
  if (!since && !all.some((t) => done.includes(t.status))) throw new NotYet("no payout of it is paid");
  if (typeof amount !== "string" || all.some((t) => t.amount !== amount || t.currency !== currency)) throw new NotYet("a payout of it is not of the amount and currency in its terms");
  return PaymentFacts.parse({
    schema: "purser.evidence-payment/v1", company, proposal_id: d.payment.proposal_id, kind: d.payment.kind, terms_sha256: hash,
    approval: { by: s.by, signed_in: s.signed_in, signed_terms_sha256: signedIn ? termsHashOf(signedIn) : null, signatures },
    payouts: all.map((t) => ({ request_id: t.request_id, transfer_id: t.transfer_id, status: t.status })).sort((a, b) => (a.request_id < b.request_id ? -1 : 1)),
    invoices: [...new Set(d.checks.invoices.map((i) => i.doc_sha256))].sort(),
  });
}
