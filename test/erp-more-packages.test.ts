// The Visma eAccounting, QuickBooks Online and AFAS connectors (src/erp/visma.ts, quickbooks.ts, afas.ts) against
// stand-ins. No live call and no vendor sandbox: these show what Purser sends and refuses, not how the real API behaves
// where its documentation is silent.
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { AfasConnector, afasAllowed, afasBaseUrl, afasConfigFromEnv, type AfasConfig } from "../src/erp/afas.js";
import { clientTokens, refreshingTokens, staticToken, type StoredTokens } from "../src/erp/auth.js";
import { ErpError, RecordingTransport, redactRequest, type ErpConnector } from "../src/erp/connector.js";
import { shortKey, stableKey } from "../src/erp/packages.js";
import { quickbooksAllowed, quickbooksConfigFromEnv, QuickbooksConnector, QUICKBOOKS_HOSTS, type QuickbooksConfig } from "../src/erp/quickbooks.js";
import { syncAll, type SyncItem } from "../src/erp/sync.js";
import { VISMA_BASE_URL, vismaAllowed, vismaConfigFromEnv, VismaConnector, type VismaConfig } from "../src/erp/visma.js";
import { FakeAfas } from "./fakes/afas.js";
import { sampleInvoice, sampleJournal, samplePayment, sampleVendor, TEST_IBAN } from "./fakes/erp.js";
import { FakeQuickbooks } from "./fakes/quickbooks.js";
import { FakeVisma, guid } from "./fakes/visma.js";

const noSleep = async () => {};
const token = () => staticToken("test-token");
const error = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as ErpError; } throw new Error("it did not refuse"); };
const all = (): SyncItem[] => [
  { kind: "vendor", object: sampleVendor() }, { kind: "invoice", object: sampleInvoice() },
  { kind: "payment", object: samplePayment() }, { kind: "journal", object: sampleJournal() },
];
const run = (c: ErpConnector, db = openDb(":memory:"), items = all()) => syncAll(db, c, items, { sleep: noSleep });
const outcomes = async (r: ReturnType<typeof run>) => (await r).map((x) => x.outcome);
const none = { vendor: () => null, invoice: () => null };
const post = (path: string) => (r: { method: string; url: string }) => r.method === "POST" && new URL(r.url).pathname.endsWith(path);

function visma(cfg: Partial<VismaConfig> = {}) {
  const fake = new FakeVisma();
  const env = { ERP_VISMA_VAT_CODES: JSON.stringify({ NL21: guid(21), NL9: guid(29) }), ERP_VISMA_TERMS_OF_PAYMENT_ID: guid(30) };
  return { fake, db: openDb(":memory:"), c: new VismaConnector({ ...vismaConfigFromEnv(env), ...cfg }, fake.transport, token()) };
}
function quickbooks(cfg: Partial<QuickbooksConfig> = {}) {
  const fake = new FakeQuickbooks();
  const env = { ERP_QUICKBOOKS_COMPANY_ID: "123", ERP_QUICKBOOKS_TAX_CODES: '{"NL21":"21","NL9":"9"}' };
  return { fake, db: openDb(":memory:"), c: new QuickbooksConnector({ ...quickbooksConfigFromEnv(env), ...cfg }, fake.transport, token()) };
}
const AFAS_ENV = {
  ERP_AFAS_SUBSCRIBER: "10000", ERP_AFAS_UNIT: "1", ERP_AFAS_PURCHASE_JOURNAL: "10", ERP_AFAS_GENERAL_JOURNAL: "90", ERP_AFAS_BANK_JOURNALS: '{"1200":"50"}',
  ERP_AFAS_VAT_CODES: '{"NL21":"5","NL9":"6"}', ERP_AFAS_VAT_ACCOUNTS: '{"NL21":"1500","NL9":"1500"}', ERP_AFAS_PERIODS: "months",
};
function afas(cfg: Partial<AfasConfig> = {}, known = true) {
  const fake = new FakeAfas();
  if (known) fake.creditor({ id: "60014", name: "Bergtex", vat: "DE 123456789", iban: TEST_IBAN });
  return { fake, db: openDb(":memory:"), c: new AfasConnector({ ...afasConfigFromEnv(AFAS_ENV), ...cfg }, fake.transport, token()) };
}

