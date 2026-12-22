// SEPA as the default rail for a EUR payment to an IBAN in a SEPA country (30 Nov, src/payouts/sepa.ts): the payee on
// file decides the rail. A SWIFT beneficiary keeps SWIFT until a local one is added through the payee-add flow (a
// person's verification, then the CFO's approval); the signed terms name the rail and the fee, so a rail that changes
// after signing is refused like any other change of terms.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MANUFACTURER, proposeInvoicePayment, seedTreasury, type InvoicePaymentTerms } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { cashCheck } from "../src/ap/cashCheck.js";
import { checkThenProposePayeeAdd, executePayeeAdd, recordPayeeAddVerification, requestPayeeAdd } from "../src/ap/vendors.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { decide } from "../src/policy/approvals.js";
import { feeReserveFor } from "../src/payouts/plan.js";
import { chooseRoute } from "../src/payouts/routes.js";
import { invoiceRail, SEPA_FEE_ESTIMATE_EUR_CENTS } from "../src/payouts/sepa.js";
import { FakeAirwallex, SANDBOX_SEPA_FEE_CENTS } from "./fakes/airwallex.js";
import { standInBank } from "./support/standInBank.js";

const text = readFileSync(new URL("../fixtures/bergtex-invoice-BTX-2026-11.txt", import.meta.url), "utf8");
const NOW = new Date();
const HOW = "called the supplier's accounts team on the number in our signed 2025 purchase contract; they confirmed the account";
const parserOnly = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as never;

async function world() {
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FakeAirwallex();
  awx.payoutFeeCents["LOCAL:EUR"] = SANDBOX_SEPA_FEE_CENTS; // what the sandbox charged on a SEPA payout, 10 Nov
  await seedTreasury(db, awx, awx);
  return { db, awx };
}
const approve = (db: DB, id: string) => {
  const { terms_sha256 } = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
};
/** The payee-add flow for Bergtex's own account on the local route: a person verifies, the CFO approves, then it runs. */
async function addLocalBeneficiary(db: DB, awx: FakeAirwallex, run = true) {
  const req = requestPayeeAdd(db, { vendor: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic, source: null }, "treasury", NOW);
  recordPayeeAddVerification(db, req.add_id, { by: "the CFO", how: HOW, actor: "human", address: { street: "Weberstr. 1", city: "Augsburg", postcode: "86150" } }, NOW);
  const p = await checkThenProposePayeeAdd(db, standInBank(), req.add_id, "treasury", NOW);
  if (run) {
    approve(db, p.proposal_id);
    await executePayeeAdd(db, awx, p.proposal_id, { now: () => NOW, reader: parserOnly }, NOW);
  }
  return p;
}
const plan = async (db: DB, awx: FakeAirwallex) => {
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
  if (out.kind !== "proposed") throw new Error(out.reason);
  return out;
};

describe("the route for an IBAN (chooseRoute)", () => {
  it("EUR to a DE IBAN is LOCAL; another currency, or a country outside SEPA, is SWIFT", () => {
    const at = (country: string, currency: string, iban: string) => chooseRoute({ country, currency, accountName: "Supplier", iban });
    expect(at("DE", "EUR", MANUFACTURER.iban)).toMatchObject({ ok: true, route: { method: "LOCAL", currency: "EUR" } });
    expect(at("DE", "USD", MANUFACTURER.iban)).toMatchObject({ ok: true, route: { method: "SWIFT" } });
    expect(at("TR", "EUR", "TR330006100519786457841326")).toMatchObject({ ok: true, route: { method: "SWIFT" } });
  });

  it("the invoice path: a SWIFT payee stays SWIFT whatever its IBAN; a local payee in EUR is SEPA; a local payee off SEPA is refused, never sent by SWIFT", () => {
    expect(invoiceRail("SWIFT", MANUFACTURER.iban, "EUR")).toEqual({ ok: true, method: "SWIFT", clearing: null });
    expect(invoiceRail("LOCAL", MANUFACTURER.iban, "EUR")).toEqual({ ok: true, method: "LOCAL", clearing: "SEPA" });
    expect(invoiceRail("LOCAL", MANUFACTURER.iban, "USD")).toMatchObject({ ok: false, reason: expect.stringMatching(/goes by SWIFT/) });
    expect(invoiceRail("LOCAL", "TR330006100519786457841326", "EUR")).toMatchObject({ ok: false });
  });

  it("the fee held back for a LOCAL EUR payout is SEPA's EUR 2.69 (the sandbox's, 10 Nov), unless the CFO set one", async () => {
    const { db } = await world();
    expect(SEPA_FEE_ESTIMATE_EUR_CENTS).toBe(269);
    expect(feeReserveFor(db, "LOCAL", "EUR")).toBe(269);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('fee_reserve.LOCAL.EUR', '3.50', ?)").run(NOW.toISOString());
    expect(feeReserveFor(db, "LOCAL", "EUR")).toBe(350);
    expect(feeReserveFor(db, "LOCAL", "GBP")).toBe(0);
  });
});

