// The code-level rules that may release a tainted value at a sink (docs/security/agent-separation.md). Nothing else does:
// atSink (src/agentSeparation/taint.ts) refuses a tainted value or a handle anywhere money or a message could go.
//
//   amount     released only when the reader's total is code's own parse of the same text (src/ap/reading.ts) and the
//              purchase order the company holds (trusted: its own record) asks exactly the same, in the same currency.
//              No order: refused, a person decides. The released amount is the order's, not the text's.
//   account    released only through the payee checks: an IBAN whose checksum holds, whose supplier is on the allowlist
//              by name (the fraud check src/policy/fraudCore.ts assessAgainst: lookalikes, mixed alphabets, changed bank
//              details, another holder, words that ask to pay elsewhere), and whose SHA-256 is the one on file. The
//              released account is the allowlisted beneficiary (its id), never the IBAN the text printed.
//   recipient  never released from untrusted text: a reply-to or any address in an invoice body or an email is no
//              recipient. A message goes to the contact on file for the released beneficiary, or nowhere.
//   tool_name, url: never released.
// Every refusal says why; none throws past the caller except atSink's TaintRefusal, which the caller holds on.

import { createHash } from "node:crypto";
import { ibanValid } from "../lib/iban.js";
import { assessAgainst, type Beneficiary } from "../policy/fraudCore.js";
import { atSink, untrusted, type Origin, type Tainted } from "./taint.js";
import type { QuarantinedInvoice } from "./quarantine.js";

const RELEASED = Symbol("purser.released");

/** An amount a rule released: the purchase order's, in integer cents. Only releaseAmount makes one. */
export interface ReleasedAmount { readonly [RELEASED]: "amount"; readonly cents: number; readonly currency: string; readonly rule: "amount_matches_parse_and_po" | "signed_terms" }
/** An account a rule released: the allowlisted beneficiary on file. Only releaseAccount makes one. */
export interface PayoutAccount { readonly [RELEASED]: "account"; readonly beneficiary_id: string; readonly name: string; readonly iban_last4: string; readonly rule: "payee_checks" | "signed_terms_on_file" }

export type Release<T> = { ok: true; value: T } | { ok: false; why: string; codes?: string[] };

export const isReleased = (v: unknown, kind: "amount" | "account"): boolean => !!v && typeof v === "object" && (v as Record<symbol, unknown>)[RELEASED] === kind;

export const ibanSha256 = (iban: string): string => createHash("sha256").update(iban.replace(/\s+/g, "").toUpperCase()).digest("hex");

/**
 * The amount rule. `parsedTotalCents` is code's own parse of the same document; `po` is the company's purchase order
 * (its own record, so trusted), or null when there is none.
 */
export function releaseAmount(q: QuarantinedInvoice, rule: { parsedTotalCents: number | null; po: { cents: number; currency: string } | null }): Release<ReleasedAmount> {
  const total = q.values.total_cents, currency = q.values.currency;
  if (!total || !currency) return { ok: false, why: "the reading has no total or no currency" };
  if (rule.parsedTotalCents === null || rule.parsedTotalCents !== total.peek()) return { ok: false, why: "the reader's total is not code's own parse of the document" };
  if (!rule.po) return { ok: false, why: "no purchase order to check the amount against: a person decides" };
  if (rule.po.currency !== currency.peek()) return { ok: false, why: `the order is in ${rule.po.currency}, the invoice in another currency` };
  if (rule.po.cents !== total.peek()) return { ok: false, why: "the amount is not the purchase order's" };
  return { ok: true, value: Object.freeze({ [RELEASED]: "amount", cents: rule.po.cents, currency: rule.po.currency, rule: "amount_matches_parse_and_po" }) as ReleasedAmount };
}

/** The account rule: the payee checks, then the allowlisted beneficiary in place of the printed IBAN. */
export function releaseAccount(q: QuarantinedInvoice, rule: { allowlist: readonly Beneficiary[]; text: string }): Release<PayoutAccount> {
  const iban = q.values.iban;
  if (!iban) return { ok: false, why: "no IBAN: an account without one is checked by a person" };
  const raw = iban.peek();
  if (!ibanValid(raw)) return { ok: false, why: "the IBAN's checksum does not hold" };
  const sha = ibanSha256(raw);
  const finding = assessAgainst([...rule.allowlist], { vendor: q.values.vendor.peek(), iban: raw, bic: q.values.bic?.peek() ?? "" }, rule.text, sha);
  const stops = finding.signals.filter((s) => s.blocks || s.holds);
  if (finding.blocked || stops.length > 0) return { ok: false, why: `the payee checks stop it: ${stops.map((s) => s.code).join(", ") || "blocked"}`, codes: stops.map((s) => s.code) };
  const b = finding.allowlisted;
  if (!b || b.iban_sha256 !== sha) return { ok: false, why: "the account is not the one on file for this supplier" };
  return { ok: true, value: Object.freeze({ [RELEASED]: "account", beneficiary_id: b.beneficiary_id, name: b.name, iban_last4: b.iban_last4, rule: "payee_checks" }) as PayoutAccount };
}

