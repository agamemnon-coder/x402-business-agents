// Payables: what a document is, before it is read. Claude Haiku (role "classify") labels it; code accepts only one of
// five labels, else the keyword rules decide (also without a key). Only an invoice, a credit note or a reminder is read
// in full; a receipt or anything else is kept and handed to a person.

import { z } from "zod";
import type { DB } from "../db/open.js";
import { creditNumbers } from "./creditNo.js";
import { fromCents } from "../lib/money.js";
import { readerName } from "../lib/readBy.js";
import { MODEL_TEXT_LIMIT, type Asker } from "./read.js";
import { CURRENCY, nothingFirst } from "../policy/paidClaim.js";
import { amountsOn, labelled, negative, type Labelled } from "./reading.js";

export const DOC_KINDS = ["invoice", "credit_note", "receipt", "reminder", "other"] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const ClassifySchema = z.object({ kind: z.string() });

const INSTRUCTION = [
  "Say what this business document is, as one label:",
  "invoice (a supplier asks to be paid), credit_note (a supplier credits us), receipt (a payment already made),",
  "reminder (a supplier reminds us of an unpaid invoice), or other (anything else).",
].join("\n");

const CREDIT = /\b(credit\s*note|creditnota|credit\s*memo|credit\s*invoice|creditfactuur|gutschrift|rechnungskorrektur|korrektur|stornorechnung|storno|avoir|facture\s+d.avoir|note\s+de\s+cr[ée]dit|nota\s+di\s+credito|nota\s+de\s+cr[ée]dito|abono|refund|rimborso)\b/i;
const REMINDER = /\b(payment\s+reminder|reminder|betalingsherinnering|herinnering|aanmaning|zahlungserinnerung|mahnung|lettre\s+de\s+(?:rappel|relance)|rappel\s+de\s+(?:paiement|facture)|rappel\s+de\s+r[èe]glement|(?:premier|second|dernier|\d+er?|deuxi[èe]me|troisi[èe]me)\s+rappel)\b/i;
const RECEIPT = /\b(receipt|kwitantie|quittung|kassenbon|payment\s+received|betaling\s+ontvangen)\b/i;
const INVOICE = /\b(invoice|factuur|rechnung|facture|bill)\b/i;
/** A line that starts with the document's own name or its number's label: "INVOICE BTX-1", "Factuurnummer: …". */
const INVOICE_NAME = /^[ \t]*(?:(?:tax|vat|btw|proforma|pro-forma)[ \t-]*)?(?:invoice|factuur|rechnung)(?:s?nummer|nr\.?|datum)?(?![\p{L}])/imu;

/** How a word stands in a document: as its name ("PAYMENT REMINDER"), only in its small print, or not at all. */
export type Said = "title" | "mention" | null;
/** `received`: a payment the document says came in, and how much in cents where every such line says it; null where none does. */
export interface RuleSignals { credit_note: Said; reminder: Said; receipt: Said; received?: { cents: number | null } | null }

