// The files for the bookkeeping package, and that nothing goes in twice (30 Dec 2026; cloud/src/bookFiles.ts, connections.ts).
// The refusals first: who may make one, what is no file, another company; a purchase is never in the bills file and in the
// journals beside it; what an earlier file held is not in the next one; a bill that changed or left the books is named and never
// sent again by itself. Then: an earlier file again, byte for byte, or the word that it changed.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fileAgain, makeFile, planFile, previewFile, type MakeFile } from "../cloud/src/bookFiles.js";
import { billsCsv, journalsCsv, leftOutHeader } from "../cloud/src/connections.js";
import type { Caller } from "../cloud/src/auth.js";
import { savePackageCodes } from "../cloud/src/bookCodes.js";
import { SESSION_WRITE_ROUTES } from "../cloud/src/stepUp.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-30T10:00:00Z");
let c: TestCloud, t: TestTenant, o: TestTenant, n: number;
/** Exact's codes, filled in: without them its file is refused, which has its own tests below. */
const coded = (of: TestTenant) => savePackageCodes(new TenantDb(c.env.sql, of.id), me(of), { journals: { purchase: "60", memorial: "90" }, suppliers: ["Bergtex", "Alfa", "Beta"].map((name, i) => ({ name, code: `${i + 1}` })) }, NOW);
beforeEach(async () => { c = testCloud(); t = await c.tenant("files"); o = await c.tenant("other"); n = 0; await coded(t); await coded(o); });
afterEach(() => c.close());
const MADE = { blobs: { get: async () => null } as never, company: async () => "Acme" };
const db = (of = t) => new TenantDb(c.env.sql, of.id);
const me = (of = t): Caller => ({ kind: "session", tenantId: of.id, scopes: new Set(["read", "admin"]), user: of.owner, principal: of.owner } as unknown as Caller);

interface L { a: string; d?: number; c?: number; v?: string; vat?: number; cur?: string }
async function entry(key: string | null, lines: L[], x: { day?: string; reverses?: number; of?: TestTenant } = {}): Promise<number> {
  const of = x.of ?? t, id = ++n;
  const e = { entry_id: id, posting_date: x.day ?? "2026-12-10", doc_date: x.day ?? "2026-12-10", description: key ?? `entry ${id}`, source_key: key, doc_ref: null, doc_sha256: null, created_by: "x", reverses: x.reverses ?? null, created_at: NOW.toISOString(), prev_hash: "", entry_hash: `${id}`,
    lines: lines.map((l, i) => ({ line_no: i + 1, account: l.a, debit_cents: l.d ?? 0, credit_cents: l.c ?? 0, currency: l.cur ?? "EUR", cost_centre: null, vat_code: l.v ?? null, vat_cents: l.vat ?? null, party: null, due_date: null, doc_ref: null, memo: null })) };
  await c.env.sql.run("INSERT INTO ledger_entries (tenant_id, entry_id, posting_date, doc_date, description, prev_hash, entry_hash, entry_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [of.id, id, e.posting_date, e.doc_date, e.description, e.prev_hash, e.entry_hash, JSON.stringify(e)]);
  return id;
}
interface D { no?: string; vendor?: string; net?: number; vat?: number; credit?: boolean; cur?: string; day?: string; code?: string; of?: TestTenant; booked?: boolean; accepted?: boolean; status?: string }
const m = (x: number) => (x / 100).toFixed(2);
async function row(id: string, d: D = {}) {
  const net = d.net ?? 10_000, vat = d.vat ?? 2_100, of = d.of ?? t;
  const b = { vendor: d.vendor ?? "Bergtex", invoice_no: d.no ?? `N-${id}`, issue_date: d.day ?? "2026-12-10", due_date: d.credit ? "" : "2027-01-10", currency: d.cur ?? "EUR", subtotal: m(net), tax: m(vat), total: m(net + vat), doc_kind: d.credit ? "credit_note" : "invoice", status: d.status ?? (d.credit ? "needs_review" : "ready"), findings: [], ...(d.credit && d.booked !== false ? { credit_accepted_at: NOW.toISOString() } : {}) };
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
    [of.id, id, b.vendor, b.invoice_no, b.due_date, b.currency, b.total, b.status, "0".repeat(64), NOW.toISOString(), NOW.toISOString(), JSON.stringify(b), "0".repeat(64)]);
}
/** A bill or a credit note, booked as src/ledger/feed.ts books it. */
async function doc(id: string, d: D = {}): Promise<number> {
  await row(id, d);
  const net = d.net ?? 10_000, vat = d.vat ?? 2_100, x = { cur: d.cur ?? "EUR" }, s = d.credit ? -1 : 1, side = (v: number): Partial<L> => (v > 0 ? { d: v } : { c: -v });
  if (d.booked === false) return 0;
  return entry(`ap-accrual|${id}`, [{ a: "6100", ...side(s * net), ...x, ...(d.code === "" ? {} : { v: d.code ?? "P21", vat: s * vat }) }, ...(vat ? [{ a: "1510", ...side(s * vat), ...x }] : []), { a: "2100", ...side(-s * (net + vat)), ...x }], { ...(d.day ? { day: d.day } : {}), ...(d.of ? { of: d.of } : {}) });
}
const pay = (amount: number) => entry(`transfer|r-${n}|2100|1200|EUR`, [{ a: "2100", d: amount }, { a: "1200", c: amount }]);
const ask = (a: Partial<MakeFile> = {}): MakeFile => ({ format: "exact", what: "bills", scope: "new", ...a });
const make = async (a: Partial<MakeFile> = {}) => (await makeFile(db(), me(), ask(a), NOW, MADE)).n;
const plan = async (a: Partial<MakeFile> = {}) => { const { file } = await planFile(db(), ask(a)); return { ids: [...file.bills, ...file.credits].map((b) => b.id), entries: file.entries, left: JSON.parse(leftOutHeader(file.named) ?? "{}") as Record<string, { n: number; ids: string[] }> }; };

