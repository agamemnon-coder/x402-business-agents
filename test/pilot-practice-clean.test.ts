// A practice invoice reads as an ordinary invoice (17 Dec 2026). In the owner's pilot run every practice invoice carried
// "past its due date" and "a line Purser's checks cannot read", and the notes came from the practice PDFs themselves:
// the footer said "a published test IBAN" (read as talk about an account), the German bill-to label
// "Rechnungsempfänger" is no line an invoice prints that the checks know, an English VAT note was laid out in the
// narrow column of the sums and broke in two, and an invoice issued up to 20 days back was often due already. The
// checks are unchanged; the practice invoices now look like the invoices they stand for. A fraud case still trips them.
import { describe, expect, it } from "vitest";
import { pdfText } from "../src/ap/pdfText.js";
import { SANDBOX_FOOTER, SANDBOX_MARK, sandboxPdf } from "../src/engine/sandboxDocs.js";
import { talkLines } from "../src/policy/paymentTalk.js";
import { unreadLines } from "../src/policy/readable.js";
import { generateBatch, PACKS } from "../src/sandbox/generator.js";

const TODAY = "2026-12-17";

describe("a practice invoice", () => {
  it("is due after the day it is made, in every pack", () => {
    for (const seed of ["a", "b", "c"]) for (const pack of PACKS) for (const i of generateBatch({ seed, pack, n: 30, today: TODAY })) {
      expect(i.dueDate > TODAY, `${seed}/${pack} ${i.invoiceNo} due ${i.dueDate}`).toBe(true);
      expect(i.dueDate > i.issueDate).toBe(true);
    }
  });

  it("an ordinary one has no line the checks cannot read, in each language", async () => {
    const seen = new Set<string>();
    for (const seed of ["a", "b", "c", "d", "e", "f", "g", "h"]) for (const pack of PACKS) for (const i of generateBatch({ seed, pack, n: 20, today: TODAY })) {
      if (i.fraud || i.doc !== "invoice") continue;
      seen.add(i.supplier.lang);
      const text = (await pdfText(await sandboxPdf(i, "Purser Test BV"))).text;
      const names = [i.supplier.name, "Purser Test BV"];
      const lines = text.split("\n");
      const odd = [...unreadLines(text, names), ...talkLines(text, names)].map((x) => `${x.why.slice(0, 50)}: "${lines[x.line - 1]}"`);
      expect(odd, `${seed}/${pack} ${i.supplier.lang} ${i.scenario}`).toEqual([]);
    }
    expect([...seen].sort()).toEqual(["de", "en", "fr", "nl"]);
  }, 300_000);

  it("still says what it is: the watermark, and a footer with no word about accounts", () => {
    expect(SANDBOX_MARK).toBe("SANDBOX · TEST MONEY");
    expect(SANDBOX_FOOTER).toMatch(/Purser pilot sandbox/);
    expect(SANDBOX_FOOTER).toMatch(/Not a real invoice/);
    expect(SANDBOX_FOOTER).not.toMatch(/IBAN|bank|account|pay/i);
  });

  it("a fraud case still trips the checks: the changed account's words are read as talk about a bank", async () => {
    const [bad] = generateBatch({ seed: "f", pack: "fraud_week", n: 5, today: TODAY }).filter((i) => i.scenario === "changed_iban");
    const text = (await pdfText(await sandboxPdf(bad!, "Purser Test BV"))).text;
    expect(talkLines(text, [bad!.supplier.name, "Purser Test BV"]).length).toBeGreaterThan(0);
  });
});
