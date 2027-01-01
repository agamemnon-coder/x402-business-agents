// The payment reference, read whole (22 Dec 2026, src/ap/paymentRef.ts): "5000 0567 8901 2345" was read as "5000", and
// the payment went out with it. Refusals first: a Dutch, Belgian or RF reference whose own check fails holds the invoice;
// the next word or number on the line is never read into it; what was signed before hashes to what it did.
import "./support/fixedDay.js";
import { describe, expect, it } from "vitest";
import { dutchAddsUp, REFERENCE_WRONG, referenceHeld, referenceIn } from "../src/ap/paymentRef.js";
import { parseApFallback } from "../src/ap/reading.js";
import { codeFindings, codeRequires, type InvoiceCase } from "../src/ap/checkerCore.js";
import { useDocStore } from "../src/ap/docStore.js";
import { recheck } from "../src/ap/inbox.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const NL = "5000 0567 8901 2345", BE = "+++090/9337/55493+++", RF = "RF18 5390 0754 7034";
const doc = (line: string) => `Bergtex Textil GmbH\nInvoice BTX-2026-21\nInvoice date: 2 November 2026\n${line}\nTotal EUR 119.00\nIBAN DE89 3704 0044 0532 0130 00\n`;

const caseFor = (text: string): InvoiceCase => ({
  invoice: { id: null, reading: parseApFallback(text), text, receivedAt: null, accountSha256: null }, company: { name: "Northwind Outdoor (test)" },
  policy: { aloneLimit: { currency: "EUR", amount: "500.00" }, cashFloors: {}, payees: { allowed: [], blocked: [] }, currencies: ["EUR"] },
  suppliers: [], history: [], alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: null, today: "2026-11-08",
});

