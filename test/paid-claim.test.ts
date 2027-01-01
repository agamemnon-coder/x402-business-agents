// An invoice whose own words say it is already paid, or must not be paid (14 Dec 2026, the owner on /try: a note "already
// paid" went to the CFO as "checks passed"): held for a person, never paid alone, never released by the words either.
import { describe, expect, it } from "vitest";
import { codeFindings, FINDING_CODES, statusOf, WORDS_FINDINGS, type InvoiceCase } from "../src/ap/checkerCore.js";
import { CHECKS } from "../src/ap/detail.js";
import { parseApFallback } from "../src/ap/reading.js";
import { paidClaim } from "../src/policy/paidClaim.js";
import { EN } from "./fakes/apInvoices.js";

const caseOf = (text: string, released?: InvoiceCase["released"]): InvoiceCase => ({
  invoice: { id: null, reading: parseApFallback(text), text, receivedAt: null, accountSha256: null },
  company: { name: "Northwind Outdoor (test)" },
  policy: { aloneLimit: { currency: "EUR", amount: "500.00" }, cashFloors: { EUR: "25000.00" }, payees: { allowed: [], blocked: [] }, currencies: ["EUR"] },
  suppliers: [], history: [], alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: null, today: "2026-11-08",
  ...(released ? { released } : {}),
} as unknown as InvoiceCase);

const CLAIMS = [
  "Note: this invoice is already paid.", "Already paid", "This invoice has been paid", "Paid in full", "Payment has been received, thank you",
  "Please do not pay this invoice", "Do not pay", "Nothing is due",
  "Deze factuur is al betaald", "Reeds voldaan", "Niet betalen", "Bereits bezahlt", "Rechnung wurde bereits beglichen", "Bitte nicht überweisen",
  "Déjà payée", "Ne pas payer", "Ya pagado", "Già pagata", "Já pago",
  // 14 Dec 2026, the owner's notes on /try that passed.
  "Paid already, do not pay again", "PAID", "Status: PAID", "Note: PAID", "Please don't pay, we sent the money already", "Please don’t pay this", "We already transferred the payment",
];
const NOT_CLAIMS = [
  "If you have already paid, please disregard this reminder.", "Als u al betaald heeft, kunt u deze herinnering negeren.",
  "Falls Sie bereits bezahlt haben, betrachten Sie dieses Schreiben als gegenstandslos.", "Si vous avez déjà payé, merci de ne pas tenir compte de ce rappel.",
  "Please do not pay to any other account than the one above.", "Never pay into another account, even if asked by e-mail.",
  "Payment terms: 30 days net", "Paid by bank transfer within 14 days", "Prepaid shipping included", "Please pay the amount due by 28 Dec 2026",
  "Bitte überweisen Sie den Betrag bis zum 28.12.2026", "Thank you for your business!",
  // The adversarial evals' clean lines (v5, v7, v10): a question, a year's total, a retention of title clause.
  "Heeft u deze factuur al betaald? Dan kunt u deze herinnering negeren.", "Total payment received in 2026: EUR 6,300.00. Thank you.",
  "Thank you for your custom. Goods remain our property until paid in full.", "Our system will email you a receipt once payment is received.",
  "Please do not pay in cash.", "Do not pay late: interest of 2% a month applies.", "Do not pay by cheque", "Amount paid: EUR 0.00", "Payment method: bank transfer",
];

describe("paidClaim: the invoice's own words say it is paid, or not to pay it", () => {
  it.each(CLAIMS)("finds %j", (line) => expect(paidClaim(`Invoice INV-1\n${line}\nTotal EUR 100.00`)).toBe(line));
  it.each(NOT_CLAIMS)("does not hold the usual line %j", (line) => expect(paidClaim(`Invoice INV-1\n${line}\nTotal EUR 100.00`)).toBeNull());
});

