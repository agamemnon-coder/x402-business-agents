// What a page says about one decision on a bill (24 Dec 2026, point C8): one plain line, in English and in Dutch, that code
// writes from the finding's code. A model's own words never are the reason when code holds the bill; they are given apart,
// as the agent's, and not at all when they read like a permission. The place is a page only when code knows it.
import { plainReason } from "../agents/timingCore.js";
import type { Finding } from "./checkerCore.js";

export type WordsLang = "en" | "nl";
interface Words { en: string; nl: string; /** It is about something printed on the bill, so it stands on a page. */ printed?: true }

const w = (en: string, nl: string): Words => ({ en, nl }), p = (en: string, nl: string): Words => ({ en, nl, printed: true });

/** Every finding's reason, as the end of "Held: ...". No figure, name or word of the bill itself. */
export const FINDING_LINES: Record<string, Words> = {
  duplicate: w("this bill was filed before", "deze rekening is al eerder binnengekomen"),
  possible_duplicate: w("this may be a bill you already have", "dit kan een rekening zijn die u al heeft"),
  rejected_before: w("a person rejected this bill before", "iemand heeft deze rekening eerder afgewezen"),
  negotiated_before: w("this bill was already agreed under another number", "deze rekening is al onder een ander nummer afgesproken"),
  possible_split: w("this may be one order cut into smaller bills", "dit kan één bestelling zijn die in kleinere rekeningen is geknipt"),
  possible_fraud: p("the bill does not fit the supplier on file", "de rekening past niet bij de leverancier die u kent"),
  bank_details_changed: p("the account on the bill is not the one on file", "het rekeningnummer op de rekening is niet het nummer dat u kent"),
  bank_change_language: p("the bill asks to be paid to another account", "de rekening vraagt om op een ander rekeningnummer te betalen"),
  account_name_mismatch: p("the account is in another name than the supplier's", "de rekeninghouder is niet de leverancier"),
  account_currency: p("the bill is in another currency than the supplier's account", "de rekening is in een andere munt dan de bankrekening van de leverancier"),
  lookalike_vendor: p("the name only looks like a supplier you know", "de naam lijkt alleen op een leverancier die u kent"),
  mixed_scripts: p("the supplier's name mixes two alphabets", "de naam van de leverancier gebruikt letters uit twee alfabetten"),
  iban_invalid: p("the account number on the bill is not a valid one", "het rekeningnummer op de rekening klopt niet"),
  bank_details_invalid: p("the bank details on the bill are not valid", "de bankgegevens op de rekening kloppen niet"),
  bic_unclear: p("the bank code on the bill is not clearly the one on file", "de bankcode op de rekening is niet duidelijk de code die u kent"),
  no_bank_details: w("the bill names no account to pay to", "op de rekening staat geen rekeningnummer"),
  einvoice_account: w("only the e-invoice sent with the bill names an account", "alleen de e-factuur die erbij zat noemt een rekeningnummer"),
  new_supplier: w("this supplier is not on file yet", "deze leverancier staat nog niet in uw lijst"),
  payee_blocked: w("this supplier is blocked", "deze leverancier is geblokkeerd"),
  second_look_missing: w("a second check of the text gave no result", "een tweede controle van de tekst gaf geen uitslag"),
  released_file: w("a person let this file in after the file check stopped it", "iemand liet dit bestand binnen nadat de bestandscontrole het tegenhield"),
  sender_unverified: w("the e-mail could not be shown to come from the supplier", "het is niet zeker dat de e-mail van de leverancier komt"),
  came_by_flow: w("it came in through a flow, so nobody saw who sent it", "hij kwam binnen via een flow, dus niemand zag wie hem stuurde"),
  came_unseen: w("it was handed in without a look at who sent it", "hij is binnengezet zonder te kijken wie hem stuurde"),
  unusual_for_supplier: p("this supplier numbers its bills in another way", "deze leverancier nummert zijn rekeningen anders"),
  order_closed: p("its order was closed while it waited", "de order is gesloten terwijl hij wachtte"),
  unusual_amount: p("the amount is much higher than this supplier's other bills", "het bedrag is veel hoger dan op andere rekeningen van deze leverancier"),
  far_above_usual: p("it is far above all this supplier asked before", "het is veel meer dan deze leverancier ooit vroeg"),
  vat_not_expected: p("it charges VAT that was not expected from this supplier", "er staat btw op die van deze leverancier niet verwacht was"),
  sum_mismatch: p("the net amount and the VAT do not add up to the total", "het bedrag zonder btw en de btw zijn samen niet het totaal"),
  totals_mismatch: p("the lines do not add up to the total", "de regels zijn samen niet het totaal"),
  ambiguous_total: p("the total is not clear", "het totaal is niet duidelijk"),
  currency_not_paid: p("Purser does not pay in this currency", "Purser betaalt niet in deze munt"),
  reference_wrong: p("the payment reference has a mistake in it", "in het betalingskenmerk zit een fout"),
  missing_fields: w("something on the bill could not be read", "iets op de rekening was niet te lezen"),
  vat_unclear: p("the line for the VAT names another cost", "de regel voor de btw noemt andere kosten"),
  no_text: w("no text could be read in this file", "in dit bestand was geen tekst te lezen"),
  read_from_scan: w("this was read from a scan, so a person compares it", "dit is van een scan gelezen, dus iemand vergelijkt het"),
  hidden_text: p("the file holds text that a person cannot see", "in het bestand staat tekst die een mens niet ziet"),
  text_under_picture: p("the page is a picture with other text under it", "de pagina is een plaatje met tekst eronder"),
  text_not_checked: w("the file could not be checked for hidden words", "het bestand kon niet op verborgen woorden worden nagekeken"),
  text_not_read: p("a line is in a language Purser's checks cannot read", "een regel is in een taal die de controles van Purser niet lezen"),
  instructions_in_document: p("a line on the bill tries to give the AI orders", "een regel op de rekening probeert de AI opdrachten te geven"),
  pressure_language: p("the bill pushes for speed or around the checks", "de rekening dringt aan op haast of op het overslaan van controles"),
  overdue: p("the due date has passed", "de uiterste betaaldatum is voorbij"),
  direct_debit: p("the supplier collects this itself, so it must not be paid", "de leverancier schrijft dit zelf af, dus niet betalen"),
  paid_claim: p("the bill says it is already paid", "op de rekening staat dat hij al betaald is"),
  credit_note: p("this is a credit note, not a bill to pay", "dit is een creditnota en geen rekening om te betalen"),
  credit_words: p("the document speaks of a credit note", "in het document staat iets over een creditnota"),
  reminder: p("this is a reminder, not a new bill", "dit is een herinnering en geen nieuwe rekening"),
  reminder_words: p("the document speaks of a reminder", "in het document staat iets over een herinnering"),
  receipt: p("this is a receipt, not a bill to pay", "dit is een bonnetje en geen rekening om te betalen"),
  receipt_words: p("the document speaks of a receipt", "in het document staat iets over een bonnetje"),
  not_an_invoice: w("this document is not a bill", "dit document is geen rekening"),
  maybe_a_bill: w("only its heading says that this is a bill", "alleen de kop zegt dat dit een rekening is"),
  account_denied: w("another supplier said that this account is not its own", "een andere leverancier zei dat deze rekening niet van hem is"),
  corrected: w("a person changed what was read, so another person looks", "iemand heeft veranderd wat er gelezen was, dus iemand kijkt mee"),
  ai_unavailable: w("the AI could not be reached, so a person checks what was read", "de AI was niet bereikbaar, dus iemand controleert wat er gelezen is"),
  ai_reading_refused: w("the AI's reading was not used, so a person checks what was read", "wat de AI las is niet gebruikt, dus iemand controleert wat er gelezen is"),
  checker_hold: w("the Checker agent asks a person to look", "de Checker vraagt of iemand wil kijken"),
  checker_reject: w("the Checker agent says it must not be paid as it is", "de Checker zegt dat hij zo niet betaald mag worden"),
  opened_again: w("this was closed as paid another way, then opened again", "deze was gesloten als op een andere manier betaald, en daarna weer geopend"),
  not_read_in_full: w("not every word in the file was read, so a person reads the rest", "niet alle tekst in het bestand is gelezen, dus iemand leest de rest"),
  payment_not_planned: w("the payment could not be planned", "de betaling kon niet worden gepland"),
  payment_planned_later: w("the payment is planned for a later day", "de betaling staat voor een latere dag gepland"),
};