describe("a company with many bills", () => {
  it("names twenty of each of five reasons, and no statement carries more than the 100 values D1 takes", async () => {
    const some = Array.from({ length: 21 }, (_, i) => String(i + 1).padStart(2, "0"));
    for (const i of some) await doc(`AP-B${i}`);
    await make();
    for (const i of some) { await doc(`AP-H${i}`, { booked: false }); await doc(`AP-C${i}`, { booked: false, credit: true }); await doc(`AP-V${i}`, { code: "" }); await doc(`AP-S${i}`, { vendor: "Gamma" }); }
    const bound: number[] = [], sql = c.env.sql;
    // Every statement as it goes out, with how many values it carries.
    const counted = new Proxy(sql, { get: (of, k) => { const f = Reflect.get(of, k) as unknown; return typeof f !== "function" ? f : (...a: unknown[]) => { if (Array.isArray(a[1])) bound.push(a[1].length); return (f as (...x: unknown[]) => unknown).apply(of, a); }; } });
    const seen = (await previewFile(new TenantDb(counted, t.id), ask())) as { left: Record<string, { n: number; ids: string[] }>; names: Record<string, string> };
    const five = Object.values(seen.left).filter((x) => x.n === 21);
    expect([five.length, five.map((x) => x.ids.length)]).toEqual([5, [20, 20, 20, 20, 20]]);
    expect(Object.keys(seen.names)).toHaveLength(100);
    expect(bound.length).toBeGreaterThan(2); expect(Math.max(...bound)).toBeLessThanOrEqual(100);
    // The names are of this company's own bills alone.
    expect((await previewFile(db(o), ask())) as object).toMatchObject({ left: {}, names: {} });
  });
});

