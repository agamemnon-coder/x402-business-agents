// A bill the supplier collects itself (22 Dec 2026; the pilot's gap list): phone, energy, lease and insurance bills are
// often taken from the company's account by direct debit. Paying such a bill as well pays it twice. So a document, the
// mail it came with or its e-invoice code that says so holds the invoice for a person (src/ap/checkerCore.ts
// direct_debit): never rejected, never paid by itself.
//
// The words are data, never an instruction: they can only make the check stricter. A thief who writes "will be collected"
// on a bill stops that bill and gains nothing; no words anywhere take the hold off again, only a person does
// (src/ap/inbox.ts releaseFlaggedWords), and the CFO then signs it.
//
// Read in Dutch, English, German and French. What holds is a plain statement ("wordt automatisch geincasseerd", "will be
// collected by direct debit", "wird von Ihrem Konto abgebucht", "sera preleve sur votre compte"), a payment method
// ("Betaalwijze: automatische incasso"), a collection date, or the reference of a mandate the company gave. What does
// not: a choice or a condition ("if you pay by direct debit", "you can also pay by direct debit", "bij automatische
// incasso ..."), a question and the answer that follows it, a denial, a collection that failed, a fee or discount for
// paying that way, and the Dutch "incasso" that is debt collection ("incassokosten", "ter incasso").
import { fewMarks } from "../lib/marks.js";

/** The one sentence a person is told, first in the finding (src/ui/i18n.ts finding.direct_debit says it in Dutch). */
export const DIRECT_DEBIT_SAYS = "Your supplier collects this itself. Do not pay it.";

/** The finding's code (src/ap/checkerCore.ts WORDS_FINDINGS). */
export const DIRECT_DEBIT = "direct_debit";

/** What outside the PDF's own words says the supplier collects: the mail it came with, or its e-invoice's code. */
export interface Collects { from: "mail" | "einvoice"; says: string }

/** The finding's detail: what to do first, then what says so. */
export function debitDetail(c: Collects | { from: "bill"; says: string }): string {
  return `${DIRECT_DEBIT_SAYS} ${c.from === "einvoice" ? `It says so in the e-invoice: ${c.says}` : `${c.from === "mail" ? "The mail it came with" : "The bill"} says: "${c.says}"`}`;
}

/** UNTDID 4461 codes that say the supplier collects: 49 (direct debit) and 59 (SEPA direct debit). Not 31 ("debit transfer"): Dutch UBL has long used it for an ordinary transfer. */
export const DIRECT_DEBIT_CODES: ReadonlySet<string> = new Set(["49", "59"]);

/** What a payment means code of an e-invoice says, as the evidence a finding quotes; null for any other code. */
export const debitCode = (code: string): string | null => (DIRECT_DEBIT_CODES.has(code.trim()) ? `payment means code ${code.trim()}, direct debit, in the e-invoice` : null);

/** Lower case, accents off, typographic quotes and dashes plain: what the patterns below read. */
const fold = (s: string): string => fewMarks(s).normalize("NFKD").replace(/\p{M}+/gu, "").replace(/\u00AD/g, "").replace(/[\u2018\u2019\u02BC]/g, "'").replace(/[\u2010-\u2015]/g, "-").replace(/\u00DF/g, "ss").toLowerCase();

const re = (s: string): RegExp => new RegExp(s);

// --- what collects, by language (all on folded text) --------------------------------------------------------------

const VALUE = String.raw`\W{0,6}(?=[a-z0-9/._-]{0,30}\d)[a-z0-9][a-z0-9/._-]{3,}`;
const NL_DEBIT = String.raw`(?:(?:sepa\W{0,3})?(?:automatische|doorlopende|maandelijkse)\s+(?:sepa\W{0,3})?(?:incasso|afschrijving|machtiging)|sepa\W{0,3}incasso|incasso)`;
const EN_DEBIT = String.raw`(?:sepa\W{1,3})?(?:direct debit|auto-?pay|automatic (?:bank )?(?:debit|payment)|ach debit|sepa debit)`;
const DE_DEBIT = String.raw`(?:sepa\W{0,3})?(?:basis\W?|firmen\W?)?(?:lastschrift\w*|bankeinzug|einzugsermachtigung|abbuchung\w*)`;
const FR_DEBIT = String.raw`(?:prelevement(?:s)?(?:\s+(?:automatique|bancaire|sepa|mensuel)s?)*|debit direct)`;

