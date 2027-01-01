// What leaves Purser as a supplier's bill (24 Dec 2026; src/lib/isBill.ts, cloud/src/connections.ts, cloud/src/books/xero.ts).
// The refusals first: a receipt, a reminder and a document nobody could read are never a bill, in no file and in no push;
// an entry in another currency is not written
// as if it were euros. What is left out is named. Then: a bill without a subtotal goes out at its total less the VAT, and says so.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bookedBills } from "../cloud/src/bookCodes.js";
import { billsCsv, journalsCsv, leftOutHeader } from "../cloud/src/connections.js";
import { xeroBill } from "../cloud/src/books/xero.js";
import { insights as cloudInsights } from "../cloud/src/read.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { isBill } from "../src/lib/isBill.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { insights } from "../src/ap/insights.js";
import type { Asker } from "../src/ap/read.js";
import { pushToCloud } from "../src/cloudsync/client.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { postEntry } from "../src/ledger/core.js";
import { syncLedger } from "../src/ledger/feed.js";
import { NL } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-11-08T12:00:00Z");
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const RECEIPT = NL.replace("Factuur\n", "Betaalbewijs / Receipt\nPayment received, thank you. Paid in full\n");
const REMINDER = `Betalingsherinnering\nPayment reminder\n${NL.replaceAll("ZV-4471", "HD-9999").replaceAll("Zeeland Verpakkingen", "Haarlem Drukwerk")}`;
const TERMS = "General terms and conditions\nZeeland Verpakkingen B.V.\nArticle 1: these terms apply to all offers.\nArticle 2: delivery.";
const NO_SUBTOTAL = "Papier Rijn B.V.\nBTW-nummer: NL123456782B90\nFactuur\nFactuurnummer: PR-77\nFactuurdatum: 03-11-2026\nVervaldatum: 17-11-2026\nBTW 21% € 210,00\nTotaal te betalen € 1.210,00\nIBAN: NL91 ABNA 0417 1643 00\nBIC: ABNANL2A";

let c: TestCloud, t: TestTenant, db: DB, dir: string, deps: InboxDeps;
beforeEach(async () => {
  c = testCloud(); t = await c.tenant("books-export");
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "books-export-"));
  db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly, now: () => NOW };
});
afterEach(() => { c.close(); rmSync(dir, { recursive: true, force: true }); });

/** Files a document; `accepted`: a person accepted its supplier, so a bill that waited for that only is booked. */
const file = async (text: string, name: string, accepted = true): Promise<string> => {
  const r = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: name, source: "upload" }) as { invoice?: { id: string } };
  const inv = apInvoice(db, r.invoice!.id)!;
  if (accepted && inv.status === "needs_vendor") setStatus(db, inv.id, "ready", "human", { findings: inv.findings.filter((f) => f.level !== "wait") }, NOW);
  return inv.id;
};
const push = async () => { syncLedger(db, NOW); return pushToCloud(db, { url: ORIGIN, key: t.key, fetch: c.fetch }, NOW); };
const csv = async (path: string) => { const r = await c.req("GET", `/v1/export/csv/${path}`, { key: t.key }); expect(r.status).toBe(200); return { text: await r.res.text(), left: JSON.parse(r.res.headers.get("x-purser-not-in-file") ?? "{}") as Record<string, { n: number; ids: string[] }> }; };
/** A row of the read model as a runner's push leaves it. */
async function row(id: string, body: Record<string, unknown>) {
  const b = { vendor: "Papier Rijn B.V.", invoice_no: `N-${id}`, issue_date: "2026-11-01", due_date: "2026-11-02", currency: "EUR", subtotal: "1000.00", tax: "210.00", total: "1210.00", doc_kind: "invoice", status: "ready", findings: [], ...body };
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
    [t.id, id, b.vendor, b.invoice_no, b.due_date, b.currency, b.total, b.status, "0".repeat(64), NOW.toISOString(), NOW.toISOString(), JSON.stringify(b), "0".repeat(64)]);
}

