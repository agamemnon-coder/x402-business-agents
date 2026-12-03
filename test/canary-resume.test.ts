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
import { CANARY_TRIPPED, documentOf, tripCanary } from "../src/policy/canary.js";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import type { VaultSink } from "../src/vault/sink.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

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

/** The ledger as it was when the process died at `point`, with a canary found since in the payment's document. */
async function crashedThenTripped(c: Company, point: string) {
  const p = await waitingForCfo(c);
  let image: Buffer | null = null;
  chaos.at = (at) => { if (at === point) { image = c.db.serialize(); throw new Error("killed"); } };
  await c.host.approve(faceId(c, p));
  chaos.at = null;
  const ledger = new Database(image!) as unknown as DB;
  ledger.pragma("foreign_keys = ON");
  expect(statusOf(ledger, p.id)).toBe("EXECUTING");
  const terms = JSON.parse((ledger.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json) as unknown;
  const doc = documentOf(ledger, terms);
  expect(doc).toMatch(/^[0-9a-f]{64}$/);
  // An agent deciding on the same document later carried a canary account (src/agents/loop.ts records such a trip).
  tripCanary(ledger, { agent: "checker", where: "agent_text", documentSha256: doc, hit: { id: "canary-de-1", rail: "iban", last4: "9999" } });
  return { p, ledger };
}

describe("a canary found after a payout began, and a restart's resume", () => {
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