/** Plain statements: somebody will take, takes or took the money. */
const STATEMENTS: readonly RegExp[] = [
  // Dutch.
  re(String.raw`\b(?:wordt|worden|zal|zullen|is|zijn|werd)\b.{0,110}\b(?:geincasseerd|geind)\b`),
  re(String.raw`\bautomatisch\s+(?:door\s+ons\s+)?(?:geincasseerd|geind)\b|\bgeincasseerd\s+(?:op|rond|omstreeks|per|van|via)\b`),
  re(String.raw`\b(?:wordt|worden|zal|zullen|is|zijn|werd)\b.{0,110}\b(?:afgeschreven|afgeboekt)\b`),
  re(String.raw`\bautomatisch\b.{0,40}\b(?:afgeschreven|afgeboekt)\b`),
  re(String.raw`\b(?:wij|we)\s+(?:\w+\s+){0,3}(?:incasseren|innen)\b|\b(?:incasseren|innen)\s+(?:wij|we)\b`),
  re(String.raw`\b(?:(?:wij|we)\s+(?:zullen|gaan)|(?:zullen|gaan)\s+(?:wij|we))\b.{0,100}\b(?:incasseren|innen|afschrijven)\b`),
  re(String.raw`\b(?:(?:wij|we)\s+schrijven|schrijven\s+(?:wij|we))\b.{0,100}\baf\b`),
  re(String.raw`\b(?:incasso|afschrijving)\s+(?:vindt|gebeurt|volgt|geschiedt|staat\s+gepland)\b`),
  // English.
  re(String.raw`\b(?:will|shall|is|are|has|have|was|were|be|being)\b.{0,70}\b(?:collected|debited|withdrawn|deducted|taken|drawn)\b.{0,90}\b(?:direct debit|automatic(?:ally)?|(?:your|the)\s+(?:\w+\s+){0,2}account|your\s+(?:\w+\s+){0,2}card|card on file|mandate|account ending)\b`),
  re(String.raw`\b(?:automatically|direct debit)\b.{0,70}\b(?:collected|debited|withdrawn|drawn|taken)\b`),
  re(String.raw`\b(?:will|shall|is|are|has|have|was|be|being)\b.{0,70}\bcharged\b.{0,70}\b(?:direct debit|your\s+(?:\w+\s+){0,2}(?:card|bank account|visa|mastercard)|card on file)\b`),
  re(String.raw`\bwe(?:'ll|\s+will|\s+shall|\s+are going to)?\s+(?:\w+\s+){0,2}(?:collect|debit|take|withdraw|charge|draw)\b.{0,100}\b(?:direct debit|your\s+(?:\w+\s+){0,2}(?:account|card)|card on file|automatically|mandate)\b`),
  re(String.raw`\bwe(?:'ll|\s+will|\s+shall)\s+(?:\w+\s+){0,2}(?:collect|debit)\s+(?:the|this|your)\s+(?:\w+\s+){0,2}(?:amount|payment|balance|total|sum|invoice|bill)\b`),
  re(String.raw`\b(?:amount|payment|balance|total|sum|invoice|bill)\b.{0,50}\b(?:will|shall|is to|to)\s+be\s+(?:\w+\s+)?(?:collected|debited)\b`),
  // German.
  re(String.raw`\b(?:wird|werden|wurde|wurden)\b.{0,130}\b(?:abgebucht|eingezogen|abbuchen|einziehen)\b`),
  re(String.raw`\b(?:wird|werden|wurde|wurden)\b.{0,50}\bkonto\b.{0,60}\b(?:belastet|abgezogen)\b|\bkonto\b.{0,60}\bwird\b.{0,60}\bbelastet\b`),
  re(String.raw`\b(?:(?:ziehen|buchen)\s+wir|wir\s+(?:ziehen|buchen))\b.{0,120}\b(?:ein|ab)\b`),
  re(String.raw`\b(?:abbuchung|einzug|lastschrift\w*)\s+(?:erfolgt|geschieht)\b`),
  // French.
  re(String.raw`\b(?:sera|seront|est|sont|ete)\b.{0,100}\b(?:preleve|debite)(?:e|s|es)?\b`),
  re(String.raw`\bprelevee?s?\s+(?:le|sur|automatiquement|a\s+partir)\b`),
  re(String.raw`\bnous\s+(?:\w+\s+){0,2}(?:preleverons|prelevons|debiterons|debitons)\b|\bnous\s+(?:allons\s+prelever|procederons\s+au\s+prelevement)\b`),
  re(String.raw`\bprelevement\b.{0,30}\b(?:sera\s+effectue|aura\s+lieu|interviendra)\b`),
];

