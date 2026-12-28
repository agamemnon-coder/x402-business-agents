// "The ERP is the master" (src/erp/master.ts, 30 Nov), against the Moneybird stand-in (test/fakes/moneybird.ts, every
// request body checked against Moneybird's own OpenAPI schema) and Airwallex's stand-in. No network, test money only.
// It holds: off unless the company chose it; only bills Moneybird holds as booked and unpaid are planned, through
// Purser's own checks; each is filed for the CFO's passkey and paid only once signed; a second pull plans nothing again
// (idempotent on Moneybird's bill id); the payment is written back once, by the Airwallex transfer's id; and a bill the
// ERP changed (amount, bank account), marked paid or deleted after the CFO signed is refused and the approval cancelled.
import { describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { staticToken } from "../src/erp/auth.js";
import { runErpCli } from "../src/erp/cli.js";
import { ErpError } from "../src/erp/connector.js";
import { billSha256, billText, erpMaster, masterRows, moneybirdBills, moneybirdStatus, payErpBills, pullErpBills, setErpMaster, type ErpBillSource } from "../src/erp/master.js";
import { MoneybirdConnector, type MoneybirdConfig } from "../src/erp/moneybird.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { decide } from "../src/policy/approvals.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeMoneybird, TAX } from "./fakes/moneybird.js";

const NOW = new Date("2026-11-30T10:00:00Z");

async function setup(o: { mode?: boolean } = {}) {
  const fake = new FakeMoneybird();
  const cfg: MoneybirdConfig = { baseUrl: "https://moneybird.com/api/v2", administrationId: fake.admin, baseCurrency: "EUR", taxRates: { NL21: TAX[0]!.id }, glMap: {}, projects: {}, ignoreCostCentres: true };
  const source = moneybirdBills(new MoneybirdConnector(cfg, fake.transport, staticToken(fake.token)));
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  if (o.mode !== false) setErpMaster(db, "moneybird", "max", NOW);
  // The supplier as the bookkeeper keeps it in Moneybird: the bank account Purser has on its allowlist.
  const bergtex = fake.addSupplier({ name: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic });
  return { fake, source, db, awx, bergtex };
}
const sign = (db: DB, proposalId: string) => {
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string };
  return decide(db, { proposalId, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
};
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const proposals = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n;
const paymentPosts = (fake: FakeMoneybird) => fake.posts("/documents/purchase_invoices/").filter((r) => fake.path(r).endsWith("/payments.json"));

describe("the mode", () => {
  it("is off unless the company chose it: nothing is pulled and Moneybird is not called", async () => {
    const { fake, source, db, awx } = await setup({ mode: false });
    expect(erpMaster(db)).toBeNull();
    await expect(pullErpBills(db, awx, source, NOW)).rejects.toThrow(ErpError);
    await expect(payErpBills(db, awx, awx, source, NOW)).rejects.toThrow(/kept by Purser/);
    expect(fake.transport.sent).toHaveLength(0);
  });

  it("npm run erp -- master switches it with who, shows each bill, and calls nothing", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const out: string[] = [];
    const d = { db, env: {}, out: (l: string) => out.push(l) };
    await expect(runErpCli(["master", "on", "--connector", "moneybird"], d)).rejects.toThrow(/--by/);
    expect(await runErpCli(["master", "on", "--connector", "moneybird", "--by", "max"], d)).toBe(0);
    expect(erpMaster(db)).toBe("moneybird");
    expect(out.at(-1)).toMatch(/approved bills come from moneybird/);
    expect(await runErpCli(["master", "off", "--by", "max"], d)).toBe(0);
    expect(out.at(-1)).toMatch(/off/);
  });

  it("is switched with an audited setting", async () => {
    const { db } = await setup();
    expect(erpMaster(db)).toBe("moneybird");
    setErpMaster(db, null, "max", NOW);
    expect(erpMaster(db)).toBeNull();
    const rows = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'setting.changed' AND subject = 'erp.master' ORDER BY seq").all() as { payload_json: string }[];
    expect(rows.map((r) => JSON.parse(r.payload_json).after)).toEqual(["moneybird", "off"]);
  });
});

