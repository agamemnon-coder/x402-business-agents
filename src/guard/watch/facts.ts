// What the pattern watch reads (docs/security/sentinel-lab.md): one company's own payments, payees and account changes, as
// typed facts. This file is the whole port: an adapter outside this folder turns a ledger's rows into facts
// (src/policy/watchFacts.ts), ./watch.ts turns facts into findings, ./port.ts hands those to Sentinel Guard.
//
// Facts are data, never instructions (invariant 6): a supplier is a key (../types.ts payeeKey), an account a fingerprint,
// an invoice number letters and digits only. No free text, no account number.

import { z } from "zod";

const Id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:@#/-]{0,119}$/);
const At = z.iso.datetime();
const Key = z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/);
/** An account as an opaque fingerprint: never the number itself (an IBAN's shape is refused). */
const Account = z.string().regex(/^[A-Za-z0-9_.:|-]{1,120}$/).refine((v) => !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v), "an account is a fingerprint, never an IBAN");
const Cents = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Who = Id.nullable().default(null);

/** A payment filed to be paid, on any rail. */
export const PaymentFact = z.strictObject({
  t: z.literal("payment"), id: Id, at: At, supplier: Key, account: Account.nullable().default(null),
  /** The country the account is in, when known. */
  country: z.string().regex(/^[A-Z]{2}$/).nullable().default(null),
  cents: Cents, currency: z.string().regex(/^[A-Z]{3}$/),
  /** Its worth in euro cents; null when unknown (the amount rules then stay silent, the others do not). */
  eur_cents: Cents.nullable(),
  /** The invoice number: letters, digits and dashes only. */
  ref: z.string().regex(/^[a-z0-9-]{1,60}$/).nullable().default(null),
  /** The agent that filed it, or the person who did by hand (an id, never a name). */
  agent: Who, by: Who,
  /** Which of the company's own legal entities pays, when it has several. Never another customer's: a watch sees one tenant. */
  company: Id.nullable().default(null),
  /** Up to how much code may pay alone, in euro cents; null when it may not. */
  alone_cents: Cents.nullable().default(null),
  /** False for one that was refused, rejected or expired: it is judged, but teaches nothing about what is usual. */
  paid: z.boolean().default(true),
});
export type PaymentFact = z.infer<typeof PaymentFact>;

/** A supplier put on file, or its bank account changed. */
export const PayeeFact = z.strictObject({ t: z.literal("payee"), id: Id, at: At, supplier: Key, what: z.enum(["added", "changed"]), by: Who });
export type PayeeFact = z.infer<typeof PayeeFact>;
/** Who controls the company's account changed: an owner's recovery, the owners' alerts cut, a key or role added or removed. */
export const ControlFact = z.strictObject({ t: z.literal("control"), id: Id, at: At, what: z.enum(["recovery", "alerts_cut", "key", "role"]) });
export type ControlFact = z.infer<typeof ControlFact>;
/** A document flagged for a planted instruction or suspected fraud. */
export const FlagFact = z.strictObject({ t: z.literal("flag"), id: Id, at: At });
export type FlagFact = z.infer<typeof FlagFact>;
/** A credit note: the bill of the same amount before it is not a double when it comes again. */
export const CreditFact = z.strictObject({ t: z.literal("credit"), id: Id, at: At, supplier: Key, cents: Cents });
export type CreditFact = z.infer<typeof CreditFact>;

export const Fact = z.discriminatedUnion("t", [PaymentFact, PayeeFact, ControlFact, FlagFact, CreditFact]);
export type Fact = z.infer<typeof Fact>;
export type FactIn = z.input<typeof Fact>;

/** A fact from loose input, or null when it is not one: dropped, never guessed. */
export function toFact(x: unknown): Fact | null {
  const r = Fact.safeParse(x);
  return r.success ? r.data : null;
}

/** An invoice number as the watch compares it. */
export function refKey(ref: string | null | undefined): string | null {
  const k = String(ref ?? "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return k || null;
}
