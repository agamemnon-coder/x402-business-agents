// The supplier's name cut out of a held scan, beside the name on file (src/ap/scanName.ts, cloud/node-host/azure/scanName.ts).
// The refusals first: no cut is kept where there is no key to keep it under, and none is shown of another company's invoice, of
// one that is not held, of a document that is gone or does not open, to a key, or where somebody put one there. It is in no log
// and in nothing a model was asked. Azure is played; no network.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LOOKS, SCAN_NAME_ROUTE, startScanName } from "../cloud/node-host/azure/scanName.js";
import { withScanName } from "../cloud/node-host/azure/scanNameView.js";
import { ROUTES } from "../cloud/src/app.js";
import { MORE_IN_CONSOLE } from "../cloud/src/console.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { ibanSha } from "../src/agents/invoice.js";
import { scanView } from "../src/ap/detail.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { PDF_MAX_MS, usePdfReader } from "../src/ap/pdfText.js";
import { parseApFallback } from "../src/ap/reading.js";
import { scanName } from "../src/ap/scanName.js";
import { azureAsker } from "../src/azure/readers.js";
import { DocUnopenable, useLedgerSeal } from "../src/db/ledgerSeal.js";
import { openDb, type DB } from "../src/db/open.js";
import { actionBudget } from "../src/engine/budget.js";
import { NL } from "./fakes/apInvoices.js";
import { accepted, analysed, azureFetch, BOTH, CLOSE, DOT, FIELDS, gone, said, settingsOf, spelt, tokens, type Answer } from "./fakes/azure.js";
import { scanPdf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const now = new Date("2027-01-01T10:00:00Z"), SCAN = { ...parseApFallback(NL), reference: "ZV-4471", doc_kind: "invoice", boxes: [{ field: "total", page: 1, x: 0.1, y: 0.1, w: 0.1, h: 0.1 }], transcription: NL };
beforeAll(() => usePdfReader(null, PDF_MAX_MS, { crop: (_b, cuts) => Promise.resolve(cuts.map(() => ({ png: DOT, width: 1, height: 1 }))) }));
afterAll(() => usePdfReader(null));

describe("what the ledger keeps", () => {
  let db: DB, dir: string, opens: boolean;
  beforeEach(() => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "scan-name-")); db = openDb(":memory:"); opens = true;
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_zv', 'Zeeland Verpakkingen B.V.', '4300', ?, 'ABNANL2A', 'EUR', 'SEPA')").run(ibanSha("NL91ABNA0417164300"));
  });
  afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const seal = () => useLedgerSeal(db, { on: () => true, seal: (plain, aad) => Buffer.from(`${aad}\n${plain}`).toString("base64"),
    open: (s, aad) => { const [bound, ...rest] = Buffer.from(s, "base64").toString("utf8").split("\n"); if (!opens || bound !== aad) throw new DocUnopenable("no"); return rest.join("\n"); } });
  const file = async (last: Answer[], width = 300) => {
    const f = azureFetch([said(SCAN), said(SCAN), ...last, said({ note: "Look at it." })]);
    const out = await ingestDocument(db, { dir, reader: azureAsker(db, settingsOf(), { openai: tokens(), documents: tokens() }, { budget: actionBudget(2e6), evaluated: BOTH, fetcher: f.fetcher, sleep: async () => undefined }), now: () => now }, { bytes: await scanPdf(width), filename: "i.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    return { id: out.invoice.id, sent: f.sent };
  };
  const json = (id: string) => (db.prepare("SELECT boxes_json AS b FROM ap_scan_readings WHERE invoice_id = ?").get(id) as { b: string }).b;
  const HELD = [accepted(), analysed(), gone(), spelt("Zeeland Verpakkinqen B.V.", "ZV-4471", "NL91 ABNA 0417 1643 00")];

  it("a ledger without a key keeps no piece of the page, and shows none", async () => {
    const { id } = await file(HELD.map((r) => r.clone()));
    expect([json(id).includes(DOT), scanView(db, id)!.boxes, scanName(db, id)]).toEqual([false, SCAN.boxes, null]);
  });

  it("with a key: the cut beside the name on file while it is held; never readable in the ledger, in no log, and the places are as they were", async () => {
    seal();
    const { id, sent } = await file(HELD.map((r) => r.clone()));
    expect(scanName(db, id)).toEqual({ png: DOT, read: "Zeeland Verpakkingen B.V.", on_file: "Zeeland Verpakkingen B.V." });
    expect(scanView(db, id)!.boxes).toEqual(SCAN.boxes);
    expect(JSON.stringify(db.prepare("SELECT * FROM audit_log").all())).not.toContain(DOT); expect(json(id)).not.toContain(DOT);
    // To a model it goes once, as the line to spell, and never from what is kept: the question for a note has none of it.
    expect(sent.filter((s) => JSON.stringify(s.body).includes(DOT))).toHaveLength(1); expect(JSON.stringify(sent.at(-1)!.body)).not.toContain(DOT);
  });

  it("also where Document Intelligence itself read another name; a name like none on file says so", async () => {
    seal();
    const other = analysed({ ...FIELDS, VendorName: { ...FIELDS.VendorName, content: "Zeeland Verpakkinqen B.V.", valueString: "Zeeland Verpakkinqen B.V." } });
    expect(scanName(db, (await file([accepted(), other, gone()])).id)).toMatchObject({ png: DOT });
    db.prepare("UPDATE beneficiaries SET name = 'Somebody Else Ltd'").run();
    expect(scanName(db, (await file(HELD.map((r) => r.clone()), 310)).id)).toMatchObject({ read: "Zeeland Verpakkingen B.V.", on_file: null });
  });

  it("not of one that is not held, not there, moved from another document, put there by somebody, or whose key is gone", async () => {
    seal();
    const { id } = await file(HELD.map((r) => r.clone())), was = json(id), put = (b: string) => db.prepare("UPDATE ap_scan_readings SET boxes_json = ? WHERE invoice_id = ?").run(b, id), status = (s: string) => db.prepare("UPDATE ap_invoices SET status = ? WHERE id = ?").run(s, id);
    for (const s of ["ready", "paid", "rejected"]) { status(s); expect([s, scanName(db, id)]).toEqual([s, null]); }
    for (const s of ["blocked", "needs_vendor", "needs_review"]) { status(s); expect([s, scanName(db, id)?.png]).toEqual([s, DOT]); }
    expect(scanName(db, "AP-9999")).toBeNull();
    put(JSON.stringify([{ cut: "name", sealed: DOT }])); expect(scanName(db, id)).toBeNull();
    put(JSON.stringify([{ cut: "name", sealed: (JSON.parse(was) as { sealed?: string }[]).find((x) => x.sealed)!.sealed!.replace(/.{8}$/, "AAAAAAA=") }])); expect(scanName(db, id)).toBeNull();
    put("[]"); expect(scanName(db, id)).toBeNull();
    put(was); opens = false; expect(scanName(db, id)).toBeNull();
    opens = true; db.prepare("UPDATE ap_scan_readings SET doc_sha256 = ? WHERE invoice_id = ?").run("ab".repeat(32), id); expect(scanName(db, id)).toBeNull();
  });

  it("a scan that every look agreed on has it too, and shows it only when something else holds it", async () => {
    seal();
    const { id } = await file([accepted(), analysed(), gone(), CLOSE()]);
    expect(scanName(db, id)).toBeNull();
    db.prepare("UPDATE ap_invoices SET status = 'blocked' WHERE id = ?").run(id); expect(scanName(db, id)?.png).toBe(DOT);
  });
});