describe("who makes a file, and what is none", () => {
  it("a person who does the books, in a session; never a key, a viewer or the CFO; a wrong question is refused and writes nothing", async () => {
    await doc("AP-1");
    const post = (key: string, body: object = ask()) => c.req("POST", "/v1/books/files", { key, body });
    await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } });
    expect(SESSION_WRITE_ROUTES.has("POST /v1/books/files")).toBe(true);
    const viewer = await addPerson(c, "files", t.session, "viewer"), accountant = await addPerson(c, "files", t.session, "accountant");
    for (const key of [t.key, viewer.session]) expect((await post(key)).status).toBe(403);
    for (const bad of [{}, ask({ format: "sage" as never }), ask({ what: "all", format: "quickbooks" }), ask({ scope: "period" }), ask({ scope: "period", from: "2026-12-31", to: "2026-12-01" }), ask({ again: true }), { ...ask(), amount: "1.00" }]) expect((await post(accountant.session, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await c.req("GET", "/v1/books/files/preview?format=exact&what=bills", { key: t.key })).status).toBe(400);
    expect((await c.req("GET", "/v1/books/files", { key: t.key })).json.files).toEqual([]);
    const r = await post(accountant.session); expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ n: 1, files: [{ n: 1, format: "exact", what: "bills", scope: "new", bills: 1, credits: 0, entries: 0, by: expect.any(String) }] });
    expect((await post(accountant.session)).json).toMatchObject({ code: "nothing_new" });
  });

  it("another company has none of it: not the list, not the file, not what counts as new", async () => {
    await doc("AP-1"); await make(); await doc("AP-1", { of: o });
    expect((await c.req("GET", "/v1/books/files", { key: o.key })).json.files).toEqual([]);
    expect((await c.req("GET", "/v1/books/files/1/file", { key: o.key })).status).toBe(404);
    expect((await planFile(db(o), ask())).file.bills.map((b) => b.id)).toEqual(["AP-1"]);
    for (const x of ["0", "2", "x", "1e3"]) expect((await c.req("GET", `/v1/books/files/${x}/file`, { key: t.key })).status).toBe(404);
  });

  it("two people at the same moment: one file, and the other is told", async () => {
    await doc("AP-1");
    const r = await Promise.allSettled([makeFile(db(), me(), ask(), NOW, MADE), makeFile(db(), me(), ask(), NOW, MADE)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: expect.stringMatching(/busy|nothing_new/) });
  });
});

describe("no purchase twice", () => {
  it("the journals beside the bills hold none, not even one taken back or booked again; the whole ledger does, in a file of its own", async () => {
    const first = await doc("AP-1"), back = await entry(`reverse:${first}`, [{ a: "6100", c: 10_000, v: "P21", vat: -2_100 }, { a: "1510", c: 2_100 }, { a: "2100", d: 12_100 }], { reverses: first });
    const again = await entry("ap-accrual|AP-1@v2", [{ a: "6900", d: 10_000, v: "P21", vat: 2_100 }, { a: "1510", d: 2_100 }, { a: "2100", c: 12_100 }]);
    const note = await doc("AP-2", { credit: true }), paid = await pay(12_100);
    for (const f of ["xero", "exact"] as const) {
      const j = await journalsCsv(db(), f, null, null, "left_out"), all = await journalsCsv(db(), f, null, null, "in");
      expect(j.entries).toEqual([paid]); expect(j.named.bills).toEqual(["AP-1", "AP-2"]); expect(j.text).not.toMatch(/ap-accrual|reverse/);
      expect(all.entries).toEqual([first, back, again, note, paid]);
      const got = await c.req("GET", `/v1/export/csv/${f}/journals`, { key: t.key });
      expect(got.res.headers.get("x-purser-not-in-file")).toBe(JSON.stringify({ bills: { n: 2, ids: ["AP-1", "AP-2"] } }));
    }
    expect((await billsCsv(db(), "exact", null, null)).text).toContain("6900");
  });

  it("what one file held is not in the next, not in a period and not in the whole ledger; only a person's tick puts it in again", async () => {
    await doc("AP-1"); const paid = await pay(500);
    await make();
    expect(await plan()).toMatchObject({ ids: [], left: { before: { n: 1, ids: ["AP-1"] } } });
    const second = await doc("AP-2");
    expect((await plan()).ids).toEqual(["AP-2"]);
    const span = { scope: "period" as const, from: "2026-12-01", to: "2026-12-31" };
    expect((await plan(span)).ids).toEqual(["AP-2"]); expect((await plan({ ...span, again: true }))).toMatchObject({ ids: ["AP-1", "AP-2"], left: {} });
    // The bill went along as a bill: the whole ledger leaves its entries out, and says so.
    expect(await plan({ what: "all" })).toMatchObject({ entries: [paid, second], left: { before: { ids: ["AP-1"] } } });
    await make({ what: "all" });
    // And the other way round.
    expect(await plan()).toMatchObject({ ids: [], left: { before: { ids: ["AP-1", "AP-2"] } } });
    expect((await plan({ what: "journals" })).entries).toEqual([]);
    // Another package is another administration: nothing went there yet.
    expect((await plan({ format: "lines" })).ids).toEqual(["AP-1", "AP-2"]);
    // But the page says so before it is made: Exact Online takes its own file and a UBL.
    expect(await previewFile(db(), ask({ format: "ubl" }))).toMatchObject({ bills: 2, also: { exact: 1 } });
  });

  it("a bill that went to Xero through the link is not in Xero's file, unless Xero refused it", async () => {
    await doc("AP-1"); await doc("AP-2"); await doc("AP-3");
    for (const [id, remote] of [["AP-1", "x-1"], ["AP-3", ""]]) await c.env.sql.run("INSERT INTO books_pushes (tenant_id, provider, invoice_id, remote_id, pushed_at, pushed_by) VALUES (?, 'xero', ?, ?, ?, 'u')", [t.id, id!, remote!, NOW.toISOString()]);
    expect(await plan({ format: "xero" })).toMatchObject({ ids: ["AP-2", "AP-3"], left: { sent: { n: 1, ids: ["AP-1"] } } });
    expect((await plan({ format: "exact" })).ids).toEqual(["AP-1", "AP-2", "AP-3"]);
    expect((await plan({ format: "xero", what: "all" })).entries).toHaveLength(2);
  });

  it("changed or gone since the file it was in: named, and not sent again by itself", async () => {
    const a = await doc("AP-1"), b = await doc("AP-2", { credit: true });
    await make();
    await entry(`reverse:${a}`, [{ a: "6100", c: 10_000 }, { a: "1510", c: 2_100 }, { a: "2100", d: 12_100 }], { reverses: a });
    await entry("ap-accrual|AP-1@v2", [{ a: "6900", d: 10_000, v: "P21", vat: 2_100 }, { a: "1510", d: 2_100 }, { a: "2100", c: 12_100 }]);
    await entry(`reverse:${b}`, [{ a: "6100", d: 10_000 }, { a: "1510", d: 2_100 }, { a: "2100", c: 12_100 }], { reverses: b });
    await c.env.sql.run("UPDATE invoices SET status = 'rejected' WHERE tenant_id = ? AND id = 'AP-2'", [t.id]);
    expect(await plan()).toEqual({ ids: [], entries: [], left: { changed: { n: 1, ids: ["AP-1"] }, gone: { n: 1, ids: ["AP-2"] } } });
    expect(await plan({ what: "all" })).toEqual({ ids: [], entries: [], left: { changed: { n: 1, ids: ["AP-1"] }, gone: { n: 1, ids: ["AP-2"] } } });
  });
});

