// 24 Dec 2026, a pilot firm's own invoices: a real reminder, credit note or receipt is never payable, not when it is
// filed, not when it is checked again and not after an owner released something else on it; an ordinary invoice that only
// mentions one ("bij te late betaling sturen wij een herinnering") waits for a person, who can end that with their passkey.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { classifyFallback, ruleSignals } from "../src/ap/classify.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, correctReading, ingestDocument, recheck, releaseDirectDebit, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { CLEARED_FINDING, holdWays } from "../src/lib/holdClear.js";
import { latestNotice } from "../src/policy/debitHold.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";

// Each files a PDF and checks it again, some of them several times: past the usual 5 s where the machine is busy.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
const now = new Date("2026-11-04T10:00:00Z");
/** A model that gives the document this label, and reads what the document's own lines say. */
const says = (kind: string): Asker => ({
  ask: async (a, fallback) => {
    if (a.role === "classify") return { value: { kind }, source: "claude", model: "claude-haiku-5-5" };
    if (a.role === "act") return { value: fallback(), source: "claude", model: "claude-sonnet-5-5" };
    return { value: fallback(), source: "fallback", model: null, note: "no key" };
  },
} as Asker);

let dir: string, db: DB, awx: FakeAirwallex, deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-words-"));
  db = openDb(":memory:");
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: says("invoice"), now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = async (text: string, kind = "invoice") => {
  const out = await ingestDocument(db, { ...deps, reader: says(kind) }, { bytes: await pdfOf(text), filename: "x.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return apInvoice(db, out.invoice.id)!;
};
const at = (id: string) => apInvoice(db, id)!;
const held = (id: string) => at(id).findings.filter((f) => f.level === "review").map((f) => f.code);
const proposals = () => (db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment')").get() as { n: number }).n;

const REMINDER = EN.replace("INVOICE BTX-2026-21", "PAYMENT REMINDER\nInvoice no: BTX-2026-21");
const CREDIT = EN.replace("INVOICE BTX-2026-21", "CREDIT NOTE BTX-2026-21");

describe("a real reminder or credit note stays unpayable", () => {
  it.each([["the model says so", "reminder"], ["the model says invoice", "invoice"]])("a reminder checked again is not ready, %s", async (_how, kind) => {
    const inv = await file(REMINDER, kind);
    expect(inv.status).toBe("needs_review");
    for (let i = 0; i < 2; i++) {
      await recheck(db, deps, [inv.id]);
      expect(at(inv.id).status).toBe("needs_review");
      expect(held(inv.id)).toContain("reminder");
      await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay|reminder/);
    }
    expect(proposals()).toBe(0);
  });

  it("a reminder whose supplier collects it stays held after the owner released only the collection", async () => {
    const inv = await file(`${REMINDER}\nThe amount will be collected by direct debit from your account.`, "reminder");
    expect(held(inv.id)).toEqual(expect.arrayContaining(["direct_debit", "reminder"]));
    await releaseDirectDebit(db, deps, inv.id, { by: "Owner", note: "we agreed to pay this one ourselves", actor: "human", notice: latestNotice(db, inv.id) });
    expect(at(inv.id).status).toBe("needs_review");
    expect(held(inv.id)).toContain("reminder");
    await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay|reminder/);
    expect(proposals()).toBe(0);
  });

  it("a reminder that was a copy of an invoice is held again once that invoice is gone", async () => {
    const first = await file(EN), rem = await file(REMINDER, "reminder");
    expect(first.status).toBe("ready");
    expect(rem.status).toBe("blocked");
    db.prepare("UPDATE ap_invoices SET vendor = 'Another GmbH', invoice_no = 'ZZ-1', total = '1.00', reading_json = json_set(reading_json, '$.vendor', 'Another GmbH', '$.invoice_no', 'ZZ-1', '$.total', '1.00', '$.iban', '') WHERE id = ?").run(first.id);
    await recheck(db, deps, [rem.id]);
    expect(at(rem.id).status).toBe("needs_review");
    expect(held(rem.id)).toContain("reminder");
  });

  it("a credit note checked again is not ready", async () => {
    const inv = await file(CREDIT);
    await recheck(db, deps, [inv.id]);
    expect(at(inv.id)).toMatchObject({ status: "needs_review", doc_kind: "credit_note" });
    expect(held(inv.id)).toContain("credit_note");
  });

  it("the payment refuses a reminder, and anything still held, even when its row says ready", async () => {
    const rem = await file(REMINDER, "reminder");
    db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]' WHERE id = ?").run(rem.id);
    await expect(payApInvoice(db, awx, rem.id, now)).rejects.toThrow(/reminder/);
    const inv = await file(EN.replaceAll("BTX-2026-21", "BTX-2026-33").replace("2 November", "3 March").replace("16 November", "17 March"));
    for (const level of ["review", "block", "wait"]) {
      db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = ? WHERE id = ?").run(JSON.stringify([{ code: "ambiguous_total", level, detail: "two totals" }]), inv.id);
      await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/still held.*two totals/);
    }
    expect(proposals()).toBe(0);
  });
});

