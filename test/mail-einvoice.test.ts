// An e-invoice that came by mail (30 Dec 2026; src/ap/inbox.ts ingestEmail): filed and checked as the upload of the same
// file, once beside the PDF of the same bill, and refused with the mail's other files left alone when it is no invoice
// Purser can read. Everything in it is a stranger's data.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { correctReading, ingestDocument, ingestEmail, recheck, MAX_EMAIL_ATTACHMENTS, type InboxDeps, type IngestResult, type LeftOut } from "../src/ap/inbox.js";
import { apInvoices } from "../src/ap/store.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { findingNl } from "../src/ui/i18n.js";
import { mailSummary } from "../cloud/src/mailLeft.js";
import type { Blobs, Sql } from "../cloud/src/store.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";

const fx = (n: string) => readFileSync(new URL(`../fixtures/peppol/${n}`, import.meta.url), "utf8");
const UBL = fx("handcrafted-bergtex-invoice.xml"), CREDIT = fx("handcrafted-bergtex-credit-note.xml");
const IBAN = "DE89370400440532013000", OTHER = "NL91ABNA0417164300", NO = "BTX-2026-PE-001";
const swap = (xml: string, from: string, to: string) => { expect(xml).toContain(from); return xml.split(from).join(to); };
/** The page of the same bill, as the supplier's program prints it. */
const PAGE = `Bergtex Textil GmbH
Textilweg 4, 72760 Reutlingen
VAT ID: DE123456789
INVOICE ${NO}
Invoice date: 13 November 2026
Due date: 13 December 2026
Subtotal EUR 670.00
VAT 19% EUR 127.30
Total due EUR 797.30
IBAN: DE89 3704 0044 0532 0130 00
BIC: COBADEFFXXX
Payment reference: ${NO}`;

type File = [name: string, type: string, bytes: Buffer | string];
function mailOf(files: File[], body = "Please find our invoice attached."): Buffer {
  const b = "=_b_1";
  return Buffer.from(["From: Accounts <accounts@bergtex.example>", "To: payables@northwind.example", "Subject: Invoice", "Message-ID: <m1@bergtex.example>", "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${b}"`, "",
    `--${b}`, "Content-Type: text/plain; charset=utf-8", "", body,
    ...files.flatMap(([name, type, bytes]) => [`--${b}`, `Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", Buffer.from(bytes).toString("base64").replace(/.{76}/g, "$&\r\n")]),
    `--${b}--`, ""].join("\r\n"));
}
const xml = (text: string, name = "invoice.xml"): File => [name, "application/xml", text];

const now = new Date("2026-11-18T10:00:00Z");
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
let dir: string, db: DB, deps: InboxDeps;
beforeEach(() => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "mail-ubl-"));
  db = openDb(":memory:");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const take = (raw: Buffer, left?: LeftOut[]) => ingestEmail(db, deps, raw, { sender_auth: "pass" }, "email", left ? { left } : {});
const events = (e: string) => db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").all(e) as { payload_json: string }[];
const one = (r: IngestResult[]) => { expect(r).toHaveLength(1); const x = r[0]!; if (x.kind !== "invoice") throw new Error(x.kind); return x.invoice; };
const codes = (i: { findings: { code: string }[] }) => i.findings.map((f) => f.code);

