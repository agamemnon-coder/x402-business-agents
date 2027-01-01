// A bill, or the mail it came in, that says it takes the place of another one (1 Jan 2027; src/lib/replacesWords.ts): which words say so, in
// seven languages, and which only name an older bill, as honest ones do. Made-up sentences.
import { describe, expect, it } from "vitest";
import { saysItReplaces } from "../src/lib/replacesWords.js";

describe("says that another one is replaced, corrected or over", () => {
  it.each([
    ["en", ["Supersedes BTX-1", "supersedes: BTX-2026/001", "In place of BTX-1", "In lieu of invoice 2026-4", "Correction to invoice", "Correction of our invoice 20261", "New version of invoice", "Revised version of our earlier invoice", "Invoice BTX-1 is hereby cancelled", "BTX-1 is cancelled.", "Our invoice no. BTX-1 of 2 November is no longer valid",
      "This invoice replaces BTX-1", "Replaces our previous invoice", "This replaces\ninvoice BTX-1", "REVISED  INVOICE", "CORRECTED INVOICE", "Updated invoice", "Re-issued invoice", "Please disregard our earlier invoice BTX-1", "Please ignore BTX-1", "Cancels and replaces invoice 12", "Sent instead of invoice BTX-1", "Amends invoice 1042", "Replacement for invoice BTX-1", "Invoice BTX-1 (sent last week) has been withdrawn", "C\u00ADorrected invoice"]],
    ["nl", ["Correctie op factuur", "Correctie op BTX-1", "Herziene versie van factuur", "Nieuwe versie van onze factuur 2026-3", "Deze factuur vervangt BTX-1", "Deze factuur vervangt onze eerdere factuur", "Ter vervanging van factuur 2026-3", "In plaats van factuur BTX-1", "Factuur BTX-1 komt hiermee te vervallen", "Factuur 2026-3 is geannuleerd", "Factuur BTX-1 vervalt", "Correctiefactuur 2026-4", "Dit is een gecorrigeerde\nfactuur", "Aangepaste factuur", "Negeer onze vorige factuur", "BTX-1 is niet meer geldig"]],
    ["de", ["Rechnungskorrektur", "Diese Rechnung ersetzt die Rechnung 7", "Diese Rechnung ersetzt BTX-1", "Korrektur zur Rechnung BTX-1", "Korrigierte Rechnung", "Neue Fassung der Rechnung BTX-1", "Die Rechnung BTX-1 wird hiermit storniert", "Rechnung BTX-1 ist ungültig", "Anstelle der Rechnung BTX-1", "Geänderte Rechnung", "Bitte ignorieren Sie unsere vorherige Rechnung"]],
    ["fr", ["Facture rectificative", "Annule et remplace la facture 12", "Cette facture remplace BTX-1", "Correction de la facture BTX-1", "Nouvelle version de la facture", "La facture BTX-1 est annulée", "En remplacement de la facture BTX-1", "Facture corrigée"]],
    ["es", ["Factura rectificativa", "Esta factura sustituye a la factura BTX-1", "Sustituye BTX-1", "Corrección de la factura BTX-1", "Nueva versión de la factura", "La factura BTX-1 queda anulada", "En lugar de la factura BTX-1"]],
    ["it", ["Fattura sostitutiva", "Questa fattura sostituisce la fattura BTX-1", "Sostituisce BTX-1", "Rettifica della fattura BTX-1", "Nuova versione della fattura", "La fattura BTX-1 è annullata"]],
    ["pl", ["Faktura korygująca", "Ta faktura zastępuje fakturę BTX-1", "Korekta do faktury BTX-1", "Faktura BTX-1 została anulowana", "Nowa wersja faktury"]],
  ] as const)("%s", (_l, all) => { for (const t of all) expect(saysItReplaces([t]), t).toBe(true); });
  it("wherever it stands: in any of the texts, and in the middle of a longer one", () => {
    expect(saysItReplaces(["INVOICE BTX-2\nTotal EUR 121.00", "Hello,\nplease find attached.\nNote: it supersedes BTX-1.\nRegards"])).toBe(true);
  });
});

describe("only names an older one, or speaks of something else", () => {
  it.each([
    ["en", ["INVOICE BTX-7", "See also BTX-1", "See also invoice BTX-1 and BTX-2", "Second part, after BTX-1", "Following our invoice BTX-1 of October", "Payment reference: BTX-7", "Thank you for paying invoice BTX-6", "This invoice does not replace BTX-1", "Replacement parts, 4 pieces", "Replacing pump P-300, 2 hours", "Replaces 4 tyres\nInvoice date: 2026-11-01", "Correction fluid, 12 bottles", "If you have already paid, please ignore this invoice", "Orders can be cancelled within 14 days", "Invoice BTX-7. Cancelled classes are not charged", "Monthly fee, as on invoice BTX-6", "New invoice for November", "Your subscription was not cancelled", "New version of the app, licence 2026"]],
    ["nl", ["Factuur 2026-9 voor het vervangen van een pomp", "Vervangen van 3 banden", "Zie ook factuur BTX-1", "Na factuur BTX-1 het tweede deel", "Heeft u al betaald, dan kunt u deze factuur negeren", "Termijn 2 van 4, zie factuur 2026-3", "Annulering tot 24 uur vooraf is gratis", "Correctie van teksten, 3 uur", "Factuur november"]],
    ["de", ["Reparatur und Ersatz der Pumpe", "Siehe auch Rechnung BTX-1", "Korrektur von Texten, 3 Stunden", "Rechnung BTX-7 vom 2. November"]],
    ["fr", ["Voir aussi la facture BTX-1", "Remplacement de la pompe, 2 heures", "Suite à la facture BTX-1, deuxième partie"]],
    ["es", ["Véase también la factura BTX-1", "Sustitución de la bomba"]], ["it", ["Vedi anche fattura BTX-1", "Sostituzione della pompa"]], ["pl", ["Zobacz też fakturę BTX-1", "Wymiana pompy"]],
  ] as const)("%s", (_l, all) => { for (const t of all) expect(saysItReplaces([t]), t).toBe(false); });
  it("is quick on a long text that nearly says it", () => {
    for (const t of ["replaces our previous ".repeat(9_000), "invoice ".repeat(25_000), "BTX-1 ".repeat(33_000), "correction to the ".repeat(11_000), "1a-".repeat(66_000)]) { const at = performance.now(); saysItReplaces([t]); expect(performance.now() - at, t.slice(0, 20)).toBeLessThan(2_500); }
  });
});
