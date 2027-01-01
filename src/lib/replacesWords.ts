// Whether a bill, or the mail it came in, says that it corrects or takes the place of another one, or that another one is
// cancelled (1 Jan 2027, src/engine/selfPay.ts). The other one may be paid already, for another amount, and then the whole of this one is
// not what is owed. Found while the twelve attacks of the Outlook record were tried (scripts/outlook-mails.ts), and made wider the
// same day by the strict reader: such a bill has its own number and its own amount, so no check of a copy sees it.
//
// The same day again, the reader's second list: that the other bill "was wrong", that this is "the correct invoice", that the other
// one is credited or not to be paid. What a supplier prints on every bill ("if the invoice is incorrect, tell us within 8 days")
// is a condition, or is about this very bill, and says none of it.
//
// It is only asked before code pays a bill that nobody pressed Pay for, and only to say no: a person who reads the bill reads these
// words too. So a doubt costs a press and no money. But a bill that only names an older one ("see also BTX-1", "after BTX-1")
// says nothing of the kind, and neither does a line about a replaced pump: the words have to stand right before "invoice" or a
// bill's number, with nothing in between but words such as "our previous", or the other way round within one sentence.
//
// English, Dutch, German, French, Spanish, Italian and Polish. Not every way to say it. No number, name or amount is kept.
//
// The text is a stranger's and may be long, so it is gone through once, word by word, and no pattern runs over more than a word:
// patterns that did hung on a text made for it.

import { fewMarks, writtenOut } from "./marks.js";

const words = (s: string): ReadonlySet<string> => new Set(s.trim().split(/\s+/));
/** Phrases by their first word, each as its words. */
const phrases = (s: string): ReadonlyMap<string, readonly (readonly string[])[]> => {
  const m = new Map<string, string[][]>();
  for (const p of s.split("|").map((x) => x.trim().split(/\s+/)).filter((x) => x[0])) m.set(p[0]!, [...(m.get(p[0]!) ?? []), p]);
  return m;
};
const BILL = words("invoice invoices e-invoice einvoice bill bills factuur facturen verkoopfactuur nota nota's rechnung rechnungen facture factures factura facturas fattura fatture faktura faktury fakture fakturze faktur");
/** Of bills in general: "errors in invoices" is about none. */
const MANY = words("invoices bills facturen nota's rechnungen factures facturas fatture faktur");
/** What may stand between the words and the bill they are about. "This" is not among them: "ignore this invoice if you have paid" is about the bill itself. */
const BETWEEN = words(`the our your any a an all previous previously prior earlier older old original initial first former last wrong incorrect erroneous faulty issued sent unpaid paid number no nr num ref dated of for to on and supersedes replaces
  de het een onze ons uw je jullie alle vorige eerdere eerder oude oorspronkelijke originele eerste foutieve verkeerde onjuiste verzonden verstuurde gestuurde nummer van voor op met en vervangt
  der die das den dem des unsere unserer unseren unserem ihre ihrer ihren eine einer einen vorherige vorherigen vorige vorigen fruhere fruheren alte alten ursprungliche ursprunglichen erste ersten falsche falschen fehlerhafte fehlerhaften bisherige bisherigen von zu zur zum fur und ersetzt
  l' la le les un une notre votre nos precedente precedentes ancienne anciennes originale initiale erronee erronees numero du d' et remplace
  el los las una nuestra su anterior anteriores previa original emitida erronea y del sustituye il lo gli nostra vostra originaria errata emessa della dell' dello all' alla e sostituisce
  nasza naszej nasze poprzednia poprzedniej poprzednie wczesniejsza wczesniejszej bledna blednej do z i zastepuje`);
const VERB = phrases(`replaces|replace|replacing|replaced|credit|credits|crediting|credited|supersedes|supersede|supercedes|superseding|corrects|correcting|amends|amending|revises|rectifies|rectifying|cancels|cancelling|canceling|voids|annuls|substitutes|substitute for|in place of|in lieu of|instead of|in replacement of|in replacement for|rebill|rebill of|credit note for|credit note to|credit note on|creditnota voor|creditnota op|creditnota bij|creditfactuur voor|note de credit sur|note de credit pour|nota de credito de|nota di credito per|nota di credito su
  |vervangt|vervangen|vervangende|vervanging van|in plaats van|corrigeert|verbetert|wijzigt|annuleert|crediteert|crediteren|gecrediteerd|crediteert en vervangt
  |ersetzt|ersetzen|ersatz fur|anstelle|an stelle|anstatt|statt|korrigiert|berichtigt|storniert|stornieren|annulliert
  |remplace|creditons|remplacent|remplacant|en remplacement de|en remplacement du|corrige|rectifie|annule|au lieu de|a la place de
  |sustituye|sustituyen|abonamos|reemplaza|rectifica|anula|en lugar de|en sustitucion de
  |sostituisce|sostituiscono|storniamo|accreditiamo|corregge|rettifica|annulla|in sostituzione di|in sostituzione della|al posto di|al posto della|zastepuje|koryguje|anuluje|zamiast`);
