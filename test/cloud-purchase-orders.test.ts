// The three-way match in Purser Cloud (P13-011): the company records what it ordered and what arrived through the
// engine's routes; an invoice that names the order may ask what arrived, less what other invoices asked, and no more.
// Refusals first: more than arrived waits for a person, an order cannot be left out, one receipt is drawn once, no key
// or reader records anything, and another company's orders are not there. The page's words in both languages. No network.
import { afterEach, describe, expect, it } from "vitest";
import { NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { ORDERS_JS, ORDERS_MAX, ORDERS_NL, ORDERS_WORDS } from "../cloud/src/consoleOrders.js";
import { SESSION_WRITE_ROUTES } from "../cloud/src/stepUp.js";
import { importPurchaseOrdersCsv, orderExpected, ordersMayBeOf, PO_IMPORT_MAX_ROWS } from "../src/ap/purchaseOrders.js";
import { openDb } from "../src/db/open.js";
import { findingNl } from "../src/ui/i18n.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud | null = null;
afterEach(() => { c?.close(); c = null; });
interface Finding { code: string; level: string; message: string }
interface Inv { id: string; status: string; findings: Finding[] }
interface Order { po_no: string; vendor: string; ordered: string; received: string; invoiced: string; status: string; invoices: string[]; by: string }
const BERGTEX = "Bergtex Textil GmbH", CSV = "ordernummer;leverancier;valuta;bedrag;ontvangen\nPO-1;Acme B.V.;EUR;100,00;40,00\nPO-2;Bcme B.V.;EUR;200,00;\n";
const text = (po: string | null, no = "BTX-2026-21") => EN.replace(/BTX-2026-21/g, no).replace(`INVOICE ${no}`, `INVOICE ${no}${po ? `\nYour order: ${po}` : ""}`);

async function world() {
  c = testCloud({ engine: true });
  const t = await c.tenant("northwind");
  return { c, t };
}
const post = (w: { c: TestCloud; t: TestTenant }, path: string, body: unknown, key = w.t.session) => w.c.req("POST", `/v1/engine/purchase-orders${path}`, { key, body });
const orders = async (w: { c: TestCloud; t: TestTenant }, key = w.t.session) => (await w.c.req("GET", "/v1/engine/purchase-orders", { key })).json as unknown as { orders: Order[]; total: number };
async function upload(w: { c: TestCloud; t: TestTenant }, body: string): Promise<Inv> {
  const r = await w.c.req("POST", "/v1/engine/documents", { key: w.t.session, body: { filename: "bergtex.pdf", base64: Buffer.from(await pdfOf(body)).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
  return (r.json as { invoice: Inv }).invoice;
}
const invoice = async (w: { c: TestCloud; t: TestTenant }, id: string) => ((await w.c.req("GET", "/v1/engine/invoices", { key: w.t.session })).json.items as Inv[]).find((i) => i.id === id)!;
const order = (i: Inv) => i.findings.find((f) => f.code === "amount_not_expected");

describe("purchase orders and what arrived, in Purser Cloud (P13-011)", { timeout: 60_000 }, () => {
  it("an invoice asks more than arrived: it waits, says why, and is free of it once the goods are in", async () => {
    const w = await world();
    expect((await post(w, "", { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "1850.00" })).status).toBe(200);
    const inv = await upload(w, text("PO-4471"));
    expect(order(inv)).toMatchObject({ level: "review", message: expect.stringMatching(/asks EUR 1,?850\.00, more than the EUR 0\.00 the purchase order \(PO-4471, nothing received yet\)/) });
    expect(inv.status).toBe("needs_review");
    // It is not filed for payment while it waits.
    expect((await w.c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: w.t.session })).status).toBeGreaterThanOrEqual(400);
    const part = await post(w, "/receipt", { po_no: "PO-4471", amount: "1000.00" });
    expect(part.json).toMatchObject({ checked_again: [] });
    expect(order(await invoice(w, inv.id))!.message).toMatch(/EUR 1000\.00 of EUR 1850\.00 received/);
    const rest = await post(w, "/receipt", { po_no: "PO-4471", amount: "850.00" });
    expect(rest.json.checked_again, JSON.stringify(rest.json)).toEqual([{ id: inv.id, status: expect.not.stringMatching(/needs_review/) }]);
    expect(order(await invoice(w, inv.id))).toBeUndefined();
    expect((await orders(w)).orders).toMatchObject([{ po_no: "PO-4471", ordered: "1850.00", received: "1850.00", invoiced: "1850.00", invoices: [inv.id], status: "OPEN" }]);
    // A second invoice on the same goods: what arrived was asked for already.
    const again = await upload(w, text("PO-4471", "BTX-2026-22"));
    expect(order(again)).toMatchObject({ level: "review", message: expect.stringMatching(/EUR 1850\.00 already invoiced/) });
  });

  it("the check is not switched off by leaving the order out, and an order recorded later holds a bill that was ready to go on", async () => {
    const w = await world();
    const early = await upload(w, text(null));
    expect(order(early)).toBeUndefined();
    const r = await post(w, "", { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "1850.00" });
    expect(r.json.checked_again).toEqual([{ id: early.id, status: "needs_review" }]);
    expect(order(await invoice(w, early.id))!.message).toMatch(/none of the supplier's open orders \(PO-4471\) is named/);
    // Closed: nothing of this supplier is matched any more, and the bill that waited for it waits on for a person (1 Jan 2027; until then closing let it go).
    expect((await post(w, "/close", { po_no: "PO-4471" })).json.checked_again).toEqual([]);
    expect(await invoice(w, early.id)).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([expect.objectContaining({ code: "order_closed", message: "order PO-4471 is closed, and nobody said which order this bill is for" })]) });
  });

  it("refused: more than was ordered, an order twice, no such order, a number that is none; nothing changes", async () => {
    const w = await world();
    await post(w, "", { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "100.00" });
    for (const [path, body, why] of [
      ["/receipt", { po_no: "PO-4471", amount: "100.01" }, /more than was ordered/], ["", { po_no: "po-4471", vendor: BERGTEX, currency: "EUR", amount: "1.00" }, /already recorded/],
      ["/receipt", { po_no: "PO-9", amount: "1.00" }, /no open purchase order/], ["", { po_no: "PO 1", vendor: BERGTEX, currency: "EUR", amount: "1.00" }, /order number/], ["/receipt", { po_no: "PO-4471", amount: "1e3" }, /amount like/],
      ["/close", { po_no: "PO-9999" }, /no open purchase order/], ["/import", { csv: `${CSV}PO-1;Acme B.V.;EUR;1,00;\n` }, /nothing was imported.*twice/],
    ] as const) {
      const r = await post(w, path, body);
      expect([r.status, r.json.error], path).toEqual([409, expect.stringMatching(why)]);
    }
    expect((await post(w, "", { po_no: "PO-5", vendor: BERGTEX, currency: "EUR", amount: "1.00", person: "u_other" })).status).toBe(400);
    expect(await orders(w)).toMatchObject({ total: 1, orders: [{ received: "0.00" }] });
  });

  it("a key, a reader and the CFO record nothing; the clerk does, by name; another company sees and changes nothing", async () => {
    const w = await world(), B = await w.c.tenant("southwind");
    const viewer = await addPerson(w.c, "northwind", w.t.session, "viewer"), clerk = await addPerson(w.c, "northwind", w.t.session, "clerk", "Clara");
    const body = { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "1850.00" };
    for (const key of [w.t.key, viewer.session]) expect((await post(w, "", body, key)).status).toBe(403);
    for (const p of ["", "/receipt", "/close", "/import"]) expect(SESSION_WRITE_ROUTES.has(`POST /v1/engine/purchase-orders${p}`)).toBe(true);
    expect((await post(w, "", body, clerk.session)).status).toBe(200);
    expect((await orders(w, viewer.session)).orders[0]!.by).toMatch(/Clara/);
    // What a person records answers with what it did, never with the whole list.
    expect(Object.keys((await post(w, "", { po_no: "PO-77", vendor: "Other B.V.", currency: "EUR", amount: "5.00" })).json)).toEqual(["checked_again"]);
    expect(await orders(w, B.session)).toEqual({ orders: [], total: 0 });
    expect((await post(w, "/receipt", { po_no: "PO-4471", amount: "1.00" }, B.session)).status).toBe(409);
    expect((await orders(w)).orders.map((o) => o.received)).toEqual(["0.00", "0.00"]);
  });

  it("a list from the company's own system goes in whole", async () => {
    const w = await world();
    expect((await post(w, "/import", { csv: CSV })).json).toMatchObject({ added: 2, received: 1 });
    expect((await orders(w)).orders.map((o) => [o.po_no, o.ordered, o.received]).sort()).toEqual([["PO-1", "100.00", "40.00"], ["PO-2", "200.00", "0.00"]]);
  });
});

it("a supplier with thousands of open orders: the reason names a few and counts the rest", () => {
  const db = openDb(":memory:"), now = new Date("2026-12-25T10:00:00Z");
  importPurchaseOrdersCsv(db, `po_no,vendor,currency,amount\n${Array.from({ length: 300 }, (_, i) => `PO-${1000 + i},${BERGTEX},EUR,1.00`).join("\n")}`, { by: "x", source: "x" }, now);
  const of = (text: string) => orderExpected(db, BERGTEX, text)!.reference;
  expect(of("no number")).toBe("none of the supplier's open orders (PO-1000, PO-1001, PO-1002, PO-1003, PO-1004, +295) is named");
  expect(of(Array.from({ length: 7 }, (_, i) => `PO-${1000 + i}`).join(" "))).toBe("it names 7 open orders (PO-1000, PO-1001, PO-1002, PO-1003, PO-1004, +2)");
});

it("whose bills an order touches: the same name, or one without its legal form; an empty name is nobody's", () => {
  const theirs = ordersMayBeOf([BERGTEX, "Acme B.V.", "---"]);
  expect([BERGTEX, "Bergtex Textil", "ACME", "Bergtex Handel GmbH", "Acne B.V."].map(theirs)).toEqual([true, true, true, false, false]);
});

describe("the page", () => {
  it("says everything in both languages, the engine's refusals too, and asks a second time before it closes an order", () => {
    expect(ORDERS_MAX).toBe(PO_IMPORT_MAX_ROWS);
    expect(Object.keys(ORDERS_WORDS.nl).sort()).toEqual(Object.keys(ORDERS_WORDS.en).sort());
    const nl = (s: string) => { const p = NL_PATTERNS.find(([re]) => new RegExp(re).test(s)); return p ? s.replace(new RegExp(p[0]), p[1]) : null; };
    expect(nl("no open purchase order PO-9")).toBe("Er is geen open inkooporder PO-9");
    expect(nl("EUR 100.01 received would be more than was ordered (EUR 100.00)")).toBe("Met EUR 100.01 binnen is dat meer dan er besteld is (EUR 100.00)");
    // What a list is refused for, as the engine says it: the first row that is wrong, in Dutch.
    const sayNl = (s: string): string => (nl(s) ?? s).replace(/⟦([^⟦⟧]*)⟧/g, (_m, x: string) => sayNl(x));
    const po = openDb(":memory:"), no = (csv: string): string => { try { importPurchaseOrdersCsv(po, csv, { by: "x", source: "x" }, new Date(0)); } catch (e) { return (e as Error).message; } return "it went in"; };
    const H = "po_no,vendor,currency,amount,received\n", ok = "PO-1,Acme B.V.,EUR,1.00,\n";
    for (const [csv, has] of [
      [`${H}${ok}${ok}`, /Rij 3: order PO-1 staat er twee keer in$/], [`${H}PO-1,Acme B.V.,EUR,1.00,2.00\nPO 2,Acme B.V.,EUR,1.00,`, /Rij 2: er is meer ontvangen dan besteld$/], [`${H}PO-1,Acme B.V.,EUR,1.00,1x`, /Rij 2: ontvangen is geen bedrag/],
      [`${H}PO-1,Acme B.V.,EURO,1.00,`, /Rij 2: leverancier of valuta/], [`${H}PO 1,Acme B.V.,EUR,1.00,`, /Rij 2: .*rdernummer/], [`${H}PO-1,Acme B.V.,EUR,1.2.3,`, /Rij 2: .*bedrag/], [`${H}PO-1,Acme B.V.,EUR,0,`, /Rij 2: .*boven nul/],
      ["a,b\nc,d", /De eerste rij moet/], [H, /geen orders/], [`${H}"PO-1`, /geen orders/],
    ] as const) expect(sayNl(no(csv)), no(csv)).toMatch(has);
    // Why an invoice waits, on its own page: every case the engine writes, with its order and its amounts, and no English left in it.
    const why = (ref: string, tail = "more than the EUR 40.00") => findingNl({ code: "amount_not_expected", detail: `the invoice asks EUR 1850.00, ${tail} the purchase order (${ref}) says, so ${tail.startsWith("more") ? "a person looks before it is paid" : "the CFO decides"}` });
    for (const [ref, has] of [
      ["PO-1, nothing received yet", "van inkooporder PO-1 is voor EUR 40.00 binnen"], ["PO-1, received in full", "van inkooporder PO-1 is voor EUR 40.00 binnen"], ["PO-1, EUR 40.00 of EUR 90.00 received", "van inkooporder PO-1 is voor EUR 40.00 binnen"],
      ["PO-1, received in full, EUR 50.00 already invoiced", "op inkooporder PO-1 is nog EUR 40.00 over: EUR 50.00 is al gefactureerd"],
      ["none of the supplier's open orders (PO-1, PO-2) is named", "noemt niet precies één open inkooporder (PO-1, PO-2)"], ["it names 2 open orders (PO-1, PO-2)", "noemt niet precies één open inkooporder (PO-1, PO-2)"],
    ] as const) { expect(why(ref), ref).toContain(has); expect(why(ref), ref).toMatch(/^de factuur vraagt EUR 1850\.00.*iemand kijkt voordat er betaald wordt$/); }
    expect(why("PO-1, received in full", "not the USD 40.00")).toBe("de factuur vraagt EUR 1850.00, maar inkooporder PO-1 is in een andere valuta (USD 40.00), dus de CFO beslist");
    for (const [re] of ORDERS_NL) expect(NL_PATTERNS.some(([x]) => x === re), re).toBe(true);
    for (const k of [...ORDERS_JS.matchAll(/pow\('([a-z_]+)'/g)].map((m) => m[1]!)) expect(ORDERS_WORDS.en, k).toHaveProperty(k);
    expect(ORDERS_JS).toContain("pow('close_q'");
  });
});
