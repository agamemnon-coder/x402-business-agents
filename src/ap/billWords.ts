// A paper that is plainly a bill, though the inbox's own words (src/ap/classify.ts) do not know it: a huurnota, a
// declaratie, a "Factuurnr", a fee note, a Honorarnote. It was kept as "other" and nobody was asked about it. Now it is
// filed as an invoice and always held: code never pays it alone, at any amount, before a person said it is a bill.
//
// Asked only for a paper those words leave as "other", so every paper they know keeps its kind. When in doubt: not a
// bill, and the paper stays what it was. Pure: no database, no model. The words are the document's: data, they can only
// make the paper held, never end the hold (billWordsFinding comes from how the paper was filed, not from its text).
import { accountsSpaced } from "../lib/iban.js";
import { namesACompany, skeleton } from "../policy/fraudCore.js";
import type { Finding } from "./checkerCore.js";
import { classifyFallback } from "./classify.js";
import { amountsOn, parseApFallback, totalIsNegative } from "./reading.js";
import { BY_STATEMENT_OR_BILL } from "../lib/statementMark.js";

/** `classified_by` of a paper filed as an invoice on these words alone. Kept with the invoice, so every check finds the hold again. */
export const BY_BILL_WORDS = "rules:bill-words";
export const MAYBE_A_BILL = "maybe_a_bill";

/** The hold on such a paper, on every check, for as long as it is on file; a person's clearance (./holdClearance.ts) answers it. */
export const billWordsFinding = (classifiedBy: string): Finding | null =>
  classifiedBy === BY_STATEMENT_OR_BILL ? { code: MAYBE_A_BILL, level: "review", detail: "We think this is a bill. Is it? It also has the heading and the list of a statement of account, so nothing is paid until a person says yes" } :
  classifiedBy === BY_BILL_WORDS ? { code: MAYBE_A_BILL, level: "review", detail: "We think this is a bill. Is it? It does not say so in words Purser is sure of, so nothing is paid until a person says yes" } : null;

const HEAD_LINES = 14, LINE = 400;
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
/** "F A C T U U R" as one word. */
const joined = (s: string) => s.replace(/(?<![\p{L}\p{N}])(?:\p{L} {1,2}){3,}\p{L}(?![\p{L}\p{N}])/gu, (m) => m.replace(/ /g, ""));

