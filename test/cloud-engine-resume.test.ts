// Purser Cloud's engine resumes a payment a crash interrupted (docs/security/approval-resilience.md, open item A).
// Before, a company's Durable Object that died between storing the CFO's approval and finishing the payment left the
// proposal APPROVED or EXECUTING with nothing paid, and nothing ever ran it again (retry runs only FAILED, blocked or
// window-due proposals; the object's alarm only paid cancel windows). Now:
//
//   - the engine (src/engine/host.ts resume) runs the runner's restart path (src/policy/saga.ts resumeInterrupted) on its
//     own rails, inside its own action queue, so it never overlaps an approve, a retry or another resume: a stuck
//     proposal is paid once, and an EXECUTING one whose payout was written is looked up by its request id first;
//   - it never pays what should not be paid: an approval /try holds for its Pay step, one still in its cancel window,
//     one whose confirmation was never sent (held, fail closed), a line of a signed batch, an expired, cancelled or
//     tampered one (the execution guard runs as always);
//   - the object (cloud/src/engine/object.ts) arms its alarm before every action that may pay, and when it starts with
//     something stuck; the alarm runs the resume, and while something stays stuck it tries again later each time, at
//     most hourly: no alarm storm.
//
// Test money only: the stand-in bank, a software passkey, an in-memory ledger. Nothing reaches the network.
import { createHash, randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank, type BankStore } from "../src/engine/standInBank.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { processAssertion, type InboxItem } from "../src/passkey/process.js";
import { COOLDOWN_KEY } from "../src/policy/cooldown.js";
import { chaos } from "../src/policy/saga.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import type { VaultSink } from "../src/vault/sink.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { sqliteDoStorage } from "./support/doStorage.js";

// The sample invoice is due 16 Nov 2026; the date is held where test/approval-resilience.test.ts holds it.
const T0 = new Date("2026-11-10T09:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); });
beforeEach(() => { vi.setSystemTime(T0); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { chaos.at = null; });
const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));

const RP = "engine.example.invalid";
const ORIGIN = `https://${RP}`;
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const count = (db: DB, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const setPolicy = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, new Date().toISOString());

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

