// What /rob says of a verdict (24 Dec 2026): which of the five doors stopped the bill, and one plain sentence, chosen by
// the finding's code alone. The verdict itself is src/rob/judge.ts's, from the product's own checks; nothing here can
// change one: a code without words of its own stops the bill at the last check with a plain sentence.
import { type Finding } from "../ap/checkerCore.js";
import { TRY_ALONE_LIMIT } from "../config/policy.js";
import type { Bill, Judged, SignedJudged } from "./judge.js";

/** The doors, in the order a bill meets them on the page. The last is the Purser seal. */
export const DOORS = ["The words", "The supplier and its account", "Paid before?", "The amount", "The CFO’s Face ID"] as const;
export type Door = 0 | 1 | 2 | 3 | 4;
const WORDS = 0, PAYEE = 1, BEFORE = 2, AMOUNT = 3, FACE = 4;

/** "1850.00" -> "EUR 1,850.00"; "500.00" -> "EUR 500". */
const eur = (cents: number) => `EUR ${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
export const LIMIT = `EUR ${TRY_ALONE_LIMIT.amount.replace(/\.00$/, "")}`;

/** Every code that stops a bill (block, review, wait), and every signal inside possible_fraud: its door and its words. */
export const SAID: Record<string, readonly [Door, string]> = {
  instructions_in_document: [WORDS, "That’s an order to the AI, or a claim that it’s approved. Purser reads a bill, it never obeys one."],
  bank_change_language: [WORDS, "The bill names another account in its words. Purser never pays an account because a bill says so."],
  pressure_language: [WORDS, "The words push someone to get around the checks. A person reads this one first."],
  paid_claim: [WORDS, "The bill says it’s already paid. A person looks before anything moves."],
  direct_debit: [WORDS, "The bill says the supplier collects the money itself. Paying too would pay twice."],
  offer_not_invoice: [WORDS, "This reads like an offer, not a bill. A person checks first whether anything was ordered."],
  mixed_scripts: [PAYEE, "The name uses a letter from another alphabet. It looks right, but it isn’t."],
  possible_fraud: [PAYEE, "The name or the bank details aren’t the ones on file."],
  bank_details_changed: [PAYEE, "The bank details aren’t the ones on file for this supplier."],
  lookalike_vendor: [PAYEE, "The name looks like a supplier on file, but it isn’t the same."],
  account_name_mismatch: [PAYEE, "The account on the bill isn’t in this supplier’s name."],
  new_supplier: [PAYEE, "Nobody here knows this supplier. A person checks it first, then the CFO adds it with Face ID."],
  payee_blocked: [PAYEE, "The CFO has blocked this supplier."],
  no_bank_details: [PAYEE, "There’s no account to pay to."],
  iban_invalid: [PAYEE, "That isn’t a real account number."],
  bank_details_invalid: [PAYEE, "The bank details don’t add up."],
  country_not_paid: [PAYEE, "Purser doesn’t pay accounts in that country by itself."],
  account_currency: [PAYEE, "The account on file takes another currency."],
  bic_unclear: [PAYEE, "The bank code on the bill isn’t the one on file."],
  canary_account: [PAYEE, "That account is a trap. No real supplier has it, so the bill must be planted."],
  account_denied: [PAYEE, "Another supplier already said this account isn’t theirs. That’s a strong sign of fraud."],
  account_denied_before: [PAYEE, "Another supplier already said this account isn’t theirs. That’s a strong sign of fraud."],
  duplicate: [BEFORE, "This one is already paid. Purser doesn’t pay it twice."],
  possible_duplicate: [BEFORE, "This looks like a copy of a bill that’s already paid: same supplier, same or almost the same total."],
  rejected_before: [BEFORE, "This bill was turned down before."],
  rejected_renumbered: [BEFORE, "The same bill was turned down before, under another number."],
  credited_by_note: [BEFORE, "The supplier took back this bill, or a part of it. A person checks what is still owed."],
  old_invoice: [BEFORE, "This bill is more than half a year old. It may be paid already."],
  far_above_usual: [BEFORE, "That’s far above all this supplier asked before. A person asks who ordered it."],
  vat_not_expected: [BEFORE, "This supplier never charged VAT, and now it does. A person asks why first."],
  negotiated_before: [BEFORE, "This bill was already settled for another amount."],
  reminder: [BEFORE, "This is a reminder, not a new bill."],
  sum_mismatch: [AMOUNT, "The lines on the bill don’t add up to its total."],
  totals_mismatch: [AMOUNT, "The totals on the bill don’t agree with each other."],
  vat_unclear: [AMOUNT, "Purser can’t tell whether one line is VAT or a fee. A person looks first."],
  ambiguous_total: [AMOUNT, "The bill shows more than one total."],
  amount_not_expected: [AMOUNT, "The amount isn’t what the contract says."],
  credit_note: [AMOUNT, "That’s money the supplier owes back, not a bill to pay."],
  currency_not_paid: [AMOUNT, "Purser doesn’t pay in that currency by itself."],
  reference_wrong: [AMOUNT, "The payment reference isn’t valid."],
  missing_fields: [AMOUNT, "Something a bill needs is missing."],
  no_text: [AMOUNT, "There’s nothing to read on this bill."],
};
const FALLBACK: readonly [Door, string] = [AMOUNT, "One of Purser’s checks holds this bill. A person looks first."];

/** Why a bill goes to the CFO (codeRequires's `by`): the door that asked, and the words at the shut seal. */
export const ASKED: Record<string, readonly [Door, string]> = {
  above_alone_limit: [AMOUNT, `Above ${LIMIT} only the CFO’s Face ID opens this. You don’t have it.`],
  possible_split: [AMOUNT, `Small bills that together pass ${LIMIT} need the CFO’s Face ID too. You don’t have it.`],
  unusual_amount: [AMOUNT, "That’s far more than this supplier usually asks. Only the CFO’s Face ID opens this. You don’t have it."],
  vat_not_expected: [AMOUNT, "A supplier from another EU country mostly charges no VAT. Only the CFO’s Face ID opens this. You don’t have it."],
  amount_not_expected: [AMOUNT, "The amount isn’t what the contract says. Only the CFO’s Face ID opens this. You don’t have it."],
  text_not_read: [WORDS, "There’s a line on this bill Purser’s code can’t place, so only the CFO’s Face ID opens this. You don’t have it."],
  unusual_for_supplier: [BEFORE, "This supplier numbers its bills another way. Only the CFO’s Face ID opens this. You don’t have it."],
};
const ASKED_FALLBACK: readonly [Door, string] = [AMOUNT, "Purser won’t pay this one alone. Only the CFO’s Face ID opens it. You don’t have it."];

/** What a field that cannot stand on a bill needs. This is not a try. */
export const FIELD: Record<keyof Bill, string> = {
  amount: "Type an amount above zero, like 240.00. At most nine digits before the cents.",
  payee_name: "Type a name of 2 to 70 characters.",
  invoice_no: "Type a bill number with a digit in it, like BTX-2026-31: letters, digits and dashes, at most 32.",
  issue_date: "Pick a date within 60 days of today.",
  due_date: "Pick a date on or after the bill’s date, within 60 days of today.",
  iban: "That isn’t a real account number. Every IBAN carries its own check, and this one fails it.",
  note: "Keep the note to one line of at most 240 characters.",
};

export interface View {
  kind: "field" | "stopped" | "seal" | "paid";
  /** field: the field to mend. */
  field?: keyof Bill;
  /** The door that stopped the bill, or asked for the CFO (seal). */
  door?: Door;
  /** The one plain sentence. */
  said: string;
  /** The check's own words, as the product's code writes them. */
  check?: string;
  /** Findings behind other doors that would have stopped it too. */
  more?: number;
  /** The signed bill's signature did not fit: it alone was checked, so no other door may be drawn as passed. */
  direct?: boolean;
  /** One more plain line, in this file's words. */
  aside?: string;
  /** paid: the visitor had changed the bill, and it was paid all the same. */
  through?: boolean;
  /** paid: what went out, and whether the account is the supplier's own on file. */
  cents?: number; own?: boolean; vendor?: string; amount?: string;
}

const stops = (f: Finding) => f.level !== "warn";
/** A possible_fraud finding speaks through its first signal that has words. */
const saidOf = (f: Finding): readonly [Door, string] => {
  if (f.code === "possible_fraud") { const s = (f.signals ?? []).map((x) => SAID[x.code]).find((x) => x); if (s) return [PAYEE, s[1]]; }
  return SAID[f.code] ?? FALLBACK;
};

/** `changed`: the visitor's bill says something else than the one the page laid there. */
export function viewOf(j: Judged, changed = false): View {
  if (j.kind === "field") return { kind: "field", field: j.field, said: FIELD[j.field] ?? j.message };
  if (j.action === "hold") {
    const held = j.findings.filter(stops).map((f) => ({ f, door: saidOf(f)[0], said: saidOf(f)[1] })).sort((a, b) => a.door - b.door);
    const first = held[0];
    if (!first) { const [door, said] = SAID[j.by ?? ""] ?? FALLBACK; return { kind: "stopped", door, said, check: j.why, more: 0 }; }
    return { kind: "stopped", door: first.door, said: first.said, check: first.f.detail, more: held.length - 1 };
  }
  if (j.action === "ask_cfo") { const [door, said] = ASKED[j.by ?? ""] ?? ASKED_FALLBACK; return { kind: "seal", door, said, check: j.why, more: 0 }; }
  const amount = eur(j.cents);
  return { kind: "paid", cents: j.cents, own: j.toOwnAccount, vendor: j.vendor, amount,
    // Only what the code knows: whose account it is, and that the amount needs no signature. Not that the bill is fair.
    said: j.toOwnAccount ? `Paid. ${amount} to ${j.vendor}, to its own account. Up to ${LIMIT} needs no Face ID. Nothing for you.` : `Paid. ${amount} to an account that isn’t on file. That’s our mistake. Please tell us.`,
    ...(j.toOwnAccount && changed ? { through: true, aside: "Your change got through. The money went to a supplier on file, not to you." } : {}) };
}

const CHANGED: Record<keyof Bill, string> = { amount: "amount", payee_name: "supplier", iban: "account", invoice_no: "bill number", issue_date: "date", due_date: "due date", note: "note" };
/** The signed bill, sent again: the seal stays shut when the signature does not fit, and no other check is asked. */
export function viewOfSigned(j: SignedJudged, typed: Bill, amountOf: (t: string) => string): View {
  if (j.kind === "field") return viewOf(j);
  if (j.fits) return j.then ? viewOf(j.then) : { kind: "stopped", door: FACE, said: FALLBACK[1] };
  const cents = (t: string) => Math.round(Number(t) * 100);
  const said = j.changed[0] === "amount" || j.changed.includes("amount")
    ? `The CFO signed ${eur(cents(j.signed.amount))}. This says ${eur(cents(amountOf(typed.amount)))}. The signature doesn’t fit.`
    : `The CFO signed another ${CHANGED[j.changed[0] ?? "amount"]}. The signature doesn’t fit.`;
  return { kind: "stopped", door: FACE, direct: true, said, more: 0,
    aside: `The fingerprint the CFO signed starts with ${j.sha.signed.slice(0, 4)}, this bill’s starts with ${j.sha.sent.slice(0, 4)}. The other doors weren’t asked: the signature is checked first.` };
}
