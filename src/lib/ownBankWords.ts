// What a payment from the company's own bank says about itself, in one sentence per state (src/payouts/ownBank.ts
// ownBankState): the engine, the cloud's pages and the tools say the same. A file that was made is never called paid;
// the bank's own statement line is the only thing that says it was booked, and then it is the bank that says so.

export type OwnBankStateName = "filed" | "pending" | "booked" | "returned" | "check" | "confirmed" | "unpaid";

/** What the bank said of a flagged line, as an owner records it with their passkey: it paid the bill, or it did not. */
export const BANK_ANSWERS = ["paid", "not_paid"] as const;
export type BankAnswer = (typeof BANK_ANSWERS)[number];

/** One flagged bank statement line, as a person reads it before they sign for it. `key`: what is signed. */
export interface FlaggedLine { key: string; flag: string; amount: string; currency: string; on: string | null }

/**
 * The status of such an invoice in the company's read model (src/cloudsync/client.ts), so that no list, count or tool
 * says a signed payment still waits for a signature. The engine's own invoice keeps the status it has.
 */
export const BANK_FILE_STATUS = "bank_file";

export const OWN_BANK_WORDS: Record<"en" | "nl", Record<OwnBankStateName | "booked_on" | "returned_on", string>> = {
  en: {
    filed: "File ready, not paid yet", pending: "Your bank has it, not booked yet", booked: "Your bank booked it", booked_on: "Your bank booked it on {day}",
    returned: "Your bank sent the money back", returned_on: "Your bank sent the money back on {day}", check: "Check this line on your bank statement",
    confirmed: "Your bank paid it, an owner recorded", unpaid: "Your bank did not pay it, an owner recorded",
  },
  nl: {
    filed: "Bestand klaar, nog niet betaald", pending: "Je bank heeft hem, nog niet geboekt", booked: "Je bank heeft hem geboekt", booked_on: "Je bank boekte hem op {day}",
    returned: "Je bank stuurde het geld terug", returned_on: "Je bank stuurde het geld terug op {day}", check: "Controleer deze regel op je bankafschrift",
    confirmed: "Je bank heeft hem betaald, legde een eigenaar vast", unpaid: "Je bank heeft hem niet betaald, legde een eigenaar vast",
  },
};

/** A payment on the bank's statement without Purser's reference, beside a bill it could be of (src/payouts/unmatchedLines.ts). */
export const UNMATCHED_WORDS: Record<"en" | "nl", Record<"line" | "line_on" | "back" | "back_on" | "why" | "why_file" | "why_back", string>> = {
  en: {
    line: "A line we could not match: {amount}", line_on: "A line we could not match: {amount} on {day}",
    back: "Money in we could not match: {amount}", back_on: "Money in we could not match: {amount} on {day}",
    why_back: "Your bank statement shows money in of this amount from this supplier's account, without Purser's reference. This payment may have come back, or it may be for something else. Ask your bank or the supplier. Purser changed nothing.",
    why: "Your bank statement shows a payment of this amount to this supplier's account, without Purser's reference. It may be this bill, paid outside Purser. Check that before the bill is paid. Purser changed nothing.",
    why_file: "Your bank statement shows a payment of this amount without Purser's reference. This may be this payment: ask your bank before you upload the file. Purser changed nothing.",
  },
  nl: {
    line: "Een regel die we niet konden koppelen: {amount}", line_on: "Een regel die we niet konden koppelen: {amount} op {day}",
    back: "Geld dat binnenkwam en we niet konden koppelen: {amount}", back_on: "Geld dat binnenkwam en we niet konden koppelen: {amount} op {day}",
    why_back: "Je bankafschrift toont dat dit bedrag binnenkwam van de rekening van deze leverancier, zonder het kenmerk van Purser. Deze betaling kan teruggekomen zijn, of het is voor iets anders. Vraag het je bank of de leverancier. Purser heeft niets veranderd.",
    why: "Je bankafschrift toont een betaling van dit bedrag naar de rekening van deze leverancier, zonder het kenmerk van Purser. Het kan deze rekening zijn, buiten Purser betaald. Controleer dat voordat de rekening wordt betaald. Purser heeft niets veranderd.",
    why_file: "Je bankafschrift toont een betaling van dit bedrag zonder het kenmerk van Purser. Dit kan deze betaling zijn: vraag het je bank voordat je het bestand uploadt. Purser heeft niets veranderd.",
  },
};

export function ownBankWords(s: { state: OwnBankStateName; on: string | null }, lang: "en" | "nl"): string {
  const w = OWN_BANK_WORDS[lang];
  return s.on && (s.state === "booked" || s.state === "returned") ? w[`${s.state}_on`].replace("{day}", s.on) : w[s.state];
}
