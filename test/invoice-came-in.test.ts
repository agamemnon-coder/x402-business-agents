// 24 Dec 2026, a review: an invoice that prints "Payment received EUR 185.00 - balance EUR 0.00" was ready to pay, and code
// alone approved it, because the last amount on the line was read and a model had called the document an invoice. A line that
// says a payment came in now always holds the invoice, whoever labelled it, but for a payment of nothing. Every refusal here
// goes the whole way: the document is filed, with a model that says invoice, and its payment is asked for.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ruleSignals } from "../src/ap/classify.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { holdWays } from "../src/lib/holdClear.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { paidClaim } from "../src/policy/paidClaim.js";
import { clientI18n } from "../src/ui/i18n.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";

const now = new Date("2026-11-04T10:00:00Z");
/** A model that calls every document an invoice, and reads what its own lines say. */
const invoiceSaid = {
  ask: async (a: { role: string }, fallback: () => unknown) => (a.role === "classify" ? { value: { kind: "invoice" }, source: "claude", model: "claude-haiku-5-5" }
    : a.role === "act" ? { value: fallback(), source: "claude", model: "claude-sonnet-5-5" } : { value: fallback(), source: "fallback", model: null, note: "no key" }),
} as unknown as Asker;

let dir: string, db: DB, awx: FakeAirwallex, deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-came-in-"));
  db = openDb(":memory:"); awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setSystemDefaultAloneLimit(db, "500.00", now);
  deps = { dir, reader: invoiceSaid, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** An invoice of EUR 185.00, below the limit up to which code pays alone. */
const SMALL = EN.replace("1,554.62", "155.46").replace("295.38", "29.54").replace("1,850.00", "185.00");
const file = async (text: string) => {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "x.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return apInvoice(db, out.invoice.id)!;
};
const at = (id: string) => apInvoice(db, id)!;
const held = (id: string) => at(id).findings.filter((f) => f.level === "review").map((f) => f.code);
const proposals = () => (db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment')").get() as { n: number }).n;

/** The payment of the whole total, or one whose amount the line does not say: never code's to pay. */
const PAID = [
  "Payment received EUR 185.00 - balance EUR 0.00", "Betaling ontvangen: \u20ac 185,00, openstaand \u20ac 0,00", "Payment received: EUR 185", "Payment received with thanks", "Betaling ontvangen, dank u",
  "Payment received by card on 3 November 2026", "Betaling ontvangen via iDEAL", "Voldaan per iDEAL", "Betaald per pin",
  // The same said otherwise: by its date, below a label, with the amount in whole euros, by another way, in German and French.
  "Betaling ontvangen: 185 euro", "Payment received \u20ac185,-", "Uw betaling is ontvangen", "Status: payment received", "03-11-2026 Betaling ontvangen \u20ac 185,00", "payment received EUR 185.00", "Payment received: EUR 1.8.5", "Payment received (balance EUR 0.00)",
  "Zahlung dankend erhalten", "Paiement re\u00e7u, merci", "Voldaan", "Voldaan op 03-11-2026", "Betaald: \u20ac 185,00", "Paid by credit card", "Amount paid EUR 185.00", "Factuur voldaan via Mollie", "Bezahlt per \u00dcberweisung", "Pay\u00e9 par carte", "Contant voldaan", "Paid in cash at the till",
  "Betaald per pin, openstaand \u20ac 0,00",
  "Wij hebben uw betaling van \u20ac 185,00 ontvangen", "We have received your payment, thank you", "Received with thanks EUR 185.00", "Payment of EUR 185.00 received", "EUR 185.00 payment received", "\u20ac 185,00 voldaan",
  "Betaling: ontvangen", "Payment status: received", "PAYMENT RECEIVED - THANK YOU", "Paid with thanks", "Voldaan, bedankt", "Received with thanks",
];
/** Less than the total: the rest is still asked for, and a person says how much that is. */
const PART: [string, string][] = [["Betaling ontvangen: 50 euro", "50.00"], ["Payment received: EUR 50", "50.00"], ["Payment received EUR 50.00 - balance EUR 135.00", "50.00"], ["Deelbetaling ontvangen: \u20ac 50,00", "50.00"], ["Betaling ontvangen op 01-10-2026 \u20ac 50,00", "50.00"], ["Betaling ontvangen:\n\u20ac 50,00", "50.00"], ["Betaling van \u20ac 50,00 ontvangen", "50.00"], ["EUR 50.00 payment received", "50.00"]];
/** Nothing came in, or not on this invoice. */
const NOTHING = ["Betaling ontvangen: \u20ac 0,00", "Payment received: EUR 0.00", "Payment received: EUR 0", "Payment received EUR 0.00, balance EUR 185.00", "Betaald: \u20ac 0,00", "Amount paid: EUR 0.00", "Betaald per pin \u20ac 0,00", "\u20ac 0,00 betaald", "Betaald \u20ac 0,00, te betalen \u20ac 185,00", "Total payment received in 2026: EUR 6,300.00", "Payable on receipt", "Our system will email you a receipt once payment is received.", "Paid by bank transfer within 14 days", "Payments received after 16:00 are booked the next day."];

describe("a line that says a payment came in", { timeout: 120_000 }, () => {
  it("the invoice without one is paid by code alone: what the line stops", async () => {
    const inv = await file(SMALL);
    expect(inv).toMatchObject({ status: "ready", total: "185.00", findings: [] });
    expect((await payApInvoice(db, awx, inv.id, now)).alone).toBeDefined();
  });

  it.each(PAID)("%s: held, and not paid", async (line) => {
    const inv = await file(`${SMALL}\n${line}`);
    expect(inv).toMatchObject({ status: "needs_review", doc_kind: "invoice" });
    expect(held(inv.id).some((c) => ["receipt", "receipt_words", "paid_claim"].includes(c))).toBe(true);
    await recheck(db, deps, [inv.id]);
    expect(at(inv.id).status).toBe("needs_review");
    await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay/);
    expect(proposals()).toBe(0);
  });

  it.each(PART)("%s: held, says how much came in, and a person can end it", async (line, amount) => {
    const inv = await file(`${SMALL}\n${line}`);
    expect(held(inv.id)).toEqual(["receipt_words"]);
    const f = inv.findings.find((x) => x.code === "receipt_words")!;
    expect(f.detail).toContain(`EUR ${amount} already came in`);
    expect(f.detail).toContain("pays the total");
    expect(holdWays(inv.findings)).toMatchObject({ clear: true });
    await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay/);
    // Ended by a person: the approver signs it, code alone never pays it.
    await clearReasons(db, deps, inv.id, { by: "Owner", actor: "human", note: "I asked them: the total is what is left", hold_sha256: holdAsked(at(inv.id)).hold_sha256 });
    const out = await payApInvoice(db, awx, inv.id, now);
    expect(out.kind).toBe("proposed");
    expect(out.alone).toBeUndefined();
  });

  it("50 euro on an invoice of 1,850.00 is held too", async () => {
    const inv = await file(`${EN}\nBetaling ontvangen: 50 euro`);
    expect(held(inv.id)).toEqual(["receipt_words"]);
  });

  it.each(NOTHING)("%s: nothing came in, nothing to ask about", async (line) => {
    const inv = await file(`${SMALL}\n${line}`);
    expect(inv.findings).toEqual([]);
    expect(inv.status).toBe("ready");
  });

  it("the whole total is a receipt, which no look ends; an amount code cannot read is a person's", () => {
    const of = (line: string) => ruleSignals(`${SMALL}\n${line}`);
    for (const line of ["Payment received EUR 185.00 - balance EUR 0.00", "Betaling ontvangen: \u20ac 185,00, openstaand \u20ac 0,00", "Payment received: EUR 185", "Payment received by card on 3 November 2026", "Payment received EUR 100\nPayment received EUR 85"]) expect(of(line).receipt, line).toBe("title");
    for (const line of ["Payment received: EUR 1.8.5", "Payment received (balance EUR 0.00)", "50% payment received", "Betaling ontvangen op onze rekening geldt als kwitantie."]) expect(of(line), line).toMatchObject({ receipt: "mention", received: { cents: null } });
    // The amount of nothing on the next line may be the balance: a person looks.
    expect(of("Payment received\nEUR 0.00")).toMatchObject({ receipt: "mention", received: { cents: null } });
    // The words begin a line of their own, whatever the line above ends with.
    expect(of("We send our kind regards to you\nPayment received EUR 185.00").receipt).toBe("title");
  });

  it("a claim by a way of paying is one by itself, and a way to pay is none", () => {
    for (const line of ["Voldaan per iDEAL", "Betaald met creditcard op 3 november", "Status: betaald via Mollie", "Invoice paid by card"]) expect(paidClaim(line), line).toBe(line);
    for (const line of ["Betaald parkeren \u20ac 12,00", "Payee: Bergtex Textil GmbH", "Pago por transferencia bancaria", "Te betalen per iDEAL", "Betaald per pin?", "Paid leave, November"]) expect(paidClaim(line), line).toBeNull();
  });

  it("in Dutch the register names the amount as well", () => {
    const said = (lang: "nl" | "en", detail: string) => new Function("f", `${clientI18n(lang)};return finding(f)`)({ code: "receipt_words", detail }) as string;
    const detail = "the document says that EUR 50.00 already came in: a person checks that the total is still the whole amount to pay, because Purser pays the total";
    expect(said("en", detail)).toBe("the document says that \u20ac50.00 already came in: check that the total is still the whole amount you have to pay, because Purser pays the total");
    expect(said("nl", detail.replace("EUR 50.00", "a payment"))).toMatch(/^het document zegt dat er al een betaling is ontvangen: /);
    expect(said("nl", detail).replace(/\u00a0/g, " ")).toBe("het document zegt dat \u20ac 50,00 al is ontvangen: controleer of het totaal nog het hele bedrag is dat je moet betalen, want Purser betaalt het totaal");
    expect(said("nl", "the document mentions a receipt: a person checks that this invoice is still to be paid")).toBe("noemt een betaalbewijs: controleer of hij nog betaald moet worden");
  });
});
