// The company's own accounts and VAT codes, "Change booking" over the routes, and the files for its bookkeeping (during-
// pilot item 1, 22 Dec 2026; docs/book-codes.md). Refusals first: who may, what the scope can never reach, another
// company's codes, a key. Then the files: one row per booked line, the company's codes, a VAT rate only from the VAT
// code, and a bill with a line that has no code left out and on the list.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { hasScope, SCOPES, scopesOf } from "../cloud/src/auth.js";
import { xeroBill } from "../cloud/src/books/xero.js";
import { bookedBills } from "../cloud/src/bookCodes.js";
import { NL_EXACT, NL_JS, NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });

const bill = (no: string, net: string, vat: string, total: string, rate = "") => `Bergtex Textil GmbH
Textilweg 4, 72760 Reutlingen
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 05-11-2026
Vervaldatum: 19-11-2026
Subtotaal € ${net}
BTW ${rate} € ${vat}
Totaal te betalen € ${total}
IBAN: DE89 3704 0044 0532 0130 00
BIC: COBADEFFXXX`;

/** The same bill from a supplier with another VAT id, or with none on it. */
const from = (id: string | null, text: string) => text.replace(/BTW-nummer: .*\n/, id === null ? "" : `BTW-nummer: ${id}\n`);

let c: TestCloud, t: TestTenant;
beforeEach(async () => { c = testCloud({ engine: true }); t = await c.tenant("acme"); });
afterEach(() => c.close());

