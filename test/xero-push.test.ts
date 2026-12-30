// Bills to Xero after an answer that was lost, and to more than one organisation (cloud/src/books/xero.ts): what was sent is
// written down before it goes, per organisation; after a sending nobody knows the end of, Purser looks at Xero by the bill's
// number and supplier before it sends again. The stand-in keeps an idempotency key 6 minutes, as Xero's page says
// (developer.xero.com, "Idempotent requests", read 30 Dec 2026). No network.
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pushBillsToXero } from "../cloud/src/books/xero.js";
import { XERO_SAID } from "../cloud/src/connectWords.js";
import { importTenant } from "../cloud/src/restore.js";
import { aadOf, sealKeyring } from "../cloud/src/sealed.js";
import { sealUnderDek } from "../cloud/src/tenantDek.js";
import { OAUTH_PROVIDERS } from "../src/lib/oauth.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const TOKEN_KEY = Buffer.alloc(32, 13).toString("base64");
const ORG_A = "aaaaaaaa-0000-4000-8000-00000000000a", ORG_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const MIN = 60_000;
interface Bill { InvoiceID: string; Type: string; InvoiceNumber: string; Status: string; Contact: { Name: string }; Total: number; CurrencyCode: string; org: string }

class FakeXero {
  bills: Bill[] = [];
  looked: URL[] = [];
  keys: { key: string; at: number; answer: { status: number; body: unknown } }[] = [];
  /** What becomes of the next sending: arrives and answers; arrives, answer lost; never arrives; or a status. */
  next: ("ok" | "lost_after" | "lost_before" | { status: number; body?: unknown })[] = [];
  look: "ok" | "lost" | number = "ok";
  constructor(readonly now: () => number) {}
  n = 0;
  put(b: Partial<Bill> & { InvoiceNumber: string; org: string }): Bill {
    const x = { InvoiceID: `00000000-1111-4111-8111-${String(++this.n).padStart(12, "0")}`, Type: "ACCPAY", Status: "DRAFT", Contact: { Name: "Supplier" }, Total: 121, CurrencyCode: "EUR", ...b };
    this.bills.push(x);
    return x;
  }
  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), h = new Headers(init?.headers), org = h.get("xero-tenant-id") ?? "";
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (url.origin !== "https://api.xero.com" || url.pathname !== "/api.xro/2.0/Invoices") return json(404, {});
    if (init?.method === "GET") {
      this.looked.push(url);
      if (this.look === "lost") throw new TypeError("network");
      if (this.look !== "ok") return json(this.look, {});
      const nos = url.searchParams.get("InvoiceNumbers")?.split(","), term = url.searchParams.get("SearchTerm")?.toLowerCase();
      return json(200, { Invoices: this.bills.filter((b) => b.org === org && (nos ? nos.includes(b.InvoiceNumber) : b.InvoiceNumber.toLowerCase().includes(term ?? ""))).slice(0, 100) });
    }
    const how = this.next.shift() ?? "ok", key = h.get("idempotency-key")!;
    if (how === "lost_before") throw new TypeError("network");
    const known = this.keys.find((k) => k.key === key && this.now() - k.at < 6 * MIN);
    if (known) return json(known.answer.status, known.answer.body);
    if (typeof how === "object") { this.keys.push({ key, at: this.now(), answer: { status: how.status, body: how.body ?? {} } }); return json(how.status, how.body ?? {}); }
    const inv = (JSON.parse(String(init?.body)) as { Invoices: { InvoiceNumber: string; Contact: { Name: string } }[] }).Invoices[0]!;
    const made = this.put({ InvoiceNumber: inv.InvoiceNumber, Contact: { Name: inv.Contact.Name }, org });
    const body = { Invoices: [{ InvoiceID: made.InvoiceID, Status: "DRAFT", StatusAttributeString: "OK" }] };
    this.keys.push({ key, at: this.now(), answer: { status: 200, body } });
    if (how === "lost_after") throw new TypeError("network");
    return json(200, body);
  };
}