describe("what is no bill", () => {
  it("a receipt, a reminder and a document nobody could read are in no file, no push and no sum of what is owed", async () => {
    const bill = await file(NL, "bill.pdf"), receipt = await file(RECEIPT, "receipt.pdf"), reminder = await file(REMINDER, "reminder.pdf"), terms = await file(TERMS, "terms.pdf");
    await push();
    for (const f of ["xero", "quickbooks", "exact"]) {
      const { text } = await csv(`${f}/bills`);
      expect(text, f).toContain(`(Purser ${bill})`);
      for (const id of [receipt, reminder, terms]) expect(text, `${f} ${id}`).not.toContain(id);
    }
    // The push to Xero sends the same list.
    expect((await bookedBills(new TenantDb(c.env.sql, t.id), null, null)).bills.map((b) => b.id)).toEqual([bill]);
    // Owed: the one bill, on the runner and in the cloud; the others wait for a look.
    const total = (db.prepare("SELECT total FROM ap_invoices WHERE id = ?").get(bill) as { total: string }).total;
    const i = insights(db, new Date("2027-01-10T10:00:00Z"));
    expect([i.open, i.overdue]).toEqual([[{ currency: "EUR", total, count: 1 }], [{ currency: "EUR", total, count: 1 }]]);
    expect(i.waiting.needs_review).toBeGreaterThanOrEqual(2);
    const o = await cloudInsights(new TenantDb(c.env.sql, t.id), new Date("2027-01-10T10:00:00Z")) as { open_cents: unknown; overdue_cents: unknown; waiting: { for_a_person: number } };
    expect([o.open_cents, o.overdue_cents]).toEqual([{ EUR: Math.round(Number(total) * 100) }, { EUR: Math.round(Number(total) * 100) }]);
    expect(o.waiting.for_a_person).toBeGreaterThanOrEqual(2);
  });

  it("a bill that is still held is not in the file, and the answer names it", async () => {
    const bill = await file(NL, "bill.pdf");
    await push();
    await row("AP-0002", { status: "needs_review", findings: [{ code: "iban_changed", level: "review" }] });
    await row("AP-0003", { status: "blocked" });
    const { text, left } = await csv("xero/bills");
    expect(text).toContain(`(Purser ${bill})`); expect(text).not.toMatch(/AP-0002|AP-0003/);
    expect(left).toEqual({ held: { n: 1, ids: ["AP-0002"] } });
  });

  it("a bill whose supplier nobody accepted is in no file, and named as held; what is owed says it apart", async () => {
    const bill = await file(NL, "bill.pdf", false);
    await push();
    const { text, left } = await csv("xero/bills");
    expect(text).not.toContain(bill); expect(left).toEqual({ held: { n: 1, ids: [bill] } });
    expect(await cloudInsights(new TenantDb(c.env.sql, t.id), NOW)).toMatchObject({ open_cents: { EUR: 48_400 }, not_in_books: { count: 1, cents: { EUR: 48_400 } } });
  });

  it("a reminder is none whatever the reader called it, until a person cleared that", async () => {
    expect(isBill({ doc_kind: "invoice", findings: [{ code: "reminder", level: "review" }] })).toBe(false);
    expect(isBill({ doc_kind: "invoice", findings: [{ code: "reminder", level: "warn", cleared: "HC-1" }] })).toBe(true);
    expect(isBill({ doc_kind: "receipt" })).toBe(false);
  });
});

describe("the amount of a bill", () => {
  it("without a subtotal it is the total less its VAT, in every file and in Xero, and the line says so; never 0.00", async () => {
    const id = await file(NO_SUBTOTAL, "nosub.pdf");
    expect(db.prepare("SELECT subtotal, total FROM ap_invoices WHERE id = ?").get(id)).toEqual({ subtotal: "", total: "1210.00" });
    await push();
    for (const f of ["xero", "quickbooks", "exact"] as const) {
      const { text } = await billsCsv(new TenantDb(c.env.sql, t.id), f, null, null);
      expect(text, f).toMatch(f === "exact" ? /,1210\.00,/ : /,1000\.00,/); // Exact's own column is with VAT
      expect(text, f).toContain("no subtotal on the invoice, so this is its total less VAT");
    }
    const [b] = (await bookedBills(new TenantDb(c.env.sql, t.id), null, null)).bills;
    expect((xeroBill(b!).LineItems as { UnitAmount: number; TaxAmount: number; Description: string }[])[0]).toMatchObject({ UnitAmount: 1000, TaxAmount: 210, Description: expect.stringContaining("no subtotal on the invoice") });
  });

  it("one that prints no date of its own is in the period of its last day to pay, never in none", async () => {
    const id = await file(NO_SUBTOTAL.replace("Factuurdatum: 03-11-2026\n", ""), "nodate.pdf");
    await push();
    const has = async (from: string, to: string) => (await billsCsv(new TenantDb(c.env.sql, t.id), "xero", from, to)).text.includes(id);
    expect([await has("2026-11-01", "2026-11-30"), await has("2026-12-01", "2026-12-31")]).toEqual([true, false]);
  });
});

describe("the journals", () => {
  it("Xero's file names no currency: an entry in dollars is left out and named; Exact's file, which names it, keeps it", async () => {
    postEntry(db, { date: "2026-11-02", description: "Software", created_by: "test", lines: [{ account: "6100", debit: 5_000, currency: "EUR" }, { account: "1200", credit: 5_000, currency: "EUR" }] }, NOW);
    postEntry(db, { date: "2026-11-03", description: "US supplier paid", created_by: "test", lines: [{ account: "2100", debit: 185_000, currency: "USD" }, { account: "1201", credit: 185_000, currency: "USD" }] }, NOW);
    await push();
    const x = await csv("xero/journals");
    expect(x.text).toContain("Software"); expect(x.text).not.toMatch(/US supplier paid|1850\.00/);
    expect(x.left.currency!.n).toBeGreaterThanOrEqual(1);
    const e = await journalsCsv(new TenantDb(c.env.sql, t.id), "exact", "2026-11-03", "2026-11-03", "left_out");
    expect(e.text).toMatch(/USD.*US supplier paid/); expect(leftOutHeader(e.named)).toBeNull();
  });
});