describe("over the Worker's own routes", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, asked: string[], on: { stop(): Promise<void> };
  beforeEach(async () => {
    c = testCloud(); A = await c.tenant("made-up-bakery", { sandbox: true }); B = await c.tenant("made-up-garage", { sandbox: true }); asked = []; on = startScanName();
    c.env.engine = (tenantId) => ({ scanName: async (id: string) => { asked.push(`${tenantId} ${id}`); return id === "AP-2" ? null : { png: DOT, read: "A", on_file: "A" }; } }) as unknown as EngineApi;
  }, 60_000);
  afterEach(async () => { await on.stop(); c.close(); });
  const invoice = async (co: TestTenant, id: string): Promise<string> => {
    const b = new TextEncoder().encode(`%PDF- ${co.id} ${id}`), sha = createHash("sha256").update(b).digest("hex"), key = `t/${co.id}/docs/${sha}.pdf`;
    await c.env.blobs.put(key, b, { mime: "application/pdf" });
    await c.env.sql.run("INSERT INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) VALUES (?, ?, 'x.pdf', 'application/pdf', ?, ?, '2026-12-14')", [co.id, sha, b.length, key]);
    await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'A', 'x', '2026-12-28', 'EUR', '1.00', 'needs_review', ?, '2026-12-14', '2026-12-14', 1, '{}', 'x')", [co.id, id, sha]);
    return key;
  };
  const look = (id: string, key: string | null) => c.req("GET", `/v1/scan-name/invoices/${id}`, { key });

  it("not without a sign-in, not for a key, not another company's, not of a document that is gone: and the engine is not even asked", async () => {
    const key = await invoice(A, "AP-1");
    expect((await look("AP-1", null)).status).toBe(401); expect((await look("AP-1", A.key)).status).toBe(403);
    for (const id of ["AP-1", "AP-7"]) expect(await look(id, B.session)).toMatchObject({ status: 404, json: { code: "not_there" } });
    await c.env.blobs.put(key, new Uint8Array(0), { mime: "application/pdf" }); await c.env.blobs.delete(key);
    expect((await look("AP-1", A.session)).status).toBe(404);
    expect(asked).toEqual([]);
  });

  it("who may open the document gets it, and no browser keeps it; nothing to show is 404; so many a minute and no more", async () => {
    await invoice(A, "AP-1"); await invoice(A, "AP-2");
    const r = await look("AP-1", A.session);
    expect([r.status, r.json]).toEqual([200, { png: DOT, read: "A", on_file: "A" }]); expect(asked).toEqual([`${A.id} AP-1`]);
    expect((await c.fetch("https://cloud.test/v1/scan-name/invoices/AP-1", { headers: { authorization: `Bearer ${A.session}` } })).headers.get("cache-control")).toBe("no-store");
    expect((await look("AP-2", A.session)).status).toBe(404);
    let last = 200; for (let n = 0; n < LOOKS.max; n++) last = (await look("AP-1", A.session)).status;
    expect(last).toBe(429);
  });

  it("the page has it only where it is switched on, beside what was there, in both languages; off again, nothing is left", async () => {
    expect(ROUTES).toContain(SCAN_NAME_ROUTE); expect(MORE_IN_CONSOLE.invoice).toMatch(/Are these the same letters\?[\s\S]*Zijn dit dezelfde letters\?/);
    const both = withScanName("async function moreInvoice(i,doc,split){return 1}");
    expect(both).toContain("moreInvoiceBefore(i,doc,split);await scanNameCard"); expect(both.match(/function moreInvoice\(/g)).toHaveLength(1); expect(() => new Function(both)).not.toThrow();
    await on.stop(); expect([MORE_IN_CONSOLE.invoice, MORE_IN_CONSOLE.css.includes(".scn"), ROUTES.includes(SCAN_NAME_ROUTE)]).toEqual(["", false, false]);
  });
});