type Bank = ReturnType<typeof standInBank>;
/** One company's engine, as in test/approval-resilience.test.ts: a ledger, its documents, the stand-in bank kept as text. */
function company(o: { approvalsHeldForPay?: boolean } = {}) {
  const db = openDb(":memory:");
  const docs = memoryDocs();
  useDocStore(db, docs);
  const bankStore: BankStore & { text: string | null } = { text: null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const vault = memoryVault();
  /** A host over a ledger, as the Durable Object builds one each time its memory is new; or over a bank that kept what it did. */
  const hostOver = (ledger: DB, kept?: Bank) => {
    useDocStore(ledger, docs);
    const bank = kept ?? standInBank(bankStore);
    const host = new EngineHost({
      db: ledger, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => bankStore.save(bankToText(bank)),
      rp: { rpId: RP, origin: ORIGIN }, company: { name: "Resume Test Co", lang: "en" }, vault, feed: null,
      ...(o.approvalsHeldForPay ? { approvalsHeldForPay: true } : {}),
    });
    return { host, bank };
  };
  const { host, bank } = hostOver(db);
  return { db, host, bank, hostOver, phone: new FakeAuthenticator() };
}
type Company = ReturnType<typeof company>;

async function waitingForCfo(c: Company, filename = "bergtex-BTX-2026-21.pdf", text = EN) {
  if (!count(c.db, "SELECT COUNT(*) AS n FROM passkeys WHERE status = 'ACTIVE'")) {
    await c.host.seed();
    const start = await c.host.passkeyStart();
    await c.host.passkeyFinish({ code: start.code, credential: c.phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Test CFO" });
  }
  const up = await c.host.upload({ bytes: await pdfOf(text), filename });
  const out = await c.host.propose(up.invoice!.id);
  if (!out.ok) throw new Error(out.reason);
  return out.proposal;
}
const second = EN.replace(/BTX-2026-21/g, "BTX-2026-22").replace("1,554.62", "1,000.00").replace("295.38", "190.00").replace("1,850.00", "1,190.00").replace("2 November", "3 November").replace("16 November", "17 November");

let counter = 0;
const faceId = (c: Company, p: { id: string; terms_sha256: string; challenge: string }) =>
  ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: c.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });

/** Exactly what host.approve commits before it pays: the signature verified and the decision stored. Then the object dies. */
async function approvedThenDied(c: Company, p: { id: string; terms_sha256: string; challenge: string }) {
  const item: InboxItem = { ticket: "engine", kind: "assertion", proposal_id: null, body: JSON.stringify(faceId(c, p)), received_at: new Date().toISOString() };
  expect((await processAssertion(c.db, item)).status).toBe("approved");
}

/** The ledger at the instant the process dies at a chaos point of a payment, as a new handle (the object's storage). */
async function diedAt(c: Company, point: string, p: { id: string; terms_sha256: string; challenge: string }): Promise<DB> {
  let image: Buffer | null = null;
  chaos.at = (at) => { if (at === point) { image = c.db.serialize(); throw new Error("killed"); } };
  await c.host.approve(faceId(c, p));
  chaos.at = null;
  expect(image).not.toBeNull();
  const ledger = new Database(image!) as unknown as DB;
  ledger.pragma("foreign_keys = ON");
  return ledger;
}
const creates = (bank: Bank) => bank.calls.filter((x) => x === "createTransfer").length;

describe("the engine's resume (src/engine/host.ts resume)", () => {
  it("a proposal stuck APPROVED (the object died after the approval was stored) is paid once, booked; a second resume does nothing", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p);
    const after = c.hostOver(c.db);
    expect(after.host.resumable()).toEqual({ stuck: [p.id], waiting: [] });

    const out = await after.host.resume();
    expect(out.resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(out.stuck).toEqual([]);
    expect(out.settled).toMatchObject({ error: null });
    expect(after.bank.transfers).toHaveLength(1);
    expect(after.host.invoice("AP-0001")).toMatchObject({ status: "paid" });
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.resumed' AND subject = ?", p.id)).toBe(1);

    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [], waiting: [] });
    expect(await after.host.approve(faceId(c, p))).toMatchObject({ status: "already" });
    expect(await after.host.retry(p.id)).toMatchObject({ status: "nothing_to_retry" });
    expect(after.bank.transfers).toHaveLength(1);
    expect(creates(after.bank)).toBe(1);
  });

  it("EXECUTING with its payout row SUBMITTING and the bank never asked: looked up by its request id first, then sent once under it", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const ledger = await diedAt(c, "transfer:after-insert", p);
    expect(statusOf(ledger, p.id)).toBe("EXECUTING");
    const row = ledger.prepare("SELECT request_id, status FROM transfers").get() as { request_id: string; status: string };
    expect(row.status).toBe("SUBMITTING");

    const after = c.hostOver(ledger);
    const asked: string[] = [];
    const find = after.bank.findTransferByRequestId.bind(after.bank);
    after.bank.findTransferByRequestId = async (rid: string) => { asked.push(`find:${rid}`); return find(rid); };
    const create = after.bank.createTransfer.bind(after.bank);
    after.bank.createTransfer = async (t) => { asked.push(`create:${t.requestId}`); return create(t); };

    expect((await after.host.resume()).resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    // Its own id first; then whether a later attempt of the bill is there (a restored ledger); then one create, last.
    expect([asked[0], asked.at(-1), asked.filter((x) => x.startsWith("create:")).length]).toEqual([`find:${row.request_id}`, `create:${row.request_id}`, 1]);
    expect(after.bank.transfers).toHaveLength(1);
    expect(ledger.prepare("SELECT status FROM transfers").all()).toEqual([{ status: "PAID" }]);
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [] });
    expect(after.bank.transfers).toHaveLength(1);
  });

  it("EXECUTING after the bank made the transfer and its answer was lost: adopted by request id, no second create", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const ledger = await diedAt(c, "transfer:after-create", p);
    expect(c.bank.transfers).toHaveLength(1); // the bank keeps it
    const after = c.hostOver(ledger, c.bank);
    const before = creates(c.bank);

    expect((await after.host.resume()).resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(creates(c.bank)).toBe(before);
    expect(c.bank.transfers).toHaveLength(1);
    expect(count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'")).toBe(1);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "PAID", transfer_id: c.bank.transfers[0]!.id }]);
  });

  it("EXECUTING when the approver's key is revoked (approver continuity): the money may be moving, so it is finished, adopted, never left half-done", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const ledger = await diedAt(c, "transfer:after-create", p);
    // The execution guard refuses a revoked key's signature only before a payment begins (src/policy/signedApproval.ts).
    ledger.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    const after = c.hostOver(ledger, c.bank);
    expect((await after.host.resume()).resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(c.bank.transfers).toHaveLength(1);
    expect(count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'")).toBe(1);
  });

  it("racing itself, a retry and a new Face ID: one action at a time, so one transfer", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p);
    const after = c.hostOver(c.db);
    const outs = await Promise.all([after.host.resume(), after.host.retry(p.id), after.host.resume(), after.host.approve(faceId(c, p))]);
    expect(outs[0].resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(outs[1]).toMatchObject({ status: "nothing_to_retry" });
    expect(outs[2].resumed).toEqual([]);
    expect(outs[3]).toMatchObject({ status: "already" });
    expect(after.bank.transfers).toHaveLength(1);
    expect(creates(after.bank)).toBe(1);

    // And while EXECUTING after a crash: two resumes at once send nothing twice.
    const d = company();
    const q = await waitingForCfo(d);
    const ledger = await diedAt(d, "transfer:after-insert", q);
    const again = d.hostOver(ledger);
    const both = await Promise.all([again.host.resume(), again.host.resume(), again.host.retry(q.id)]);
    expect(both.map((b) => ("resumed" in b ? b.resumed.length : b.status))).toEqual([1, 0, "nothing_to_retry"]);
    expect(again.bank.transfers).toHaveLength(1);
    expect(creates(again.bank)).toBe(1);
  });

  it("a healthy engine has nothing to resume: a paid payment, a FAILED one (retry's), nothing waiting", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    expect(await c.host.approve(faceId(c, p))).toMatchObject({ settled: { transfer_status: "PAID" } });
    const q = await waitingForCfo(c, "bergtex-BTX-2026-22.pdf", second);
    c.bank.createTransfer = async () => { throw new Error("the stand-in bank is away"); };
    await c.host.approve(faceId(c, q));
    delete (c.bank as { createTransfer?: unknown }).createTransfer;
    expect(statusOf(c.db, q.id)).toBe("FAILED");
    const events = count(c.db, "SELECT COUNT(*) AS n FROM audit_log");
    expect(c.host.resumable()).toEqual({ stuck: [], waiting: [] });
    expect(await c.host.resume()).toEqual({ resumed: [], stuck: [], waiting: [], settled: null });
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log")).toBe(events);
    expect(statusOf(c.db, q.id)).toBe("FAILED");
    expect(c.bank.transfers).toHaveLength(1);
  });
});

