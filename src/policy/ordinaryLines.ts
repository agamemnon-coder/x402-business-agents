// The sentences nearly every bill ends with, whole (29 Dec 2026: a pilot's plainest bill, "Graag betalen binnen 14 dagen op <IBAN> t.n.v.
// <the supplier>", carried a sentence the checks did not understand, and so did most real bills). ./paymentTalk.ts takes phrases out of a line
// and reads what is left; here a line passes only when all of it, from its first word to its last, is made of the settled parts below. One word
// more, another firm's name, "new" before an account, a "not": it is no ordinary line, and it is read as before.
//
// What may stand in a gap is a number of days, a date, an account number, a reference with a figure in it, a phone number: never a word of the
// document's own. The names on file and the supplier's are taken out before (./paymentTalk.ts); an account number is compared with the one that
// is read by the account checks (src/ap/checkerCore.ts), here as anywhere. Folded text: lower case, no accents. Pure.
import { ibanValid } from "../lib/iban.js";

const MONTH = "(?:jan(?:uari|uary|uar|vier)?|feb(?:ruari|ruary|ruar)?|fevrier|fevr|maart|mrt|march|mar|marz|maerz|mars|apr(?:il)?|avril|mei|may|mai|juni?|june|juin|juli?|july|juillet|aug(?:ustus|ust)?|aout|sep(?:t|tember|tembre)?|o[ck]t(?:ober|obre)?|nov(?:ember|embre)?|de[cz](?:ember|embre)?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|gennaio|febbraio|aprile|maggio|giugno|luglio|settembre|ottobre|novembre|dicembre)";
const DATE = `(?:\\d{1,2}[-./ ]\\d{1,2}[-./ ]\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:\\.|st|nd|rd|th|er)? (?:de )?${MONTH}\\.?(?: (?:de )?\\d{4})?|${MONTH} \\d{1,2},? \\d{4})`;
const IBAN = /(?:iban:? ?)?([a-z]{2}\d{2}(?:[a-z0-9]{11,30}|(?: [a-z0-9]{1,4}){3,8}))(?![\p{L}\p{Nd}])/uy;
const BIC = "(?:bic|swift|bic/swift)(?: code)?:? ?[a-z]{4}(?:nl|de|be|fr|gb|at|ie|es|it|lu|pl|dk|se|fi|pt|ch)[a-z0-9]{2}(?:[a-z0-9]{3})?(?![a-z0-9])";
const REF = "(?=[a-z./-]{0,12}\\d)[a-z0-9][a-z0-9./-]{0,30}";
const DAYS = "\\d{1,3}";
const PHONE = "[+(]?\\d[\\d ()/-]{6,18}\\d";