let c: TestCloud, a: TestTenant, b: TestTenant, x: FakeXero;
beforeEach(async () => {
  c = testCloud();
  x = new FakeXero(() => c.clock.now.getTime());
  c.env.connect = { tokenKey: TOKEN_KEY, fetch: x.fetch, clients: { xero: { clientId: "id", clientSecret: "not-real", redirectUri: `${ORIGIN}/cb` } } };
  a = await c.tenant("company-a"); b = await c.tenant("company-b");
});
afterEach(() => c.close());

async function connected(t: TestTenant, org: string) {
  const ring = await sealKeyring(TOKEN_KEY), now = c.clock.now.toISOString();
  await c.env.sql.run("INSERT INTO books_connections (tenant_id, provider, status, account_ref, scope, access_sealed, refreshing_until, connected_by, connected_at, updated_at) VALUES (?, 'xero', 'connected', ?, '', ?, 0, ?, ?, ?) ON CONFLICT (tenant_id, provider) DO UPDATE SET account_ref = excluded.account_ref",
    [t.id, org, await sealUnderDek(c.env.sql, ring, t.id, "oauth", "access", aadOf(t.id, "xero", "access")), t.owner, now, now]);
}
/** One booked bill in the company's cloud copy. */
async function bill(t: TestTenant, n: number, invoice_no: string, vendor = "Supplier") {
  const id = `AP-${n}`, body = { vendor, invoice_no, issue_date: "2026-11-01", due_date: "2026-12-01", currency: "EUR", subtotal: "100.00", tax: "21.00", total: "121.00", gl_account: "4000", status: "waiting_cfo" };
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, 'EUR', '121.00', 'waiting_cfo', ?, ?, ?, 1, ?, ?)",
    [t.id, id, vendor, invoice_no, body.due_date, "0".repeat(64), "2026-11-01T10:00:00Z", "2026-11-01T10:00:00Z", JSON.stringify(body), "0".repeat(64)]);
  const line = { currency: "EUR", cost_centre: null, vat_code: null, vat_cents: null, party: vendor, due_date: null, doc_ref: null, memo: null };
  const entry = { entry_id: n, posting_date: "2026-11-01", doc_date: "2026-11-01", description: "x", source_key: `ap-accrual|${id}`, doc_ref: null, doc_sha256: null, created_by: "purser-feed", reverses: null, created_at: "2026-11-01T10:00:00Z", prev_hash: "", entry_hash: "",
    lines: [{ ...line, line_no: 1, account: "4000", debit_cents: 10000, credit_cents: 0, vat_code: "P21", vat_cents: 2100 }, { ...line, line_no: 2, account: "1510", debit_cents: 2100, credit_cents: 0 }, { ...line, line_no: 3, account: "2100", debit_cents: 0, credit_cents: 12100 }] };
  await c.env.sql.run("INSERT INTO ledger_entries (tenant_id, entry_id, posting_date, doc_date, description, entry_json, prev_hash, entry_hash) VALUES (?, ?, '2026-11-01', '2026-11-01', 'x', ?, '', '')", [t.id, n, JSON.stringify(entry)]);
}
const push = (t: TestTenant) => pushBillsToXero(c.env.sql, c.env.connect!, { tenantId: t.id, by: t.owner, from: null, to: null, now: c.clock.now });
const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
const rows = (t: TestTenant) => c.env.sql.all<{ organisation: string; invoice_id: string; remote_id: string | null }>("SELECT organisation, invoice_id, remote_id FROM books_pushes WHERE tenant_id = ? ORDER BY organisation, invoice_id", [t.id]);

