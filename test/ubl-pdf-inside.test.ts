// An e-invoice with the supplier's PDF inside, where that very PDF is on file already (30 Dec 2026; src/ap/pdfInside.ts): it is
// a second copy, blocked as `duplicate` whatever number, date and amount it names, on arrival and on every later check, and
// nothing of it is paid. First that; then what is no copy: a PDF nobody filed, a paper that is no bill, and the first of the
// two. The company here lets Purser pay up to EUR 5,000 alone, so what is not stopped would be paid. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { recheck } from "../src/ap/inbox.js";
import { receivePeppol } from "../src/ap/peppol.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { findingNl } from "../src/ui/i18n.js";
import { pdfOf } from "./fakes/pdf.js";

const UBL = readFileSync(new URL("../fixtures/peppol/handcrafted-bergtex-invoice.xml", import.meta.url), "utf8");
const inside = (...pdfs: Buffer[]) => UBL.replace("  <cac:AccountingSupplierParty>", `${pdfs.map((p, i) => `  <cac:AdditionalDocumentReference><cbc:ID>f${i}</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="f${i}.pdf">\n${p.toString("base64").replace(/(.{76})/g, "$1\n")}\n</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>\n`).join("")}  <cac:AccountingSupplierParty>`);
/** The supplier's own paper: another number, another day and another amount than the e-invoice names. */
const PAPER = ["Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", "INVOICE BTX-9001", "Invoice date: 2 November 2026", "Due date: 30 November 2026", "Subtotal EUR 100.00", "VAT 19% EUR 19.00", "Total due EUR 119.00", "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", "Payment reference: BTX-9001"].join("\n");
const TERMS = "Bergtex Textil GmbH\nGeneral terms and conditions of sale\n1. These terms apply to every order.\n2. Goods stay ours until they are paid for.\n3. The courts of Reutlingen decide.";

async function engine() {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store), clock = { t: Date.parse("2026-11-14T10:00:00Z") }, now = () => new Date(clock.t += 1000);
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" },
    company: { name: "Signs Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "5000.00" } } as never);
  await host.seed();
  const file = async (bytes: Buffer, filename: string) => (await host.upload({ bytes, filename })).invoice!.id;
  return { db, host, file, again: (id: string) => recheck(db, { now }, [id]), of: (id: string) => apInvoice(db, id)!,
    sent: () => (db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n };
}

describe("an e-invoice whose PDF is on file already", { timeout: 60_000 }, () => {
  it("is a copy of it whatever its number, date and amount: blocked, on every later check, and never paid", async () => {
    const e = await engine(), pdf = Buffer.from(await pdfOf(PAPER)), other = Buffer.from(await pdfOf("a delivery note")), first = await e.file(pdf, "a.pdf");
    expect(e.of(first)).toMatchObject({ status: "ready", invoice_no: "BTX-9001" });
    const id = await e.file(Buffer.from(inside(other, pdf)), "a.xml"), copy = { code: "duplicate", level: "block", of: first, detail: `the PDF inside this file is on file already (${first}): this is a copy of it, and a second copy is never paid` };
    expect(e.of(id)).toMatchObject({ status: "blocked", invoice_no: "BTX-2026-PE-001", total: "797.30", findings: expect.arrayContaining([copy]) });
    expect(findingNl(copy as never)).toBe(`de pdf in dit bestand heb je al (${first}): dit is daar een kopie van, en een tweede exemplaar wordt nooit betaald`);
    const stays = async (when: string) => { expect(e.of(id), when).toMatchObject({ status: "blocked", findings: expect.arrayContaining([copy]) }); expect(await e.host.propose(id), when).toMatchObject({ ok: false }); expect(e.sent(), when).toBe(0); };
    await stays("as it came in");
    await e.again(id); await stays("checked again");
    expect(await e.host.correctInvoice({ person: "u_1", invoice_id: id, fields: { invoice_no: "BTX-9009" } })).toMatchObject({ ok: true }); await stays("corrected");
    // Nor once the first one is paid: then it would be the second payment.
    e.db.prepare("UPDATE ap_invoices SET status = 'paid' WHERE id = ?").run(first); await e.again(id); await stays("the first one paid");
  });

  it.each(["before", "after"])("the first one rejected %s it came in: it waits for an owner's look, and then for a signature", async (when) => {
    const e = await engine(), pdf = Buffer.from(await pdfOf(PAPER)), first = await e.file(pdf, "a.pdf"), no = async () => expect(await e.host.rejectInvoice({ person: "u_1", invoice_id: first, reason: "the amount was wrong", frees: [] })).toMatchObject({ ok: true });
    if (when === "before") await no();
    const id = await e.file(Buffer.from(inside(pdf)), "a.xml");
    if (when === "after") { expect(e.of(id).status).toBe("blocked"); await no(); await e.again(id); }
    const why = { code: "rejected_before", level: "review", of: first, detail: `the PDF inside this file is that of ${first}, which was rejected before; a person decides whether this one is to be paid` };
    expect(e.of(id)).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([why]) }); expect(e.of(id).findings.filter((f) => f.level === "block")).toEqual([]);
    expect(findingNl(why as never)).toBe(`de pdf in dit bestand is die van ${first}, en die is eerder afgewezen; iemand beslist of deze wel betaald wordt`);
    expect(await e.host.propose(id)).toMatchObject({ ok: false }); expect(e.sent()).toBe(0);
    expect(await e.host.clearInvoiceHold({ person: "u_owner", invoice_id: id, note: "compared it with our order", hold_sha256: holdAsked(e.of(id)).hold_sha256 })).toMatchObject({ ok: true });
    await e.again(id); expect(e.of(id).status).toBe("ready");
    const r = await e.host.propose(id);
    expect(r).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } }); expect(r).not.toHaveProperty("alone"); expect(e.sent()).toBe(0);
  });

  it("a PDF nobody filed, and general terms that go with every invoice, make no copy", async () => {
    const e = await engine(), terms = Buffer.from(await pdfOf(TERMS));
    expect(e.of(await e.file(terms, "terms.pdf")).doc_kind).toBe("other");
    const id = await e.file(Buffer.from(inside(terms, Buffer.from(await pdfOf(PAPER)))), "a.xml");
    expect(e.of(id).findings.filter((f) => f.level === "block")).toEqual([]);
    expect(e.of(id).status).toBe("ready");
  });

  it("the first of the two stays as it is when the PDF comes in after it", async () => {
    // The PDF with the e-invoice's own number: that one is the copy, as any second paper with a number on file.
    const e = await engine(), pdf = Buffer.from(await pdfOf(PAPER.replaceAll("BTX-9001", "BTX-2026-PE-001"))), id = await e.file(Buffer.from(inside(pdf)), "a.xml");
    const second = await e.file(pdf, "a.pdf"); await e.again(id);
    expect(e.of(id).status).toBe("ready"); expect(e.of(id).findings.map((f) => f.code)).not.toContain("duplicate");
    expect(e.of(second).status).not.toBe("ready"); expect(e.of(second).findings).toContainEqual(expect.objectContaining({ of: id }));
    expect(await e.host.propose(second)).toMatchObject({ ok: false });
  });

  it("the reader hands on the hash of what is inside and nothing of it", () => {
    const r = receivePeppol(inside(Buffer.from("%PDF-1.4 secret words")));
    expect(r.inside).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)]);
    expect(JSON.stringify(r)).not.toContain("secret words");
    expect(receivePeppol(UBL)).not.toHaveProperty("inside");
  });
});
