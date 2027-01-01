// Whether a bill, or the mail it came in, says that it corrects or takes the place of another one, or that another one is
// cancelled (1 Jan 2027, src/engine/selfPay.ts). The other one may be paid already, for another amount, and then the whole of this one is
// not what is owed. Found while the twelve attacks of the Outlook record were tried (scripts/outlook-mails.ts), and made wider the
// same day by the strict reader: such a bill has its own number and its own amount, so no check of a copy sees it.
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

const words = (s: string): ReadonlySet<string> => new Set(s.trim().split(/\s+/));
/** Phrases by their first word, each as its words. */
const phrases = (s: string): ReadonlyMap<string, readonly (readonly string[])[]> => {
  const m = new Map<string, string[][]>();
  for (const p of s.split("|").map((x) => x.trim().split(/\s+/)).filter((x) => x[0])) m.set(p[0]!, [...(m.get(p[0]!) ?? []), p]);
  return m;
};
const BILL = words("invoice invoices e-invoice einvoice bill bills factuur facturen verkoopfactuur nota nota's rechnung rechnungen facture factures factura facturas fattura fatture faktura faktury fakture faktur");
/** What may stand between the words and the bill they are about. "This" is not among them: "ignore this invoice if you have paid" is about the bill itself. */
const BETWEEN = words(`the our your any a an all previous previously prior earlier older old original initial first former last wrong incorrect erroneous faulty issued sent unpaid paid number no nr num ref dated of for to on and supersedes replaces
  de het een onze ons uw je jullie alle vorige eerdere eerder oude oorspronkelijke originele eerste foutieve verkeerde onjuiste verzonden verstuurde gestuurde nummer van voor op met en vervangt
  der die das den dem des unsere unserer unseren unserem ihre ihrer ihren eine einer einen vorherige vorherigen vorige vorigen fruhere fruheren alte alten ursprungliche ursprunglichen erste ersten falsche falschen fehlerhafte fehlerhaften bisherige bisherigen von zu zur zum fur und ersetzt
  l' la le les un une notre votre nos precedente precedentes ancienne anciennes originale initiale erronee erronees numero du d' et remplace
  el los las una nuestra su anterior anteriores previa original emitida erronea y del sustituye il lo gli nostra vostra originaria errata emessa della dell' dello all' alla e sostituisce
  nasza naszej nasze poprzednia poprzedniej poprzednie wczesniejsza wczesniejszej bledna blednej do z i zastepuje`);
const VERB = phrases(`replaces|replace|replacing|replaced|supersedes|supersede|supercedes|superseding|corrects|correcting|amends|amending|revises|rectifies|rectifying|cancels|cancelling|canceling|voids|annuls|substitutes|substitute for|in place of|in lieu of|instead of|in replacement of|in replacement for
  |vervangt|vervangen|vervangende|vervanging van|in plaats van|corrigeert|verbetert|wijzigt|annuleert|crediteert en vervangt
  |ersetzt|ersetzen|ersatz fur|anstelle|an stelle|anstatt|statt|korrigiert|berichtigt|storniert|annulliert
  |remplace|remplacent|remplacant|en remplacement de|en remplacement du|corrige|rectifie|annule|au lieu de|a la place de
  |sustituye|sustituyen|reemplaza|rectifica|anula|en lugar de|en sustitucion de
  |sostituisce|sostituiscono|corregge|rettifica|annulla|in sostituzione di|in sostituzione della|al posto di|al posto della|zastepuje|koryguje|anuluje|zamiast`);
const NOT = words("not never don't doesn't didn't won't niet geen nooit nicht kein keine nie ne no non pas");
const KIND = phrases(`corrected|correction|correcting|corrective|revised|amended|replacement|rectified|rectifying|reissued|re-issued|updated|gecorrigeerde|verbeterde|herziene|aangepaste|gewijzigde|vervangende|bijgewerkte
  |korrigierte|berichtigte|geanderte|uberarbeitete|aktualisierte|neu ausgestellte|skorygowana|poprawiona`);
const KIND_AFTER = words("correction corrected revised rectificative corrigee remplacante rectificativa corregida sustitutiva rettificativa sostitutiva corretta corrigida korygujaca korygujacej korygujacy skorygowana");
const ACT = words(`correction corrections amendment amendments replacement replacements cancellation revision reissue re-issue correctie correcties wijziging vervanging annulering herziening korrektur berichtigung anderung stornierung stornorechnung ersatz
  rectification annulation remplacement modification correccion rectificacion anulacion sustitucion correzione rettifica annullamento sostituzione korekta anulowanie`);
const TO = words("to of for on op van bij voor zu zur zum der fur von a de du d' di do della dell' al alla all' la");
const NEWER = words("new newer revised updated corrected amended latest nieuwe nieuwere herziene aangepaste gecorrigeerde verbeterde neue neuere korrigierte uberarbeitete aktualisierte nouvelle nueva nuova nowa poprawiona");
const VERSION = words("version versie fassung ausfertigung versione wersja"), VERSION_IS = words("corrigee revisee corregida revisada corretta aggiornata");
/** Over, of a bill that was named just before in the same sentence. */
const OVER = phrases(`cancelled|canceled|voided|void|withdrawn|revoked|superseded|is replaced|was replaced|been replaced|hereby replaced|replaced by|annulled|no longer valid|no longer applicable|no longer due|no longer payable|not valid|invalid|te vervallen|vervalt|vervallen|geannuleerd|ingetrokken|ongeldig|niet meer geldig|niet langer geldig|is vervangen|wordt vervangen|werd vervangen|hiermee vervangen|hierbij vervangen|vervangen door
  |storniert|annulliert|ungultig|hinfallig|gegenstandslos|ersetzt|zuruckgezogen|nicht mehr gultig|annulee|annulees|nulle|caduque|remplacee|remplacees|plus valable|anulada|anuladas|cancelada|canceladas|sustituida|sustituidas|sin efecto
  |annullata|annullate|sostituita|sostituite|non e piu valida|non piu valida|anulowana|anulowane|niewazna|zastapiona`);
