// One limit over every way of paying together (P19-003, src/policy/allRails.ts): bank payouts, card charges and what the
// agents pull on Alta count against one amount in 24 hours, in the same write that lets each through. Off until the CFO sets
// it. Refused: the payment that would go over it on whichever rail, two at once that only fit apart, a batch as a whole, and
// anything in a currency whose worth is not known. No network, test money.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { payApInvoice } from "../src/ap/pay.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { policyLoosens } from "../src/approve/client.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { executeAsOneAirwallexBatch } from "../src/executors/airwallexBatch.js";
import { executePaymentBatch } from "../src/executors/paymentBatch.js";
import { allRailsRefusal, allRailsSpent } from "../src/policy/allRails.js";
import { BANK_FILE_METHOD } from "../src/payouts/bankFile.js";
import { beginExecution, decide } from "../src/policy/approvals.js";
import { cardOf, ingestCardTransaction, openCardWindow, setupCards } from "../src/policy/cards.js";
import { releaseHold, reserveSpend, settleHold } from "../src/policy/holds.js";
import { loosens } from "../src/policy/loosens.js";
import { decideRemoteAuth } from "../src/policy/remoteAuth.js";
import { currentPolicy } from "../src/policy/rules.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { FakeIssuing } from "../src/redteam/issuing.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { withTestDefaults } from "./support/testDefaults.js";

const now = new Date();
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const bergtex = (no: string, net: string, vat: string, total: string) => EN.replace(/BTX-2026-21/g, no)
  .replace("Subtotal EUR 1,554.62", `Subtotal EUR ${net}`).replace("VAT 19% EUR 295.38", `VAT 19% EUR ${vat}`).replace("Total due EUR 1,850.00", `Total due EUR ${total}`);