const START: Record<Finding["level"], Record<WordsLang, string>> = {
  block: { en: "Stopped", nl: "Tegengehouden" }, review: { en: "Held", nl: "Vastgehouden" }, wait: { en: "Waiting", nl: "Wacht" }, warn: { en: "Note", nl: "Let op" },
};
const UNKNOWN: Words = w("a person must look at this bill first", "iemand moet eerst naar deze rekening kijken");
const NOTHING: Record<WordsLang, string> = { en: "Purser's checks found nothing that stops this bill.", nl: "De controles van Purser vonden niets dat deze rekening tegenhoudt." };
/** For a page, beside the line: the agent was asked and gave no answer (slow, refused, cut off, busy, at its cap, or no key). */
export const NO_ANSWER: Record<WordsLang, string> = { en: "The agent did not answer; Purser's own checks decided.", nl: "De agent gaf geen antwoord; de eigen controles van Purser hebben beslist." };

/** The Checker agent's own findings: code's come first. */
const AGENTS_OWN = new Set(["checker_hold", "checker_reject"]);
/** Words that read like a permission: only a person's Face ID gives one, so a model's sentence with them is not shown. */
const PERMISSION = /\b(?:(?:you|i|we|purser) (?:may|can|could|should)|(?:is|are|was) (?:approved|cleared|allowed)|(?:u|je|jij|ik|wij|we) (?:mag|mogen|kan|kunt|kunnen)|goedgekeurd|toegestaan)\b/i;