describe("a whole ledger first, the bills after it", () => {
  it("a purchase that changed or went since is named there too, until the ledger's own next file carries it", async () => {
    const a = await doc("AP-1"), b = await doc("AP-2"); await doc("AP-3"); await make({ what: "all" });
    for (const x of [a, b]) await entry(`reverse:${x}`, [{ a: "6100", c: 10_000 }, { a: "1510", c: 2_100 }, { a: "2100", d: 12_100 }], { reverses: x });
    await entry("ap-accrual|AP-1@v2", [{ a: "6900", d: 10_000, v: "P21", vat: 2_100 }, { a: "1510", d: 2_100 }, { a: "2100", c: 12_100 }]);
    await c.env.sql.run("UPDATE invoices SET status = 'rejected' WHERE tenant_id = ? AND id = 'AP-2'", [t.id]);
    expect(await plan()).toEqual({ ids: [], entries: [], left: { before: { n: 1, ids: ["AP-3"] }, changed: { n: 1, ids: ["AP-1"] }, gone: { n: 1, ids: ["AP-2"] } } });
    expect((await plan({ what: "all" })).entries).toEqual([4, 5, 6]); await make({ what: "all" });
    expect((await plan()).left).toEqual({ before: { n: 2, ids: ["AP-1", "AP-3"] } });
  });
});