/** The payment method, as the bill's own fact: a sentence that says it is paid that way. */
const METHODS: readonly RegExp[] = [
  re(String.raw`\b(?:wordt|worden|zal|zullen|geschiedt|verloopt|gebeurt|gaat|loopt|vindt|voldaan|betaald)\b.{0,90}\b(?:via|per|door middel van|middels|met|dmv|d\.m\.v\.)\s+(?:een\s+|de\s+|uw\s+)?${NL_DEBIT}\b`),
  re(String.raw`\bu\s+betaalt\b.{0,60}\b(?:via|per|met|door middel van)\s+(?:een\s+)?${NL_DEBIT}\b`),
  re(String.raw`\b(?:paid|paying|settled|payable|collected|taken|made|pay)\b.{0,40}\b(?:by|via|through)\s+(?:\w+\s+)?${EN_DEBIT}\b`),
  re(String.raw`\b(?:erfolgt|geschieht|bezahlt|beglichen|begleichen|zahlen)\b.{0,70}\b(?:per|via|durch|mittels|im)\s+(?:\w+\s+)?${DE_DEBIT}\b`),
  re(String.raw`\b(?:regle|reglee|paye|payee|effectue|reglement|paiement|acquitte|acquittee|payez|reglez)\b.{0,60}\bpar\s+${FR_DEBIT}\b`),
  // A label and its value.
  re(String.raw`(?:\b(?:betaal(?:wijze|methode|vorm|manier|condities?|voorwaarden?)|betalings(?:wijze|methode|condities?|voorwaarden?|termijn)|wijze van betaling)|^\W*betaling)\b\W{0,6}(?:(?:via|per|door middel van|middels|met|dmv|d\.m\.v\.)\s+)?(?:een\s+)?${NL_DEBIT}\b`),
  re(String.raw`(?:\b(?:payment\s+(?:method|terms?|type|mode|conditions?)|method of payment|terms\s+of\s+payment)|^\W*(?:payment|terms|settlement))\b\W{0,6}(?:(?:by|via|through)\s+)?(?:\w+\s+)?${EN_DEBIT}\b`),
  re(String.raw`(?:\b(?:zahlungs(?:art|weise|methode|bedingung(?:en)?|weg|form|ziel)|zahlart)|^\W*(?:zahlung|zahlbar|bezahlung))\b\W{0,6}(?:(?:per|via|durch|mittels|mit)\s+)?${DE_DEBIT}\b`),
  re(String.raw`(?:\b(?:mode|moyen|type|modalites?|conditions?)\s+de\s+(?:paiement|reglement)|^\W*(?:paiement|reglement))\b\W{0,6}(?:(?:par|via|en)\s+)?${FR_DEBIT}\b`),
  // The method alone on its line, as a table's cell reads.
  re(String.raw`^\W*(?:(?:via|per|by|durch|par)\s+)?(?:(?:sepa\W{0,3})?automatische\s+incasso|sepa\W{0,3}incasso|(?:sepa\W{1,3})?direct debit|sepa\W{0,3}(?:basis\W?)?lastschrift(?:verfahren)?|lastschrift(?:einzug|verfahren)?|bankeinzug|prelevement\s+(?:automatique|bancaire|sepa))\W*$`),
  // The day it is collected.
  re(String.raw`\b(?:${NL_DEBIT}|incassodatum|afschrijfdatum|datum\s+(?:van\s+)?(?:de\s+)?(?:incasso|afschrijving))\W{0,4}(?:op|rond|omstreeks|per|datum|d\.d\.)?\W{0,4}\d{1,4}[-./ ]`),
  re(String.raw`\bdirect debit\s+(?:collection\s+)?(?:date|due|on|scheduled for)\b\W{0,4}(?:on\s+)?\w`),
  re(String.raw`\b(?:${DE_DEBIT}\s+(?:am|zum)|abbuchungsdatum|einzugsdatum|lastschriftdatum|(?:einzug|abbuchung)\s+(?:am|zum))\W{0,4}\d`),
  re(String.raw`\b(?:date\s+(?:de|du)\s+prelevement|${FR_DEBIT}\s+(?:(?:prevu\s+)?le|au|du))\W{0,4}\d`),
  re(String.raw`\bauto-?pay\W{0,4}(?:is\s+)?(?:on|enabled|active|scheduled)\b|\b(?:enrolled|signed up)\s+(?:in|for)\s+auto-?pay\b|\bautomatic payment\b.{0,20}\b(?:scheduled|will be)\b`),
];

