// A restart on an approval that does not stand (review of typed-approval, 22 December): what an earlier run may have
// sent is looked up and adopted, and nothing new is created at the bank. The approval is asked again right before every
// create (signerStopped, src/policy/signedApproval.ts): a transfer, a conversion, an Airwallex batch, its items and its
// submit. Three approvals that do not stand: a typed hash prefix from before 22 December, a passkey revoked since, and a
// row that says `passkey` with no signature behind it. In-memory stand-ins, no network, test money only.
import "./support/fixedDay.js";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeAsOneAirwallexBatch } from "../src/executors/airwallexBatch.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { replaceFailedPayout } from "../src/executors/replaceFailed.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { decide } from "../src/policy/approvals.js";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { UK } from "./fakes/fxInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { approveSigned } from "./support/signedApproval.js";
import { supplierWorld } from "./support/supplierWorld.js";

const now = new Date();
const ON = { AIRWALLEX_BATCH_TRANSFER: "on" };
const LICENCE = readFileSync("fixtures/stockline-licence-SLL-2026-11.txt", "utf8");
const BERGTEX = readFileSync("fixtures/bergtex-invoice-BTX-2026-11.txt", "utf8");
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const REFUSED = /only a passkey approves|no passkey signature is stored|revoked|not active|stored passkey signature/i;

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "resume-")); });
afterEach(() => { chaos.at = null; rmSync(dir, { recursive: true, force: true }); });

/** The ledger as a process that dies now leaves it: a new handle, on which no test permitted a typed approval. */
function imageOf(db: DB): DB {
  const ledger = new Database(db.serialize()) as unknown as DB;
  ledger.pragma("foreign_keys = ON");
  return ledger;
}
const one = <T>(db: DB, sql: string, ...a: unknown[]) => db.prepare(sql).get(...a) as T;
const statusOf = (db: DB, id: string) => one<{ status: string }>(db, "SELECT status FROM proposals WHERE proposal_id = ?", id).status;
const shaOf = (db: DB, id: string) => one<{ terms_sha256: string }>(db, "SELECT terms_sha256 FROM proposals WHERE proposal_id = ?", id).terms_sha256;
const typed = (db: DB, id: string) => {
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: shaOf(db, id).slice(0, 8), approver: "cfo", method: "cli" }, now);
};
const revoke = (db: DB) => { expect(db.prepare("UPDATE passkeys SET status = 'REVOKED'").run().changes).toBe(1); };

/** How it was approved, and what happened to that approval while the process was down. */
const STOPPED: Record<string, { open: () => DB; approve: (db: DB, id: string) => void; down: (db: DB) => void }> = {
  "a typed hash prefix": { open: () => permitTypedApprovals(openDb(":memory:")), approve: typed, down: () => {} },
  "a passkey revoked since": { open: () => openDb(":memory:"), approve: (db, id) => { approveSigned(db, id, now); }, down: revoke },
};