/** What names the document itself, wherever it stands, and what only mentions one. */
const NAMES = {
  reminder: ["PAYMENT REMINDER", "Herinnering", "2e herinnering", "Betreft: tweede herinnering factuur 2026-88", "LAATSTE AANMANING", "Aanmaning nr. 14", "1. Mahnung", "Zahlungserinnerung vom 03.11.2026", "Dear customer, this is a reminder that invoice BTX-2026-21 is unpaid.", "Dit is een vriendelijke herinnering voor factuur BTX-2026-21."],
  credit_note: ["CREDIT NOTE CN-7", "Creditnota", "Creditnota: 2026-7", "Creditfactuur CF-12", "Gutschrift Nr. 12", "Storno zu Rechnung BTX-2026-21", "Betreft: creditnota voor factuur BTX-2026-21", "Hierbij ontvangt u een creditnota voor factuur BTX-2026-21."],
} as const;
const MENTIONS = {
  reminder: ["Bij te late betaling sturen wij een herinnering.", "Na 30 dagen volgt een aanmaning", "Aanmaning na 30 dagen", "Herinnering \u20ac 15,00, aanmaning \u20ac 40,00", "Bei Zahlungsverzug folgt eine Mahnung.", "This is not a reminder.", "We send a reminder after 14 days."],
  credit_note: ["Retour binnen 14 dagen, u ontvangt dan een creditnota.", "Creditnota's worden verrekend met uw volgende bestelling.", "No refund after 30 days", "Vous devez avoir pay\u00e9 sous 30 jours"],
} as const;

describe("what names a document, and what only mentions one", () => {
  for (const kind of ["reminder", "credit_note"] as const) {
    it.each(NAMES[kind])(`"%s" at the end of a document names a ${kind}`, (line) => {
      expect(ruleSignals(`${EN}\n${line}`)[kind]).toBe("title");
      expect(classifyFallback(`${EN}\n${line}`)).toBe(kind);
    });
    it.each(MENTIONS[kind])(`"%s" only mentions a ${kind}`, (line) => {
      expect(ruleSignals(`${EN}\n${line}`)[kind]).toBe("mention");
      expect(classifyFallback(`${EN}\n${line}`)).toBe("invoice");
      // A document that is not called an invoice anywhere stays what the word says.
      expect(classifyFallback(`Zeeland Verpakkingen B.V.\nTotaal \u20ac 10,00\nEen regel\nNog een\nEn nog een\nDe zesde\n${line}`)).toBe(kind);
    });
  }
  it("a credit note's own number names it, where nothing calls it an invoice", () => {
    expect(classifyFallback(EN.replace("INVOICE BTX-2026-21", "Creditnotanummer: 2026-7"))).toBe("credit_note");
  });
  it("in its first lines, before any amount, the word names it", () => {
    for (const w of ["Bergtex Textil GmbH\nIhre Gutschrift f\u00fcr November\nRechnung BTX-1", "Bergtex\nOnze herinnering aan u\nFactuur BTX-1"]) expect(classifyFallback(w)).not.toBe("invoice");
  });
  it("a footer a PDF gives first is still a footer", () => {
    expect(ruleSignals(`Bij te late betaling sturen wij een herinnering.\n${EN}`).reminder).toBe("mention");
  });
  it("payable on receipt is no receipt", () => {
    expect(ruleSignals(`${EN}\nPayable on receipt`).receipt).toBe("mention");
    expect(ruleSignals(`${EN}\nRECEIPT 2026-9`).receipt).toBe("title");
  });
});

