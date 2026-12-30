// What is asked after the wait for the copy of the audit log, right before a bank (cloud/node-host/azure/auditCopyLast.ts and
// cloud/src/engine/auditCopied.ts copyAtRail). The executors ask their last questions before that wait, so each of their answers
// can be out of date once it is over. Here every one of them changes during the wait, in the real executors behind the real
// routed rail, and the bank must then be asked nothing. Both banks are stand-ins; test money only; no network.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askedLast, NOT_FOUND_WORDS } from "../cloud/node-host/azure/auditCopyLast.js";
import { copyAtRail } from "../cloud/src/engine/auditCopied.js";
import type { AtRail } from "../cloud/src/engine/awxWire.js";
import type { Sql } from "../cloud/src/store.js";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { RoutedRail, type ActGuard, type RouteRow, type RouteStore } from "../src/airwallex/routedRail.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { SANCTIONS_SCHEMA, type SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeAsOneAirwallexBatch } from "../src/executors/airwallexBatch.js";
import { executeFxConversion } from "../src/executors/fxConversion.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { tripCanary } from "../src/policy/canary.js";
import { guardKeys } from "../src/policy/guardHold.js";
import { proposeFxConversion } from "../src/treasury/advisor.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { UK } from "./fakes/fxInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { approveSigned } from "./support/signedApproval.js";
import { parserOnly, supplierWorld } from "./support/supplierWorld.js";

const LICENCE = readFileSync("fixtures/stockline-licence-SLL-2026-11.txt", "utf8");
const start = new Date();
type What = "transfer" | "conversion" | "batch";
interface World { db: DB; id: string; pay: () => Promise<unknown>; sent: () => string[] }

let clock: Date, dir: string;
/** Called while the copy is awaited, at each create. */
let waiting: ((what: What) => void) | null;
const ends: (() => void)[] = [];
beforeEach(() => { clock = start; waiting = null; dir = mkdtempSync(join(tmpdir(), "copy-last-")); });
afterEach(() => { useSanctionsList(null); for (const e of ends.splice(0)) e(); rmSync(dir, { recursive: true, force: true }); });