const NUMBER = "(?:nummer|number|nr|no)";
/** How a bill names itself. The words of classify.ts are here only as part of a longer one ("Factuurnr", "Sammelrechnung"). */
const NAME = [
  `\\p{L}*fa[ck]tu(?:ur|ra)(?:s?[ -]?(?:${NUMBER}|datum))?`,
  // Any "…nota" (huurnota, energienota, legesnota): those that are no bill are named in NEVER.
  `(?:\\p{L}{3,})?nota(?: ?(?:${NUMBER}|datum))?`,
  `(?:(?:maand|kwartaal|jaar|eind|verzamel|termijn|hotel|telefoon|energie)?rekening)(?:datum)?`,
  "nota van kosten", "declaratie(?: ?(?:nummer|nr))?",
  `\\p{L}{3,}rechnung(?:s?[ -]?(?:${NUMBER}|datum))?`, `rechnungs?[ -]?(?:${NUMBER}|datum)`, "(?:re|rechn|fakt|fact)\\.? ?-? ?(?:nr|dat|datum)", "(?:honorar|kosten)note", "liquidation",
  "fee ?note", "(?:statement|note) of fees", "rent demand", "(?:interim|fee|premium) account", "account for (?:professional )?(?:services|fees)", "billing document", "(?:tax ?)?inv", `invoice(?:${NUMBER}|date)`,
].join("|");
/** What a bill's heading never holds, wherever it stands there: it is asked for already, paid already, or asked by somebody else. */
const NEVER = [
  "\\p{L}*herinnering", "aanmaning", "ingebrekestelling", "sommatie", "incassokosten", "\\p{L}*reminder", "overdue", "\\p{L}*mahnung", "zahlungserinnerung", "dunning", "openstaande posten", "offene posten", "openstaand saldo",
  "pro ?-?forma\\p{L}*", "voldaan", "reeds betaald", "remittance", "betaalspecificatie", "zahlungsavis", "betaaladvies", "\\p{L}*formulier", "\\p{L}*formular", "expense (?:claim|report|form)", "declarant", "personeelsnummer", "personalnummer", "employee", "reisekosten\\p{L}*",
  "rekeninghouder", "rekeningafschrift", "newsletter", "nieuwsbrief", "memorandum", "(?:beleids|start|kader|concept|discussie|credit)nota", "dankend erhalten", "nicht uberweisen", "nota van (?!kosten|(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)|\\d)\\p{L}+", "gutschrift", "tegoed(?:nota|bon)?", "retournota", "(?:geld|bedrag) terug", "terug te (?:ontvangen|betalen)", "te ontvangen", "in uw voordeel", "in your favou?r", "zu ihren gunsten", "guthaben", "erstattung", "teruggave", "terugbetaling", "credit ?note", "refund",
  "(?:tweede|derde|laatste|second|third|final|last|zweite|dritte|letzte|\\d(?:e|de|ste|nd|rd|th|\\.))[rs]? (?:verzoek|request|notice|demand|aufforderung)", "\\p{L}*achterstand\\p{L}*", "zahlungsaufforderung", "zahlungsruckstand", "mahnstufe", "outstanding balance", "past due", "dagvaarding", "deurwaarder\\p{L}*", "gerichtsvollzieher", "statement of account", "dit is geen (?:rekening|nota|factuur)",
  "vrijblijvend\\p{L}*", "unverbindlich\\p{L}*", "voorstel", "proposal", "(?:miljoenen|voorjaars|najaars|woon|regel|natuur|cultuur|perspectief|visie|proces|raads)nota",
];
/** A stamp: paid already, or not sent yet. */
const STAMP = /^(?:status ?:? ?|(?:reeds|al|already|bereits) (?:per |via |by |with )?(?:\p{L}+ )?)?(?:betaald|paid|bezahlt|beglichen)(?:$|\W| (?:op|on|am|per|via)\b)|^(?:concept|draft|entwurf)\b|\b(?:concept|draft|entwurf)$/u;
/** A bank account by its name or its number, where a bill has its own number. */
const ACCOUNT_BEFORE = /(?:bank|zakelijke|spaar|betaal|credit ?card|lopende)$/, ACCOUNT_AFTER = /^\W*(?:nr|nummer)?\W*(?:\d{2}[. ]\d{2}[. ]\d{2}[. ]\d{3}\b|(?:\d ?){9,10}\b|[a-z]{2}\d{2}[a-z0-9 ]{11})|\biban\b/;
/** These say another paper below its first name as well; the rest of the list is there a bill's reference ("Pakbon 70549", "Tarief"). */
const LATE_TITLE = /^(?:uw |your |onze )?(?:\p{L}*(?:order|opdracht|boekings|reserverings|auftrags)(?:bevestiging|bestatigung|confirmation)|order confirmation|booking confirmation|statement of account|account statement|\p{L}*overzicht|bijlage bij|annex to|appendix to|anlage zu)(?!\p{L})/u;
/** Other papers, by the name in their heading. In the lines of a bill the same words are only spoken of ("volgens offerte 2671"). */
const OTHERS = [
  "\\p{L}*bevestiging", "\\p{L}*bestatigung", "\\p{L}*confirmation", "\\p{L}*acknowledge?ment", "prijsopgave", "kosten(?:voranschlag|raming|begroting)", "begroting", "raming", "estimate",
  "\\p{L}*offert[ea]", "quot(?:e|ation)", "angebot", "tender", "inschrijving", "aanbesteding", "\\p{L}*overzicht", "\\p{L}*ubersicht", "statement(?! of fees)", "\\p{L}*specificatie", "avis", "\\p{L}*auszug", "afschrift",
  "pakbon", "paklijst", "\\p{L}*leverbon", "vrachtbrief", "delivery (?:note|slip)", "packing (?:slip|list)", "\\p{L}*lieferschein", "prijslijst", "price list", "preisliste", "(?:prijs|preis|tarief|huur|miet)\\p{L}*(?:wijziging|aanpassing|voorstel|verhoging|anpassung|erhohung)\\p{L}*", "tarie(?:ven|f)(?:lijst|blad)?", "price (?:change|increase)", "indexatie", "indexering",
  "\\p{L}*overeenkomst", "\\p{L}*contract", "vertrag\\p{L}*", "agreement", "polis(?:blad|overzicht)?", "kassabon", "\\p{L}*bewijs", "kwitantie", "\\p{L}*receipt", "quittung", "bestelbon", "bestelling", "bestellung", "inkooporder", "purchase order", "work order", "werkorder",
  "form", "expenses?", "expense claim", "onkosten\\p{L}*", "reiskosten\\p{L}*", "memo", "notulen", "aanslag\\p{L}*", "bescheid", "beschikking", "besluit", "\\p{L}*aankondiging\\p{L}*", "ankundigung", "advance notice", "notice", "correctie\\p{L}*", "korrektur", "terugbetaling", "restitutie", "erstattung", "onze prijzen", "our prices", "unsere preise",
];
const words = (list: readonly string[]) => `(?<!\\p{L})(?:${list.join("|")})(?!\\p{L})`;
const NEVER_ONE = new RegExp(words(NEVER), "u"), OTHER = words(OTHERS);
/** Another paper's name as a heading: at the start of the cell, or last in it with at most its number behind. */
const OTHER_TITLE = new RegExp(`^(?:uw |ihre? |your |onze )?${OTHER}|^(?!.*(?:volgens|conform|laut|gemass|per|ref|betreft|:)).*${OTHER}(?: ?(?:nr|no|nummer|number))?[.:#]*(?: [a-z]{0,6}[-./]?\\d[\\w./-]*)?$`, "u");
/** A sentence speaks of a bill; a heading is one. */
const SPEAKS = /(?<!\p{L})(?:ontvangt|ontvangen|ontving|sturen|stuurden|stuur|verzonden|krijgt|wordt|worden|zal|zullen|vindt|bedraagt|hebben|heeft|hebt|graag|wij|u|receive|will|send|sent|is|are|was|have|we|you|your|erhalten|wird|werden|senden|finden|haben|ist|sie|wir|ihre[rn]?|for your|vermeld\p{L}*|onder vermelding|quote|please|bitte|betreffende|inzake|volgens|gemass|laut|als|zoals|aan de hand|referentie|kenmerk|ingezonden|eingereicht\p{L}*|submitted)(?!\p{L})/u;