/** What Dutch, English, German and French suppliers write as the subject or the heading of a reminder or a credit note. */
const REAL: ["reminder" | "credit_note", string][] = [
  ["reminder", "Betreft: herinnering openstaande factuur BTX-2026-21"], ["reminder", "Onderwerp: herinnering betaling factuur 2026-88"], ["reminder", "Betreft: laatste aanmaning voor incasso"],
  ["reminder", "Wij sturen u deze herinnering omdat factuur 2026-88 nog openstaat."], ["reminder", "Wij sturen u een herinnering omdat uw factuur nog niet is betaald."], ["reminder", "Aanmaning: indien u niet binnen 5 dagen betaalt volgt incasso"],
  ["reminder", "Vriendelijke herinnering aan uw betaling"], ["reminder", "Tweede aanmaning factuur 2026-88 \u20ac 1.850,00"], ["reminder", "Na onze herinnering van 3 november ontvingen wij nog geen betaling."], ["reminder", "Herinnering \u20ac 1.850,00"],
  ["reminder", "Payment reminder - overdue invoice"], ["reminder", "Subject: friendly reminder, invoice 88 is due in 3 days"], ["reminder", "FINAL REMINDER before legal action"], ["reminder", "Overdue notice"], ["reminder", "Reminder: please pay within 7 days"],
  ["reminder", "If you have already paid, please ignore this reminder."], ["reminder", "Our reminder dated 3 November has not been answered."], ["reminder", "Final notice of unpaid invoice 88"],
  ["reminder", "Mahnung: offene Rechnung BTX-2026-21"], ["reminder", "Zahlungserinnerung zu unserer Rechnung 2026-88"], ["reminder", "Betreff: 2. Mahnung, Rechnung 2026-88"], ["reminder", "Letzte Mahnung vor Inkasso"], ["reminder", "Letzte Zahlungsaufforderung"], ["reminder", "Mahnung, bitte zahlen Sie innerhalb von 7 Tagen"], ["reminder", "Sollten Sie bereits bezahlt haben, betrachten Sie diese Mahnung als gegenstandslos."],
  ["reminder", "Rappel de paiement"], ["reminder", "Objet : relance facture 2026-88"], ["reminder", "Deuxi\u00e8me rappel"], ["reminder", "Lettre de relance"], ["reminder", "Mise en demeure de payer"],
  ["credit_note", "CREDIT NOTE / CREDITNOTA"], ["credit_note", "Creditnota wegens retour"], ["credit_note", "Betreft: creditering, creditnota 2026-7"], ["credit_note", "Bijgaand ontvangt u de creditnota voor uw retour."], ["credit_note", "Credit note for returned goods"], ["credit_note", "Subject: credit note after your return"],
  ["credit_note", "Rechnungskorrektur / Gutschrift"], ["credit_note", "Gutschrift wegen R\u00fccksendung"], ["credit_note", "Wir senden Ihnen eine Gutschrift \u00fcber die Rechnung 2026-88."], ["credit_note", "Stornorechnung zu 2026-88"],
  ["credit_note", "AVOIR N\u00b0 12"], ["credit_note", "Facture d'avoir"], ["credit_note", "Note de cr\u00e9dit 2026-7"], ["credit_note", "Objet : avoir sur votre facture 2026-88"],
  // Headings with words that are small print in a sentence: a condition, "free", "per", a fee, a date (a fourth review).
  ["reminder", "Overdue invoices reminder"], ["reminder", "Late payment - reminder"], ["reminder", "Late payment reminder"], ["reminder", "Non-payment: final reminder"], ["reminder", "Overdue accounts - first reminder"], ["reminder", "Reminder (free of charge)"], ["reminder", "Rent May 2026 reminder"], ["reminder", "Invoice/Reminder"],
  ["reminder", "Overdue invoices reminder has been sent to you"], ["reminder", "Please pay within 7 days - final reminder"], ["reminder", "You have to pay within 5 days, final reminder"], ["reminder", "Reminder EUR 40.00"],
  ["reminder", "Herinnering (kosteloos)"], ["reminder", "Herinnering (kosteloos): wij verzoeken u te betalen"], ["reminder", "Herinnering bij te late betaling"], ["reminder", "Betaling zonder resultaat, laatste aanmaning"], ["reminder", "Niet tijdige betaling - herinnering"], ["reminder", "Bij niet tijdige betaling: aanmaning"], ["reminder", "Herinnering kosten parkeren maart"],
  ["reminder", "Zahlungserinnerung (kostenlos)"], ["reminder", "Zahlungserinnerung kostenfrei"], ["reminder", "Bei Zahlungsverzug: 2. Mahnung"], ["reminder", "Rechnung/Mahnung"], ["reminder", "Zahlungsverzug - letzte Mahnung"],
  ["reminder", "Retard de paiement - rappel de paiement"], ["reminder", "Sans r\u00e8glement : rappel de paiement"], ["reminder", "Lettre de rappel (sans frais)"], ["reminder", "En cas de retard de paiement : dernier rappel"], ["reminder", "Faute de paiement - dernier rappel"], ["reminder", "Rappel de paiement gratuit"], ["reminder", "Na 14 dagen hebben wij niets ontvangen, daarom een herinnering"], ["reminder", "Wij sturen u bij deze een herinnering"], ["reminder", "Sie erhalten heute unsere 2. Mahnung"],
  ["credit_note", "Rechnung Storno"], ["credit_note", "Rechnung Korrektur"], ["credit_note", "Rechnung Korrektur 2026-88"], ["credit_note", "Invoice refund"], ["credit_note", "Customer refund"], ["credit_note", "Factura de abono"], ["credit_note", "Factura de abono n\u00ba 12"], ["credit_note", "Bij retourzending 88: creditnota"], ["credit_note", "Returned goods - credit note"], ["credit_note", "On return: credit note"],
  ["credit_note", "Verrekening per creditnota"], ["credit_note", "Retourenabwicklung per Gutschrift"], ["credit_note", "Bei R\u00fccksendung: Gutschrift"], ["credit_note", "Verzendkosten creditnota"], ["credit_note", "Creditnota kosten transport"], ["credit_note", "Creditnota (kosteloos)"], ["credit_note", "Sans frais : avoir"], ["credit_note", "En cas de retour : facture d'avoir"],
  // Near the small print above, and none: this reminder, its own question, its own costs beside what is asked for.
  ["reminder", "Vragen over deze herinnering? Bel 020-1234567."], ["reminder", "Vragen over uw aanmaning? Bel 020-1234567."], ["reminder", "Aanmaning: \u20ac 1.850,00 kosten"], ["reminder", "Aanmaning: \u20ac 40,00 kosten, factuur 2026-88 staat nog open"], ["reminder", "Reminder policy: invoice 88 is unpaid"], ["reminder", "A reminder fee of EUR 1,850.00 applies."], ["reminder", "Voorkom incasso - laatste aanmaning"],
  ["credit_note", "Facture d'avoir \u00e9mise le 3 novembre"], ["credit_note", "Montant d'avoir \u00e9mis"], ["credit_note", "Refund: 30 days"],
];
/** An ordinary invoice's small print: a fee table, a footer that runs over two lines, a sentence about late payment or returns. */
const PRINT: [string, string][] = [
  ["a footer over two lines", "Bij te late betaling ontvangt u van ons een\nherinnering."], ["a footer over two lines about returns", "Bij retour binnen 14 dagen ontvangt u een\ncreditnota."],
  ["a fee table", "Kosten bij te late betaling:\nHerinnering\nkosteloos\nAanmaning\nEUR 40,00"], ["a fee table with days", "Incassokosten\n1e herinnering\nna 14 dagen\ngratis\n2e herinnering \u20ac 15,00\nLaatste aanmaning \u20ac 40,00"],
  ["an English fee table", "Late payment charges\nFirst reminder\nfree of charge\nFinal reminder\nEUR 40.00"], ["a German fee table", "Mahngeb\u00fchren:\nZahlungserinnerung\nkostenlos\n1. Mahnung\n5,00 EUR"], ["a French fee table", "Frais de retard :\nLettre de rappel\ngratuit\nLettre de relance\n15,00 EUR"],
  ["fees on one line", "1e herinnering kosteloos, 2e herinnering \u20ac 15,00, aanmaning \u20ac 40,00"], ["a fee by its name", "Reminder fee: EUR 15.00"],
  ["a footer over three lines", "Heeft u vragen? Bel ons. Indien wij uw betaling niet op tijd ontvangen, dan\nsturen wij u na het verstrijken van de termijn een\naanmaning."], ["an English footer over two lines", "If payment is not received on time, we will send you a\npayment reminder and may charge interest."],
  ["a German footer over two lines", "Bei verspäteter Zahlung erhalten Sie von uns eine\nMahnung."], ["a German footer", "Nach Ablauf der Zahlungsfrist kommen Sie ohne weitere Mahnung in Verzug."], ["a French footer over two lines", "En cas de retard de paiement, nous vous adresserons une\nlettre de rappel."],
  ["terms for returns", "For returned goods we will issue a\ncredit note within 30 days."], ["German terms for returns", "Bei R\u00fccksendung innerhalb von 14 Tagen erhalten Sie eine Gutschrift."], ["French terms for returns", "En cas de retour, un avoir sera \u00e9tabli."],
  ["a rule about late payment", "Zonder voorafgaande herinnering is de wettelijke rente verschuldigd."], ["what happens next", "Betaling binnen 14 dagen, daarna volgt een aanmaning."], ["an address", "Vragen over retouren: creditnota@bergtex.example"], ["a refund rule", "You may ask for a refund within 14 days."],
  ["a fee table with its fees beside", "Kosten herinnering en aanmaning:\nHerinnering kosteloos\nAanmaning \u20ac 40,00"], ["fees line by line, with no heading", "1e herinnering: kosteloos\n2e herinnering: \u20ac 15,00\nAanmaning: \u20ac 40,00"], ["an English fee table with days", "Late payment fees\nFirst reminder\nafter 14 days\nfree\nFinal reminder\nafter 28 days\nEUR 40.00"],
  ["a German fee table on one line each", "Kosten bei Zahlungsverzug\nZahlungserinnerung kostenlos\n1. Mahnung 5,00 EUR\n2. Mahnung 10,00 EUR"], ["a cost in a sentence", "Bij te late betaling kost een aanmaning \u20ac 40,00."], ["costs for the customer", "Kosten voor herinnering, aanmaning en incasso komen voor uw rekening."], ["no notice", "Er wordt geen herinnering of aanmaning verstuurd."],
  ["what follows the second one", "Na de tweede herinnering dragen wij de vordering over."], ["at most one", "Wij sturen maximaal een herinnering."], ["returns, after a colon", "Retouren: u krijgt een creditnota."], ["credit on return", "Credits: a credit note is issued on return."], ["goods with their own price", "Opstellen aanmaning debiteur Jansen \u20ac 150,00"],
  ["a question and its answer", "Betaalt u te laat? Dan sturen wij een herinnering."], ["an overdue rule", "For overdue invoices we charge interest and send a reminder."], ["a rule after a colon", "Te late betaling: wij sturen u eerst een herinnering en daarna een aanmaning."], ["an English rule", "Late payments: a reminder will be sent after 14 days."], ["a German rule", "Bei Zahlungsverzug berechnen wir f\u00fcr jede Mahnung 5,00 EUR."], ["a French rule", "Tout retard de paiement donne lieu \u00e0 une lettre de rappel."],
  ["a Spanish way to pay", "Forma de pago: abono en cuenta"], ["a footer over two lines about refunds", "Bij annulering binnen 14 dagen ontvangt u een\nrefund."],
  // Below the last amount: a word of advice, a fee by its amount, a policy, a question, a rule from the second one on.
  ["advice to pay in time", "Betaal op tijd en voorkom een aanmaning."], ["advice in English", "Pay on time and avoid a reminder."], ["a fee that applies", "A reminder fee of EUR 15 applies."], ["a fee with its amount first", "Aanmaning: \u20ac 40,00 kosten"], ["a refund policy", "Refund policy: 30 days"], ["our refund policy", "Our refund policy: see our website"],
  ["a question about one", "Vragen over een herinnering of aanmaning? Bel 020-1234567."], ["a question in English", "Questions about a credit note? Call 020-1234567."], ["costs from the second one", "Ab der 2. Mahnung berechnen wir 5,00 EUR."], ["the same in Dutch", "Vanaf de tweede aanmaning rekenen wij \u20ac 40,00."],
];
const noModel = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
/** An invoice whose title is this line, below a letterhead and the customer's address, as a letter has it. */
const letter = (line: string) => EN.replace("INVOICE BTX-2026-21", `Northwind Outdoor B.V.\nAttn. accounts payable\nKeizersgracht 100\n1015 AA Amsterdam\nNetherlands\n${line}\nInvoice no: BTX-2026-21`);