const PARTS: readonly string[] = [
  // An account (its check digits must be right: accountAt), its bank code, whose it is (the name itself is gone already).
  BIC, "t\\.? ?n\\.? ?v\\.?|ten name van|in the name of|in favou?r of|auf den namen|zugunsten(?: von)?|au nom de|a nombre de|intestato a",
  // Dutch: asking for payment.
  "graag|gelieve|(?:wij|we) verzoeken u(?: (?:vriendelijk|beleefd))?(?: om)?|u (?:kunt|wordt verzocht)|wilt u|betaling graag",
  "(?:het|dit)(?: (?:totale|totaal|verschuldigde|openstaande))? (?:bedrag|factuurbedrag|totaalbedrag)|deze factuur|de factuur",
  `(?:uiterlijk )?binnen ${DAYS} (?:werk)?dagen(?: na (?:de )?(?:factuurdatum|dagtekening|ontvangst(?: van deze factuur)?))?|(?:uiterlijk(?: op| voor)?|voor(?: of op)?) ${DATE}`,
  "(?:te )?betalen|(?:te )?voldoen|over te maken|overmaken|over te schrijven|overschrijven|betaling|te betalen",
  "(?:op|naar)(?: (?:ons|onze|het|de|bovenstaande?|onderstaande?|bovengenoemde?|genoemde?|bovenvermelde?))?(?: (?:bank)?rekening(?:nummer)?)?(?: iban)?",
  `(?:onder|met) vermelding van(?: (?:het|ons|uw|de))?(?: (?:factuurnummer|factuur|klantnummer|debiteurnummer|betalingskenmerk|kenmerk))?(?: en(?: (?:het|uw))? (?:factuurnummer|klantnummer|debiteurnummer))?(?: ${REF})?`,
  // Dutch: what else stands below the total.
  "(?:hartelijk )?(?:bedankt|dank)(?: u(?: wel)?)? voor (?:de|uw|het)(?: (?:in ons gestelde|prettige))? (?:opdracht|bestelling|vertrouwen|samenwerking|aankoop)(?: in ons bedrijf)?",
  "op al(?: onze|le) (?:diensten|leveringen|werkzaamheden|overeenkomsten|aanbiedingen|offertes)(?:(?:,| en)(?: onze)? (?:diensten|leveringen|werkzaamheden|overeenkomsten|aanbiedingen|offertes)){0,3} zijn (?:onze|de) (?:algemene |leverings)?voorwaarden van toepassing|onze algemene voorwaarden zijn van toepassing",
  "(?:deze zijn )?gedeponeerd bij de (?:kamer van koophandel|kvk)(?: te \\p{L}{3,20})?(?: onder (?:nummer|nr\\.?) \\d{4,10})?",
  "(?:heeft|hebt) u (?:nog )?vragen(?: over deze factuur)?|(?:voor|bij) vragen(?: over deze factuur)?(?: kunt u)?|neem(?:t u)?(?: dan)?(?: gerust)? contact(?: met ons)? op|contact(?: met ons)? opnemen|bel ons(?: gerust)?",
  `(?:via|op|met)(?: (?:telefoonnummer|nummer))? ${PHONE}`,
  "bij (?:te late|niet tijdige) betaling (?:zijn wij genoodzaakt|berekenen wij|brengen wij|is)(?: u)?(?: de)? wettelijke (?:handels)?rente(?: en(?: incasso)?kosten)?(?: (?:in rekening(?: te brengen)?|verschuldigd))?",
  "btw verlegd(?: naar (?:de )?(?:afnemer|u))?|vrijgesteld van btw(?: op grond van (?:de kleineondernemersregeling|artikel 25 wet ob))?|kleineondernemersregeling(?: van toepassing)?",
  `(?:reclames|klachten)(?: (?:over deze factuur|dienen))?(?: schriftelijk)? binnen ${DAYS} dagen(?: na (?:factuurdatum|levering|ontvangst))?(?: te worden gemeld)?`,
  // English.
  "please|kindly", "(?:pay|transfer|remit|send)(?: (?:the|this))?(?: (?:total|full|outstanding|invoice))?(?: (?:amount|balance|invoice|payment))?(?: due)?|payment(?: is)?(?: due)?|payable",
  `within ${DAYS} (?:working |business |calendar )?days(?: (?:of|from|after)(?: the)?(?: (?:invoice date|date of(?: the| this)? invoice|receipt))?)?|(?:by|before|no later than|on or before) ${DATE}`,
  "(?:in)?to(?: (?:our|the))?(?: (?:above|following))?(?: bank)?(?: account)?(?: number)?(?: below| above)?", `quoting(?: (?:the|our|your))?(?: invoice)?(?: (?:number|no\\.?|reference))?(?: ${REF})?`,
  "late payments? (?:may|will) be (?:subject to|charged)(?: statutory)? interest|we (?:may|reserve the right to) charge (?:statutory )?interest on (?:late|overdue) (?:payments?|invoices?)",
  "our (?:general )?terms and conditions (?:apply|are applicable)(?: to (?:all )?(?:our |this )?(?:services|deliveries|invoice|supplies|orders?))?",
  // German.
  `bitte|(?:uberweisen|begleichen|zahlen) sie(?: bitte)?(?: (?:den|die|diese))?(?: (?:betrag|rechnungsbetrag|gesamtbetrag|rechnung))?|(?:zahlbar|zahlung|fallig)(?: (?:bitte|ist))?`,
  `innerhalb(?: von)? ${DAYS} (?:werk)?tagen(?: (?:nach|ab) (?:rechnungsdatum|erhalt(?: der rechnung)?|rechnungserhalt))?|bis(?: zum| spatestens(?: zum)?)? ${DATE}|(?:rein netto|ohne abzug|netto)`,
  "auf(?: (?:das|unser))?(?: (?:unten|oben) (?:angegebene|genannte))?(?: (?:folgende|untenstehende|nachstehende))? konto", "zu (?:uberweisen|begleichen|zahlen)",
  `(?:geben sie )?(?:bei|unter)(?: der)?(?: angabe| zahlung| uberweisung)(?: (?:der|die|ihre|ihrer))? (?:rechnungsnummer|kundennummer)(?: an)?(?: ${REF})?`,
  "wir (?:bedanken uns|danken ihnen) fur (?:ihren|den) auftrag|(?:es gelten|gemass) unsere[rn]? (?:allgemeinen geschaftsbedingungen|agb)(?: gelten)?",
  // French, Spanish, Italian.
  `merci de (?:regler|payer|proceder au paiement)(?: (?:cette facture|le montant))?|sous ${DAYS} jours(?: (?:a compter de |apres )?(?:la )?(?:date de facture|reception))?|avant le ${DATE}|par virement(?: bancaire)?|sur (?:le|notre) compte(?: bancaire)?(?: ci-dessous)?`,
  "en cas de retard de paiement,? une indemnite forfaitaire(?: pour frais de recouvrement)? de 40(?:[.,]00)? ?(?:€|euros?|eur) (?:est|sera) (?:due|exigible|appliquee)|nos conditions generales de vente (?:s'appliquent|sont applicables)|pas d'escompte pour (?:paiement|reglement) anticipe",
  `(?:rogamos|por favor)(?: (?:realicen|realice|efectue) el pago)?|en un plazo de ${DAYS} dias|antes del ${DATE}|en la(?: siguiente)? cuenta(?: bancaria)?`,
  `si prega di (?:effettuare il pagamento|pagare)|entro ${DAYS} giorni(?: (?:dalla )?data fattura)?|entro il ${DATE}|sul(?: seguente)? conto(?: corrente)?(?: bancario)?`,
];

