// What Purser says before a person confirms an act that ends a hold (22 Dec 2026; docs/security/fraud-defense.md "6. The
// same invoice under another supplier"): the words come first, and the passkey (Face ID) is asked on its own tap after
// them. One place for /try (src/engine/host.ts rejectHold) and Purser Cloud (POST /v1/engine/hold-actions/challenge), in
// both languages. Each sentence is made from what the confirmation is bound to: the invoices, the payee's account and,
// for a rejection, the exact invoices it sets free. A supplier's name is their own text: shown as text, never markup.

export interface HoldWords { en: string; nl: string }

const and = (ids: readonly string[]) => ids.join(", ");

/** Rejecting `id`, which sets `frees` free (the invoices held as possible copies of it, or that name it). */
export function rejectionWords(id: string, frees: readonly string[]): HoldWords {
  return frees.length
    ? {
      en: `Another invoice has the same number and total. Rejecting ${id} lets ${and(frees)} be paid, so confirm with your passkey (Face ID); then the rejection goes through.`,
      nl: `Een andere factuur heeft hetzelfde nummer en totaal. Door ${id} af te wijzen kan ${and(frees)} betaald worden, dus bevestig met je passkey (Face ID); dan gaat de afwijzing door.`,
    }
    : {
      en: `Rejecting ${id} means it is never paid. It sets no other invoice free. Confirm with your passkey (Face ID); then the rejection goes through.`,
      nl: `Door ${id} af te wijzen wordt hij nooit betaald. Er komt geen andere factuur door vrij. Bevestig met je passkey (Face ID); dan gaat de afwijzing door.`,
    };
}

/** Releasing `id` and `other` as two genuine invoices. */
export function releaseWords(id: string, other: string): HoldWords {
  return {
    en: `You record that ${id} and ${other} are both genuine. Both are checked again and can then be paid; a payment signed before the match was known is signed again. Confirm with your passkey (Face ID); then the release goes through.`,
    nl: `Je legt vast dat ${id} en ${other} allebei echt zijn. Beide worden opnieuw gecontroleerd en kunnen dan betaald worden; een betaling die al getekend was, wordt opnieuw getekend. Bevestig met je passkey (Face ID); dan gaat de vrijgave door.`,
  };
}

/** Setting the company's own account for bank files, by its last four digits. */
export function ownAccountWords(name: string, last4: string, bic: string): HoldWords {
  return {
    en: `Files for your own bank will be paid from ${name}, account ending in ${last4}, BIC ${bic}. A payment already waiting keeps the account it has. Every owner is told. Confirm with your passkey (Face ID); then it is saved.`,
    nl: `Bestanden voor je eigen bank betalen voortaan van ${name}, rekening eindigt op ${last4}, BIC ${bic}. Een betaling die al klaarstaat houdt haar rekening. Elke eigenaar krijgt bericht. Bevestig met je passkey (Face ID); dan wordt het bewaard.`,
  };
}

/** Clearing the lines of a bank statement that keep one payment on "check". */
export function clearCheckWords(proposal: string, lines: number): HoldWords {
  return {
    en: `You record that you checked ${lines === 1 ? "this bank statement line" : `these ${lines} bank statement lines`} for ${proposal} with your bank. The line stays on record. Purser pays nothing and makes no second file for this bill. Confirm with your passkey (Face ID); then it is recorded.`,
    nl: `Je legt vast dat je ${lines === 1 ? "deze regel op het bankafschrift" : `deze ${lines} regels op het bankafschrift`} voor ${proposal} met je bank hebt nagekeken. De regel blijft bewaard. Purser betaalt niets en maakt geen tweede bestand voor deze factuur. Bevestig met je passkey (Face ID); dan wordt het vastgelegd.`,
  };
}

/** "I checked it, carry on": ending the hold on one invoice, for the reasons shown under these words. */
export function clearHoldWords(id: string, reasons: number): HoldWords {
  return {
    en: `You record that you checked ${id} for ${reasons === 1 ? "the reason" : `the ${reasons} reasons`} below. That ends the hold, and nothing else: the payment still needs its own signature. If anything new comes up on this invoice, it is held again. Confirm with your passkey (Face ID).`,
    nl: `Je legt vast dat je ${id} hebt nagekeken op ${reasons === 1 ? "de reden" : `de ${reasons} redenen`} hieronder. Dat heft alleen het aanhouden op: de betaling vraagt nog steeds haar eigen handtekening. Komt er iets nieuws bij op deze factuur, dan wordt hij weer aangehouden. Bevestig met je passkey (Face ID).`,
  };
}

/** Asking the payee's bank about one account again. `name`: the payee on file, or null when this company has none by that id. */
export function askBankWords(name: string | null, last4: string): HoldWords {
  return {
    en: `Purser asks the payee's bank, through Airwallex, whether the account ending in ${last4} is in the name of ${name ?? "this payee"}. The answer is kept. Only a match lifts a no match, and nothing is paid by it. Confirm with your passkey (Face ID); then the bank is asked.`,
    nl: `Purser vraagt de bank van de leverancier, via Airwallex, of de rekening die eindigt op ${last4} op naam staat van ${name ?? "deze leverancier"}. Het antwoord wordt bewaard. Alleen een ja heft een nee op, en er wordt niets door betaald. Bevestig met je passkey (Face ID); dan wordt de bank gevraagd.`,
  };
}