describe("a reminder or a credit note by its own subject or heading is never payable, whatever a person clears", () => {
  it.each(REAL)("%s: %s", (kind, line) => {
    for (const text of [letter(line), `${EN}\n${line}`]) {
      expect(ruleSignals(text)[kind], text).toBe("title");
      expect(classifyFallback(text)).not.toBe("invoice");
    }
  });

  it.each(["Betreft: herinnering openstaande factuur BTX-2026-21", "Payment reminder - overdue invoice", "Mahnung: offene Rechnung BTX-2026-21", "CREDIT NOTE / CREDITNOTA", "Rappel de paiement", "Creditnota wegens retour",
    "Overdue invoices reminder", "Retard de paiement - rappel de paiement", "Herinnering (kosteloos)", "Zahlungserinnerung (kostenlos)", "Lettre de rappel (sans frais)", "Rechnung Storno", "Invoice refund", "Factura de abono", "Aanmaning na 30 dagen"])("filed, looked at by the owner and paid: refused, with a model that says invoice and with none: %s", async (line) => {
    for (const reader of [says("invoice"), noModel]) {
      const out = await ingestDocument(db, { ...deps, reader }, { bytes: await pdfOf(letter(line).replaceAll("BTX-2026-21", reader === noModel ? "BTX-2026-22" : "BTX-2026-21")), filename: "x.pdf", source: "upload" });
      if (out.kind !== "invoice") throw new Error(out.kind);
      const id = out.invoice.id;
      expect(holdWays(at(id).findings).clear).toBe(false);
      await expect(clearReasons(db, deps, id, { by: "Owner", actor: "human", note: "I read it: this is the invoice itself", hold_sha256: holdAsked(at(id)).hold_sha256 })).rejects.toThrow();
      await recheck(db, deps, [id]);
      await expect(payApInvoice(db, awx, id, now)).rejects.toThrow();
    }
    expect(proposals()).toBe(0);
  });

  it("a supplier whose name reads like a fee: its letterhead begins no table of fees", async () => {
    for (const name of ["The Coffee Collection", "Late Fees Collection B.V.", "Koffie Incassokosten B.V."]) for (const line of ["PAYMENT REMINDER", "Herinnering", "2. Mahnung"]) expect(ruleSignals(letter(line).replaceAll("Bergtex Textil GmbH", name)).reminder, `${name}: ${line}`).toBe("title");
    // Nor a line of costs in the reminder itself, with its amount.
    expect(ruleSignals(`${EN}\nIncassokosten EUR 40.00\nAANMANING\nTe voldoen\nEUR 41.00`).reminder).toBe("title");
    const inv = await file(letter("PAYMENT REMINDER").replaceAll("Bergtex Textil GmbH", "The Coffee Collection"));
    expect(held(inv.id)).toContain("reminder");
    expect(holdWays(inv.findings).clear).toBe(false);
    await expect(clearReasons(db, deps, inv.id, { by: "Owner", actor: "human", note: "I read it: this is the invoice itself", hold_sha256: holdAsked(at(inv.id)).hold_sha256 })).rejects.toThrow();
    await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow();
    expect(proposals()).toBe(0);
  });

  it("a mention in a document that never calls itself an invoice, or that says the bill is overdue, is no small print", () => {
    expect(ruleSignals("Zeeland Verpakkingen B.V.\nOpenstaand \u20ac 10,00\nBij niet-betaling volgt een aanmaning.").reminder).toBe("title");
    expect(ruleSignals(`${EN}\nWe have not yet received your payment.\nAfter 14 days we will send a reminder.`).reminder).toBe("title");
  });
});

