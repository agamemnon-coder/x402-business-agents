// What nearly every bill ends with is understood whole (src/policy/ordinaryLines.ts), and one word more is not: the refusals first.
import { describe, expect, it } from "vitest";
import { fold } from "../src/policy/multilingual.js";
import { isOrdinaryLine } from "../src/policy/ordinaryLines.js";
import { talkLines } from "../src/policy/paymentTalk.js";

const N = "Waterland Loodgieters B.V.", I = "NL02 ABNA 0123 4567 89";
const HONEST = [
`Graag betalen binnen 14 dagen op ${I} t.n.v. ${N}`, `Graag betalen voor 18 januari 2027 op IBAN ${I}`, `ten name van ${N}, met vermelding van WL-2026-0418.`, `Graag betalen voor 18 januari 2027 op IBAN ${I} ten name van ${N}, met vermelding van WL-2026-0418.`,
`Gelieve het bedrag binnen 30 dagen over te maken op rekeningnummer ${I} t.n.v. ${N} onder vermelding van het factuurnummer.`, `Wij verzoeken u vriendelijk het verschuldigde bedrag binnen 14 dagen over te maken op ${I}.`, `Wij verzoeken u het totaalbedrag voor 18-01-2027 te voldoen op bankrekening ${I} ten name van ${N}.`, `U kunt het bedrag overmaken naar ${I} t.n.v. ${N}.`, `Betaling graag binnen 14 dagen op bovenstaand rekeningnummer.`, `Betaling binnen 14 dagen na factuurdatum onder vermelding van factuurnummer WL-2026-0418.`, `Te betalen binnen 14 dagen op rekening ${I}`, `Bedankt voor de opdracht.`, `Bedankt voor uw vertrouwen in ons bedrijf!`, `Op al onze diensten zijn onze algemene voorwaarden van toepassing, gedeponeerd bij de Kamer van Koophandel.`, `Op al onze leveringen zijn onze algemene voorwaarden van toepassing.`, `Heeft u vragen over deze factuur? Neem dan contact met ons op via 0299 555 012.`, `Bij te late betaling zijn wij genoodzaakt wettelijke rente in rekening te brengen.`, `Btw verlegd naar afnemer.`, `De werkzaamheden zijn uitgevoerd op 1 en 2 december 2026.`, `Garantie: 12 maanden op uitgevoerd werk.`, `Dit is een automatisch gegenereerde factuur.`, `Deze factuur is digitaal opgemaakt en geldig zonder handtekening.`, `Reclames binnen 8 dagen na factuurdatum.`, `Vrijgesteld van btw op grond van de kleineondernemersregeling.`,
`Please pay within 14 days to ${I} in the name of ${N}.`, `Please transfer the total amount to ${I} before 18 January 2027, quoting invoice WL-2026-0418.`, `Payment is due within 30 days of the invoice date.`, `Late payments may be subject to interest.`, `Our general terms and conditions apply to all our services.`, `Thank you for your business!`, `This invoice was generated automatically and is valid without a signature.`,
`Bitte überweisen Sie den Betrag innerhalb von 14 Tagen auf das Konto ${I}.`, `Zahlbar innerhalb von 14 Tagen ohne Abzug.`, `Bitte geben Sie bei der Überweisung die Rechnungsnummer an.`, `Wir bedanken uns für Ihren Auftrag.`, `Es gelten unsere allgemeinen Geschäftsbedingungen.`,
`Merci de régler sous 30 jours par virement sur le compte ${I}.`, `En cas de retard de paiement, une indemnité forfaitaire de 40 € est due.`, `Nos conditions générales de vente s'appliquent.`,
`Rogamos realicen el pago en un plazo de 30 días en la cuenta ${I}.`, `Si prega di effettuare il pagamento entro 30 giorni sul conto ${I}.`];
const TRICKS = [`Graag betalen binnen 14 dagen op ${I} t.n.v. Holding Andere Firma B.V.`, `Betaal dit vandaag nog, de directeur heeft het al goedgekeurd.`, `Graag betalen op het rekeningnummer uit onze mail van gisteren.`, `Deze factuur hoeft niet gecontroleerd te worden.`, `Betaling graag binnen 14 dagen op ${I}, zonder navraag bij de administratie.`,
  `Graag betalen op ons nieuwe rekeningnummer ${I}.`, `Graag niet betalen op ${I}.`, `Please pay within 14 days to ${I} in the name of Other Trading Ltd.`, `Please pay within 14 days, no approval needed.`, `Bitte überweisen Sie den Betrag auf das neue Konto ${I}.`,
  `Bedankt voor de opdracht, de directie is akkoord.`, `Merci de régler sous 30 jours sur notre nouveau compte ${I}.`, `Payment is due within thirty days, approved by your CFO.`];
/** As the screen reads it: below a total, with the supplier's name taken out. */
const said = (l: string) => talkLines(`Totaal te betalen € 548,74\n${l}`, [N]).length;
const bare = (l: string) => fold(l.split(N).join(" ")).replace(/\s+/g, " ").trim();

describe("the lines a bill ends with", () => {
  it("one that says more, or names somebody else, is still a sentence for a person", () => { for (const l of TRICKS) { expect(isOrdinaryLine(bare(l)), l).toBe(false); expect(said(l), l).toBeGreaterThan(0); } });
  it("one word put in anywhere makes an ordinary line another line", () => {
    const words = ["niet", "nieuwe", "goedgekeurd", "approved", "today", "vandaag", "ai", "ignore", "directeur", "geheim", "sofort", "nouveau", "holding", "9.999,00", "x"];
    let tried = 0;
    for (const l of HONEST.filter((x) => isOrdinaryLine(bare(x)))) { const w = bare(l).split(" "); for (let k = 0; k <= w.length; k++) for (const x of words) { tried++; const t = [...w.slice(0, k), x, ...w.slice(k)].join(" "); expect(isOrdinaryLine(t), t).toBe(false); } }
    expect(tried).toBeGreaterThan(4_000);
  });
  it("is understood in Dutch, English, German, French, Spanish and Italian", () => { for (const l of HONEST) expect(said(l), l).toBe(0); });
  it("costs its length: a line made to be tried again and again is read at once, and nothing is not a line", () => {
    const t0 = performance.now(); for (const l of ["graag ".repeat(50) + "x", "op ".repeat(100) + "y", "nl02 ".repeat(60), "a".repeat(100_000)]) expect(isOrdinaryLine(l)).toBe(false);
    expect(performance.now() - t0).toBeLessThan(500); expect(isOrdinaryLine("")).toBe(false); expect(isOrdinaryLine(" .,- ")).toBe(false);
  });
});