describe("SEPA by default on the invoice path", () => {
  it("an existing SWIFT beneficiary (Kit 11's manufacturer) is planned and paid by SWIFT, with SWIFT's reserve", async () => {
    const { db, awx } = await world();
    const out = await plan(db, awx);
    expect(out.terms).toMatchObject({ method: "SWIFT", fee_max: "20.00" });
    expect(out.terms).not.toHaveProperty("clearing");
    approve(db, out.proposal.proposal_id);
    await executeInvoicePayment(db, awx, awx, out.proposal.proposal_id);
    expect(awx.transfers[0]!.method).toBe("SWIFT");
  });

  it("is not re-routed by a payee-add request alone: SWIFT until the CFO approves the local beneficiary, SEPA after", async () => {
    const { db, awx } = await world();
    const p = await addLocalBeneficiary(db, awx, false);
    const signed = JSON.parse(p.terms_json) as { bank: { method: string }; replaces?: { method: string } };
    expect(signed.bank.method).toBe("LOCAL");
    expect(signed.replaces).toMatchObject({ method: "SWIFT" });
    // Proposed, not approved: the invoice is still planned by SWIFT.
    expect((await plan(db, awx)).terms.method).toBe("SWIFT");
  });

  it("EUR to a DE IBAN with a local beneficiary on file: LOCAL (SEPA) with SEPA's fee in the signed terms, and sent as LOCAL", async () => {
    const { db, awx } = await world();
    await addLocalBeneficiary(db, awx);
    expect(db.prepare("SELECT method, status FROM beneficiaries WHERE name = ? ORDER BY rowid").all(MANUFACTURER.name)).toEqual([{ method: "SWIFT", status: "REPLACED" }, { method: "LOCAL", status: "ACTIVE" }]);
    const out = await plan(db, awx);
    expect(out.terms).toMatchObject({ method: "LOCAL", clearing: "SEPA", fee_max: "2.69" });
    approve(db, out.proposal.proposal_id);
    const r = await executeInvoicePayment(db, awx, awx, out.proposal.proposal_id);
    expect(r.transfer.status).toBe("PAID");
    expect(awx.transfers[0]).toMatchObject({ method: "LOCAL", fee: { cents: 269, currency: "EUR" } });
    expect(db.prepare("SELECT method, fee_estimate, fee_actual FROM transfers").get()).toEqual({ method: "LOCAL", fee_estimate: "2.69", fee_actual: "EUR 2.69" });
  });

  it("a payment signed for SWIFT is refused once the payee was moved to a local beneficiary: a rail change is a change of terms", async () => {
    const { db, awx } = await world();
    const swift = await plan(db, awx);
    approve(db, swift.proposal.proposal_id);
    await addLocalBeneficiary(db, awx);
    await expect(executeInvoicePayment(db, awx, awx, swift.proposal.proposal_id)).rejects.toThrow(/no longer the active account|rail/);
    expect(awx.transfers).toHaveLength(0);
  });

  it("a rail swapped in the stored terms after signing is refused before anything moves", async () => {
    const { db, awx } = await world();
    const out = await plan(db, awx);
    approve(db, out.proposal.proposal_id);
    const swapped: InvoicePaymentTerms = { ...out.terms, method: "LOCAL", fee_max: "2.69" };
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(swapped), out.proposal.proposal_id);
    await expect(executeInvoicePayment(db, awx, awx, out.proposal.proposal_id)).rejects.toThrow();
    expect(awx.transfers).toHaveLength(0);
    expect(awx.calls).not.toContain("createTransfer");
  });

  it("the cash check names the rail and its fee", () => {
    const view = cashCheck({
      invoice: { id: null, invoiceNo: "X-1", payee: MANUFACTURER.name, iban: "", amount: "100.00", currency: "EUR", dueDate: "2026-12-01" },
      position: { currency: "EUR", balance: "1000.00", committed: "0.00", inFlight: "0.00", floor: "0.00" }, feeReserve: "2.69", rail: "bank_local", aloneLimit: null, today: "2026-11-30",
    });
    expect(view).toMatchObject({ fee_reserve: "2.69", need: "102.69", outcome: "pay" });
  });
});
