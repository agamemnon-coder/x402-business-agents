// The e-Boekhouden.nl connector (src/erp/eboekhouden.ts) against a stand-in administration that checks every request and
// answer against e-Boekhouden.nl's own OpenAPI file (test/fakes/eboekhouden.ts). No live call: nothing here shows how
// the real API behaves where the file is silent (a payment's row, a journal row's sign).
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { staticToken } from "../src/erp/auth.js";
import { ErpError, redactRequest } from "../src/erp/connector.js";
import { EBOEKHOUDEN_BASE_URL, eboekhoudenAllowed, eboekhoudenConfigFromEnv, EboekhoudenConnector, eboekhoudenSession, type EboekhoudenConfig } from "../src/erp/eboekhouden.js";
import { centsOf, packageBills, packageBillStatus, parsed, stableKey, type PackageBill } from "../src/erp/packages.js";
import { syncAll, syncStatus, type SyncItem } from "../src/erp/sync.js";
import { z } from "zod";
import { EB_SPEC, FakeEboekhouden } from "./fakes/eboekhouden.js";
import { sampleInvoice, sampleJournal, samplePayment, sampleVendor, TEST_IBAN } from "./fakes/erp.js";

const noSleep = async () => {};
function setup(cfg: Partial<EboekhoudenConfig> = {}, apiToken?: string) {
  const fake = new FakeEboekhouden();
  const c = new EboekhoudenConnector({ ...eboekhoudenConfigFromEnv({ ERP_EBOEKHOUDEN_COST_CENTRES: '{"CC100":"12"}', ERP_EBOEKHOUDEN_JOURNAL_SIGN: "1" }), ...cfg }, fake.transport,
    eboekhoudenSession({ baseUrl: EBOEKHOUDEN_BASE_URL, apiToken: apiToken ?? fake.apiToken, transport: fake.transport }));
  return { fake, c, db: openDb(":memory:") };
}
const all = (): SyncItem[] => [
  { kind: "vendor", object: sampleVendor() }, { kind: "invoice", object: sampleInvoice() },
  { kind: "payment", object: samplePayment() }, { kind: "journal", object: sampleJournal() },
];
const isWrite = (path: string) => (r: { method: string; url: string }) => r.method === "POST" && r.url.endsWith(path);
const error = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as ErpError; } throw new Error("it did not refuse"); };