describe("what the resume never pays", () => {
  it("/try: an approval held for its Pay step (approve with hold) stays APPROVED; its Pay pays it once", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    expect(await c.host.approve({ ...faceId(c, p), hold: true })).toMatchObject({ status: "approved", held: true });
    const after = c.hostOver(c.db);
    expect(after.host.resumable()).toEqual({ stuck: [], waiting: [] });
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [] });
    expect(statusOf(c.db, p.id)).toBe("APPROVED");
    expect(after.bank.transfers).toHaveLength(0);
    // The visitor's Pay: the stored terms with a signature over them, through the verifier and the executor's gate.
    const t = after.host.terms(p.id)!;
    const pay = await after.host.paySigned(p.id, t.terms as unknown as Record<string, unknown>, c.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }));
    expect(pay).toMatchObject({ outcome: "paid" });
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [] });
    expect(after.bank.transfers).toHaveLength(1);
  });

  it("/try: a company whose approvals are all held for Pay never starts an APPROVED one, but finishes one a crash left EXECUTING", async () => {
    const c = company({ approvalsHeldForPay: true });
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p); // no mark: an approval stored before the mark existed
    expect(await c.hostOver(c.db).host.resume()).toMatchObject({ resumed: [], stuck: [] });
    expect(statusOf(c.db, p.id)).toBe("APPROVED");

    const d = company({ approvalsHeldForPay: true });
    const q = await waitingForCfo(d);
    const ledger = await diedAt(d, "transfer:after-insert", q);
    const after = d.hostOver(ledger);
    expect((await after.host.resume()).resumed).toEqual([{ id: q.id, outcome: "EXECUTED" }]);
    expect(after.bank.transfers).toHaveLength(1);
  });

  it("in its cancel window: waits, reported with when it ends; once over (confirmation delivered) paid once; one the CFO cancelled, never", async () => {
    const c = company();
    await c.host.seed();
    setPolicy(c.db, COOLDOWN_KEY, "30");
    const p = await waitingForCfo(c);
    const q = await waitingForCfo(c, "bergtex-BTX-2026-22.pdf", second);
    const a = await c.host.approve(faceId(c, p));
    expect(a).toMatchObject({ status: "approved", settled: null, cooldown_until: expect.any(String) });
    expect(await c.host.confirmation({ proposal_id: p.id, delivered: true })).toEqual({ state: "delivered" });
    await c.host.approve(faceId(c, q));
    await c.host.confirmation({ proposal_id: q.id, delivered: true });
    expect((await c.host.cancel(q.id, "Test CFO")).ok).toBe(true);

    const after = c.hostOver(c.db);
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [], waiting: [{ proposal_id: p.id, not_before: a.cooldown_until }] });
    expect(after.bank.transfers).toHaveLength(0);

    later(31 * 60_000);
    expect(after.host.resumable()).toEqual({ stuck: [p.id], waiting: [] });
    expect((await after.host.resume()).resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(after.bank.transfers).toHaveLength(1);
    expect(statusOf(c.db, q.id)).toBe("NEEDS_REAPPROVAL");
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [], waiting: [] });
    expect(after.bank.transfers).toHaveLength(1);
  });

  it("in its cancel window with its confirmation still awaited or held: not paid when the window ends", async () => {
    const c = company();
    await c.host.seed();
    setPolicy(c.db, COOLDOWN_KEY, "30");
    const p = await waitingForCfo(c);
    const q = await waitingForCfo(c, "bergtex-BTX-2026-22.pdf", second);
    await c.host.approve(faceId(c, p)); // awaited: the cloud never said
    await c.host.approve(faceId(c, q));
    await c.host.confirmation({ proposal_id: q.id, delivered: false, reason: "no alert target" });
    later(31 * 60_000);
    const after = c.hostOver(c.db);
    expect(after.host.resumable()).toEqual({ stuck: [], waiting: [] });
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [], waiting: [] });
    expect(after.bank.transfers).toHaveLength(0);
    expect([statusOf(c.db, p.id), statusOf(c.db, q.id)]).toEqual(["APPROVED", "APPROVED"]);
  });

  it("in a cancel window whose confirmation was never sent (the object died in between): held, fail closed; released by a person, paid once", async () => {
    const c = company();
    await c.host.seed();
    setPolicy(c.db, COOLDOWN_KEY, "30");
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p);
    later(31 * 60_000);
    const after = c.hostOver(c.db);
    expect(after.host.resumable()).toEqual({ stuck: [p.id], waiting: [] });
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [], waiting: [] });
    expect(after.bank.transfers).toHaveLength(0);
    expect((await after.host.status()).cancel_window.held).toEqual([expect.objectContaining({ proposal_id: p.id, state: "held" })]);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payment.held_unconfirmed' AND subject = ?", p.id)).toBe(1);
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [] });
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payment.held_unconfirmed'")).toBe(1);

    expect(await after.host.releaseHold({ proposal_id: p.id, by: "Test CFO" })).toMatchObject({ ok: true });
    expect((await after.host.resume()).resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(after.bank.transfers).toHaveLength(1);
  });

  it("expired before the resume: the execution guard voids it; nothing paid, and it is not stuck", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p);
    later(2 * 60 * 60_000);
    const after = c.hostOver(c.db);
    const out = await after.host.resume();
    expect(out.resumed).toEqual([{ id: p.id, outcome: expect.stringMatching(/expired/) }]);
    expect(out.stuck).toEqual([]);
    expect(statusOf(c.db, p.id)).toBe("EXPIRED");
    expect(after.bank.transfers).toHaveLength(0);
  });

  it("terms changed after the approval: the execution guard's hash check refuses it, blocked for a person; not tried again", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p);
    const row = c.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string };
    const t = JSON.parse(row.terms_json) as Record<string, unknown>;
    const changed = { ...t, amount: ((Math.round(Number(t.amount) * 100) + 1) / 100).toFixed(2) };
    c.db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(JSON.stringify(changed), termsHash(changed as unknown as Terms), p.id);
    const after = c.hostOver(c.db);
    const out = await after.host.resume();
    expect(out.resumed).toEqual([{ id: p.id, outcome: expect.stringMatching(/^error: .*do not match the approved hash/) }]);
    expect(out.stuck).toEqual([]);
    expect(after.bank.transfers).toHaveLength(0);
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [] });
    expect(after.bank.transfers).toHaveLength(0);
  });

  it("retry after a restart holds a windowed approval whose confirmation was never recorded, as the resume does: not paid; released by a person, paid once", async () => {
    const c = company();
    await c.host.seed();
    setPolicy(c.db, COOLDOWN_KEY, "30");
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p);
    later(31 * 60_000);
    const after = c.hostOver(c.db);
    // The first thing after the restart is a person's retry (the console's button), before any resume ran.
    const r = await after.host.retry(p.id);
    expect(r).toMatchObject({ status: "nothing_to_retry", settled: null });
    expect(r.message).toMatch(/held/);
    expect(after.bank.transfers).toHaveLength(0);
    expect(statusOf(c.db, p.id)).toBe("APPROVED");
    expect((await after.host.status()).cancel_window.held).toEqual([expect.objectContaining({ proposal_id: p.id, state: "held" })]);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payment.held_unconfirmed' AND subject = ?", p.id)).toBe(1);
    // Again, and a resume: still held, audited once.
    expect(await after.host.retry(p.id)).toMatchObject({ status: "nothing_to_retry" });
    expect(await after.host.resume()).toMatchObject({ resumed: [], stuck: [] });
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payment.held_unconfirmed'")).toBe(1);
    expect(after.bank.transfers).toHaveLength(0);

    expect(await after.host.releaseHold({ proposal_id: p.id, by: "Test CFO" })).toMatchObject({ ok: true });
    expect(await after.host.retry(p.id)).toMatchObject({ status: "retried", settled: { transfer_status: "PAID" } });
    expect(await after.host.retry(p.id)).toMatchObject({ status: "nothing_to_retry" });
    expect(after.bank.transfers).toHaveLength(1);
    expect(creates(after.bank)).toBe(1);
  });
});