describe.each(Object.entries(STOPPED))("a batch begun as one Airwallex batch, approved by %s", (_name, how) => {
  let db: DB;
  let awx: FakeAirwallex;
  let batches: FakeBatchTransfers;
  beforeEach(async () => {
    db = how.open();
    awx = new FakeAirwallex();
    batches = new FakeBatchTransfers();
    await seedTreasury(db, awx, awx);
    setSetting(db, "treasury", "eur_floor", "1000.00");
    setSetting(db, "treasury", "eur_obligations", "0.00");
  });
  async function signed() {
    const ids: string[] = [];
    for (const text of [EN.replace(/BTX-2026-21/g, "BTX-2026-41").replace("1,554.62", "1,100.00").replace("295.38", "209.00").replace("1,850.00", "1,309.00"), EN.replace(/BTX-2026-21/g, "BTX-2026-42")]) {
      const got = await ingestDocument(db, { dir, reader: parserOnly, now: () => now }, { bytes: await pdfOf(text), filename: "invoice.pdf", source: "upload" });
      if (got.kind !== "invoice") throw new Error(got.kind);
      ids.push(got.invoice.id);
    }
    const id = (await payApInvoices(db, awx, ids, now)).batch!.proposal_id;
    how.approve(db, id);
    return id;
  }
  /** The process dies in `call`, before (or after) Airwallex has it; what is on disk then, and what happened since. */
  async function killedAt(id: string, call: "createBatch" | "submitBatch", after = false): Promise<DB> {
    const orig = batches[call].bind(batches) as (a: never) => Promise<never>;
    let image: DB | null = null;
    const find = batches.findBatchByRequestId.bind(batches);
    batches.findBatchByRequestId = async (r) => { if (image) throw new Error("killed"); return find(r); };
    (batches as unknown as Record<string, unknown>)[call] = async (a: never) => { image = imageOf(db); if (after) await orig(a); throw new Error("killed"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, id, { env: ON, now: () => now })).rejects.toThrow(/killed/);
    (batches as unknown as Record<string, unknown>)[call] = orig;
    batches.findBatchByRequestId = find;
    const ledger = image! as DB;
    expect(statusOf(ledger, id)).toBe("EXECUTING");
    how.down(ledger);
    batches.calls.length = 0;
    return ledger;
  }
  const resume = (ledger: DB) => resumeInterrupted(ledger, async (d, p) => {
    if (one<{ kind: string }>(d, "SELECT kind FROM proposals WHERE proposal_id = ?", p).kind !== "payment_batch") return;
    await executeAsOneAirwallexBatch(d, { batches, rail: awx }, p, { env: ON, now: () => now });
  }, now);
  const sent = () => batches.calls.filter((c) => /^(createBatch|addItems|submitBatch)$/.test(c));
  const recorded = (d: DB, id: string) => one<{ status: string }>(d, "SELECT status FROM awx_batches WHERE batch_id = ?", id).status;

  it("resumed at CREATING: looked up, and no batch is created", async () => {
    const id = await signed();
    const ledger = await killedAt(id, "createBatch");
    expect(recorded(ledger, id)).toBe("CREATING");
    expect((await resume(ledger)).find((r) => r.id === id)!.outcome).toMatch(REFUSED);
    expect(batches.calls).toContain("findBatchByRequestId");
    expect(sent()).toEqual([]);
    expect(batches.batches.size).toBe(0);
  });

  it("resumed at CREATING though Airwallex made the draft: nothing is added or submitted, and the draft is deleted", async () => {
    const id = await signed();
    const ledger = await killedAt(id, "createBatch", true);
    await resume(ledger);
    expect(sent()).toEqual([]);
    expect(batches.calls).toContain("deleteBatch");
    expect(recorded(ledger, id)).toBe("REFUSED");
  });

  it("resumed at DRAFTING: no item is added, nothing is submitted, the draft is deleted at Airwallex", async () => {
    const id = await signed();
    const ledger = await killedAt(id, "submitBatch");
    expect(recorded(ledger, id)).toBe("DRAFTING");
    await resume(ledger);
    expect(sent()).toEqual([]);
    expect([...batches.batches.values()].map((b) => b.batch.status)).toEqual(["CANCELLED"]);
    expect(recorded(ledger, id)).toBe("REFUSED");
    expect(statusOf(ledger, id)).toBe("NEEDS_REAPPROVAL");
    expect(ledger.prepare("SELECT DISTINCT status FROM transfers").all()).toEqual([{ status: "CANCELLED" }]);
  });

  it("submitted already, the answer lost: adopted as it is, never sent a second time", async () => {
    const id = await signed();
    const ledger = await killedAt(id, "submitBatch", true);
    await resume(ledger);
    expect(sent()).toEqual([]);
    expect(batches.calls).not.toContain("deleteBatch");
    expect(recorded(ledger, id)).toBe("IN_APPROVAL");
    expect(statusOf(ledger, id)).toBe("EXECUTED");
  });
});

