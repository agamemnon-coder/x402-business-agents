// A file the malware scan refuses, as the person who sent it meets it (24 Dec 2026): 422 with a plain sentence, never a
// 500 "internal error". Breaks if a normal German or French e-invoice PDF (Factur-X, ZUGFeRD: a PDF with an XML file
// inside) ends as an internal error again, if a refused file is filed or counted, or if a refusal of the scan has no words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NL_EXACT } from "../cloud/src/consoleNl.js";
import { inboxRefusal } from "../cloud/src/engine/inboxRefusal.js";
import { fileMail } from "../cloud/src/edge/inbox.js";
import { FileRefused } from "../cloud/src/read.js";
import { storageUse } from "../cloud/src/storageQuota.js";
import { nlText } from "../cloud/src/try/pilotFiveNl.js";
import { avScan } from "../src/ap/avScanner.js";
import { FILE_REFUSED, scanRefusal, type FileRefusal } from "../src/lib/fileRefusal.js";
import { eicarForTests, scanUntrusted } from "../src/lib/fileScan.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf, render } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

/** An invoice as Factur-X and ZUGFeRD make it: the page a person reads, and the same invoice as XML inside the PDF. */
const facturX = (): Promise<Buffer> => render((d) => { for (const l of EN.split("\n")) d.text(l); d.file(Buffer.from("<rsm:CrossIndustryInvoice/>"), { name: "factur-x.xml", type: "text/xml" }); });
const thrown = (finding: string, filename = "a.pdf") => new Error(`${filename} was refused by the malware scan: ${finding} (kept apart for review as Q-x); nothing was filed`);

describe("an upload the scan refuses", () => {
  let c: TestCloud, A: TestTenant;
  beforeEach(async () => { c = testCloud({ engine: true }); A = await c.tenant("refuse-a"); });
  afterEach(() => c.close());
  const upload = (bytes: Buffer, filename = "rechnung.pdf") => c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename, mime: "application/pdf", base64: bytes.toString("base64") } });

  it("a PDF with another file inside it: 422, what it is and what to do, and nothing filed", async () => {
    const r = await upload(await facturX());
    expect(r.status, JSON.stringify(r.json)).toBe(422);
    expect(r.json.error).toBe(FILE_REFUSED.inside.en);
    expect(r.json.error).toMatch(/has another file inside it.*does not open files like that.*nothing was filed.*Ask the supplier.*print it to a new PDF/);
    expect((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items).toEqual([]);
    expect(await storageUse(c.env.sql, A.id)).toMatchObject({ bytes: 0, files: 0 });
    // The same invoice without the file is taken in, as the sentence says.
    expect((await upload(await pdfOf(EN))).status).toBe(200);
  }, 90_000);

  it("a locked PDF, one with a script, and one that cannot be checked: 422 in their own words, nothing filed", async () => {
    const raw = (body: string) => Buffer.from(`%PDF-1.7\n${body}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, "latin1");
    for (const [bytes, what] of [
      [await render((d) => { d.text("Invoice"); }, { userPassword: "x" }), "locked"], [raw("1 0 obj\n<< /OpenAction << /S /JavaScript /JS (x) >> >>\nendobj"), "active"],
      [raw("1 0 obj\n<< /Filter /FlateDecode /Length 3 >>\nstream\nabc\nendstream\nendobj"), "unchecked"], [Buffer.concat([await pdfOf(EN), Buffer.from(eicarForTests())]), "virus"],
    ] as [Buffer, FileRefusal][]) {
      const r = await upload(bytes);
      expect([r.status, r.json.error], what).toEqual([422, FILE_REFUSED[what].en]);
    }
    expect((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items).toEqual([]);
  }, 90_000);

  it("a mail's refusal is final at the first try, in the same words; while the virus check is away it is tried again", async () => {
    const mail = async (id: string, x: Error) => {
      await c.env.blobs.put(`t/${A.id}/mail/${id}.eml`, new TextEncoder().encode("Subject: invoice\r\n\r\nsee attached\r\n"));
      await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')", [A.id, id, `t/${A.id}/mail/${id}.eml`, id, 10, new Date().toISOString()]);
      return fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: () => ({ ...c.env.engine!(A.id), upload: async () => { throw x; } }) }, { tenant_id: A.id, mail_id: id }, 1);
    };
    expect(await mail("m_inside", thrown("a PDF with a file attached inside it (an e-invoice such as Factur-X): send the PDF without the attachment, or the XML on its own"))).toEqual({ outcome: "refused", note: FILE_REFUSED.inside.en });
    expect((await mail("m_away", thrown("the virus scanner did not answer; the file is not filed"))).outcome).toBe("retry");
  });

  // 24 Dec 2026 (review): the engine noted a refused attachment and went on, so the mail was "filed" and nobody was told.
  it("the same through the engine itself: a mail whose only PDF is refused says why; one the virus check could not see waits", async () => {
    const mail = async (id: string, raw: Buffer, attempts = 1) => {
      if (!(await c.env.sql.first("SELECT id FROM inbound_mail WHERE id = ?", [id]))) {
        await c.env.blobs.put(`t/${A.id}/mail/${id}.eml`, new Uint8Array(raw));
        await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')", [A.id, id, `t/${A.id}/mail/${id}.eml`, id, raw.length, new Date().toISOString()]);
      }
      const out = await fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: () => c.env.engine!(A.id) }, { tenant_id: A.id, mail_id: id }, attempts);
      return [out.outcome, out.note, (await c.env.sql.first<{ status: string }>("SELECT status FROM inbound_mail WHERE id = ?", [id]))!.status];
    };
    const bills = async () => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as unknown[]).length;
    const inside = await facturX(), good = emlWith(await pdfOf(EN));
    expect(await mail("m_facturx", emlWith(inside))).toEqual(["refused", FILE_REFUSED.inside.en, "refused"]);
    expect(await bills()).toBe(0);
    vi.stubEnv("PURSER_AV_URL", "nowhere");
    try {
      expect((await mail("m_later", good)).filter((_, i) => i !== 1)).toEqual(["retry", "queued"]);
      expect(await mail("m_never", good, 5)).toEqual(["refused", FILE_REFUSED.away.en, "refused"]);
      expect(await bills()).toBe(0);
    } finally { vi.unstubAllEnvs(); }
    expect(await mail("m_later", good, 2)).toEqual(["filed", "filed by the cloud's engine (email)", "done"]);
    expect(await bills()).toBe(1);
    // One refused beside a good one: the good one is filed, as before.
    const text = emlWith(await pdfOf(EN.replaceAll("BTX-2026-21", "BTX-2026-22").replace("1,850.00", "1,190.00").replace("1,554.62", "1,000.00").replace("295.38", "190.00"))).toString("latin1"), b = "--=_boundary_42";
    const two = text.replace(`${b}\r\nContent-Type: application/pdf`, `${b}\r\nContent-Type: application/pdf; name="x.pdf"\r\nContent-Disposition: attachment; filename="x.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${inside.toString("base64")}\r\n${b}\r\nContent-Type: application/pdf`);
    expect(two.length).toBeGreaterThan(text.length);
    expect((await mail("m_two", Buffer.from(two, "latin1")))[0]).toBe("filed");
    expect(await bills()).toBe(2);
  }, 90_000);
});

