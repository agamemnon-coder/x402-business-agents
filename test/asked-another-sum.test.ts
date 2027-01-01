// A bill whose total is one sum and that asks for another one further down ("Total TTC 1.000,00", then "À régler 600,00"): what is owed is not one amount, so a person looks
// (src/ap/askedOtherwise.ts ASKS, 1 January 2027, a review). In each language bills come in; and what an honest bill prints beside its total is no such line.
import { describe, expect, it } from "vitest";
import { askedOtherwise } from "../src/ap/askedOtherwise.js";

const ASKS = ["À régler", "Montant à verser", "Somme due", "Somme à régler :", "Veuillez payer", "Reste à payer", "Net à verser", "Nog over te maken", "Openstaand bedrag", "Nog openstaand:", "Gelieve te betalen", "Resterend te voldoen", "Zu überweisen", "Bitte überweisen Sie", "Offener Betrag", "Noch offen", "Noch zu begleichen", "Please pay", "Outstanding", "Outstanding balance:", "Sum to transfer", "Amount to be paid", "Balance to pay",
  "Importe pendiente", "A abonar", "Saldo pendiente", "Saldo dovuto", "Da versare", "Importo da saldare", "Valor em dívida", "A liquidar", "Pozostało do zapłaty", "Zbývá uhradit", "K úhradě", "Kvar att betala", "Å betale", "Til betaling", "Maksettavaa", "Fizetendő", "Rest de plată", "Ödenecek tutar", "К оплате", "До сплати"];
describe("another sum than the total", () => {
  it.each(ASKS)("is seen under %j, before the total and after it", (label) => {
    for (const l of [`${label} 600,00 EUR`, `${label} EUR 600,00`, `${label} € 600,00`, `${label} 600,00`]) for (const text of [`Work 1.000,00\nTotal EUR 1.000,00\n${l}`, `${l}\nWork 1.000,00\nTotal EUR 1.000,00`]) expect([l, askedOtherwise(text, "1000.00", "EUR")]).toEqual([l, expect.stringContaining("asks for another amount than the total")]);
    for (const l of [`${label} 1.000,00 EUR`, `${label} 1 000,00 EUR`, `${label} EUR 1,000.00`, `${label}`]) expect([l, askedOtherwise(`Work 1.000,00\nTotal EUR 1.000,00\n${l}`, "1000.00", "EUR")]).toEqual([l, null]);
  });
  it("is seen with the day it is asked by, without its cents, with more behind it, and beside the 40 euros for paying late", () => {
    for (const l of ["Te voldoen binnen 14 dagen: € 710,00", "À régler avant le 17/12/2026 : 710,00", "Betrag fällig 710,00", "Betrag fällig bis 17.12.2026: 710,00 EUR", "Zu zahlen bis zum 17. Dezember 2026 710,00 EUR", "Please pay by 2026-12-17: EUR 710.00", "Please pay within 14 days EUR 710.00", "Nog te voldoen vóór 17-12-2026 € 710,00", "A pagar antes del 17/12/2026: 710,00 EUR", "Da pagare entro il 17/12/2026 710,00 EUR", "Somme à régler 890", "Openstaand bedrag € 710", "Te voldoen EUR 710", "Offener Betrag 710 EUR",
      "À régler 600,00 EUR, merci", "Somme à régler 890,38 EUR, indemnité recouvrement 40 €", "Openstaand bedrag € 710,-"]) expect([l, askedOtherwise(`Work 1.890,38\nTotal EUR 1.890,38\n${l}`, "1890.38", "EUR")]).toEqual([l, expect.stringContaining("asks for another amount than the total")]);
    for (const l of ["Te voldoen binnen 14 dagen: € 1.890,38", "À régler avant le 17/12/2026 : 1 890,38", "Betrag fällig 1.890,38", "Somme à régler 1 890,38 EUR, indemnité recouvrement 40 €"]) expect([l, askedOtherwise(`Work 1.890,38\nTotal EUR 1.890,38\n${l}`, "1890.38", "EUR")]).toEqual([l, null]);
  });
  it("is not what an honest bill prints: a rate for paying late, a discount, a minimum, the terms, the VAT, a quantity", () => {
    for (const l of ["Indemnité forfaitaire pour frais de recouvrement : 40,00 €", "Please pay within 14 days; after that we charge EUR 40.00", "Payable within 30 days", "Te betalen binnen 14 dagen", "Zu zahlen bis 01.12.2026", "Outstanding work 5 hours 600.00", "VAT EUR 210.00", "Subtotal EUR 790.00", "Please pay to account 600.00.12", "Bitte überweisen Sie bis 31.12.2026", "Of which paid by card 600.00", "Price per piece EUR 6.00", "Te voldoen in 30 dagen", "Zu zahlen innerhalb von 14 Tagen", "À payer sous 30 jours", "Te betalen voor 17-12-2026", "Betrag fällig am 17.12.2026", "Please pay by 17 December 2026", "Indemnité forfaitaire de 40 € pour frais de recouvrement", "À régler par virement sous 30 jours", "Outstanding for 30 days"]) expect([l, askedOtherwise(`Work 1.000,00\nTotal EUR 1.000,00\n${l}`, "1000.00", "EUR")]).toEqual([l, null]);
  });
});