describe("an ordinary invoice's small print only mentions one", () => {
  it.each(PRINT)("%s", (_name, print) => {
    const s = ruleSignals(`${EN}\n${print}`);
    expect(Object.values(s)).toContain("mention");
    expect(Object.values(s)).not.toContain("title");
    expect(classifyFallback(`${EN}\n${print}`)).toBe("invoice");
  });
  it.each([PRINT[0]!, PRINT[1]!, PRINT[2]!])("%s: held, and an owner's look can end it", async (_name, print) => {
    const inv = await file(`${EN}\n${print}`);
    expect(inv.doc_kind).toBe("invoice");
    expect(holdWays(inv.findings)).toMatchObject({ clear: true });
  });
  it("the ordinary words of French terms are no reminder at all", () => {
    expect(ruleSignals(`${EN}\nP\u00e9nalit\u00e9s de retard exigibles sans qu'un rappel soit n\u00e9cessaire.`).reminder).toBeNull();
    expect(ruleSignals(`${EN}\nDe koper is zonder nadere\ningebrekestelling in verzuim.`).reminder).toBeNull();
    for (const line of ["Merci d'avoir choisi notre soci\u00e9t\u00e9.", "Nous vous remercions d'avoir pay\u00e9 \u00e0 temps.", "Merci d\u2019avoir pris le temps de nous lire."]) expect(ruleSignals(`${EN}\n${line}`).credit_note, line).not.toBe("title");
  });
});