describe("Visma eAccounting connector", () => {
  it("sends a bill and a journal entry as drafts, never to the ledger, and a payment only once the bookkeeper has booked the bill", async () => {
    const { fake, c, db } = visma();
    const first = await run(c, db);
    expect(first.map((r) => r.outcome)).toEqual(["pushed", "pushed", "failed", "pushed"]);
    expect(first[2]!.detail).toMatch(/still a draft.*books it first/);
    expect(fake.refused.filter((x) => x !== "Not found")).toEqual([]);
    const draft = fake.writes().find((w) => w.path.endsWith("/supplierinvoicedrafts"))!;
    expect(draft.query.get("allowAutomaticPostToLedger")).toBe("false");
    expect(draft.body).toMatchObject({ InvoiceNumber: "BT-2026-0042", TotalAmount: 1428, Vat: 228, CurrencyCode: "EUR", IsCreditInvoice: false, Rows: [{ AccountNumber: 6200, DebitAmount: 1000, VatAmount: 210 }, { AccountNumber: 6900, DebitAmount: 200, VatAmount: 18 }] });
    expect(fake.data.vouchers).toEqual([]);
    expect(fake.data.voucherdrafts).toHaveLength(1);
    expect(fake.payments).toEqual([]);

    fake.convert(fake.data.supplierinvoicedrafts![0]!.Id as string);
    expect((await run(c, db)).map((r) => r.outcome)).toEqual(["unchanged", "unchanged", "pushed", "unchanged"]);
    expect(fake.payments).toMatchObject([{ PaymentAmount: 1428, PaymentCurrency: "EUR", PaymentType: 2, CompanyBankAccountId: guid(12), PaymentDate: "2026-11-20" }]);
    expect(await outcomes(run(c, db))).toEqual(["unchanged", "unchanged", "unchanged", "unchanged"]);
    expect(await c.pullPaymentStatus(sampleInvoice(), fake.data.supplierinvoices![0]!.Id as string)).toBe("paid");
  });

  it("an answer lost after each write is found again: nothing is written twice", async () => {
    const { fake, c, db } = visma();
    for (const p of ["/suppliers", "/supplierinvoicedrafts", "/voucherdrafts", "/payments"]) fake.once(post(p), "drop-after-doing");
    await run(c, db);
    // The PDF was already sent when the draft's answer was lost: still one draft.
    expect(fake.data.supplierinvoicedrafts).toHaveLength(1);
    fake.convert(fake.data.supplierinvoicedrafts![0]!.Id as string);
    expect(await outcomes(run(c, db))).toEqual(["unchanged", "unchanged", "pushed", "unchanged"]);
    // The payment's answer was lost too: the bill is closed there, so it counts as booked, once.
    expect([fake.data.suppliers, fake.data.supplierinvoices, fake.data.voucherdrafts, fake.payments].map((x) => x!.length)).toEqual([1, 1, 1, 1]);
  });

  it("does not send a bill the bookkeeper already entered, and sends one that differs to a person", async () => {
    const { fake, c, db } = visma();
    await run(c, db, all().slice(0, 1));
    const supplierId = fake.data.suppliers![0]!.Id as string;
    fake.bill({ supplierId, number: "BT-2026-0042", gross: 142_801 });
    expect(await c.findExisting("invoice", sampleInvoice(), { vendor: () => supplierId, invoice: () => null })).toBe(fake.data.supplierinvoices![0]!.Id);
    expect((await run(c, db))[1]).toMatchObject({ outcome: "needs_review" });
    expect(fake.data.supplierinvoicedrafts).toEqual([]);
  });

  it("a draft that adds up differently waits for a person", async () => {
    const { fake, c, db } = visma();
    fake.totalOff = 1;
    const r = await run(c, db);
    expect(r[1]).toMatchObject({ outcome: "needs_review" });
    expect(r[2]).toMatchObject({ outcome: "waiting" });
  });

  it("pays a bill only for exactly what is open, and never twice", async () => {
    const { fake, c } = visma();
    const supplierId = fake.supplier({ Name: "Voorbeeld BV" });
    const id = fake.bill({ supplierId, number: "F-1", gross: 12_100 });
    const part = fake.bill({ supplierId, number: "F-2", gross: 12_100, open: 100 });
    const p = { transactionId: "t", date: "2026-12-01", amountCents: 12_100, currency: "EUR" };
    for (const wrong of [{ ...p, amountCents: 12_099 }, { ...p, amountCents: 12_101 }, { ...p, currency: "USD" }]) expect((await error(c.recordBillPayment(id, wrong))).message).toMatch(/not open for exactly this amount/);
    expect((await error(c.recordBillPayment(part, { ...p, amountCents: 100 }))).message).toMatch(/not open for exactly/);
    const first = await c.recordBillPayment(id, p);
    expect(await c.recordBillPayment(id, p)).toBe(first);
    expect(fake.payments).toHaveLength(1);
  });

  it("lists open bills over more than one page; two bank accounts that differ count as none", async () => {
    const { fake, c } = visma();
    const one = fake.supplier({ Name: "Een BV", BankIban: "NL02 ABNA 0123 4567 89" });
    const two = fake.supplier({ Name: "Twee BV", BankIban: "NL02ABNA0123456789", BankAccountNumber: TEST_IBAN });
    fake.bill({ supplierId: one, number: "1", gross: 100 });
    fake.bill({ supplierId: two, number: "2", gross: 100 });
    fake.bill({ supplierId: one, number: "3", gross: 100, open: 0 });
    fake.bill({ supplierId: one, number: "4", gross: 100, paymentStatus: 15 });
    fake.pageSize = 1;
    expect((await c.openBills()).map((b) => [b.number, b.iban, b.booked])).toEqual([["1", "NL02ABNA0123456789", true], ["2", "", true], ["4", "NL02ABNA0123456789", false]]);
    expect(await c.openBill(guid(99))).toBeNull();
  });

  it("refuses what it cannot book, before anything is sent", async () => {
    const { fake, c } = visma();
    const refs = { vendor: () => guid(5), invoice: () => guid(6) };
    const lines = sampleInvoice().lines;
    expect((await error(c.pushPurchaseInvoice(sampleInvoice(), none))).message).toMatch(/not in Visma eAccounting yet/);
    expect((await error(c.pushPurchaseInvoice(sampleInvoice(), { ...refs, vendor: () => "../x" }))).message).toMatch(/not a Visma eAccounting id/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), number: "9".repeat(51) }, refs))).message).toMatch(/longer than the 50/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), lines: [{ ...lines[0]!, vatCode: "EU_RC" }] }, refs))).message).toMatch(/no Visma eAccounting VAT code for EU_RC/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), lines: [{ ...lines[0]!, glAccount: "4999" }] }, refs))).message).toMatch(/no account 4999/);
    expect((await error(c.pushJournalEntry({ ...sampleJournal(), currency: "USD" }))).message).toMatch(/by hand/);
    expect((await error(c.pushCreditNote(sampleInvoice()))).message).toMatch(/nothing was sent/);
    expect((await error(visma({ termsOfPaymentId: undefined }).c.pushVendor(sampleVendor()))).message).toMatch(/TERMS_OF_PAYMENT/);
    expect(fake.writes()).toEqual([]);
  });

  it("never converts, changes or deletes, and calls no other address", () => {
    for (const [m, u] of [["POST", `${VISMA_BASE_URL}/supplierinvoicedrafts/${guid(1)}/convert`], ["PUT", `${VISMA_BASE_URL}/suppliers/${guid(1)}`], ["DELETE", `${VISMA_BASE_URL}/supplierinvoicedrafts/${guid(1)}`], ["GET", "https://evil.example/v2/accounts"]] as const) expect(() => vismaAllowed(m, u), u).toThrow(/nothing was sent/);
    expect(() => vismaConfigFromEnv({ ERP_VISMA_VAT_CODES: '{"NL21":"21"}' })).toThrow(/must be a VAT code's id/);
    expect(() => vismaConfigFromEnv({ ERP_VISMA_VAT_CODES: `{"NL6":"${guid(1)}"}` })).toThrow(/not one of Purser's/);
  });
});

