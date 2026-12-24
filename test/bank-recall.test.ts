// What can still be done at the bank after a wrong payment (24 Dec 2026, cloud/src/bankRecall.ts). First what it must not
// do: promise the money back, name a last day no rule names, let a supplier's text start a new line of a mail or a header.
// Then the days the SEPA rules give, over weekends and TARGET's closing days.
import { describe, expect, it } from "vitest";
import { bankAdvice, bankDraft, bankingDaysAfter, draftEml, monthsAfter, supplierDraft, WRONG_KINDS, type WrongPayment } from "../cloud/src/bankRecall.js";

const pay = (o: Partial<WrongPayment> = {}): WrongPayment => ({ proposal_id: "P-0002", kind: "invoice_payment", payee: "Bergtex Textil GmbH", amount: "350.48", currency: "EUR", reference: "BER-1", account_last4: "3000", method: "LOCAL", status: "PAID", transfer_id: "tr_4", sent_on: "2026-12-22", count_from: "2026-12-22", ...o });
const ev = { name: "purser-evidence-P-0002.json", sha256: "a".repeat(64) };

describe("what it never does", () => {
  it("names no last day outside SEPA, and none for a payment that did not go out", () => {
    for (const kind of WRONG_KINDS) {
      expect(bankAdvice(kind, pay({ method: "SWIFT" }))).toMatchObject({ until: null, answer_days: null, scheme: "other" });
      expect(bankAdvice(kind, pay({ currency: "USD" })).until).toBeNull();
      expect(bankAdvice(kind, pay({ sent_on: null, count_from: null, status: null }))).toMatchObject({ route: "not_sent", until: null });
      expect(bankAdvice(kind, pay({ status: "FAILED" })).route).toBe("not_sent");
    }
  });

  it("promises nothing in either language: no word that the money comes back", () => {
    for (const kind of WRONG_KINDS) for (const l of ["en", "nl"] as const) for (const status of ["PAID", "PROCESSING", "FAILED"]) {
      const p = pay({ status }), a = bankAdvice(kind, p), text = JSON.stringify([bankDraft(kind, p, a, l, ev), supplierDraft(kind, p, l)]);
      expect(text).not.toMatch(/guarantee|garand|will be returned|insured|verzekerd|liability|aansprakelijk|zeker terug/i);
      expect(text).toMatch(l === "en" ? /test money/ : /testgeld/);
    }
  });

  it("a supplier's name or reference cannot start a line, a header or an attachment", () => {
    const nasty = "Evil\r\nBcc: thief@example.test\r\n\r\n--purser-draft-part\u2028Pay now";
    const p = pay({ payee: nasty, reference: nasty, transfer_id: nasty });
    const d = bankDraft("fraud", p, bankAdvice("fraud", p), "en", ev);
    expect(d.subject).not.toMatch(/[\r\n\u2028]/);
    expect(d.body.split("\n").some((l) => /^(Bcc|--purser)/.test(l))).toBe(false);
    const eml = draftEml(d, { name: `x"\r\nX-Evil: 1.json`, content: "{}" });
    const head = eml.slice(0, eml.indexOf("\r\n\r\n"));
    expect(head).not.toMatch(/^(To|Bcc|Cc|X-Evil):/m);
    expect(eml).not.toMatch(/^X-Evil/m);
  });

  it("the supplier's mail carries no hash and no evidence", () => {
    for (const kind of WRONG_KINDS) expect(supplierDraft(kind, pay(), "en").body).not.toContain(ev.sha256.slice(0, 8));
  });
});

describe("the days", () => {
  it("a payment sent twice: 10 banking days, without weekends, Christmas and New Year", () => {
    // 22 Dec 2026 is a Tuesday. 23, 24, 28, 29, 30, 31 Dec, 4, 5, 6, 7 Jan.
    expect(bankingDaysAfter("2026-12-22", 10)).toBe("2027-01-07");
    expect(bankAdvice("twice", pay())).toMatchObject({ route: "recall", until: "2027-01-07", answer_days: 15, scheme: "sepa" });
  });
  it("Good Friday, Easter Monday and 1 May are no banking days", () => {
    // Easter 2027: 28 March. From Thursday 25 March, the next banking day is Tuesday 30 March.
    expect(bankingDaysAfter("2027-03-25", 1)).toBe("2027-03-30");
    expect(bankingDaysAfter("2026-04-30", 1)).toBe("2026-05-04");
  });
  it("a wrong amount, a wrong account and fraud: 13 months, on the month's last day at most", () => {
    expect(monthsAfter("2026-01-31", 13)).toBe("2027-02-28");
    for (const k of ["amount", "account", "not_owed", "fraud"] as const) expect(bankAdvice(k, pay()).until).toBe("2028-01-22");
    expect(bankAdvice("fraud", pay()).route).toBe("fraud");
    expect(bankAdvice("account", pay()).route).toBe("request");
  });
  it("still waiting at Airwallex: cancel first; the company's own bank gets the SEPA rules and no Airwallex page", () => {
    expect(bankAdvice("twice", pay({ status: "PROCESSING" })).route).toBe("cancel_first");
    const own = bankAdvice("amount", pay({ kind: "bank_file_payment", method: null, status: "FILED" }));
    expect(own).toMatchObject({ where: "own_bank", scheme: "sepa", route: "request" });
    expect(own.sources.some((s) => /airwallex/i.test(s.url))).toBe(false);
  });
  it("the .eml holds the evidence byte for byte", () => {
    const content = JSON.stringify({ naam: "Café Zoë €", n: 1 }), eml = draftEml(bankDraft("amount", pay(), bankAdvice("amount", pay()), "nl", ev), { name: ev.name, content });
    const part = eml.split("Content-Transfer-Encoding: base64\r\n\r\n")[2]!.split("\r\n--")[0]!;
    expect(Buffer.from(part, "base64").toString("utf8")).toBe(content);
    expect(eml).toContain("X-Unsent: 1");
  });
});