describe("a restart's resume is one ledger's, never another company's (src/policy/approvals.ts resuming)", () => {
  it("two companies in one process, both with P-0001 EXECUTING: while one is resumed, the other's P-0001 is not begun again without its checks", async () => {
    const one = company(), two = company();
    const p1 = await waitingForCfo(one), p2 = await waitingForCfo(two);
    expect([p1.id, p2.id]).toEqual(["P-0001", "P-0001"]);
    const ledger1 = await diedAt(one, "transfer:after-insert", p1);
    const ledger2 = await diedAt(two, "transfer:after-insert", p2);
    expect([statusOf(ledger1, "P-0001"), statusOf(ledger2, "P-0001")]).toEqual(["EXECUTING", "EXECUTING"]);
    const { beginExecution } = await import("../src/policy/approvals.js");
    const { hashFirst } = await import("../src/policy/hashFirst.js");
    const { resumeInterrupted } = await import("../src/policy/saga.js");

    // While company one's P-0001 is being resumed, company two's P-0001 (same id, its own ledger) asks the guard.
    const seen: string[] = [];
    await resumeInterrupted(ledger1, async (_d, id) => {
      for (const [what, f] of [["beginExecution", () => beginExecution(ledger2, id)], ["hashFirst", () => hashFirst(ledger2, id)]] as const) {
        try { f(); seen.push(`${what}: ran`); } catch (e) { seen.push(`${what}: ${(e as Error).message}`); }
      }
      // Its own ledger is resuming: the guard lets it finish.
      expect(() => beginExecution(ledger1, id)).not.toThrow();
    });
    expect(seen).toEqual(["beginExecution: P-0001 is EXECUTING, not approved", "hashFirst: P-0001 is EXECUTING, not approved"]);
    expect(statusOf(ledger2, "P-0001")).toBe("EXECUTING");
  });
});