describe("e-Boekhouden.nl connector", () => {
  it("sends a supplier, a bill, its payment and a journal entry in the documented shapes, and reads each bill back", async () => {
    const { fake, c, db } = setup();
    const res = await syncAll(db, c, all(), { sleep: noSleep });
    expect(res.map((r) => [r.kind, r.outcome, r.detail])).toEqual([["vendor", "pushed", undefined], ["invoice", "pushed", undefined], ["payment", "pushed", undefined], ["journal", "pushed", undefined]]);
    expect(fake.refused).toEqual([]);
    expect(EB_SPEC._source.url).toBe("https://api.e-boekhouden.nl/openapi/v1.json");
    const [relation, bill, payment, journal] = fake.writes().map((w) => w.body);
    const relationId = [...fake.relations.keys()][0]!;
    expect(relation).toMatchObject({ type: "B", name: "Bergtex Textil GmbH", vatNumber: "DE123456789", iban: TEST_IBAN });
    expect(bill).toEqual({
      type: 1, date: "2026-11-02", ledgerId: 105, relationId, invoiceNumber: "BT-2026-0042", termOfPayment: 30, inExVat: "EX", description: stableKey("bill", "INV-1"),
      rows: [
        { ledgerId: 101, vatCode: "HOOG_INK_21", amount: 1000, description: "Rain jackets, 40 pieces", costCenterId: 12 },
        { ledgerId: 102, vatCode: "LAAG_INK_9", amount: 200, description: "Printed catalogues" },
      ],
    });
    expect(payment).toMatchObject({ type: 4, date: "2026-11-20", ledgerId: 104, relationId, rows: [{ invoiceNumber: "BT-2026-0042", relationId, vatCode: "GEEN", amount: 1428 }] });
    expect(journal).toMatchObject({ type: 7, ledgerId: 103, rows: [{ ledgerId: 104, vatCode: "GEEN", amount: -13.42 }] });
    expect(fake.outstanding()).toEqual([]);
    expect(await c.pullPaymentStatus(sampleInvoice(), syncStatus(db, "eboekhouden").find((r) => r.kind === "invoice")!.external_id!)).toBe("paid");
  });

  it("reads the chart and the suppliers, over more than one page", async () => {
    const { fake, c } = setup();
    expect(await c.pullChartOfAccounts()).toContainEqual({ code: "1600", name: "Crediteuren", externalId: "105", note: "CRED" });
    fake.ledgers = Array.from({ length: 2001 }, (_, i) => ({ id: i + 1, code: String(i), description: "x", category: "VW" }));
    expect(await c.pullChartOfAccounts()).toHaveLength(2001);
    fake.relation({ name: "Voorbeeld BV", vatNumber: "NL000000000B00" });
    expect(await c.pullVendors()).toEqual([{ externalId: "7000", name: "Voorbeeld BV", vatId: "NL000000000B00" }]);
  });

  it("an answer lost after each write is found again by its key: nothing is written twice", async () => {
    const { fake, c, db } = setup();
    fake.once(isWrite("/v1/relation"), "drop-after-doing");
    for (let i = 0; i < 3; i++) fake.once(isWrite("/v1/mutation"), "drop-after-doing");
    const res = await syncAll(db, c, all(), { sleep: noSleep });
    expect(res.map((r) => r.outcome)).toEqual(["found_existing", "found_existing", "found_existing", "found_existing"]);
    expect(fake.relations.size).toBe(1);
    expect([...fake.mutations.values()].map((m) => m.type)).toEqual([1, 4, 7]);
  });

  it("a paid open bill is written back once, however often it is asked", async () => {
    const { fake, c } = setup();
    const id = String(fake.bill({ relationId: fake.relation({ name: "Voorbeeld BV" }), number: "F-1", net: 10_000 }));
    const p = { transactionId: "tr-1", date: "2026-12-01", amountCents: 12_100, currency: "EUR" };
    const first = await c.recordBillPayment(id, p);
    expect(await c.recordBillPayment(id, p)).toBe(first);
    expect(fake.writes()).toHaveLength(1);
    expect((await error(c.recordBillPayment(id, { ...p, amountCents: 12_099 }))).kind).toBe("needs_review");
    expect((await error(c.recordBillPayment(id, { ...p, transactionId: "tr-2" }))).message).toMatch(/not open for this amount/);
    expect(fake.writes()).toHaveLength(1);
  });

  it("refuses to pay more than is open, a mutation that is not a bill, and a number two open bills share", async () => {
    const { fake, c } = setup();
    const relationId = fake.relation({ name: "Voorbeeld BV" });
    const id = fake.bill({ relationId, number: "F-1", net: 10_000 });
    const p = { transactionId: "tr-1", date: "2026-12-01", amountCents: 12_101, currency: "EUR" };
    expect((await error(c.recordBillPayment(String(id), p))).message).toMatch(/not open for this amount/);
    const journal = fake.book({ type: 7, date: "2026-12-01", ledgerId: 104, rows: [{ ledgerId: 103, vatCode: "GEEN", amount: 1 }] });
    expect((await error(c.recordBillPayment(String(journal), { ...p, amountCents: 100 }))).message).toMatch(/not a supplier's bill/);
    fake.bill({ relationId, number: "F-1", net: 10_000 });
    expect((await error(c.recordBillPayment(String(id), { ...p, amountCents: 12_100 }))).message).toMatch(/2 open bills F-1/);
    expect(fake.writes()).toEqual([]);
  });

  it("another supplier's bill with the same number is not mistaken for this one", async () => {
    const { fake, c } = setup();
    const mine = fake.bill({ relationId: fake.relation({ name: "A" }), number: "2026-1", net: 10_000 });
    const other = fake.bill({ relationId: fake.relation({ name: "B" }), number: "2026-1", net: 50_000 });
    await c.recordBillPayment(String(mine), { transactionId: "t", date: "2026-12-01", amountCents: 12_100, currency: "EUR" });
    expect(fake.outstanding().map((o) => [o.mutationId, o.outstandingAmount])).toEqual([[other, 605]]);
  });

  it("a bill e-Boekhouden.nl adds up differently, or that cannot be read back, waits for a person and is not paid against", async () => {
    const { fake, c, db } = setup();
    fake.vatOff = 1;
    const res = await syncAll(db, c, all(), { sleep: noSleep });
    expect(res[1]).toMatchObject({ outcome: "needs_review" });
    expect(res[1]!.detail).toMatch(/22800 cents in Purser, 120000 and 22801 there/);
    expect(res[2]).toMatchObject({ outcome: "waiting" });

    const two = setup();
    two.fake.once((r) => r.method === "GET" && /mutation\/\d+$/.test(r.url), { status: 500, headers: {}, body: "" });
    const again = await syncAll(two.db, two.c, all().slice(0, 2), { sleep: noSleep });
    expect(again[1]).toMatchObject({ outcome: "needs_review" });
    expect(two.fake.writes().filter((w) => w.path === "/v1/mutation")).toHaveLength(1);
  });

  it("refuses what the API cannot hold, before anything is sent", async () => {
    const { fake, c } = setup();
    const refs = { vendor: () => "1", invoice: () => "2" };
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), currency: "USD" }, refs))).message).toMatch(/names no currency/);
    expect((await error(c.pushPayment({ ...samplePayment(), currency: "GBP" }, refs))).message).toMatch(/names no currency/);
    expect((await error(c.pushJournalEntry({ ...sampleJournal(), currency: "USD" }))).message).toMatch(/names no currency/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), number: "9".repeat(51) }, refs))).message).toMatch(/longer than the 50/);
    expect((await error(c.pushVendor({ ...sampleVendor(), name: "x".repeat(101) }))).message).toMatch(/longer than the 100/);
    expect((await error(c.pushCreditNote(sampleInvoice()))).message).toMatch(/by a person.*nothing was sent/s);
    expect((await error(c.pushPurchaseInvoice(sampleInvoice(), { vendor: () => null, invoice: () => null }))).message).toMatch(/not in e-Boekhouden.nl yet/);
    expect((await error(c.pushPurchaseInvoice(sampleInvoice(), { ...refs, vendor: () => "1/../2" }))).message).toMatch(/not an e-Boekhouden.nl id/);
    const lines = sampleInvoice().lines;
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), lines: [{ ...lines[0]!, vatCode: "EXEMPT" }] }, refs))).message).toMatch(/no e-Boekhouden.nl VAT code for EXEMPT/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), lines: [{ ...lines[0]!, glAccount: "1200" }] }, refs))).message).toMatch(/cannot be used for an invoice line/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), lines: [{ ...lines[0]!, glAccount: "4999" }] }, refs))).message).toMatch(/no ledger account 4999/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), lines: [{ ...lines[0]!, costCentre: "CC9" }] }, refs))).message).toMatch(/no e-Boekhouden.nl cost centre for CC9/);
    fake.ledgers = [...fake.ledgers, { id: 106, code: "1601", description: "Crediteuren 2", category: "CRED" }];
    expect((await error(setup({}).c.pushPurchaseInvoice(sampleInvoice(), { ...refs, vendor: () => "" }))).message).toMatch(/not in e-Boekhouden.nl yet/);
    expect(fake.writes()).toEqual([]);
  });

  it("sends no journal entry until a person has set the sign, and none with VAT", async () => {
    const { fake, c } = setup({ journalSign: undefined });
    expect((await error(c.pushJournalEntry(sampleJournal()))).message).toMatch(/does not document which sign/);
    const j = sampleJournal();
    expect((await error(setup().c.pushJournalEntry({ ...j, lines: j.lines.map((l) => ({ ...l, vatCode: "NL21" as const })) }))).message).toMatch(/line with VAT/);
    expect(fake.writes()).toEqual([]);
  });

  it("asks which creditor account to use when there are two", async () => {
    const { fake, c } = setup();
    fake.ledgers = [...fake.ledgers, { id: 106, code: "1601", description: "Crediteuren 2", category: "CRED" }];
    const relationId = String(fake.relation({ name: "x" }));
    expect((await error(c.pushPurchaseInvoice(sampleInvoice(), { vendor: () => relationId, invoice: () => null }))).message).toMatch(/2 creditor ledger accounts/);
    expect(fake.writes()).toEqual([]);
  });

  it("a refused sign-in is tried once, never again, and says nothing of the token", async () => {
    const { fake, c } = setup({}, "wrong-secret-token");
    const e = await error(c.pullChartOfAccounts());
    expect(e).toMatchObject({ kind: "auth", retryable: false });
    expect(e.message).toMatch(/API_SESSION_005/);
    expect(e.message).not.toContain("wrong-secret-token");
    await error(c.pullChartOfAccounts());
    expect(fake.transport.sent).toHaveLength(1);
    expect(JSON.stringify(redactRequest(fake.transport.sent[0]!))).not.toContain("wrong-secret-token");
  });

  it("a session that ended is renewed once", async () => {
    const { fake, c } = setup();
    await c.pullChartOfAccounts();
    fake.sessions++; // the session handed out before no longer counts
    await c.pullChartOfAccounts();
    expect(fake.transport.sent.filter((r) => r.url.endsWith("/session"))).toHaveLength(2);
  });

  it("waits as long as a 429 says", async () => {
    const { fake, c, db } = setup();
    fake.once(isWrite("/v1/relation"), { status: 429, headers: { "retry-after": "7" }, body: '{"type":"x","code":"API_001","title":"Too many requests","status":429}' });
    const waits: number[] = [];
    await syncAll(db, c, all().slice(0, 1), { sleep: async (ms) => { waits.push(ms); } });
    expect(waits).toEqual([7000]);
  });

  it("calls only the listed requests at e-Boekhouden.nl's own address, and never changes or deletes", () => {
    const b = EBOEKHOUDEN_BASE_URL;
    expect(() => eboekhoudenAllowed("GET", `${b}/v1/mutation/12`, b)).not.toThrow();
    for (const [m, u] of [["DELETE", `${b}/v1/mutation/12`], ["PATCH", `${b}/v1/relation/12`], ["GET", `${b}/v1/mutation/../invoice`], ["GET", "https://evil.example/v1/ledger"], ["POST", `${b}/v1/invoice`]] as const) {
      expect(() => eboekhoudenAllowed(m, u, b), `${m} ${u}`).toThrow(/nothing was sent/);
    }
  });

  it("refuses an answer in another shape, without repeating what it held", async () => {
    const { fake, c } = setup();
    fake.once((r) => r.url.includes("/outstanding"), { status: 200, headers: {}, body: JSON.stringify({ items: [{ company: "Secret Supplier", totalAmount: "12,00" }] }) });
    const e = await error(c.openBills());
    expect(e.message).toMatch(/not in the documented shape/);
    expect(e.message).not.toContain("Secret Supplier");
  });

  it("settings: refuses a sales VAT code, an unknown treatment, a sign that is not 1 or -1", () => {
    expect(() => eboekhoudenConfigFromEnv({ ERP_EBOEKHOUDEN_VAT_CODES: '{"NL21":"HOOG_VERK_21"}' })).toThrow(/purchase codes/);
    expect(() => eboekhoudenConfigFromEnv({ ERP_EBOEKHOUDEN_VAT_CODES: '{"NL6":"GEEN"}' })).toThrow(/not one of Purser's/);
    expect(() => eboekhoudenConfigFromEnv({ ERP_EBOEKHOUDEN_JOURNAL_SIGN: "debit" })).toThrow(/must be 1 or -1/);
    expect(eboekhoudenConfigFromEnv({}).vatCodes).toEqual({ NL21: "HOOG_INK_21", NL9: "LAAG_INK_9", EU_RC: "BI_EU_INK", NONEU_RC: "BU_EU_INK", NONE: "GEEN" });
    expect(eboekhoudenConfigFromEnv({}).journalSign).toBeUndefined();
  });

  it("works with a token of its own kind too (a dry run's)", async () => {
    const fake = new FakeEboekhouden();
    const c = new EboekhoudenConnector(eboekhoudenConfigFromEnv({}), fake.transport, staticToken("not-a-session"));
    expect((await error(c.pullChartOfAccounts())).kind).toBe("auth");
  });
});

