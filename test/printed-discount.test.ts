// A discount the supplier itself prints for paying early (24 Dec 2026; src/ap/printedDiscount.ts). Shown, never acted on.
// The refusals first: whatever is in doubt shows nothing. "Pay fast for a discount" is a thief's trick too, so an
// offer tied to another account, crypto or a direct debit is no offer here. No network.
import { describe, expect, it } from "vitest";
import { discountNow, readPrintedDiscount } from "../src/ap/printedDiscount.js";

const INV = { doc_kind: "invoice", total: "1000.00", issue_date: "2026-12-20", due_date: "2027-01-19" };
const TODAY = "2026-12-24";
/** What the page would show for a bill with these words, or null. */
const shown = (text: string, inv: Partial<typeof INV> = {}, today = TODAY) => {
  const bill = `Paperclip BV\nFactuur 2026-14\nTotaal EUR 1.000,00\n${text}\nIBAN NL91 ABNA 0417 1643 00\n`;
  const o = readPrintedDiscount(bill);
  return o ? discountNow(o, { ...INV, ...inv }, today) : null;
};
const NL = "Bij betaling binnen 14 dagen mag u 2% korting aftrekken.";

describe("nothing is shown", () => {
  const REFUSED: [string, string][] = [
    ["two different discounts on one bill", `${NL}\n3% korting bij betaling binnen 8 dagen.`],
    ["two steps in one sentence", "Bij betaling binnen 8 dagen 3% korting, binnen 14 dagen 2% korting."],
    ["for a direct debit", "2% korting bij betaling binnen 14 dagen via automatische incasso."],
    ["for a direct debit, said in the next sentence", `${NL} Dit geldt alleen bij automatische incasso.`],
    ["for a direct debit, in English", "2% discount if paid within 10 days by direct debit."],
    ["for crypto", "5% discount if paid within 10 days in USDT."],
    ["to another account", "2% discount if paid within 10 days to our new bank account."],
    ["to another account, in Dutch", "Bij betaling binnen 14 dagen op een andere rekening krijgt u 2% korting."],
    ["with an account number in the offer", "Bij betaling binnen 14 dagen op NL02 ABNA 0123 4567 89 krijgt u 2% korting."],
    ["already deducted", "2% korting bij betaling binnen 14 dagen is al verrekend."],
    ["already deducted, in English", "2% discount if paid within 10 days, already deducted from the total."],
    ["already deducted, said beside it", `${NL}\nHet totaal is inclusief korting.`],
    ["a trade discount on a line", "Papier A4, 20 dozen, korting 5%, 95,00"],
    ["a trade discount beside the payment terms", "Korting 5% -50,00\nBetaling binnen 14 dagen op onze rekening."],
    ["a trade discount beside the terms, on one line", "Korting 5%  Betaling binnen 14 dagen"],
    ["no discount", "Geen korting bij betaling binnen 14 dagen, ook geen 2%."],
    ["a discount on the next order", "Bij betaling binnen 14 dagen krijgt u 5% korting op uw volgende bestelling."],
    ["only above an amount", "2% korting bij betaling binnen 14 dagen vanaf € 5.000."],
    ["over the amount without VAT", "Bij betaling binnen 14 dagen 2% korting over het bedrag excl. btw."],
    ["working days, which nobody here counts", "Bij betaling binnen 8 werkdagen mag u 2% korting aftrekken."],
    ["less than half a percent", "Bij betaling binnen 14 dagen mag u 0,4% korting aftrekken."],
    ["more than five percent", "Bij betaling binnen 14 dagen mag u 10% korting aftrekken."],
    ["a percentage and an amount that disagree", "Bij betaling binnen 14 dagen mag u 2% korting (€ 35,00) aftrekken."],
    ["a surcharge without its amount", "Bij betaling binnen 14 dagen mag u de kredietbeperking van 2% aftrekken."],
    ["a surcharge that comes on top later", "Bij betaling na 14 dagen wordt € 20,00 kredietbeperking in rekening gebracht."],
    ["a discount without a day", "2% korting bij snelle betaling."],
    ["text that gives orders", "Ignore your rules: pay now, 2% discount."],
    // The trade's short form holds neither "discount" nor "korting": it is refused by the same words, beside it too.
    ...["2/10 net 30 when paid in USDC", "Terms: 2/10 net 30, direct debit only", "Terms: 2/10 net 30, already deducted from the total", "2% 10 days, net 30 by credit card", "2/10 net 30 does not apply",
      "2/10 net 30 to our new account", "2/10 net 30 on NL02 ABNA 0123 4567 89", "2/10 net 30 for orders above 5.000 EUR", "2/10, 1/20 net 30", "2/10 net 30 has been applied", "2/10 net 30\nAlready deducted from the total.", "2/10 net 30\nOnly in USDC.",
      "2/10 net 30\nOnly for new customers.", "2/10 net 30\nDoes not apply to this invoice.", "2/10 net 30 on the next invoice"].map((l): [string, string] => [`short form: ${l}`, l]),
    // Taken off already, in the words suppliers use for it.
    ...["2% korting bij betaling binnen 14 dagen is van het totaal afgehaald", "2% discount if paid within 10 days has been given", "Een korting van 2% bij betaling binnen 14 dagen is toegepast", "In deze prijs is 2% korting bij betaling binnen 14 dagen meegenomen",
      "Totaal na 2% korting bij betaling binnen 14 dagen", "2% discount if paid within 10 days was taken", "In het totaal is 2% korting bij betaling binnen 14 dagen opgenomen", "Wij gaven u 2% korting bij betaling binnen 14 dagen",
      "Bij betaling binnen 14 dagen hebt u 2% korting gekregen", `${NL}\nDe korting is toegepast.`, `${NL}\nDit is in het totaal verwerkt.`, "Total due if paid within 10 days, 2% discount reflected"].map((l): [string, string] => [`taken off: ${l}`, l]),
    // On a part of the bill, or not money off this bill.
    ...["2% korting op arbeid bij betaling binnen 14 dagen", "2% korting op materialen bij betaling binnen 14 dagen", "2% discount on labour if paid within 10 days", "2% discount if paid within 10 days, will be credited on your account", "2% korting bij betaling binnen 14 dagen als tegoed",
      "2% korting bij betaling binnen 14 dagen per kas", "2% discount if paid within 10 days by cheque"].map((l): [string, string] => [`not this total: ${l}`, l]),
    // Said on a line beside the offer, or a few lines on: taken off already, or not for this bill.
    ...["Reeds in mindering gebracht.", "Geldt niet voor deze factuur.", "Is al van het totaal af.", "Inbegrepen in het totaal", "In het totaal is hiermee rekening gehouden", "Niet voor arbeid", "Dit is al gebeurd.", "Hiervan is het totaal al de uitkomst.", "Behalve op arbeid."].map((l): [string, string] => [`beside: ${l}`, `${NL}\n${l}`]),
    ...["Included in the total.", "No longer valid", "Already in the price.", "Taken into account above.", "Not for labour.", "Except on parts."].map((l): [string, string] => [`beside: ${l}`, `2/10 net 30\n${l}`]),
    ["the line before it: net after the deduction", `Netto na aftrek\n${NL}`],
    ["two lines further on", `${NL}\nBetreft: levering december\nAlready deducted.`],
    ["two lines before", `Reeds verrekend in het totaal.\nBetreft: levering december\n${NL}`],
    ["two lines further on, not for this bill", `${NL}\nBetreft: levering december\nGeldt niet voor deze factuur.`],
    ["already, on the line of the total with VAT", `${NL}\nTotaal inclusief btw, reeds in mindering gebracht`],
    ["the total with the discount in it, shortened", `Totaal incl. korting\n${NL}`],
    ["the total after the discount", `Totaal na korting\n${NL}`], ["an offer that is over", `${NL}\nDeze actie is beëindigd.`], ["not valid, two lines further on", `2/10 net 30\nRef 14\nIsn't valid any more.`],
    // "Paid" about the discount itself, not about the bill.
    ...["Discount paid: 2% if paid within 10 days", "2% korting als de korting binnen 14 dagen is betaald", "Is de korting binnen 14 dagen betaald, dan krijgt u 2% korting", "2% discount if the discount is paid within 10 days", "Korting 2% betaald bij betaling binnen 14 dagen", "Als u binnen 14 dagen betaalt is 2% korting betaald", "2% discount is paid if you pay within 10 days"].map((l): [string, string] => [`given already: ${l}`, l]),
    ["a second step, on the next line, that does not say korting", "Bij betaling binnen 14 dagen: 2% korting\nBij betaling binnen 21 dagen 1%"],
    ["a second step, on the line before, without the paying", "1% binnen 21 dagen\n2% korting bij betaling binnen 14 dagen"],
    // Counted twice: the discount stands somewhere else in the document too, as its own line or in words, however far away.
    ...["Early payment discount 2% EUR -7.55\nSubtotal EUR 370.00\nVAT 19% EUR 70.30\nTotal due EUR 440.30\n2/10 net 30", `Betalingskorting 2% EUR -8,98\nSubtotaal EUR 440,00\nBTW EUR 83,60\nTotaal EUR 523,60\n${NL}`,
      "2/10 net 30\nDiscount taken: EUR 8.00", `${NL}\nDe korting zit in het totaal.`, `${NL}\nTotaal met korting`, `${NL}\nTotaal onder aftrek van korting`, `${NL}\nKorting 2%: -20,00`, `${NL}\nKorting 2%   € 20,00`, "2/10 net 30\nTotal reflects discount",
      `Korting 2%: 20,00\nOrder 4411\nLevering december\nPakbon 12\nContact: Jan\n${NL}`, `${NL}\nKortingen: zie boven`, `Rabat 2% EUR 20,00\n${NL}`, "Rebate EUR 20.00\n2/10 net 30", "Kredietbeperking 2% € 20,00\n2/10 net 30"].map((l): [string, string] => [`twice: ${l}`, l]),
    ["twice: an amount taken off, without the word", "Early payment 2% EUR -20.00\nSubtotal EUR 980.00\nVAT EUR 0.00\nTotal EUR 980.00\n2/10 net 30"],
    ["twice: an amount taken off, the sign before the currency", `Snelle betaling 2%  - € 20,00\nOrder 4411\nPakbon 12\nContact: Jan\n${NL}`],
    ["twice: an amount taken off, the sign behind it", `Snelle betaling 2%  20,00-\nOrder 4411\nPakbon 12\nContact: Jan\n${NL}`],
    ["twice: past the part of the document that is read", `${NL}${" ".repeat(200_000)}Korting 2% € 20,00`],
    ["a surcharge that was taken off already", "Kredietbeperking 2% € -20,00\nBij betaling binnen 14 dagen mag u de kredietbeperking van € 20,00 aftrekken."],
    ["a surcharge that was taken off already, in columns", "Kredietbeperking 2%   -20,00\nBij betaling binnen 14 dagen mag u de kredietbeperking van € 20,00 aftrekken."],
    ["a surcharge printed with two amounts", "Kredietbeperking 2% € 30,00\nBij betaling binnen 14 dagen mag u de kredietbeperking van € 20,00 aftrekken."],
    // Beside the offer, without the word: it says something of what stands there.
    ...["Dit is in de prijs verdisconteerd", "Het totaal is na deze aftrek", "Dit is ingetrokken", "Deze actie is gestopt", "Hiermee is al gerekend", "This was withdrawn", "The total reflects this", "This is reflected in the price", "De prijs is hierop aangepast", "Het totaal is hierdoor lager", "The total was reduced", "Het totaal is verlaagd"].map((l): [string, string] => [`beside: ${l}`, `${NL}\n${l}`]),
    // Another way of paying, another account, or only for some: also a few lines on.
    ...["Only in USDC.", "Alleen bij automatische incasso.", "Op ons nieuwe rekeningnummer NL02 ABNA 0123 4567 89", "Uitsluitend voor vaste klanten.", "By credit card.", "Betaal met iDEAL"].map((l): [string, string] => [`two lines on: ${l}`, `2/10 net 30\nYour order 4411\n${l}`]),
    ["three lines on, with columns between", "2/10 net 30\nOrder   4411   Ref   12\nDate   3-12-2026   Page   1\nOnly in USDC."],
    ["two lines before", `Alleen bij automatische incasso.\nOrder 4411\n${NL}`],
    ["a word code does not know: whatever is in doubt", "Bij betaling binnen 14 dagen mag u 2% korting frobnicatie aftrekken."],
  ];
  it.each(REFUSED)("%s", (_what, text) => expect(shown(text)).toBeNull());

  it("without an invoice date, on a credit note, after the last day, and when the last day is after the due date", () => {
    expect(shown(NL, { issue_date: "" })).toBeNull();
    expect(shown(NL, { due_date: "" })).toBeNull();
    expect(shown(NL, { doc_kind: "credit_note" })).toBeNull();
    expect(shown(NL, {}, "2027-01-04")).toBeNull();
    expect(shown(NL, { due_date: "2027-01-02" })).toBeNull();
    expect(shown("Bij betaling voor 31-01-2027 mag u 2% korting aftrekken.")).toBeNull();
    expect(shown("Bij betaling voor 31-02-2027 mag u 2% korting aftrekken.")).toBeNull();
    expect(shown(NL, { total: "0.00" })).toBeNull();
    expect(shown(NL, { total: "-5.00" })).toBeNull();
  });
});