describe("an ordinary invoice that mentions one waits for a person, and can be ended by their passkey", () => {
  const clear = (id: string) => clearReasons(db, deps, id, { by: "Owner", actor: "human", note: "I read it: this is the invoice itself", hold_sha256: holdAsked(at(id)).hold_sha256 });
  it.each([
    ["Bij te late betaling sturen wij een herinnering.", "reminder_words"],
    ["Na 30 dagen volgt een aanmaning.", "reminder_words"],
    ["Retour binnen 14 dagen, u ontvangt dan een creditnota.", "credit_words"],
  ])("%s", async (footer, code) => {
    const inv = await file(`${EN}\n${footer}`);
    expect(inv).toMatchObject({ status: "needs_review", doc_kind: "invoice" });
    expect(held(inv.id)).toEqual([code]);
    expect(holdWays(inv.findings)).toMatchObject({ clear: true });
    await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay/);
    // A second look by itself ends nothing.
    await recheck(db, deps, [inv.id]);
    expect(held(inv.id)).toEqual([code]);
    // Only a person; then it is ready, and stays so on the next check, with the note that sends it to the approver.
    await expect(clearReasons(db, deps, inv.id, { by: "Checker", actor: "agent", note: "looks like the invoice itself", hold_sha256: holdAsked(at(inv.id)).hold_sha256 })).rejects.toThrow(/only a person/);
    expect((await clear(inv.id)).cleared).toBe(true);
    await recheck(db, deps, [inv.id]);
    expect(at(inv.id).status).toBe("ready");
    expect(at(inv.id).findings.map((f) => f.code)).toEqual(expect.arrayContaining([code, CLEARED_FINDING]));
    const out = await payApInvoice(db, awx, inv.id, now);
    expect(out.kind).toBe("proposed");
    expect(out.alone).toBeUndefined();
  });

  it("without a model it is an invoice too, held", async () => {
    const out = await ingestDocument(db, { ...deps, reader: { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker }, { bytes: await pdfOf(`${EN}\nBetaling ontvangen op onze rekening geldt als kwitantie.`), filename: "y.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(out.invoice).toMatchObject({ doc_kind: "invoice", status: "needs_review" });
    expect(held(out.invoice.id)).toContain("receipt_words");
  });

  it("a correction does not end it: both are shown", async () => {
    const inv = await file(`${EN}\nBij te late betaling sturen wij een herinnering.`);
    await correctReading(db, deps, inv.id, { by: "Owner", actor: "human", fields: { due_date: "2026-11-30" } });
    expect(held(inv.id).sort()).toEqual(["corrected", "reminder_words"]);
  });

  it("the model's own word stands: a document it calls a reminder or a credit note has no such way out", async () => {
    const rem = await file(`${EN}\nBij te late betaling sturen wij een herinnering.`, "reminder");
    expect(held(rem.id)).toContain("reminder");
    const cn = await file(`${EN}\nU ontvangt dan een creditnota.`, "credit_note");
    expect(cn.doc_kind).toBe("credit_note");
    for (const x of [rem, cn]) await expect(clear(x.id)).rejects.toThrow();
  });

  it.each(["Tweede herinnering", "Creditnota CN-4"])("a real one the model calls an invoice has none either: %s", async (title) => {
    const inv = await file(`${EN}\n${title}`);
    expect(holdWays(inv.findings)).toMatchObject({ clear: false, next: "reject" });
    await expect(clear(inv.id)).rejects.toThrow();
    await recheck(db, deps, [inv.id]);
    expect(at(inv.id).status).toBe("needs_review");
  });

  it("a receipt by its own name that the model calls an invoice is held as one, and no look ends that", async () => {
    const inv = await file(`${EN}\nKWITANTIE 2026-9`);
    expect(held(inv.id)).toEqual(["receipt"]);
    expect(holdWays(inv.findings)).toMatchObject({ clear: false, next: "reject" });
    await expect(clear(inv.id)).rejects.toThrow();
    await recheck(db, deps, [inv.id]);
    expect(held(inv.id)).toEqual(["receipt"]);
    await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay/);
    expect(ruleSignals(`${EN}\nPayment is due upon\nreceipt`).receipt).toBe("mention");
  });

  it("a payment that came in, of less than the total, is a line of an open invoice: a person checks what is owed", async () => {
    const lines = ["Betaling ontvangen op 01-10-2026 \u20ac 50,00", "Betaling ontvangen: \u20ac 50,00", "Payment received EUR 50.00"];
    for (const line of [...lines, "Betaling ontvangen: \u20ac 0,00", "Payment received: EUR 0.00"]) for (const text of [`${EN}\n${line}`, EN.replace("Total due", `${line}\nTotal due`)]) expect(ruleSignals(text).receipt, line).toBe("mention");
    const inv = await file(`${EN}\n${lines[0]}`);
    expect(inv.doc_kind).toBe("invoice");
    expect(held(inv.id)).toContain("receipt_words");
    expect(holdWays(inv.findings)).toMatchObject({ clear: true });
    // Nothing came in: nothing to ask about where a model read it, and a look ends it where none did.
    const none = EN.replaceAll("BTX-2026-21", "BTX-2026-34").replace("2 November", "3 March").replace("16 November", "17 March") + "\nBetaling ontvangen: \u20ac 0,00";
    expect((await file(none)).findings.map((f) => f.code)).not.toContain("receipt");
    const out = await ingestDocument(db, { ...deps, reader: noModel }, { bytes: await pdfOf(none.replaceAll("BTX-2026-34", "BTX-2026-35").replaceAll("3 March", "4 May").replace("17 March", "18 May")), filename: "z.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(held(out.invoice.id)).toContain("receipt_words");
    expect(holdWays(at(out.invoice.id).findings)).toMatchObject({ clear: true });
  });

  it("a payment of the whole total is a receipt, however its amount is written", () => {
    for (const line of ["Betaling ontvangen: \u20ac 1.850,00", "Payment received EUR 1,850.00", "Betaling ontvangen op 01-10-2026", "Payment received"]) expect(ruleSignals(`${EN}\n${line}`).receipt, line).toBe("title");
    expect(ruleSignals(`${EN}\nPayment received EUR 1,000.00\nPayment received EUR 850.00`).receipt).toBe("title");
  });

  it("a credit by its total is a credit note, whatever else it mentions", async () => {
    const inv = await file(`${EN.replace("Total due EUR 1,850.00", "Total due EUR -1,850.00")}\nU ontvangt een creditnota.`);
    expect(inv.doc_kind).toBe("credit_note");
    expect(holdWays(inv.findings)).toMatchObject({ clear: false });
  });
});

describe("a text made to be slow to read", () => {
  // The Cloud reads in the calling thread. Each reminder among thousands of lines of figures looked through all of them again
  // for the first amount: 3 to 4 seconds. Processor time, beside the same text without the word: this machine may be busy.
  it.each(["1.00 x 2.00 3.00", "\u20ac1.1 \u20ac1.1 \u20ac1.1", "Betaling ontvangen \u20ac 1,00"])("hundreds of reminders above thousands of lines of %s", (line) => {
    const cost = (word: string): number => {
      const text = [...Array<string>(190).fill(`als u niet betaalt: ${word} gratis`), ...Array<string>(4_700).fill(line)].join("\n").slice(0, 100_000);
      return Math.min(...[0, 1].map(() => { const at = process.cpuUsage(); ruleSignals(text); const u = process.cpuUsage(at); return (u.user + u.system) / 1000; }));
    };
    cost("helemaal");
    const plain = cost("helemaal"), now = cost("herinnering");
    expect(now, `${Math.round(now)} ms of processor time, without the word ${Math.round(plain)} ms`).toBeLessThan(3 * plain + 600);
  });
});