/** The reference of the mandate the company gave this supplier: a bill prints it because it collects on it. */
const MANDATES: readonly RegExp[] = [
  re(String.raw`\b(?:machtigings?(?:kenmerk|nummer|nr|id|referentie|code)|kenmerk\s+(?:van\s+)?(?:de\s+|uw\s+)?(?:machtiging|mandaat)|mandaat(?:kenmerk|nummer|nr|id|referentie))\b${VALUE}`),
  re(String.raw`\b(?:mandate\s+(?:reference|ref|id|number|no)|umr)\b\.?${VALUE}`),
  re(String.raw`\bmandats?\W?(?:referenz(?:nummer|nr)?|nummer|nr|id|ref)\b\.?${VALUE}`),
  re(String.raw`\b(?:reference\s+(?:unique\s+)?(?:de|du)\s+mandat(?:\s+sepa)?|numero\s+(?:de|du)\s+mandat)\b(?:\s*\(rum\))?${VALUE}|\brum\s{0,2}:\s{0,3}(?=[a-z0-9/._-]{0,30}\d)[a-z0-9][a-z0-9/._-]{5,}`),
];

/** Told in so many words that the reader has nothing to transfer: read before NEGATED, which would skip it. */
const NOTHING_TO_DO: readonly RegExp[] = [
  re(String.raw`\bhoeft\b.{0,40}\b(?:niet\s+zelf|zelf\s+niets?)\s+(?:over\s+te\s+maken|te\s+betalen|te\s+voldoen)\b`),
  re(String.raw`\b(?:do not|don't)\s+(?:pay|transfer)\b(?:\s+this(?:\s+\w+)?)?\s{0,2}[-:,;(].{0,60}\b(?:direct debit|collected|debited)\b`),
];

// --- what does not -------------------------------------------------------------------------------------------------

