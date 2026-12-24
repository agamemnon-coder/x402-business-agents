// The search over the books for one person (GDPR Art. 15; src/ap/personSearch.ts), on a ledger of its own: a document
// that could not be read whole is named as such, an e-invoice is read in full, and a large company is searched in parts.
import { beforeEach, describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { invoicesNaming, personMatcher } from "../src/ap/personSearch.js";
import { TRANSCRIPTION_MAX } from "../src/ap/scan.js";
import { openDb, type DB } from "../src/db/open.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";

let db: DB, files: Map<string, Buffer>;
const add = (id: string, bytes: Buffer | null, o: { meta?: object; filename?: string; transcription?: string } = {}) => {
  const sha = id.toLowerCase().padEnd(64, "0");
  if (bytes) files.set(sha, bytes);
  db.pragma("foreign_keys = OFF");
  db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, ?, 'application/pdf', 1, ?, 'upload', ?, 1, '2026-11-01')").run(sha, o.filename ?? "a.pdf", sha, JSON.stringify(o.meta ?? {}));
  const cols = (db.prepare("SELECT name, type, \"notnull\" AS nn, dflt_value AS d FROM pragma_table_info('ap_invoices')").all() as { name: string; type: string; nn: number; d: string | null }[]).filter((x) => x.nn && x.d === null && !["id", "doc_sha256"].includes(x.name));
  db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, ${cols.map((x) => x.name).join(", ")}) VALUES (?, ?, ${cols.map(() => "?").join(", ")})`).run(id, sha, ...cols.map((x) => (/json/.test(x.name) ? "{}" : x.name === "status" ? "needs_review" : x.name === "doc_kind" ? "invoice" : /INT|REAL/i.test(x.type) ? 0 : "x")));
  if (o.transcription !== undefined) db.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at, transcription) VALUES (?, ?, 1, '[]', '[]', 2, 'm', '2026-11-01', ?)").run(id, sha, o.transcription);
};
beforeEach(() => {
  db = openDb(":memory:"); files = new Map();
  useDocStore(db, { put: (sha) => sha, get: (p) => { const b = files.get(p); if (!b) throw new Error("gone"); return b; } });
});

describe("what could not be looked into is said", () => {
  it("a file that does not open, a scan with no text or one cut short; unless the person is in what was read", async () => {
    add("AP-0001", null);
    add("AP-0002", await scanPdf());
    add("AP-0003", await scanPdf(), { transcription: "x".repeat(TRANSCRIPTION_MAX) });
    add("AP-0004", null, { meta: { from: "Vera Smit <vera@smit.example>", subject: "Factuur" } });
    add("AP-0005", await scanPdf(), { transcription: "Factuur\nVera  Smit\n" });
    add("AP-0006", await scanPdf(), { transcription: "Factuur van een ander" });
    expect(await invoicesNaming(db, "vera smit")).toEqual({ found_in: ["AP-0004", "AP-0005"], not_opened: ["AP-0001", "AP-0002", "AP-0003"], looked: 6, total: 6, next: null });
  });

  it("an e-invoice that carries another file inside it", async () => {
    const xml = (inner: string) => Buffer.from(`<?xml version="1.0"?><Invoice><cac:Contact><cbc:Name>J&#xf6;rg &amp; Zn</cbc:Name><cbc:ElectronicMail>joerg@zn.example</cbc:ElectronicMail></cac:Contact>${inner}</Invoice>`);
    add("AP-0001", xml("")); add("AP-0002", xml("<cbc:EmbeddedDocumentBinaryObject mimeCode=\"application/pdf\">QUJD</cbc:EmbeddedDocumentBinaryObject>"));
    expect(await invoicesNaming(db, "Jorg & Zn")).toMatchObject({ found_in: ["AP-0001", "AP-0002"], not_opened: [] });
    expect(await invoicesNaming(db, "joerg@zn.example")).toMatchObject({ found_in: ["AP-0001", "AP-0002"] });
    expect(await invoicesNaming(db, "someone@else.example")).toMatchObject({ found_in: [], not_opened: ["AP-0002"] });
  });
});

describe("where it looks", () => {
  it("the page, the file's name, the sender and the subject; not a mail server's word about the sender", async () => {
    add("AP-0001", await pdfOf("Factuur 1\nT.a.v. Marieke Hofstra"));
    add("AP-0002", await pdfOf("Factuur 2"), { filename: "factuur Marieke Hofstra.pdf" });
    add("AP-0003", await pdfOf("Factuur 3"), { meta: { from: "\"Marieke Hofstra\" <m@x.example>" } });
    add("AP-0004", await pdfOf("Factuur 4"), { meta: { subject: "Uren Marieke Hofstra" } });
    add("AP-0005", await pdfOf("Factuur 5"));
    expect(await invoicesNaming(db, "Marieke Hofstra")).toMatchObject({ found_in: ["AP-0001", "AP-0002", "AP-0003", "AP-0004"], not_opened: [] });
  });

  it("in parts: each says how far it came and where the next one starts, and together they are all of them", async () => {
    for (let n = 1; n <= 5; n++) add(`AP-000${n}`, await pdfOf(n % 2 ? "Vera Smit" : "niemand"));
    const parts = [];
    let after: string | undefined;
    do { const r = (await invoicesNaming(db, "Vera Smit", { ...(after ? { after } : {}), docs: 2 }))!; parts.push(r); after = r.next ?? undefined; } while (after);
    expect(parts.map((p) => [p.found_in, p.looked, p.total, p.next])).toEqual([[["AP-0001"], 2, 5, "AP-0002"], [["AP-0003"], 2, 5, "AP-0004"], [["AP-0005"], 1, 5, null]]);
  });

  it("too little to go on is no question", async () => {
    expect(personMatcher("ab")).toBeNull();
    expect(await invoicesNaming(db, "a.")).toBeNull();
  });
});
