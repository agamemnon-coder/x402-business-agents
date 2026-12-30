// Bills to Xero after an answer that was lost, and to more than one organisation (cloud/src/books/xero.ts): what was sent is
// written down before it goes, per organisation; after a sending nobody knows the end of, Purser looks at Xero by the bill's
// number and supplier before it sends again. The stand-in keeps an idempotency key 6 minutes, as Xero's page says
// (developer.xero.com, "Idempotent requests", read 30 Dec 2026). A bill that was in a file for Xero is looked up too, and is
// sent only when a call names it. No network.
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Caller } from "../cloud/src/auth.js";
import { makeFile, type MakeFile, planFile } from "../cloud/src/bookFiles.js";
import { pushBillsToXero } from "../cloud/src/books/xero.js";
import { importTenant } from "../cloud/src/restore.js";
import { aadOf, sealKeyring } from "../cloud/src/sealed.js";
import { sealUnderDek } from "../cloud/src/tenantDek.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { OAUTH_PROVIDERS } from "../src/lib/oauth.js";
import { MESSAGES } from "../src/ui/i18n.js";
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
    expect(await push(a)).toMatchObject({ pushed: [], already: 0, failed: [{ invoice_id: "AP-1", reason: MESSAGES.en["cs.conn.xero_why.no_answer"], why: "no_answer" }] });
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
      expect(await push(a)).toMatchObject({ pushed: [], already: 0, failed: [{ invoice_id: "AP-1", reason: MESSAGES.en["cs.conn.xero_why.unseen"], why: "unseen" }], remaining: 1 });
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
    expect(await push(a)).toMatchObject({ pushed: [{ invoice_id: "AP-3" }], already: 1, failed: [{ invoice_id: "AP-1", reason: MESSAGES.en["cs.conn.xero_why.unseen"], why: "unseen" }] });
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
    expect((await push(a)).failed).toEqual([{ invoice_id: "AP-1", reason: MESSAGES.en["cs.conn.xero_why.no_answer"], why: "no_answer" }]);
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

/** A file for the bookkeeping package, made at this moment. */
const file = (t: TestTenant, f: Partial<MakeFile> = {}) => makeFile(new TenantDb(c.env.sql, t.id), { kind: "session", tenantId: t.id, scopes: new Set(["read", "admin"]), user: t.owner, principal: t.owner } as unknown as Caller,
  { format: "xero", what: "bills", scope: "new", ...f }, c.clock.now, { blobs: { get: async () => null } as never, company: async () => "Acme" });
const after = (t: TestTenant, afterAll: string[]) => pushBillsToXero(c.env.sql, c.env.connect!, { tenantId: t.id, by: t.owner, from: null, to: null, afterAll, now: c.clock.now });

