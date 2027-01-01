// An invoice whose amounts were read and whose text is far longer than an invoice's (24 Dec 2026, second review). An
// e-invoice with its general terms in the note, or a PDF filed before the bounds were there (src/ap/textBounds.ts), was
// held as "type the amounts yourself": the same amounts were refused as no change, and its payment was refused for ever.
// Now the amounts stand, the finding `not_read_in_full` holds it, and a person who read the rest ends that with their
// passkey, for exactly the reasons shown. The refusals: not before that, never by an agent, never paid alone, and what
// the e-invoice's own fields say (a factoring firm as payee) is asked too, whatever was corrected. No network, test money.
import { readFileSync } from "node:fs";
import PDFDocument from "pdfkit";
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { useDocStore } from "../src/ap/docStore.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, correctReading, ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { standInBank } from "../src/engine/standInBank.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";

const now = new Date("2026-11-13T10:00:00Z"), CODE = "not_read_in_full", ID = "AP-0001";
const XML = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8").replaceAll("DE123456789", "NL123456789B01");
const TERMS = "Algemene voorwaarden: levering geschiedt onder eigendomsvoorbehoud. ".repeat(70).trim();
const withNote = (note: string, xml = XML) => Buffer.from(xml.replace(/<cbc:Note>[^<]*</, `<cbc:Note>${note}<`));
const FACTOR = XML.replace("</cac:AccountingCustomerParty>", "</cac:AccountingCustomerParty><cac:PayeeParty><cac:PartyName><cbc:Name>Fast Factoring BV</cbc:Name></cac:PartyName></cac:PayeeParty>");
const parserOnly = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;

function ledger() {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>(), store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', '3000', ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(ibanSha("DE89370400440532013000"));
  // The agent may pay up to EUR 5,000 alone, so what waits for the CFO here waits for its hold and not for its amount.
  setSystemDefaultAloneLimit(db, "5000.00", now);
  const deps: InboxDeps = { dir: "/nonexistent", reader: parserOnly, now: () => now }, bank = standInBank(store);
  return {
    db, deps, bank,
    /** The same document with other bytes behind it, as one filed before the bounds existed. */
    longer: async () => { const long = await pdf("a@".repeat(5_000)); for (const k of docs.keys()) docs.set(k, long); },
    file: async (bytes: Buffer, filename: string) => { await ingestDocument(db, deps, { bytes, filename, source: "upload" }); return row(db); },
    fix: (fields: Record<string, string>) => correctReading(db, deps, ID, { by: "u_owner1", actor: "human", fields }),
    clear: (actor = "human", hold = holdAsked(row(db)).hold_sha256) => clearReasons(db, deps, ID, { by: "u_owner1", actor, note: "read the whole document on paper", hold_sha256: hold }),
    pay: () => payApInvoice(db, bank, ID, now),
  };
}
const row = (db: DB) => apInvoice(db, ID)!;
const stops = (db: DB) => row(db).findings.filter((f) => f.level !== "warn").map((f) => f.code).sort();
const pdf = (line = ""): Promise<Buffer> => new Promise((done) => {
  const doc = new PDFDocument({ size: [14_000, 792], info: { CreationDate: now } }), chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c)); doc.on("end", () => done(Buffer.concat(chunks)));
  doc.fontSize(11).fillColor("black"); for (const l of EN.split("\n")) doc.text(l);
  if (line) doc.fontSize(2.1).text(line, { lineBreak: false, characterSpacing: -1 });
  doc.end();
});
/** Filed for the CFO's own signature, with a line that says who read the document, and not payable by the agent alone. */
async function filed(l: ReturnType<typeof ledger>) {
  const r = await l.pay() as unknown as { proposal: { proposal_id: string } };
  expect(row(l.db).status).toBe("waiting_cfo");
  const p = l.db.prepare("SELECT status, terms_json FROM proposals WHERE proposal_id = ?").get(r.proposal.proposal_id) as { status: string; terms_json: string };
  expect(p.status).toBe("PENDING_APPROVAL");
  return { terms: JSON.parse(p.terms_json) as { amount: string; document_total_line?: string } };
}