describe("which bills", () => {
  it("maps Moneybird's states: only booked and unpaid (open, late) is approved; drafts, payment runs, paid and part-paid never", () => {
    const s = (state: string, payments = 0) => moneybirdStatus({ state, payments, paidCents: payments * 100 });
    expect([s("open"), s("late"), s("new"), s("saved"), s("pending_payment"), s("paid"), s("open", 1), s("scheduled")])
      .toEqual(["approved", "approved", "unapproved", "unapproved", "pending_payment", "paid", "paid", "unknown"]);
  });

  it("plans the approved ones through Purser's checks; drafts, payment runs, paid and part-paid bills are never planned", async () => {
    const { fake, source, db, awx, bergtex } = await setup();
    const open = fake.addBill({ contactId: bergtex, reference: "BT-2026-101", grossCents: 1_250_00 });
    const late = fake.addBill({ contactId: bergtex, reference: "BT-2026-102", grossCents: 800_00, state: "late" });
    for (const state of ["new", "saved", "pending_payment", "paid"]) fake.addBill({ contactId: bergtex, reference: `BT-${state}`, grossCents: 100_00, state });
    const part = fake.addBill({ contactId: bergtex, reference: "BT-2026-103", grossCents: 300_00 });
    fake.invoices.get(part)!.payments.push({ id: "1", invoice_id: part, payment_date: "2026-11-25", price: "100.0", transaction_identifier: "bank" });
    const lines = await pullErpBills(db, awx, source, NOW);
    expect(lines.filter((l) => l.step === "planned").map((l) => l.erp_id).sort()).toEqual([open, late].sort());
    expect(lines.find((l) => l.erp_id === part)).toMatchObject({ step: "skipped", detail: expect.stringContaining("paid") });
    expect(lines.map((l) => l.number)).not.toEqual(expect.arrayContaining(["BT-new", "BT-saved", "BT-pending_payment", "BT-paid"]));
    expect(proposals(db)).toBe(2);
    // The signed terms carry the bill as read: its hash is the plan's evidence.
    const terms = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(lines[0]!.proposal_id) as { terms_json: string }).terms_json) as { evidence: { type: string; sha256: string }[]; amount: string; vendor: string };
    const row = masterRows(db, "moneybird").find((r) => r.proposal_id === lines[0]!.proposal_id)!;
    expect(terms.evidence[0]).toEqual({ type: "invoice", ref: row.number, sha256: row.bill_sha256 });
  });

  it("runs Purser's checks: a supplier's bank account that is not the one on file is escalated, never planned", async () => {
    const { fake, source, db, awx } = await setup();
    const other = fake.addSupplier({ name: MANUFACTURER.name, iban: "GB33BUKB20201555555555", bic: "BUKBGB22" });
    fake.addBill({ contactId: other, reference: "BT-2026-201", grossCents: 900_00 });
    const [line] = await pullErpBills(db, awx, source, NOW);
    expect(line).toMatchObject({ step: "escalated" });
    expect(proposals(db)).toBe(0);
    expect(masterRows(db)[0]).toMatchObject({ status: "escalated", proposal_id: null });
  });

  it("is idempotent on Moneybird's bill id: a second pull plans nothing again", async () => {
    const { fake, source, db, awx, bergtex } = await setup();
    fake.addBill({ contactId: bergtex, reference: "BT-2026-111", grossCents: 400_00 });
    await pullErpBills(db, awx, source, NOW);
    const again = await pullErpBills(db, awx, source, NOW);
    expect(again.map((l) => l.step)).toEqual(["known"]);
    expect(proposals(db)).toBe(1);
  });

  it("a bill of which the CFO refused the payment is never paid by code alone when the ERP lists it again under another id", async () => {
    const { fake, source, db, awx, bergtex } = await setup();
    setSystemDefaultAloneLimit(db, "500.00", NOW);
    fake.addBill({ contactId: bergtex, reference: "BT-2026-112", grossCents: 900_00 });
    const [line] = await pullErpBills(db, awx, source, NOW);
    expect(line).toMatchObject({ step: "planned" });
    const { h } = db.prepare("SELECT terms_sha256 AS h FROM proposals WHERE proposal_id = ?").get(line!.proposal_id) as { h: string };
    decide(db, { proposalId: line!.proposal_id!, decision: "REJECTED", typedPrefix: h.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
    fake.addBill({ contactId: bergtex, reference: "BT-2026-112", grossCents: 200_00 });
    fake.addBill({ contactId: bergtex, reference: "BT-2026-113", grossCents: 200_00 });
    const again = (await pullErpBills(db, awx, source, NOW)).filter((l) => l.step !== "known");
    expect(again.find((l) => l.number === "BT-2026-113")).toMatchObject({ step: "paid_alone_ok" });
    expect(again.find((l) => l.number === "BT-2026-112")).toMatchObject({ step: "planned", detail: expect.stringContaining("refused before") as string });
    expect(status(db, again.find((l) => l.number === "BT-2026-113")!.proposal_id!)).toBe("APPROVED");
  });
});