it("control: a batch whose passkey still stands is carried on from DRAFTING and submitted once", async () => {
  const how = STOPPED["a passkey revoked since"]!;
  const db = how.open(), awx = new FakeAirwallex(), batches = new FakeBatchTransfers();
  await seedTreasury(db, awx, awx);
  setSetting(db, "treasury", "eur_floor", "1000.00");
  setSetting(db, "treasury", "eur_obligations", "0.00");
  const ids: string[] = [];
  for (const no of ["BTX-2026-41", "BTX-2026-42"]) {
    const got = await ingestDocument(db, { dir, reader: parserOnly, now: () => now }, { bytes: await pdfOf(EN.replace(/BTX-2026-21/g, no)), filename: "invoice.pdf", source: "upload" });
    if (got.kind !== "invoice") throw new Error(got.kind);
    ids.push(got.invoice.id);
  }
  const id = (await payApInvoices(db, awx, ids, now)).batch!.proposal_id;
  approveSigned(db, id, now);
  const submit = batches.submitBatch.bind(batches);
  let image: DB | null = null;
  batches.submitBatch = async () => { image = imageOf(db); throw new Error("killed"); };
  await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, id, { env: ON, now: () => now })).rejects.toThrow(/killed/);
  batches.submitBatch = submit;
  batches.calls.length = 0;
  await resumeInterrupted(image!, async (d, p) => { if (p === id) await executeAsOneAirwallexBatch(d, { batches, rail: awx }, p, { env: ON, now: () => now }); }, now);
  expect(batches.calls.filter((c) => c === "submitBatch")).toHaveLength(1);
  expect(statusOf(image!, id)).toBe("EXECUTED");
});

const creates = (awx: { calls: string[] }) => awx.calls.filter((c) => /^create(Conversion|ConversionAny|Transfer|PayoutTransfer)$/.test(c));
const pay = (awx: FakeAirwallex) => (d: DB, p: string) => executeInvoicePayment(d, awx, awx, p, () => now).then(() => undefined);

describe.each(Object.entries(STOPPED))("a payment with a conversion, approved by %s", (_name, how) => {
  it("invoice payment: killed before the conversion was made, a restart converts and pays nothing", async () => {
    const db = how.open(), awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(BERGTEX), BERGTEX, now);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const id = out.proposal.proposal_id;
    how.approve(db, id);
    let image: DB | null = null;
    chaos.at = (p) => { if (p === "conversion:before") { image = imageOf(db); throw new Error("killed"); } };
    await expect(pay(awx)(db, id)).rejects.toThrow(/killed/);
    chaos.at = null;
    const ledger = image! as DB;
    how.down(ledger);
    // A payout row under its own request id, so the resume is let through to look it up.
    const t = JSON.parse(one<{ terms_json: string }>(ledger, "SELECT terms_json FROM proposals WHERE proposal_id = ?", id).terms_json) as { transfer_request_id: string; invoice_no: string; amount: string };
    ledger.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, 'EUR', 'SWIFT', '0.00', 'SUBMITTING', ?, ?)").run(t.transfer_request_id, t.invoice_no, t.amount, shaOf(ledger, id), now.toISOString());
    awx.calls.length = 0;
    expect((await resumeInterrupted(ledger, pay(awx), now))[0]!.outcome).toMatch(REFUSED);
    expect(creates(awx)).toEqual([]);
  });
});

it("supplier payment: its conversion is not made on a typed approval a restart carries on", async () => {
  const w = await supplierWorld(now);
  try {
    const { proposalId, terms } = await w.approvedPayment(UK, "uk.pdf");
    expect(terms.conversion).toBeTruthy();
    let image: DB | null = null;
    chaos.at = (p) => { if (p === "conversion:before") { image = imageOf(w.db); throw new Error("killed"); } };
    const run = (d: DB, p: string) => executeSupplierPayment(d, w.awx, w.awx, p, () => now).then(() => undefined);
    await expect(run(w.db, proposalId)).rejects.toThrow(/killed/);
    chaos.at = null;
    const ledger = image! as DB;
    ledger.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, ?, ?, '0.00', 'SUBMITTING', ?, ?)")
      .run(terms.transfer_request_id, terms.invoice_no, terms.amount, terms.currency, terms.method, shaOf(ledger, proposalId), now.toISOString());
    w.awx.calls.length = 0;
    expect((await resumeInterrupted(ledger, run, now))[0]!.outcome).toMatch(REFUSED);
    expect(creates(w.awx)).toEqual([]);
  } finally { w.done(); }
});

