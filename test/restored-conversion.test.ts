// A ledger put back to an earlier copy knows a payment went to the bank, not how it ended (src/payouts/sentBeforeRestore.ts).
// When a later payment of the same bill was made after that copy, the money of the old one is not exchanged first and
// refused after: the bank's later payment is found before any exchange (src/executors, both payment kinds).
import { afterEach, describe, expect, it } from "vitest";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { replacementRequestId } from "../src/executors/replaceFailed.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import type { DB } from "../src/db/open.js";
import { keepSent, paymentsWithoutPayout } from "../src/payouts/sentBeforeRestore.js";
import type { FakeAirwallex } from "../src/redteam/airwallex.js";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { openDb } from "../src/db/open.js";
import { decide } from "../src/policy/approvals.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { FakeAirwallex as Bank } from "../src/redteam/airwallex.js";
import { setSetting } from "../src/world/settings.js";
import { UK } from "./fakes/fxInvoices.js";
import { supplierWorld } from "./support/supplierWorld.js";
import { readFileSync } from "node:fs";

const FAST = { delaysMs: [], sleep: async () => {} };
const TEXT = readFileSync(new URL("../fixtures/stockline-licence-SLL-2026-11.txt", import.meta.url), "utf8");
const done: (() => void)[] = [];
afterEach(() => { for (const f of done.splice(0)) f(); });

interface Case { db: DB; awx: FakeAirwallex; id: string; rid: string; run(): Promise<unknown> }
/** A payment that sells dollars for its euros, signed and not run: as the ledger stands after a restore. */
async function invoice(): Promise<Case> {
  const awx = new Bank(), db = permitTypedApprovals(openDb(":memory:"));
  await seedTreasury(db, awx, awx);
  setSetting(db, "human", "eur_obligations", "0.00");
  awx.bal.EUR.availableCents = 2_500_000;
  const p = await proposeInvoicePayment(db, awx, parseInvoiceFallback(TEXT), TEXT);
  if (p.kind !== "proposed") throw new Error(p.reason);
  expect(p.terms.conversion).toBeTruthy();
  const id = p.proposal.proposal_id;
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.proposal.terms_sha256.slice(0, 8), approver: "max", method: "cli" });
  return { db, awx, id, rid: p.terms.transfer_request_id, run: () => executeInvoicePayment(db, awx, awx, id, undefined, FAST) };
}
async function supplier(): Promise<Case> {
  const w = await supplierWorld();
  done.push(w.done);
  const p = await w.approvedPayment(UK, "uk.pdf", () => { w.awx.bal.GBP = { availableCents: 0, pendingCents: 0, reservedCents: 0 }; });
  expect(p.terms.conversion).toBeTruthy();
  return { db: w.db, awx: w.awx, id: p.proposalId, rid: p.terms.transfer_request_id, run: () => executeSupplierPayment(w.db, w.awx, w.awx, p.proposalId) };
}
/** What the engine does when it opens on the older copy: the host's record says this payment went out. */
const opened = (c: Case) => { expect(keepSent(c.db, paymentsWithoutPayout(c.db), new Date())).toEqual([c.id]); };
const exchanges = (c: Case) => { const sent: string[] = []; for (const k of ["createConversion", "createConversionAny"] as const) { const was = c.awx[k].bind(c.awx) as (a: never) => Promise<never>; (c.awx as unknown as Record<string, unknown>)[k] = (a: { requestId: string }) => { sent.push(a.requestId); return was(a as never); }; } return sent; };

describe.each([["an invoice payment", invoice], ["a supplier payment", supplier]] as const)("%s with an exchange, restored to before it was sent", (_kind, make) => {
  it("its bill was paid by a later attempt: refused before the exchange, and nothing is sent", async () => {
    const c = await make(), sent = exchanges(c);
    opened(c);
    const later = replacementRequestId(c.rid);
    c.awx.findTransferByRequestIdStrict = async (id: string) => (id === later ? { id: "tr_later", requestId: later, status: "PAID" } as never : undefined);
    await expect(c.run()).rejects.toThrow(/already holds a later attempt of this bill/);
    expect(sent).toEqual([]);
    expect(c.awx.conversions).toEqual([]);
    expect(c.awx.transfers).toEqual([]);
    expect(c.db.prepare("SELECT COUNT(*) AS n FROM money_steps").get()).toEqual({ n: 0 });
  });

  it("the bank cannot be asked: nothing is exchanged", async () => {
    const c = await make(), sent = exchanges(c);
    opened(c);
    c.awx.findTransferByRequestIdStrict = async () => { throw new Error("the list was not filtered"); };
    await expect(c.run()).rejects.toThrow(/not filtered/);
    expect(sent).toEqual([]);
  });

  it("this very payment was made: its exchange and its payout are found at the bank and taken over, none is made again", async () => {
    const c = await make(), copy = c.db.serialize();
    await c.run();
    expect([c.awx.conversions.length, c.awx.transfers.length]).toEqual([1, 1]);
    const { default: Database } = await import("better-sqlite3");
    const back = { ...c, db: permitTypedApprovals(new Database(copy) as unknown as DB) }, sent = exchanges(back);
    opened(back);
    const out = await (make === invoice ? executeInvoicePayment(back.db, back.awx, back.awx, back.id, undefined, FAST) : executeSupplierPayment(back.db, back.awx, back.awx, back.id));
    expect(out).toBeTruthy();
    expect(sent).toEqual([]);
    expect([c.awx.conversions.length, c.awx.transfers.length]).toEqual([1, 1]);
    expect(back.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(back.id)).toEqual({ status: "EXECUTED" });
  });
});
