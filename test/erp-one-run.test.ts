// Never booked twice, where the package gives no help (money-path review, 24 December 2026): one run at a time, a
// correction or an unclear payment that goes to a person, a lost ledger, and an answer that points somewhere else.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { AfasConnector, afasConfigFromEnv } from "../src/erp/afas.js";
import { clientTokens, staticToken } from "../src/erp/auth.js";
import { ErpError, fetchTransport, RecordingTransport, redactRequest, type ErpConnector } from "../src/erp/connector.js";
import { EBOEKHOUDEN_BASE_URL, eboekhoudenConfigFromEnv, EboekhoudenConnector, eboekhoudenSession } from "../src/erp/eboekhouden.js";
import { masterRows, setErpMaster, settleWriteBack, writeBack, type ErpBillSource } from "../src/erp/master.js";
import { errorText } from "../src/erp/packages.js";
import { quickbooksConfigFromEnv, QuickbooksConnector } from "../src/erp/quickbooks.js";
import { correct, startRun, syncAll, syncStatus, type SyncItem } from "../src/erp/sync.js";
import { vismaConfigFromEnv, VismaConnector } from "../src/erp/visma.js";
import { FakeAfas } from "./fakes/afas.js";
import { FakeEboekhouden } from "./fakes/eboekhouden.js";
import { sampleInvoice, sampleJournal, samplePayment, sampleVendor, TEST_IBAN } from "./fakes/erp.js";
import { FakeQuickbooks } from "./fakes/quickbooks.js";
import { FakeVisma, guid } from "./fakes/visma.js";

const sleep = async () => {};
const token = () => staticToken("test-token");
const journal = (memo = sampleJournal().memo): SyncItem => ({ kind: "journal", object: { ...sampleJournal(), memo } });
const all = (): SyncItem[] => [{ kind: "vendor", object: sampleVendor() }, { kind: "invoice", object: sampleInvoice() }, { kind: "payment", object: samplePayment() }, journal()];
const post = (path: string) => (r: { method: string; url: string }) => r.method === "POST" && new URL(r.url).pathname.endsWith(path);

const eboekhouden = () => {
  const fake = new FakeEboekhouden();
  const c = new EboekhoudenConnector(eboekhoudenConfigFromEnv({ ERP_EBOEKHOUDEN_COST_CENTRES: '{"CC100":"12"}', ERP_EBOEKHOUDEN_JOURNAL_SIGN: "1" }), fake.transport,
    eboekhoudenSession({ baseUrl: EBOEKHOUDEN_BASE_URL, apiToken: fake.apiToken, transport: fake.transport }));
  return { fake, c };
};
const visma = () => {
  const fake = new FakeVisma();
  return { fake, c: new VismaConnector(vismaConfigFromEnv({ ERP_VISMA_VAT_CODES: JSON.stringify({ NL21: guid(21), NL9: guid(29) }), ERP_VISMA_TERMS_OF_PAYMENT_ID: guid(30) }), fake.transport, token()) };
};
const quickbooks = () => {
  const fake = new FakeQuickbooks();
  return { fake, c: new QuickbooksConnector(quickbooksConfigFromEnv({ ERP_QUICKBOOKS_COMPANY_ID: "123", ERP_QUICKBOOKS_TAX_CODES: '{"NL21":"21","NL9":"9"}' }), fake.transport, token()) };
};
const afas = () => {
  const fake = new FakeAfas();
  fake.creditor({ id: "60014", name: "Bergtex", vat: "DE 123456789", iban: TEST_IBAN });
  return { fake, c: new AfasConnector(afasConfigFromEnv({
    ERP_AFAS_SUBSCRIBER: "10000", ERP_AFAS_UNIT: "1", ERP_AFAS_PURCHASE_JOURNAL: "10", ERP_AFAS_GENERAL_JOURNAL: "90", ERP_AFAS_BANK_JOURNALS: '{"1200":"50"}',
    ERP_AFAS_VAT_CODES: '{"NL21":"5","NL9":"6"}', ERP_AFAS_VAT_ACCOUNTS: '{"NL21":"1500","NL9":"1500"}', ERP_AFAS_PERIODS: "months",
  }), fake.transport, token()) };
};
const PACKAGES: [string, () => { fake: { writes(): unknown[] }; c: ErpConnector }][] = [["e-Boekhouden.nl", eboekhouden], ["Visma eAccounting", visma], ["QuickBooks Online", quickbooks], ["AFAS", afas]];