// 24 Dec 2026: a reminder or a credit note is one wherever its word stands, unless what stands around it is plainly small
// print of an invoice: what happens on late payment or a return, a fee, a denial. The other way round, by a list of the
// ways a heading is written, "Betreft: herinnering openstaande factuur 88" was only a mention, and an owner's look made it
// payable. So a wording these lists do not know keeps the document unpaid, and an ordinary invoice with such a line is
// paid by hand. Dutch, English, German and French; a line is read with the ones it goes on from and goes on with.
// A line that is no sentence (no verb and nobody who does something) is a heading, and what these lists find in it is part of
// the name: "Overdue invoices reminder", "Herinnering (kosteloos)". Only a table of fees and its rows are read otherwise.
/** These words, each as a whole one. */
const some = (...xs: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${xs.join("|")})(?![\\p{L}\\p{N}])`, "iu");
const SUBJECT = /^[^\p{L}\p{N}]*(?:betreft|onderwerp|betreff|betr|objet|concerne|subject(?!\s+to\b)|re(?=\s*:))(?![\p{L}\p{N}])[\s.:-]*/iu;
/** Words that make a reminder only where they are its subject or begin its heading: in small print they are ordinary. */
const HEADING = /^[^\p{L}\p{N}]*(?:(?:uw|onze|your|our|ihre|unsere|votre|notre)\s+)?(?:\d{1,2}(?:\.|e|de|ste|nd|rd|th|[eè]me)?\s+|(?:laatste|final|last|letzte|erneute|derni[eè]re|premi[eè]re|deuxi[eè]me)\s+)?(?:final\s+(?:notice|demand)|(?:overdue|past[\s-]due)\s+(?:notice|invoice)|notice\s+of\s+default|demand\s+for\s+payment|openstaande\s+factuur|sommatie|ingebrekestelling|zahlungsaufforderung|mahnschreiben|offene\s+rechnung|facture\s+impay[ée]e|relance|rappel|mise\s+en\s+demeure)(?![\p{L}])/iu;
const ADJ = "(?:first|second|third|final|last|friendly|kind|gentle|formal|new|eerste|tweede|derde|laatste|vriendelijke|formele|nieuwe|weitere|vorherige|voorafgaande|erste|zweite|dritte|letzte|freundliche|premi[eè]re?|deuxi[eè]me|derni[eè]re?|\\d{1,2}(?:\\.|e|de|ste|st|nd|rd|th)?)[rnms]?\\s+";
/** Right before the word: the document speaks of itself, of one that was sent, of any one, or of none. */
const THIS = new RegExp(`(?<![\\p{L}])(?:this|these|dit|deze|dies(?:e[rnms]?)?|ce|cet|cette|la\\s+pr[ée]sente|onderhavige|bijgaande|bijgevoegde|attached|enclosed|beiliegende[rnms]?)\\s+(?:${ADJ})*$`, "iu");
const OURS = new RegExp(`(?<![\\p{L}])(?:onze|our|unsere[rnms]?|notre|nos|eerdere|vorige|previous|earlier|pr[ée]c[ée]dente?)\\s+(?:${ADJ})*$`, "iu");
const NONE = new RegExp(`(?<![\\p{L}])(?:not|no|niet|geen|nicht|keine?[rnms]?|pas|aucune?)\\s+(?:(?:an?|een|eine?[rnms]?|une?|de)\\s+)?(?:d['\u2019])?(?:${ADJ})*$`, "iu");
const ANY = new RegExp(`(?<![\\p{L}])(?:any|each|every|per|avoid|elke|iedere|eventuele|voorkom|jede[rnms]?|pro|etwaige[rnms]?|par|chaque|toute?|[ée]ventuelle?|maximaal|hooguit|at\\s+most|maximal|h[öo]chstens|au\\s+plus)\\s+(?:(?:an?|een|eine|une)\\s+)?(?:${ADJ})*$`, "iu");
const THE = new RegExp(`(?<![\\p{L}])(?:the|de|het|die|der|das|den|la|le)\\s+(?:${ADJ})*$`, "iu");
/** A letter that hands itself over: "Hierbij ontvangt u een …", "This is a …". */
const HANDS = some("(?:this|dit|dies|ceci|it|es)\\s+(?:is|ist|est)", "c['\u2019]est", "hierbij", "hiermee", "bijgaand", "bijgevoegd", "hereby", "hiermit", "anbei", "ci-joint", "please\\s+find", "veuillez\\s+trouver");
/** What only happens if something else does: a clause of its own, and only the thing it depends on. */
const CLAUSE = some("indien", "wanneer", "mocht(?:en)?", "als\\s+(?:u|wij|we|de|het|er|uw|betaling|een\\s+betaling|niet)", "if", "should\\s+(?:you|we|the|your|payment)", "unless", "falls", "sofern", "wenn", "sollten?", "si", "lorsque");
const CASE = some(
  "(?:bij\\s+)?te\\s+late\\s+betaling(?:en)?", "bij\\s+(?:te\\s+late|niet[\\s-]*(?:tijdige?|betaling|betalen|nakom\\p{L}+)|uitblijven|overschrijd\\p{L}+|laattijdige|achterstallige|(?:een\\s+)?betalingsachterstand|verzuim|wanbetaling|retour\\p{L}*|annulering|schade|klachten)", "zonder", "voor\\s+retour\\p{L}*", "retouren(?=\\s*:)",
  "in\\s+case", "in\\s+the\\s+event", "late\\s+payments?", "overdue\\s+(?:invoices|accounts|payments)", "non-?payment", "(?:for|upon|on)\\s+returns?", "returned\\s+goods", "returns(?=\\s*:)", "without",
  "bei\\s+(?:(?:zahlungs)?verzug|versp[äa]tete\\p{L}*|nicht\\p{L}*|[üu]berschreitung|r[üu]ck\\p{L}+|retoure\\p{L}*|ausbleib\\p{L}+|fehlender)", "ohne",
  "en\\s+cas", "faute\\s+de", "[àa]\\s+d[ée]faut", "sans", "tout\\s+retard", "retard\\s+de\\s+paiement");
const IF = { test: (t: string): boolean => CLAUSE.test(t) || CASE.test(t) };
const DAYS = "(?:\\d{1,3}|een|twee|drie|zeven|acht|veertien|dertig|one|two|seven|fourteen|thirty|einer|zwei|vierzehn)\\s*(?:\\(\\d+\\)\\s*)?(?:working\\s+|business\\s+|calendar\\s+)?(?:werk|kalender)?(?:dagen?|dag|weken|week|maand(?:en)?|days?|weeks?|months?|tagen?|wochen?|monate?n?|jours?|semaines?|mois)";
const LATER = `(?:(?:na|after|nach|apr[eè]s)\\s+(?:uiterlijk\\s+)?${DAYS}|na\\s+(?:het\\s+)?verstrijken|na\\s+(?:de\\s+)?verval\\p{L}+|after\\s+the\\s+due\\s+date|nach\\s+(?:ablauf|f[äa]lligkeit)|apr[eè]s\\s+(?:l['\u2019]|la\\s+)?[ée]ch[ée]ance)`;
const TIME = some(LATER, `(?:binnen|within|innerhalb(?:\\s+von)?|sous|dans)\\s+${DAYS}`);
const WILL = some("volgt", "volgen", "zal", "zullen", "kan", "kunnen", "dan", "daarna", "vervolgens", "will", "shall", "may", "can", "might", "then", "thereafter", "folgt", "folgen", "erfolgt", "wird", "werden", "kann", "k[öo]nnen", "dann", "danach", "sera", "seront", "peut", "pourra", "ensuite", "vous\\s+recevrez", "brengen\\s+wij", "rekenen\\s+wij", "berechnen\\s+wir");
/** Said of a bill that is open now, or of one invoice: no small print. */
const OPEN = some("openstaa\\p{L}+", "nog\\s+(?:niet|geen|open|steeds)", "verstreken", "verlopen", "omdat", "aangezien", "niet\\s+(?:ontvangen|betaald|voldaan)", "overdue", "unpaid", "outstanding", "past\\s+due", "expired", "because", "not\\s+(?:yet|been|received|paid)", "offene[rnms]?", "[üu]berf[äa]llig\\p{L}*", "unbezahlt\\p{L}*", "abgelaufen", "weil", "noch\\s+(?:nicht|keine?n?)", "nicht\\s+(?:bezahlt|eingegangen)", "impay[ée]e?s?", "pas\\s+encore", "[àa]\\s+ce\\s+jour", "vandaar", "daarom", "hence", "therefore", "daher", "deshalb", "d['\u2019]o[ùu]",
  "(?:invoice|factuur|rechnung|facture|bill)(?:s?nummer|nr)?\\s*(?:no|nr|number|nummer|n\u00b0)?[\\s.:#]*(?:\\p{Lu}[\\p{L}]*[-/])?\\d[\\p{L}\\d/-]*", "(?:your|uw|jouw|ihre[rnms]?|unsere[rnms]?|votre)\\s+(?:invoice|factuur|rechnung|facture|account|rekening|betaling|payment|zahlung|paiement)");
/** The courtesy line of a reminder that was sent. */
const CROSSED = some("negeren", "ignore", "disregard", "gegenstandslos", "niet\\s+verzonden", "beschouwen", "ne\\s+pas\\s+tenir\\s+compte", "sans\\s+objet", "(?:al|reeds)\\s+(?:betaald|voldaan)", "already\\s+(?:paid|settled)", "bereits\\s+(?:be|ge)zahlt", "d[ée]j[àa]\\s+(?:pay|r[ée]gl)[ée]e?");
/** Anywhere in a document: its bill is open now, so its only word for a reminder is no small print. */
const OVERDUE = some("is\\s+(?:now\\s+|already\\s+)?overdue", "remains?\\s+(?:unpaid|outstanding)", "(?:not|never)\\s+(?:yet\\s+)?received\\s+(?:your\\s+|any\\s+)?payment", "(?:staat|staan)\\s+nog\\s+open", "nog\\s+(?:geen\\s+betaling|niet\\s+(?:van\\s+u\\s+)?(?:ontvangen|betaald|voldaan))", "noch\\s+(?:offen|nicht\\s+(?:bezahlt|eingegangen))", "ist\\s+[üu]berf[äa]llig", "(?:reste|demeure)\\s+impay[ée]e?", "pas\\s+encore\\s+re[çc]u");
const FREE = "(?:kosteloos|gratis|geen\\s+kosten|free(?:\\s+of\\s+charge)?|kostenlos|kostenfrei|gratuite?|sans\\s+frais)";
const FEE = "(?:fees?|costs?|charges?|kosten|geb[üu]hr(?:en)?|pauschale|frais)";
const SUM = "(?:(?:\\p{Sc}|EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN)\\s*)?\\d";
/** Right after the word, in a sentence: a fee, a time or what is done with it. */
const PRINT_AFTER = new RegExp(`^(?:['\u2019]?s(?![\\p{L}])|\\s*(?:policy|beleid|voorwaarden|terms|conditions)(?![\\p{L}])|\\s*-?${FEE}(?=\\s*(?:[:(]?\\s*${SUM}|(?:will|may|are|is|apply|zijn|worden|kunnen|sind|werden|sont|seront)(?!\\p{L})|[.,;)]|$))|\\s+(?:is|ist|est)\\s+${FREE}(?![\\p{L}])|\\s+is\\s+issued\\s+(?:on|upon|for|after)\\s+returns?(?![\\p{L}])|\\s+(?:volgt|volgen|wordt|worden|zal|will|is\\s+sent|are\\s+sent|follows|folgt|erfolgt|wird|sera)(?![\\p{L}])|\\s+(?:bij\\s+(?:te\\s+late|niet)|bei\\s+(?:zahlungsverzug|versp|nicht)|en\\s+cas\\s+de)|[\\s:,(-]*(?:${LATER}|${DAYS}\\s+(?:na|after|nach|apr[eè]s))(?=\\P{L}*(?:\\p{L}+\\P{L}+){0,3}\\p{L}*\\P{L}*$))`, "iu");
/** "Aanmaning na 30 dagen", "Reminder policy": a rule in a line of its own, and nothing else on it. */
const RULE_ALONE = new RegExp(`^(?:\\s*(?:policy|beleid|voorwaarden|terms|conditions)|[\\s:,(-]*${LATER})\\P{L}*$`, "iu");
const COSTS_AFTER = new RegExp(`^\\s+(?:kost|costs?|kostet|co\u00fbte|bedraagt|is|betr\u00e4gt)\\s+${SUM}`, "iu");
/** Such a rule with what it says ("Refund policy: 30 days"), a cost before its name ("Aanmaning: € 40,00 kosten"), and "a reminder fee of EUR 15". */
const POLICY_AFTER = /^\s*(?:policy|beleid|voorwaarden|terms|conditions)(?!\p{L})/iu;
const COST_AFTER = new RegExp(`^[\\s:=(-]*${SUM}[\\d.,'\\s-]*(?:\\p{Sc}|EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN)?\\s*${FEE}[\\s).]*$`, "iu"), FEE_OF = new RegExp(`^\\s*-?${FEE}\\s+(?:of|van|von|de)\\s+${SUM}`, "iu");
/** In a line of its own below the invoice's amounts: advice to do without one, a question about any one, whose rule it is. */
const ADVICE = new RegExp(`(?<![\\p{L}])(?:voorkom|vermijd|avoid|vermeiden\\s+sie|[\u00e9e]vitez|any|elke|iedere|eventuele|etwaige[rnms]?|(?:vragen|informatie|questions?|information|fragen|informationen)\\s+(?:over|about|zur?|zum|[\u00fcu]ber|sur))\\s+(?:(?:an?|een|eine[rnms]?|une)\\s+)?(?:${ADJ})*$`, "iu");
const WHOSE = new RegExp(`^[^\\p{L}\\p{N}]*(?:(?:our|onze|ons|unsere|notre|see|zie)\\s+)*(?:${ADJ})*$`, "iu");
const FEE_AFTER = new RegExp(`^\\s*-?${FEE}[\\s:=(-]*${SUM}[\\d.,'\\s-]*(?:\\p{Sc}|EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN)?\\s*(?:(?:per|each|pro|je|par|incl|excl|\\().*)?[).]*$`, "iu");
/** Of one reminder, in a row of fees: what it costs, and nothing else ("2e herinnering € 15,00", "Mahnung 5,00 EUR"). */
const COST_ALONE = new RegExp(`^[\\s:=,(-]*(?:${FREE}|${SUM}[\\d.,'\\s-]*(?:\\p{Sc}|EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN)?)[\\s),.;]*$`, "iu");
const FREE_LINE = new RegExp(`(?<![\\p{L}])${FREE}(?![\\p{L}])`, "iu");
/** "De kosten van een aanmaning", "frais de relance". */
const FEE_BEFORE = new RegExp(`(?<![\\p{L}])(?:\\p{L}*kosten|tarie(?:f|ven)|fees?|costs?|charges?|geb[üu]hr(?:en)?|frais)\\s+((?:van|voor|of|for|f[üu]r|de)\\s+)?(?:(?:an?|een|eine|une)\\s+)?(?:${ADJ})*$`, "iu");
/** Work or goods that are sold, with the word in their name: "Opstellen aanmaning debiteur Jansen € 150,00". */
const WORK_BEFORE = /(?<!\p{L})(?:opstellen|opmaken|drafting|preparing|erstellen|erstellung|r[ée]daction)(?:\s+(?:van|of|von|einer?|een|an?|d['\u2019]une?|de))*\s*$/iu;
/** What follows once the second one is out: "Na de tweede herinnering dragen wij de vordering over". */
const ONCE_SENT = new RegExp(`(?<!\\p{L})(?:na|after|nach|apr[eè]s|ab|vanaf|from|d[èe]s)\\s+(?:(?:de|the|der|la|le|een|a)\\s+)?(?:${ADJ})*$`, "iu");
const THEN_WE = /^\s*,?\s*(?:(?:wij|we|wir|nous)\s+)?(?:dragen|brengen|rekenen|sturen|volgt|will|hand|pass|charge|add|[üu]bergeben|berechnen|geben|transmettons|facturons)(?!\p{L})/iu;
/** What a table of fees begins with. */
const FEE_TABLE = /(?<!\p{L})(?:\p{L}*kosten|tarie[fv]\p{L}*|fees?|charges?|\p{L}*geb\u00fchr(?:en)?|frais|p[ée]nalit[ée]s?|penalt(?:y|ies))(?!\p{L})/iu;
const ABOUT_LATE = /(?<!\p{L})(?:te\s+laa?te?|late|aanman\p{L}*|herinner\p{L}*|incasso\p{L}*|remind\p{L}*|collection|mahn\p{L}*|(?:zahlungs)?verzug|versp\p{L}+|retard|recouvrement|relance|rappel)(?!\p{L})/iu;
const ROW = 40, ROWS = 10;
/** The most one reminder costs in such a table, in cents: past it the amount is what is asked for. */
const MOST_FEE = 10_000;
/** Who does something, and the verbs of small print: a line with neither is no sentence. */
const WHO = some("wij", "we", "wir", "ik", "ich", "nous", "vous", "you", "u", "sie", "they", "ze");
const VERB = some("is", "zijn", "was", "waren", "wordt", "worden", "werd", "heeft", "hebben", "hebt", "bent", "sturen", "stuurt", "versturen", "verstuurt", "verzenden", "verzendt", "zenden", "ontvangt", "krijgt", "krijgen", "volgt", "volgen", "zal", "zullen", "kan", "kunnen", "mag", "mogen", "moet", "moeten", "dient", "dienen", "brengen", "brengt", "rekenen", "berekenen", "komt", "komen", "gaat", "gaan", "maakt", "maken", "geldt", "gelden", "kost", "kosten\\s+u", "behouden", "dragen", "verrekenen", "vervalt", "blijft", "bedraagt", "leidt", "betaalt",
  "are", "were", "been", "has", "have", "had", "does", "do", "will", "shall", "can", "could", "may", "might", "must", "would", "sends?", "receives?", "appl(?:y|ies)", "follows?", "becomes?", "remains?", "keep", "costs\\s+\\P{L}*\\d",
  "ist", "sind", "wird", "werden", "wurden?", "kann", "k[öo]nnen", "muss", "m[üu]ssen", "darf", "d[üu]rfen", "soll", "sollen", "hat", "haben", "erhalten", "erh[äa]lt", "bekommen", "folgt", "folgen", "erfolgt", "senden", "sendet", "schicken", "berechnen", "erheben", "f[äa]llt", "fallen", "kommt", "kommen", "kostet", "gilt", "behalten", "geben", "betr[äa]gt",
  "est", "sont", "sera", "seront", "avons", "avez", "ont", "peut", "peuvent", "pourra", "doit", "doivent", "devez", "devront", "envoyons", "enverrons", "adressons", "adresserons", "recevez", "recevrez", "facturons", "donne", "donnera", "entra[îi]ne(?:ra)?", "s['\u2019]applique", "co[ûu]te");
/** A month or a name in capitals is no verb: "Rent May 2026". */
const NAMED = /(?<!\p{L})(?:May|MAY|Mai|MAI|Will|Can)(?!\p{L})/gu;
/** Where one thing a line says ends and another begins. */
const PARTS = /[:;(]|\s[-\u2013\u2014|]+\s/gu;
/** Credit words that are ordinary ones too: in a sentence, a name only where they begin the line. */
const LOOSE = /^(?:korrektur|storno|abono|refund|rimborso)$/i;
/** Such a word in a heading that only speaks of one: "Kosten bei Storno", "Forma de pago: abono en cuenta". */
const LOOSE_BEFORE = /(?<!\p{L})(?:bei|bij|nach|na|after|ohne|zonder|without|on|for|upon|gegen|ter)\s+$/iu, LOOSE_AFTER = /^\s+(?:en|a)\s+(?:(?:la|nuestra)\s+)?(?:cuenta|banco)(?!\p{L})/iu;
/** "Merci d'avoir choisi notre société": thanks or excuses for what was done; "facture d'avoir", "montant d'avoir émis" is the credit note. */
const MERCI = /(?<!\p{L})(?:merci|remerci\p{L}+|d[\u00e9e]sol\u00e9\p{L}*|ravi\p{L}*|heureux|heureuse\p{L}*|content\p{L}*|afin|avant|s\u00fbrs?)(?:\s+\p{L}+){0,2}\s+d['\u2019]\s*$/iu, DONE = /^\s+(?:\p{L}+\s+)?\p{L}+(?:\u00e9e?s?|i[st]?|u|ert|ait)(?!\p{L})/iu;
/** "Vous devez avoir payé", "avoir accepté": the verb, not the French for a credit note ("un avoir", "votre avoir émis le …"). */
const HAVE = (before: string, after: string): boolean => MERCI.test(before) ? DONE.test(after) : !/(?<!\p{L})(?:une?|cet|notre|votre|vos|nos|facture\s+d['\u2019]|note\s+d['\u2019]|l['\u2019])\s*$/iu.test(before) && /\p{L}/u.test(before)
  && (/(?<!\p{L})(?:devez|doit|devoir|pouvez|peut|pouvoir|apr[eè]s|sans|pour)\s+(?:pas\s+)?$/iu.test(before) || /^\s+\p{L}+(?:[ée]e?s?|u|pris|fait)(?!\p{L})/iu.test(after));
/** The words a line cannot end a sentence with. */
const GOES_ON = /(?<![\p{L}])(?:een|de|het|uw|onze|wij|we|u|dan|en|of|van|met|voor|an?|the|your|our|and|or|of|you|on|upon|eine?[rnms]?|der|die|das|und|oder|von|une?|la|le|et|ou|du|des)$/iu;
/** The most places of one word looked at, and the most text around each: more than that is no invoice's small print. */
const MOST_SAID = 200, NEAR = 300;

/** The sentence a match stands in: what is before it, and after it. */
function around(line: string, from: number, to: number): [string, string] {
  // A full stop after three letters or more ends one; "nr. 14" and "2. Mahnung" do not.
  const end = /(?<=\p{L}{3}["')]?[.!?])\s+(?=["'(]?[\p{Lu}\d])|(?<=[!?])\s+|\s[|\u2022\u00b7]\s/gu;
  const before = line.slice(Math.max(0, from - NEAR), from), after = line.slice(to, to + NEAR);
  let start = 0;
  // The sentence may end right before the word, or right after it.
  for (const m of (before + line.slice(from, to)).matchAll(end)) if (m.index < before.length) start = m.index + m[0].length;
  const whole = before.slice(start) + line.slice(from, to), next = whole + after, stop = [...next.matchAll(end)].find((m) => m.index >= whole.length);
  return [before.slice(start), stop ? next.slice(whole.length, stop.index) : after];
}

/** Each line with the ones it goes on from, and where it begins in that. A line in capitals, or with a subject, begins itself. */
function joined(ls: readonly string[]): { text: string; at: number }[] {
  const goesOn = ls.map((l, i) => {
    const last = i ? ls[i - 1]! : "", word = /[^\s]+$/.exec(last)?.[0] ?? "";
    if (!last || SUBJECT.test(l) || /[.!?:;]["')]?$/.test(last) || last.split(/\s+/, 4).length < 3 || /\d$/.test(last)) return false;
    return /^\p{Ll}/u.test(l) || (GOES_ON.test(last) && !(/\p{Lu}{4}/u.test(l) && !/\p{Lu}{4}/u.test(word)));
  });
  return ls.map((l, i) => {
    let from = i, before = "";
    while (goesOn[from] && i - from < 3 && before.length < NEAR) before = `${ls[--from]!.slice(-NEAR)} ${before}`;
    // What it goes on with, too: "wij sturen u een herinnering" / "omdat uw factuur nog openstaat".
    const next = [1, 2].map((k) => (Array.from({ length: k }, (_v, j) => goesOn[i + j + 1]).every(Boolean) ? ls[i + k]!.slice(0, NEAR) : "")).filter(Boolean).join(" ");
    return { text: `${before}${l}${next && ` ${next}`}`, at: before.length };
  });
}

type Totals = ReadonlySet<string>;
/** A document's lines, with what each goes on from, and what its amounts are labelled as: worked out once for all of it. */
interface Doc { ls: readonly string[]; units: readonly { text: string; at: number }[]; marks: readonly (Labelled | null)[]; first: number; last: number; totals: Totals }
/** An amount that may be the cost of one reminder: small, and none the document asks for. */
const smallFee = (l: string, totals: Totals): boolean => amountsOn(l).some((a) => !totals.has(a.amount) && Number(a.amount.replace(".", "")) <= MOST_FEE);
/** The same of an amount in whole euros ("EUR 15"), the first one. */
const smallMoney = (l: string, totals: Totals): boolean => { const n = firstMoney(l); return !!n && n <= MOST_FEE && !totals.has(fromCents(n)); };
/** A row that is one kind of reminder and what it costs, and nothing else. */
function feeRow(l: string | undefined, totals: Totals): boolean {
  const m = l && l.length <= ROW ? REMINDER.exec(l) : null;
  if (!l || !m || !new RegExp(`^[^\\p{L}\\p{N}]*(?:${ADJ})*$`, "iu").test(l.slice(0, m.index))) return false;
  const after = l.slice(m.index + m[0].length);
  return COST_ALONE.test(after) && (FREE_LINE.test(after) || smallFee(after, totals));
}
/**
 * Whether this row stands in a table of fees for paying late: under a line that names those, below the invoice's own amounts
 * (never its letterhead: "The Coffee Collection"), with a cost of its own beside it or right under it. Or among such rows.
 */
function inFees({ ls, marks, first, totals }: Doc, i: number): boolean {
  if (feeRow(ls[i], totals) && [ls[i - 1], ls[i + 1]].some((l) => l !== ls[i] && feeRow(l, totals))) return true;
  let cost = false;
  for (let k = i; k <= i + 3 && k < ls.length && !cost; k++) {
    const l = ls[k]!;
    if (l.length > ROW || (k > i && (REMINDER.test(l) || !!marks[k]))) break;
    cost = FREE_LINE.test(l) || smallFee(l, totals);
  }
  if (!cost) return false;
  for (let k = i; k > first && first >= 0 && i - k <= ROWS; k--) {
    const l = ls[k]!;
    if (k < i && FEE_TABLE.test(l) && ABOUT_LATE.test(l) && l.length <= 2 * ROW && !amountsOn(l).length && !OPEN.test(l)) return true;
    if (l.length > ROW || SUBJECT.test(l) || INVOICE_NAME.test(l) || OPEN.test(l) || marks[k]) return false;
  }
  return false;
}

/** The part of a sentence before the word that belongs to it, and the one after: up to a colon, a bracket or a dash. */
const partBefore = (t: string): string => t.slice([...t.matchAll(PARTS)].reduce((n, m) => m.index + m[0].length, 0)).replace(new RegExp(`^.*,\\s*(?=(?:${ADJ})*$)`, "iu"), "");
const partAfter = (t: string): string => t.slice(0, t.search(PARTS) < 0 ? t.length : t.search(PARTS));

/** Whether what a heading says of this word is a fee or a rule, and no name: the only small print a line without a verb has. */
function printAlone(word: RegExp, l: string, before: string, after: string, foot: boolean, next: readonly string[], totals: Totals): boolean {
  if (OPEN.test(l)) return false;
  const words = [...l.matchAll(new RegExp(word.source, "gi"))];
  if (word === REMINDER) {
    // "1e herinnering kosteloos, 2e herinnering € 15,00": two or more, each with its cost.
    const costs = words.map((m, k) => l.slice(m.index + m[0].length, words[k + 1]?.index).replace(new RegExp(`[,;\\s]*(?:${ADJ})*$`, "iu"), ""));
    if (costs.length > 1 && costs.every((t) => COST_ALONE.test(t) && (FREE_LINE.test(t) || smallFee(t, totals)))) return true;
    if (smallFee(after, totals) && (FEE_AFTER.test(after) || FEE_BEFORE.test(before))) return true;
    if (words.length && FEE_BEFORE.test(l.slice(0, words[0]!.index)) && next.some((n) => feeRow(n, totals))) return true;
  }
  if (WORK_BEFORE.test(before) && amountsOn(after).length) return true;
  if (!foot || /^\P{Ll}*$/u.test(l)) return false;
  if (ADVICE.test(before) || (POLICY_AFTER.test(after) && WHOSE.test(before) && !amountsOn(after).some((a) => totals.has(a.amount)))) return true;
  if (word === REMINDER && COST_AFTER.test(after) && smallMoney(after, totals)) return true;
  return !/\p{L}/u.test(before.replace(new RegExp(`(?:${ADJ})*$`, "iu"), "")) && RULE_ALONE.test(after);
}

/** How the document says this word: "title" at its first use that is no small print. */
function said(doc: Doc, word: RegExp): Said {
  let seen = 0;
  const { ls, units, first, last, totals } = doc, re = new RegExp(word.source, "gi");
  // "Herinnering, aanmaning en incasso": what is said of the first is said of the ones after it.
  const listed = new RegExp(`(?:${word.source})\\s*(?:,|/|(?:en|of|and|or|und|oder|et|ou)(?!\\p{L}))\\s*(?:(?:en|of|and|or|een|an?)\\s+)?(?:${ADJ})*$`, "iu");
  for (const [i, l] of ls.entries()) {
    // A name set over two short lines ("CREDIT" / "NOTE") is one.
    const pair = l.length <= 20 && (ls[i + 1]?.length ?? 99) <= 20 ? `${l} ${ls[i + 1]}` : "";
    if (pair && !word.test(l) && !word.test(ls[i + 1]!) && word.test(pair)) return "title";
    const { text, at } = units[i]!;
    for (const m of l.matchAll(re)) {
      if (++seen > MOST_SAID || SUBJECT.test(l)) return "title";
      const from = at + m.index, to = from + m[0].length, [all, after] = around(text, from, to), w = m[0], here = `${all}${w}${after}`.replace(/\bvoor\s+uw\s+rekening\b/giu, " ");
      let before = all;
      for (let k = 0, x = listed.exec(before); x && k < 5; k++, x = listed.exec(before)) before = before.slice(0, x.index);
      // An address or a page ("creditnota@…", "www.….nl/herinnering"), not "Factuur/herinnering".
      if (/(?:@\S*|(?:\.\p{L}{2,}|:\/)\/\S*)$/u.test(/\S*$/.exec(all)![0]) || /^\S*(?:@|\.\p{L}{2,}\/)/u.test(after)) continue;
      if (NONE.test(before)) continue;
      if (/^\p{Lu}{6}/u.test(w) && /\p{Ll}{3}/u.test(before)) return "title";
      if (THIS.test(before) || HANDS.test(before) || CROSSED.test(here)) return "title";
      if (word === REMINDER && inFees(doc, i)) continue;
      const mine = partBefore(before).replace(NAMED, " "), other = before.slice(0, before.length - partBefore(before).length);
      // What the line goes on with on the next one tells only where that one begins with the verb.
      const rest = l.slice(m.index + w.length), own = partAfter(after.length > rest.length && !VERB.test(/^\s*\S+/.exec(after.slice(rest.length))?.[0] ?? "") ? rest : after).replace(NAMED, " ");
      const sentence = [WHO, VERB, CLAUSE].some((x) => x.test(before.replace(NAMED, " "))) || VERB.test(own);
      // Above the first amount, a line that begins with the word is the name, whatever it says of it.
      if ((first < 0 || i < first) && !/\p{L}/u.test(before.replace(new RegExp(`(?:${ADJ})*$`, "iu"), ""))) return "title";
      if (!sentence) {
        if (/^avoir$/i.test(w) && HAVE(before, after)) continue;
        if (printAlone(word, l, before, after, i > last, ls.slice(i + 1, i + 4), totals)) continue;
        // A line of goods with its own price, and a word that only names a way to pay or to give back.
        const price = amountsOn(after)[0];
        if (LOOSE.test(w) && !OPEN.test(here) && (LOOSE_BEFORE.test(before) || (before && LOOSE_AFTER.test(after)) || (price && totals.size && !totals.has(price.amount)))) continue;
        return "title";
      }
      if (OURS.test(before) && !WILL.test(before)) return "title";
      const price = amountsOn(after)[0], cents = price ? Number(price.amount.replace(".", "")) : 0, does = WHO.test(mine) || VERB.test(mine);
      // "Late payment reminder" names it; "Late payment: we send a reminder" is a rule; "Overdue invoices - reminder" names it again.
      const compound = new RegExp(`(?:${CASE.source})\\s*$`, "iu").test(before);
      if (ANY.test(before) || CLAUSE.test(before) || (!compound && (CASE.test(mine) || (CASE.test(other) && (does || WILL.test(own)))))) continue;
      if (/^avoir$/i.test(w) && HAVE(before, after)) continue;
      if (price && totals.size && !totals.has(price.amount) && (word === REMINDER ? cents <= MOST_FEE && COSTS_AFTER.test(after) : LOOSE.test(w) || negative(after, price))) continue;
      if (OPEN.test(here)) return "title";
      if (ONCE_SENT.test(before) && THEN_WE.test(after)) continue;
      if ((TIME.test(mine) || WILL.test(mine)) && !THE.test(before)) continue;
      const fee = FEE_BEFORE.exec(before);
      if ((fee && (word === REMINDER || fee[1])) || PRINT_AFTER.test(after) || (word === REMINDER && FEE_OF.test(after) && smallMoney(after, totals))) continue;
      if (LOOSE.test(w) && /\p{L}/u.test(before)) continue;
      return "title";
    }
  }
  return seen ? "mention" : null;
}

/** What may stand before the word in a line that names a receipt: "Betreft: …", "2e …". */
const BEFORE = /^(?:(?:subject|betreft|betreff|onderwerp|re|payment|\d{1,2}(?:e|de|ste|st|nd|rd|th|te)?)(?=$|[\s.:-])[\s.:-]*)*$/i;
/** And after it: a number, a date, or one of these; any other word makes it a sentence about one. */
const AFTER = new Set(["nr", "no", "nummer", "number", "for", "voor", "bij", "op", "zu", "zur", "f\u00fcr", "van", "vom", "of", "to", "on", "date", "datum", "invoice", "factuur", "rechnung", "factuurnummer", "copy", "kopie", "original"]);
/** After a payment that came in, also the thanks for it, how it was made and when. */
const PAID_AFTER = new Set([...AFTER, ..."thanks thank you with many dank u je wel met bedankt hartelijk dankend merci danke vielen via per by in full volledig geheel already reeds al your uw the de het our onze and en card credit debit creditcard creditkaart bankpas pin ideal bank transfer overboeking bankoverschrijving contant cash paypal klarna mollie stripe tikkie bancontact visa mastercard maestro online today vandaag january february march april may june july august september october november december januari februari maart mei juni juli augustus oktober jan feb mar mrt apr jun jul aug sep sept oct okt nov dec".split(" ")]);
/** What says that a payment came in, in the four languages, with its amount between the words or not ("betaling van € 50,00 ontvangen"). */
const OF_MONEY = `(?:\\s+(?:of|van|von|[\u00fcu]ber|de)\\s+(?:${CURRENCY}\\s*)?\\d[\\d.,'\u2019]{0,14}(?:\\s*${CURRENCY})?)?`;
const CAME_IN = new RegExp(`(?<!\\p{L})(?:(?:deel)?betaling${OF_MONEY}(?:\\s+(?:is|werd)|\\s*[:-])?\\s+(?:(?:al|reeds|in\\s+goede\\s+orde|dankend)\\s+)?ontvangen|payment${OF_MONEY}(?:\\s+(?:is|was|has\\s+been)|\\s*[:-])?\\s+(?:already\\s+)?received`
  + `|(?:zahlung|betrag)${OF_MONEY}(?:\\s+(?:ist|wurde))?\\s+(?:(?:dankend|bereits)\\s+)?(?:erhalten|eingegangen)|(?:paiement|r[\u00e8e]glement)${OF_MONEY}(?:\\s+(?:est|bien))?\\s+re[\u00e7c]u`
  + `|(?:payment\\s+|betaal|zahlungs)status\\s*[:=-]?\\s*(?:received|ontvangen|erhalten|eingegangen)|received\\s+with\\s+(?:many\\s+)?thanks`
  + `|(?:we|i)(?:\\s+have|['\u2019]ve)?\\s+(?:already\\s+)?received\\s+(?:your|the|this|a)\\s+(?:full\\s+)?payment|nous\\s+avons\\s+(?:bien\\s+)?re[\u00e7c]u\\s+votre\\s+(?:paiement|r[\u00e8e]glement)`
  + `|(?:payments?\\s+received|betalingen\\s+ontvangen|ontvangen\\s+betaling(?:en)?|received\\s+payments?)(?=\\s*[:=]|\\s+${CURRENCY})`
  + `|(?:received|ontvangen|erhalten|re[\u00e7c]u)(?=[\\s:]*(?:(?:with\\s+thanks|dankend|in\\s+goede\\s+orde|avec\\s+nos\\s+remerciements)[\\s:]*)?${CURRENCY}\\s*\\d))(?!\\p{L})`, "giu");
/** The words such a line may begin with: whose payment, which one, its date, a label ("Status:"). Never "total", "no" or "once". */
const CAME_LEAD = new Set("your uw je jouw the de het this deze ihre deine votre le notre our onze full volledige whole hele amount bedrag betrag montant eur usd gbp chf euro euros we wij wir hebben haben have partial part gedeeltelijke deel first second third last eerste tweede derde laatste status note nota opmerking memo payment betaalstatus betaling remark remarks subject betreft onderwerp betreff re online card bank customer january february march april may june july august september october november december januari februari maart mei juni juli augustus oktober jan feb mar mrt apr jun jul aug sep sept oct okt nov dec am on op e st nd rd th".split(" "));
/** Any other line above that goes on with "payment received": only if, once or until it is so, or that it is not. */
const NOT_YET = /(?<!\p{L})(?:if|once|when|after|until|unless|upon|before|as\s+soon\s+as|no|not|als|zodra|nadat|wanneer|indien|na|tot|voor|geen|niet|wenn|sobald|nach|bis|kein[e]?|si|apr[\u00e8e]s|d[\u00e8e]s|sans)(?!\p{L})/iu;
const PAYS = `(?:${CURRENCY})\\s*-?\\s*`;
const WHOLE = new RegExp(`${PAYS}(\\d[\\d.,'\u2019]*(?: \\d{3}(?!\\d))*)|(\\d[\\d.,'\u2019]*)(?:\\s*${CURRENCY}(?!\\s*\\d)|(?<=[.,])[-\u2013\u2014])`, "giu");

/** The first amount after these words, in cents: "€ 185,00", "EUR 185", "50 euro", "185,-". Null: one that code cannot read. Undefined: none. */
function firstMoney(after: string): number | null | undefined {
  const two = amountsOn(after)[0], odd = [...after.matchAll(WHOLE)].map((m) => ({ said: (m[1] ?? m[2])!, end: m.index + m[0].length, at: m.index + m[0].indexOf((m[1] ?? m[2])!) })).find((x) => !two || x.at + x.said.length <= two.start || (x.at < two.start && !after.slice(x.at, two.start).includes(" ")));
  // A number alone, right after the words: "Payment received: 185".
  const bare = !two && !odd ? /^[\s:=]*(\d{1,3}(?:[.,]?\d{3})*)[\s.]*$/.exec(after)?.[1] : undefined;
  if (bare && !/^(?:19|20)\d\d$/.test(bare)) return Number(bare.replace(/\D/g, "")) * 100;
  if (!odd) return two ? Number(two.amount.replace(".", "")) : undefined;
  const n = odd.said.replace(/[.,'\u2019 ]+$/, "");
  return /^(?:\d{1,3}(?:([.,'\u2019 ])\d{3})(?:\1\d{3})*|\d{1,9})$/.test(n) ? Number(n.replace(/\D/g, "")) * 100 : null;
}

/** What a line says came in: its cents, or null where it does not say, or not so that code can read it. `whole`: it says nothing more than that. */
interface Came { cents: number | null; whole: boolean }
/**
 * 24 Dec 2026, a review: "Payment received EUR 185.00 - balance EUR 0.00" was read by its last amount, as nothing, and "Betaling
 * ontvangen via iDEAL" was only a mention: both invoices were paid by code alone. So a line that begins with the words always
 * counts, by the first amount after them, unless that amount is nothing and stands right after them ("Betaling ontvangen: € 0,00").
 */
function cameIn(ls: readonly string[], units: readonly { text: string; at: number }[], i: number): Came[] {
  const l = ls[i]!, out: Came[] = [];
  let seen = 0;
  for (const m of l.matchAll(CAME_IN)) {
    if (++seen > MOST_SAID) return [{ cents: null, whole: false }];
    const until = m.index + m[0].length, before = l.slice(Math.max(0, m.index - NEAR), m.index), lead = partBefore(before).replace(/^.*[.!?]\s+/u, "");
    // Its own words before it, and where a small letter goes on a line above, those too.
    if ((lead.match(/\p{L}+/gu) ?? []).some((w) => !CAME_LEAD.has(w.toLowerCase()))) continue;
    if (!/\p{L}/u.test(before) && /^\p{Ll}/u.test(m[0]) && NOT_YET.test(units[i]!.text.slice(Math.max(0, units[i]!.at - 40), units[i]!.at))) continue;
    let after = l.slice(until, until + NEAR), below = false;
    // Its amount on the next line, alone: a cell under its heading.
    const next = ls[i + 1] ?? "";
    if (!/[\p{L}\p{N}]/u.test(after) && next.length <= 30 && !/\p{L}/u.test(next.replace(new RegExp(CURRENCY, "giu"), "")) && firstMoney(next) !== undefined) { after = next; below = true; }
    if (!below && firstMoney(m[0]) === undefined && nothingFirst(after)) continue;
    // Its amount between the words, after them, or before them ("EUR 50.00 payment received").
    const cents = [m[0], after, lead].map(firstMoney).find((x) => x !== undefined), part = /%/.test(before) || /(?<!\p{L})(?:part|partial|deel|gedeeltelijke|deelbetaling)(?!\p{L})/iu.test(before + m[0]);
    out.push({ cents: cents || null, whole: cents === undefined && !part && after.split(/[\s:#,;().!]+/).every((w) => !/[\p{L}\p{N}]/u.test(w) || /\d/.test(w) || PAID_AFTER.has(w.toLowerCase())) });
  }
  return out;
}

/** A receipt only by a line that is its name, or by all of the total that came in: "payable on receipt" is ordinary, and so is a payment of less. */
function saidReceipt({ ls, units, marks }: Doc): Pick<RuleSignals, "receipt" | "received"> {
  const cents = (a: string): number => Number(a.replace(".", "")), most = Math.max(0, ...marks.flatMap((x) => (x?.kind === "total" ? [cents(x.amount)] : [])));
  const came = ls.flatMap((_l, i) => cameIn(ls, units, i)), sum = came.reduce((n, x) => n + (x.cents ?? 0), 0);
  let named = came.some((x) => x.whole || (x.cents !== null && !most)) || (most > 0 && sum >= most);
  for (const [i, l] of ls.entries()) for (const m of l.matchAll(new RegExp(RECEIPT.source, "gi"))) {
    const { text, at } = units[i]!, before = text.slice(0, at + m.index), after = l.slice(m.index + m[0].length);
    if (THIS.test(before.slice(-NEAR)) || /(?:this|dit|dies)\s+(?:is|ist)\s+(?:an?|een|eine?)\s+$/iu.test(before.slice(-NEAR))) { named = true; continue; }
    if (/^(?:payment|betaling)/i.test(m[0]) || !BEFORE.test(before.replace(/^[^\p{L}\p{N}]+/u, ""))) continue;
    if (after.split(/[\s:#,;()]+/).every((w) => !/[\p{L}\p{N}]/u.test(w) || /\d/.test(w) || AFTER.has(w.toLowerCase().replace(/\.$/, "")))) named = true;
  }
  return { receipt: named ? "title" : came.length || RECEIPT.test(ls.join("\n")) ? "mention" : null, received: came.length ? { cents: came.every((x) => x.cents !== null) ? sum : null } : null };
}

/**
 * What the keyword rules see in a document, whatever the model's label: that it is a credit note, a reminder or a receipt
 * by its own name, or only mentions one. The inbox holds both (red team round 2: a model that labels a "Gutschrift" or a
 * payment reminder as an invoice cannot make it payable). 24 Dec 2026: an ordinary invoice's small print ("Bij te late
 * betaling sturen wij een herinnering", a table of fees) held it for good. That one waits for a person, who can end it
 * (src/lib/holdClear.ts). A document that nowhere says "invoice", or says its bill is overdue, has no small print to clear.
 */
export function ruleSignals(text: string): RuleSignals {
  const ls = (text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean), units = joined(ls);
  const marks = ls.map((l) => labelled(l)), totals = new Set(marks.flatMap((x) => (x && x.kind !== "tax" ? [x.amount] : [])));
  const doc: Doc = { ls, units, marks, first: marks.findIndex(Boolean), last: marks.reduce((n, x, i) => (x ? i : n), -1), totals };
  const sure = (s: Said): Said => (s === "mention" && !INVOICE.test(text) ? "title" : s);
  // Not where the word only goes on a sentence ("zonder nadere" / "ingebrekestelling").
  const heading = ls.some((l, i) => { const u = units[i]!, b = u.text.slice(0, u.at); return (!u.at || !(VERB.test(b) || GOES_ON.test(b.trim()))) && HEADING.test(l.replace(SUBJECT, "")); });
  const reminder = heading ? "title" : sure(said(doc, REMINDER));
  // The number of its own that names a credit note, but not where its word only ends a sentence ("ontvangt u een" / "creditnota").
  const own = creditNumbers(ls.filter((_l, i) => units[i]!.at === 0).join("\n"));
  return {
    credit_note: own ? "title" : sure(said(doc, CREDIT)),
    reminder: reminder === "mention" && units.some((u) => OVERDUE.test(u.text) && !IF.test(u.text)) ? "title" : reminder,
    ...saidReceipt(doc),
  };
}

/** The keyword rules, in order: a credit note or a reminder mentions an invoice too. */
export function classifyFallback(text: string): DocKind {
  const s = ruleSignals(text), kinds = ["credit_note", "reminder", "receipt"] as const;
  const named = kinds.find((k) => s[k] === "title");
  if (named) return named;
  // It calls itself an invoice, and only mentions the other: an invoice, which the inbox then holds for a person.
  // A number's label alone ("Factuurnr 26-0214") says no more than that it may be a bill: src/ap/billWords.ts, held for a person.
  if (INVOICE_NAME.test(text) && (INVOICE.test(text) || kinds.some((k) => s[k]))) return "invoice";
  return kinds.find((k) => s[k]) ?? (INVOICE.test(text) ? "invoice" : "other");
}

export async function classifyDocument(_db: DB, reader: Asker, text: string, docSha: string): Promise<{ kind: DocKind; by: string }> {
  const rules = classifyFallback(text);
  const read = await reader.ask(
    { task: `ap.classify:${docSha.slice(0, 16)}`, role: "classify", actor: "treasury", schema: ClassifySchema, instruction: INSTRUCTION, document: text.slice(0, MODEL_TEXT_LIMIT) },
    () => ({ kind: rules }),
  );
  const label = String((read.value as { kind?: unknown }).kind ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (read.source !== "fallback" && (DOC_KINDS as readonly string[]).includes(label)) return { kind: label as DocKind, by: readerName(read.source, read.model) };
  return { kind: rules, by: "rules" };
}