describe("QuickBooks Online connector", () => {
  it("books a bill, its payment and a journal entry, each with its own request id", async () => {
    const { fake, c, db } = quickbooks();
    expect(await outcomes(run(c, db))).toEqual(["pushed", "pushed", "pushed", "pushed"]);
    expect(fake.refused).toEqual([]);
    const ids = fake.writes().map((w) => w.query.get("requestid")!);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^purser-[a-z]+-[0-9a-f]{16,}$/);
    expect(fake.data.Bill).toMatchObject([{ DocNumber: "BT-2026-0042", TotalAmt: 1428, Balance: 0, PrivateNote: stableKey("bill", "INV-1") }]);
    expect(fake.data.BillPayment).toMatchObject([{ TotalAmt: 1428, PayType: "Check", CheckPayment: { BankAccountRef: { value: "94" } }, Line: [{ LinkedTxn: [{ TxnId: fake.data.Bill![0]!.Id, TxnType: "Bill" }] }] }]);
  });

  it.each([true, false])("an answer lost after each write is found again (QuickBooks remembering the request id: %s)", async (remembers) => {
    const { fake, c, db } = quickbooks();
    fake.keepsRequestIds = remembers;
    for (const p of ["/vendor", "/bill", "/billpayment", "/journalentry"]) fake.once(post(p), "drop-after-doing");
    expect(await outcomes(run(c, db))).toEqual(["found_existing", "found_existing", "found_existing", "found_existing"]);
    expect(["Vendor", "Bill", "BillPayment", "JournalEntry"].map((e) => fake.data[e]!.length)).toEqual([1, 1, 1, 1]);
  });

  it("a bill QuickBooks adds up differently waits for a person and is not paid against", async () => {
    const { fake, c, db } = quickbooks();
    fake.totalOff = 1;
    expect(await outcomes(run(c, db))).toEqual(["pushed", "needs_review", "waiting", "pushed"]);
    expect(fake.data.BillPayment).toEqual([]);
  });

  it("an open bill has no bank account, since QuickBooks keeps none; its payment is booked once and never for more than is open", async () => {
    const { fake, c } = quickbooks();
    const id = fake.bill({ vendorId: fake.add("Vendor", { DisplayName: "O'Neil \\ Co" }), number: "F-1", gross: 12_100 });
    expect(await c.openBills()).toMatchObject([{ id, iban: "", bic: "", openCents: 12_100, currency: "EUR" }]);
    const p = { transactionId: "t", date: "2026-12-01", amountCents: 12_100, currency: "EUR" };
    for (const wrong of [{ ...p, amountCents: 12_101 }, { ...p, currency: "USD" }]) expect((await error(c.recordBillPayment(id, wrong))).message).toMatch(/not open for this amount/);
    const first = await c.recordBillPayment(id, p);
    expect(await c.recordBillPayment(id, p)).toBe(first);
    expect((await error(c.recordBillPayment(id, { ...p, amountCents: 5 }))).kind).toBe("needs_review");
    expect(fake.data.BillPayment).toHaveLength(1);
    expect(await c.openBill("99")).toBeNull();
    expect(await c.findExisting("vendor", { ...sampleVendor(), name: "O'Neil \\ Co" }, none)).toBe(fake.data.Vendor![0]!.Id);
    expect(await c.findExisting("vendor", { ...sampleVendor(), name: "x' OR DisplayName > '" }, none)).toBeNull();
  });

  it("refuses what it cannot book, before anything is sent", async () => {
    const { fake, c } = quickbooks();
    const refs = { vendor: () => "1", invoice: () => "2" };
    const lines = sampleInvoice().lines;
    expect((await error(c.pushPurchaseInvoice(sampleInvoice(), none))).message).toMatch(/not in QuickBooks Online yet/);
    expect((await error(c.pushPurchaseInvoice(sampleInvoice(), { ...refs, vendor: () => "1 OR 1" }))).message).toMatch(/not a QuickBooks Online id/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), number: "9".repeat(22) }, refs))).message).toMatch(/longer than the 21/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), lines: [{ ...lines[0]!, vatCode: "NL0" }] }, refs))).message).toMatch(/no QuickBooks Online tax code for NL0/);
    expect((await error(c.pushPurchaseInvoice({ ...sampleInvoice(), lines: [{ ...lines[0]!, glAccount: "4999" }] }, refs))).message).toMatch(/no active account/);
    expect((await error(c.pushCreditNote(sampleInvoice()))).message).toMatch(/nothing was sent/);
    const bill = fake.bill({ vendorId: "1", number: "F", gross: 100 });
    expect((await error(c.pushPayment({ ...samplePayment(), amountCents: 100, bankAccount: "6200" }, { ...refs, invoice: () => bill }))).message).toMatch(/cannot pay a bill/);
    expect(fake.writes()).toEqual([]);
  });

  it("repeats Intuit's message but not its detail; talks to the sandbox unless production is named", async () => {
    const { fake, c } = quickbooks();
    fake.add("Vendor", { DisplayName: sampleVendor().name });
    const e = await error(c.pushVendor(sampleVendor()));
    expect(e.message).toMatch(/6240 Duplicate Name/);
    expect(e.message).not.toContain("SECRET DETAIL");
    const cfg = quickbooksConfigFromEnv({ ERP_QUICKBOOKS_COMPANY_ID: "123" });
    expect(cfg.baseUrl).toBe(QUICKBOOKS_HOSTS.sandbox);
    expect(() => quickbooksConfigFromEnv({ ERP_QUICKBOOKS_COMPANY_ID: "123", ERP_QUICKBOOKS_ENVIRONMENT: "live" })).toThrow(/sandbox or production/);
    expect(() => quickbooksConfigFromEnv({ ERP_QUICKBOOKS_COMPANY_ID: "1/2" })).toThrow(/digits only/);
    for (const u of [`${cfg.baseUrl}/v3/company/456/bill`, `${QUICKBOOKS_HOSTS.production}/v3/company/123/bill`, `${cfg.baseUrl}/v3/company/123/payment`]) expect(() => quickbooksAllowed("POST", u, cfg), u).toThrow(/nothing was sent/);
  });
});