describe.each(PACKAGES)("%s", (_name, make) => {
  it("two runs at once: only one sends", async () => {
    const { fake, c } = make();
    const db = openDb(":memory:");
    const [a, b] = await Promise.all([syncAll(db, c, [journal()], { sleep }), syncAll(db, c, [journal()], { sleep })]);
    expect(a[0]!.outcome).toBe("pushed");
    expect(b[0]).toMatchObject({ outcome: "waiting", detail: expect.stringMatching(/another run.*nothing was sent/) });
    expect(fake.writes()).toHaveLength(1);
    expect((await syncAll(db, c, [journal()], { sleep }))[0]!.outcome).toBe("unchanged");
  });

  it("a run that was stopped halfway: nothing is sent until its place has ended", async () => {
    const { fake, c } = make();
    const db = openDb(":memory:");
    startRun(db, c.name); // and never ended: the process was killed
    expect((await syncAll(db, c, [journal()], { sleep }))[0]!.outcome).toBe("waiting");
    await expect(correct(db, c, journal())).rejects.toThrow(/another run/);
    expect(fake.writes()).toHaveLength(0);
    db.prepare("UPDATE erp_runs SET until = ?").run(new Date(Date.now() - 1).toISOString());
    expect((await syncAll(db, c, [journal()], { sleep }))[0]!.outcome).toBe("pushed");
  });

  it("a ledger put back from a copy finds the entry instead of booking it again", async () => {
    const { fake, c } = make();
    await syncAll(openDb(":memory:"), c, [journal()], { sleep });
    expect((await syncAll(openDb(":memory:"), c, [journal()], { sleep }))[0]!.outcome).toBe("found_existing");
    expect(fake.writes()).toHaveLength(1);
  });

  it("a changed journal entry is a person's: nothing is sent", async () => {
    const { fake, c } = make();
    const db = openDb(":memory:");
    await syncAll(db, c, [journal()], { sleep });
    expect((await syncAll(db, c, [journal("Another text")], { sleep }))[0]!.outcome).toBe("needs_correction");
    await expect(correct(db, c, journal("Another text"))).rejects.toThrow(/by a person; nothing was sent/);
    expect(fake.writes()).toHaveLength(1);
    expect(syncStatus(db, c.name)[0]!.status).toBe("needs_correction");
  });
});

it("a run that lost its place while it slept stops before the next object", async () => {
  const { fake, c } = eboekhouden();
  const db = openDb(":memory:");
  const push = c.pushVendor.bind(c);
  c.pushVendor = async (v) => { const id = await push(v); db.prepare("UPDATE erp_runs SET run_id = 'another'").run(); return id; };
  expect((await syncAll(db, c, all(), { sleep })).map((r) => r.outcome)).toEqual(["pushed", "waiting", "waiting", "waiting"]);
  expect(fake.writes()).toHaveLength(1);
  // The other run's place is not taken away when this one ends.
  expect(startRun(db, c.name)).toBeNull();
});

it("a correction part an ERP answered unclearly goes to a person, never again by itself", async () => {
  const { c } = eboekhouden();
  const db = openDb(":memory:");
  let sent = 0;
  const other = Object.assign(Object.create(c) as ErpConnector, { correctsJournals: true });
  await syncAll(db, other, [journal()], { sleep });
  await syncAll(db, other, [journal("Another text")], { sleep });
  other.pushJournalEntry = async () => { sent++; throw new ErpError("needs_review", "no clear answer", { externalId: "x" }); };
  expect((await correct(db, other, journal("Another text"))).outcome).toBe("needs_review");
  await expect(correct(db, other, journal("Another text"))).rejects.toThrow(/may or may not hold it/);
  expect(sent).toBe(1);
});

it("Visma: a payment without an answer is taken as booked only when the bill is closed; else a person looks", async () => {
  for (const [how, posts] of [["drop-after-doing", 1], ["drop", 0]] as const) {
    const { fake, c } = visma();
    const id = fake.bill({ supplierId: fake.supplier({ Name: "Voorbeeld BV" }), number: "F-1", gross: 12_100 });
    fake.once(post("/payments"), how);
    const pay = c.recordBillPayment(id, { transactionId: "t", date: "2026-12-01", amountCents: 12_100, currency: "EUR" });
    if (posts) expect(await pay).toBe(`paid:${id}`);
    else await expect(pay).rejects.toMatchObject({ kind: "needs_review", message: expect.stringMatching(/a person looks/) });
    expect(fake.payments).toHaveLength(posts);
  }
});

