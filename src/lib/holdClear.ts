// What a person can do with an invoice the checks hold (22 Dec 2026): not pay it, or, where a person's own look answers
// the reason, "I checked it, carry on" with their passkey (src/ap/holdClearance.ts keeps it, cloud/src/holdActions.ts binds
// it). This file says which holds that can be, and what exactly is signed. Pure: no imports, so the route and the page's
// words use the same list.
//
// Deny by default: only the reasons named here, and only at level "review"; of what blocks, only the Checker agent's own
// refusal, which code's checks never give. Everything else keeps its own way out:
//   - a changed account, or a change of bank or a doubtful bank code for a supplier not on file: the call-back (docs/security/fraud-defense.md);
//   - another supplier's invoice with the same number and total: both are compared, and an owner rejects one or releases both;
//   - an earlier invoice with the same number, written differently: never cleared (src/ap/inbox.ts clearPossibleDuplicate);
//   - a bill the supplier collects itself: an owner releases that one thing with their passkey (release_debit), or it is not paid;
//   - what the checks block, and what cannot be paid as it is (no account, no total, a credit note, a reminder).
// A sanctions hit, a stale list, a cap and stopped payments are no findings: the payment's own gates refuse those after a
// clearance as before it.

/** A finding as this file reads it (src/ap/checkerCore.ts Finding). */
export interface HeldFinding { code: string; level: string; detail: string; twin_of?: string; of?: string; other_supplier?: true; cleared?: string }
/** One reason as it is shown and signed: the code, the engine's own words, and the other invoice it names. */
export interface HoldReason { code: string; detail: string; of: string | null }
export type HoldNext = "callback" | "compare" | "supplier" | "debit" | "reject";
export interface HoldWays {
  /** What holds it, in the checks' order. Empty for an invoice that only waits for its supplier, or is not held. */
  reasons: HoldReason[];
  /** Whether a person's passkey may end this hold: every reason is one a person can answer. */
  clear: boolean;
  /** The reason that keeps it from being cleared, and what does end it; null when `clear`, or when nothing holds it. */
  because: string | null;
  next: HoldNext | null;
}

/** The Checker agent's own hold (src/ap/checkerAgent.ts): code's checks never find it again by themselves. */
export const CHECKER_HOLD = "checker_hold";
/**
 * The Checker agent's own refusal: it blocks, and an owner's passkey may end exactly that. Code's own blocks have no such way. */
export const CHECKER_REJECT = "checker_reject";
/** A note: what the agent said against the invoice earlier, and that it ended (src/ap/checkerAgent.ts standingWords). Nobody pays it alone. */
export const CHECKER_ENDED = "checker_word_ended";
/** What an ordinary invoice may mention in its small print. */
export const WORDS_MENTIONED = ["reminder_words", "credit_words", "receipt_words"] as const;
/** The reasons a person can answer by looking. Anything not named here is not: ksef_part_paid and ksef_settlement are left out on
 * purpose, as clearing one would pay the whole of an invoice that is partly paid, or set off against other sums.
 */
