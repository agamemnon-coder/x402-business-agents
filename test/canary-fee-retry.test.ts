// The canary tripwire after a fee-retry wait (src/executors/invoicePayment.ts createWithFeeRetry; second money-path
// review, item 3). A create Airwallex refused with a fee code is tried again after a wait under the same request id; after
// each wait the holds are asked again, and now the canary too (canaryHoldWords): a payee whose account turned out to be a
// canary meanwhile gets no further attempt. The same retry with no canary pays once. Offline, on the Airwallex stand-in.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury, type InvoicePaymentTerms } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexError } from "../src/airwallex/client.js";
import { CANARY_ACCOUNTS } from "../src/config/canaries.js";
import { openDb } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { decide } from "../src/policy/approvals.js";
import { FakeAirwallex } from "./fakes/airwallex.js";

const bill = (no: string) => readFileSync(new URL(`../fixtures/bergtex-invoice-${no}.txt`, import.meta.url), "utf8");
const sha = (s: string) => createHash("sha256").update(s.replace(/\s+/g, "").toUpperCase()).digest("hex");

async function approvedWithFeeRefusal() {
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(bill("BTX-2026-11")), bill("BTX-2026-11"));
  if (out.kind !== "proposed") throw new Error(out.reason);
  decide(db, { proposalId: out.proposal.proposal_id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "test", method: "cli" });
  const create = awx.createTransfer.bind(awx);
  let creates = 0;
  awx.createTransfer = async (t) => { creates++; if (creates === 1) throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create"); return create(t); };
  return { db, awx, id: out.proposal.proposal_id, terms: out.terms as InvoicePaymentTerms, creates: () => creates };
}

describe("a fee retry after its wait", () => {
  it("the payee's account turned out to be a canary during the wait: no further attempt, the stop recorded with the canary", async () => {
    const w = await approvedWithFeeRefusal();
    const canary = CANARY_ACCOUNTS.find((c) => c.id === "canary-de-1")!;
    const sleep = async () => { w.db.prepare("UPDATE beneficiaries SET iban_sha256 = ? WHERE beneficiary_id = ?").run(sha(canary.value), w.terms.beneficiary_id); };
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), { delaysMs: [1], sleep })).rejects.toThrow(/fee_unknown/);
    expect(w.creates()).toBe(1);
    expect(w.awx.transfers).toHaveLength(0);
    const stopped = JSON.parse((w.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'transfer.retry_stopped'").get() as { payload_json: string }).payload_json) as { reason: string };
    expect(stopped.reason).toMatch(/^canary_tripped/);
    expect(stopped.reason).not.toContain(canary.value);
  });

  it("with no canary, the retry pays once", async () => {
    const w = await approvedWithFeeRefusal();
    await executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), { delaysMs: [1], sleep: async () => {} });
    expect(w.creates()).toBe(2);
    expect(w.awx.transfers).toHaveLength(1);
  });
});