describe("an e-invoice whose note is past the bounds", { timeout: 60_000 }, () => {
  it("its amounts stand, it is held for the note, a person says they read it, and it waits for the CFO's signature", async () => {
    const l = ledger(), plain = ledger(), was = (await plain.file(withNote("Thank you."), "plain.xml"));
    const inv = await l.file(withNote(TERMS), "e.xml");
    expect(inv).toMatchObject({ status: "needs_review", doc_kind: "invoice", total: was.total, invoice_no: was.invoice_no, reading: was.reading });
    expect(stops(l.db)).toEqual([CODE]);
    expect(inv.findings.find((f) => f.code === CODE)!.detail).toMatch(/did not read this in full.*more than 4000 characters/s);
    await expect(l.pay()).rejects.toThrow(/not ready to pay/);
    await expect(l.clear("agent")).rejects.toThrow(/an agent cannot/);
    await expect(l.clear("human", "0".repeat(64))).rejects.toThrow(/changed since you were asked/);
    expect(holdAsked(inv)).toMatchObject({ clear: true });
    expect(await l.clear()).toMatchObject({ cleared: true, invoice: { status: "ready" } });
    expect((await recheck(l.db, l.deps, [ID]))[0], "and it stays so when it is checked again").toMatchObject({ status: "ready" });
    const p = await filed(l);
    expect(p.terms.amount).toBe(was.total);
    await plain.pay();
    // Code's own checks keep it from being paid alone; the same invoice with an ordinary note passes those.
    const declined = (db: DB) => JSON.parse((db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'ap.alone_declined'").get() as { p: string }).p) as { by: string };
    expect(declined(l.db)).toMatchObject({ by: "code", why: "code's checks require ask cfo" });
    expect(declined(plain.db).by).toBe("anomaly");
  });

  it("one field corrected first: held for the note and the correction together, then the same way", async () => {
    const l = ledger();
    await l.file(withNote(TERMS), "e.xml");
    expect((await l.fix({ reference: "ABC 123" })).status).toBe("needs_review");
    expect(stops(l.db)).toEqual(["corrected", CODE]);
    await expect(l.pay()).rejects.toThrow(/not ready to pay/);
    expect(await l.clear()).toMatchObject({ cleared: true });
    await filed(l);
  });

  it("a payee who is not the seller is still among the reasons after a correction, and an owner signs for it", async () => {
    const l = ledger();
    await l.file(withNote(TERMS, FACTOR), "e.xml");
    expect(stops(l.db)).toEqual([CODE, "peppol_payee_not_seller"]);
    await l.fix({ reference: "ABC 123" });
    expect(stops(l.db)).toEqual(["corrected", CODE, "peppol_payee_not_seller"]);
    expect(holdAsked(row(l.db)).reasons.map((r) => r.detail).join("\n")).toMatch(/Fast Factoring BV/);
  });

  it("the same for one held before this rule was there, whose findings were gone once it was corrected", async () => {
    const l = ledger();
    await l.file(withNote(TERMS, FACTOR), "e.xml");
    l.db.prepare("UPDATE ap_documents SET text_chars = 0").run();
    l.db.prepare("UPDATE ap_invoices SET findings_json = ?").run(JSON.stringify([{ code: "no_text", level: "review", detail: "needs a person" }]));
    await l.fix({ reference: "ABC 123" });
    expect(stops(l.db)).toEqual(["corrected", CODE, "peppol_payee_not_seller"]);
  });

  it("found ready before the bounds were there: refused when it is paid, and held for a person", async () => {
    const l = ledger();
    await l.file(withNote(TERMS), "e.xml");
    l.db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]'").run();
    await expect(l.pay()).rejects.toThrow(/did not read this in full/);
    expect(stops(l.db)).toEqual([CODE]);
    expect((l.db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n).toBe(0);
    await l.clear();
    await filed(l);
  });

  it("a second invoice with its number is found all the same, and no look ends that", async () => {
    const l = ledger();
    await l.file(withNote("Thank you."), "first.xml");
    await ingestDocument(l.db, l.deps, { bytes: withNote(TERMS), filename: "second.xml", source: "upload" });
    expect(apInvoice(l.db, "AP-0002")).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "duplicate" })]) });
  });

  it("one the checks stopped on: held with what its XML says, checked on its fields, and it has the same way out", async () => {
    const l = ledger();
    let thrown = 0;
    l.deps.newId = () => { if (!thrown++) throw new RangeError("Maximum call stack size exceeded"); return ID; };
    const inv = await l.file(withNote("Thank you.", FACTOR), "e.xml");
    expect(inv.status).toBe("needs_review");
    expect(stops(l.db)).toEqual([CODE, "peppol_payee_not_seller"]);
    expect(inv.findings.find((f) => f.code === CODE)!.detail).toMatch(/the checks stopped on it/);
    await l.fix({ reference: "ABC 123" });
    expect(stops(l.db)).toEqual(["corrected", CODE, "peppol_payee_not_seller"]);
    expect(await l.clear()).toMatchObject({ cleared: true });
    await filed(l);
  });
});