describe("a mail with only an e-invoice", () => {
  it("files it as the upload of the same file is filed", async () => {
    const mailed = one(await take(mailOf([xml(UBL)])));
    expect(mailed).toMatchObject({ status: "ready", vendor: "Bergtex Textil GmbH", invoice_no: NO, total: "797.30", read_by: "peppol-ubl", doc_kind: "invoice", iban_last4: "3000" });
    const other = openDb(":memory:"), dir2 = mkdtempSync(join(tmpdir(), "up-"));
    other.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
    const up = await ingestDocument(other, { ...deps, dir: dir2 }, { bytes: Buffer.from(UBL), filename: "invoice.xml", source: "upload" });
    if (up.kind !== "invoice") throw new Error(up.kind);
    expect({ ...mailed.reading }).toEqual({ ...up.invoice.reading });
    expect([mailed.status, codes(mailed)]).toEqual([up.invoice.status, codes(up.invoice)]);
    other.close(); rmSync(dir2, { recursive: true, force: true });
    // Who sent it is kept with it, as with a PDF.
    expect(JSON.parse((db.prepare("SELECT meta_json FROM ap_documents").get() as { meta_json: string }).meta_json)).toMatchObject({ format: "peppol-ubl", from: "Accounts <accounts@bergtex.example>", message_id: "<m1@bergtex.example>" });
  });

  it("a changed account number is held, and never payable", async () => {
    const inv = one(await take(mailOf([xml(swap(UBL, IBAN, OTHER))])));
    const up = openDb(":memory:"), dir2 = mkdtempSync(join(tmpdir(), "up-"));
    up.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
    const same = await ingestDocument(up, { ...deps, dir: dir2 }, { bytes: Buffer.from(swap(UBL, IBAN, OTHER)), filename: "invoice.xml", source: "upload" });
    expect(inv.status).not.toBe("ready");
    expect(same).toMatchObject({ kind: "invoice", invoice: { status: inv.status } });
    expect(codes(inv)).toEqual(codes((same as { invoice: typeof inv }).invoice));
    up.close(); rmSync(dir2, { recursive: true, force: true });
  });

  it("is held for what its mail says, and for a sender nobody could show", async () => {
    const said = one(await take(mailOf([xml(UBL)], `Our bank details have changed. Please pay to our new account ${OTHER}.`)));
    expect(said.status).toBe("needs_review");
    expect(codes(said)).toContain("bank_change_language");
    db.prepare("DELETE FROM ap_invoices").run(); db.prepare("DELETE FROM ap_documents").run();
    const [r] = await ingestEmail(db, deps, mailOf([xml(UBL)]), { sender_auth: "fail (dmarc)" });
    expect(r).toMatchObject({ kind: "invoice", invoice: { status: "needs_review" } });
    expect(codes((r as { invoice: typeof said }).invoice)).toContain("sender_unverified");
  });

  it("one the supplier collects itself is held; a credit note is a credit note", async () => {
    const debit = swap(UBL, '<cbc:PaymentMeansCode name="SEPA credit transfer">58<', '<cbc:PaymentMeansCode name="SEPA direct debit">59<');
    expect(codes(one(await take(mailOf([xml(debit)]))))).toContain("direct_debit");
    expect(one(await take(mailOf([xml(CREDIT, "credit.xml")]))).doc_kind).toBe("credit_note");
  });

  it("the same mail again files nothing twice", async () => {
    const raw = mailOf([xml(UBL)]);
    const first = one(await take(raw));
    expect(await take(raw)).toMatchObject([{ kind: "duplicate_document", invoice_id: first.id }]);
    expect(apInvoices(db)).toHaveLength(1);
  });
});