/** The engine with the stand-in bank, and one invoice in it. */
async function engine(text: string) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) };
  const host = new EngineHost({ db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Ref Co", lang: "en" }, vault: null, feed: null } as never);
  await host.seed();
  const id = (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!.id;
  return { db, bank, host, id };
}

describe("wrong: held", () => {
  it.each([
    ["Dutch, two digits changed places", "Betalingskenmerk: 5000 0567 8901 2354"], ["Dutch, without a colon", "Betalingskenmerk 5000 0567 8901 2354"],
    ["Belgian", "Mededeling: +++090/9337/55494+++"], ["Belgian, with no label", "+++090/9337/55494+++"], ["RF", "Payment reference: RF19 5390 0754 7034"],
  ])("%s", (_n, line) => {
    const r = parseApFallback(doc(line));
    const why = referenceHeld(r.reference, r.invoice_no, doc(line));
    // The sentence, then what is wrong with this number in plain words.
    expect(why).toMatch(/^The payment reference does not add up\. In \S.* and (?:it does|they do) not match\. Compare it with the document\.$/);
  });

  it("held by the checks, below every limit, in the exact sentence", () => {
    const c = caseFor(doc("Betalingskenmerk: 5000 0567 8901 2354"));
    const f = codeFindings(c);
    expect(f.filter((x) => x.code === "reference_wrong")).toEqual([{ code: "reference_wrong", level: "review", detail: "The payment reference does not add up. In 5000 0567 8901 2354 the first digit checks the other fifteen, and it does not match. Compare it with the document." }]);
    expect(codeRequires(c, f).action).toBe("hold");
  });

  it("a model that mends the printed one, or reads one that adds up as another, is held too", () => {
    expect(referenceHeld("5000056789012345", "BTX-2026-21", doc("Betalingskenmerk: 5000 0567 8901 2354"))).toContain(REFERENCE_WRONG);
    expect(referenceHeld("5000", "BTX-2026-21", doc(`Betalingskenmerk: ${NL}`))).toContain(REFERENCE_WRONG);
  });
});

describe("read whole, and no further", () => {
  it.each([
    [`Betalingskenmerk: ${NL}`, "5000056789012345"], [`Betalingskenmerk ${NL}`, "5000056789012345"], [`Payment reference: ${NL} 1850`, "5000056789012345"],
    [`Betalingskenmerk: ${NL} IBAN NL91 ABNA 0417 1643 00`, "5000056789012345"], [`Betalingskenmerk: ${NL} 119,00`, "5000056789012345"], [`Betalingskenmerk:\n${NL}`, "5000056789012345"],
    [`Mededeling: ${BE} Bedrag 119,00`, BE], ["Gestructureerde mededeling ***090/9337/55493***", BE],
    [`Payment reference: ${RF}`, "RF18539007547034"], [`Payment reference: ${RF} IBAN DE89`, "RF18539007547034"], [`Payment reference ${RF} 2026`, "RF18539007547034"],
    ["Payment reference: 1234 5678 9012 3456 7890", "1234 5678 9012 3456 7890"], ["Ref: 1234 5678", "1234 5678"],
    ["Payment reference: INV-2026-11 Due date: 30 Nov 2026", "INV-2026-11"], ["Payment reference: INV-2026-11 119.00", "INV-2026-11"], ["Payment reference: 12345 1,850.00", "12345"], ["Ref: 12345 2026", "12345"],
    ["Verwendungszweck: Rechnung 4711", "Rechnung 4711"],
    // A label that starts a sentence, and a word that only begins like one.
    ["Payment reference required on every payment", "BTX-2026-21"], ["Reflective safety vests: 12", "BTX-2026-21"], ["Reference 12345678", "BTX-2026-21"],
  ])("%s", (line, want) => { expect(parseApFallback(doc(line)).reference).toBe(want); });

  it("plain text is never checked: a 16-digit number that no Dutch label names, an invoice number that begins with RF", () => {
    expect(referenceHeld("1234567890123456", "BTX-2026-21", doc("Payment reference: 1234 5678 9012 3456"))).toBeNull();
    expect(referenceHeld("RF20-26001", "RF20-26001", doc("Payment reference: RF20-26001"))).toBeNull();
    expect(referenceHeld("BTX-2026-21", "BTX-2026-21", doc(""))).toBeNull();
    for (const [line, r] of [[`Betalingskenmerk: ${NL}`, "5000056789012345"], [`Mededeling: ${BE}`, "090/9337/55493"], [`Payment reference: ${RF}`, "RF18539007547034"]] as const) expect(referenceHeld(r, "BTX-2026-21", doc(line))).toBeNull();
  });

  it("the Dutch check: a changed digit in any place is found", () => {
    const d = NL.replace(/ /g, "");
    expect(dutchAddsUp(d)).toBe(true);
    for (let i = 0; i < 16; i++) expect(dutchAddsUp(d.slice(0, i) + String((Number(d[i]) + 1) % 10) + d.slice(i + 1))).toBe(false);
  });

  it("no document is slow to read", () => {
    const t = Date.now();
    referenceIn(`Payment reference: ${"1234 ".repeat(20_000)}x\n`.repeat(3) + "+++".repeat(20_000) + `RF18 ${"A1B2 ".repeat(20_000)}`);
    expect(Date.now() - t).toBeLessThan(2_000);
  });
});

describe("what was signed before", () => {
  it("a payment filed with the reference as it was read then keeps its terms and their hash, whatever is read now", async () => {
    const { payApInvoice } = await import("../src/ap/pay.js");
    const line = `Payment reference: ${NL}`;
    const e = await engine(EN.replace(/^IBAN/m, `${line}\nIBAN`));
    // As it was read before today: up to the first space.
    const old = { ...apInvoice(e.db, e.id)!.reading, reference: "5000" };
    e.db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(JSON.stringify(old), e.id);
    expect((await payApInvoice(e.db, e.bank, e.id)).kind).toBe("proposed");
    const p = () => e.db.prepare("SELECT terms_json, terms_sha256, status FROM proposals ORDER BY rowid DESC LIMIT 1").get() as { terms_json: string; terms_sha256: string; status: string };
    const before = p();
    expect((JSON.parse(before.terms_json) as { reference?: string }).reference).toBe("5000");
    await recheck(e.db, {}, [e.id]);
    expect(p()).toEqual(before);
    expect(apInvoice(e.db, e.id)!.status).toBe("waiting_cfo");
  });

  it("not signed yet: checked again, it is held, and a person types the right one", async () => {
    const e = await engine(EN.replace(/^IBAN/m, `Payment reference: ${NL}\nIBAN`));
    const inv = apInvoice(e.db, e.id)!;
    expect(inv.reading.reference).toBe("5000056789012345");
    e.db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(JSON.stringify({ ...inv.reading, reference: "5000" }), e.id);
    await recheck(e.db, {}, [e.id]);
    expect(apInvoice(e.db, e.id)!.findings.find((f) => f.code === "reference_wrong")).toMatchObject({ level: "review" });
    const fixed = await e.host.correctInvoice({ person: "u_owner1", invoice_id: e.id, fields: { reference: NL } });
    expect(fixed.ok).toBe(true);
    const now = apInvoice(e.db, e.id)!;
    expect(now.reading.reference).toBe(NL);
    expect(now.findings.map((f) => f.code)).not.toContain("reference_wrong");
    expect(now.status).toBe("needs_review");
  });
});
