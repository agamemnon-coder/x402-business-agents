// The canary tripwire and a restart's resume (money-path review, item 6). A payment whose document a canary was found in
// after it was approved and began (src/policy/canary.ts canaryHold): a fresh run is refused before anything reaches the
// bank; but a restart's resume of a payout left SUBMITTING, its answer lost, still looks the payout up by its request id
// and adopts what the bank made (which moves no money), so an ambiguous payout is settled, never left open and never paid
// twice. Only a fresh send is refused, immediately before the create (the executors' refuseIfHeld). The real engine
// (src/engine/host.ts) on an in-memory ledger, the stand-in bank (test money), a software passkey; no network.
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank, type BankStore } from "../src/engine/standInBank.js";
import { execute } from "../src/executors/index.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { CANARY_TRIPPED, documentOf, tripCanary } from "../src/policy/canary.js";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import type { VaultSink } from "../src/vault/sink.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { marked } from "./support/markedLedger.js";
import { supplierWorld } from "./support/supplierWorld.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { chaos.at = null; });

const RP = "engine.example.invalid";
const ORIGIN = `https://${RP}`;
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const count = (db: DB, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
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

function company() {
  const db = openDb(":memory:");
  const docs = memoryDocs();
  useDocStore(db, docs);
  const bankStore: BankStore & { text: string | null } = { text: null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const vault = memoryVault();
  const hostOver = (ledger: DB, kept?: ReturnType<typeof standInBank>) => {
    useDocStore(ledger, docs);
    const bank = kept ?? standInBank(bankStore);
    const host = new EngineHost({
      db: ledger, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => bankStore.save(bankToText(bank)),
      rp: { rpId: RP, origin: ORIGIN }, company: { name: "Canary Resume Co", lang: "en" }, vault, feed: null,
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

/** A copy of the ledger as it was at this instant, as a process that dies now leaves it. */
function imageOf(db: DB): DB {
  const ledger = new Database(db.serialize()) as unknown as DB;
  ledger.pragma("foreign_keys = ON");
  return ledger;
}

/** In the crashed ledger: an agent deciding on the payment's document later carried a canary (src/agents/loop.ts records it). */
function tripOnDocumentOf(ledger: DB, proposalId: string): void {
  const terms = JSON.parse((ledger.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as unknown;
  const doc = documentOf(ledger, terms);
  expect(doc).toMatch(/^[0-9a-f]{64}$/);
  tripCanary(ledger, { agent: "checker", where: "agent_text", documentSha256: doc, hit: { id: "canary-de-1", rail: "iban", last4: "9999" } });
}

/** The ledger as it was when the process died at `point`, with a canary found since in the payment's document. */
async function crashedThenTripped(c: Company, point: string, then = tripOnDocumentOf) {
  const p = await waitingForCfo(c);
  let image: DB | null = null;
  chaos.at = (at) => { if (at === point) { image = imageOf(c.db); throw new Error("killed"); } };
  await c.host.approve(faceId(c, p));
  chaos.at = null;
  const ledger = image! as DB;
  expect(statusOf(ledger, p.id)).toBe("EXECUTING");
  then(ledger, p.id);
  return { p, ledger };
}
/** The refusals immediately before a create, for a canary, at this step. */
const held = (ledger: DB, before: "conversion" | "transfer") => count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.held_before_create' AND json_extract(payload_json, '$.before') = ? AND json_extract(payload_json, '$.reason') LIKE 'canary_tripped%'", before);

describe("a canary found after a payout began, and a restart's resume", { timeout: 60_000 }, () => {
  it("the bank made the transfer and the answer was lost: the resume still looks it up and adopts it; nothing is sent again", async () => {
    const c = company();
    const { p, ledger } = await crashedThenTripped(c, "transfer:after-create");
    expect(c.bank.transfers).toHaveLength(1);
    const resumed = await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail: c.bank, sim: c.bank }));
    expect(resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(c.bank.transfers).toHaveLength(1);
    expect(count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'")).toBe(1);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "PAID", transfer_id: c.bank.transfers[0]!.id }]);
    // The trip stands on the record (and on /health) for a person to look at.
    expect(count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = ?", CANARY_TRIPPED)).toBeGreaterThanOrEqual(1);
  });

  it("nothing reached the bank: the resume looks it up, finds nothing, and refuses the fresh send immediately before the create", async () => {
    const c = company();
    const { p, ledger } = await crashedThenTripped(c, "transfer:after-insert");
    const after = c.hostOver(ledger);
    expect(after.bank.transfers).toHaveLength(0);
    const resumed = await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail: after.bank, sim: after.bank }));
    expect(resumed).toEqual([{ id: p.id, outcome: expect.stringMatching(/canary_tripped/) }]);
    expect(after.bank.transfers).toHaveLength(0);
    expect(count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.held_before_create' AND json_extract(payload_json, '$.reason') LIKE 'canary_tripped%'")).toBe(1);
    expect(statusOf(ledger, p.id)).toBe("FAILED");
    // A later run is a fresh run: refused before any outside call, and still nothing is sent.
    await expect(execute(ledger, p.id, undefined, undefined, { rail: after.bank, sim: after.bank })).rejects.toThrow(/canary_tripped/);
    expect(after.bank.transfers).toHaveLength(0);
  });
});

describe("an invoice payment's conversion step on a resume (src/executors/invoicePayment.ts)", () => {
  it("nothing converted yet: the lookup finds nothing and the fresh conversion is refused before its create", async () => {
    const c = company();
    const { p, ledger } = await crashedThenTripped(c, "conversion:before");
    const after = c.hostOver(ledger);
    const conversions = after.bank.conversions.length;
    const resumed = await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail: after.bank, sim: after.bank }));
    expect(resumed).toEqual([{ id: p.id, outcome: expect.stringMatching(/canary_tripped/) }]);
    expect(after.bank.conversions).toHaveLength(conversions);
    expect(after.bank.transfers).toHaveLength(0);
    expect(held(ledger, "conversion")).toBe(1);
  });

  it("the conversion made and its answer lost: adopted by its request id, then the fresh payout is refused", async () => {
    const c = company();
    const { p, ledger } = await crashedThenTripped(c, "conversion:after-call");
    const made = c.bank.conversions.length;
    expect(made).toBeGreaterThan(0);
    const resumed = await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail: c.bank, sim: c.bank }));
    expect(resumed).toEqual([{ id: p.id, outcome: expect.stringMatching(/canary_tripped/) }]);
    expect(c.bank.conversions).toHaveLength(made);
    expect(count(ledger, "SELECT COUNT(*) AS n FROM fx_conversions")).toBe(1);
    expect(c.bank.transfers).toHaveLength(0);
    expect(held(ledger, "transfer")).toBe(1);
  });
});