describe("AFAS connector", () => {
  it("books a bill blocked for payment, its payment and a journal entry on the creditor AFAS already has", async () => {
    const { fake, c, db } = afas();
    expect(await outcomes(run(c, db))).toEqual(["found_existing", "pushed", "pushed", "pushed"]);
    expect(fake.refused).toEqual([]);
    type Body = { FiEntryPar: { Element: { Fields: object; Objects: { FiEntries: { Element: { Fields: object }[] } } } } };
    const [bill, payment] = fake.writes().map((w) => (w.body as unknown as Body).FiEntryPar.Element);
    expect(bill!.Fields).toEqual({ Year: "2026", Peri: "11", UnId: "1", JoCo: "10" });
    expect(bill!.Objects.FiEntries.Element.map((x) => x.Fields)).toMatchObject([
      { VaAs: "3", AcNr: "60014", InId: "BT-2026-0042", AmCr: "1428.00", BlPa: "1", BpNr: stableKey("bill", "INV-1") },
      { VaAs: "1", AcNr: "6200", AmDe: "1000.00", VaId: "5" }, { VaAs: "1", AcNr: "6900", AmDe: "200.00", VaId: "6" },
      { VaAs: "1", AcNr: "1500", AmDe: "210.00", VaId: "5" }, { VaAs: "1", AcNr: "1500", AmDe: "18.00", VaId: "6" },
    ]);
    expect(payment).toMatchObject({ Fields: { JoCo: "50" }, Objects: { FiEntries: { Element: [{ Fields: { AcNr: "1200", AmCr: "1428.00" } }, { Fields: { AcNr: "60014", InId: "BT-2026-0042", AmDe: "1428.00" } }] } } });
    expect(await c.pullPaymentStatus(sampleInvoice(), "60014/BT-2026-0042")).toBe("paid");
  });

  it("a booking without an answer is never sent again: it waits for a person, whether AFAS did it or not", async () => {
    for (const how of ["drop", "drop-after-doing"] as const) {
      const { fake, c, db } = afas();
      fake.once(post("/FiEntries"), how);
      const r = await run(c, db);
      expect(r[1]).toMatchObject({ outcome: "needs_review" });
      expect(r[1]!.detail).toMatch(/wait 15 minutes/);
      expect(r[2]).toMatchObject({ outcome: "waiting" });
      expect((await run(c, db))[1]).toMatchObject({ outcome: "needs_review" });
      expect(fake.writes().filter((w) => JSON.stringify(w.body).includes(stableKey("bill", "INV-1")))).toHaveLength(1);
    }
  });

  it("AFAS's own refusal (HTTP 500 with a message) is not tried again and shows no log reference", async () => {
    const { fake, c, db } = afas({ purchaseJournal: "TOO-LONG" });
    const r = await run(c, db);
    expect(r[1]).toMatchObject({ outcome: "failed" });
    expect(r[1]!.detail).toMatch(/does not fit/);
    expect(r[1]!.detail).not.toContain("SECRET-LOG");
    expect(fake.refused).toHaveLength(1);
  });

  it("makes no creditor, and does not choose between two", async () => {
    const none1 = afas({}, false);
    const r = await run(none1.c, none1.db, all().slice(0, 2));
    expect(r.map((x) => x.outcome)).toEqual(["failed", "waiting"]);
    expect(r[0]!.detail).toMatch(/a person makes it there/);
    const two = afas();
    two.fake.creditor({ id: "60015", name: "Bergtex 2", vat: "DE123456789" });
    expect((await error(two.c.findExisting("vendor", sampleVendor(), none))).message).toMatch(/2 creditors/);
    expect([...none1.fake.writes(), ...two.fake.writes()]).toEqual([]);
  });

  it("a bill AFAS holds with another total waits for a person", async () => {
    const { fake, c, db } = afas();
    fake.totalOff = 1;
    expect(await outcomes(run(c, db))).toEqual(["found_existing", "needs_review", "waiting", "pushed"]);
  });

  it("works out what is open from the entries, and pays never more, never twice", async () => {
    const { fake, c } = afas();
    const id = fake.bill({ creditor: "60014", number: "F-1", gross: 12_100 });
    fake.bill({ creditor: "60014", number: "F-2", gross: 12_100, paid: 100 });
    fake.bill({ creditor: "60014", number: "F-3", gross: 12_100, blocked: true });
    fake.bill({ creditor: "60014", number: "F-4", gross: 12_100, unit: 2 });
    fake.bill({ creditor: "60099", number: "F-1", gross: 500 });
    expect((await c.openBills()).map((b) => [b.id, b.iban, b.openCents, b.booked])).toEqual([["60014/F-1", TEST_IBAN, 12_100, true], ["60014/F-2", TEST_IBAN, 12_000, true], ["60014/F-3", TEST_IBAN, 12_100, false], ["60099/F-1", "", 500, true]]);
    const p = { transactionId: "t", date: "2026-12-01", amountCents: 12_100, currency: "EUR" };
    expect((await error(c.recordBillPayment(id, { ...p, amountCents: 12_101 }))).message).toMatch(/not open for this amount/);
    const first = await c.recordBillPayment(id, p);
    expect(await c.recordBillPayment(id, p)).toBe(first);
    expect((await error(c.recordBillPayment(id, { ...p, amountCents: 5 }))).kind).toBe("needs_review");
    expect((await error(c.recordBillPayment(id, { ...p, transactionId: "u" }))).message).toMatch(/not open/);
    expect(fake.writes()).toHaveLength(1);
  });

  it("refuses what it cannot book, before anything is sent", async () => {
    const { fake, c } = afas();
    const refs = { vendor: () => "60014", invoice: () => "60014/F-1" };
    const inv = sampleInvoice();
    expect((await error(c.pushPurchaseInvoice({ ...inv, number: "1234567890123" }, refs))).message).toMatch(/longer than the 12/);
    expect((await error(c.pushPurchaseInvoice({ ...inv, currency: "USD" }, refs))).message).toMatch(/only euro/);
    expect((await error(c.pushPurchaseInvoice({ ...inv, lines: [{ ...inv.lines[0]!, vatCode: "EU_RC" }] }, refs))).message).toMatch(/reverse-charged/);
    expect((await error(c.pushPurchaseInvoice({ ...inv, lines: [{ ...inv.lines[0]!, vatCode: "NL0" }] }, refs))).message).toMatch(/no AFAS VAT code for NL0/);
    expect((await error(c.pushPurchaseInvoice(inv, { ...refs, vendor: () => "1,2" }))).message).toMatch(/not an AFAS creditor/);
    expect((await error(c.pushPayment({ ...samplePayment(), bankAccount: "1201" }, refs))).message).toMatch(/no AFAS bank journal/);
    expect((await error(c.openBill("60014/a;b"))).message).toMatch(/comma or semicolon/);
    expect((await error(afas({ periodsAreMonths: false }).c.pushJournalEntry(sampleJournal()))).message).toMatch(/ERP_AFAS_PERIODS/);
    expect((await error(c.pushCreditNote(inv))).message).toMatch(/nothing was sent/);
    expect(fake.writes()).toEqual([]);
  });

  it("talks to the test environment unless another is named, and only to the listed connectors", () => {
    expect(afasConfigFromEnv(AFAS_ENV).baseUrl).toContain(".resttest.");
    for (const bad of [{ ERP_AFAS_ENVIRONMENT: "live" }, { ERP_AFAS_ENVIRONMENT: "toString" }, { ERP_AFAS_SUBSCRIBER: "evil.example/" }, { ERP_AFAS_UNIT: "" }, { ERP_AFAS_PERIODS: "weeks" }]) expect(() => afasConfigFromEnv({ ...AFAS_ENV, ...bad }), JSON.stringify(bad)).toThrow(ErpError);
    const b = afasBaseUrl("10000");
    for (const [m, u] of [["PUT", `${b}/connectors/FiEntries`], ["POST", `${b}/connectors/KnPurchaseRelationOrg`], ["GET", `${b}/connectors/KnSubject`], ["GET", `${afasBaseUrl("10001")}/connectors/Profit_Accounts`]] as const) expect(() => afasAllowed(m, u, b), u).toThrow(/nothing was sent/);
  });
});