/**
 * The rule on the payment path (src/executors/releaseGate.ts), at execution: the values come from terms whose hash the
 * execution guard has checked against the CFO's signature or the policy's limit (invariants 1 and 2), and the account
 * from the allowlist. The account is released only when the signed beneficiary is the active one on file, with the
 * last four the terms name; the amount only as a two-decimal amount in a three-letter currency under a terms hash.
 * The executor's own payee checks run as well; both must pass.
 */
export function releaseSigned(
  t: { beneficiary_id: string; amount: string; currency: string; iban_last4?: string },
  onFile: { beneficiary_id: string; name: string; iban_last4: string; status: string } | null,
  signed: { terms_sha256: string },
): { account: Release<PayoutAccount>; amount: Release<ReleasedAmount> } {
  const account: Release<PayoutAccount> = !onFile || onFile.beneficiary_id !== t.beneficiary_id ? { ok: false, why: `the signed payee ${t.beneficiary_id} is not on file` }
    : onFile.status !== "ACTIVE" ? { ok: false, why: `the signed payee ${t.beneficiary_id} is no longer the active account on file (${onFile.status})` }
    : t.iban_last4 !== undefined && t.iban_last4 !== onFile.iban_last4 ? { ok: false, why: "the signed account's last four are not the account on file" }
    : { ok: true, value: Object.freeze({ [RELEASED]: "account", beneficiary_id: onFile.beneficiary_id, name: onFile.name, iban_last4: onFile.iban_last4, rule: "signed_terms_on_file" }) as PayoutAccount };
  const m = /^(0|[1-9]\d{0,12})\.(\d{2})$/.exec(t.amount);
  const cents = m ? Number(m[1]) * 100 + Number(m[2]) : NaN;
  const amount: Release<ReleasedAmount> = !/^[0-9a-f]{64}$/.test(signed.terms_sha256) ? { ok: false, why: "no terms hash: nothing signed releases the amount" }
    : !m || !Number.isSafeInteger(cents) || cents <= 0 ? { ok: false, why: `the signed amount ${JSON.stringify(t.amount)} is not a positive two-decimal amount` }
    : !/^[A-Z]{3}$/.test(t.currency) ? { ok: false, why: "the signed currency is not a three-letter code" }
    : { ok: true, value: Object.freeze({ [RELEASED]: "amount", cents, currency: t.currency, rule: "signed_terms" }) as ReleasedAmount };
  return { account, amount };
}

/** Where a message to a supplier goes: the contact on file for the released beneficiary. Never an address from a text. */
export function recipientFor(account: PayoutAccount, contactsOnFile: Readonly<Record<string, string>>): Release<string> {
  if (!isReleased(account, "account")) return { ok: false, why: "a recipient is looked up for a released account only" };
  const to = Object.hasOwn(contactsOnFile, account.beneficiary_id) ? contactsOnFile[account.beneficiary_id]! : null;
  return to ? { ok: true, value: atSink("recipient", to) } : { ok: false, why: "no contact on file for this supplier" };
}

/** The addresses a text names (a Reply-To, a "send the remittance to"), as code finds them: tainted, for evidence only. */
export function addressesIn(text: string, origin: Origin): Tainted<string>[] {
  const found = new Set<string>();
  for (const m of (typeof text === "string" ? text : "").matchAll(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}/g)) found.add(m[0].toLowerCase());
  return [...found].map((a) => untrusted(a, origin));
}

/**
 * The payout's inputs as the executor takes them: a released account and a released amount, nothing tainted. A
 * tainted or handle value in either place is refused (TaintRefusal), whatever the caller meant.
 */
export function payoutInputs(account: PayoutAccount | Tainted<string> | string, amount: ReleasedAmount | Tainted<number> | number): { beneficiary_id: string; cents: number; currency: string } {
  const a = atSink("account", account as PayoutAccount | Tainted<PayoutAccount>);
  const m = atSink("amount", amount as ReleasedAmount | Tainted<ReleasedAmount>);
  if (!isReleased(a, "account")) throw new TypeError("an account reaches a payout only as released by the payee checks");
  if (!isReleased(m, "amount")) throw new TypeError("an amount reaches a payout only as released by the amount rule");
  return { beneficiary_id: a.beneficiary_id, cents: m.cents, currency: m.currency };
}