describe("a bill that was in a file for Xero", () => {
  it("not at Xero: not sent, each time, but named with the file and its day; a bill no file held goes as ever, and first", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await file(a);
    const made_at = c.clock.now.toISOString();
    await bill(a, 2, "002"); later(MIN);
    expect(await push(a)).toMatchObject({ pushed: [{ invoice_id: "AP-2" }], already: 0, failed: [], in_file: [{ invoice_id: "AP-1", file: 1, made_at, journals: false }], remaining: 0 });
    expect(await push(a)).toMatchObject({ pushed: [], already: 1, in_file: [{ invoice_id: "AP-1" }], remaining: 0 });
    expect(x.bills.map((y) => y.InvoiceNumber)).toEqual(["002"]);
    // Nothing is written for it: it did not go, and the next file knows it from the file alone.
    expect((await rows(a)).map((r) => r.invoice_id)).toEqual(["AP-2"]);
  });

  it("there with the same amount, also under the number the file gave it: it arrived, and is not asked for again", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "7", "Smit"); await bill(a, 3, "7", "Jansen, Vis & Co"); await file(a);
    x.put({ InvoiceNumber: "001", org: ORG_A }); x.put({ InvoiceNumber: "7 (Smit)", Contact: { Name: "Smit" }, org: ORG_A }); x.put({ InvoiceNumber: "7 (Jansen, Vis & Co)", Contact: { Name: "Jansen, Vis & Co" }, org: ORG_A });
    expect(await push(a)).toMatchObject({ pushed: [], already: 3, failed: [], in_file: [], other_amount: [] });
    expect((await rows(a)).map((r) => r.remote_id)).toEqual(x.bills.map((y) => y.InvoiceID));
    // Two in one look-up; the one with a comma by itself.
    expect(x.looked.map((u) => [...u.searchParams.keys()][0])).toEqual(["InvoiceNumbers", "SearchTerm"]);
    expect(await push(a)).toMatchObject({ already: 3 });
    expect(x.looked).toHaveLength(2); expect(x.bills).toHaveLength(3);
  });

  it("there with another amount: both amounts are shown, and it is not sent, not even when a call names it", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await file(a);
    x.put({ InvoiceNumber: "001", Total: 120.99, org: ORG_A });
    for (const go of [() => push(a), () => after(a, ["AP-1"])]) expect(await go()).toMatchObject({ pushed: [], already: 0, in_file: [], other_amount: [{ invoice_id: "AP-1", in_purser: "EUR 121.00", in_xero: "EUR 120.99" }] });
    expect(x.bills).toHaveLength(1);
    expect(await rows(a)).toEqual([]);
  });

  it("sent after all: exactly the bills the call names, once, and each only when it is still not at Xero", async () => {
    await connected(a, ORG_A); for (const n of [1, 2, 3]) await bill(a, n, `00${n}`);
    await file(a); await bill(a, 4, "004");
    x.put({ InvoiceNumber: "002", org: ORG_A });
    expect(await after(a, ["AP-1", "AP-2", "AP-4", "AP-99"])).toMatchObject({ pushed: [{ invoice_id: "AP-1" }], already: 1, in_file: [], failed: [], remaining: 2 });
    expect(x.bills.map((y) => y.InvoiceNumber)).toEqual(["002", "001"]);
    expect(await after(a, ["AP-1"])).toMatchObject({ pushed: [], already: 2 });
    expect(await push(a)).toMatchObject({ pushed: [{ invoice_id: "AP-4" }], already: 2, in_file: [{ invoice_id: "AP-3" }] });
    expect(x.bills).toHaveLength(3);
  });

  it("sent after all and the answer lost: looked for before anything else, and it takes a call that names it to send again", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "002"); await file(a);
    x.next = ["lost_after", "lost_before"];
    expect((await after(a, ["AP-1", "AP-2"])).failed.map((f) => f.why)).toEqual(["no_answer", "no_answer"]);
    later(7 * MIN);
    expect(await push(a)).toMatchObject({ pushed: [], already: 1, in_file: [{ invoice_id: "AP-2" }] });
    expect(await after(a, ["AP-2"])).toMatchObject({ pushed: [{ invoice_id: "AP-2" }] });
    expect(x.bills).toHaveLength(2);
  });

  it("Xero does not say, or says too much: nothing is sent, also when a call names it", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "002"); await file(a);
    for (const how of ["lost", 429, 500] as const) for (const go of [() => push(a), () => after(a, ["AP-1", "AP-2"])]) {
      x.look = how;
      expect(await go()).toMatchObject({ pushed: [], in_file: [], failed: [{ invoice_id: "AP-1", why: "unseen" }], remaining: 1 });
    }
    x.look = "ok";
    for (let i = 0; i < 100; i++) x.put({ InvoiceNumber: "001", Contact: { Name: `Other ${i}` }, org: ORG_A });
    expect((await after(a, ["AP-1"])).failed).toMatchObject([{ invoice_id: "AP-1", why: "unseen" }]);
    expect(x.bills).toHaveLength(100);
  });

  it("the file with everything as journals holds the bill too, and says that Xero shows no bill of it", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await file(a, { what: "all" });
    expect(await push(a)).toMatchObject({ pushed: [], in_file: [{ invoice_id: "AP-1", file: 1, journals: true }] });
    expect((await after(a, ["AP-1"])).pushed).toHaveLength(1);
  });

  it("a file for another package, the journals beside the bills and another company's file say nothing about Xero", async () => {
    await connected(a, ORG_A); await connected(b, ORG_B); await bill(a, 1, "001"); await bill(b, 1, "001");
    await file(a, { format: "lines" }); await file(b);
    expect(await push(a)).toMatchObject({ pushed: [{ invoice_id: "AP-1" }], in_file: [] });
    expect(x.looked).toEqual([]);
    // Nor can one company's call send another's bill.
    await bill(b, 2, "B-2"); await file(b);
    expect(await after(a, ["AP-2"])).toMatchObject({ pushed: [], in_file: [] });
    expect((await push(b)).in_file.map((f) => f.invoice_id)).toEqual(["AP-1", "AP-2"]);
    expect(x.bills).toHaveLength(1);
  });

  it("once sent from here, a new file does not hold it, not even when a person asks for what an earlier file held", async () => {
    await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "002"); await file(a);
    await after(a, ["AP-1"]);
    const plan = async (what: "bills" | "all") => (await planFile(new TenantDb(c.env.sql, a.id), { format: "xero", what, scope: "period", from: "2026-01-01", to: "2026-12-31", again: true })).file;
    const again = await plan("bills"), all = await plan("all");
    expect(again.bills.map((y) => y.id)).toEqual(["AP-2"]); expect(again.named.sent).toEqual(["AP-1"]);
    expect(all.entries).toEqual([2]); expect(all.named.sent).toEqual(["AP-1"]);
  });

  it("many bills of earlier files: looked up together, so a push stays far under Xero's 60 calls a minute, and at most 25 are sent", async () => {
    await connected(a, ORG_A); for (let n = 1; n <= 60; n++) await bill(a, n, `N-${n}`);
    await file(a);
    const seen = await push(a);
    expect(seen.in_file).toHaveLength(60); expect(x.looked).toHaveLength(3); expect(seen.remaining).toBe(0);
    const ids = seen.in_file.map((f) => f.invoice_id), went = await after(a, ids);
    expect(went.pushed).toHaveLength(25); expect(went.remaining).toBe(35); expect(x.looked.length).toBeLessThan(10);
    expect((await after(a, ids)).pushed).toHaveLength(25);
    expect(new Set(x.bills.map((y) => y.InvoiceNumber)).size).toBe(50); expect(x.bills).toHaveLength(50);
  });
});