describe("tokens and keys", () => {
  it("the newest refresh token is saved before the access token is used; nothing printed holds a secret", async () => {
    let n = 0;
    const saved: StoredTokens[] = [];
    const transport = new RecordingTransport(() => ({ status: 200, headers: {}, body: JSON.stringify({ access_token: `access-${++n}`, expires_in: 3600, refresh_token: `refresh-${n}` }) }));
    const t = refreshingTokens({ whose: "X", tokenUrl: "https://x.example/token", clientId: "id", clientSecret: "s3cret", seedRefreshToken: "seed-token", seedName: "SEED", transport, store: { load: () => saved.at(-1) ?? null, save: (x) => { saved.push(x); } } });
    expect(await t.token()).toBe("access-1");
    expect(await t.token()).toBe("access-1");
    t.invalidate();
    expect(await t.token()).toBe("access-2");
    expect(transport.sent.map((r) => new URLSearchParams(r.body as string).get("refresh_token"))).toEqual(["seed-token", "refresh-1"]);
    expect(saved.map((x) => x.refresh_token)).toEqual(["refresh-1", "refresh-2"]);
    const printed = JSON.stringify(transport.sent.map(redactRequest));
    for (const secret of ["s3cret", "seed-token", "refresh-1", Buffer.from("id:s3cret").toString("base64")]) expect(printed).not.toContain(secret);
  });

  it("no refresh token, or a refused one, says which setting and never the token", async () => {
    const refused = new RecordingTransport(() => ({ status: 400, headers: {}, body: '{"error":"invalid_grant","hint":"seed-token"}' }));
    const store = { load: () => null, save: () => {} };
    const o = { whose: "X", tokenUrl: "https://x.example/token", clientId: "id", clientSecret: "s", seedName: "THE_SETTING", transport: refused, store };
    expect((await error(refreshingTokens(o).token())).message).toMatch(/THE_SETTING/);
    expect((await error(refreshingTokens({ ...o, seedRefreshToken: "seed-token" }).token())).message).not.toContain("seed-token");
    const c = clientTokens({ whose: "AFAS", tokenUrl: "https://x.example/token", clientId: "id", clientSecret: "s3cret", transport: refused });
    expect((await error(c.token())).message).not.toContain("s3cret");
  });

  it("a short key keeps at least 16 hex digits", () => {
    expect(shortKey("payment", "a", "P", 21)).toMatch(/^P[0-9a-f]{20}$/);
    expect(() => shortKey("payment", "a", "Purser", 21)).toThrow(/too short/);
  });
});
