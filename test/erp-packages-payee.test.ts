// A supplier or bank account read from a bookkeeping package is data, never a trusted payee: its open bills go through
// "the ERP is the master" (src/erp/master.ts), where Purser's own allowlist decides. No network, test money only.
import { describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { openDb, type DB } from "../src/db/open.js";
import { EBOEKHOUDEN_BASE_URL, eboekhoudenConfigFromEnv, EboekhoudenConnector, eboekhoudenSession } from "../src/erp/eboekhouden.js";
import { staticToken } from "../src/erp/auth.js";
import { AfasConnector, afasConfigFromEnv } from "../src/erp/afas.js";
import type { ConnectorName } from "../src/erp/connector.js";
import { masterRows, payErpBills, pullErpBills, setErpMaster, type ErpBillSource } from "../src/erp/master.js";
import { packageBills } from "../src/erp/packages.js";
import { quickbooksConfigFromEnv, QuickbooksConnector } from "../src/erp/quickbooks.js";
import { VismaConnector, vismaConfigFromEnv } from "../src/erp/visma.js";
import { decide } from "../src/policy/approvals.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAfas } from "./fakes/afas.js";
import { FakeEboekhouden } from "./fakes/eboekhouden.js";
import { FakeQuickbooks } from "./fakes/quickbooks.js";
import { FakeVisma } from "./fakes/visma.js";

const NOW = new Date("2026-11-30T10:00:00Z");
const OTHER_IBAN = "GB33BUKB20201555555555";

interface Books {
  source: ErpBillSource;
  /** One open bill of EUR 1,210 from a new supplier in the package. */
  bill(supplier: string, iban: string, bic: string, number: string): void;
  changeIban(iban: string): void;
  payments(): number;
}
const PACKAGES: Record<string, () => Books> = {
  eboekhouden: () => {
    const fake = new FakeEboekhouden();
    return {
      source: packageBills(new EboekhoudenConnector(eboekhoudenConfigFromEnv({}), fake.transport, eboekhoudenSession({ baseUrl: EBOEKHOUDEN_BASE_URL, apiToken: fake.apiToken, transport: fake.transport }))),
      bill: (name, iban, bic, number) => { fake.bill({ relationId: fake.relation({ name, iban, bic }), number, date: "2026-11-20", net: 100_000 }); },
      changeIban: (iban) => { for (const r of fake.relations.values()) r.iban = iban; },
      payments: () => fake.writes().length,
    };
  },
  visma: () => {
    const fake = new FakeVisma();
    return {
      source: packageBills(new VismaConnector(vismaConfigFromEnv({ ERP_VISMA_VAT_CODES: "{}" }), fake.transport, staticToken("test-token"))),
      bill: (Name, BankIban, BankBic, number) => { fake.bill({ supplierId: fake.supplier({ Name, BankIban, BankBic }), number, gross: 121_000 }); },
      changeIban: (iban) => { for (const s of fake.data.suppliers!) s.BankIban = iban; },
      payments: () => fake.writes().length,
    };
  },
};

async function setup(name: string) {
  const books = PACKAGES[name]!();
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setErpMaster(db, name as ConnectorName, "cfo", NOW);
  return { books, source: books.source, db, awx };
}
const proposals = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n;
const sign = (db: DB, proposalId: string) => {
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string };
  return decide(db, { proposalId, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
};

describe.each(Object.keys(PACKAGES))("a payee from %s", (name) => {
  it("a supplier Purser does not know, and a known one with another bank account, are left to a person", async () => {
    const { books, source, db, awx } = await setup(name);
    books.bill("Onbekend BV", OTHER_IBAN, "BUKBGB22", "X-1");
    books.bill(MANUFACTURER.name, OTHER_IBAN, "BUKBGB22", "BT-1");
    expect((await pullErpBills(db, awx, source, NOW)).map((l) => l.step)).toEqual(["escalated", "escalated"]);
    expect(proposals(db)).toBe(0);
    expect(await payErpBills(db, awx, awx, source, NOW)).toEqual([]);
    expect(awx.transfers).toHaveLength(0);
  });

  it("a known supplier on the known account is still signed first, paid once and written back once", async () => {
    const { books, source, db, awx } = await setup(name);
    books.bill(MANUFACTURER.name, MANUFACTURER.iban, MANUFACTURER.bic, "BT-2026-9");
    const [line] = await pullErpBills(db, awx, source, NOW);
    expect(line).toMatchObject({ step: "planned" });
    await payErpBills(db, awx, awx, source, NOW);
    expect(awx.transfers).toHaveLength(0);
    sign(db, line!.proposal_id!);
    expect((await payErpBills(db, awx, awx, source, NOW)).map((l) => l.step)).toEqual(["paid", "written_back"]);
    await payErpBills(db, awx, awx, source, NOW);
    expect(awx.transfers).toHaveLength(1);
    expect(books.payments()).toBe(1);
    expect(masterRows(db)[0]!.status).toBe("written_back");
  });

  it("the bank account changed in the package after the signature: refused, nothing paid", async () => {
    const { books, source, db, awx } = await setup(name);
    books.bill(MANUFACTURER.name, MANUFACTURER.iban, MANUFACTURER.bic, "BT-2026-9");
    const [line] = await pullErpBills(db, awx, source, NOW);
    sign(db, line!.proposal_id!);
    books.changeIban(OTHER_IBAN);
    expect((await payErpBills(db, awx, awx, source, NOW))[0]).toMatchObject({ step: "refused" });
    expect(awx.transfers).toHaveLength(0);
  });
});

// QuickBooks Online keeps no bank account for a supplier, and AFAS's list of creditors no BIC: never enough to propose.
it.each(["quickbooks", "afas"] as const)("a bill from %s always goes to a person, also from a known supplier", async (name) => {
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setErpMaster(db, name, "cfo", NOW);
  const qb = new FakeQuickbooks();
  qb.bill({ vendorId: "1", vendor: MANUFACTURER.name, number: "BT-2026-9", gross: 121_000 });
  const af = new FakeAfas();
  af.bill({ creditor: af.creditor({ id: "60000", name: MANUFACTURER.name, iban: MANUFACTURER.iban }), number: "BT-2026-9", gross: 121_000 });
  const source = packageBills(name === "quickbooks" ? new QuickbooksConnector(quickbooksConfigFromEnv({ ERP_QUICKBOOKS_COMPANY_ID: "123" }), qb.transport, staticToken("test-token"))
    : new AfasConnector(afasConfigFromEnv({ ERP_AFAS_SUBSCRIBER: "10000", ERP_AFAS_UNIT: "1" }), af.transport, staticToken("test-token")));
  expect(await source.approvedBills()).toMatchObject([{ status: "approved", amountCents: 121_000 }]);
  expect((await pullErpBills(db, awx, source, NOW)).map((l) => l.step)).toEqual(["escalated"]);
  expect(proposals(db)).toBe(0);
});