describe("a payment marked as begun by hand", () => {
  async function planned() {
    const db = openDb(join(dir, "ledger.sqlite")), awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(LICENCE), LICENCE, now);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const id = out.proposal.proposal_id;
    const t = JSON.parse(out.proposal.terms_json) as { transfer_request_id: string; invoice_no: string; amount: string };
    const forge = (method: string) => {
      const h = shaOf(db, id);
      db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'cfo', ?, ?, ?)").run(id, h, method, h.slice(0, 8), now.toISOString());
      db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(id);
    };
    const payout = (requestId: string, replaces: string | null) => db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, replaces_request_id, approval_sha256, updated_at) VALUES (?, ?, ?, 'EUR', 'SWIFT', '0.00', 'SUBMITTING', ?, ?, ?)")
      .run(requestId, t.invoice_no, t.amount, replaces, shaOf(db, id), now.toISOString());
    awx.calls.length = 0;
    return { db, awx, id, t, forge, payout };
  }

  it.each(["passkey", "policy", "cli"])("method %s and nothing behind it: refused before any call, and recorded", async (method) => {
    const w = await planned();
    w.forge(method);
    expect((await resumeInterrupted(w.db, pay(w.awx), now))[0]!.outcome).toMatch(/execution_refused_unsigned/);
    expect(w.awx.calls).toEqual([]);
    expect(one<{ n: number }>(w.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'execution.refused_unsigned' AND subject = ?", w.id).n).toBe(1);
    w.db.close();
  });

  it.each(["passkey", "policy", "cli"])("method %s with a payout row of its own: looked up, and never sent", async (method) => {
    const w = await planned();
    w.forge(method);
    w.payout(w.t.transfer_request_id, null);
    await resumeInterrupted(w.db, pay(w.awx), now);
    expect(creates(w.awx)).toEqual([]);
    expect(w.awx.transfers).toEqual([]);
    w.db.close();
  });

  it("a row that only replaces its payout is not its payout under way: nothing goes on", async () => {
    const w = await planned();
    w.forge("cli");
    w.db.pragma("foreign_keys = OFF"); // whoever writes the file is not held by it
    w.payout("00000000-0000-4000-8000-000000000001", w.t.transfer_request_id);
    expect((await resumeInterrupted(w.db, pay(w.awx), now))[0]!.outcome).toMatch(/execution_refused_unsigned/);
    expect(w.awx.calls).toEqual([]);
    w.db.close();
  });
});

it("a passkey revoked between the start of a payment and its first send: nothing is sent, and the row is closed", async () => {
  const db = openDb(":memory:"), awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(LICENCE), LICENCE, now);
  if (out.kind !== "proposed") throw new Error(out.reason);
  approveSigned(db, out.proposal.proposal_id, now);
  chaos.at = (p) => { if (p === "transfer:after-insert") revoke(db); };
  await expect(pay(awx)(db, out.proposal.proposal_id)).rejects.toThrow(REFUSED);
  expect(creates(awx)).toEqual([]);
  expect(db.prepare("SELECT status FROM transfers").all()).toEqual([{ status: "CANCELLED" }]);
});

it("a failed payout is not replaced once the passkey that signed it is revoked: a replacement is a new send", async () => {
  const db = openDb(":memory:"), awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(LICENCE), LICENCE, now);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const id = out.proposal.proposal_id;
  approveSigned(db, id, now);
  const first = await executeInvoicePayment(db, awx, null, id, () => now);
  await awx.transitionTransfer(first.transfer.id, "FAILED", "INVALID_BENEFICIARY_ACCOUNT");
  revoke(db);
  expect(await replaceFailedPayout(db, awx, null, id, () => now)).toMatchObject({ outcome: "stopped", code: "held", reason: expect.stringMatching(REFUSED) });
  expect(awx.transfers).toHaveLength(1);
});