const now = () => clock;
const guard: ActGuard = { blocked: async () => null, sendable: async () => undefined, spend: async () => true, release: async () => undefined };
/** Both banks behind the rail a company's engine has, and the copy's wait where the host puts it. */
function railOf(db: DB, awx: FakeAirwallex, batches?: FakeBatchTransfers): RoutedRail {
  const routes = new Map<string, RouteRow>(), stop: AtRail = async () => null;
  let what: What = "transfer";
  const around = copyAtRail({ db, sql: {} as Sql, guard, copy: { refusal: async () => null, after: async () => undefined, atRail: async () => { waiting?.(what); return null; }, last: (w, ref) => askedLast(db, w, ref, now()) } })(stop);
  const store: RouteStore = { get: (k) => routes.get(k) ?? (/^(ben|quote|tr):/.test(k) ? { bank: "airwallex", twin: null } : null), set: (k, r) => { routes.set(k, r); } };
  return new RoutedRail(awx as never, new FakeAirwallex() as never, store, guard, batches, undefined, (w, ref, bank) => { what = w; return around(w, ref, bank); });
}
const creates = (awx: FakeAirwallex) => awx.calls.filter((c) => /^create(Conversion|ConversionAny|Transfer|PayoutTransfer)$/.test(c));
const held = (db: DB) => (db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'transfer.held_before_create'").all() as { p: string }[]).map((r) => JSON.parse(r.p) as { before: string; checked: string; reason: string });
const expiry = (w: World) => new Date((JSON.parse((w.db.prepare("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?").get(w.id) as { t: string }).t) as { expires_at: string }).expires_at);

async function invoiceWorld(): Promise<World> {
  const db = openDb(":memory:"), awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(LICENCE), LICENCE, start);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const id = out.proposal.proposal_id, rail = railOf(db, awx);
  approveSigned(db, id, start);
  return { db, id, sent: () => creates(awx), pay: () => rail.within("airwallex", () => executeInvoicePayment(db, rail, null, id, now)) };
}
/** One in pounds, with a conversion first. */
async function supplierPounds(): Promise<World> {
  const w = await supplierWorld(start, { passkeys: true });
  ends.push(() => { w.done(); });
  const { proposalId: id, terms } = await w.approvedPayment(UK, "uk.pdf");
  expect(terms.conversion).toBeTruthy();
  const rail = railOf(w.db, w.awx as unknown as FakeAirwallex);
  w.awx.calls.length = 0;
  return { db: w.db, id, sent: () => creates(w.awx as unknown as FakeAirwallex), pay: () => rail.within("airwallex", () => executeSupplierPayment(w.db, rail, null, id, now)) };
}
async function batchWorld(): Promise<World & { batches: FakeBatchTransfers; lines: string[] }> {
  const db = openDb(":memory:"), awx = new FakeAirwallex(), batches = new FakeBatchTransfers(), ids: string[] = [];
  await seedTreasury(db, awx, awx);
  setSetting(db, "treasury", "eur_floor", "1000.00");
  setSetting(db, "treasury", "eur_obligations", "0.00");
  const other = EN.replace(/BTX-2026-21/g, "BTX-2026-42").replace("1,554.62", "1,480.00").replace("295.38", "281.20").replace("1,850.00", "1,761.20");
  for (const text of [EN, other]) {
    const got = await ingestDocument(db, { dir, reader: parserOnly, now: () => start }, { bytes: await pdfOf(text), filename: "invoice.pdf", source: "upload" });
    if (got.kind !== "invoice") throw new Error(got.kind);
    ids.push(got.invoice.id);
  }
  const id = (await payApInvoices(db, awx, ids, start)).batch!.proposal_id, rail = railOf(db, awx, batches);
  approveSigned(db, id, start);
  const lines = (db.prepare("SELECT proposal_id AS p FROM batch_lines WHERE batch_id = ? ORDER BY position").all(id) as { p: string }[]).map((r) => r.p);
  expect(lines).toHaveLength(2);
  return {
    db, id, batches, lines,
    sent: () => batches.calls.filter((c) => c === "addItems" || c === "submitBatch"),
    pay: () => rail.within("airwallex", () => executeAsOneAirwallexBatch(db, { batches: rail.batches!, rail }, id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" }, now })),
  };
}

const setting = (db: DB, key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
const list = (name: string): SanctionsDataset => ({
  schema: SANCTIONS_SCHEMA, version: "made up", built_at: start.toISOString(), entries: [{ id: "EU.9100.01", list: "EU", type: "entity", names: [name], countries: [] }],
  sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: start.toISOString(), fetched_at: start.toISOString(), sha256: "0".repeat(64), bytes: 1, entries: 1 }],
});
const vendor = (w: World) => (JSON.parse((w.db.prepare("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?").get(w.id) as { t: string }).t) as { beneficiary_name: string }).beneficiary_name;

/** A conversion the treasury would suggest, and the forecast it stands in: only what filing it reads. */
const SUGGESTED = { buy_currency: "USD", buy_cents: 50_000, sell_currency: "EUR", sell_cents: 46_000, sell_max_cents: 46_460, eur_cents: 46_000, rate: "0.92", rate_at: start.toISOString(), rate_source: "stand-in", reason: "made up" } as Parameters<typeof proposeFxConversion>[1];
const FORECAST = { as_of: "2026-11-26", currencies: [{ currency: "EUR", min_closing_cents: 100_000_000, floor_cents: 0 }] } as Parameters<typeof proposeFxConversion>[2];

/** What changes while the copy is awaited, and the words the payment is then held with. */
const CHANGES: [string, (w: World) => void, RegExp][] = [
  ["the signed window ends", (w) => { clock = expiry(w); }, /^the approved terms expired at .*it needs a new approval$/],
  ["the payee's account on file is replaced", (w) => { w.db.prepare("UPDATE beneficiaries SET status = 'REPLACED'").run(); }, /^submit_seal: the signed payee .* is no longer the active account/],
  ["the treasury agent is paused", (w) => { setting(w.db, "pause.treasury", "on"); }, /^the treasury agent is paused by the CFO/],
  ["the company's limit over every way of paying is lowered", (w) => { setting(w.db, "limits.all_rails_day", "0.01"); }, /^all_rails_day: /],
  ["Sentinel Guard holds the payment", (w) => { setting(w.db, guardKeys.hold(w.id), "on"); }, /held by Sentinel Guard/],
  ["the payee comes on the sanctions list", (w) => { useSanctionsList(list(vendor(w))); }, /^sanctions_hit: /],
  ["the key that signed it is revoked", (w) => { w.db.prepare("UPDATE passkeys SET status = 'REVOKED'").run(); }, /revoked/],
];

describe("what changes while the copy is awaited right before the bank", () => {
  it("nothing: each kind of payment is sent once", async () => {
    let asked: What[] = [];
    waiting = (what) => { asked.push(what); clock = new Date(clock.getTime() + 1_000); };
    const one = await invoiceWorld();
    await one.pay();
    expect([one.sent(), asked, held(one.db)]).toEqual([["createTransfer"], ["transfer"], []]);
    asked = [];
    const pounds = await supplierPounds();
    await pounds.pay();
    expect([pounds.sent(), asked, held(pounds.db)]).toEqual([["createConversionAny", "createPayoutTransfer"], ["conversion", "transfer"], []]);
    asked = [];
    const batch = await batchWorld();
    expect(await batch.pay()).toMatchObject({ outcome: "SUBMITTED" });
    expect([batch.sent(), asked, held(batch.db)]).toEqual([["addItems", "submitBatch"], ["batch", "batch"], []]);
  });

  it.each(CHANGES)("an invoice payment, and %s: nothing is sent, and it is closed as never sent", async (_, change, words) => {
    const w = await invoiceWorld();
    waiting = () => { change(w); };
    await expect(w.pay()).rejects.toThrow(words);
    expect(w.sent()).toEqual([]);
    expect(held(w.db)).toEqual([expect.objectContaining({ before: "transfer", checked: "rail", reason: expect.stringMatching(words) as string })]);
    expect(w.db.prepare("SELECT status, failure_type FROM transfers").all()).toEqual([{ status: "CANCELLED", failure_type: "held_by_purser" }]);
  });

  it.each(CHANGES)("a supplier payment in pounds, and %s: its conversion is not made, and its payout is not sent", async (_, change, words) => {
    for (const at of ["conversion", "transfer"] as const) {
      clock = start;
      useSanctionsList(null);
      const w = await supplierPounds();
      waiting = (what) => { if (what === at) change(w); };
      await expect(w.pay(), at).rejects.toThrow(words);
      expect(w.sent(), at).toEqual(at === "conversion" ? [] : ["createConversionAny"]);
      expect(held(w.db).map((h) => h.before)).toEqual([at]);
    }
  });

  it.each<[string, (w: World & { lines: string[] }) => void, RegExp]>([
    ["the signed window ends", (w) => { clock = expiry(w); }, /^P-\S+: the approved terms expired at/],
    ["the second line's invoice is rejected", (w) => { w.db.prepare("UPDATE ap_invoices SET status = 'rejected' WHERE proposal_id = ?").run(w.lines[1]); }, /was rejected; nothing is sent for it/],
    ["a canary is found in the second line's document", (w) => {
      const { d } = w.db.prepare("SELECT doc_sha256 AS d FROM ap_invoices WHERE proposal_id = ?").get(w.lines[1]) as { d: string };
      tripCanary(w.db, { agent: "checker", where: "agent_text", documentSha256: d, hit: { id: "canary-nl-1", rail: "iban", last4: "0001" } });
    }, /canary_tripped/],
    ["the key that signed the batch is revoked", (w) => { w.db.prepare("UPDATE passkeys SET status = 'REVOKED'").run(); }, /revoked/],
  ])("a batch about to be submitted, and %s: it is not submitted", async (_, change, words) => {
    const w = await batchWorld();
    let asked = 0;
    waiting = () => { if (++asked === 2) change(w); };
    await expect(w.pay()).rejects.toThrow(words);
    expect(w.sent()).toEqual(["addItems"]);
    expect([...w.batches.batches.values()].map((b) => b.batch.status)).toEqual(["DRAFTING"]);
    expect(held(w.db)).toEqual([expect.objectContaining({ before: "batch", checked: "rail", reason: expect.stringMatching(words) as string })]);
    // A later run submits nothing on that signature either.
    waiting = null;
    await w.pay().catch(() => undefined);
    expect(w.sent()).toEqual(["addItems"]);
  });

  it("a batch whose window ends before its lines are added: no line is added", async () => {
    const w = await batchWorld();
    waiting = () => { clock = expiry(w); };
    await expect(w.pay()).rejects.toThrow(/the approved terms expired at/);
    expect(w.sent()).toEqual([]);
  });

  it("a conversion the CFO signed by itself, and its window ends or the agent is paused: nothing is converted", async () => {
    for (const [change, words] of [[null, null], [(w: World) => { clock = expiry(w); }, /the approved terms expired at/], [(w: World) => { setting(w.db, "pause.treasury", "on"); }, /paused by the CFO/]] as const) {
      clock = start;
      const db = openDb(":memory:"), awx = new FakeAirwallex();
      await seedTreasury(db, awx, awx);
      setSetting(db, "human", "eur_obligations", "0.00");
      setting(db, "treasury.fx_threshold_eur", "1.00");
      const id = proposeFxConversion(db, SUGGESTED, FORECAST, start).proposal_id, rail = railOf(db, awx);
      approveSigned(db, id, start);
      const w: World = { db, id, sent: () => creates(awx), pay: () => rail.within("airwallex", () => executeFxConversion(db, rail, id, now)) };
      waiting = () => { change?.(w); };
      if (words) await expect(w.pay()).rejects.toThrow(words); else expect(await w.pay()).toMatchObject({ outcome: "EXECUTED" });
      expect(w.sent()).toEqual(words ? [] : ["createConversionAny"]);
    }
  });

  it("a create nobody finds the signed payment of, or of a kind nobody knows: nothing is sent", async () => {
    const w = await invoiceWorld();
    for (const what of ["transfer", "conversion", "batch"] as const) expect(askedLast(w.db, what, "00000000-0000-4000-8000-000000000001", start)).toBe(NOT_FOUND_WORDS);
    const { r } = w.db.prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals WHERE proposal_id = ?").get(w.id) as { r: string };
    // Signed, but not under way.
    expect(askedLast(w.db, "transfer", r, start)).toBe(NOT_FOUND_WORDS);
    w.db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(w.id);
    expect(askedLast(w.db, "transfer", r, start)).toBeNull();
    w.db.prepare("UPDATE proposals SET kind = 'something_else' WHERE proposal_id = ?").run(w.id);
    expect(askedLast(w.db, "transfer", r, start)).toBe(NOT_FOUND_WORDS);
  });
});