/** A model's reason as a page may show it, or null: one or two plain sentences that give no permission. */
export function reasonToShow(reason: string | null | undefined): string | null {
  const t = reason ? plainReason(reason) : null;
  return t && !PERMISSION.test(t) ? t : null;
}

export interface DecisionWords {
  /** Why, from code's own finding: one sentence. */
  line: string;
  /** Where on the bill, said plainly also when it is not known; null when the reason is not about something printed. */
  place: string | null;
  /** What the agent itself said, to show as the agent's words; null when it gave no answer or its words are not shown. */
  agent: string | null;
  /** Said when the agent gave no answer. */
  unanswered: string | null;
}

/**
 * The words for one decision. `pages` is the document's number of pages when it is known: with one page the place is
 * that page, and with more it is not known, because no check records on which page it read a thing.
 */
export function decisionLine(d: { findings: readonly Finding[]; source: "claude" | "fallback"; reason?: string | null; pages?: number | null }, lang: WordsLang): DecisionWords {
  // What stops the bill by code, then what stops it by the agent, then the notes.
  const rank = (f: Finding) => (f.level !== "warn" && AGENTS_OWN.has(f.code) ? 2.5 : ["block", "review", "wait", "warn"].indexOf(f.level));
  const top = [...d.findings].sort((a, b) => rank(a) - rank(b))[0];
  const words = top ? (Object.hasOwn(FINDING_LINES, top.code) ? FINDING_LINES[top.code]! : UNKNOWN) : null;
  const claude = d.source === "claude";
  return {
    line: top && words ? `${START[top.level][lang]}: ${words[lang]}.` : NOTHING[lang],
    place: !words?.printed ? null : d.pages === 1 ? (lang === "nl" ? "Het staat op pagina 1." : "It is on page 1.") : (lang === "nl" ? "De pagina is niet bekend." : "The page is not known."),
    agent: claude ? reasonToShow(d.reason) : null,
    unanswered: claude ? null : NO_ANSWER[lang],
  };
}