/** How much of the line from here is one account number, by its country's length and check digits (../lib/iban.ts); 0 when it is none. A word among its groups makes it none. */
function accountAt(folded: string, at: number): number {
  IBAN.lastIndex = at; const m = IBAN.exec(folded); if (!m) return 0;
  const lead = m[0].length - m[1]!.length;
  for (let x = m[1]!; x.length >= 15; x = x.replace(/ ?[^ ]+$/, "")) { if (ibanValid(x.toUpperCase())) return lead + x.length; if (!x.includes(" ")) return 0; }
  return 0;
}

let parts: RegExp[] | undefined;
const LONGEST = 320, BETWEEN = /[\s,.;:!?()\u2013-]*/uy;

/** Whether all of a folded line is ordinary; false for one with no part of these in it, and for one too long to be a line. Each part is taken at its longest, never tried again: a line costs its length. */
export function isOrdinaryLine(folded: string): boolean {
  parts ??= PARTS.map((p) => new RegExp(`(?:${p})(?![\\p{L}\\p{Nd}])`, "uy"));
  if (folded.length > LONGEST) return false;
  let at = 0, some = false;
  const skip = () => { BETWEEN.lastIndex = at; at += BETWEEN.exec(folded)?.[0].length ?? 0; };
  for (skip(); at < folded.length; skip()) {
    let far = 0;
    for (const p of parts) { p.lastIndex = at; const m = p.exec(folded); if (m && m[0].length > far) far = m[0].length; }
    far = Math.max(far, accountAt(folded, at));
    if (!far) return false;
    at += far; some = true;
  }
  return some;
}