describe("an answer that was lost", () => {
  it("the bill did arrive: found by its number and supplier, long after Xero forgot the request, and not sent again", async () => {
    await connected(a, ORG_A); await bill(a, 1, "2026-001");
    x.next = ["lost_after"];
    expect(await push(a)).toMatchObject({ pushed: [], already: 0, failed: [{ invoice_id: "AP-1", reason: XERO_SAID.no_answer, why: "no_answer" }] });
    expect(await rows(a)).toEqual([{ organisation: ORG_A, invoice_id: "AP-1", remote_id: null }]);
    later(7 * MIN);
    expect(await push(a)).toMatchObject({ pushed: [], already: 1, failed: [] });
    expect(x.bills).toHaveLength(1);
    expect(x.looked).toHaveLength(1);
    expect(await rows(a)).toEqual([{ organisation: ORG_A, invoice_id: "AP-1", remote_id: x.bills[0]!.InvoiceID }]);
    // And nothing is asked or sent for it again.
    expect(await push(a)).toMatchObject({ pushed: [], already: 1 });
    expect(x.looked).toHaveLength(1);
  });

  it("the bill did not arrive: looked for, then sent, once", async () => {
    await connected(a, ORG_A); await bill(a, 1, "2026-001");
    x.next = ["lost_before"];
    await push(a);
    later(10 * MIN);
    expect((await push(a)).pushed).toEqual([{ invoice_id: "AP-1", xero_invoice_id: x.bills[0]!.InvoiceID }]);
    expect(x.looked).toHaveLength(1);
    expect(x.bills).toHaveLength(1);
  });

  it("another supplier's bill with the same number is not taken for it; the same supplier in other letters is", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001", "Bakkerij Smit B.V."); await bill(a, 2, "002", "Bakkerij Smit B.V.");
    x.put({ InvoiceNumber: "001", Contact: { Name: "Drukkerij Jansen" }, org: ORG_A });
    x.put({ InvoiceNumber: "001", Type: "ACCREC", Contact: { Name: "Bakkerij Smit B.V." }, org: ORG_A });
    x.put({ InvoiceNumber: "002", Contact: { Name: "BAKKERIJ  Smit B.V." }, org: ORG_A });
    x.next = ["lost_before", "lost_before"];
    await push(a);
    expect(await push(a)).toMatchObject({ pushed: [{ invoice_id: "AP-1" }], already: 1, failed: [] });
    expect(x.bills).toHaveLength(4);
  });

  it("one there with another amount or currency is not taken for it and not sent beside it: both amounts are shown, each time, until a person decides", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "002");
    x.next = ["lost_before", "lost_before"];
    await push(a);
    const less = x.put({ InvoiceNumber: "001", Total: 120.99, org: ORG_A }), dollars = x.put({ InvoiceNumber: "002", CurrencyCode: "USD", org: ORG_A });
    for (let i = 0; i < 2; i++) expect(await push(a)).toMatchObject({ pushed: [], already: 0, failed: [], other_amount: [
      { invoice_id: "AP-1", xero_invoice_id: less.InvoiceID, in_purser: "EUR 121.00", in_xero: "EUR 120.99" }, { invoice_id: "AP-2", xero_invoice_id: dollars.InvoiceID, in_purser: "EUR 121.00", in_xero: "USD 121.00" }] });
    expect((await rows(a)).map((r) => r.remote_id)).toEqual([null, null]);
    expect(x.bills).toHaveLength(2);
    // Corrected there: it is the same bill now. Deleted there: Purser's own may go.
    less.Total = 121; dollars.Status = "DELETED";
    expect(await push(a)).toMatchObject({ already: 1, pushed: [{ invoice_id: "AP-2" }], other_amount: [] });
  });

  it("the same bill beside one with another amount is the one taken; one deleted there after it arrived is not sent again", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "002");
    x.next = ["lost_before", "lost_after"];
    await push(a);
    x.put({ InvoiceNumber: "001", Total: 5, org: ORG_A }); const same = x.put({ InvoiceNumber: "001", org: ORG_A });
    x.bills.find((y) => y.InvoiceNumber === "002")!.Status = "DELETED";
    expect(await push(a)).toMatchObject({ already: 2, pushed: [], other_amount: [] });
    expect((await rows(a))[0]!.remote_id).toBe(same.InvoiceID);
  });

  it("an amount Xero does not say is no match", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001");
    x.next = ["lost_before"];
    await push(a);
    x.put({ InvoiceNumber: "001", Total: "121.00" as unknown as number, org: ORG_A });
    expect((await push(a)).other_amount).toMatchObject([{ in_xero: "EUR ?" }]);
  });

  it("Xero cannot be asked: nothing is sent, and the push stops there", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "002");
    x.next = ["lost_after", "lost_after"];
    await push(a);
    for (const how of ["lost", 429, 500] as const) {
      x.look = how; x.looked = [];
      expect(await push(a)).toMatchObject({ pushed: [], already: 0, failed: [{ invoice_id: "AP-1", reason: XERO_SAID.unseen, why: "unseen" }], remaining: 1 });
      expect(x.looked).toHaveLength(1);
    }
    expect(x.bills).toHaveLength(2);
    x.look = "ok";
    expect(await push(a)).toMatchObject({ already: 2, failed: [] });
  });

  it("a number is the supplier's text: it stays one encoded value, and one with a comma is searched another way", async () => {
    await connected(a, ORG_A); await bill(a, 1, '7" OR Type=="ACCREC"&x=1'); await bill(a, 2, "INV,2026,77");
    x.next = ["lost_after", "lost_after"];
    await push(a);
    expect(await push(a)).toMatchObject({ already: 2, failed: [] });
    expect([...x.looked[0]!.searchParams.keys()]).toEqual(["InvoiceNumbers", "summaryOnly", "page"]);
    expect(x.looked[0]!.searchParams.get("InvoiceNumbers")).toBe('7" OR Type=="ACCREC"&x=1');
    expect(x.looked[1]!.searchParams.get("SearchTerm")).toBe("2026");
    expect(x.bills).toHaveLength(2);
  });

  it("too many bills to be sure of: not sent, and the others go on", async () => {
    await connected(a, ORG_A); await bill(a, 1, "A,1"); await bill(a, 2, "B-2");
    x.next = ["lost_before"];
    await push(a);
    for (let i = 0; i < 101; i++) x.put({ InvoiceNumber: `A${i}`, org: ORG_A });
    await bill(a, 3, "C-3");
    expect(await push(a)).toMatchObject({ pushed: [{ invoice_id: "AP-3" }], already: 1, failed: [{ invoice_id: "AP-1", reason: XERO_SAID.unseen, why: "unseen" }] });
  });
});

