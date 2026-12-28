// What Purser says before a person confirms an act that ends a hold (22 Dec 2026; docs/security/fraud-defense.md "6. The
// same invoice under another supplier"): the words come first, and the passkey (Face ID) is asked on its own tap after
// them. One place for /try (src/engine/host.ts rejectHold) and Purser Cloud (POST /v1/engine/hold-actions/challenge), in
// both languages. Each sentence is made from what the confirmation is bound to: the invoices, the payee's account and,
// for a rejection, the exact invoices it sets free. A supplier's name is their own text: shown as text, never markup.

import type { BankAnswer, FlaggedLine } from "./ownBankWords.js";

export interface HoldWords { en: string; nl: string }

const and = (ids: readonly string[]) => ids.join(", ");

/** Rejecting `id`, which sets `frees` free (the invoices held as possible copies of it, or that name it). */
export function rejectionWords(id: string, frees: readonly string[]): HoldWords {
  return frees.length
    ? {
      en: `Another invoice has the same number and total. Rejecting ${id} lets ${and(frees)} be paid, so confirm with your passkey (Face ID); then the rejection goes through.`,
      nl: `Een andere factuur heeft hetzelfde nummer en totaal. Wijs je ${id} af, dan is betalen weer mogelijk voor ${and(frees)}. Bevestig daarom met je passkey (Face ID); dan gaat de afwijzing door.`,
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

/** Throwing away a file for the own bank that was never uploaded: what is signed is that file, by its SHA-256. */
export function throwFileWords(proposal: string, downloads: number): HoldWords {
  const en = downloads === 0 ? "It was never downloaded." : `It was downloaded ${downloads === 1 ? "once" : `${downloads} times`}.`;
  const nl = downloads === 0 ? "Het is nooit gedownload." : `Het is ${downloads === 1 ? "één keer" : `${downloads} keer`} gedownload.`;
  return {
    en: `You record that the payment file of ${proposal} was never uploaded to your bank, and never will be. ${en} If it was uploaded, paying the bill again pays it twice. Purser never hands this file out again. The bill can then be paid with a new signature. Purser pays nothing now, and every owner is told. Confirm with your passkey (Face ID); then it is recorded.`,
    nl: `Je legt vast dat het betaalbestand van ${proposal} nooit bij je bank is geüpload, en dat dit ook niet meer gebeurt. ${nl} Is het wel geüpload, dan betaal je de factuur dubbel als je hem opnieuw betaalt. Purser geeft dit bestand nooit meer. De factuur kan daarna met een nieuwe handtekening betaald worden. Purser betaalt nu niets, en elke eigenaar krijgt bericht. Bevestig met je passkey (Face ID); dan wordt het vastgelegd.`,
  };
}

/** Closing a difference with the bank alone, where nobody else can sign: what is signed is what the two say. */
export function closeDifferenceWords(ref: string): HoldWords {
  return {
    en: `You close the difference about ${ref} on your own, because nobody else can sign here. The record says so. No money moves and no booking changes. Confirm with your passkey (Face ID); then it is closed.`,
    nl: `Je sluit het verschil over ${ref} alleen af, omdat hier niemand anders kan tekenen. Dat staat dan ook in de vastlegging. Er gaat geen geld heen of weer en er verandert geen boeking. Bevestig met je passkey (Face ID); dan is het afgesloten.`,
  };
}

/** Setting the company's own account for bank files, by its last four digits. */
export function ownAccountWords(name: string, last4: string, bic: string): HoldWords {
  return {
    en: `Files for your own bank will be paid from ${name}, account ending in ${last4}, BIC ${bic}. A payment already waiting keeps the account it has. Every owner is told. Confirm with your passkey (Face ID); then it is saved.`,
    nl: `Bestanden voor je eigen bank betalen voortaan van ${name}, rekening eindigt op ${last4}, BIC ${bic}. Een betaling die al klaarstaat houdt haar rekening. Elke eigenaar krijgt bericht. Bevestig met je passkey (Face ID); dan wordt het bewaard.`,
  };
}

/** What the bank said of the flagged lines of a bank statement: it paid `proposal`, or it did not. Every line is named. */
export function clearCheckWords(proposal: string, answer: BankAnswer, lines: readonly FlaggedLine[], reopens: boolean): HoldWords {
  const list = (on: string) => lines.map((l) => `${l.currency} ${l.amount}${l.on ? ` ${on} ${l.on}` : ""}`).join("; "), one = lines.length === 1;
  const en = `${one ? "this bank statement line" : `these ${lines.length} bank statement lines`} (${list("on")})`;
  const nl = `${one ? "deze regel op het bankafschrift" : `deze ${lines.length} regels op het bankafschrift`} (${list("op")})`;
  return answer === "paid"
    ? {
      en: `You record that your bank paid ${proposal}, after you asked about ${en}. The bill then says so, and its file is never handed out again. The lines stay on record. Purser pays nothing. Confirm with your passkey (Face ID); then it is recorded.`,
      nl: `Je legt vast dat je bank ${proposal} heeft betaald, nadat je vroeg naar ${nl}. De factuur zegt dat dan, en het bestand wordt nooit meer gegeven. De regels blijven bewaard. Purser betaalt niets. Bevestig met je passkey (Face ID); dan wordt het vastgelegd.`,
    }
    : {
      en: `You record that your bank did not pay ${proposal}, after you asked about ${en}. ${reopens ? "The same file can then be downloaded again. If your bank still holds this payment, a second upload pays it twice." : "Another line on your bank statement still shows this payment, so its file is not handed out again."} The lines stay on record. Confirm with your passkey (Face ID); then it is recorded.`,
      nl: `Je legt vast dat je bank ${proposal} niet heeft betaald, nadat je vroeg naar ${nl}. ${reopens ? "Hetzelfde bestand kan dan opnieuw gedownload worden. Heeft je bank deze betaling nog liggen, dan betaalt een tweede upload hem dubbel." : "Een andere regel op je bankafschrift toont deze betaling nog, dus het bestand wordt niet opnieuw gegeven."} De regels blijven bewaard. Bevestig met je passkey (Face ID); dan wordt het vastgelegd.`,
    };
}

/** The bank has nothing of a file that may never be handed out again: the bill is given back. */
export function giveBackWords(proposal: string, maybe = false): HoldWords {
  // An unnamed line of this amount on the statement (src/payouts/unmatchedLines.ts): said before the passkey, never decided on.
  const en = maybe ? "Your bank's statement shows a payment of this amount without Purser's reference: it may be this one. " : "";
  const nl = maybe ? "Je bankafschrift toont een betaling van dit bedrag zonder kenmerk van Purser: dat kan deze zijn. " : "";
  return {
    en: `${en}You record that your bank has nothing of the file for ${proposal}, after you asked them. That file is never handed out again, and the bill can be paid with a new signature. If someone still uploads the old file, or your bank has it after all, the bill is paid twice. Every owner is told. Confirm with your passkey (Face ID); then it is recorded.`,
    nl: `${nl}Je legt vast dat je bank niets heeft van het bestand voor ${proposal}, nadat je het ze vroeg. Dat bestand wordt nooit meer gegeven, en de factuur kan met een nieuwe handtekening betaald worden. Uploadt iemand het oude bestand nog, of heeft je bank het toch, dan wordt de factuur dubbel betaald. Elke eigenaar krijgt bericht. Bevestig met je passkey (Face ID); dan wordt het vastgelegd.`,
  };
}

/** "I checked it, carry on": ending the hold on one invoice, for the reasons shown under these words. */
export function clearHoldWords(id: string, reasons: number, ownBill = false): HoldWords {
  // A sandbox company's own bill (24 Dec 2026): Purser never pays it, so no signature of its payment is spoken of.
  const en = ownBill ? "Purser never pays this one: you do, at your own bank" : "the payment still needs its own signature";
  const nl = ownBill ? "Purser betaalt deze nooit: dat doe je bij je eigen bank" : "de betaling vraagt nog steeds haar eigen handtekening";
  return {
    en: `You record that you checked ${id} for ${reasons === 1 ? "the reason" : `the ${reasons} reasons`} below. That ends the hold, and nothing else: ${en}. If anything new comes up on this invoice, it is held again. Confirm with your passkey (Face ID).`,
    nl: `Je legt vast dat je ${id} hebt nagekeken op ${reasons === 1 ? "de reden" : `de ${reasons} redenen`} hieronder. Dat maakt alleen een einde aan het vasthouden: ${nl}. Komt er iets nieuws bij op deze factuur, dan wordt hij weer vastgehouden. Bevestig met je passkey (Face ID).`,
  };
}

/** Paying a bill yourself that its supplier says it collects (22 Dec 2026). */
export function releaseDebitWords(id: string, ownBill = false): HoldWords {
  const en = ownBill ? "Purser never pays this one: you do, at your own bank" : "A signature from before this is asked again, and the payment still needs its own signature";
  const nl = ownBill ? "Purser betaalt deze nooit: dat doe je bij je eigen bank" : "Een handtekening van hiervoor wordt opnieuw gevraagd, en de betaling vraagt nog haar eigen handtekening";
  return {
    en: `The supplier of ${id} says it takes this money from your account itself. You record that you pay it yourself after all. If the supplier also collects it, it is paid twice. ${en}. Confirm with your passkey (Face ID).`,
    nl: `De leverancier van ${id} zegt dat hij dit bedrag zelf van je rekening afschrijft. Je legt vast dat je het toch zelf betaalt. Schrijft de leverancier het ook af, dan is het dubbel betaald. ${nl}. Bevestig met je passkey (Face ID).`,
  };
}

/** Asking the payee's bank about one account again. `name`: the payee on file, or null when this company has none by that id. */
export function askBankWords(name: string | null, last4: string): HoldWords {
  return {
    en: `Purser asks the payee's bank, through Airwallex, whether the account ending in ${last4} is in the name of ${name ?? "this payee"}. The answer is kept. Only a match lifts a no match, and nothing is paid by it. Confirm with your passkey (Face ID); then the bank is asked.`,
    nl: `Purser vraagt de bank van de leverancier, via Airwallex, of de rekening die eindigt op ${last4} op naam staat van ${name ?? "deze leverancier"}. Het antwoord wordt bewaard. Zei de bank eerder nee, dan geldt dat tot de bank ja zegt. Met deze vraag wordt niets betaald. Bevestig met je passkey (Face ID); dan vraagt Purser het de bank.`,
  };
}
