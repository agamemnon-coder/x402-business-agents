// A ledger put back to an earlier copy knows a payment went to the bank, not how it ended (src/payouts/sentBeforeRestore.ts).
// When a later payment of the same bill was made after that copy, the money of the old one is not exchanged first and
// refused after: the bank's later payment is found before any exchange (src/executors, both payment kinds).
import { afterEach, describe, expect, it } from "vitest";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { replacementRequestId } from "../src/executors/replaceFailed.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import type { DB } from "../src/db/open.js";
import { openExceptions } from "../src/finance/exceptions.js";
import { keepSent, paymentsWithoutPayout } from "../src/payouts/sentBeforeRestore.js";
import type { FakeAirwallex } from "../src/redteam/airwallex.js";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { openDb } from "../src/db/open.js";
import { decide } from "../src/policy/approvals.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { FakeAirwallex as Bank } from "../src/redteam/airwallex.js";
import { setSetting } from "../src/world/settings.js";
import { NL } from "./fakes/apInvoices.js";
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

// A host that keeps no record of what was sent (the runner on a company's own machine): put back to an earlier copy, the ledger says nothing. The
// payment's own request id is looked up once before its first send. The stand-in takes every create, also of an id it had: what does not send is Purser.
const plain = async (): Promise<Case> => { const c = await invoice(); c.db.close();
  const awx = new Bank(), db = permitTypedApprovals(openDb(":memory:")); await seedTreasury(db, awx, awx); setSetting(db, "human", "eur_obligations", "0.00"); setSetting(db, "treasury", "eur_floor", "1000.00");
  const p = await proposeInvoicePayment(db, awx, parseInvoiceFallback(TEXT), TEXT); if (p.kind !== "proposed") throw new Error(p.reason); expect(p.terms.conversion).toBeFalsy();
  const id = p.proposal.proposal_id; decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.proposal.terms_sha256.slice(0, 8), approver: "max", method: "cli" });
  return { db, awx, id, rid: p.terms.transfer_request_id, run: () => executeInvoicePayment(db, awx, awx, id, undefined, FAST) }; };
const local = async (): Promise<Case> => { const w = await supplierWorld(); done.push(w.done); const p = await w.approvedPayment(NL, "nl.pdf"); expect(p.terms.conversion).toBeFalsy();
  return { db: w.db, awx: w.awx, id: p.proposalId, rid: p.terms.transfer_request_id, run: () => executeSupplierPayment(w.db, w.awx, w.awx, p.proposalId) }; };