describe("a refusal", () => {
  it("what Xero says is wrong is told; the next try is a new request, not the answer Xero remembers, and needs no look", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001");
    x.next = [{ status: 400, body: { Elements: [{ ValidationErrors: [{ Message: "Account code '4000' is not valid" }] }] } }];
    expect((await push(a)).failed).toEqual([{ invoice_id: "AP-1", reason: "Xero: Account code '4000' is not valid" }]);
    expect(await rows(a)).toMatchObject([{ remote_id: "" }]);
    later(MIN);
    expect((await push(a)).pushed).toHaveLength(1);
    expect(x.looked).toEqual([]);
  });

  it("an answer without a reason says nothing about the bill: the next try looks first", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001");
    x.next = [{ status: 500 }];
    expect((await push(a)).failed).toEqual([{ invoice_id: "AP-1", reason: XERO_SAID.no_answer, why: "no_answer" }]);
    expect(await rows(a)).toMatchObject([{ remote_id: null }]);
    later(7 * MIN);
    expect((await push(a)).pushed).toHaveLength(1);
    expect(x.looked).toHaveLength(1);
  });

  it("two pushes at once send each bill once", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "002");
    await Promise.all([push(a), push(a)]);
    await push(a);
    expect(x.bills.map((y) => y.InvoiceNumber).sort()).toEqual(["001", "002"]);
  });
});