// ---- The Durable Object (cloud/src/engine/object.ts): when the resume runs --------------------------------------------

vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} } }));
type Handle = { api: Partial<EngineApi>; resume?: () => Promise<unknown>; pending?: () => { stuck: string[]; waiting: { proposal_id: string; not_before: string }[] } };
const world = vi.hoisted(() => ({ make: null as null | (() => Handle), resumes: 0 }));
vi.mock("../cloud/src/engine/hostWorker.js", () => ({ openHost: async () => world.make!() }));

interface TestObject { call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer>; alarm(): Promise<void> }
const A = "t_resumeco0001";

/** The object's storage: its SQLite, and its one alarm, recorded. */
function objectStorage() {
  const sdb = new Database(":memory:");
  const alarms: number[] = [];
  let alarm: number | null = null;
  const s = Object.assign(sqliteDoStorage(sdb), {
    setAlarm: async (t: number) => { alarms.push(t); alarm = t; },
    getAlarm: async () => alarm,
    deleteAlarm: async () => { alarm = null; },
    deleteAll: async () => {},
  });
  return { s, sdb, alarms, alarmAt: () => alarm };
}
async function object(s: unknown): Promise<TestObject> {
  const { CompanyEngine } = await import("../cloud/src/engine/object.js");
  return new (CompanyEngine as unknown as new (ctx: unknown, env: unknown) => TestObject)({ storage: s }, {});
}
/** The engine as hostWorker.ts opens it: the real engine host, its resume and what it finds stuck. */
const real = (host: EngineHost): Handle => ({
  api: { status: () => host.status() as never, approve: (a) => host.approve(a), retry: (id) => host.retry(id) },
  resume: async () => { world.resumes++; return host.resume(); },
  pending: () => host.resumable(),
});
const resumeRows = (sdb: Database.Database) => sdb.prepare("SELECT key, due FROM do_resume ORDER BY key").all() as { key: string; due: number }[];

