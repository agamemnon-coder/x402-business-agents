// What a person's own device says of the PDF a test is made from (28 Dec 2026; cloud/src/sandboxRoutes.ts seen_on_device,
// src/ap/inbox.ts deviceFinding): it holds the practice invoice for a person and names why, on every check. There is no word
// for "nothing found", nothing sent later takes it away, and a test never opens the way in for the company's own invoices.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_IBANS } from "../cloud/src/pilot.js";
import { deviceFindings, DEVICE_WHYS, ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { HIDDEN_WHYS, SEEN_WHYS, scanPdfText, type PdfLib } from "../src/ap/pdfHidden.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy, getResolvedPDFJS } from "unpdf";
import { ownPdf, plumber, withHiddenNote } from "./fakes/ownInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Inv { id: string; status: string; payable: boolean; findings: { code: string; level: string; message: string }[] }

describe("what the device saw", () => {
  let c: TestCloud, A: TestTenant, n = 0;
  beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("device", { sandbox: true, agreement: false }); }, 60_000);
  afterAll(() => c.close());
  const typed = (o: object = {}) => ({ made_up: true, supplier: { name: `Practice firm ${++n}`, iban: TEST_IBANS[0]!.iban }, invoice_no: `TEST-2026-${n}`, issue_date: "2026-10-20", due_date: "2026-11-19", lines: [{ description: "As on the invoice", quantity: 1, unit_price: "100.00" }], vat_rate: 21, ...o });
  const send = (b: object) => c.req("POST", "/v1/sandbox/invoices", { key: A.key, body: b });

  it("holds the invoice for a person, with a finding that names it; the same one without it only waits for its new supplier", async () => {
    const calm = (await send(typed())).json.invoice as Inv; expect(calm.status).toBe("needs_vendor"); expect(calm.findings.some((f) => f.code === "hidden_text")).toBe(false);
    const r = await send(typed({ seen_on_device: ["no_contrast", "note", "no_contrast"] })); expect(r.status, JSON.stringify(r.json)).toBe(201);
    const inv = r.json.invoice as Inv, f = inv.findings.filter((x) => x.code === "hidden_text");
    expect(inv).toMatchObject({ status: "needs_review", payable: false }); expect(f).toHaveLength(1); expect(f[0]!.level).toBe("review");
    expect(f[0]!.message).toContain("in the colour of the page behind it; in a note the file does not show"); expect(f[0]!.message).toContain("stayed on that device");
    // Nothing it was held or waiting for before is gone: one reason more, and that is all.
    expect(inv.findings.map((x) => x.code)).toEqual(expect.arrayContaining(calm.findings.map((x) => x.code)));
  }, 30_000);

  it("the same invoice sent again, now with hidden text seen: it waits for a person from then on", async () => {
    const plain = typed({ invoice_no: "TEST-2026-0777" }), first = (await send(plain)).json.invoice as Inv; expect(first.findings.some((x) => x.code === "hidden_text")).toBe(false);
    const again = await send({ ...plain, seen_on_device: ["tiny"] }); expect(again.status).toBe(201);
    const now = (await send(plain)).json.invoice as Inv; expect(now).toMatchObject({ id: first.id, status: "needs_review", payable: false }); expect(now.findings.filter((x) => x.code === "hidden_text")).toHaveLength(1);
  }, 30_000);

  it("stays on every later check, and the same invoice sent again without it changes nothing", async () => {
    const b = typed({ seen_on_device: ["tiny"] }), inv = (await send(b)).json.invoice as Inv; expect(inv.status).toBe("needs_review");
    const { seen_on_device: _, ...without } = b as unknown as { seen_on_device: unknown }; const again = await send(without); expect(again.status).toBe(201);
    const engine = c.env.engine!(A.id); await engine.sync();
    const now = ((await c.req("GET", "/v1/engine/invoices", { key: A.key })).json.items as Inv[]).find((i) => i.id === inv.id)!;
    expect(now.status).toBe("needs_review"); expect(now.findings.some((f) => f.code === "hidden_text")).toBe(true);
  }, 30_000);

  it("is found again when the invoice is checked again, by code alone, from what was kept with the document", async () => {
    const dir = mkdtempSync(join(tmpdir(), "own-flag-")), db = openDb(":memory:"), deps = { dir, reader: { ask: async (_o: unknown, or: () => unknown) => ({ value: or(), source: "fallback", model: null, note: "no key" }) }, now: () => new Date("2026-11-08T12:00:00Z"), agents: false } as unknown as InboxDeps;
    try {
      const text = "Practice firm 9\nInvoice\nInvoice number: TEST-2026-9\nInvoice date: 2026-10-20\nDue date: 2026-11-19\nTotal due EUR 121.00\nIBAN: DE89 3704 0044 0532 0130 00";
      const file = async (meta?: Record<string, string>) => ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "t.pdf", source: "upload", ...(meta ? { meta } : {}) });
      const r = await file({ seen_on_device: "covered" }); if (r.kind !== "invoice") throw new Error(r.kind);
      const held = () => apInvoice(db, r.invoice.id)!.findings.filter((f) => f.code === "hidden_text"), first = held(); expect(first).toHaveLength(1); expect(r.invoice.status).toBe("needs_review");
      // The same bytes without it: what was said stands. With another word: that one is added, and it still waits for a person.
      expect((await file()).kind).toBe("duplicate_document"); await recheck(db, deps, [r.invoice.id]); expect(held()).toEqual(first);
      expect((await file({ seen_on_device: "tiny" })).kind).toBe("duplicate_document"); expect(held()).toHaveLength(1); expect(held()[0]!.detail).toContain(first[0]!.detail.split(";")[0]!.split(": ")[1]!.split(".")[0]!);
      await recheck(db, deps, [r.invoice.id]); expect(held()).toHaveLength(1); expect(apInvoice(db, r.invoice.id)!.status).toBe("needs_review");
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  }, 30_000);

  it("no word for nothing, none of another kind, and no words of the document: refused, and nothing is filed", async () => {
    const count = async () => ((await c.req("GET", "/v1/engine/invoices", { key: A.key })).json.items as Inv[]).length, before = await count();
    for (const seen_on_device of [[], ["none"], ["clear"], "no_contrast", null, false, {}, ["no_contrast", { text: "a line" }], Array.from({ length: 30 }, () => "tiny")]) { const r = await send(typed({ seen_on_device })); expect(r.status, JSON.stringify(seen_on_device)).toBe(400); }
    for (const extra of [{ hidden_text: "a line" }, { file: "JVBERi0" }, { base64: "JVBERi0" }]) expect((await send(typed(extra))).status).toBe(400);
    expect(await count()).toBe(before);
  }, 30_000);

  it("does not open the way in: without the word that it is made up it is refused as before, also with the flag", async () => {
    const { made_up: _, ...own } = typed({ seen_on_device: ["tiny"] }); const r = await send(own); expect(r.status).toBe(403); expect(r.json.code).toBe("agreement_missing");
    const pdf = await c.req("POST", "/v1/engine/documents", { key: A.key, body: { filename: "own.pdf", mime: "application/pdf", base64: (await ownPdf(plumber)).toString("base64") } }); expect(pdf.status).toBe(403);
  }, 30_000);

  it("a word this version does not know still holds: only the absence of the flag is no finding", () => {
    expect(deviceFindings(undefined)).toEqual([]); expect(deviceFindings({})).toEqual([]);
    for (const w of [...HIDDEN_WHYS, "something new", "__proto__", "none"]) expect(deviceFindings({ seen_on_device: w }), w).toMatchObject([{ code: "hidden_text", level: "review" }]);
    // What is in plain sight has a name of its own (29 Dec 2026), and holds it all the same.
    expect(deviceFindings({ seen_on_device: "to_ai" })).toMatchObject([{ code: "instructions_in_document", level: "review" }]); expect(deviceFindings({ seen_on_device: "letters" })).toMatchObject([{ code: "mixed_scripts", level: "review" }]);
    expect([...DEVICE_WHYS]).toEqual([...HIDDEN_WHYS, ...SEEN_WHYS]);
  });
});

describe("where hidden text stands", () => {
  const lib = { extractText, getResolvedPDFJS } as unknown as PdfLib;
  const scan = async (b: Buffer, where?: boolean) => scanPdfText(lib, await getDocumentProxy(new Uint8Array(b)) as never, where);
  it("is said only when it is asked for, and asking changes nothing else", async () => {
    const pdf = await ownPdf(withHiddenNote), plain = await scan(pdf), shown = await scan(pdf, true), { at, ...rest } = shown.hidden[0]!;
    expect(plain.hidden).toEqual([rest]); expect({ ...shown, hidden: [] }).toEqual({ ...plain, hidden: [] }); expect(plain.hidden[0]).not.toHaveProperty("at");
    // The line at 50 points from the left and 600 from the top of a sheet of 842.
    expect(at![0]).toBeGreaterThan(40); expect(at![0]).toBeLessThan(60); expect(842 - at![3]).toBeGreaterThan(590); expect(842 - at![1]).toBeLessThan(620);
  });
});