describe("what was sent is kept per organisation", () => {
  it("another organisation gets the bills too; back at the first one nothing goes twice", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001");
    expect((await push(a)).pushed).toHaveLength(1);
    await connected(a, ORG_B);
    expect(await push(a)).toMatchObject({ organisation: ORG_B, already: 0, pushed: [{ invoice_id: "AP-1" }] });
    await connected(a, ORG_A);
    expect(await push(a)).toMatchObject({ organisation: ORG_A, already: 1, pushed: [] });
    expect(x.bills.map((y) => y.org)).toEqual([ORG_A, ORG_B]);
    expect((await rows(a)).map((r) => r.organisation)).toEqual([ORG_A, ORG_B]);
  });

  it("another company's bills, in the same organisation, are its own", async () => {
    await connected(a, ORG_A); await connected(b, ORG_A); await bill(a, 1, "001"); await bill(b, 1, "001", "Other supplier");
    await push(a);
    expect((await push(b)).pushed).toHaveLength(1);
    expect(await rows(b)).toHaveLength(1);
  });

  it("a bill sent before the organisation was kept, also one from an older backup, is looked for before it goes", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "002");
    for (const n of [1, 2]) await c.env.sql.run("INSERT INTO books_pushes (tenant_id, provider, invoice_id, remote_id, pushed_at, pushed_by) VALUES (?, 'xero', ?, 'old', '2026-11-20', 'u')", [a.id, `AP-${n}`]);
    x.put({ InvoiceNumber: "001", org: ORG_A });
    expect(await push(a)).toMatchObject({ already: 1, pushed: [{ invoice_id: "AP-2" }] });
    expect(x.bills).toHaveLength(2);
    // An export of the old shape has no organisation: it restores, as not known.
    const empty = await c.tenant("restored");
    await importTenant(c.env.sql, c.env.blobs, { format: "purser-cloud-export/v2", books_pushes: [{ tenant_id: "t_old", provider: "xero", invoice_id: "AP-9", remote_id: "r", pushed_at: "2026-11-20", pushed_by: "u" }] }, {}, { tenantId: empty.id, now: c.clock.now, stillHere: { people: [] } });
    expect(await rows(empty)).toEqual([{ organisation: "", invoice_id: "AP-9", remote_id: "r" }]);
  });

  it("migration 0161 keeps every row of a database made before it", () => {
    const db = new Database(":memory:"), read = (f: string) => readFileSync(`cloud/migrations/${f}`, "utf8"), MINE = "0161_books_pushes_organisation.sql";
    for (const f of readdirSync("cloud/migrations").sort().filter((f) => f < MINE)) db.exec(read(f));
    db.exec("DROP TABLE books_pushes");
    db.exec("CREATE TABLE books_pushes ( tenant_id TEXT NOT NULL, provider TEXT NOT NULL, invoice_id TEXT NOT NULL, remote_id TEXT NOT NULL, pushed_at TEXT NOT NULL, pushed_by TEXT NOT NULL, PRIMARY KEY (tenant_id, provider, invoice_id) )");
    db.exec("INSERT INTO books_pushes VALUES ('t_a', 'xero', 'AP-1', 'r1', '2026-11-20', 'u'), ('t_b', 'xero', 'AP-1', 'r2', '2026-11-21', 'u')");
    db.exec(read(MINE));
    expect(db.prepare("SELECT * FROM books_pushes ORDER BY tenant_id").all()).toEqual([
      { tenant_id: "t_a", provider: "xero", organisation: "", invoice_id: "AP-1", remote_id: "r1", pushed_at: "2026-11-20", pushed_by: "u" },
      { tenant_id: "t_b", provider: "xero", organisation: "", invoice_id: "AP-1", remote_id: "r2", pushed_at: "2026-11-21", pushed_by: "u" }]);
    db.close();
  });
});

it("the console says each reason in both languages, the English as the API does", async () => {
  const { MESSAGES } = await import("../src/ui/i18n.js");
  for (const [k, v] of Object.entries(XERO_SAID)) {
    expect((MESSAGES.en as Record<string, string>)[`cs.conn.xero_why.${k}`]).toBe(v);
    expect((MESSAGES.nl as Record<string, string>)[`cs.conn.xero_why.${k}`]).toMatch(/^[A-Z].+\.$/);
  }
});

it("Purser asks Xero for no right to attach files, and the page says the PDF does not go with it", async () => {
  expect(OAUTH_PROVIDERS.xero.scopes).toEqual(["offline_access", "accounting.invoices", "accounting.contacts"]);
  const { MESSAGES } = await import("../src/ui/i18n.js");
  expect(MESSAGES.en["cs.conn.xero_drafts"]).toMatch(/without the PDF/);
  expect(MESSAGES.nl["cs.conn.xero_drafts"]).toMatch(/zonder de pdf/);
});