/** A condition on how the reader pays, before the words that would collect. */
const CONDITION = re([
  String.raw`\b(?:als|indien|wanneer|mocht|mits)\b.{0,50}\b(?:u|je|jij|uw|jouw|er|klant|incasso|machtiging)\b`,
  String.raw`\bbij\s+(?:een\s+)?(?:betaling\s+(?:via|per|met|door)|${NL_DEBIT}|machtiging)`, String.raw`\b(?:voor\s+)?klanten\s+(?:met|die)\b`, String.raw`^\W*(?:betaalt|heeft|hebt|kiest|maakt|wilt|geeft)\s+(?:u|je|jij)\b`,
  String.raw`\b(?:if|should|when|where|once|in case)\b.{0,50}\b(?:you|your|customers?|we\s+(?:have|hold)|direct debit|mandate|set up)\b`,
  String.raw`\b(?:for\s+)?(?:customers|clients|those|accounts)\s+(?:who|paying|on|with|that)\b`, String.raw`\b(?:for|with)\s+direct debit\b`, String.raw`\bdirect debit\s+(?:customers|payers|users)\b`,
  String.raw`\b(?:falls|sofern|wenn|sollten?|soweit)\b.{0,60}\b(?:sie|ihnen|ihr\w*|uns|mandat\w*|lastschrift\w*|einzug\w*|bankeinzug)\b`,
  String.raw`\bbei\s+(?:zahlung|teilnahme|erteil\w*|vorlieg\w*|${DE_DEBIT})`, String.raw`\b(?:fur\s+)?(?:kunden\s+(?:mit|die)|lastschriftkunden)\b`, String.raw`^\W*(?:haben|zahlen|nutzen|nehmen|wunschen)\s+sie\b`,
  String.raw`\b(?:si|lorsque)\b.{0,50}\b(?:vous|votre|prelevement|mandat)\b`, String.raw`\ben\s+cas\s+de\b`, String.raw`\b(?:pour\s+les\s+)?(?:clients|abonnes)\s+(?:en|au|qui|ayant)\b`,
].join("|"));
/** A choice offered, before or inside the words that would collect. "May" beside a number is the month. */
const CHOICE = re([
  String.raw`\b(?:kunt|kun|kan|kunnen|mogelijk|wilt|wil|liever|kies|kiezen|overstappen|stap\s+over|instellen|machtig\s+ons|laten)\b`,
  String.raw`\b(?:can|could|might|would|possible|optional|prefer|choose|switch|set\s+up|sign\s+up|like\s+to|why\s+not|alternatively|either|also\s+(?:pay|by|via)|we\s+accept|instead)\b`,
  String.raw`(?<!\d\s?|\d(?:st|nd|rd|th)\s|(?:of|in)\s)\bmay\b(?!\s?\d)`,
  String.raw`\b(?:konnen|konnten|kann|moglich|mochten|gerne|wahlen|umstellen|alternativ|erteilen\s+sie|nutzen\s+sie|auch\s+per)\b`,
  String.raw`\b(?:pouvez|pourrez|possible|possibilite|souhaitez|optez|choisissez|choisir|preferez|adherez|passez\s+au|pensez\s+au|egalement)\b`,
].join("|"));
/** After a method: another method beside it, or that it is only possible. */
const CHOICE_AFTER = re(String.raw`^\W{0,3}(?:of|or|oder|ou)\b|^\s?[/,]\s?(?:bank|ideal|overboeking|overschrijving|transfer|card|cash|cheque|paypal|uberweisung|rechnung|virement|carte|creditcard)|^.{0,30}\b(?:mogelijk|possible|available|accepted|welcome|moglich|willkommen|aanvragen|disponible)\b|^.{0,40}\?\s*$`);
const NEGATED = re(String.raw`\b(?:niet|geen|zonder|not|no|never|without|cannot|nicht|kein\w{0,2}|ohne|pas|aucun\w?|sans|plus\s+de)\b|n't\b`);
/** A collection that did not go through: the bill is still to be paid. */
const FAILED = re(String.raw`\b(?:mislukt|gestorneerd|teruggeboekt|niet\s+gelukt|failed|unsuccessful|declined|bounced|was\s+returned|were\s+returned|fehlgeschlagen|zuruckgegeben|zuruckgebucht|rucklastschrift|rejete|echoue|impaye)\w*\b`);
/** Dutch debt collection, and depreciation, in the same words. */
const OTHER_SENSE = re(String.raw`\b(?:incassobureau|(?:buitengerechtelijke\s+)?incassokosten|ter\s+incasso|incassoprocedure|incassotraject|incassomaatregel\w*|gerechtelijk\w*|deurwaarder\w*|uit\s+handen|debt\s+collect\w*|collection\s+agency|inkasso\w*|afschrijvingstermijn)\b`);
/** A fee or a discount for paying that way: a line of the bill, no statement of how this one is paid. */
const PRICED = re(String.raw`\b(?:fee|discount|surcharge|korting|kosten|\w*kosten|toeslag|gebuhr\w*|rabatt|skonto|nachlass|frais|remise|escompte|credit|voucher)\b`);
/** What a statement in these words must also name, so goods collected, samples taken and discounts taken off do not hold. */
const MONEY = re(String.raw`\b(?:rekening\w*|bankrekening|iban|incasso|automatisch|automatic(?:ally)?|direct debit|debited|debit|mandate|mandat\w*|machtiging|account|card|konto|kontos|lastschrift\w*|bankeinzug|kreditkarte|compte|carte|bancaire|sepa|automatique(?:ment)?|\w*bedrag|factuur|nota|termijn|premie|saldo|totaal|amount|payment|invoice|balance|total|sum|bill|\w*betrag|\w*rechnung|summe|beitrag|pramie|montant|facture|somme|mensualite|prime|total|solde|[a-z]{2}\d{2}\w{4,})\b|[€$£]|\beur\b`);
const GOODS = re(String.raw`\b(?:goods|parcels?|pallets?|couriers?|warehouse|depot|samples?|echantillons?|discount|skonto|rabatt|korting|remise|prelevement\s+sanguin|waste|containers?)\b`);
/** Words that name an account or a debit outright: with these, a word of GOODS in the same sentence changes nothing. */
const DEBITED = re(String.raw`\b(?:rekening|bankrekening|incasso|automatisch|geincasseerd|direct debit|debited|account|konto|lastschrift\w*|eingezogen|abgebucht|compte|preleve)\b`);
/** A denial that sits right before what was found ("niet automatisch geincasseerd", "geen automatische incasso"). */
const DENIED = re(String.raw`\b(?:niet|geen|zonder|not|no|never|without|nicht|kein\w{0,2}|ohne|pas\s+de|sans|aucun)\s+(?:\w+\s+)?$`);