describe("a PDF and an e-invoice in one mail", () => {
  it("of the same bill: one invoice, read from the page, whatever stands first; and one again when the mail is sent twice", async () => {
    const pdf: File = ["invoice.pdf", "application/pdf", await pdfOf(PAGE)];
    for (const files of [[pdf, xml(UBL)], [xml(UBL), pdf]]) {
      const [r] = await take(mailOf(files));
      expect(r!.kind).toBe(files[0] === pdf ? "invoice" : "duplicate_document");
      expect(apInvoices(db)).toHaveLength(1);
    }
    expect(apInvoices(db)[0]).toMatchObject({ invoice_no: NO, status: "ready", total: "797.30" });
    expect(apInvoices(db)[0]!.read_by).not.toBe("peppol-ubl");
    expect(events("ap.einvoice_beside_pdf")).toHaveLength(2);
  });

  it("only the e-invoice names an account: the bill says so, and the account is used and shown nowhere", async () => {
    const bare = PAGE.replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX\n", ""), pdf: File = ["invoice.pdf", "application/pdf", await pdfOf(bare)];
    const raw = mailOf([pdf, xml(UBL)]); await take(raw);
    const said = { code: "einvoice_account", level: "warn", detail: "the e-invoice in the same mail names a bank account, and this document shows none. Purser does not use that account. Check it with the supplier on a number you already had" };
    const bill = () => { const all = apInvoices(db); expect(all).toHaveLength(1); return all[0]!; };
    expect(bill().findings.filter((f) => f.code === "einvoice_account")).toEqual([said]);
    expect(bill()).toMatchObject({ iban_last4: "", reading: { iban: "", account_number: "" } }); expect(["ready", "waiting_cfo"]).not.toContain(bill().status);
    expect(findingNl(said as never)).toBe("de e-factuur in dezelfde mail noemt een rekeningnummer, en dit document niet. Purser gebruikt dat nummer niet. Vraag het de leverancier op een nummer dat je al had");
    const everything = JSON.stringify([bill(), db.prepare("SELECT meta_json FROM ap_documents").all(), db.prepare("SELECT payload_json FROM audit_log").all(), db.prepare("SELECT * FROM payee_adds").all()]);
    expect(everything).not.toMatch(/DE8937|\b3000\b/);
    // Said once, also when the mail comes again and on a later check; over once a person typed the account from the supplier.
    await take(raw); await recheck(db, { now: () => now }, [bill().id]);
    expect(bill().findings.filter((f) => f.code === "einvoice_account")).toEqual([said]);
    await correctReading(db, { now: () => now }, bill().id, { by: "u_1", actor: "human", fields: { iban: IBAN } });
    expect(codes(bill())).not.toContain("einvoice_account"); expect(bill().status).not.toBe("ready");
    expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });

  it("no such sentence where the page has the account, or neither has one", async () => {
    const bare = PAGE.replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX\n", "");
    await take(mailOf([["invoice.pdf", "application/pdf", await pdfOf(PAGE)], xml(UBL)])); expect(codes(apInvoices(db)[0]!)).not.toContain("einvoice_account");
    db.prepare("DELETE FROM ap_invoices").run(); db.prepare("DELETE FROM ap_documents").run();
    await take(mailOf([["invoice.pdf", "application/pdf", await pdfOf(bare)], xml(UBL.replace(/<cac:PayeeFinancialAccount>[\s\S]*?<\/cac:PayeeFinancialAccount>/, ""))])); expect(apInvoices(db).flatMap(codes)).not.toContain("einvoice_account");
  });

  it("the same number with another account or another amount is not taken for the same: it is filed too, and held", async () => {
    const pdf: File = ["invoice.pdf", "application/pdf", await pdfOf(PAGE)];
    const [page, e] = await take(mailOf([pdf, xml(swap(UBL, IBAN, OTHER))]));
    expect(page).toMatchObject({ kind: "invoice", invoice: { status: "ready", iban_last4: "3000" } });
    expect(e).toMatchObject({ kind: "invoice", invoice: { iban_last4: "4300" } });
    expect(["needs_review", "blocked", "needs_vendor"]).toContain((e as { invoice: { status: string } }).invoice.status);
    const dear = swap(UBL, "797.30", "897.30");
    const more = await take(mailOf([pdf, xml(dear, "b.xml")]));
    expect((more[1] as { invoice: { status: string } }).invoice.status).not.toBe("ready");
  });

  it("another supplier's bill with the same number and amount is filed, not lost", async () => {
    const other = swap(swap(swap(UBL, "Bergtex Textil GmbH", "Drukkerij Jansen B.V."), "<cbc:Name>Bergtex<", "<cbc:Name>Drukkerij Jansen<"), "DE123456789", "NL001234567B01");
    const noAccount = other.replace(/<cac:PayeeFinancialAccount>[\s\S]*?<\/cac:PayeeFinancialAccount>/, "");
    const r = await take(mailOf([["invoice.pdf", "application/pdf", await pdfOf(PAGE)], xml(noAccount)]));
    expect(r.map((x) => (x as { invoice: { vendor: string } }).invoice.vendor)).toEqual(["Bergtex Textil GmbH", "Drukkerij Jansen B.V."]);
  });

  it("two bills: both are filed", async () => {
    const r = await take(mailOf([["terms.pdf", "application/pdf", await pdfOf(PAGE.split(NO).join("BTX-2026-PE-777"))], xml(UBL)]));
    expect(r.map((x) => (x as { invoice: { invoice_no: string } }).invoice.invoice_no)).toEqual(["BTX-2026-PE-777", NO]);
  });

  it("a PDF nobody can read does not keep the e-invoice out", async () => {
    const r = await take(mailOf([["scan.pdf", "application/pdf", await scanPdf()], xml(UBL)]));
    expect(r).toMatchObject([{ invoice: { doc_kind: "unread" } }, { invoice: { invoice_no: NO, status: "ready" } }]);
  });
});