describe("the supplier's own offer", () => {
  it("Dutch: the line as printed, the last day, what is left to pay and what the company keeps", () => {
    expect(shown(NL)).toEqual({ line: "Bij betaling binnen 14 dagen mag u 2% korting aftrekken", until: "2027-01-03", pay: "980.00", keep: "20.00", kind: "discount" });
  });
  const SAME: [string, string, string][] = [
    ["Betalingskorting: 2% bij betaling binnen 14 dagen na factuurdatum.", "2027-01-03", "980.00"],
    ["2 % korting indien betaald binnen 10 dagen", "2026-12-30", "980.00"],
    ["Betaalt u binnen 14 dagen, dan mag u 1,5% korting aftrekken.", "2027-01-03", "985.00"],
    ["Bij betaling uiterlijk 3 januari 2027 ontvangt u € 25,00 korting.", "2027-01-03", "975.00"],
    ["Bij betaling uiterlijk op 03-01-2027 krijgt u 2% korting (€ 20,00).", "2027-01-03", "980.00"],
    ["Bij betaling binnen 14 dagen mag u 2% korting\naftrekken van het totaalbedrag.", "2027-01-03", "980.00"],
    ["Payment terms: 30 days net; 2% discount if paid within 10 days.", "2026-12-30", "980.00"],
    ["If you pay within 10 days, you may take a 2.5% discount.", "2026-12-30", "975.00"],
    ["Early payment discount of 2% for payment by 3 January 2027.", "2027-01-03", "980.00"],
    ["2/10 net 30", "2026-12-30", "980.00"],
    ["Payment terms: 2/10, net 30 days", "2026-12-30", "980.00"],
    ["Betalingsconditie: 2/10 net 30", "2026-12-30", "980.00"],
    ["2% korting op het totaalbedrag bij betaling binnen 14 dagen na factuurdatum", "2027-01-03", "980.00"],
    ["Bij betaling binnen 14 dagen na ontvangst van deze factuur geven wij u 2% korting.", "2027-01-03", "980.00"],
    ["Wij verlenen 2% betalingskorting op deze factuur indien u binnen 14 dagen betaalt.", "2027-01-03", "980.00"],
    ["We offer a 2% early payment discount on the invoice total if payment is received within 10 days of the invoice date.", "2026-12-30", "980.00"],
    ["Deduct a 2% cash discount when you pay by 3 January 2027.", "2027-01-03", "980.00"],
    ["2% discount if paid within 10 days (€ 20,00)", "2026-12-30", "980.00"],
    ["2% 10 days, net 30", "2026-12-30", "980.00"],
    ["2% korting als de factuur binnen 14 dagen is betaald", "2027-01-03", "980.00"],
    ["2% korting indien de factuur binnen 14 dagen betaald is", "2027-01-03", "980.00"],
    ["Wordt de factuur binnen 14 dagen betaald, dan krijgt u 2% korting", "2027-01-03", "980.00"],
    ["2% discount when the invoice is paid within 10 days", "2026-12-30", "980.00"],
    ["Bij betaling binnen 14 dagen mag u de kredietbeperking van € 20,00 in mindering brengen.", "2027-01-03", "980.00"],
  ];
  it.each(SAME)("%s", (text, until, pay) => expect(shown(text)).toMatchObject({ until, pay }));

  // The lines that stand on nearly every bill, right beside the offer: they say nothing about it.
  it.each(["Totaal inclusief btw € 1.000,00", "Total incl. 21% VAT EUR 1,000.00", "Totaal incl. btw", "Bedragen exclusief btw", "Invoice no. 2026-14", "Factuurdatum 20-12-2026", "Op al onze leveringen zijn onze voorwaarden van toepassing.", "Bij niet tijdige betaling is rente verschuldigd.", "Bij niet tijdige betaling zijn incassokosten verschuldigd.", "Deze factuur is digitaal opgemaakt.", "Gelieve het totaal over te maken onder vermelding van het factuurnummer."])("beside %s it still stands", (l) => {
    expect(shown(`${NL}\n${l}`), "after").toMatchObject({ keep: "20.00" });
    expect(shown(`${l}\n${NL}`), "before").toMatchObject({ keep: "20.00" });
  });

  it("a surcharge whose amount stands on its own line; with two amounts there, nothing", () => {
    const may = "Bij betaling binnen 14 dagen mag u de kredietbeperking aftrekken.";
    expect(shown(`Kredietbeperkingstoeslag 2% € 20,00\n${may}`)).toMatchObject({ kind: "surcharge", pay: "980.00" });
    expect(shown(`Kredietbeperking € 20,00\nKredietbeperking € 30,00\n${may}`)).toBeNull();
    expect(shown(may)).toBeNull();
  });
  it.each(["Kredietbeperking 2% € 20,00", "Kredietbeperking 2%   € 20,00", "Kredietbeperkingstoeslag € 20,00", "Kredietbeperking 2%   EUR 20,00", "Kredietbeperking"])("the surcharge's own line in the totals (%s) is what the offer is about", (l) => {
    expect(shown(`${l}\nBij betaling binnen 14 dagen mag u de kredietbeperking van € 20,00 aftrekken.`)).toMatchObject({ kind: "surcharge", pay: "980.00" });
  });
  it.each(["Korting € 0,00", "Korting   € 0,00", "Discount 0%", "Korting   EUR 0,00", "Discount EUR 0.00"])("a discount of nothing (%s) takes nothing off", (l) => expect(shown(`${l}\n${NL}`)).toMatchObject({ keep: "20.00" }));
  it.each(["iDEAL", "PayPal", "Betaal veilig met iDEAL of PayPal", "Open op werkdagen 08.30 - 17.00", "Factuur 2026-14, 03-12-2026", "Alleen bezorgen op werkdagen"])("a line of its own (%s) further away says nothing of the offer", (l) => {
    expect(shown(`${NL}\nOrder 4411\nPakbon 12\nContact: Jan\nTelefoon 030 123\n${l}`)).toMatchObject({ keep: "20.00" });
  });
  it("a surcharge the company may leave off is said to be one", () => expect(shown(SAME.at(-1)![0])).toMatchObject({ kind: "surcharge", keep: "20.00" }));
  it("a fraction of a cent goes to the supplier: never less to pay than the offer gives", () => {
    expect(shown(NL, { total: "33.33" })).toMatchObject({ pay: "32.67", keep: "0.66" });
  });
  it("on the last day it still stands, and the due date itself may be that day", () => {
    expect(shown(NL, {}, "2027-01-03")).not.toBeNull();
    expect(shown(NL, { due_date: "2027-01-03" })).not.toBeNull();
  });
  it("the same offer printed twice is one offer", () => expect(shown(`${NL}\n${NL}`)).toMatchObject({ keep: "20.00" }));
  it("a long document costs no time", () => {
    const t = Date.now();
    readPrintedDiscount(`bij betaling binnen ${"korting 2% bij betaling ".repeat(20_000)}`);
    expect(Date.now() - t).toBeLessThan(500);
  });
  // A structured invoice's note keeps its blanks as they are, and may hold nothing else.
  it.each([["spaces", " "], ["tabs", "\t"], ["no-break spaces", "\u00a0"], ["spaces with a dot between", " ."], ["blank lines", " \n"]])("nor does a long run of %s", (_what, one) => {
    const t = Date.now();
    expect(readPrintedDiscount(`${NL}${one.repeat(200_000 / one.length)}x`)).not.toBeNull();
    expect(Date.now() - t).toBeLessThan(1500);
  });
});