describe("writing a payment back when the package is the master", () => {
  function paid(): DB {
    const db = openDb(":memory:");
    setErpMaster(db, "afas", "cfo");
    masterRows(db);
    db.pragma("foreign_keys = OFF");
    const cols = (db.prepare("PRAGMA table_info(transfers)").all() as { name: string; notnull: number; dflt_value: string | null; pk: number }[]).filter((x) => x.notnull || x.pk || ["transfer_id", "status", "amount", "currency", "updated_at"].includes(x.name));
    const known: Record<string, string> = { transfer_id: "tr-1", status: "PAID", amount: "121.00", currency: "EUR", updated_at: "2026-12-01T10:00:00Z" };
    db.pragma("ignore_check_constraints = ON");
    db.prepare(`INSERT INTO transfers (${cols.map((x) => x.name).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((x) => known[x.name] ?? "x"));
    db.prepare("INSERT INTO erp_master_bills (connector, erp_id, number, bill_sha256, status, transfer_id, updated_at) VALUES ('afas', '60014/F-1', 'F-1', 'x', 'paid', 'tr-1', '2026-12-01')").run();
    return db;
  }
  const source = (record: () => Promise<string>) => ({ name: "afas", recordPayment: record }) as unknown as ErpBillSource;

  it("an unclear answer waits for a person and is not sent again; retry sends it, booked closes it", async () => {
    let sent = 0;
    const unclear = source(async () => { sent++; throw new ErpError("needs_review", "no clear answer", { externalId: "k" }); });
    const db = paid();
    expect((await writeBack(db, unclear))[0]).toMatchObject({ step: "failed", detail: expect.stringMatching(/waits for a person/) });
    expect((await writeBack(db, unclear))[0]!.detail).toMatch(/waits for a person/);
    expect(sent).toBe(1);
    expect(() => settleWriteBack(db, "afas", "60014/F-1", "retry", " ")).toThrow(/who settles/);
    expect(() => settleWriteBack(db, "afas", "60014/F-1", { booked: " " }, "cfo")).toThrow(/which payment/);
    settleWriteBack(db, "afas", "60014/F-1", "retry", "cfo");
    await writeBack(db, unclear);
    expect(sent).toBe(2);
    settleWriteBack(db, "afas", "60014/F-1", { booked: "voucher" }, "cfo");
    expect(masterRows(db)[0]).toMatchObject({ status: "written_back", erp_payment_id: "voucher", reason: null });
    expect(await writeBack(db, unclear)).toEqual([]);
    expect(() => settleWriteBack(db, "afas", "60014/F-1", "retry", "cfo")).toThrow(/does not wait/);
  });

  it("sends nothing while another run is sending", async () => {
    let sent = 0;
    const db = paid();
    startRun(db, "afas");
    expect((await writeBack(db, source(async () => { sent++; return "k"; })))[0]!.detail).toMatch(/another run/);
    expect(sent).toBe(0);
  });
});

describe("what leaves this computer, and what is kept", () => {
  let servers: Server[] = [];
  afterEach(() => { for (const s of servers) s.close(); servers = []; });
  const serve = (h: Parameters<typeof createServer>[1]) => new Promise<string>((ok) => {
    const s = createServer(h!);
    servers.push(s);
    s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
  });

  it.each([301, 302, 307, 308])("a %i answer is not followed: a secret in the body reaches no other address", async (status) => {
    let reached = 0;
    const elsewhere = await serve((_q, r) => { reached++; r.end("{}"); });
    const first = await serve((_q, r) => { r.writeHead(status, { location: `${elsewhere}/token` }); r.end(); });
    const tokens = clientTokens({ whose: "AFAS", tokenUrl: `${first}/token`, clientId: "id", clientSecret: "test-secret", transport: fetchTransport() });
    const e = await tokens.token().catch((x: unknown) => x as ErpError);
    expect(e).toMatchObject({ kind: "config", retryable: false, message: expect.stringMatching(/does not follow/) });
    expect((e as ErpError).message).not.toMatch(/test-secret/);
    expect(reached).toBe(0);
  });

  it("a token answer in another shape is refused without repeating any of it", async () => {
    for (const body of ["tok-abcdef not json", '{"access_token":5}', "[]", '{"access_token":""}']) {
      const t = clientTokens({ whose: "AFAS", tokenUrl: "https://example.test/token", clientId: "id", clientSecret: "s", transport: new RecordingTransport(() => ({ status: 200, headers: {}, body })) });
      const e = (await t.token().catch((x: unknown) => x)) as ErpError;
      expect(e.kind).toBe("auth");
      expect(e.message).not.toMatch(/tok-/);
    }
  });

  it("a bank account in a package's error is masked, and a PDF is not printed in a dry run", () => {
    expect(errorText([12, `account ${TEST_IBAN} is unknown`])).not.toContain(TEST_IBAN);
    expect(errorText(["NL02 ABNA 0123 4567 89 is wrong"])).toBe("NL02…6789 is wrong");
    expect(errorText(["MUT_020", "Invoice number BT-2026-0042 exists"])).toBe("MUT_020 Invoice number BT-2026-0042 exists");
    expect(redactRequest({ method: "POST", url: "https://example.test/", headers: {}, body: '{"Data":"JVBERi0x"}' }).body).toBe('{"Data":"[redacted]"}');
  });
});
