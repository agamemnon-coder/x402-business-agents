// Open items D and E of docs/security/approval-resilience.md, on the runner (Purser Cloud has no webhook-to-ledger path
// and no reconciliation: its Airwallex webhooks only feed the public events list, worker/src/awxEvents.ts).
//
// D (case 10): a payout.transfer.* webhook for a payout row left SUBMITTING (Airwallex made the transfer, the answer was
//   lost, the row has no transfer id) is matched on its request_id too. The webhook only asks: the transfer is then read
//   at Airwallex by that request_id and adopted through the executor's own checks (this request_id, amount, currency,
//   payee) exactly once, whoever gets there first. A transfer that is not this payout is refused and stops for a person;
//   a request_id the ledger does not hold stays "a payout Purser did not make".
// E (case 11): the reconciliation that finds a payout the ledger has as PAID and Airwallex has as FAILED or CANCELLED
//   writes the same transfer.recheck_requested row the webhook writes, once, so the next follow-up records the return
//   without a person. Nothing is ever sent again under that approval.
//
// The real engine (src/engine/host.ts), the stand-in bank (test money) and a software passkey, on in-memory ledgers.
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank, type BankStore } from "../src/engine/standInBank.js";
import { execute } from "../src/executors/index.js";
import { reconcile } from "../src/finance/reconcile.js";
import { RECHECK_EVENT, RETURNED_EVENT } from "../src/payouts/follow.js";
import { adoptRequested } from "../src/payouts/webhookAdopt.js";
import { checkEvent, recordEvent } from "../src/policy/airwallexEvents.js";
import { handleAirwallexHook } from "../src/policy/cardHooks.js";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import { health } from "../src/ops/health.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import type { VaultSink } from "../src/vault/sink.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { standInBank as supportBank } from "./support/standInBank.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { US } from "./fakes/fxInvoices.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { executePayeeAdd, checkThenProposePayeeAdd, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { decide } from "../src/policy/approvals.js";
import { setSetting } from "../src/world/settings.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { chaos.at = null; });

const RP = "engine.example.invalid";
const ORIGIN = `https://${RP}`;
const SECRET = "whsec_test_only";
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const count = (db: DB, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const events = (db: DB, event: string) => count(db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = ?", event);
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
  };
}
function memoryVault(): VaultSink {
  const files = new Map<string, Buffer>();
  return {
    name: "memory",
    stat: async (path) => { const b = files.get(path); return b ? { sha256: sha256(b), bytes: b.length } : null; },
    create: async (path, bytes) => { if (files.has(path)) throw new Error(`${path} is already in the vault`); files.set(path, bytes); },
    readIndex: async (path) => files.get(path)?.toString("utf8") ?? null,
    writeIndex: async (path, text) => { files.set(path, Buffer.from(text)); },
    read: async (path) => files.get(path) ?? null,
  };
}

/** One company's engine over the stand-in bank, as test/approval-resilience.test.ts builds it. */
function company() {
  const db = permitTypedApprovals(openDb(":memory:"));
  const docs = memoryDocs();
  useDocStore(db, docs);
  const bankStore: BankStore & { text: string | null } = { text: null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const vault = memoryVault();
  const hostOver = (ledger: DB, kept?: ReturnType<typeof standInBank>) => {
    useDocStore(ledger, docs);
    const bank = kept ?? standInBank(bankStore);
    const host = new EngineHost({
      db: ledger, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => bankStore.save(bankToText(bank)),
      rp: { rpId: RP, origin: ORIGIN }, company: { name: "Resilience Test Co", lang: "en" }, vault, feed: null,
    });
    return { host, bank };
  };
  const { host, bank } = hostOver(db);
  return { db, host, bank, hostOver, phone: new FakeAuthenticator() };
}
type Company = ReturnType<typeof company>;

async function waitingForCfo(c: Company) {
  await c.host.seed();
  const up = await c.host.upload({ bytes: await pdfOf(EN), filename: "bergtex-BTX-2026-21.pdf" });
  const start = await c.host.passkeyStart();
  await c.host.passkeyFinish({ code: start.code, credential: c.phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Test CFO" });
  const out = await c.host.propose(up.invoice!.id);
  if (!out.ok) throw new Error(out.reason);
  return out.proposal;
}

let counter = 0;
const faceId = (c: Company, p: { id: string; terms_sha256: string; challenge: string }) =>
  ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: c.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });

const bankSources = (bank: Company["bank"]) => ({
  transfer: async (id: string) => { const t = await bank.getTransfer(id); return { status: t.status, amountCents: t.amountCents, currency: t.currency }; },
  transferByRequestId: async (rid: string) => { const t = await bank.findTransferByRequestId(rid); return t ? { id: t.id, status: t.status, amountCents: t.amountCents, currency: t.currency } : undefined; },
});

/** A webhook as the relay passes it on, signed with the webhook secret the runner holds. */
function hook(id: string, name: string, object: Record<string, unknown>) {
  const body = JSON.stringify({ id, name, data: { object } });
  const ts = "1762765200000";
  return { id, ts, signature: createHmac("sha256", SECRET).update(ts + body).digest("hex"), body };
}

/**
 * Case 10's crash: the bank made the transfer, the process died before its id was written. Returns the ledger as it
 * was at the crash (payout row SUBMITTING, no transfer id, proposal EXECUTING) and the bank, which kept the transfer.
 */
async function crashedAfterCreate() {
  const c = company();
  const p = await waitingForCfo(c);
  let image: Buffer | null = null;
  chaos.at = (point) => { if (point === "transfer:after-create") { image = c.db.serialize(); throw new Error("killed"); } };
  await c.host.approve(faceId(c, p));
  chaos.at = null;
  const ledger = new Database(image!) as unknown as DB;
  ledger.pragma("foreign_keys = ON");
  const row = ledger.prepare("SELECT request_id, status, transfer_id FROM transfers").get() as { request_id: string; status: string; transfer_id: string | null };
  expect(row).toMatchObject({ status: "SUBMITTING", transfer_id: null });
  expect(statusOf(ledger, p.id)).toBe("EXECUTING");
  expect(c.bank.transfers).toHaveLength(1);
  const tr = c.bank.transfers[0]!;
  expect(tr.requestId).toBe(row.request_id);
  c.hostOver(ledger, c.bank);
  return { c, p, ledger, requestId: row.request_id, tr };
}

/** The bank, with one method held until `open()`: a lookup that answers only after the other path finished. */
function heldBank(bank: Company["bank"], method: "findTransferByRequestId" | "findTransferByRequestIdStrict") {
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  let entered!: () => void;
  const reached = new Promise<void>((r) => { entered = r; });
  const rail = new Proxy(bank, {
    get(target, key) {
      if (key === method) return async (rid: string) => { entered(); await gate; return target[method](rid); };
      const v = Reflect.get(target, key) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  return { rail, open, reached };
}

const resumeWith = (ledger: DB, rail: Company["bank"]) => resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail, sim: rail }));

describe("D. a webhook for a payout whose answer was lost: matched on its request_id, adopted once after Airwallex is read", () => {
  it("adopts it exactly once: the webhook asks, Airwallex is read by request_id, the row takes the transfer; replays, other events and a second drain change nothing; the resume finishes it; one transfer", async () => {
    const { c, p, ledger, requestId, tr } = await crashedAfterCreate();
    const body = { id: tr.id, request_id: requestId, status: "PROCESSING", transfer_amount: 1850, transfer_currency: "EUR" };

    // The webhook alone adopts nothing: it is matched on its request_id and asks for the look-up.
    const line = handleAirwallexHook(ledger, hook("evt-d1", "payout.transfer.processing", body), SECRET);
    expect(line).toMatch(/never answered/);
    expect(line).not.toMatch(/did not make/);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").get()).toEqual({ status: "SUBMITTING", transfer_id: null });
    expect(events(ledger, "transfer.adopted")).toBe(0);

    // The look-up at Airwallex, by the request_id: this payout, so it is adopted.
    expect(await adoptRequested(ledger, c.bank)).toEqual([{ request_id: requestId, outcome: "adopted", transfer_id: tr.id }]);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").get()).toEqual({ status: "PROCESSING", transfer_id: tr.id });
    expect(events(ledger, "transfer.adopted")).toBe(1);
    expect(JSON.parse((ledger.prepare("SELECT payload_json FROM audit_log WHERE event = 'transfer.adopted'").get() as { payload_json: string }).payload_json)).toMatchObject({ request_id: requestId, via: "webhook", payee_confirmed: true });
    // The webhook's own record now agrees with the ledger, and no alarm stands.
    expect(ledger.prepare("SELECT agrees FROM airwallex_events WHERE event_id = 'evt-d1'").get()).toEqual({ agrees: 1 });

    // The same event again (the relay passed it twice), a later event for the same transfer, and a second drain.
    expect(handleAirwallexHook(ledger, hook("evt-d1", "payout.transfer.processing", body), SECRET)).toMatch(/already recorded/);
    expect(handleAirwallexHook(ledger, hook("evt-d2", "payout.transfer.sent", { ...body, status: "SENT" }), SECRET)).toMatch(/matches the ledger/);
    expect(await adoptRequested(ledger, c.bank)).toEqual([]);
    expect(events(ledger, "transfer.adopted")).toBe(1);

    // The runner's resume finishes the payment on the adopted transfer: no second create.
    expect(await resumeWith(ledger, c.bank)).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(c.bank.transfers).toHaveLength(1);
    expect(events(ledger, "transfer.adopted")).toBe(1);
    expect(events(ledger, "transfer.created")).toBe(0);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "PAID", transfer_id: tr.id }]);
    expect((await reconcile(ledger, bankSources(c.bank))).differences).toEqual([]);
  });

  it("racing the executor's own resume, the executor first: the webhook's look-up finds the row already adopted and writes nothing", async () => {
    const { c, p, ledger, requestId, tr } = await crashedAfterCreate();
    recordEvent(ledger, "evt-r1", "payout.transfer.processing", checkEvent(ledger, "payout.transfer.processing", { id: tr.id, request_id: requestId }));
    const held = heldBank(c.bank, "findTransferByRequestIdStrict");
    const webhook = adoptRequested(ledger, held.rail);
    await held.reached;
    expect(await resumeWith(ledger, c.bank)).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    held.open();
    expect(await webhook).toEqual([{ request_id: requestId, outcome: "already", transfer_id: tr.id }]);
    expect(events(ledger, "transfer.adopted")).toBe(1);
    expect(c.bank.transfers).toHaveLength(1);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "PAID", transfer_id: tr.id }]);
  });

  it("racing the executor's own resume, the webhook first: the executor's look-up adopts nothing twice and finishes the payment once", async () => {
    const { c, p, ledger, requestId, tr } = await crashedAfterCreate();
    recordEvent(ledger, "evt-r2", "payout.transfer.processing", checkEvent(ledger, "payout.transfer.processing", { id: tr.id, request_id: requestId }));
    const held = heldBank(c.bank, "findTransferByRequestIdStrict");
    const resumed = resumeWith(ledger, held.rail);
    await held.reached;
    expect(await adoptRequested(ledger, c.bank)).toEqual([{ request_id: requestId, outcome: "adopted", transfer_id: tr.id }]);
    held.open();
    expect(await resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(events(ledger, "transfer.adopted")).toBe(1);
    expect(events(ledger, "transfer.row_conflict")).toBe(0);
    expect(c.bank.transfers).toHaveLength(1);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "PAID", transfer_id: tr.id }]);
  });

  it("refuses a transfer that is not this payout: nothing adopted, the row stays under way, an alarm stands, and the resume stops for a person as before", async () => {
    const { c, p, ledger, requestId, tr } = await crashedAfterCreate();
    // At the bank, the transfer under this request_id carries another amount than the CFO signed.
    (c.bank.transfers[0] as { amountCents: number }).amountCents = 185_001;
    recordEvent(ledger, "evt-m1", "payout.transfer.paid", checkEvent(ledger, "payout.transfer.paid", { id: tr.id, request_id: requestId, transfer_amount: 1850, transfer_currency: "EUR" }));
    const [out] = await adoptRequested(ledger, c.bank);
    expect(out).toMatchObject({ request_id: requestId, outcome: "refused", reason: expect.stringMatching(/not this payout/) });
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").get()).toEqual({ status: "SUBMITTING", transfer_id: null });
    expect(events(ledger, "transfer.adopted")).toBe(0);
    expect(events(ledger, "transfer.adopt_refused")).toBe(1);
    expect(ledger.prepare("SELECT agrees FROM airwallex_events WHERE event_id = 'evt-m1'").get()).toEqual({ agrees: 0 });
    expect(health(ledger).alerts.map((a) => a.code)).toContain("airwallex_disagrees");
    // Not asked again by the next drain, nor by the next webhook: a person decides.
    expect(await adoptRequested(ledger, c.bank)).toEqual([]);
    expect(checkEvent(ledger, "payout.transfer.paid", { id: tr.id, request_id: requestId })).toMatchObject({ agrees: false, outcome: expect.stringMatching(/not this payout/) });
    expect(await adoptRequested(ledger, c.bank)).toEqual([]);
    expect(events(ledger, "transfer.adopt_refused")).toBe(1);
    // The executor's own path refuses it the same way: nothing is sent.
    const [resumed] = await resumeWith(ledger, c.bank);
    expect(resumed).toMatchObject({ id: p.id, outcome: expect.stringMatching(/not this payout; nothing is sent, a person checks it/) });
    expect(c.bank.transfers).toHaveLength(1);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").get()).toEqual({ status: "SUBMITTING", transfer_id: null });
  });

  it("never takes the webhook's word: a webhook naming another transfer id under this request_id is refused after Airwallex is read", async () => {
    const { c, ledger, requestId } = await crashedAfterCreate();
    recordEvent(ledger, "evt-m2", "payout.transfer.paid", checkEvent(ledger, "payout.transfer.paid", { id: "tr_someone_else", request_id: requestId }));
    const [out] = await adoptRequested(ledger, c.bank);
    expect(out).toMatchObject({ outcome: "refused", reason: expect.stringMatching(/tr_someone_else/) });
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").get()).toEqual({ status: "SUBMITTING", transfer_id: null });
    expect(events(ledger, "transfer.adopted")).toBe(0);
  });

  it("a request_id the ledger does not hold, or a payout row already closed, stays a payout Purser did not make; nothing is asked or adopted", async () => {
    const { c, ledger, requestId, tr } = await crashedAfterCreate();
    expect(checkEvent(ledger, "payout.transfer.paid", { id: "tr_x", request_id: "00000000-0000-5000-8000-00000000abcd", transfer_amount: 5, transfer_currency: "EUR" }))
      .toMatchObject({ agrees: false, outcome: "payout tr_x PAID: a payout Purser did not make" });
    expect(checkEvent(ledger, "payout.transfer.paid", { id: "tr_y" })).toMatchObject({ agrees: false, outcome: "payout tr_y PAID: a payout Purser did not make" });
    // Closed (as by the CFO's --close-unsent): never adopted from a webhook; the reconciliation and a person handle it.
    ledger.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = 'closed_unsent' WHERE request_id = ?").run(requestId);
    expect(checkEvent(ledger, "payout.transfer.paid", { id: tr.id, request_id: requestId })).toMatchObject({ agrees: false, outcome: expect.stringMatching(/did not make/) });
    expect(events(ledger, "transfer.adopt_requested")).toBe(0);
    expect(await adoptRequested(ledger, c.bank)).toEqual([]);
    expect(events(ledger, "transfer.adopted")).toBe(0);
  });

  it("a look-up that finds nothing yet, or fails, adopts nothing and stays due: the next drain adopts it", async () => {
    const { c, ledger, requestId, tr } = await crashedAfterCreate();
    recordEvent(ledger, "evt-n1", "payout.transfer.processing", checkEvent(ledger, "payout.transfer.processing", { id: tr.id, request_id: requestId }));
    const empty = { findTransferByRequestIdStrict: async () => undefined, getTransfer: (id: string) => c.bank.getTransfer(id) };
    expect(await adoptRequested(ledger, empty)).toEqual([{ request_id: requestId, outcome: "not_found" }]);
    const failing = { findTransferByRequestIdStrict: async () => { throw new Error("Airwallex's transfer list was not filtered by the request_id"); }, getTransfer: (id: string) => c.bank.getTransfer(id) };
    expect(await adoptRequested(ledger, failing)).toEqual([{ request_id: requestId, outcome: "lookup_failed", reason: expect.stringMatching(/not filtered/) }]);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").get()).toEqual({ status: "SUBMITTING", transfer_id: null });
    expect(await adoptRequested(ledger, c.bank)).toEqual([{ request_id: requestId, outcome: "adopted", transfer_id: tr.id }]);
    expect(events(ledger, "transfer.adopted")).toBe(1);
  });
});