const ZEELAND = `Zeeland Verpakkingen B.V.
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ZV-8001
Factuurdatum: 05-11-2026
Vervaldatum: 05-12-2026
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: NL91 ABNA 0417 1643 00
BIC: ABNANL2A
Betalingskenmerk: ZV-8001`;

describe("a supplier payment on a resume (src/executors/supplierPayment.ts)", () => {
  /** An approved supplier payment run until the payout create, where the process dies: before the bank is asked, or after it made the transfer. */
  async function crashedAtCreate(when: "before" | "after", then = tripOnDocumentOf) {
    const w = await supplierWorld(new Date("2026-11-10T09:00:00Z"));
    const { proposalId } = await w.approvedPayment(ZEELAND, "zv-8001.pdf");
    const create = w.awx.createPayoutTransfer.bind(w.awx);
    let image: DB | null = null;
    w.awx.createPayoutTransfer = async (t) => {
      if (when === "after") await create(t);
      image = permitTypedApprovals(imageOf(w.db)); // as the world's own in-memory ledger (test/support/supplierWorld.ts)
      throw new Error("killed");
    };
    await expect(executeSupplierPayment(w.db, w.awx, null, proposalId)).rejects.toThrow(/killed/);
    w.awx.createPayoutTransfer = create;
    const ledger = image! as DB;
    expect(statusOf(ledger, proposalId)).toBe("EXECUTING");
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    then(ledger, proposalId);
    return { w, proposalId, ledger };
  }

  it("the bank made the transfer and the answer was lost: the resume looks it up and adopts it; nothing is sent again", async () => {
    const { w, proposalId, ledger } = await crashedAtCreate("after");
    expect(w.awx.transfers).toHaveLength(1);
    const resumed = await resumeInterrupted(ledger, async (d, id) => { await executeSupplierPayment(d, w.awx, null, id); });
    expect(resumed).toEqual([{ id: proposalId, outcome: "EXECUTED" }]);
    expect(w.awx.transfers).toHaveLength(1);
    expect(count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'")).toBe(1);
    w.done();
  });

  it("nothing reached the bank: the lookup finds nothing and the fresh send is refused immediately before the create", async () => {
    const { w, proposalId, ledger } = await crashedAtCreate("before");
    expect(w.awx.transfers).toHaveLength(0);
    const resumed = await resumeInterrupted(ledger, async (d, id) => { await executeSupplierPayment(d, w.awx, null, id); });
    expect(resumed).toEqual([{ id: proposalId, outcome: expect.stringMatching(/canary_tripped/) }]);
    expect(w.awx.transfers).toHaveLength(0);
    expect(held(ledger, "transfer")).toBe(1);
    w.done();
  });

  // 24 Dec 2026 (src/db/accountMark.ts): the same where the ledger's accounts are kept under the company's key and it is away.
  it("the company's key away: a payout the bank has is looked up by its request id and adopted; one it does not have is not sent", async () => {
    for (const when of ["after", "before"] as const) {
      const { w, proposalId, ledger } = await crashedAtCreate(when, keyAway);
      const asked = vi.spyOn(w.awx, "findTransferByRequestIdStrict"), at = w.awx.transfers.length;
      const resumed = await resumeInterrupted(ledger, async (d, id) => { await executeSupplierPayment(d, w.awx, null, id); });
      expect(resumed).toEqual([{ id: proposalId, outcome: when === "after" ? "EXECUTED" : expect.stringMatching(NOT_COMPARED) }]);
      expect(asked).toHaveBeenCalledWith(requestIdOf(ledger));
      expect(w.awx.transfers).toHaveLength(at);
      expect(notCompared(ledger)).toBe(when === "after" ? 0 : 1);
      w.done();
    }
  });
});

/** In the crashed ledger: its accounts are kept under the company's key, and that key is away when the engine starts again. */
const keyAway = (ledger: DB): void => { marked(ledger).away(); };
const NOT_COMPARED = /could not be compared|could not be read/;
const requestIdOf = (ledger: DB) => (ledger.prepare("SELECT request_id AS id FROM transfers").get() as { id: string }).id;
const notCompared = (ledger: DB) => count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.held_before_create'");

describe("the company's key away on a restart (24 Dec 2026, src/db/accountMark.ts)", () => {
  it("a payout whose answer was lost is looked up by its request id and adopted; nothing is sent again", async () => {
    const c = company(), { p, ledger } = await crashedThenTripped(c, "transfer:after-create", keyAway);
    const asked = vi.spyOn(c.bank, "findTransferByRequestIdStrict");
    const resumed = await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail: c.bank, sim: c.bank }));
    expect(resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(asked).toHaveBeenCalledWith(requestIdOf(ledger));
    expect(c.bank.transfers).toHaveLength(1);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "PAID", transfer_id: c.bank.transfers[0]!.id }]);
  });

  it("nothing reached the bank: it is asked by request id and receives no create, on the resume or on a later run", async () => {
    const c = company(), { p, ledger } = await crashedThenTripped(c, "transfer:after-insert", keyAway);
    const { bank } = c.hostOver(ledger), asked = vi.spyOn(bank, "findTransferByRequestIdStrict"), create = vi.spyOn(bank, "createTransfer");
    const run = (d: DB, id: string) => execute(d, id, undefined, undefined, { rail: bank, sim: bank });
    expect(await resumeInterrupted(ledger, run)).toEqual([{ id: p.id, outcome: expect.stringMatching(NOT_COMPARED) }]);
    expect(asked).toHaveBeenCalledWith(requestIdOf(ledger));
    expect(notCompared(ledger)).toBe(1);
    // The row stays open: what the first run sent is never taken for "nothing there".
    expect(ledger.prepare("SELECT status FROM transfers").all()).toEqual([{ status: "SUBMITTING" }]);
    await expect(run(ledger, p.id)).rejects.toThrow(NOT_COMPARED);
    expect(create).not.toHaveBeenCalled();
  });

  it("nothing begun yet, signed and waiting: refused before anything outside is asked, and recorded as blocked with the reason", async () => {
    const c = company(), p = await waitingForCfo(c);
    let image: DB | null = null;
    // Approved, and the process dies before its first call.
    const before = vi.spyOn(c.bank, "balances").mockImplementation(async () => { image ??= imageOf(c.db); throw new Error("killed"); });
    await c.host.approve(faceId(c, p)).catch(() => undefined);
    before.mockRestore();
    const ledger = image! as DB;
    expect(statusOf(ledger, p.id)).toBe("APPROVED");
    keyAway(ledger);
    const { bank } = c.hostOver(ledger), asked = [vi.spyOn(bank, "balances"), vi.spyOn(bank, "createTransfer"), vi.spyOn(bank, "findTransferByRequestIdStrict")];
    await expect(execute(ledger, p.id, undefined, undefined, { rail: bank, sim: bank })).rejects.toThrow(NOT_COMPARED);
    for (const x of asked) expect(x).not.toHaveBeenCalled();
    expect(count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'execution.blocked' AND subject = ?", p.id)).toBe(1);
  });
});