beforeEach(() => { world.resumes = 0; world.make = null; });

describe("the company's Durable Object runs the resume", () => {
  it("started after a crash with a proposal stuck: its first call arms the alarm; the alarm pays it once; the next alarm does nothing", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p);
    const { s, sdb, alarms } = objectStorage();
    const after = c.hostOver(c.db);
    world.make = () => real(after.host);
    const o = await object(s);
    expect((await o.call(A, "status", [])).ok).toBe(true);
    expect(after.bank.transfers).toHaveLength(0); // not on the request's time: on the alarm's
    expect(alarms).toHaveLength(1);
    expect(alarms[0]! - Date.now()).toBeGreaterThan(0);
    expect(alarms[0]! - Date.now()).toBeLessThanOrEqual(10_000);

    later(10_000);
    await o.alarm();
    expect(world.resumes).toBe(1);
    expect(after.bank.transfers).toHaveLength(1);
    expect(resumeRows(sdb)).toEqual([]);
    later(3_600_000);
    await o.alarm();
    expect(world.resumes).toBe(1);
    expect(after.bank.transfers).toHaveLength(1);
  });

  it("started with nothing stuck: no alarm is set, and a call that may pay leaves nothing behind when it ends", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const { s, sdb, alarms } = objectStorage();
    world.make = () => real(c.host);
    const o = await object(s);
    expect((await o.call(A, "status", [])).ok).toBe(true);
    expect(alarms).toEqual([]);
    expect((await o.call(A, "approve", [faceId(c, p)])).ok).toBe(true);
    expect(c.bank.transfers).toHaveLength(1);
    expect(resumeRows(sdb)).toEqual([]);
    later(10 * 60_000);
    await o.alarm();
    expect(world.resumes).toBe(0);
  });

  it("an approve that dies part-way leaves its watch armed in storage; the next object's alarm resumes it, once", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const { s, sdb, alarms } = objectStorage();
    // The first object: the approval is stored, then the object dies (its answer never comes).
    world.make = () => ({ ...real(c.host), api: { approve: async (a) => { await processAssertion(c.db, { ticket: "engine", kind: "assertion", proposal_id: null, body: JSON.stringify(a), received_at: new Date().toISOString() }); return new Promise(() => {}); } } });
    const first = await object(s);
    void first.call(A, "approve", [faceId(c, p)]);
    await vi.waitFor(() => expect(statusOf(c.db, p.id)).toBe("APPROVED"));
    const armed = resumeRows(sdb);
    expect(armed).toHaveLength(1);
    expect(armed[0]!.key).toMatch(/^call:/);
    expect(alarms.at(-1)).toBe(armed[0]!.due);

    // A new object over the same storage (a deploy, an eviction); the alarm comes when the watch is due.
    const after = c.hostOver(c.db);
    world.make = () => real(after.host);
    const o = await object(s);
    vi.setSystemTime(new Date(armed[0]!.due + 1));
    await o.alarm();
    expect(world.resumes).toBe(1);
    expect(after.bank.transfers).toHaveLength(1);
    expect(statusOf(c.db, p.id)).toBe("EXECUTED");
    expect(resumeRows(sdb)).toEqual([]);
  });

  it("the alarm's resume and the requests share the engine's one queue: resume, retry and approve at once pay once", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    await approvedThenDied(c, p);
    const { s } = objectStorage();
    const after = c.hostOver(c.db);
    world.make = () => real(after.host);
    const o = await object(s);
    expect((await o.call(A, "status", [])).ok).toBe(true);
    later(10_000);
    const [, retried, approved] = await Promise.all([o.alarm(), o.call(A, "retry", [p.id]), o.call(A, "approve", [faceId(c, p)])]);
    expect(world.resumes).toBe(1);
    expect(retried).toMatchObject({ ok: true, value: { status: expect.stringMatching(/^(retried|nothing_to_retry)$/) } });
    expect(approved).toMatchObject({ ok: true, value: { status: "already" } });
    expect(after.bank.transfers).toHaveLength(1);
    expect(creates(after.bank)).toBe(1);
  });

  it("a call still running when its watch comes due is not resumed under it: looked at again later, no alarm storm", async () => {
    const { s, sdb, alarms } = objectStorage();
    let release = (_: unknown) => {};
    const gate = new Promise((r) => { release = r; });
    world.make = () => ({ api: { approve: async () => gate as never }, resume: async () => { world.resumes++; return { resumed: [], stuck: [], waiting: [], settled: null }; }, pending: () => ({ stuck: [], waiting: [] }) });
    const o = await object(s);
    const running = o.call(A, "approve", [{ proposal_id: "P-0001" }]);
    await vi.waitFor(() => expect(resumeRows(sdb)).toHaveLength(1));
    const due = resumeRows(sdb)[0]!.due;
    vi.setSystemTime(new Date(due + 1));
    await o.alarm();
    expect(world.resumes).toBe(0);
    const bumped = resumeRows(sdb)[0]!.due;
    expect(bumped).toBeGreaterThan(Date.now());
    expect(alarms.at(-1)).toBe(bumped);
    release({ status: "approved", message: "ok", settled: null });
    expect((await running).ok).toBe(true);
    expect(resumeRows(sdb)).toEqual([]);
  });

  it("still stuck after a resume: tried again later each time, doubling up to an hour; once cleared, the tries start over", async () => {
    const { s, sdb } = objectStorage();
    let stuck = ["P-0001"];
    world.make = () => ({ api: { status: async () => ({}) as never }, resume: async () => { world.resumes++; return { resumed: [], stuck, waiting: [], settled: null }; }, pending: () => ({ stuck, waiting: [] }) });
    const o = await object(s);
    expect((await o.call(A, "status", [])).ok).toBe(true);
    const gaps: number[] = [];
    for (let i = 0; i < 9; i++) {
      const [row] = resumeRows(sdb);
      vi.setSystemTime(new Date(row!.due));
      await o.alarm();
      gaps.push(Math.round((resumeRows(sdb)[0]!.due - row!.due) / 1000) * 1000);
    }
    expect(world.resumes).toBe(9);
    expect(gaps).toEqual([60_000, 120_000, 240_000, 480_000, 960_000, 1_920_000, 3_600_000, 3_600_000, 3_600_000]);
    // A due-time not yet reached: the alarm does not resume early.
    await o.alarm();
    expect(world.resumes).toBe(9);
    stuck = [];
    vi.setSystemTime(new Date(resumeRows(sdb)[0]!.due));
    await o.alarm();
    expect(world.resumes).toBe(10);
    expect(resumeRows(sdb)).toEqual([]);
    expect(sdb.prepare("SELECT value FROM do_state WHERE key = 'resume_tries'").all()).toEqual([]);
  });

  it("an approved payment the resume finds waiting in its cancel window is kept for the alarm that pays windows", async () => {
    const { s, sdb, alarmAt } = objectStorage();
    const until = new Date(Date.now() + 20 * 60_000).toISOString();
    world.make = () => ({ api: { status: async () => ({}) as never }, resume: async () => { world.resumes++; return { resumed: [], stuck: [], waiting: [{ proposal_id: "P-0007", not_before: until }], settled: null }; }, pending: () => ({ stuck: [], waiting: [{ proposal_id: "P-0007", not_before: until }] }) });
    const o = await object(s);
    expect((await o.call(A, "status", [])).ok).toBe(true);
    expect(sdb.prepare("SELECT key, value FROM do_state WHERE key LIKE 'window:%'").all()).toEqual([{ key: "window:P-0007", value: until }]);
    expect(alarmAt()).toBe(Date.parse(until));
    expect(world.resumes).toBe(0);
  });

  it("an object no company has called yet: the alarm finds no company and does nothing", async () => {
    const { s } = objectStorage();
    world.make = () => ({ api: {}, resume: async () => { world.resumes++; return { resumed: [], stuck: [], waiting: [], settled: null }; }, pending: () => ({ stuck: [randomUUID()], waiting: [] }) });
    const o = await object(s);
    later(60_000);
    await o.alarm();
    expect(world.resumes).toBe(0);
  });
});