const TITLE = new RegExp(`(?<!\\p{L})(?:${NAME})(?!\\p{L})\\.?`, "u");
/** What may stand before the word in a heading: a name, or "uw"/"your"; and behind it: its number, its day, whom it is for. */
const named = (cell: string): boolean => {
  const m = TITLE.exec(cell);
  if (!m) return false;
  const before = cell.slice(0, m.index).trim(), after = cell.slice(m.index + m[0].length).trim();
  // "Betreft: uw huurnota": the subject of a letter.
  if (/^(?:betreft|onderwerp|re|subject|betreff|betrifft|inzake|ref)\b\.?:?(?! ?-?nr)/.test(before)) return false;
  // "mits de huurnota omlaag kan", "zorg dat uw rekening": a sentence.
  if (/(?:^| )(?:de|het|een|deze|onze|the|our|this|der|die|das|den|dem|unsere[rnms]?)$|. (?:uw|your|ihre[rnms]?)$/.test(before)) return false;
  if (SPEAKS.test(before.replace(/^uw$|^ihre$|^your$/, "")) || SPEAKS.test(after)) return false;
  // Alone these are also a bank account, a policy paper and a list of costs: a number, a day or "voor <name>" makes them a bill.
  const weak = /^(?:rekening|nota|declaratie|inv|liquidation)\.?$/.test(m[0]);
  if (/^\W*(?:volgt|follows|folgt)\b/.test(after) || (/rekening|account/.test(m[0]) && ACCOUNT_BEFORE.test(before)) || (/^rekening|\biban\b/.test(m[0] + after) && ACCOUNT_AFTER.test(after))) return false;
  if (weak && before.split(" ").filter(Boolean).length > 5) return false;
  return weak ? /^(?:nr|no|nummer)\.?:?$|^voor ?:$|^van [a-z]+ \d{4}$/.test(after) || /^(?:[-:#.|]|nr|no|nummer)*\s*(?:[a-z]{0,6}[-./ ]?\d|(?:voor|van|for|fur) )/.test(after) || (after === "" && before === "") : cell.split(" ").length <= 14;
};

/**
 * Whether a paper the inbox's words leave as "other" is plainly a bill: its heading names it one before it names any
 * other paper, it prints a positive amount, and it has a sender who is not this company.
 */
export function plainlyABill(text: string, company: string): boolean {
  if (classifyFallback(text) !== "other") return false;
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && l.length <= LINE);
  const head = lines.slice(0, HEAD_LINES).flatMap((l) => accountsSpaced(l).replace(/\t/g, "    ").split(/ {3,}/)).map((c) => fold(joined(c))).filter(Boolean);
  // From somebody to somebody, about something: a memo or a letter.
  if (["van", "from", "von"].some((w) => head.some((c) => c.startsWith(`${w}:`))) && head.some((c) => /^(?:betreft|onderwerp|subject|betreff):/.test(c))) return false;
  // What stands after "Geachte heer" is a letter's own words, no heading.
  const dear = head.findIndex((c) => /^(?:geachte|beste|dear|sehr geehrte|guten tag)\b/.test(c)), at = (dear < 0 ? head : head.slice(0, dear)).findIndex(named);
  if (at < 0 || head.some((c) => NEVER_ONE.test(c) || STAMP.test(c) || LATE_TITLE.test(c)) || head.slice(0, at + 1).some((c) => OTHER_TITLE.test(c))) return false;
  if (totalIsNegative(text) || !lines.some((l) => amountsOn(l).some((a) => Number(a.amount) > 0))) return false;
  // The first line that is a name: the sender. This company's own bill to its customer is none to pay.
  const own = skeleton(company.replace(/\s+(?:b\.?v|n\.?v|gmbh|ltd|v\.?o\.?f)\.?$/i, "")), sender = head.find((c) => /\p{L}{3}/u.test(c) && !TITLE.test(c) && !/^[\p{L} .]{2,20}:|^(?:datum|date|nummer|number)\b/u.test(c));
  if (!sender || !parseApFallback(text).vendor) return false;
  // Its name as the sender, right under one line above it that is no company's name (a slogan), or beside its own registration number. The supplier
  // the parser reads is no help: on a bill to this company it is often this company's own name, above its address.
  const first = lines[0]!.trim().split(/ {3,}|\t/)[0]!;
  const ours = (name: string) => own.length >= 4 && skeleton(name).startsWith(own);
  return !(ours(sender) || (at > 1 && ours(head[1]!) && !namesACompany(first)) || head.some((c) => ours(c) && /\b(?:kvk|btw|vat|coc|ust|hrb|iban)\b/.test(c)));
}
