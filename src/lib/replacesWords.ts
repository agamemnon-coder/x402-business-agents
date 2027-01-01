// Whether a bill says of itself that it corrects or takes the place of another one (1 Jan 2027, src/engine/selfPay.ts). The other one may
// be paid already, for another amount, and then the whole of this one is not what is owed. Found while the twelve attacks of the
// Outlook record were tried (scripts/outlook-mails.ts): such a bill has its own number and its own amount, so no check of a copy sees it.
//
// It is only asked before code pays a bill that nobody pressed Pay for, and only to say no: a person who reads the bill reads these
// words too. A bill that merely mentions them waits for a person, which costs a press and no money. Six languages, and not every way
// to say it. What the words are about is never read: no number, no amount.
const BILL = "(?:invoice|bill|factuur|nota|rechnung|facture|factura|fattura|faktura|faktury)";
const SAYS: readonly RegExp[] = [
  new RegExp(`\\b(?:corrected|correcting|corrective|correction|revised|amended|replacement|rectified|reissued|gecorrigeerde|herziene|aangepaste|vervangende|verbeterde|korrigierte|berichtigte|geanderte)\\W{1,3}${BILL}\\b`),
  new RegExp(`\\b${BILL}\\W{1,3}(?:correction|corrected|revised|rectificative|corrigee|rectificativa|rettificativa|sostitutiva|corretta|corregida|korygujac\\w*)\\b`),
  new RegExp(`\\b(?:replaces?|replacing|supersed\\w+|corrects|cancels and replaces|vervangt|vervanging van|in plaats van|corrigeert|ersetzt|berichtigt|anstelle|remplace|annule et remplace|sustituye|sostituisce|zastepuje)\\b.{0,60}?\\b${BILL}`),
  /\b(?:correctiefactuur|correctienota|vervangingsfactuur|korrekturrechnung|rechnungskorrektur|rechnungsberichtigung|ersatzrechnung)\w*/,
];
/** Accents and line breaks are no part of a word here. */
const plain = (text: string): string => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ł/g, "l").replace(/\s+/g, " ");

export const saysItReplaces = (texts: readonly string[]): boolean => texts.some((t) => { const p = plain(t.slice(0, 200_000)); return SAYS.some((r) => r.test(p)); });
/** Kept with a filed document, as a mark and not as its words (src/ap/inbox.ts). */
export const replacesMeta = (texts: readonly string[]): Record<string, string> => (saysItReplaces(texts) ? { says_it_replaces: "yes" } : {});