describe("open bills from a package", () => {
  it("come with the supplier's name, bank account, due date and what is open", async () => {
    const { fake, c } = setup();
    const id = fake.bill({ relationId: fake.relation({ name: "Voorbeeld BV", iban: "NL02 ABNA 0123 4567 89", bic: "abnanl2a" }), number: "F-1", date: "2026-11-20", term: 14, net: 10_000 });
    expect(await c.openBills()).toEqual([{ id: String(id), number: "F-1", supplierId: "7000", supplier: "Voorbeeld BV", iban: "NL02ABNA0123456789", bic: "ABNANL2A", dueDate: "2026-12-04", currency: "EUR", totalCents: 12_100, openCents: 12_100, booked: true, state: "open" }]);
    const source = packageBills(c);
    expect(await source.approvedBills()).toMatchObject([{ erpId: String(id), status: "approved", amountCents: 12_100 }]);
    await source.recordPayment(String(id), { transactionId: "t", date: "2026-12-01", amountCents: 12_100, currency: "EUR" });
    expect(await source.bill(String(id))).toMatchObject({ status: "paid" });
    expect(await source.bill("99999")).toBeNull();
  });

  it("only a booked, wholly unpaid bill above zero counts as approved", () => {
    const b: PackageBill = { id: "1", number: "F", supplierId: "2", supplier: "V", iban: "", bic: "", dueDate: "2026-12-01", currency: "EUR", totalCents: 100, openCents: 100, booked: true, state: "" };
    expect(packageBillStatus(b)).toBe("approved");
    expect(packageBillStatus({ ...b, booked: false })).toBe("unapproved");
    expect(packageBillStatus({ ...b, openCents: 40 })).toBe("paid");
    expect(packageBillStatus({ ...b, openCents: 0 })).toBe("paid");
    for (const odd of [{ totalCents: null }, { openCents: null }, { totalCents: -100, openCents: -100 }, { totalCents: 0, openCents: 0 }, { openCents: 101 }, { openCents: -1 }]) expect(packageBillStatus({ ...b, ...odd })).toBe("unknown");
  });

  it("money and shapes are read exactly or not at all", () => {
    expect([1428, 0.07, 1.1, -3.21, 0, -0].map(centsOf)).toEqual([142_800, 7, 110, -321, 0, 0]);
    for (const x of [1.005, Number.NaN, Infinity, null, undefined, 1e300]) expect(centsOf(x)).toBeNull();
    expect(() => parsed(z.object({ a: z.string() }), { a: 1 }, "GET x")).toThrow("GET x: the answer is not in the documented shape: a (invalid_type)");
    expect(stableKey("payment", "a")).toBe(stableKey("payment", "a"));
    expect(stableKey("payment", "a")).not.toBe(stableKey("journal", "a"));
    expect(stableKey("payment", "x".repeat(500)).length).toBeLessThanOrEqual(50);
  });
});