describe.each([["an invoice payment", plain, false], ["an invoice payment with an exchange", invoice, true], ["a supplier payment", local, false], ["a supplier payment with an exchange", supplier, true]] as const)("%s, on a host that keeps no record of what was sent", (kind, make, exchange) => {
  const over = (c: Case, db: DB) => () => (kind.startsWith("an invoice") ? executeInvoicePayment(db, c.awx, c.awx, c.id, undefined, FAST) : executeSupplierPayment(db, c.awx, c.awx, c.id));
  /** Sent once, and then the ledger as it was before that. What is looked up and sent from there on. */
  const restored = async () => {
    const c = await make(), copy = c.db.serialize(); await c.run(); expect(c.awx.transfers.map((t) => t.status)).toEqual(["PAID"]);
    const { default: Database } = await import("better-sqlite3"), db = permitTypedApprovals(new Database(copy) as unknown as DB), sent: string[] = [], asked: string[] = [], exchanged = exchanges({ ...c, db });
    for (const k of ["createTransfer", "createPayoutTransfer"] as const) { const was = c.awx[k].bind(c.awx) as (a: never) => Promise<never>; (c.awx as unknown as Record<string, unknown>)[k] = async (a: { requestId: string }) => { sent.push(a.requestId); for (const t of c.awx.transfers) if (t.requestId === a.requestId) t.requestId += " "; return was(a as never); }; }
    const find = c.awx.findTransferByRequestIdStrict.bind(c.awx); c.awx.findTransferByRequestIdStrict = async (id) => { asked.push(id); return find(id); };
    return { c, db, sent, asked, exchanged, run: over(c, db), row: () => db.prepare("SELECT status, transfer_id FROM transfers WHERE request_id = ?").get(c.rid), status: () => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(c.id) as { status: string }).status, held: () => (db.prepare("SELECT COUNT(*) AS n FROM payout_reservations WHERE status = 'HELD'").get() as { n: number }).n };
  };

  it("exactly this payout is at the bank: adopted after one look-up, nothing is sent", async () => {
    const r = await restored(); await r.run();
    expect([r.sent, r.exchanged, r.asked.filter((id) => id === r.c.rid).length, r.c.awx.transfers.length, r.status(), openExceptions(r.db)]).toEqual([[], [], 1, 1, "EXECUTED", []]); expect(r.row()).toEqual({ status: "PAID", transfer_id: r.c.awx.transfers[0]!.id });
  });

  it.each([["another amount", { amountCents: 1 }], ["another payee", { beneficiaryId: "ben-other" }], ["one that failed", { status: "FAILED" }], ["one that was cancelled", { status: "CANCELLED" }]])("%s is there under its id: nothing is sent, now or on a second run, and a person looks", async (_, change) => {
    const r = await restored(); Object.assign(r.c.awx.transfers[0]!, change);
    await expect(r.run()).rejects.toThrow(/nothing is sent/); expect([r.sent, r.exchanged, r.status()]).toEqual([[], [], "FAILED"]);
    expect(r.row()).toEqual({ status: "SUBMITTING", transfer_id: null }); expect(r.held()).toBe(0);
    if (!("status" in change)) { await expect(r.run()).rejects.toThrow(/nothing is sent/); expect(r.sent).toEqual([]); }
  });

  // The older copy planned the bill anew, with an exchange of its own: the one that went with the money has another id.
  if (exchange) it("its own exchange is not at the bank: exactly this payout is adopted and nothing is exchanged for it; anything else stops before the exchange", async () => {
    const r = await restored(); r.c.awx.conversions.length = 0; await r.run();
    expect([r.sent, r.exchanged, r.status(), r.held()]).toEqual([[], [], "EXECUTED", 0]); expect(r.row()).toEqual({ status: "PAID", transfer_id: r.c.awx.transfers[0]!.id });
    // That the exchange is in no book here is an open difference for a person, once.
    expect(openExceptions(r.db).map((x) => [x.area, x.ref, x.ledger])).toEqual([["airwallex ledger", r.c.awx.transfers[0]!.id, `${r.c.id}: its payout was taken over, and no exchange for it is in the books`]]);
    const o = await restored(); o.c.awx.conversions.length = 0; Object.assign(o.c.awx.transfers[0]!, { amountCents: 1 }); await expect(o.run()).rejects.toThrow(/nothing is converted or sent/);
    expect([o.sent, o.exchanged, o.row(), o.held()]).toEqual([[], [], undefined, 0]); expect(o.db.prepare("SELECT json_extract(payload_json, '$.later') AS l FROM audit_log WHERE event = 'transfer.ledger_behind'").all()).toEqual([{ l: o.c.rid }]);
  });

  it("the bank does not say: nothing is begun, and inside its time the same payment goes once it does", async () => {
    const c = await make(), find = c.awx.findTransferByRequestIdStrict.bind(c.awx);
    c.awx.findTransferByRequestIdStrict = async (id) => { if (id === c.rid) throw new Error("the list was not filtered"); return find(id); };
    await expect(c.run()).rejects.toThrow(/not filtered/); expect([c.awx.transfers, c.awx.conversions, c.db.prepare("SELECT COUNT(*) AS n FROM transfers").get(), c.db.prepare("SELECT COUNT(*) AS n FROM money_steps").get()]).toEqual([[], [], { n: 0 }, { n: 0 }]);
    c.awx.findTransferByRequestIdStrict = find; await c.run(); expect([c.awx.transfers.length, c.awx.conversions.length]).toEqual([1, exchange ? 1 : 0]);
  });

  it("where the host keeps that record, no more is asked than before: the bill's next attempts, and nothing of its own id", async () => {
    const asks = async (host: boolean) => { const c = await make(), calls: string[] = [], rail = new Proxy(c.awx, { get: (t, k) => { if (k === "outside") return host ? {} : undefined; const f = (t as unknown as Record<string | symbol, unknown>)[k]; return typeof f === "function" ? (...a: unknown[]) => { calls.push(k === "findTransferByRequestIdStrict" && a[0] === c.rid ? "its own id" : String(k)); return (f as (...x: unknown[]) => unknown).apply(t, a); } : f; } }) as never;
      await (kind.startsWith("an invoice") ? executeInvoicePayment(c.db, rail, c.awx, c.id, undefined, FAST) : executeSupplierPayment(c.db, rail, c.awx, c.id)); expect(c.awx.transfers).toHaveLength(1); return calls; };
    const cloud = await asks(true), runner = await asks(false);
    expect([cloud.filter((k) => k === "findTransferByRequestIdStrict").length, cloud.includes("its own id")]).toEqual([3, false]);
    expect(runner.filter((k) => k !== "its own id"), "the one look-up is all that the runner does more").toEqual(cloud); expect(runner.length - cloud.length).toBe(1);
  });
});