const upload = async (key: string, text: string, name: string): Promise<string> => {
  const r = await c.req("POST", "/v1/engine/documents", { key, body: { filename: name, mime: "application/pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return (r.json.invoice as { id: string }).id;
};
/** The engine's books in the company's cloud copy, as the engine leaves them after each act in the Worker. */
const synced = async () => { await c.env.engine!(t.id).sync(); };
const save = (key: string, body: unknown) => c.req("POST", "/v1/books/codes", { key, body });
const csvOf = async (path: string): Promise<{ rows: string[][]; left: string | null; needs: string | null }> => {
  await synced();
  const r = await c.req("GET", path, { key: t.key });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { rows: (await r.res.text()).trimEnd().split("\r\n").map((x) => x.split(",")), left: r.res.headers.get("x-purser-left-out"), needs: r.res.headers.get("x-purser-needs-code") };
};
interface View { own: Record<string, { codes: { code: string; name: string }[]; map: Record<string, string> }>; needs: { invoice_id: string; needs: string[]; codes: string[] }[]; needs_total: number; ready: number; booked: string[] }
const view = async (key: string): Promise<View> => { await synced(); return (await c.req("GET", "/v1/books/codes", { key })).json as unknown as View; };
const OWN = { kind: "account", codes: [{ code: "4500", name: "Software" }, { code: "4600", name: "Catering" }], map: [{ ours: "6100", theirs: "4500" }, { ours: "6200", theirs: "4600" }] };
const VAT = { kind: "vat", codes: [{ code: "VH", name: "Inkoop hoog" }, { code: "VHN", name: "Hoog niet aftrekbaar" }], map: [{ ours: "P21", theirs: "VH" }, { ours: "P21N", theirs: "VHN" }] };

describe("who does the books, and what that right never reaches", () => {
  it("is an owner, the accountant and the AP clerk; never the CFO, a viewer or a key", async () => {
    expect((["owner", "accountant", "clerk", "cfo", "viewer"] as const).filter((r) => hasScope(scopesOf(r, { companyHasCfo: true }), "books"))).toEqual(["owner", "accountant", "clerk"]);
    expect(SCOPES).not.toContain("books");
    expect((await c.req("POST", "/v1/keys", { key: t.session, body: { name: "x", scopes: ["books"] } })).status).toBe(400);
    const id = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    const body = { reason: "Wrong account", lines: [{ line_no: 1, account: "6300", cost_centre: "CC300", vat_code: "P21" }] };
    for (const role of ["cfo", "viewer"] as const) {
      const p = await addPerson(c, "acme", t.session, role);
      expect((await save(p.session, OWN)).status, role).toBe(403);
      expect((await c.req("POST", `/v1/engine/invoices/${id}/booking`, { key: p.session, body })).status, role).toBe(403);
      expect((await c.req("GET", "/v1/books/codes", { key: p.session })).status, role).toBe(200);
    }
    // A full key (read, sync, admin) is refused each of the three writes, and nothing changed.
    for (const [path, b] of [["/v1/books/codes", OWN], ["/v1/books/codes/import", { kind: "account", csv: "code,name\n1,x" }], [`/v1/engine/invoices/${id}/booking`, body]] as const) expect((await c.req("POST", path, { key: t.key, body: b })).status, path).toBe(403);
    expect((await view(t.key)).own.account!.codes).toEqual([]);
    expect(((await c.req("GET", `/v1/engine/invoices/${id}/booking`, { key: t.key })).json.changes as unknown[])).toEqual([]);
  });

  it("opens seven routes and no other: an accountant cannot approve, file a payment, upload, or manage", async () => {
    expect(ROUTES.filter((r) => r.need === "books").map((r) => `${r.method} ${r.path}`).sort()).toEqual(["POST /v1/books/codes", "POST /v1/books/codes/import", "POST /v1/books/files", "POST /v1/books/files/codes", "POST /v1/engine/invoices/{id}/booking", "POST /v1/month-end/answers", "POST /v1/month-end/look"]);
    const a = await addPerson(c, "acme", t.session, "accountant", "Ada Accountant");
    const id = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    for (const [m, p, b] of [["POST", `/v1/engine/invoices/${id}/pay`, undefined], ["POST", "/v1/engine/proposals/P-0001/approve", { terms_sha256: "0".repeat(64), credential: {} }], ["POST", "/v1/engine/passkey/start", undefined], ["POST", `/v1/engine/invoices/${id}/notes`, { text: "x" }], ["POST", "/v1/engine/documents", { filename: "a.pdf", base64: "AA==" }], ["POST", "/v1/users", { display_name: "X", role: "viewer" }]] as const) expect((await c.req(m, p, { key: a.session, body: b })).status, p).toBe(403);
  });

  it("refuses an amount, a payee or a status in the request, an account that is not on the list, and a reason left out", async () => {
    const id = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    const line = { line_no: 1, account: "6300", cost_centre: "CC300", vat_code: "P21" };
    const send = (b: unknown) => c.req("POST", `/v1/engine/invoices/${id}/booking`, { key: t.session, body: b });
    for (const extra of [{ net_cents: 1 }, { vat_cents: 0 }, { iban: "NL00TEST0000000000" }, { status: "paid" }]) expect((await send({ reason: "x", lines: [{ ...line, ...extra }] })).status, JSON.stringify(extra)).toBe(400);
    expect((await send({ reason: "x", total: "1.00", lines: [line] })).status).toBe(400);
    expect((await send({ reason: " ", lines: [line] })).status).toBe(400);
    expect((await send({ reason: "x", lines: [{ ...line, account: undefined, own_account: "4500" }] })).status).toBe(400);
    // The engine's own refusal, in words: 9% on a bill of 21%.
    const no = await send({ reason: "x", lines: [{ ...line, vat_code: "P9" }] });
    expect(no.status).toBe(409);
    expect(no.json.error).toMatch(/this is not 9% VAT/);
    expect((await c.req("GET", `/v1/engine/invoices/${id}/booking`, { key: t.key })).json.changes).toEqual([]);
  });

  it("one company never sees or uses another's codes", async () => {
    const other = await c.tenant("other");
    expect((await save(t.session, OWN)).status).toBe(200);
    expect((await view(other.key)).own.account!.codes).toEqual([]);
    expect((await save(other.session, { ...OWN, codes: [{ code: "9000", name: "Theirs" }], map: [{ ours: "6100", theirs: "9000" }] })).status).toBe(200);
    expect((await view(t.key)).own.account!.map).toEqual({ "6100": "4500", "6200": "4600" });
    const id = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    expect((await c.req("GET", `/v1/engine/invoices/${id}/booking`, { key: other.key })).status).toBe(404);
    expect((await c.req("POST", `/v1/engine/invoices/${id}/booking`, { key: other.session, body: { reason: "x", lines: [{ line_no: 1, account: "6300", cost_centre: "CC300", vat_code: "P21" }] } })).status).toBe(404);
  });
});

describe("VAT that may be another country's", () => {
  it("is never booked as Dutch VAT without a person saying so; as VAT of another country it leaves the list and is abroad in the file", async () => {
    const id = await upload(t.session, from("FR40303265045", bill("FR-1", "100,00", "20,00", "120,00", "20%")), "a.pdf");
    const send = (l: object) => c.req("POST", `/v1/engine/invoices/${id}/booking`, { key: t.session, body: { reason: "x", lines: [{ line_no: 1, account: "6200", cost_centre: "CC300", ...l }] } });
    expect(await view(t.key)).toMatchObject({ needs_total: 1, ready: 0 });
    for (const vat_code of ["P9+P21", "P21+P0"]) {
      const r = await send({ vat_code, dutch_vat: true });
      expect([r.status, r.json.error]).toEqual([409, "this supplier's VAT id is from FR: its VAT is not split into Dutch rates"]);
    }
    const ok = await send({ vat_code: "PF" });
    expect([ok.status, ok.json.vat_country], JSON.stringify(ok.json)).toEqual([200, "FR"]);
    expect(await view(t.key)).toMatchObject({ needs_total: 0, ready: 1 });
    const l = await csvOf("/v1/export/csv/lines/bills");
    expect(l.rows[1]!.slice(9, 14)).toEqual(["PF", "", "100.00", "20.00", "abroad"]);
    expect((await csvOf("/v1/export/csv/xero/bills")).rows[1]!.slice(8, 10)).toEqual(["PF", "20.00"]);
    const quarter = (await c.req("GET", "/v1/reports/vat?quarter=2026Q4", { key: t.key })).json;
    expect(quarter).toMatchObject({ input_5b_cents: 0, foreign_vat: { vat_cents: 2000 } });
  });

  it("a Dutch bill with a part without VAT comes off the list too", async () => {
    const id = await upload(t.session, bill("HO-1", "110,00", "9,00", "119,00"), "a.pdf");
    expect((await csvOf("/v1/export/csv/lines/bills")).left).toBe("1");
    const r = await c.req("POST", `/v1/engine/invoices/${id}/booking`, { key: t.session, body: { reason: "Tourist tax", lines: [{ line_no: 1, account: "6200", cost_centre: "CC300", vat_code: "P9+P0" }] } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const l = await csvOf("/v1/export/csv/lines/bills");
    expect([l.left, ...l.rows.slice(1).map((x) => x.slice(9, 14).join("|"))]).toEqual(["0", "P9|9|100.00|9.00|yes", "P0||10.00|0.00|"]);
    // And a wrong choice is undone from the bill's own line.
    const again = await c.req("POST", `/v1/engine/invoices/${id}/booking`, { key: t.session, body: { reason: "It was 21%", from_bill: true, lines: [{ line_no: 1, account: "6200", cost_centre: "CC300", vat_code: "P21+P0" }] } });
    expect(again.json, JSON.stringify(again.json)).toMatchObject({ lines: [{ vat_code: "P21", net_cents: 4286, vat_cents: 900 }, { vat_code: "P0", net_cents: 6714 }], first: [{ line_no: 1, vat_code: null, net_cents: 11_000 }] });
  });
});

describe("an account that is no longer on the list", () => {
  it("stays on the bill when only its VAT changes; no other bill may take it, and an empty account is said as such", async () => {
    const [id, other] = [await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf"), await upload(t.session, bill("BT-2", "200,00", "42,00", "242,00", "21%"), "b.pdf")];
    const send = (inv: string, l: object) => c.req("POST", `/v1/engine/invoices/${inv}/booking`, { key: t.session, body: { reason: "x", lines: [{ line_no: 1, cost_centre: "CC300", vat_code: "P21N", ...l }] } });
    expect((await save(t.session, { ...OWN, map: [] })).status).toBe(200);
    expect((await send(id, { own_account: "4600", vat_code: "P21" })).status).toBe(200);
    expect((await save(t.session, { ...OWN, codes: [{ code: "4500", name: "Software" }], map: [] })).status).toBe(200);
    // What the page sent from an empty list: refused, and it says what is missing.
    const empty = await send(id, { account: "", own_account: null });
    expect([empty.status, empty.json.error]).toEqual([400, "choose an account for line 1; nothing was changed"]);
    expect((await send(other, { own_account: "4600" })).status).toBe(400);
    const r = await send(id, { own_account: "4600" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ lines: [{ own_account: "4600", vat_code: "P21N" }] });
    // The page of the codes knows which codes a booked line still has, so it never drops one of those by itself.
    expect((await view(t.key)).booked).toEqual(["4600"]);
  });

  it("the card on a bill asks for the codes alone: no ledger and no invoice is read for it", async () => {
    await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    await synced();
    const read = vi.spyOn(c.env.sql, "all");
    const r = (await c.req("GET", "/v1/books/codes?only=codes", { key: t.key })).json;
    const asked = read.mock.calls.map((x) => String(x[0])).join("\n");
    read.mockRestore();
    expect(Object.keys(r).sort()).toEqual(["ours", "own", "updated_at"]);
    expect((r.ours as { account: { code: string }[] }).account.map((x) => x.code)).toContain("6200");
    expect(asked).toContain("book_codes");
    expect(asked).not.toMatch(/ledger_entries|FROM invoices/);
  });
});

describe("the company's own codes", () => {
  it("come from a CSV of its package: added, renamed, never taken away, and a link stays; a wrong row refuses the file", async () => {
    const imp = (csv: string, kind = "account") => c.req("POST", "/v1/books/codes/import", { key: t.session, body: { kind, csv } });
    const first = await imp("Nummer;Omschrijving;Purser\n4500;Software;6100\n4600;\"Eten; drinken\";\n");
    expect(first.json, JSON.stringify(first.json)).toMatchObject({ added: 2, renamed: 0, codes: 2, linked: 1 });
    expect((await imp("code,name\n4500,Software en licenties\n4700,Reizen\n")).json).toMatchObject({ added: 1, renamed: 1, codes: 3, linked: 1 });
    expect((await view(t.key)).own.account).toEqual({ codes: [{ code: "4500", name: "Software en licenties" }, { code: "4600", name: "Eten; drinken" }, { code: "4700", name: "Reizen" }], map: { "6100": "4500" } });
    for (const [csv, why] of [["code,name\n=1+1,x\n", /row 2/], ["code,name\n,x\n", /row 2: no code/], ["bedrag,datum\n1,2\n", /columns: code and name/], ["code,name,purser\n4500,x,9999\n", /Purser has no ledger account/], ["code,name\n1,a\n1,b\n", /twice/]] as const) {
      const r = await imp(csv);
      expect(r.status, csv).toBe(400);
      expect(r.json.error).toMatch(why);
    }
    expect((await view(t.key)).own.account!.codes).toHaveLength(3);
  });

  it("saves one kind as a whole: a link to a code that is not there, a code of Purser's named twice or unknown is refused", async () => {
    for (const b of [{ ...OWN, map: [{ ours: "6100", theirs: "4999" }] }, { ...OWN, map: [{ ours: "6100", theirs: "4500" }, { ours: "6100", theirs: "4600" }] }, { ...OWN, map: [{ ours: "toString", theirs: "4500" }] }, { ...OWN, codes: [{ code: "+4500", name: "x" }], map: [] }, { ...OWN, kind: "payee" }]) expect((await save(t.session, b)).status, JSON.stringify(b)).toBe(400);
    expect((await view(t.key)).own.account!.codes).toEqual([]);
    // One code of the company's may stand for two of Purser's.
    expect((await save(t.session, { ...OWN, map: [{ ours: "6100", theirs: "4500" }, { ours: "6200", theirs: "4500" }] })).json).toMatchObject({ codes: 2, linked: 2 });
    expect((await view(t.key)).own.account!.map).toEqual({ "6100": "4500", "6200": "4500" });
  });
});

describe("a refusal on a Dutch page", () => {
  it("is in Dutch: each one the pages of the codes and of a booking can get", async () => {
    const nx = new Function("L", "NL", `${NL_JS}; return nx;`)({ x: NL_EXACT, p: NL_PATTERNS }, true) as (s: string) => string;
    const id = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    const line = { line_no: 1, account: "6300", cost_centre: "CC300", vat_code: "P21" };
    const book = (l: object, key = t.session) => ["POST", `/v1/engine/invoices/${id}/booking`, key, { reason: "x", lines: [{ ...line, ...l }] }] as const;
    const imp = (csv: string) => ["POST", "/v1/books/codes/import", t.session, { kind: "account", csv }] as const;
    const codes = (o: object) => ["POST", "/v1/books/codes", t.session, { ...OWN, ...o }] as const;
    const viewer = await addPerson(c, "acme", t.session, "viewer");
    const more = { be: await upload(t.session, from("BE0403019261", bill("BE-1", "300,00", "63,00", "363,00", "21%")), "b.pdf"), none: await upload(t.session, from(null, bill("NO-1", "100,00", "13,80", "113,80")), "c.pdf"), novat: await upload(t.session, bill("NV-1", "50,00", "0,00", "50,00"), "d.pdf") };
    const on = (inv: string, vat_code: string) => ["POST", `/v1/engine/invoices/${inv}/booking`, t.session, { reason: "x", lines: [{ ...line, vat_code }] }] as const;
    const asks = [
      on(more.be, "P21"), on(more.be, "P9+P21"), on(more.be, "PF_DE19"), on(more.none, "P9+P21"), on(more.novat, "PF"), book({ vat_code: "P21+P0" }), book({ account: "" }),
      book({ vat_code: "P9" }), book({ vat_code: "P0" }), book({ vat_code: "P9+P21" }), book({ vat_code: "S21" }), book({ account: "1200" }), book({ account: undefined, own_account: "4500" }), book({ line_no: 7 }), book({ account: "6200" }), book({}, viewer.session),
      imp("bedrag,datum\n1,2\n"), imp("code,name\n"), imp("code,name\n=1+1,x\n"), imp("code,name\n,x\n"), imp("code,name\n1,a\n1,b\n"), imp("code,name,purser\n4500,x,9999\n"),
      codes({ codes: [{ code: "+4500", name: "x" }], map: [] }), codes({ codes: [{ code: "1", name: "x" }, { code: "1", name: "y" }], map: [] }), codes({ map: [{ ours: "6100", theirs: "4999" }] }), codes({ map: [{ ours: "6100", theirs: "4500" }, { ours: "6100", theirs: "4600" }] }),
    ];
    for (const [m, p, key, body] of asks) {
      const r = await c.req(m, p, { key, body }), said = String(r.json.error);
      expect([400, 403, 409], said).toContain(r.status);
      expect(nx(said), said).not.toBe(said);
      expect(nx(said), said).not.toMatch(/\b(the|this|not|nothing|account|cost|code of|your|bill)\b/);
    }
    // Only a bill the Coder booked on several lines gets this one (test/change-booking.test.ts).
    expect(nx("line 2 would go back to Dutch VAT: name it too, and say that this bill charges Dutch VAT")).toMatch(/^regel 2 zou teruggaan naar Nederlandse btw: /);
  });
});

describe("the files for the bookkeeping, from the booked lines", () => {
  it("one row per booked line, in the company's codes; lunch in a restaurant with its VAT not claimed back; the old booking stays", async () => {
    const id = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    // Without a list: Purser's own account, and the rate from the code.
    const before = await csvOf("/v1/export/csv/xero/bills");
    expect(before.rows[1]!.slice(5)).toEqual(["1", "100.00", "6200", "21%", "21.00", "EUR"]);
    expect(before.left).toBe("0");
    expect((await save(t.session, OWN)).status).toBe(200);
    expect((await save(t.session, VAT)).status).toBe(200);
    const clerk = await addPerson(c, "acme", t.session, "clerk", "Kim Clerk");
    const done = await c.req("POST", `/v1/engine/invoices/${id}/booking`, { key: clerk.session, body: { reason: "Lunch with a customer", lines: [{ line_no: 1, own_account: "4600", cost_centre: "CC300", vat_code: "P21N" }] } });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json).toMatchObject({ in_books: true, posts_in: "2026-11", lines: [{ account: "6200", own_account: "4600", vat_code: "P21N", net_cents: 10_000, vat_cents: 2_100 }], changes: [{ by: "Kim Clerk", reason: "Lunch with a customer", before: [{ account: "6200", own_account: null, vat_code: "P21" }] }] });
    const xero = await csvOf("/v1/export/csv/xero/bills");
    expect(xero.rows).toHaveLength(2);
    expect(xero.rows[1]!.slice(5)).toEqual(["1", "100.00", "4600", "VHN", "21.00", "EUR"]);
    // Exact's Bedrag is with VAT, as in its template's own example row.
    const exact = await csvOf("/v1/export/csv/exact/bills");
    const at = (h: string) => exact.rows[1]![exact.rows[0]!.indexOf(h)];
    expect([at("Grootboekrekening"), at("BTW-code"), at("BTW-percentage"), at("Bedrag"), at("BTW-bedrag")]).toEqual(["4600", "VHN", "21", "121.00", "21.00"]);
    const plain = await csvOf("/v1/export/csv/lines/bills");
    expect(plain.rows[1]!.slice(5)).toEqual(["1", "4600", "Catering", "CC300", "VHN", "21", "100.00", "21.00", "no", "invoice", "", id]);
    // The ledger: the first entry, the one that took it back, and the new one, all three still there; input VAT is nil.
    const journal = (await c.req("GET", `/v1/books/invoices/${id}/journal`, { key: t.key })).json.items as { entry_id: number; reverses: number | null; lines: { account: string; debit_cents: number; own_account?: string }[] }[];
    expect(journal).toHaveLength(3);
    expect(journal[1]!.reverses).toBe(journal[0]!.entry_id);
    expect(journal[2]!.lines.map((l) => [l.account, l.debit_cents, l.own_account])).toEqual([["6200", 12_100, "4600"], ["2100", 0, undefined]]);
  });

  it("VAT that may not be claimed back is never written as a plain rate, which a package would claim, also without a list of the company's own", async () => {
    const id = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    expect((await c.req("POST", `/v1/engine/invoices/${id}/booking`, { key: t.session, body: { reason: "Lunch", lines: [{ line_no: 1, account: "6200", cost_centre: "CC300", vat_code: "P21N" }] } })).status).toBe(200);
    const cell = async (f: string, h: string) => { const x = await csvOf(`/v1/export/csv/${f}/bills`); return x.rows[1]![x.rows[0]!.indexOf(h)]; };
    expect(await cell("xero", "*TaxType")).toBe("P21N");
    expect(await cell("quickbooks", "Line Tax Code")).toBe("P21N");
    expect(await cell("exact", "BTW-code")).toBe("P21N");
    expect(await cell("lines", "VAT may be claimed back")).toBe("no");
    // A Xero draft goes in without a person at the import: the VAT is part of the cost there until the company named its own tax type.
    const [b] = (await bookedBills(new TenantDb(c.env.sql, t.id), null, null)).bills;
    expect((xeroBill(b!) as { LineItems: unknown[] }).LineItems).toEqual([expect.objectContaining({ UnitAmount: 121, TaxAmount: 0 })]);
  });

  it("German VAT is not Dutch VAT: its code stands in the file, and it is not said to be claimable here", async () => {
    await upload(t.session, bill("BT-1", "100,00", "19,00", "119,00", "19%").replace("NL123456789B01", "DE123456789"), "a.pdf");
    const x = await csvOf("/v1/export/csv/xero/bills"), l = await csvOf("/v1/export/csv/lines/bills");
    expect([x.rows[1]![8], x.rows[1]![9]]).toEqual(["PF_DE19", "19.00"]);
    expect(l.rows[1]![l.rows[0]!.indexOf("VAT may be claimed back")]).toBe("abroad");
  });

  it("only invoices, never without an amount: a total with no VAT on it asks for a code, and no reminder or document nobody could read", async () => {
    const bare = bill("BT-2", "48,50", "0,00", "48,50").replace(/Subtotaal.*\n/, "").replace(/BTW .*€.*\n/, "");
    const ids = [await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf"), await upload(t.session, bare, "b.pdf")];
    await synced();
    const row = (await c.env.sql.first<Record<string, string>>("SELECT * FROM invoices WHERE id = ?", [ids[0]!]))!;
    for (const kind of ["reminder", "unread"]) {
      const r = { ...row, id: `${row.id}-${kind}`, body_json: JSON.stringify({ ...(JSON.parse(row.body_json!) as object), doc_kind: kind }) };
      await c.env.sql.run(`INSERT INTO invoices (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`, Object.values(r));
    }
    const x = await c.req("GET", "/v1/export/csv/lines/bills", { key: t.key });
    const rows = (await x.res.text()).trimEnd().split("\r\n").slice(1).map((r) => r.split(","));
    expect(rows.map((r) => [r.at(-1), r[11], r[12]])).toEqual([[ids[0], "100.00", "21.00"]]);
    expect(await view(t.key)).toMatchObject({ needs: [{ invoice_id: ids[1], needs: ["vat"] }] });
    // Said to be without VAT, it is in the file with its whole amount.
    expect((await c.req("POST", `/v1/engine/invoices/${ids[1]}/booking`, { key: t.session, body: { reason: "No VAT", lines: [{ line_no: 1, account: "6200", cost_centre: "CC300", vat_code: "P0" }] } })).status).toBe(200);
    expect((await csvOf("/v1/export/csv/lines/bills")).rows.filter((r) => r.at(-1) === ids[1]).map((r) => [r[9], r[11], r[12]])).toEqual([["P0", "48.50", "0.00"]]);
  });

  it("a bill with 9% and 21% on one line has no code: left out of every file and on the list, until a person says both rates", async () => {
    const good = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    const mixed = await upload(t.session, bill("BT-22", "100,00", "13,80", "113,80"), "b.pdf");
    for (const f of ["xero", "quickbooks", "exact", "lines"]) {
      const r = await csvOf(`/v1/export/csv/${f}/bills`);
      expect(r.rows, f).toHaveLength(2);
      expect(r.left, f).toBe("1");
      // Never a rate worked out from the amounts (13.80 on 100.00 is no rate at all).
      expect(r.rows.flat().join("|"), f).not.toMatch(/14%|\b14\b|13\.80/);
    }
    expect(await view(t.key)).toMatchObject({ needs_total: 1, ready: 1, needs: [{ invoice_id: mixed, needs: ["vat"], codes: [] }] });
    const r = await c.req("POST", `/v1/engine/invoices/${mixed}/booking`, { key: t.session, body: { reason: "Both rates", lines: [{ line_no: 1, account: "6200", cost_centre: "CC300", vat_code: "P9+P21" }] } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const x = await csvOf("/v1/export/csv/xero/bills");
    expect(x.left).toBe("0");
    expect(x.rows.filter((l) => l[1] === "BT-22").map((l) => [l[6], l[8], l[9]])).toEqual([["60.00", "9%", "5.40"], ["40.00", "21%", "8.40"]]);
    expect(good).not.toBe(mixed);
  });

  it("once the company keeps a list, a code of Purser's that none of its own stands for leaves the bill out, with which one", async () => {
    const id = await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    expect((await save(t.session, { ...OWN, map: [{ ours: "6100", theirs: "4500" }] })).status).toBe(200);
    expect((await save(t.session, { ...VAT, map: [] })).status).toBe(200);
    expect((await view(t.key)).needs).toEqual([expect.objectContaining({ invoice_id: id, needs: ["your_vat", "your_account"], codes: ["6200", "P21"] })]);
    const r = await csvOf("/v1/export/csv/xero/bills");
    expect([r.rows.length, r.left, r.needs]).toEqual([1, "1", "6200,P21"]);
    // The journals follow the same rule: Purser's 2100 in the company's books would be another account.
    const j = await csvOf("/v1/export/csv/xero/all");
    expect(j.rows).toHaveLength(1);
    expect(j.needs).toContain("2100");
  });

  it("reverse charge has no rate and no VAT on the bill, and Xero gets a tax type only when the company named one", () => {
    const line = { account: "4500", account_name: "", cost_centre: "", vat_code: "PRC_EU", rate: null, net_cents: 10_000, vat_cents: 0, claimed: "yes" as const, own_vat: false, ours: "PRC_EU" };
    const b = { id: "AP-0001", vendor: "V", invoice_no: "1", due_date: "2026-12-01", currency: "EUR", total: "100.00", status: "ready", entry_id: 1, lines: [line, { ...line, vat_code: "INPUT", own_vat: true, net_cents: 5_050, vat_cents: 1_061 }] };
    expect((xeroBill(b) as { LineItems: unknown[] }).LineItems).toEqual([
      { Description: "V invoice 1 (Purser AP-0001)", Quantity: 1, UnitAmount: 100, AccountCode: "4500", TaxAmount: 0 },
      { Description: "V invoice 1 (Purser AP-0001)", Quantity: 1, UnitAmount: 50.5, AccountCode: "4500", TaxType: "INPUT", TaxAmount: 10.61 },
    ]);
  });

  it("the codes leave with the company: its export holds them, and the lines add up to each bill to the cent", async () => {
    await upload(t.session, bill("BT-1", "100,00", "21,00", "121,00", "21%"), "a.pdf");
    await save(t.session, OWN);
    await synced();
    const out = JSON.stringify((await c.req("GET", "/v1/export", { key: t.key })).json);
    expect(out).toContain('"book_codes"');
    for (const b of (await bookedBills(new TenantDb(c.env.sql, t.id), null, null)).bills) expect(b.lines.reduce((s, l) => s + l.net_cents + l.vat_cents, 0)).toBe(Math.round(Number(b.total) * 100));
  });
});