describe("credit notes and awkward bills in the files", () => {
  const cells = (text: string) => text.trimEnd().split("\r\n").map((r) => r.split(","));
  it("with a minus in Exact, Xero and the plain file; QuickBooks takes none, so it is named; one nobody accepted is in none", async () => {
    await doc("AP-1", { credit: true, net: 5_000, vat: 1_050 }); await row("AP-2", { credit: true, booked: false }); await doc("AP-3", { net: 1, vat: 0, code: "P0" });
    const x = await billsCsv(db(), "xero", null, null), e = await billsCsv(db(), "exact", null, null), l = await billsCsv(db(), "lines", null, null), q = await billsCsv(db(), "quickbooks", null, null);
    const at = (text: string, h: string, id: string) => { const r = cells(text); return r.find((v) => v.join().includes(id))![r[0]!.indexOf(h)]; };
    expect([at(x.text, "*UnitAmount", "AP-1"), at(x.text, "TaxAmount", "AP-1")]).toEqual(["-50.00", "-10.50"]);
    expect([at(e.text, "Bedrag", "AP-1"), at(e.text, "BTW-bedrag", "AP-1"), at(e.text, "Bedrag", "AP-3")]).toEqual(["-60.50", "-10.50", "0.01"]);
    expect([at(l.text, "Net", "AP-1"), at(l.text, "Document", "AP-1"), at(l.text, "Document", "AP-3")]).toEqual(["-50.00", "credit note", "invoice"]);
    expect(q.text).not.toContain("AP-1"); expect(q.named.format).toEqual(["AP-1"]);
    for (const f of [x, e, l, q]) { expect(f.named.unaccepted).toEqual(["AP-2"]); expect(f.text).not.toContain("AP-2"); }
  });

  it("the same number at two suppliers, or on a bill and its credit note, is told apart in Xero, which would make one of them", async () => {
    await doc("AP-1", { no: "2026-7", vendor: "Alfa" }); await doc("AP-2", { no: "2026-7", vendor: "Beta" }); await doc("AP-3", { no: "9", vendor: "Alfa" }); await doc("AP-4", { no: "9", vendor: "Alfa", credit: true }); await doc("AP-5", { no: "10" });
    expect(cells((await billsCsv(db(), "xero", null, null)).text).slice(1).map((r) => r[1])).toEqual(["2026-7 (Alfa)", "2026-7 (Beta)", "9 (AP-3)", "10", "9 (AP-4)"]);
    expect(cells((await billsCsv(db(), "exact", null, null)).text).slice(1).map((r) => r[11])).toEqual(["2026-7", "2026-7", "9", "10", "9"]);
  });

  it("three rates on one bill, a dollar bill and reverse charge keep their own lines; lines that are not the total are named by themselves", async () => {
    await row("AP-1", { net: 30_000, vat: 3_000 });
    await entry("ap-accrual|AP-1", [{ a: "6100", d: 10_000, v: "P21", vat: 2_100 }, { a: "6100", d: 10_000, v: "P9", vat: 900 }, { a: "6100", d: 10_000, v: "P0", vat: 0 }, { a: "1510", d: 3_000 }, { a: "2100", c: 33_000 }]);
    await doc("AP-2", { net: 7_500, vat: 0, code: "PRC_NONEU", cur: "USD" });
    await row("AP-3", { net: 100, vat: 21 }); await entry("ap-accrual|AP-3", [{ a: "6100", d: 90, v: "P21", vat: 19 }, { a: "1510", d: 19 }, { a: "2100", c: 109 }]);
    await doc("AP-4", { code: "" });
    const e = await billsCsv(db(), "exact", null, null), r = cells(e.text).slice(1);
    expect(r.map((x) => [x[7], x[18], x[19], x[21]])).toEqual([["EUR", "21", "121.00", "21.00"], ["EUR", "9", "109.00", "9.00"], ["EUR", "", "100.00", "0.00"], ["USD", "", "75.00", "0.00"]]);
    expect([e.named.sum, e.named.code]).toEqual([["AP-3"], ["AP-4"]]);
  });
});