/** A sentence that answers the question or the condition before it ("Heeft u een machtiging gegeven? Dan wordt ..."). */
const ANSWER = re(String.raw`^\W*(?:dan|in\s+dat\s+geval|then|in\s+that\s+case|if\s+so|dann|in\s+diesem\s+fall(?:e)?|so\s+(?:wird|ziehen|buchen)|alors|dans\s+ce\s+cas)\b`);

const MAX_SENTENCE = 700;

/** Whether `text` (one folded sentence) says the supplier collects. `after`: the sentence before it asked or set a condition. */
function collects(s: string, after: boolean): boolean {
  if (after && ANSWER.test(s)) return false;
  if (/\?\s*$/.test(s) || FAILED.test(s) || OTHER_SENSE.test(s)) return false;
  if (NOTHING_TO_DO.some((x) => x.test(s)) && !CONDITION.test(s)) return true;
  for (const [list, kind] of [[STATEMENTS, "statement"], [METHODS, "method"], [MANDATES, "mandate"]] as const) {
    for (const x of list) {
      const m = x.exec(s);
      if (!m) continue;
      const upTo = s.slice(0, m.index + m[0].length), before = s.slice(Math.max(0, m.index - 30), m.index), rest = s.slice(m.index + m[0].length);
      if (kind === "mandate") { if (!CONDITION.test(upTo)) return true; continue; }
      if (CONDITION.test(upTo) || CHOICE.test(upTo) || NEGATED.test(m[0]) || DENIED.test(before)) continue;
      if (kind === "statement") { if (MONEY.test(s) && (!GOODS.test(s) || DEBITED.test(s))) return true; continue; }
      if (CHOICE_AFTER.test(rest) || PRICED.test(before + m[0] + rest.slice(0, 14))) continue;
      return true;
    }
  }
  return false;
}

/** A full stop that ends no sentence: a day ("5. Januar"), or a short form ("ca.", "nr.", "z.B."). */
const SENTENCE_END = /(?<=[!?;]|(?<!\b\d{1,2}|\b(?:ca|nr|no|st|approx|bzw|inkl|incl|excl|evt|d\.d|m\.b\.t|i\.v\.m|d\.m\.v|z\.b|u\.a|ref|tel|art|env|resp|jan|feb|mrt|apr|aug|sept?|okt|oct|nov|dec|dez|janv|avr|juil|dr|mr|mrs|b\.v|n\.v|ltd|inc))\.)\s+/;