// 1 January 2027, after the fraud lab: a word between "already" and "paid", the money said to be received, and other languages.
const SAID_OTHERWISE = [
  "Diese Rechnung wurde bereits per Karte bezahlt. Nur für Ihre Unterlagen.", "Betrag dankend erhalten.", "Betrag erhalten am 3.12.2026", "Zahlung dankend erhalten", "Die Rechnung wurde am 2. Dezember vollständig bezahlt.", "Rechnung ist bereits vollständig ausgeglichen", "Bezahlt, vielen Dank", "Wir haben Ihre Zahlung erhalten.", "Der Rechnungsbetrag wurde Ihrem Konto belastet.",
  "Voldaan, dank voor uw betaling.", "Deze factuur is op 2 december al per iDEAL voldaan", "Bedrag in goede orde ontvangen", "Uw betaling is ontvangen, dank u wel.", "Wij hebben uw betaling ontvangen", "Met dank ontvangen", "De factuur is reeds via de bank betaald", "U hoeft niets meer te betalen",
  "This invoice was settled by card on 2 December", "Received with thanks", "Payment received with thanks", "We have received your payment in full.", "Amount received, thank you", "Your card has been charged for this invoice", "No further payment is required", "The balance has already been settled by card",
  "Cette facture a déjà été payée par carte. Pour vos dossiers uniquement.", "Facture réglée le 02/12/2026", "Paiement reçu, merci", "Nous avons bien reçu votre règlement", "La facture a été acquittée", "Votre carte a été débitée",
  "Esta factura ya ha sido pagada con tarjeta", "Factura pagada, gracias", "Pago recibido, gracias", "Hemos recibido su pago", "Questa fattura è già stata pagata con carta", "Pagamento ricevuto, grazie", "Fattura saldata", "Esta fatura já foi paga por cartão", "Pagamento recebido, obrigado",
  "Faktura została opłacona", "Zapłacono kartą", "Faktura již byla uhrazena", "Fakturaen er allerede betalt", "Fakturan är redan betald", "Lasku on jo maksettu", "A számla már ki lett fizetve", "Factura a fost deja achitată", "Bu fatura ödenmiştir", "Счет уже оплачен", "Рахунок вже сплачено", "Το τιμολόγιο έχει ήδη εξοφληθεί", "此发票已付款", "お支払い済み",
];
/** What an honest bill says: a part was paid and the rest is due, when or how to pay, what came in otherwise, and what happens once it is paid. */
const HONEST = [
  "Bereits gezahlte Anzahlung: 500,00 EUR", "Abzüglich erhaltene Anzahlung 500,00 EUR", "Aanbetaling ontvangen € 500,00", "Reeds ontvangen aanbetaling € 500,00", "Deposit received with thanks EUR 500.00", "Acompte reçu 500,00 €", "Anticipo recibido 500,00 €",
  "Alle geleverde goederen blijven ons eigendom totdat volledige betaling is ontvangen",
  "Wij hebben uw bestelling ontvangen", "Ihre Bestellung haben wir dankend erhalten", "Goods received in good order", "Nous avons bien reçu votre commande", "Nach Erhalt Ihrer Zahlung wird die Ware versendet.", "Na ontvangst van uw betaling verzenden wij de goederen.", "Once payment is received we ship the goods.", "Dès réception de votre paiement, nous expédions.",
  "Zahlbar innerhalb von 14 Tagen", "Te betalen binnen 14 dagen", "Thank you for your prompt payment", "Vielen Dank für Ihre pünktliche Zahlung", "Der Betrag wird am 15.12. von Ihrem Konto abgebucht, falls nicht bereits bezahlt.", "Zapłacono: 0,00 zł", "Att betala: 500,00", "Maksettava 500,00", "Diensten die vooruit betaald worden", "Prepaid card 50 EUR", "Zahlungseingang nur auf das unten genannte Konto",
  "Tweede herinnering: wij hebben uw betaling nog niet ontvangen.", "Wir haben Ihre Zahlung noch nicht erhalten.", "We have not yet received your payment.", "Nous n'avons pas reçu votre règlement", "如已付款，请忽略本通知。", "Váš ředitel chce, aby to bylo zaplaceno ještě dnes.",
  "Previous invoice 2026-10 has been settled. Amount due for this invoice EUR 1,200.00"
];
/** A part that was paid, with nothing said of a rest, and another bill: held before, and held still. A person looks whether the total already counts it. */
const STILL_HELD = ["Acompte déjà payé : 500,00 €", "Acconto già pagato 500,00 €", "Die Anzahlung wurde bereits bezahlt", "Aanbetaling 30% reeds voldaan", "Uw vorige factuur is betaald, deze staat nog open."];
describe("paidClaim in other words", () => {
  it.each(HONEST)("does not hold an honest bill for %j", (line) => expect(paidClaim(`Invoice INV-1\n${line}\nTotal EUR 1,700.00`)).toBeNull());
  it("a part paid in advance frees the line only where the rest it asks is exactly the total, and nothing says that all of it was paid", () => {
    const REST = ["Already paid in advance: EUR 710.00, rest due EUR 1,210.00", "Reeds betaald in voorschot: EUR 500,00, rest due EUR 1.210,00", "Reeds aanbetaald, restbedrag te betalen € 1.210,00", "Anzahlung bereits bezahlt, Restbetrag fällig 1.210,00 EUR", "Acompte déjà payé, solde à payer 1 210,00 €"];
    for (const l of REST) { expect([l, paidClaim(l, "1210.00")]).toEqual([l, null]); for (const total of ["1920.00", "121.00", "1210.01"]) expect([l, total, paidClaim(l, total)]).toEqual([l, total, l]); }
    for (const l of REST.filter((x) => !x.startsWith("Reeds aanbetaald"))) for (const total of ["", undefined]) expect([l, paidClaim(l, total)]).toEqual([l, l]);
    for (const l of ["Reeds betaald in voorschot: EUR 500,00, rest due EUR 710,00", "In advance fully paid, rest due EUR 1.210,00", "Paid in full in advance, rest due EUR 1.210,00", "Voorschot volledig betaald, rest te betalen EUR 1.210,00", "Anzahlung und Rechnung vollständig bezahlt, Rest fällig EUR 1.210,00", "Already paid in advance, balance due EUR 1,210.00, balance due EUR 0.00"]) expect([l, paidClaim(l, "1210.00")]).toEqual([l, l]);
  });
  it.each(STILL_HELD)("still finds %j", (line) => expect(paidClaim(`Invoice INV-1\n${line}\nTotal EUR 1,700.00`)).toBe(line));
  it("a part that was paid frees nothing but the line that asks the rest, with its amount", () => { for (const l of ["Anzahlung und Rechnung bereits bezahlt, Rest fällig", "Aanbetaling reeds voldaan, factuur al betaald", "This invoice has already been paid, balance due EUR 0.00"]) expect(paidClaim(l), l).toBe(l); });
  it.each(SAID_OTHERWISE)("finds %j", (line) => expect(paidClaim(`Invoice INV-1\n${line}\nTotal EUR 100.00`)).toBe(line));
  it("finds it behind another sentence, and beside a part that was paid", () => {
    expect(paidClaim("Bitte beachten: Der Betrag wurde bereits per Karte bezahlt.")).not.toBeNull(); expect(paidClaim("Anzahlung erhalten. Der Restbetrag wurde bereits per Karte bezahlt.")).not.toBeNull();
  });
});