const NOT = words("not never don't doesn't didn't won't niet geen nooit nicht kein keine nie ne no non pas");
/** Before "invoice": that this is another one than was sent. "Corrected: BTX-3" says it of a number too. */
const KIND = phrases(`corrected|correction|correcting|corrective|revised|amended|replacement|rectified|rectifying|reissued|re-issued|updated|gecorrigeerd|gecorrigeerde|verbeterde|herziene|aangepaste|gewijzigde|vervangende|bijgewerkte
  |korrigierte|korrigiert|berichtigte|berichtigt|geanderte|uberarbeitete|aktualisierte|neu ausgestellte|corrigee|rectifiee|corregida|rectificada|corretta|rettificata|skorygowana|poprawiona`);
/** That this is the right one, so another was not. Not before "invoice number": a supplier asks for that on every bill. */
const RIGHT = words("correct right proper juiste correcte goede definitieve richtige korrekte endgultige bonne correcte exacte definitive correcta definitiva giusta corretta prawidlowa poprawna wlasciwa");
const KIND_AFTER = words(`correction corrected revised amended updated gecorrigeerd herzien aangepast gewijzigd verbeterd korrigiert berichtigt geandert rectificative corrigee rectifiee remplacante correcte exacte definitive rectificativa corregida rectificada correcta sustitutiva rettificativa rettificata
  sostitutiva corretta giusta corrigida korygujaca korygujacej korygujacy skorygowana poprawiona`);
const ACT = words(`credit creditering gutschrift gutschreibung avoir abono storno correction corrections amendment amendments replacement replacements cancellation revision reissue re-issue correctie correcties wijziging vervanging annulering herziening korrektur berichtigung anderung stornierung stornorechnung ersatz
  rectification annulation remplacement modification correccion rectificacion anulacion sustitucion correzione rettifica annullamento sostituzione korekta anulowanie`);
const TO = words("to of for on op van bij voor zu zur zum der fur von a de du d' di do della dell' al alla all' la");
const NEWER = words("new newer revised updated corrected amended latest nieuwe nieuwere herziene aangepaste gecorrigeerde verbeterde neue neuere korrigierte uberarbeitete aktualisierte nouvelle nueva nuova nowa poprawiona");
const VERSION = words("version versie fassung ausfertigung versione wersja"), VERSION_IS = words("corrigee revisee corregida revisada corretta aggiornata");
/** Over, of a bill that was named just before in the same sentence. */
const OVER = phrases(`cancelled|canceled|voided|void|withdrawn|revoked|superseded|is replaced|was replaced|been replaced|hereby replaced|annulled|credited|no longer valid|no longer applicable|no longer due|no longer payable|te vervallen|vervalt|vervallen|geannuleerd|ingetrokken|ongeldig|niet meer geldig|niet langer geldig|is vervangen|wordt vervangen|werd vervangen|hiermee vervangen|hierbij vervangen|gecrediteerd
  |storniert|annulliert|gutgeschrieben|ungultig|hinfallig|gegenstandslos|ersetzt|zuruckgezogen|nicht mehr gultig|annulee|annulees|creditee|nulle|caduque|remplacee|remplacees|plus valable|abonada|anulada|anuladas|cancelada|canceladas|sustituida|sustituidas|sin efecto
  |stornata|accreditata|annullata|annullate|sostituita|sostituite|non e piu valida|non piu valida|anulowana|anulowane|niewazna|zastapiona`);