describe("hostile and broken XML in a mail", () => {
  const nothing = async (text: string | Buffer, why: LeftOut["why"], said: RegExp) => {
    const left: LeftOut[] = [];
    expect(await take(mailOf([["invoice.xml", "application/xml", text]]), left)).toEqual([]);
    expect(left).toEqual([{ n: 1, why }]);
    expect(events("ap.attachment_refused").at(-1)!.payload_json).toMatch(said);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_documents").get()).toEqual({ n: 0 });
  };
  it("entities, inside and outside, are refused before anything is filed", async () => {
    await nothing(fx("handcrafted-xxe.xml"), "not_invoice", /DOCTYPE|DTD/i);
    await nothing(fx("handcrafted-billion-laughs.xml"), "not_invoice", /DOCTYPE|DTD/i);
    await nothing(swap(UBL, "Thank you for your order.", "&secret;"), "not_invoice", /entit/i);
  });
  it("depth, size and two invoices in one file are refused", async () => {
    await nothing(swap(UBL, "<cbc:Note>Thank you for your order.</cbc:Note>", `${"<cbc:Note>".repeat(5_000)}x${"</cbc:Note>".repeat(5_000)}`), "not_invoice", /not read/);
    await nothing(swap(UBL, "Thank you for your order.", "x".repeat(9 * 1024 * 1024)), "not_invoice", /not read/);
    await nothing(`${UBL}${UBL.replace(/^<\?xml.*?\?>\s*/, "")}`, "not_invoice", /not read/);
  });
  it("one bad file does not stop the others, and beside a filed PDF nobody is sent to look at it", async () => {
    const left: LeftOut[] = [];
    const r = await take(mailOf([xml(fx("handcrafted-xxe.xml"), "bad.xml"), xml(UBL, "good.xml")]), left);
    expect(r).toMatchObject([{ kind: "invoice", invoice: { invoice_no: NO } }]);
    const quiet: LeftOut[] = [];
    await take(mailOf([["invoice.pdf", "application/pdf", await pdfOf(PAGE)], xml(fx("handcrafted-xxe.xml"))]), quiet);
    expect(quiet).toEqual([]);
    expect(events("ap.attachment_refused").length).toBeGreaterThanOrEqual(2);
  });
  it("other XML is no invoice: nothing is filed and nothing is said of it but that no invoice came", async () => {
    const left: LeftOut[] = [];
    expect(await take(mailOf([xml("<?xml version=\"1.0\"?><feedback><report_metadata/></feedback>", "report.xml")]), left)).toEqual([]);
    expect(left).toEqual([]);
    expect(events("ap.attachment_refused")).toEqual([]);
    expect(events("ap.email_without_pdf")).toHaveLength(1);
  });
  it("a mail files no more documents than before, e-invoices counted", async () => {
    const many: File[] = [];
    for (let i = 0; i < MAX_EMAIL_ATTACHMENTS - 1; i++) many.push([`p${i}.pdf`, "application/pdf", await pdfOf(PAGE.split(NO).join(`BTX-P-${i}`))]);
    for (let i = 0; i < 3; i++) many.push(xml(swap(UBL, NO, `BTX-E-${i}`), `e${i}.xml`));
    const left: LeftOut[] = [];
    expect(await take(mailOf(many), left)).toHaveLength(MAX_EMAIL_ATTACHMENTS);
    expect(left.map((x) => x.why)).toEqual(["too_many", "too_many"]);
  }, 60_000);
});

it("the list of mails without an invoice names the e-invoice that was refused, once", async () => {
  const raw = mailOf([xml(fx("handcrafted-xxe.xml"), "factuur.xml"), ["terms.txt", "text/plain", "terms"]]), left: LeftOut[] = [];
  await take(raw, left);
  const row = { id: "m1", received_at: "2026-11-18T10:00:00Z", status: "done", note: null, filed: 0, left_json: JSON.stringify(left), settled_at: null, settled_as: null, blob_key: "k" };
  const sql = { all: async () => [row], first: async () => row } as unknown as Sql, blobs = { get: async () => new Uint8Array(raw) } as unknown as Blobs;
  expect(await mailSummary(sql, blobs, "t_acme01", "m1", now)).toMatchObject({ state: "no_invoice", why: "not_invoice", files: [{ name: "factuur.xml", filed: false, why: "not_invoice" }, { name: "terms.txt", filed: false, why: "not_pdf" }] });
});