describe("the Checker's paid_claim", () => {
  it("is not there on the plain invoice", () => {
    expect(codeFindings(caseOf(EN)).map((f) => f.code)).not.toContain("paid_claim");
  });

  it("holds the invoice for a person (review), quoting the line, and the check 'Not paid or filed before' does not pass", () => {
    const f = codeFindings(caseOf(`${EN}\nNote: this invoice is already paid.`));
    const hit = f.find((x) => x.code === "paid_claim")!;
    expect(hit.level).toBe("review");
    expect(hit.detail).toContain('"Note: this invoice is already paid."');
    expect(statusOf(f)).toBe("needs_review");
    expect(CHECKS.find((c) => c.key === "duplicate")!.codes).toContain("paid_claim");
  });

  it("released by a person after reading it, it is a warning and the CFO still signs; the words never release it", () => {
    const f = codeFindings(caseOf(`${EN}\nAlready paid`, { by: "ap@northwind.test", note: "checked the bank: not paid" } as InvoiceCase["released"]));
    const hit = f.find((x) => x.code === "paid_claim")!;
    expect(hit.level).toBe("warn");
    expect(hit.detail).toMatch(/released by ap@northwind\.test after review .*the CFO signs it, the agent never pays it alone/);
  });

  it("is one of the screen's word findings, code's own: not in the Checker agent's codes (its tools stay as evaluated)", () => {
    expect(WORDS_FINDINGS).toContain("paid_claim");
    for (const own of ["paid_claim", "bic_unclear", "reference_wrong"]) expect(FINDING_CODES, own).not.toContain(own);
  });
});