let dir: string, db: DB, awx: FakeAirwallex, deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "all-rails-"));
  db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const limit = (v: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('limits.all_rails_day', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(v, now.toISOString());
const row = (id: string) => db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(id) as { status: string; terms_json: string; terms_sha256: string };
async function bill(n: number): Promise<string> {
  const [net, vat, total] = [["1,100.00", "209.00", "1,309.00"], ["1,480.00", "281.20", "1,761.20"], ["1,300.00", "247.00", "1,547.00"]][n]! as [string, string, string];
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(bergtex(`BTX-2026-4${n}`, net, vat, total)), filename: "invoice.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice.id;
}
const approve = (id: string) => decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: row(id).terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
async function signed(n: number): Promise<string> {
  setSetting(db, "treasury", "eur_floor", "1000.00"); setSetting(db, "treasury", "eur_obligations", "0.00");
  await payApInvoice(db, awx, await bill(n), now);
  const { proposal_id: id } = db.prepare("SELECT proposal_id FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment') ORDER BY rowid DESC LIMIT 1").get() as { proposal_id: string };
  approve(id);
  return id;
}
const pay = (id: string) => executeInvoicePayment(db, awx, awx, id, () => now);
const sent = () => (db.prepare("SELECT COUNT(*) AS n FROM transfers WHERE status NOT IN ('CANCELLED', 'FAILED')").get() as { n: number }).n;
const pull = (cents: number, ref: string) => reserveSpend(db, { agent: "sourcing", rail: "metal", cents, ref, payee: "supplier", now });

describe("the limit over every way of paying together", () => {
  it("is off until the CFO sets it; set or lower holds at once, higher or off is the CFO's to sign, and the phone's copy says the same", async () => {
    expect(allRailsRefusal(db, { rail: "bank", amount: "9999999.00", currency: "EUR" }, now)).toBeNull();
    expect(currentPolicy(db).some((r) => r.key === "limits.all_rails_day")).toBe(false);
    await pay(await signed(0));
    expect(sent()).toBe(1);
    for (const [from, to, want] of [["", "5000.00", false], ["5000.00", "4000.00", false], ["4000.00", "5000.00", true], ["4000.00", "", true]] as const) {
      expect(loosens({ key: "limits.all_rails_day", from, to }), `${from} to ${to}`).toBe(want);
      expect(policyLoosens({ key: "limits.all_rails_day", from, to })).toBe(want);
    }
    limit("5000.00");
    expect(currentPolicy(db).find((r) => r.key === "limits.all_rails_day")).toMatchObject({ value: "5000.00" });
    // Lower than what left already: from this moment nothing more leaves.
    limit("1000.00");
    expect(pull(100, "p-low")).toMatch(/^all_rails_day: /);
  });

  it("a payout, a pull and a charge fill one amount: each within its own limits, the one that goes over it is refused on whichever rail", async () => {
    limit("1313.00");
    await pay(await signed(0));
    expect(allRailsSpent(db, now)).toMatchObject({ bank: 1_309_00, metal: 0, card: 0, unknown: null });
    // Alta: two pulls of 1.50 fit, a third does not, and the refused one leaves no trace in the count.
    expect(pull(1_50, "p-1")).toBeNull();
    settleHold(db, "p-1", now);
    expect(pull(1_50, "p-2")).toBeNull();
    expect(pull(1_50, "p-3")).toMatch(/^all_rails_day: with this EUR 1313\.50 would leave/);
    expect(allRailsSpent(db, now).metal).toBe(3_00);
    // A card: the ask is declined with the reason, though its window expects it.
    const issuing = new FakeIssuing();
    issuing.clock = () => now.getTime();
    await setupCards(db, issuing, now);
    const card = cardOf(db, "sourcing")!.card_id;
    const ask = (id: string, amount: number) => ({ transaction_id: id, card_id: card, transaction_amount: -amount, transaction_currency: "EUR", transaction_type: "AUTHORIZATION", merchant: { name: "Packwise" } });
    await openCardWindow(db, issuing, "sourcing", { amountCents: 19_00, merchant: "Packwise", why: "test" }, now);
    expect(decideRemoteAuth(db, ask("tx-1", 19), now)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/^all_rails_day: /) });
    // A pull that did not happen frees its amount.
    releaseHold(db, "p-2", "never sent", now);
    limit("1335.00");
    expect(decideRemoteAuth(db, ask("tx-1", 19), now)).toMatchObject({ decision: "APPROVED" });
    // The charge itself then counts, once.
    ingestCardTransaction(db, { transactionId: "tx-1", cardId: card, amountCents: 19_00, currency: "EUR", status: "APPROVED", approved: true, failureReason: null, merchant: "Packwise", mcc: "5734", type: "AUTHORIZATION", occurredAt: now.toISOString() } as never, "webhook", now);
    expect(allRailsSpent(db, now).card).toBe(19_00);
    // And the bank: a signed bill waits, nothing is sent.
    const next = await signed(1);
    await expect(pay(next)).rejects.toThrow(/all_rails_day/);
    expect(sent()).toBe(1);
    expect(awx.transfers.filter((t) => (t as { requestId?: string }).requestId === (JSON.parse(row(next).terms_json) as { transfer_request_id: string }).transfer_request_id)).toEqual([]);
    // A day later the same money may leave again.
    expect(allRailsRefusal(db, { rail: "bank", amount: "1335.00", currency: "EUR" }, new Date(now.getTime() + 25 * 3_600_000))).toBeNull();
  });

  it("the guard refuses it before the payment begins; a limit lowered after it began holds before the send", async () => {
    const a = await signed(0);
    limit("1000.00");
    expect(() => beginExecution(db, a)).toThrow(/all_rails_day/);
    expect(row(a).status).toBe("APPROVED");
    limit("2000.00");
    let lowered = false;
    const rail = new Proxy(awx, { get: (o, k) => { const v = Reflect.get(o, k) as unknown; return typeof v !== "function" ? v : (...x: unknown[]) => { if (row(a).status === "EXECUTING") { limit("1000.00"); lowered = true; } return (v as (...y: unknown[]) => unknown).apply(o, x); }; } });
    const before = awx.transfers.length;
    await expect(executeInvoicePayment(db, rail, rail, a, () => now)).rejects.toThrow(/all_rails_day/);
    expect(lowered).toBe(true);
    expect(awx.transfers).toHaveLength(before);
  });

  it("two payments at the same moment that only fit apart: one is sent", async () => {
    const a = await signed(0), b = await signed(1);
    limit("2000.00");
    const r = await Promise.allSettled([pay(a), pay(b)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(String((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/all_rails_day/);
    expect(sent()).toBe(1);
  });

  it("a payout with no answer counts however old it is; one that failed does not", () => {
    db.pragma("foreign_keys = OFF");
    const put = (id: string, status: string) => db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, '900.00', 'EUR', 'SWIFT', '0', ?, 'x', '2026-01-01T00:00:00.000Z')").run(id, id, status);
    put("no-answer", "SUBMITTING"); put("failed", "FAILED"); put("closed", "CANCELLED"); put("long-paid", "PAID");
    expect(allRailsSpent(db, now).bank).toBe(900_00);
  });

  it("a file for the company's own bank is not counted, made or being made: Purser sends nothing there, and no row of it ever becomes paid", () => {
    db.pragma("foreign_keys = OFF");
    for (const status of ["SUBMITTING", "FILED"]) db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, '900.00', 'EUR', ?, '0.00', ?, 'x', '2026-01-01T00:00:00.000Z')").run(status, status, BANK_FILE_METHOD, status);
    expect(allRailsSpent(db, now).bank).toBe(0);
    limit("100.00");
    expect(allRailsRefusal(db, { rail: "bank", amount: "50.00", currency: "EUR" }, now)).toBeNull();
  });

  it("a currency whose worth is not known counts as too much, also when it left before the limit was set; a dollar counts as a euro", () => {
    limit("1000000.00");
    expect(allRailsRefusal(db, { rail: "bank", amount: "1.00", currency: "GBP" }, now)).toMatch(/GBP is worth is not known/);
    expect(allRailsRefusal(db, { rail: "bank", amount: "999999.00", currency: "USD" }, now)).toBeNull();
    expect(allRailsRefusal(db, { rail: "bank", amount: 5 as never, currency: "EUR" }, now)).toMatch(/not known/);
    db.pragma("foreign_keys = OFF");
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('g', 'g', '1.00', 'GBP', 'LOCAL', '0', 'PAID', 'x', ?)").run(now.toISOString());
    expect(allRailsRefusal(db, { rail: "bank", amount: "1.00", currency: "EUR" }, now)).toMatch(/a payment in GBP left/);
    // A value nobody can read is no money at all, never no limit.
    limit("plenty");
    expect(allRailsRefusal(db, { rail: "metal", amount: "0.01", currency: "USDZ" }, now)).toMatch(/all_rails_day/);
  });

  it("a signed batch that does not fit as a whole: nothing of it reaches the bank, as one batch or line by line above what is left", async () => {
    setSetting(db, "treasury", "eur_floor", "1000.00"); setSetting(db, "treasury", "eur_obligations", "0.00");
    const file = async () => { const out = await payApInvoices(db, awx, [await bill(0), await bill(1)] as never, now); approve(out.batch!.proposal_id); return out.batch!.proposal_id; };
    const id = await file(), batches = new FakeBatchTransfers();
    limit("2000.00");
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" } })).rejects.toThrow(/all_rails_day.*nothing is sent/);
    expect(batches.batches.size).toBe(0);
    expect(sent()).toBe(0);
    const r = await executePaymentBatch(db, id, async (line) => { await executeInvoicePayment(db, awx, awx, line, () => now); }, now).catch((e: Error) => e);
    expect(r).toBeDefined();
    expect(allRailsSpent(db, now).bank).toBeLessThanOrEqual(2_000_00);
  });
});
