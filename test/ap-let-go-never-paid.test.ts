// An invoice that was let go is never paid by "try again" (joined review of 22 Dec 2026, findings 18 and 19). A payment
// that failed leaves its CFO signature behind until it expires. Refusals first: an invoice a person then rejects, or
// that turns out to have a copy under another supplier's name, is paid nothing on that old signature; a payout the bank
// already has is still looked up and adopted, exactly once, never sent again and never cancelled blind. The fake bank,
// test money, no network.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { ingestDocument, releaseCloneMatch, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, rejectApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment, type FeeRetry } from "../src/executors/invoicePayment.js";
import { closeUnsent } from "../src/finance/closeUnsent.js";
import { decide } from "../src/policy/approvals.js";
import { openCloneHolds } from "../src/policy/cloneHold.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const noRetry: FeeRetry = { delaysMs: [], sleep: async () => {} };
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
/** Bergtex's invoice again under another company's name and account, its number and total kept. */
const COPY = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");
const PERSON = { person: "a person", stepUp: () => {} };

let dir: string, db: DB, deps: InboxDeps, awx: FakeAirwallex;
const now = new Date();
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-let-go-"));
  db = permitTypedApprovals(openDb(":memory:"));
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const add = async (text: string, name: string) => {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: name, source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice.id;
};
/** An invoice filed for payment and signed. */
async function signed(): Promise<{ inv: string; id: string; rid: string }> {
  const inv = await add(EN, "bergtex.pdf");
  const out = await payApInvoice(db, awx, inv, now);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const id = out.proposal.proposal_id;
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
  return { inv, id, rid: (out.terms as { transfer_request_id: string }).transfer_request_id };
}
const lost = (path: string) => new AirwallexAmbiguous(path, new Error("socket hang up"));
const pay = (id: string) => executeInvoicePayment(db, awx, awx, id, () => now, noRetry);
const tryAgain = (id: string) => pay(id).then(() => null, (e: Error) => e.message);
const status = (id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const row = (rid: string) => db.prepare("SELECT status, transfer_id FROM transfers WHERE request_id = ?").get(rid) as { status: string; transfer_id: string | null } | undefined;
const events = (e: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(e) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

/** The bank does not answer the look-up before the first send: FAILED with nothing written, nothing sent. */
async function failBeforeTheRow(id: string, rid: string): Promise<void> {
  const real = awx.findTransferByRequestIdStrict.bind(awx);
  awx.findTransferByRequestIdStrict = async () => { throw lost("/transfers"); };
  await expect(pay(id)).rejects.toThrow(AirwallexAmbiguous);
  awx.findTransferByRequestIdStrict = real;
  expect(status(id)).toBe("FAILED");
  expect(row(rid)).toBeUndefined();
}

/** The create's answer is lost, and the look-ups after it: FAILED with its row SUBMITTING. `reached`: the bank has it. */
async function failAtTheCreate(id: string, rid: string, reached: boolean): Promise<void> {
  const create = awx.createTransfer.bind(awx), loose = awx.findTransferByRequestId.bind(awx), strict = awx.findTransferByRequestIdStrict.bind(awx);
  let asked = false;
  awx.createTransfer = async (t) => { if (reached && !asked) await create(t); asked = true; throw lost("/transfers/create"); };
  awx.findTransferByRequestId = async (r) => { if (asked) throw lost("/transfers"); return loose(r); };
  awx.findTransferByRequestIdStrict = async (r) => { if (asked) throw lost("/transfers"); return strict(r); };
  await expect(pay(id)).rejects.toThrow(AirwallexAmbiguous);
  awx.createTransfer = create; awx.findTransferByRequestId = loose; awx.findTransferByRequestIdStrict = strict;
  expect(status(id)).toBe("FAILED");
  expect(row(rid)).toEqual({ status: "SUBMITTING", transfer_id: null });
  expect(awx.transfers).toHaveLength(reached ? 1 : 0);
}

describe("a payment that failed before anything was written, and its invoice let go since (finding 18)", () => {
  it("rejected by a person: trying the old payment again sends nothing", async () => {
    const { inv, id, rid } = await signed();
    await failBeforeTheRow(id, rid);
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, inv)!.status).toBe("ready");
    await rejectApInvoice(db, inv, "a forged invoice", {}, now);
    expect(await tryAgain(id)).not.toBeNull();
    expect(awx.transfers).toHaveLength(0);
    expect(apInvoice(db, inv)!.status).toBe("rejected");
    // Closed when the invoice was given back, so the old signature has nothing left to run.
    expect(status(id)).toBe("NEEDS_REAPPROVAL");
  });

  it("a copy from another supplier arrives: trying the old payment again sends nothing, before the next sync too", async () => {
    const { inv, id, rid } = await signed();
    await failBeforeTheRow(id, rid);
    await add(COPY, "weber.pdf");
    expect(await tryAgain(id)).toMatch(/held as a possible invoice clone/);
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, inv)!.status).toBe("needs_review");
    expect(await tryAgain(id)).not.toBeNull();
    expect(awx.transfers).toHaveLength(0);
  });

  it("the same when the copy arrives after the invoice was given back", async () => {
    const { inv, id, rid } = await signed();
    await failBeforeTheRow(id, rid);
    await syncPayments(db, { now: () => now });
    await add(COPY, "weber.pdf");
    expect(apInvoice(db, inv)!.status).toBe("needs_review");
    expect(await tryAgain(id)).not.toBeNull();
    expect(awx.transfers).toHaveLength(0);
  });

  it("the execution guard asks the invoice itself: a signature left behind on a rejected or given back invoice runs nothing", async () => {
    const { inv, id, rid } = await signed();
    await failBeforeTheRow(id, rid);
    // As a ledger from before this rule left it: the invoice let go, its failed payment still open.
    setStatus(db, inv, "ready", "system", { proposal_id: null, reason: "given back" }, now);
    expect(await tryAgain(id)).toMatch(/no longer waits for this payment/);
    setStatus(db, inv, "rejected", "human", { reason: "a forged invoice" }, now);
    expect(await tryAgain(id)).toMatch(/was rejected/);
    expect(awx.transfers).toHaveLength(0);
  });

  it("given back, the invoice is filed again, signed again and paid once", async () => {
    const { inv, id, rid } = await signed();
    await failBeforeTheRow(id, rid);
    await syncPayments(db, { now: () => now });
    const again = await payApInvoice(db, awx, inv, now);
    if (again.kind !== "proposed") throw new Error(again.reason);
    decide(db, { proposalId: again.proposal.proposal_id, decision: "APPROVED", typedPrefix: again.proposal.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
    await pay(again.proposal.proposal_id);
    expect(await tryAgain(id)).not.toBeNull();
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, inv)!.status).toBe("paid");
    expect(awx.transfers).toHaveLength(1);
  });

  it("its conversion's answer was lost: the invoice waits for that payment while it can be tried again, and is given back once the bank has answered", async () => {
    const { inv, id, rid } = await signed();
    const create = awx.createConversion.bind(awx);
    awx.createConversion = async (c) => { await create(c); throw lost("/conversions/create"); };
    await expect(pay(id)).rejects.toThrow(AirwallexAmbiguous);
    awx.createConversion = create;
    expect(status(id)).toBe("FAILED");
    expect(row(rid)).toBeUndefined();
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, inv)!.status).toBe("waiting_cfo");
    expect(status(id)).toBe("FAILED");
    // Never tried again: its time being over is no answer (src/policy/conversions.ts); once the bank gives one it is
    // closed, and the invoice is not left waiting for good.
    const later = new Date(now.getTime() + 24 * 3600_000);
    await syncPayments(db, { now: () => later });
    expect([apInvoice(db, inv)!.status, status(id)]).toEqual(["waiting_cfo", "FAILED"]);
    await syncPayments(db, { now: () => later, rail: awx });
    expect(apInvoice(db, inv)!.status).toBe("ready");
    expect(status(id)).toBe("NEEDS_REAPPROVAL");
  });
});

