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