describe("a PDF read before the bounds were there, whose text is past them", { timeout: 60_000 }, () => {
  it("refused when it is paid, held, answered by a person, filed for the CFO's signature", async () => {
    const l = ledger(), was = await l.file(await pdf(), "old.pdf");
    expect(was.status).toBe("ready");
    await l.longer();
    await expect(l.pay()).rejects.toThrow(/did not read this in full/);
    expect(row(l.db)).toMatchObject({ status: "needs_review", total: was.total, reading: was.reading });
    expect(stops(l.db)).toEqual([CODE]);
    expect(await l.clear()).toMatchObject({ cleared: true, invoice: { status: "ready" } });
    const p = await filed(l);
    expect(p.terms.document_total_line).toMatch(/not read in full: EUR 1850\.00/);
  });

  it("the same with a field corrected, and a check again leaves it as the person left it", async () => {
    const l = ledger();
    await l.file(await pdf(), "old.pdf");
    await l.longer();
    await recheck(l.db, l.deps, [ID]);
    expect(stops(l.db)).toEqual([CODE]);
    await l.fix({ due_date: "2026-12-20" });
    expect(stops(l.db)).toEqual(["corrected", CODE]);
    expect(await l.clear()).toMatchObject({ cleared: true });
    await recheck(l.db, l.deps, [ID]);
    await filed(l);
  });

  it("what its words were held for before is not over because they are not read now", async () => {
    const l = ledger();
    await l.file(await pdf(), "old.pdf");
    const before = [{ code: "paid_claim", level: "review", detail: "the invoice says it is already paid: \"betaald\"" }, { code: "hidden_text", level: "review", detail: "hidden" }, { code: "text_not_read", level: "warn", detail: "a line" }];
    l.db.prepare("UPDATE ap_invoices SET status = 'needs_review', findings_json = ?").run(JSON.stringify(before));
    await l.longer();
    await recheck(l.db, l.deps, [ID]);
    expect(row(l.db).findings.map((f) => f.code).sort()).toEqual(["hidden_text", CODE, "paid_claim", "text_not_read"]);
  });
});

describe("a copy of it a few euros dearer, on the same day under another number", { timeout: 60_000 }, () => {
  // The lines of the one whose note is past the bounds were not read: that is not the same as "it has none" (24 Dec 2026).
  const dearer = (xml: string) => [["BTX-2026-PE-001", "BTX-2026-PE-977"], ["500.00", "502.00"], ["650.00", "652.00"], ["670.00", "672.00"], ["127.30", "127.68"], ["797.30", "799.68"]].reduce((x, [from, to]) => x.replaceAll(from!, to!), xml)
    .replace(/(502\.00[\s\S]*?PriceAmount currencyID="EUR">)50\.00/, "$150.20");
  const second = async (l: ReturnType<typeof ledger>, first: Buffer, then: Buffer) => {
    await l.file(first, "first.xml");
    await ingestDocument(l.db, l.deps, { bytes: then, filename: "second.xml", source: "upload" });
    const twin = () => apInvoice(l.db, "AP-0002")!.findings.filter((f) => f.code === "possible_duplicate").map((f) => f.twin_of);
    const was = twin();
    await recheck(l.db, l.deps, ["AP-0002"]);
    expect(twin()).toEqual(was);
    return was;
  };
  it("is asked about, whichever of the two was not read in full", async () => {
    expect(apInvoice((await (async () => { const l = ledger(); await l.file(Buffer.from(dearer(XML)), "x.xml"); return l; })()).db, ID)!.findings).toEqual([]);
    expect(await second(ledger(), withNote("Thank you."), withNote("Thank you.", dearer(XML)))).toEqual([ID]);
    expect(await second(ledger(), withNote("Thank you."), withNote("Thank you.", dearer(XML).replaceAll("Stuff sacks", "Tent pegs"))), "both read, and other goods").toEqual([]);
    expect(await second(ledger(), withNote(TERMS), withNote("Thank you.", XML.replaceAll("BTX-2026-PE-001", "BTX-2026-PE-977").replaceAll("2026-11-13", "2026-10-01"))), "the same total is found as before").toEqual([ID]);
    expect(await second(ledger(), withNote(TERMS), withNote("Thank you.", dearer(XML)))).toEqual([ID]);
    expect(await second(ledger(), withNote("Thank you."), withNote(TERMS, dearer(XML)))).toEqual([ID]);
  });
});

it("the finding has its own words in both languages, and they do not ask to type what was read", () => {
  for (const m of [MESSAGES.en, MESSAGES.nl] as unknown as Record<string, string>[]) { expect(m[`finding.${CODE}`]).toBeTruthy(); expect(m[`finding.${CODE}`]).not.toMatch(/Type the|Typ de/); }
});