describe("the codes of the package", () => {
  const COLS = { dagboek: 0, code: 13, naam: 14 };
  const cells = (text: string) => text.trimEnd().split("\r\n").map((r) => r.split(","));
  it("Exact: no file without the journal's code, a bill waits for its supplier's; asked once, filled in every row, each supplier its own", async () => {
    await c.env.sql.run("DELETE FROM book_export_codes WHERE tenant_id = ?", [t.id]);
    await doc("AP-1", { vendor: "Bergtex" }); await doc("AP-2", { vendor: "BERGTEX ", credit: true }); await doc("AP-3", { vendor: "Alfa" }); await pay(100);
    await expect(make()).rejects.toMatchObject({ code: "journal_code" }); await expect(make({ what: "journals" })).rejects.toMatchObject({ code: "journal_code" });
    expect((await planFile(db(), ask())).asks).toEqual({ journal: "purchase", suppliers: ["Alfa", "BERGTEX ", "Bergtex"] });
    const save = (key: string, body: object) => c.req("POST", "/v1/books/files/codes", { key, body });
    expect((await save(t.key, { journals: { purchase: "60" } })).status).toBe(403);
    for (const bad of [{ journals: { purchase: "=1" } }, { suppliers: [{ name: "Bergtex", code: "x".repeat(21) }] }, { suppliers: [{ name: "", code: "1" }] }, { accounts: { a: "1" } }]) expect((await save(t.session, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await c.req("GET", "/v1/books/files/codes", { key: t.key })).json).toEqual({ journal: {}, suppliers: [] });
    expect((await save(t.session, { journals: { purchase: "60" }, suppliers: [{ name: "Bergtex", code: "10014" }] })).json).toEqual({ journal: { purchase: "60" }, suppliers: [{ name: "Bergtex", code: "10014" }] });
    expect(await plan()).toMatchObject({ ids: ["AP-1", "AP-2"], left: { supplier: { n: 1, ids: ["AP-3"] } } });
    await make(); const rows = cells((await fileAgain(db(), 1, MADE)).bytes as string).slice(1);
    expect(rows.map((r) => [r[COLS.dagboek], r[COLS.code], r[COLS.naam]!.trim()])).toEqual([["60", "10014", "Bergtex"], ["60", "10014", "BERGTEX"]]);
    // The one that waited is in the next file, and only that one.
    await save(t.session, { journals: { memorial: "90" }, suppliers: [{ name: "Alfa", code: "10015" }] });
    expect((await plan()).ids).toEqual(["AP-3"]);
    expect(cells((await planFile(db(), ask({ what: "journals" }))).file.text)[1]![0]).toBe("90");
    // Another company's codes are its own; the plain file has the supplier's code, Xero and QuickBooks take a name.
    expect((await c.req("GET", "/v1/books/files/codes", { key: o.key })).json.suppliers).toHaveLength(3);
    expect(cells((await billsCsv(db(), "lines", null, null)).text)[1]!.at(-2)).toBe("10014");
    for (const f of ["xero", "quickbooks"] as const) expect((await planFile(db(), ask({ format: f }))).asks).toEqual({ journal: null, suppliers: [] });
    // Emptied again: the bills of that supplier wait again, and the earlier file is not what it was.
    await save(t.session, { suppliers: [{ name: "Bergtex", code: "" }] });
    await expect(fileAgain(db(), 1, MADE)).rejects.toMatchObject({ code: "changed" });
  });
});

describe("an earlier file again", () => {
  it("is the same to the byte, also after new bills, a changed booking and a credit note that was refused", async () => {
    const a = await doc("AP-1"); await doc("AP-2", { credit: true }); await pay(100);
    const was = (await planFile(db(), ask())).file.text; await make(); const j = (await planFile(db(), ask({ what: "journals" }))).file.text; await make({ what: "journals" });
    await doc("AP-3"); await entry(`reverse:${a}`, [{ a: "6100", c: 10_000 }, { a: "2100", d: 10_000 }], { reverses: a });
    expect((await fileAgain(db(), 1, MADE)).bytes).toBe(was); expect((await fileAgain(db(), 2, MADE)).bytes).toBe(j);
    const r = await c.req("GET", "/v1/books/files/1/file", { key: t.key });
    expect([r.status, await r.res.text(), r.res.headers.get("content-disposition")]).toEqual([200, was, 'attachment; filename="purser-exact-bills-2026-12-30-1.csv"']);
  });

  it("says that it changed when a supplier, a code or a bill in it did, and hands out nothing", async () => {
    await doc("AP-1"); await make();
    await c.env.sql.run("UPDATE invoices SET body_json = json_set(body_json, '$.vendor', 'Bergtex BV') WHERE tenant_id = ? AND id = 'AP-1'", [t.id]);
    const r = await c.req("GET", "/v1/books/files/1/file", { key: t.key });
    expect([r.status, r.json.code]).toEqual([409, "changed"]); expect(JSON.stringify(r.json)).not.toContain("6100");
  });
});