export const CLEARABLE_HOLDS: ReadonlySet<string> = /* @__PURE__ */ (() => new Set([
  "ambiguous_total", "totals_mismatch", "hidden_text", "read_from_scan", "sender_unverified", "instructions_in_document", "pressure_language",
  "bank_change_language", "paid_claim", "possible_duplicate", "rejected_before", CHECKER_HOLD, "ai_unavailable", "ai_reading_refused",
  // 22 Dec 2026: a payment reference that fails its own check, and what may be a BIC beside the IBAN on file. The BIC of
  // plainly another bank is possible_fraud, a block.
  "bic_unclear", "reference_wrong",
  // 24 Dec 2026: five more signs of fraud (src/ap/fraudChecks.ts). A look answers each; the payment then takes a signature.
  "rejected_renumbered", "offer_not_invoice", "credited_by_note", "account_denied_before", "old_invoice",
  // 1 Jan 2027: what the supplier's earlier invoices say of this one (src/ap/vatExpected.ts, src/ap/patternChecks.ts). The supplier, or whoever ordered, answers it.
  "vat_not_expected", "far_above_usual",
  // 1 Jan 2027: its order was closed while it waited for the goods (src/ap/purchaseOrders.ts closedWhileHeld). A person says whether the bill is still right.
  "order_closed",
  // 24 Dec 2026: the only VAT line names a fee and its rate fits ("Tax insurance 21%"): a person says whether it is VAT.
  "vat_unclear",
  // And what a person corrected or typed (src/ap/correct.ts): each field as it was read and as it is now is in the words
  // that are signed, so another correction is another reason. Its payment never goes without the approver's signature.
  "corrected",
  // 24 Dec 2026: an invoice that only mentions a reminder, a credit note or a receipt (src/ap/classify.ts ruleSignals). One
  // that is so by its own name or by the model is `reminder`, `credit_note` or `receipt`, which no look ends.
  ...WORDS_MENTIONED,
  // 24 Dec 2026: an invoice whose amounts were read and whose text is far longer than an invoice's (src/ap/textBounds.ts):
  // the person read the rest themselves. One nobody could read is `no_text`: its amounts are typed first.
  "not_read_in_full",
  // 24 Dec 2026: a paper filed as an invoice on its heading alone (src/ap/billWords.ts): "is this a bill?" is a person's to answer.
  "maybe_a_bill",
  // The payee at Airwallex was not the account on file, or was not readable (src/policy/payeeAtBank.ts): it is read again before any send.
  "payee_at_bank", "payees_unreadable",
  // The own-bank file of its payment was given back (src/payouts/ownBank.ts givesBack): a person looks, and it is signed anew.
  "bank_file_given_back",
  // Another supplier said on the phone that the account is not its own: a person who called this one may carry on, once it is on file.
  "account_denied",
  // 25 Dec 2026: a file the malware scan could not check in full, that a person let in from the quarantine (src/ap/fileQuarantine.ts).
  "released_file",
  // 31 Dec 2026: a file that a flow in another program handed in (src/ap/inbox.ts flowFinding): a person looks who sent it.
  "came_by_flow",
  // 31 Dec 2026: one of a pile, or out of a mail nobody opened, handed in from Outlook, Word, Excel or PowerPoint: a person looks who sent it.
  "came_unseen",
  // 29 Dec 2026: a second check of the text was switched on and gave no answer (src/ap/textOpinion.ts): the person read it themselves.
  "second_look_missing",
  "einvoice_long_line", "peppol_direct_debit", "peppol_not_a_bill", "peppol_not_a_transfer", "peppol_payee_not_seller", "peppol_prepaid", "peppol_rule", "peppol_several_accounts", "ksef_not_a_transfer", "ksef_rule", "ksef_several_accounts", "ksef_third_party",
]))();
/** On a cleared invoice (level "warn"): a person ended the hold, so its payment always takes the approver's signature. */
export const CLEARED_FINDING = "cleared_by_person";
/** Blocks a sandbox company's invoice for its real account (src/engine/host.ts): no hold of the checks, and never cleared here. */
export const REAL_IBAN_FINDING = "sandbox_real_iban";

/** The level a reason stands at while nobody ended it. */
export const heldLevel = (code: string): "block" | "review" => (code === CHECKER_REJECT ? "block" : "review");
/** What stops the invoice: everything but a note, a supplier to add, and the sandbox's own block. A level not known stops it. */
export const stopsPayment = (f: HeldFinding): boolean => f.level !== "warn" && f.level !== "wait" && f.code !== REAL_IBAN_FINDING;
export const reasonOf = (f: HeldFinding): HoldReason => ({ code: f.code, detail: f.detail, of: f.twin_of ?? f.of ?? null });

/** Why one reason is not a person's to answer: what ends it instead; null when it is. */
function otherWay(f: HeldFinding, all: readonly HeldFinding[]): HoldNext | null {
  if (f.code === "bank_details_changed" || f.code === "possible_fraud") return "callback";
  if (f.other_supplier) return "compare";
  // Its own release, of exactly the notices shown (src/ap/inbox.ts releaseDirectDebit): never one tick among other reasons.
  if (f.code === "direct_debit" && f.level === "review") return "debit";
  // 24 Dec 2026: a wrong refusal by the agent had no way out but to "correct" a field that was read right.
  if (f.code === CHECKER_REJECT && f.level === "block") return null;
  if (f.level !== "review" || !CLEARABLE_HOLDS.has(f.code)) return "reject";
  // The same number written differently: a person rejects it, or pays it by hand.
  if (f.code === "possible_duplicate" && !f.twin_of) return "reject";
  // "Our bank details have changed", or a doubtful bank code, for a supplier not on file: there is no account on file it could match.
  if ((f.code === "bank_change_language" || f.code === "bic_unclear") && all.some((x) => x.level === "wait")) return "callback";
  return null;
}

export function holdWays(findings: readonly HeldFinding[]): HoldWays {
  const stops = findings.filter(stopsPayment);
  const ways = stops.map((f) => ({ f, next: otherWay(f, findings) })).filter((x) => x.next !== null);
  // The gravest first: a call-back before a comparison before a plain "no"; a release of a collected bill last of all.
  const first = (["callback", "compare", "reject", "debit"] as const).map((n) => ways.find((x) => x.next === n)).find(Boolean);
  const waits = findings.find((f) => f.level === "wait");
  return {
    reasons: stops.map(reasonOf), clear: stops.length > 0 && !first,
    because: first ? first.f.code : !stops.length && waits ? waits.code : null,
    next: first ? first.next : !stops.length && waits ? "supplier" : null,
  };
}

/** What the clearance is bound to, as one text: the invoice's content and its reasons as shown. The page writes the same. */
export const holdClearText = (contentSha256: string, reasons: readonly HoldReason[]): string =>
  `purser/hold-clear/v1\n${contentSha256}\n${JSON.stringify(reasons.map((r) => [r.code, r.detail, r.of]))}`;