describe("a payment whose send got no answer, and a copy of its invoice arrives (finding 19)", () => {
  it("nothing at the bank: trying again sends nothing, and the payout stays open for a look-up", async () => {
    const { inv, id, rid } = await signed();
    await failAtTheCreate(id, rid, false);
    const copy = await add(COPY, "weber.pdf");
    expect(openCloneHolds(db, inv)).toMatchObject([{ other_invoice_id: copy, proposal_id: id }]);
    expect(await tryAgain(id)).toMatch(/held as a possible invoice clone/);
    expect(awx.transfers).toHaveLength(0);
    expect(row(rid)).toEqual({ status: "SUBMITTING", transfer_id: null });
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, inv)!.status).toBe("waiting_cfo");
  });

  it("the bank has it: looked up and adopted once, never sent again", async () => {
    const { inv, id, rid } = await signed();
    await failAtTheCreate(id, rid, true);
    await add(COPY, "weber.pdf");
    await pay(id);
    expect(awx.transfers).toHaveLength(1);
    expect(row(rid)).toMatchObject({ transfer_id: awx.transfers[0]!.id });
    expect(events("clone.lookup_only")).toMatchObject([{ where: "before execution" }]);
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, inv)!.status).toBe("paid");
  });

  it("the open payout closed later as never sent: the invoice goes to a person, not back to ready", async () => {
    const { inv, id, rid } = await signed();
    await failAtTheCreate(id, rid, false);
    await add(COPY, "weber.pdf");
    const later = new Date(now.getTime() + 24 * 3600_000);
    const closed = await closeUnsent(db, rid, async () => undefined, { now: () => later });
    expect(closed).toMatchObject({ closed: true });
    await syncPayments(db, { now: () => later });
    expect(apInvoice(db, inv)!.status).toBe("needs_review");
    await expect(payApInvoice(db, awx, inv, later)).rejects.toThrow();
  });

  it("the copy arrives while the payment runs: the hold stops the send that had not left yet", async () => {
    const { inv, id, rid } = await signed();
    const real = awx.findTransferByRequestIdStrict.bind(awx);
    awx.findTransferByRequestIdStrict = async (r) => { awx.findTransferByRequestIdStrict = real; await add(COPY, "weber.pdf"); return real(r); };
    await expect(pay(id)).rejects.toThrow(/held as a possible invoice clone/);
    expect(awx.transfers).toHaveLength(0);
    expect(row(rid)).toBeUndefined();
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, inv)!.status).toBe("needs_review");
  });

  it("a person released the pair: the same payment is tried again and pays once", async () => {
    const { inv, id, rid } = await signed();
    await failAtTheCreate(id, rid, false);
    const copy = await add(COPY, "weber.pdf");
    await releaseCloneMatch(db, deps, copy, inv, { by: "a person", note: "called both suppliers on the numbers on file", actor: "human" });
    await pay(id);
    await syncPayments(db, { now: () => now });
    expect(awx.transfers).toHaveLength(1);
    expect(apInvoice(db, inv)!.status).toBe("paid");
  });

  it("the copy rejected, the genuine invoice's payment is tried again and pays once", async () => {
    const { inv, id, rid } = await signed();
    await failAtTheCreate(id, rid, false);
    const copy = await add(COPY, "weber.pdf");
    await rejectApInvoice(db, copy, "a copy under another name", {}, now, PERSON);
    await pay(id);
    await syncPayments(db, { now: () => now });
    expect(awx.transfers).toHaveLength(1);
    expect(apInvoice(db, inv)!.status).toBe("paid");
  });
});