/** "BTX-1 was replaced by BTX-2", and not "old battery replaced by new one". */
const BY = phrases("replaced by|vervangen door|ersetzt durch|remplacee par|sustituida por|sostituita da|zastapiona przez");
/** What came with the mail: "replaced by attached". */
const ATTACHED = words("attached enclosed bijgevoegde bijgevoegd bijgaande bijlage beigefugte beigefugten beiliegende beiliegenden anbei ci-joint ci-jointe jointe adjunta adjunto allegata allegato zalaczona zalaczonej");
/** Before bills in the plural: certain ones, as in "all invoices of October", and not bills in general. */
const THOSE = words("all our the these previous earlier alle onze de vorige eerdere unsere die vorherigen fruheren toutes nos les precedentes todas las nuestras anteriores tutte le nostre precedenti wszystkie nasze poprzednie");
/** That a bill named in the sentence was not right, or is not to be paid. Only where the sentence makes no condition and is not about this very bill. */
const WRONG = phrases(`wrong|incorrect|erroneous|mistaken|mistake|mistakes|error|errors|faulty|not be paid|not to be paid|need not be paid|should not have been sent|incorrectly|wrongly|erroneously|mistakenly|not correct|not right|not valid|invalid|but this
  |onjuist|onjuiste|fout|fouten|foutief|foutieve|verkeerd|verkeerde|vergissing|per abuis|abusievelijk|ten onrechte|weggooien|klopt niet|klopte niet|niet correct|niet juist|niet te betalen|niet betalen|niet betaald te worden|maar deze
  |falsch|falsche|fehlerhaft|fehler|unrichtig|irrtum|irrtumlich|versehentlich|stimmt nicht|stimmte nicht|nicht korrekt|nicht richtig|nicht bezahlen|nicht zu bezahlen|nicht zahlen|sondern diese
  |erronee|erreur|erreurs|incorrecte|fausse|inexacte|pas correcte|pas payer|mais celle-ci|incorrecta|erronea|errores|equivocada|mal|no pagar|no pague|sino esta
  |errata|errore|errori|sbagliata|scorretta|non corretta|non pagare|ma questa|bledna|blad|bledy|pomylka|nieprawidlowa|niepoprawna|nie placic|tylko te`);
const FAULT = words("error errors mistake mistakes fout fouten vergissing fehler irrtum erreur erreurs errores errore errori blad bledy pomylka");
const WITHIN = words("in on with op met bij bei auf mit sur dans avec en con nel nella nell' sulla su w na");
/** The bill that was meant, without a number: "the previous one". */
const OTHER_ONE = phrases("previous one|earlier one|last one|first one|old one|other one|previous version|vorige|eerdere|vorherige|fruhere|precedente|anterior|poprzednia");
const IGNORE = phrases(`ignore|disregard|discard|destroy|throw away|delete|weggooien|do not pay|don't pay|never pay|niet betalen|negeer|vernietig|beschouw|betaal niet|nicht bezahlen|nicht zahlen|ignorieren sie|ignorieren|vernichten sie|ne pas tenir compte de|ne pas payer|ne payez pas|ne tenez pas compte de|ignorez|ignorar|no pague|no pagar|ignorate|ignorare|non pagare|non pagate|non paghi|nie placic|nie prosimy placic|zignorowac`);
/** That this one is meant and another was not. Not "use this invoice number". */
const THIS_ONE = phrases(`use this one|pay this one|use this invoice|use this bill|use the attached invoice|this one instead|this invoice instead|this bill instead|only this invoice|gebruik deze factuur|gebruik deze nota|gebruik deze versie|deze factuur in plaats|alleen deze factuur
  |verwenden sie diese rechnung|nutzen sie diese rechnung|nur diese rechnung|utiliser celle-ci|utilisez celle-ci|utilisez cette facture|payer celle-ci|seulement cette facture|use esta factura|utilice esta factura|solo esta factura|usate questa fattura|usi questa fattura|solo questa fattura|tylko te fakture`);
/** "Pay this one and not BTX-1". "No" is not among them: "invoice no BTX-1". */
const AND_NOT = words("not niet nicht pas non nie"), AND_NO = phrases("y no|pero no|e non|a nie|and not|en niet|und nicht|et pas|et non");
const PAY = words("pay paying betaal betalen zahlen zahle bezahlen bezahle payer payez pagar pague pagare pagate paghi placic zaplacic");
/** Right before a bill: it is this very one, or any. */
const THIS = words("this deze dit diese dieser diesem dies cette ce esta este questa questo ta te tej"), ANY = words("a an any all een alle eine einer einen une un una uno each every elke iedere jede chaque cada ogni");
const IF = words("if should when whenever unless case whether indien als mocht wanneer tenzij wenn falls sollte sollten si quand lorsque cuando caso se qualora quando jesli jezeli gdy gdyby klopt");
const NUMBER_WORD = words("number numbers nummer nummers numero numeros no nr num date datum data amount bedrag address adres reference");
const COMPOUND = ["correctiefactuur", "correctienota", "vervangingsfactuur", "vervangfactuur", "korrekturrechnung", "rechnungskorrektur", "rechnungsberichtigung", "ersatzrechnung", "stornorechnung"];
/** Abbreviations whose stop ends no sentence. */
const SHORT = words("no nr num ref n inv fact rech");