/**
 * The first line of the text that says the supplier collects the money itself, trimmed; or null. A sentence that runs
 * over several lines is read as one, so a condition on the line above counts.
 */
export function directDebitClaim(text: string): string | null {
  const lines = text.split("\n").map((raw) => ({ raw: raw.trim(), s: fold(raw).replace(/\s+/g, " ").trim() }));
  let after = false;
  for (let i = 0; i < lines.length;) {
    // One paragraph: lines that run on into the next, at most eight.
    const from = i;
    let run = lines[i]!.s;
    i++;
    while (i < lines.length && i - from < 8 && run.length < MAX_SENTENCE) {
      const prev = lines[i - 1]!.s, next = lines[i]!.s;
      if (!prev || !next || /[.!?;:]$/.test(prev)) break;
      const wraps = /^[a-z(]/.test(next) && /^\p{Ll}|^\(/u.test(fewMarks(lines[i]!.raw).normalize("NFKC")) || (prev.length >= 45 && !/^[a-z][\w .-]{0,30}:/.test(next));
      if (!wraps) break;
      run = /[a-z]-$/.test(prev) && /^[a-z]/.test(next) ? run.slice(0, -1) + next : `${run} ${next}`;
      i++;
    }
    if (!run) continue;
    for (const whole of run.split(SENTENCE_END)) {
      // A text layer without line ends reads as one long sentence: read in overlapping pieces, so the work stays linear.
      for (let at = 0; at === 0 || at < whole.length - 200; at += MAX_SENTENCE - 200) {
        const s = whole.slice(at, at + MAX_SENTENCE);
        if (collects(s, after)) {
          // The line of the paragraph that carries the words best: the one that says it by itself, else the first.
          const own = lines.slice(from, i).find((l) => collects(l.s, after)) ?? lines[from]!;
          return own.raw.slice(0, 200);
        }
      }
      after = /\?\s*$/.test(whole) || CONDITION.test(whole);
    }
  }
  return null;
}

/** The payment means codes of an e-invoice's XML: UBL's PaymentMeansCode, CII's TypeCode under its payment means. */
function* meansCodes(xml: string): Generator<string> {
  for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]{0,20}:)?PaymentMeansCode(?:\s[^>]{0,300})?>\s{0,20}(\d{1,3})\s{0,20}</g)) yield m[1]!;
  for (const part of xml.split(/<(?:[A-Za-z_][\w.-]{0,20}:)?SpecifiedTradeSettlementPaymentMeans\b[^>]{0,200}>/).slice(1)) {
    const code = /<(?:[A-Za-z_][\w.-]{0,20}:)?TypeCode\b[^>]{0,200}>\s{0,20}(\d{1,3})\s{0,20}</.exec(part.slice(0, 4000))?.[1];
    if (code) yield code;
  }
}

/**
 * What an e-invoice's payment means say about a collection (UBL, or CII: XRechnung, ZUGFeRD), or null. A plain scan for
 * the code: the XML is not read as an invoice here, so nothing in it can release, change or pay anything.
 */
export function einvoiceDebit(xml: string): string | null {
  for (const code of meansCodes(xml)) { const says = debitCode(code); if (says) return says; }
  return null;
}

/** An XML file's encoding from its first bytes: UTF-16 by its mark or by "<" in two bytes, else UTF-8 (what XML is without a mark). */
const encodingOf = (b: Uint8Array): string => ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0x3c && b[1] === 0) ? "utf-16le" : (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0 && b[1] === 0x3c) ? "utf-16be" : "utf-8");

/** The same for the files of one mail: suppliers send the e-invoice beside the PDF, and the PDF is what Purser files. */
export function attachedDebit(files: readonly { bytes: Uint8Array }[]): string | null {
  for (const f of files) {
    const decoder = new TextDecoder(encodingOf(f.bytes));
    // \s holds the byte order mark (U+FEFF) too: naming it beside \s took twice as long for every mark.
    if (!/^\s*</.test(decoder.decode(f.bytes.subarray(0, 64)))) continue;
    const says = einvoiceDebit(decoder.decode(f.bytes));
    if (says) return says;
  }
  return null;
}
