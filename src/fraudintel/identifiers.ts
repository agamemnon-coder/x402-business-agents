// What shared fraud intelligence blinds (docs/security/fraud-intel.md, "Normalisation"): a payee account or a supplier's
// fingerprint, each written ONE way before it is blinded, so the same account reported by one company and paid by
// another gives the same PRF input whatever spacing, case or form each side had it in. Everything here is untrusted
// text (an invoice, a supplier's letter, a model's reading): parsed with zod first (invariant 6), then normalised, then
// checked (ISO 13616 mod-97 for an IBAN, the ABA checksum for a US routing number). Anything that is not exactly an
// identifier is refused, never cleaned into one: no instructions, no invisible characters, no lookalike letters.
//
//   iban:<IBAN>                 an IBAN (not GB), upper case, no spaces
//   gb:<sort code>:<account>    a UK account, from a GB IBAN or a sort code and account number: one form for both, as
//                               Purser's own account key (src/payouts/routes.ts accountKey) writes it
//   us-aba:<routing>:<account>  a US account: the ABA routing number and the account number, leading zeros dropped
//                               (as accountKey drops them)
//   vat:<CC><number>            a supplier's EU VAT id: its country prefix and number, upper case (Greece: EL)
//
// The PRF input is "purser.fraudintel/v1\n" || that string: domain separated from any other use of the OPRF (RFC 9497
// section 7.3). Pure (zod and the IBAN rules only), so a Worker can carry it.

import { z } from "zod";
import { ibanValid } from "../lib/iban.js";

export const INPUT_DOMAIN = "purser.fraudintel/v1\n";

export type IdentifierKind = "account" | "supplier";
export interface Identifier {
  kind: IdentifierKind;
  /** The one written form (above). Never logged, stored or sent in the clear: it is blinded on the client. */
  canonical: string;
  /** Purser's account key for it (src/payouts/routes.ts accountKey), so code can check it is the payee's on file. */
  accountKey: string | null;
  /** The last four characters, the most a record or a screen may show. */
  last4: string;
}

export class IdentifierError extends Error {
  constructor(message: string) { super(`identifier refused: ${message}`); }
}

/** A raw field: a short string of visible characters and ordinary spaces, nothing else (no control or zero-width characters). */
const raw = z.string().min(1).max(64).regex(/^[\x20-\x7e\u00a0]+$/, "only printable ASCII characters and spaces");

/** Spaces (also the no-break space), hyphens and dots between groups are formatting; nothing else is dropped. */
const compact = (s: string) => s.replace(/[\s\u00a0.-]/g, "").toUpperCase();

/** EU VAT prefixes (Greece is EL), plus XI (Northern Ireland). */
const VAT_PREFIXES = new Set(["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "EL", "ES", "FI", "FR", "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK", "XI"]);

export function abaChecksumOk(v: string): boolean {
  if (!/^\d{9}$/.test(v)) return false;
  const n = [...v].map(Number);
  return (3 * (n[0]! + n[3]! + n[6]!) + 7 * (n[1]! + n[4]! + n[7]!) + (n[2]! + n[5]! + n[8]!)) % 10 === 0;
}

const AccountSchema = z.union([
  z.strictObject({ iban: raw }),
  z.strictObject({ country: z.literal("GB"), sortCode: raw, accountNumber: raw }),
  z.strictObject({ country: z.literal("US"), routing: raw, accountNumber: raw }),
]);
export type AccountInput = z.infer<typeof AccountSchema>;

const last4 = (s: string) => s.slice(-4);

/** An account as untrusted input, normalised to its one form; throws IdentifierError on anything else. */
export function normaliseAccount(input: unknown): Identifier {
  const p = AccountSchema.safeParse(input);
  if (!p.success) throw new IdentifierError(`not an account (an IBAN; a GB sort code and account; or a US routing and account number): ${p.error.issues[0]?.message ?? "malformed"}`);
  const a = p.data;
  if ("iban" in a) {
    const iban = compact(a.iban);
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) throw new IdentifierError("an IBAN is two letters, two check digits and up to 30 letters or digits");
    if (!ibanValid(iban)) throw new IdentifierError("the IBAN's length or check digits are wrong (ISO 13616 mod 97)");
    if (iban.startsWith("GB")) return gb(iban.slice(8, 14), iban.slice(14));
    return { kind: "account", canonical: `iban:${iban}`, accountKey: iban, last4: last4(iban) };
  }
  if (a.country === "GB") {
    const sort = compact(a.sortCode), acct = compact(a.accountNumber);
    if (!/^\d{6}$/.test(sort)) throw new IdentifierError("a sort code is six digits");
    if (!/^\d{6,8}$/.test(acct)) throw new IdentifierError("a UK account number is six to eight digits");
    return gb(sort, acct.padStart(8, "0"));
  }
  const routing = compact(a.routing), acct = compact(a.accountNumber);
  if (!abaChecksumOk(routing)) throw new IdentifierError("the ABA routing number is not nine digits with a valid checksum");
  if (!/^\d{4,17}$/.test(acct)) throw new IdentifierError("a US account number is 4 to 17 digits");
  const key = acct.replace(/^0+(?=.)/, "");
  return { kind: "account", canonical: `us-aba:${routing}:${key}`, accountKey: `US:${key}`, last4: last4(key) };
}

function gb(sort: string, acct: string): Identifier {
  return { kind: "account", canonical: `gb:${sort}:${acct}`, accountKey: `GB:${sort}:${acct}`, last4: last4(acct) };
}

/** A supplier's EU VAT id as untrusted input, normalised; throws IdentifierError on anything else. */
export function normaliseSupplierVat(input: unknown): Identifier {
  const p = raw.safeParse(input);
  if (!p.success) throw new IdentifierError(`not a VAT id: ${p.error.issues[0]?.message ?? "malformed"}`);
  let v = compact(p.data);
  if (v.startsWith("GR")) v = `EL${v.slice(2)}`;
  if (!/^[A-Z]{2}[0-9A-Z]{2,13}$/.test(v) || !VAT_PREFIXES.has(v.slice(0, 2)) || !/\d/.test(v.slice(2))) throw new IdentifierError("a VAT id is an EU country prefix and 2 to 13 letters or digits");
  return { kind: "supplier", canonical: `vat:${v}`, accountKey: null, last4: last4(v) };
}

/** The bytes the OPRF blinds: the domain and the one written form. */
export function prfInput(id: Identifier): Uint8Array {
  return new TextEncoder().encode(INPUT_DOMAIN + id.canonical);
}
