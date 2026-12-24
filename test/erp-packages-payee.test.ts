// A supplier or bank account read from a bookkeeping package is data, never a trusted payee: its open bills go through
// "the ERP is the master" (src/erp/master.ts), where Purser's own allowlist decides. No network, test money only.
import { describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { openDb, type DB } from "../src/db/open.js";
import { EBOEKHOUDEN_BASE_URL, eboekhoudenConfigFromEnv, EboekhoudenConnector, eboekhoudenSession } from "../src/erp/eboekhouden.js";
import { masterRows, payErpBills, pullErpBills, setErpMaster } from "../src/erp/master.js";
import { packageBills } from "../src/erp/packages.js";
import { decide } from "../src/policy/approvals.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeEboekhouden } from "./fakes/eboekhouden.js";

const NOW = new Date("2026-11-30T10:00:00Z");
const OTHER_IBAN = "GB33BUKB20201555555555";

async function setup() {
  const fake = new FakeEboekhouden();
  const source = packageBills(new EboekhoudenConnector(eboekhoudenConfigFromEnv({}), fake.transport, eboekhoudenSession({ baseUrl: EBOEKHOUDEN_BASE_URL, apiToken: fake.apiToken, transport: fake.transport })));
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setErpMaster(db, "eboekhouden", "cfo", NOW);
  return { fake, source, db, awx };
}
const proposals = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n;
const sign = (db: DB, proposalId: string) => {
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string };
  return decide(db, { proposalId, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
};

describe("a payee from a bookkeeping package", () => {
  it("a supplier Purser does not know, and a known one with another bank account, are left to a person", async () => {
    const { fake, source, db, awx } = await setup();
    fake.bill({ relationId: fake.relation({ name: "Onbekend BV", iban: OTHER_IBAN, bic: "BUKBGB22" }), number: "X-1", net: 10_000 });
    fake.bill({ relationId: fake.relation({ name: MANUFACTURER.name, iban: OTHER_IBAN, bic: "BUKBGB22" }), number: "BT-1", net: 10_000 });
    expect((await pullErpBills(db, awx, source, NOW)).map((l) => l.step)).toEqual(["escalated", "escalated"]);
    expect(proposals(db)).toBe(0);
    expect(await payErpBills(db, awx, awx, source, NOW)).toEqual([]);
    expect(awx.transfers).toHaveLength(0);
  });

  it("a known supplier on the known account is still signed first, paid once and written back once", async () => {
    const { fake, source, db, awx } = await setup();
    fake.bill({ relationId: fake.relation({ name: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic }), number: "BT-2026-9", date: "2026-11-20", net: 100_000 });
    const [line] = await pullErpBills(db, awx, source, NOW);
    expect(line).toMatchObject({ step: "planned" });
    await payErpBills(db, awx, awx, source, NOW);
    expect(awx.transfers).toHaveLength(0);
    sign(db, line!.proposal_id!);
    expect((await payErpBills(db, awx, awx, source, NOW)).map((l) => l.step)).toEqual(["paid", "written_back"]);
    await payErpBills(db, awx, awx, source, NOW);
    expect(awx.transfers).toHaveLength(1);
    expect(fake.writes()).toHaveLength(1);
    expect(masterRows(db)[0]!.status).toBe("written_back");
  });

  it("the bank account changed in the package after the signature: refused, nothing paid", async () => {
    const { fake, source, db, awx } = await setup();
    const relationId = fake.relation({ name: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic });
    fake.bill({ relationId, number: "BT-2026-9", date: "2026-11-20", net: 100_000 });
    const [line] = await pullErpBills(db, awx, source, NOW);
    sign(db, line!.proposal_id!);
    fake.relations.get(relationId)!.iban = OTHER_IBAN;
    expect((await payErpBills(db, awx, awx, source, NOW))[0]).toMatchObject({ step: "refused" });
    expect(awx.transfers).toHaveLength(0);
  });
});