describe("E. a payout returned after PAID whose webhook was lost: the reconciliation asks for the read, once", () => {
  async function paidThenReturned() {
    const c = company();
    const p = await waitingForCfo(c);
    expect((await c.host.approve(faceId(c, p))).settled).toMatchObject({ transfer_status: "PAID" });
    const tr = c.bank.transfers[0]!;
    await c.bank.transitionTransfer(tr.id, "FAILED", "BENEFICIARY_BANK_RETURNED");
    expect((await c.bank.getTransfer(tr.id)).status).toBe("CANCELLED");
    return { c, p, tr };
  }

  it("records the return without a person: the reconciliation writes the recheck once however often it runs; the follow-up records the return once; nothing is sent again", async () => {
    const { c, p, tr } = await paidThenReturned();
    const rec = await reconcile(c.db, bankSources(c.bank));
    expect(rec.differences).toEqual([expect.objectContaining({ area: "airwallex transfer", ref: tr.id, ledger: "EUR 1850.00, PAID", outside: expect.stringMatching(/CANCELLED/) })]);
    expect(events(c.db, RECHECK_EVENT)).toBe(1);
    expect(JSON.parse((c.db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").get(RECHECK_EVENT) as { payload_json: string }).payload_json)).toMatchObject({ by: "reconciliation", airwallex_status: "CANCELLED" });
    // The hourly run again, before any follow-up: still one.
    await reconcile(c.db, bankSources(c.bank));
    await reconcile(c.db, bankSources(c.bank));
    expect(events(c.db, RECHECK_EVENT)).toBe(1);

    // The next follow-up reads Airwallex and records the return.
    await c.host.sync();
    expect(c.db.prepare("SELECT status FROM transfers").get()).toEqual({ status: "CANCELLED" });
    expect(events(c.db, RETURNED_EVENT)).toBe(1);
    // Afterwards the ledger agrees with the bank: no difference, no further recheck, nothing recorded twice.
    expect((await reconcile(c.db, bankSources(c.bank))).differences).toEqual([]);
    await c.host.sync();
    expect(events(c.db, RECHECK_EVENT)).toBe(1);
    expect(events(c.db, RETURNED_EVENT)).toBe(1);
    // Never paid again under the old approval: not the follow-up, not a retry, not another Face ID.
    expect(await c.host.retry(p.id)).toMatchObject({ status: "nothing_to_retry" });
    expect(await c.host.approve(faceId(c, p))).toMatchObject({ status: "already" });
    expect(c.bank.transfers).toHaveLength(1);
  });

  it("alongside the webhook, either order: one recheck asked, one return recorded", async () => {
    // The reconciliation first, then the webhook arrives after all.
    {
      const { c, tr } = await paidThenReturned();
      await reconcile(c.db, bankSources(c.bank));
      recordEvent(c.db, "evt-e1", "payout.transfer.failed", checkEvent(c.db, "payout.transfer.failed", { id: tr.id }));
      expect(events(c.db, RECHECK_EVENT)).toBe(1);
      await c.host.sync();
      expect(events(c.db, RETURNED_EVENT)).toBe(1);
      expect(c.bank.transfers).toHaveLength(1);
    }
    // The webhook first, then the hourly reconciliation before the follow-up ran.
    {
      const { c, tr } = await paidThenReturned();
      recordEvent(c.db, "evt-e2", "payout.transfer.failed", checkEvent(c.db, "payout.transfer.failed", { id: tr.id }));
      await reconcile(c.db, bankSources(c.bank));
      expect(events(c.db, RECHECK_EVENT)).toBe(1);
      await c.host.sync();
      // A late .cancelled webhook and another reconciliation after the return was recorded: nothing more.
      recordEvent(c.db, "evt-e3", "payout.transfer.cancelled", checkEvent(c.db, "payout.transfer.cancelled", { id: tr.id }));
      await reconcile(c.db, bankSources(c.bank));
      await c.host.sync();
      expect(events(c.db, RECHECK_EVENT)).toBe(1);
      expect(events(c.db, RETURNED_EVENT)).toBe(1);
      expect(c.bank.transfers).toHaveLength(1);
    }
  });

  it("a payout the ledger has as PAID that Airwallex still has as PAID asks for nothing", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    await c.host.approve(faceId(c, p));
    await reconcile(c.db, bankSources(c.bank));
    expect(events(c.db, RECHECK_EVENT)).toBe(0);
  });
});

describe("D for a supplier payment (payables in any currency, src/executors/supplierPayment.ts)", () => {
  it("a lost answer left the row SUBMITTING and the payment FAILED; the webhook's request_id has it read and adopted once; the re-run sends nothing and adopts nothing again", async () => {
    const now = new Date();
    const parser: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "webhook-adopt-"));
    try {
      const db = permitTypedApprovals(openDb(":memory:"));
      const awx = new FakeAirwallex();
      await seedTreasury(db, awx, awx);
      setSetting(db, "human", "eur_obligations", "0.00");
      const deps: InboxDeps = { dir, reader: parser, now: () => now };
      const approve = (id: string) => {
        const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
        decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
      };
      const doc = await ingestDocument(db, deps, { bytes: await pdfOf(US), filename: "us.pdf", source: "upload" });
      if (doc.kind !== "invoice") throw new Error(doc.kind);
      const req = requestPayeeAddForInvoice(db, doc.invoice.id, "treasury", now);
      recordPayeeAddVerification(db, req.add_id, { by: "the CFO", how: "called the supplier's accounts team on the number in our signed purchase contract; they confirmed the account", actor: "human", address: { street: "1 Supplier Street", city: "Supplier City", postcode: "12345" } }, now);
      const add = await checkThenProposePayeeAdd(db, supportBank(), req.add_id, "treasury", now);
      approve(add.proposal_id);
      await executePayeeAdd(db, awx, add.proposal_id, { now: () => now, reader: parser }, now);
      const filed = await payApInvoice(db, awx, doc.invoice.id, now);
      if (filed.kind !== "proposed") throw new Error(filed.reason);
      const proposalId = filed.proposal.proposal_id;
      approve(proposalId);

      // Airwallex makes the transfer, the answer is lost, and its list does not show it yet.
      const make = awx.createPayoutTransfer.bind(awx);
      const strict = awx.findTransferByRequestIdStrict.bind(awx);
      let lag = true;
      awx.createPayoutTransfer = async (t) => { await make(t); throw new AirwallexAmbiguous("/api/v1/transfers/create", new Error("socket hang up")); };
      awx.findTransferByRequestIdStrict = async (rid) => (lag ? undefined : strict(rid));
      await expect(executeSupplierPayment(db, awx, awx, proposalId)).rejects.toThrow(/no answer/);
      awx.createPayoutTransfer = make;
      lag = false;
      const row = db.prepare("SELECT request_id, status, transfer_id FROM transfers").get() as { request_id: string; status: string; transfer_id: string | null };
      expect(row).toMatchObject({ status: "SUBMITTING", transfer_id: null });
      expect(statusOf(db, proposalId)).toBe("FAILED");
      const tr = awx.transfers.at(-1)!;
      expect(tr.requestId).toBe(row.request_id);

      recordEvent(db, "evt-s1", "payout.transfer.processing", checkEvent(db, "payout.transfer.processing", { id: tr.id, request_id: row.request_id, transfer_amount: 2400, transfer_currency: "USD" }));
      expect(await adoptRequested(db, awx)).toEqual([{ request_id: row.request_id, outcome: "adopted", transfer_id: tr.id }]);
      expect(await adoptRequested(db, awx)).toEqual([]);
      expect(db.prepare("SELECT transfer_id FROM transfers").get()).toEqual({ transfer_id: tr.id });

      // The re-run (a retry of the FAILED payment) finds the transfer on the row: no create, no second adoption.
      const creates = () => awx.calls.filter((c) => c === "createPayoutTransfer").length;
      const before = creates();
      await executeSupplierPayment(db, awx, awx, proposalId);
      expect(creates()).toBe(before);
      expect(statusOf(db, proposalId)).toBe("EXECUTED");
      expect(events(db, "transfer.adopted")).toBe(1);
      expect(awx.transfers.filter((t) => t.requestId === row.request_id)).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