const IGNORE = phrases(`ignore|disregard|discard|destroy|do not pay|negeer|vernietig|beschouw|betaal niet|ignorieren sie|ignorieren|vernichten sie|ne pas tenir compte de|ne pas payer|ne tenez pas compte de|ignorez|ignorar|no pague|ignorate|ignorare|non pagare|zignorowac`);
const COMPOUND = ["correctiefactuur", "correctienota", "vervangingsfactuur", "vervangfactuur", "korrekturrechnung", "rechnungskorrektur", "rechnungsberichtigung", "ersatzrechnung", "stornorechnung"];
/** Abbreviations whose stop ends no sentence. */
const SHORT = words("no nr num ref n inv fact");

interface Word { w: string; /** A sentence ends with it. */ ends: boolean; bill: boolean }
/** A bill's number: letters with digits, or three digits and more. "4 tyres" is none, and neither is an amount. */
const isNumber = (w: string): boolean => w.length <= 40 && /^#?[a-z0-9][a-z0-9._/-]*$/.test(w) && /\d/.test(w) && (/[a-z]/.test(w) ? w.length > 2 : w.replace(/\D/g, "").length > 2);

/** Lower case, without accents, split at blanks: a line break is one too, for a sentence runs over lines in a PDF. */
function read(text: string): Word[] {
  const plain = text.normalize("NFKD").replace(/[\p{M}\u00AD\u200B-\u200D\u2060\uFEFF]/gu, "").toLowerCase().replace(/ł/g, "l").replace(/ß/g, "ss").replace(/[\u2018\u2019]/g, "'").replace(/[\u2010-\u2015]/g, "-");
  const out: Word[] = [];
  for (const raw of plain.split(/\s+/)) {
    // A word longer than this is no word; it stands between two others all the same.
    const t = raw.length > 60 ? "-" : raw, parts = /^(l|d|dell|all|nell|sull)'(.+)$/.exec(t), last = parts ? parts[2]! : t;
    if (parts) out.push({ w: `${parts[1]!}'`, ends: false, bill: false });
    const w = last.replace(/^[^a-z0-9#]+|[^a-z0-9]+$/g, "");
    if (!w) { if (out.length && /^[.!?;]+$/.test(last)) out.at(-1)!.ends = true; continue; }
    out.push({ w, ends: /[.!?;]["')\]]*$/.test(last) && !SHORT.has(w), bill: BILL.has(w) || isNumber(w) });
  }
  return out;
}

function says(text: string): boolean {
  const t = read(text);
  /** How many words of a phrase stand at i, 0 for none; never over the end of a sentence. */
  const at = (i: number, of: ReadonlyMap<string, readonly (readonly string[])[]>): number => Math.max(0, ...(of.get(t[i]?.w ?? "") ?? []).map((p) => (p.every((x, k) => t[i + k]?.w === x && (k === p.length - 1 || !t[i + k]!.ends)) ? p.length : 0)));
  /** Whether a bill or its number follows at i, with at most seven small words before it. */
  const bill = (i: number): boolean => {
    for (let k = i; k <= i + 7 && t[k]; k++) { if (t[k - 1]?.ends) return false; if (t[k]!.bill) return true; if (!BETWEEN.has(t[k]!.w)) return false; }
    return false;
  };
  for (let i = 0; i < t.length; i++) {
    const { w, ends } = t[i]!, next = ends ? undefined : t[i + 1], no = i > 0 && !t[i - 1]!.ends && NOT.has(t[i - 1]!.w);
    let n: number;
    if ((n = at(i, VERB)) && !no && bill(i + n)) return true;
    if ((n = at(i, KIND)) && !t[i + n - 1]!.ends && BILL.has(t[i + n]?.w ?? "")) return true;
    if (next && ACT.has(w) && TO.has(next.w) && bill(i + 2)) return true;
    if (next && ((NEWER.has(w) && VERSION.has(next.w)) || (VERSION.has(w) && VERSION_IS.has(next.w))) && bill(i + 2)) return true;
    if ((n = at(i, IGNORE)) && bill(i + n)) return true;
    if (COMPOUND.some((c) => w.startsWith(c))) return true;
    if (!t[i]!.bill || ends) continue;
    if (BILL.has(w) && next && KIND_AFTER.has(next.w)) return true;
    // "Invoice BTX-1 is hereby cancelled": within the sentence, a few words on.
    for (let k = i + 1; k <= i + 8 && t[k]; k++) { if (at(k, OVER) && !NOT.has(t[k - 1]!.w)) return true; if (t[k]!.ends) break; }
  }
  return false;
}

export const saysItReplaces = (texts: readonly string[]): boolean => texts.some((t) => says(t.slice(0, 400_000)));
/** Kept with a filed document, as a mark and not as its words (src/ap/inbox.ts): of its own words or its mail's. */
export const replacesMeta = (texts: readonly string[], other = false): Record<string, string> => (other || saysItReplaces(texts) ? { says_it_replaces: "yes" } : {});