describe("paying and writing back", () => {
  it("pays only what the CFO signed, then writes the payment to the bill in Moneybird once, by the transfer's id", async () => {
    const { fake, source, db, awx, bergtex } = await setup();
    const id = fake.addBill({ contactId: bergtex, reference: "BT-2026-121", grossCents: 1_250_00 });
    const [line] = await pullErpBills(db, awx, source, NOW);
    // Not signed yet: nothing moves.
    expect(await payErpBills(db, awx, awx, source, NOW)).toEqual([]);
    expect(awx.transfers).toHaveLength(0);
    sign(db, line!.proposal_id!);
    const paid = await payErpBills(db, awx, awx, source, NOW);
    expect(paid.map((l) => l.step)).toEqual(["paid", "written_back"]);
    expect(awx.transfers).toHaveLength(1);
    const inv = fake.invoices.get(id)!;
    expect(inv.state).toBe("paid");
    expect(inv.payments).toEqual([expect.objectContaining({ price: "1250.0", transaction_identifier: awx.transfers[0]!.id })]);
    expect(masterRows(db)[0]).toMatchObject({ status: "written_back", transfer_id: awx.transfers[0]!.id, erp_payment_id: inv.payments[0]!.id });
    // Again: nothing paid, nothing written; and the next pull does not list it (Moneybird holds it as paid).
    expect(await payErpBills(db, awx, awx, source, NOW)).toEqual([]);
    expect(await pullErpBills(db, awx, source, NOW)).toEqual([]);
    expect(paymentPosts(fake)).toHaveLength(1);
    expect(fake.refused).toEqual([]);
  });

  it("a write-back that failed is tried again, and finds a payment that was written although its answer was lost", async () => {
    const { fake, source, db, awx, bergtex } = await setup();
    fake.addBill({ contactId: bergtex, reference: "BT-2026-131", grossCents: 500_00 });
    const [line] = await pullErpBills(db, awx, source, NOW);
    sign(db, line!.proposal_id!);
    fake.plan((r) => r.method === "POST" && r.url.endsWith("/payments.json"), "drop-after-doing");
    expect((await payErpBills(db, awx, awx, source, NOW)).map((l) => l.step)).toEqual(["paid", "failed"]);
    expect(masterRows(db)[0]!.status).toBe("paid");
    expect((await payErpBills(db, awx, awx, source, NOW)).map((l) => l.step)).toEqual(["written_back"]);
    expect(paymentPosts(fake)).toHaveLength(1);
    expect([...fake.invoices.values()][0]!.payments).toHaveLength(1);
  });
});

describe("a bill the ERP changed after the CFO signed is refused", () => {
  async function signed() {
    const s = await setup();
    const id = s.fake.addBill({ contactId: s.bergtex, reference: "BT-2026-141", grossCents: 1_000_00 });
    const [line] = await pullErpBills(s.db, s.awx, s.source, NOW);
    sign(s.db, line!.proposal_id!);
    return { ...s, id, pid: line!.proposal_id! };
  }
  const refusedAndCancelled = (db: DB, awx: FakeAirwallex, pid: string) => {
    expect(awx.transfers).toHaveLength(0);
    expect(status(db, pid)).not.toBe("APPROVED");
    expect(masterRows(db)[0]!.status).toBe("refused");
  };

  it("the amount: the bill's hash is no longer the signed one", async () => {
    const { fake, source, db, awx, id, pid } = await signed();
    fake.invoices.get(id)!.total_price_incl_tax = "1900.0";
    const [line] = await payErpBills(db, awx, awx, source, NOW);
    expect(line).toMatchObject({ step: "refused", detail: expect.stringMatching(/changed in the ERP after the CFO signed.*EUR 1900\.00/) });
    refusedAndCancelled(db, awx, pid);
    expect(paymentPosts(fake)).toHaveLength(0);
  });

  it("the supplier's bank account", async () => {
    const { fake, source, db, awx, bergtex, pid } = await signed();
    fake.contacts.get(bergtex)!.sepa_iban = "GB33BUKB20201555555555";
    const [line] = await payErpBills(db, awx, awx, source, NOW);
    expect(line).toMatchObject({ step: "refused", detail: expect.stringContaining("IBAN ending 5555") });
    refusedAndCancelled(db, awx, pid);
  });

  it("marked paid in the ERP, or deleted there (void)", async () => {
    const a = await signed();
    a.fake.invoices.get(a.id)!.state = "paid";
    expect((await payErpBills(a.db, a.awx, a.awx, a.source, NOW))[0]).toMatchObject({ step: "refused", detail: expect.stringContaining("paid") });
    refusedAndCancelled(a.db, a.awx, a.pid);
    const b = await signed();
    b.fake.invoices.delete(b.id);
    expect((await payErpBills(b.db, b.awx, b.awx, b.source, NOW))[0]).toMatchObject({ step: "refused", detail: expect.stringContaining("void") });
    refusedAndCancelled(b.db, b.awx, b.pid);
  });
});

describe("behind the same interface", () => {
  it("any ERP that lists approved bills, reads one and records a payment can be the master; the text signed names it", async () => {
    const bill = { erpId: "E-1", number: "INV-9", vendor: MANUFACTURER.name, accountName: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic, amountCents: 700_00, currency: "EUR", dueDate: "2026-12-20", reference: "INV-9", status: "approved" as const, erpState: "Approved" };
    const written: string[] = [];
    const exact: ErpBillSource = { name: "exact", approvedBills: async () => [bill], bill: async () => bill, recordPayment: async (_id, p) => { written.push(p.transactionId); return "PAY-1"; } };
    const db = permitTypedApprovals(openDb(":memory:"));
    const awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    setErpMaster(db, "exact", "max", NOW);
    expect(billText("exact", bill)).toContain("from the ERP (exact, bill E-1)");
    const [line] = await pullErpBills(db, awx, exact, NOW);
    expect(masterRows(db)[0]!.bill_sha256).toBe(billSha256("exact", bill));
    sign(db, line!.proposal_id!);
    expect((await payErpBills(db, awx, awx, exact, NOW)).map((l) => l.step)).toEqual(["paid", "written_back"]);
    expect(written).toEqual([awx.transfers[0]!.id]);
  });
});