interface Word { w: string; /** A sentence ends with it. */ ends: boolean; /** The word for a bill, a bill's number, or a bare count that can be one. */ bill: "word" | "number" | "count" | null }
/** A bill's number: letters with digits, or five digits and more. Three or four digits can be a count ("1200 filters"); a year, a day and "4 tyres" are none, and neither is an amount. */
function numberIn(w: string): "number" | "count" | null {
  if (w.length > 40 || !/^#?[a-z0-9][a-z0-9._/-]*$/.test(w) || !/\d/.test(w)) return null;
  if (/[a-z]/.test(w)) return w.length > 2 ? "number" : null;
  if (/^(?:19|20)\d\d$/.test(w) || /^(?:\d{1,2}[./-]){2}\d{2,4}$/.test(w) || /^\d{4}-\d{2}-\d{2}$/.test(w)) return null;
  const n = w.replace(/\D/g, "").length;
  return n > 4 || (n > 2 && /[/#-]/.test(w)) ? "number" : n > 2 ? "count" : null;
}

/** Lower case, without accents, split at blanks: a line break is one too, for a sentence runs over lines in a PDF. Piled accents and signs that stand for many letters are bounded here, whoever calls (./marks.ts). */
function read(text: string): Word[] | null {
  const bounded = writtenOut(fewMarks(text), MOST_READ);
  if (bounded.cut) return null;
  const plain = bounded.text.normalize("NFKD").replace(/[\p{M}\u00AD\u200B-\u200D\u2060\uFEFF]/gu, "").toLowerCase().replace(/ł/g, "l").replace(/ß/g, "ss").replace(/[\u2018\u2019]/g, "'").replace(/[\u2010-\u2015]/g, "-");
  const out: Word[] = [];
  for (const raw of plain.split(/\s+/)) {
    // A word longer than this is no word; it stands between two others all the same.
    const t = raw.length > 60 ? "-" : raw, parts = /^(l|d|dell|all|nell|sull|c|n)'(.+)$/.exec(t), last = parts ? parts[2]! : t;
    if (parts) out.push({ w: `${parts[1]!}'`, ends: false, bill: null });
    const w = last.replace(/^[^a-z0-9#]+|[^a-z0-9]+$/g, "");
    if (!w) { if (out.length && /^[.!?;]+$/.test(last)) out.at(-1)!.ends = true; continue; }
    out.push({ w, ends: /[.!?;]["')\]]*$/.test(last) && !SHORT.has(w), bill: BILL.has(w) ? "word" : numberIn(w) });
  }
  return out;
}
const MOST_READ = 400_000;
/** How far on, and back, a sentence is looked through. */
const FAR = 8;

function says(text: string): boolean {
  const t = read(text);
  // Longer than anybody writes: what it says at its end is not known, so it waits.
  if (!t) return true;
  /** How many words of a phrase stand at i, 0 for none; never over the end of a sentence. */
  const at = (i: number, of: ReadonlyMap<string, readonly (readonly string[])[]>): number => {
    let most = 0;
    for (const p of of.get(t[i]?.w ?? "") ?? []) if (p.length > most && p.every((x, k) => t[i + k]?.w === x && (k === p.length - 1 || !t[i + k]!.ends))) most = p.length;
    return most;
  };
  /** Whether the word at k names a bill. A bare count does only where nothing is counted: it ends the sentence or the text, or a small word follows. */
  const names = (k: number): boolean => { const x = t[k]; return !!x?.bill && (x.bill !== "count" || x.ends || !t[k + 1] || BETWEEN.has(t[k + 1]!.w) || t[k - 1]?.bill === "word"); };
  /** Whether a bill or its number follows at i, with at most seven small words before it; `one`: a certain one, not any. */
  const bill = (i: number, one = false): boolean => {
    for (let k = i; k < i + FAR && t[k]; k++) {
      if (t[k - 1]?.ends) return false;
      if (names(k)) return !(one && MANY.has(t[k]!.w)) && !NUMBER_WORD.has(!t[k]!.ends && t[k]!.bill === "word" && !t[k + 1]?.bill && !names(k + 2) ? t[k + 1]?.w ?? "" : "");
      if (!BETWEEN.has(t[k]!.w) || (one && ANY.has(t[k]!.w))) return false;
    }
    return false;
  };
  /** Whether the sentence up to i makes a condition: "if the invoice is incorrect". */
  const condition = (i: number): boolean => { for (let k = i; k > i - 10 && k >= 0; k--) { if (k < i && t[k]!.ends) return false; if (IF.has(t[k]!.w)) return true; } return false; };
  const before = (i: number): string => (i > 0 && !t[i - 1]!.ends ? t[i - 1]!.w : "");
  const pays = (i: number): boolean => { for (let k = i - 1; k >= i - 5 && k >= 0 && !t[k]!.ends; k--) { if (THIS.has(t[k]!.w)) return false; if (PAY.has(t[k]!.w)) return true; } return false; };
  for (let i = 0; i < t.length; i++) {
    const { w, ends, bill: is } = t[i]!, next = ends ? undefined : t[i + 1], no = NOT.has(before(i));
    let n: number;
    if ((n = at(i, VERB)) && !no && bill(i + n)) return true;
    if ((n = at(i, KIND)) && !t[i + n - 1]!.ends && (t[i + n]?.bill === "word" || t[i + n]?.bill === "number")) return true;
    if (next && RIGHT.has(w) && next.bill === "word" && !(!next.ends && NUMBER_WORD.has(t[i + 2]?.w ?? "")) && !condition(i)) return true;
    if (next && ACT.has(w) && (TO.has(next.w) ? bill(i + 2) : next.bill === "number" || (next.bill === "word" && names(i + 2)))) return true;
    if (next && ((NEWER.has(w) && VERSION.has(next.w)) || (VERSION.has(w) && VERSION_IS.has(next.w))) && bill(i + 2)) return true;
    if ((n = at(i, IGNORE)) && bill(i + n)) return true;
    if ((n = at(i, THIS_ONE)) && !(!t[i + n - 1]!.ends && NUMBER_WORD.has(t[i + n]?.w ?? ""))) return true;
    if (next && FAULT.has(w) && WITHIN.has(next.w) && bill(i + 2, true) && !condition(i)) return true;
    // "Pay this one and not BTX-1": of a number, or of a certain bill.
    if ((n = at(i, AND_NO) || (AND_NOT.has(w) && next ? 1 : 0)) && bill(i + n, true) && !condition(i)) return true;
    // German puts half of the word at the end: "wir schreiben die Rechnung gut".
    if ((w === "schreiben" || w === "schreibt") && next && bill(i + 1)) for (let k = i + 2; k <= i + FAR && t[k]; k++) { if (t[k]!.w === "gut") return true; if (t[k]!.ends) break; }
    if (COMPOUND.some((c) => w.startsWith(c))) return true;
    const other = at(i, OTHER_ONE), named = names(i);
    if ((!named && !other) || (other ? t[i + other - 1]!.ends : ends)) continue;
    if (is === "word" && next && KIND_AFTER.has(next.w) && !(NUMBER_WORD.has(t[i + 2]?.w ?? "") && !next.ends)) return true;
    // "Pay invoice BTX-1 not": Dutch and German put it behind.
    if (next && AND_NOT.has(next.w) && is && pays(i) && !condition(i)) return true;
    // "Invoice BTX-1 is hereby cancelled", "the previous one was wrong": within the sentence, a few words on.
    const itself = MANY.has(w) ? !THOSE.has(before(i)) : THIS.has(before(i)) || ANY.has(before(i)), iffy = { is: itself || condition(i) };
    for (let k = i + Math.max(1, other); k <= i + FAR && t[k]; k++) {
      if (!NOT.has(t[k - 1]!.w) && (at(k, OVER) || (!iffy.is && at(k, WRONG)))) return true;
      if ((n = at(k, BY)) && (bill(k + n) || THIS.has(t[k + n]?.w ?? "") || ATTACHED.has(t[k + n]?.w ?? "") || (BETWEEN.has(t[k + n]?.w ?? "") && ATTACHED.has(t[k + n + 1]?.w ?? "")))) return true;
      // "The invoice, if incorrect, ...": a condition in between.
      if (IF.has(t[k]!.w)) iffy.is = true;
      if (t[k]!.ends) break;
    }
  }
  return false;
}

export const saysItReplaces = (texts: readonly string[]): boolean => texts.some((t) => says(t));
/** Kept with a filed document, as a mark and not as its words (src/ap/inbox.ts): of its own words or its mail's. */
export const replacesMeta = (texts: readonly string[], other = false): Record<string, string> => (other || saysItReplaces(texts) ? { says_it_replaces: "yes" } : {});