it("an accepted credit note is named and not sent; it is in the file for Xero", async () => {
  await connected(a, ORG_A); await bill(a, 1, "001"); await bill(a, 2, "CN-2");
  await c.env.sql.run("UPDATE invoices SET body_json = json_set(body_json, '$.doc_kind', 'credit_note') WHERE tenant_id = ? AND id = 'AP-2'", [a.id]);
  await c.env.sql.run(`UPDATE ledger_entries SET entry_json = replace(replace(replace(entry_json, '"debit_cents":10000,"credit_cents":0', '"debit_cents":0,"credit_cents":10000'), '"vat_cents":2100', '"vat_cents":-2100'), '"debit_cents":0,"credit_cents":12100', '"debit_cents":12100,"credit_cents":0') WHERE tenant_id = ? AND entry_id = 2`, [a.id]);
  expect(await push(a)).toMatchObject({ pushed: [{ invoice_id: "AP-1" }], credits: ["AP-2"], needs_code: 0 });
  expect(x.bills).toHaveLength(1);
  expect((await planFile(new TenantDb(c.env.sql, a.id), { format: "xero", what: "bills", scope: "new" })).file.credits.map((y) => y.id)).toEqual(["AP-2"]);
  // Naming it does not send it either.
  expect(await after(a, ["AP-2"])).toMatchObject({ pushed: [], credits: ["AP-2"] });
});

it("the route takes a list of ids and nothing else in its place, and only from a signed-in owner", async () => {
  await connected(a, ORG_A); await bill(a, 1, "001"); await file(a);
  const post = (key: string, body: object) => c.req("POST", "/v1/connect/xero/bills", { key, body });
  for (const after_all of [true, "AP-1", [], [1], [""], Array.from({ length: 201 }, (_, i) => `AP-${i}`)]) expect((await post(a.session, { after_all })).status, JSON.stringify(after_all).slice(0, 40)).toBe(400);
  expect((await post(a.key, { after_all: ["AP-1"] })).status).toBe(403);
  expect(x.bills).toEqual([]);
  expect((await post(a.session, {})).json).toMatchObject({ pushed: [], in_file: [{ invoice_id: "AP-1" }] });
  expect((await post(a.session, { after_all: ["AP-1"] })).json).toMatchObject({ pushed: [{ invoice_id: "AP-1" }], in_file: [] });
});

it("Purser asks Xero for no right to attach files, and the page says the PDF does not go with it", async () => {
  expect(OAUTH_PROVIDERS.xero.scopes).toEqual(["offline_access", "accounting.invoices", "accounting.contacts"]);
  expect(MESSAGES.en["cs.conn.xero_drafts"]).toMatch(/without the PDF/);
  expect(MESSAGES.nl["cs.conn.xero_drafts"]).toMatch(/zonder de pdf/);
});