describe("the words of a refusal", () => {
  it("every finding of the scan and of the virus scanner has a plain sentence; what is no refusal stays an error", async () => {
    const bytes = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
    const pdf = (s: string) => scanUntrusted(bytes(`%PDF-1.7\n${s}\n%%EOF`), "pdf");
    const env = { PURSER_AV_URL: "https://av.example/scan" }, scanner = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const found: [Awaited<ReturnType<typeof pdf>>, FileRefusal][] = [
      [await pdf("<< /EmbeddedFiles 3 0 R >>"), "inside"], [await pdf("<< /Subtype /FileAttachment >>"), "inside"], [await pdf("<< /Launch 1 >>"), "active"], [await pdf("<< /XFA 1 >>"), "active"],
      [await pdf("<< /Encrypt 1 0 R >>"), "locked"], [await pdf("<< /Type /ObjStm /Filter /LZWDecode >>\nstream\nx\nendstream"), "unchecked"], [await pdf("<< /Filter /FlateDecode >>\nstream\nx"), "unchecked"],
      [await scanUntrusted(bytes("<a/>%PDF-"), "xml"), "hidden"], [await scanUntrusted(bytes("x<script>"), "image"), "hidden"], [await scanUntrusted(bytes("<!ENTITY a>"), "xml"), "hidden"], [await scanUntrusted(bytes(eicarForTests()), "email"), "virus"],
      [await avScan(bytes("x"), env, scanner(200, { clean: false, signature: "Win.Test" })), "virus"], [await avScan(bytes("x"), env, scanner(500, {})), "away"], [await avScan(bytes("x"), env, scanner(200, {})), "away"],
      [await avScan(bytes("x"), { PURSER_AV_URL: "nowhere" }), "away"], [await avScan(bytes("x"), { PURSER_AV_URL: "http://av.example" }), "away"],
    ];
    for (const [v, what] of found) {
      if (v.ok) throw new Error(`passed, not ${what}`);
      const r = inboxRefusal(thrown(v.finding));
      expect(r, v.finding).toBeInstanceOf(FileRefused);
      expect([r!.status, r!.message], v.finding).toEqual([what === "away" ? 503 : 422, FILE_REFUSED[what].en]);
    }
    // Not the scan's: the inbox's own words (400), or an internal error. The name of a file does not choose the words.
    expect(inboxRefusal(new Error("x.txt is not a PDF; nothing was filed"))).toMatchObject({ status: 400, message: "x.txt is not a PDF; nothing was filed" });
    expect(inboxRefusal(new Error("the disk is full"))).toBeNull();
    expect(scanRefusal(thrown("a PDF with active content (/JS)", "x was refused by the malware scan: the virus scanner did not answer; nothing was filed.pdf").message)).toBe("active");
  });

  it("are in Dutch on both pages, say that nothing came in, and hold no code", () => {
    for (const w of Object.values(FILE_REFUSED)) {
      expect(NL_EXACT[w.en]).toBe(w.nl);
      expect(nlText(w.en)).toBe(w.nl);
      expect(w.en).toMatch(/nothing was filed/);
      expect(w.nl).toMatch(/er is niets ingelezen/);
      expect(`${w.en} ${w.nl}`).not.toMatch(/\/[A-Z]|npm|malware|Q-|_/);
    }
  });
});
