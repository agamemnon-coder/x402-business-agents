// A batch that is never submitted any more and whose draft stayed at Airwallex (src/executors/batchDrafts.ts), finished by the
// hourly reconciliation of the company's engine as Purser Cloud runs it (src/engine/awxActions.ts over EngineHost): the draft is
// deleted, the payout rows close and the bills are free, once Airwallex may be used again; and what is not a draft any more, or
// may still be tried again, is left as it is. The case it was found with: Airwallex switched off while a host's copy of the
// audit log was awaited. And a batch whose record never got Airwallex's id, made there or not. Both banks are stand-ins; test money only; no network.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askCopy } from "../cloud/src/engine/auditCopied.js";
import type { Sql } from "../cloud/src/store.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { AirwallexBatchRest, FakeBatchTransfers, notFoundThere } from "../src/airwallex/batchTransfers.js";
import { gatewayApi, type GatewayAnswer } from "../src/airwallex/gateway.js";
import { RoutedRail, type ActGuard } from "../src/airwallex/routedRail.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { syncPayments } from "../src/ap/pay.js";
import { useDocStore } from "../src/ap/docStore.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { airwallexActions, memoryActStore } from "../src/engine/awxActions.js";
import { EngineHost } from "../src/engine/host.js";
import { executeAsOneAirwallexBatch } from "../src/executors/airwallexBatch.js";
import { finishDrafts } from "../src/executors/batchDrafts.js";
import type { OutsidePayouts } from "../src/payouts/outside.js";
import { replacementRequestId } from "../src/payouts/requestId.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { approveSigned } from "./support/signedApproval.js";
import { parserOnly } from "./support/supplierWorld.js";

const start = new Date("2026-12-07T09:00:00Z"), HOUR = 3_600_000;
let clock: Date, dir: string;
const now = () => clock;
beforeEach(() => { clock = start; dir = mkdtempSync(join(tmpdir(), "drafts-left-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** A signed batch of two bills, its engine, and Airwallex, which may be off; `copy`: what happens while the host's copy is awaited, the n-th time. */
async function world(copy: ((n: number) => string | null) | null = null) {
  const db = openDb(":memory:"), awx = new FakeAirwallex(), batches = new FakeBatchTransfers(), ids: string[] = [];
  const kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => kept.get(path)! });
  const store = memoryActStore(), released: string[] = [];
  const may: { off: string | null } = { off: null };
  const guard: ActGuard = { blocked: async () => may.off, sendable: async () => undefined, spend: async () => true, release: async (k) => { released.push(k); } };
  await seedTreasury(db, awx, awx);
  setSetting(db, "treasury", "eur_floor", "1000.00");
  setSetting(db, "treasury", "eur_obligations", "0.00");
  for (const text of [EN, EN.replace(/BTX-2026-21/g, "BTX-2026-42").replace("1,554.62", "1,480.00").replace("295.38", "281.20").replace("1,850.00", "1,761.20")]) {
    const got = await ingestDocument(db, { dir, reader: parserOnly, now }, { bytes: await pdfOf(text), filename: "invoice.pdf", source: "upload" });
    if (got.kind !== "invoice") throw new Error(got.kind);
    ids.push(got.invoice.id);
  }
  const id = (await payApInvoices(db, awx, ids, start)).batch!.proposal_id;
  approveSigned(db, id, start);
  for (const b of db.prepare("SELECT beneficiary_id AS b FROM beneficiaries").all() as { b: string }[]) store.set(`ben:${b.b}`, { bank: "airwallex", twin: null });
  const rail = new RoutedRail(awx as never, new FakeAirwallex() as never, store, guard, batches);
  if (copy) {
    let n = 0;
    rail.outside = {} as OutsidePayouts;
    askCopy(rail, { sql: {} as Sql, guard, over: async () => null, otherLedger: async () => null, copy: { refusal: async () => null, after: async () => undefined, beforeCreate: async () => copy(++n) } });
  }
  const host = new EngineHost({ db, now, reader: parserOnly, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, rails: { rail, sim: rail, get batches() { return rail.batches; } } as never, company: { name: "Drafts Co", lang: "en" }, vault: null, feed: null, samples: [] });
  const acts = airwallexActions({ host, db, rail, guard, store });
  const all = (sql: string) => (db.prepare(sql).all() as { s: string }[]).map((r) => r.s);
  return {
    db, id, awx, batches, may, acts, rail, released,
    pay: () => rail.within("airwallex", () => executeAsOneAirwallexBatch(db, { batches: rail.batches!, rail }, id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" }, now })),
    expires: Date.parse((db.prepare("SELECT json_extract(terms_json, '$.expires_at') AS s FROM proposals WHERE proposal_id = ?").get(id) as { s: string }).s),
    awxId: () => [...batches.batches.keys()][0]!,
    there: () => [...batches.batches.values()].map((b) => b.batch.status),
    stands: () => ({ record: all("SELECT status AS s FROM awx_batches"), payouts: all("SELECT status AS s FROM transfers"), proposals: [...new Set(all("SELECT status AS s FROM proposals"))], bills: all("SELECT status AS s FROM ap_invoices") }),
  };
}
type World = Awaited<ReturnType<typeof world>>;
const STUCK = (record: string) => ({ record: [record], payouts: ["SUBMITTING", "SUBMITTING"], proposals: ["FAILED"], bills: ["waiting_cfo", "waiting_cfo"] });
const FREE = { record: ["REFUSED"], payouts: ["CANCELLED", "CANCELLED"], proposals: ["NEEDS_REAPPROVAL"], bills: ["ready", "ready"] };
const events = (db: DB, event: string) => (db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = ?").all(event) as { p: string }[]).map((r) => JSON.parse(r.p) as Record<string, unknown>);
const OFF = "switched off (awx_act)";

describe("a batch that was refused, and whose draft could not be deleted then", () => {
  it.each([1, 2])("Airwallex switched off while the copy is awaited, the %i. time: the draft goes and the bills are free once it is on again, in the window or after it", async (nth) => {
    for (const late of [false, true]) {
      const w: World = await world((n) => { if (n === nth) w.may.off = OFF; return null; });
      await expect(w.pay()).rejects.toThrow(OFF);
      expect([w.stands(), w.there()]).toEqual([STUCK("DELETING"), ["DRAFTING"]]);
      // The object keeps its hourly alarm for it, also where no line was added yet and so no payout is known to be at Airwallex.
      expect(w.acts.reconcilable()).toBeGreaterThan(0);
      w.batches.calls.length = 0;
      expect(await w.acts.reconcile()).toMatchObject({ skipped: OFF, closed_batches: [] });
      expect([w.stands(), w.batches.calls]).toEqual([STUCK("DELETING"), []]);

      w.may.off = null;
      if (late) clock = new Date(w.expires + 3 * HOUR);
      expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id], differences: [] });
      expect([w.stands(), w.there()]).toEqual([FREE, ["CANCELLED"]]);
      expect(w.batches.calls.filter((c) => /^(create|add|quote|submit)/.test(c))).toEqual([]);
      // What its lines had taken of the day's limits is given back, and the log says why it was refused.
      expect(w.released).toHaveLength(nth === 1 ? 0 : 2);
      expect(events(w.db, "awx_batch.refused_and_deleted")).toMatchObject([{ batch_id: w.id, differences: [OFF] }]);
      expect(w.acts.reconcilable()).toBe(0);
      await expect(w.pay()).rejects.toThrow("was refused at the read-back");
      clock = start;
    }
  });

  /** A refused batch whose deletion went through at Airwallex, and whose answer was lost. */
  async function lost(): Promise<World> {
    const w = await world(() => "made up: the copy says no"), del = w.batches.deleteBatch.bind(w.batches);
    w.batches.deleteBatch = async (id) => { await del(id); throw new Error("no answer"); };
    await expect(w.pay()).rejects.toThrow("no answer");
    w.batches.deleteBatch = del;
    expect(w.stands()).toEqual(STUCK("DELETING"));
    w.batches.calls.length = 0;
    return w;
  }

  it("the answer to the deletion was lost: Airwallex does not know the batch any more, by its id or its request id, and it is closed without a second deletion", async () => {
    const w = await lost();
    await expect(w.batches.getBatch(w.awxId())).rejects.toMatchObject({ status: 404, code: "not_found" });
    w.batches.calls.length = 0;
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), w.batches.calls, w.acts.reconcilable()]).toEqual([FREE, ["getBatch", "findBatchByRequestId"], 0]);
    expect(events(w.db, "awx_batch.refused_and_deleted")).toMatchObject([{ batch_id: w.id, differences: ["made up: the copy says no"] }]);
  });

  it("the same, tried again by a person first: the refusal is finished, and nothing is made or sent", async () => {
    const w = await lost();
    expect(await w.pay()).toMatchObject({ outcome: "REFUSED", differences: ["made up: the copy says no"] });
    await syncPayments(w.db, { now }); // the engine's step after an execution
    expect([w.stands(), w.batches.calls]).toEqual([FREE, ["getBatch", "findBatchByRequestId"]]);
  });

  it("shown as cancelled there instead of not found: closed too, without a second deletion", async () => {
    const w: World = await world(() => { w.may.off = OFF; return null; });
    await w.pay().catch(() => undefined);
    w.may.off = null;
    [...w.batches.batches.values()][0]!.batch.status = "CANCELLED";
    w.batches.calls.length = 0;
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect(w.stands()).toEqual(FREE);
    expect(w.batches.calls).not.toContain("deleteBatch");
  });

  // "Not found" alone frees no bill: another account, or a key that is not this company's, answers it too, and finds nothing else either.
  it.each<[string, RegExp, (w: World) => () => void]>([
    ["none of its payees is there, as at another account", /another account/, (w) => { const read = w.awx.readPayee.bind(w.awx); w.awx.readPayee = async () => { throw Object.assign(new Error("not found"), { status: 404 }); }; return () => { w.awx.readPayee = read; }; }],
    ["it is still listed under its request id", /still lists it \(IN_APPROVAL\)/, (w) => { const find = w.batches.findBatchByRequestId.bind(w.batches); w.batches.findBatchByRequestId = async () => ({ ...structuredClone([...w.batches.batches.values()][0]!.batch), status: "IN_APPROVAL" }); return () => { w.batches.findBatchByRequestId = find; }; }],
  ])("not found, but %s: no bill is free, by the hour or by a person's new try; told once, asked again, and closed when that is over", async (_, why, make) => {
    const w = await lost(), over = make(w);
    for (let i = 0; i < 3; i++) expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [] });
    await expect(w.pay()).rejects.toThrow(why);
    expect(w.stands()).toEqual(STUCK("DELETING"));
    expect(events(w.db, "awx_batch.draft_unsure")).toMatchObject([{ batch_id: w.id, reason: expect.stringMatching(why) }]);
    expect(w.batches.calls.filter((c) => /^(create|add|submit|delete)/.test(c))).toEqual([]);
    over();
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect(w.stands()).toEqual(FREE);
  });

  it("not found, but a line has a transfer of its own: no bill is free, and it is left to a person", async () => {
    const w = await lost(), id = (w.db.prepare("SELECT request_id AS r FROM transfers ORDER BY rowid DESC").get() as { r: string }).r;
    const find = w.awx.findTransferByRequestIdStrict.bind(w.awx);
    w.awx.findTransferByRequestIdStrict = async (r) => (r === id ? { id: "tr_made_up", requestId: id, status: "SENT", currency: "EUR", amountCents: 1 } as never : find(r));
    await expect(w.pay()).rejects.toThrow("has a transfer");
    expect(await finishDrafts(w.db, { batches: w.batches, rail: w.awx }, now())).toEqual([]);
    expect(w.stands()).toEqual(STUCK("DELETING"));
    expect(events(w.db, "awx_batch.draft_left")).toMatchObject([{ batch_id: w.id, reason: expect.stringContaining("has a transfer") }]);
  });

  it("cancelled there after a line was booked, and tried again by a person: no bill is free that way either", async () => {
    const w: World = await world((n) => { if (n === 2) w.may.off = OFF; return null; });
    await w.pay().catch(() => undefined);
    w.may.off = null;
    const b = [...w.batches.batches.values()][0]!;
    b.batch.status = "CANCELLED"; b.items[0]!.transferId = "tr_made_up";
    await expect(w.pay()).rejects.toThrow("this batch is cancelled, and its line");
    expect(w.stands()).toEqual(STUCK("DELETING"));
  });

  it("not found, and its payees cannot be read now: that says nothing of the account, so nothing changes and nobody is told", async () => {
    const w = await lost();
    w.awx.payeeUnreadable = true;
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [] });
    expect([w.stands(), events(w.db, "awx_batch.draft_unsure")]).toEqual([STUCK("DELETING"), []]);
    w.awx.payeeUnreadable = false;
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
  });

  it.each([{ status: 404 }, { status: 404, code: "route_not_found" }, { status: 403, code: "not_found" }, { status: 500 }, {}])("an answer that is not Airwallex's own \"not found\" (%j) says nothing: nothing changes", async (answer) => {
    const w = await lost();
    w.batches.getBatch = async () => { throw Object.assign(new Error("made up"), answer); };
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [] });
    await expect(w.pay()).rejects.toThrow("made up");
    expect(w.stands()).toEqual(STUCK("DELETING"));
  });

  it("Airwallex does not answer: nothing changes, and the next hour asks again", async () => {
    const w: World = await world(() => { w.may.off = OFF; return null; });
    await w.pay().catch(() => undefined);
    w.may.off = null;
    const del = w.batches.deleteBatch.bind(w.batches);
    w.batches.deleteBatch = async () => { throw new Error("away"); };
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [] });
    expect([w.stands(), w.there()]).toEqual([STUCK("DELETING"), ["DRAFTING"]]);
    w.batches.deleteBatch = del;
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
  });

  it.each<[string, (w: World) => void]>([
    ["somebody submitted it there", (w) => { [...w.batches.batches.values()][0]!.batch.status = "IN_APPROVAL"; }],
    ["it carries another batch's hash", (w) => { [...w.batches.batches.values()][0]!.batch.metadata.approval_sha256 = "0".repeat(64); }],
    ["it was cancelled there after a line was booked", (w) => { const b = [...w.batches.batches.values()][0]!; b.batch.status = "CANCELLED"; b.items[0]!.transferId = "tr_made_up"; }],
  ])("%s: nothing is deleted, no bill is free, and a person is told once", async (_, change) => {
    const w: World = await world((n) => { if (n === 2) w.may.off = OFF; return null; });
    await w.pay().catch(() => undefined);
    w.may.off = null;
    change(w);
    const there = w.there();
    w.batches.calls.length = 0;
    for (let i = 0; i < 3; i++) expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [] });
    expect([w.stands(), w.there()]).toEqual([STUCK("DELETING"), there]);
    expect(w.batches.calls).not.toContain("deleteBatch");
    expect(events(w.db, "awx_batch.draft_left")).toMatchObject([{ batch_id: w.id, status: there[0] }]);
  });

  it("the executor's own word on this batch, from an earlier try, does not leave it to a person for good", async () => {
    const w: World = await world((n) => { if (n === 2) w.may.off = OFF; return null; });
    await w.pay().catch(() => undefined);
    w.may.off = null;
    // As src/executors/airwallexBatch.ts writes it when one of the lines is in another batch there, which a person then resolves.
    audit(w.db, "awx-executor", "awx_batch.left_at_airwallex", w.awxId(), { batch_id: w.id, status: "DRAFTING", reason: "a line was in another batch" }, now());
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), w.there()]).toEqual([FREE, ["CANCELLED"]]);
  });
});

it("the bank's \"not found\" is known as that by Purser Cloud's own way to it, the gateway, and no other answer is", async () => {
  const asked = (a: GatewayAnswer) => new AirwallexBatchRest(gatewayApi({ call: async () => a }) as never).getBatch("b-1").then(() => null, notFoundThere);
  expect(await asked({ ok: false, status: 404, code: "not_found", trace_id: null })).toBe(true);
  expect(await asked({ ok: false, status: 404, code: null, trace_id: null })).toBe(false);
  expect(await asked({ ok: false, status: 503, code: "gateway_no_key", trace_id: null, refused: "the gateway holds no sandbox key" })).toBe(false);
});

it("a list by request id that says there is more is no answer, so nothing counts as \"not there\" by it", async () => {
  const asked = (more: object) => new AirwallexBatchRest(gatewayApi({ call: async () => ({ ok: true, status: 200, json: { items: [], ...more } }) }) as never).findBatchByRequestId("r-1");
  expect(await asked({ has_more: false })).toBeUndefined();
  for (const more of [{ has_more: true }, { page_after: "p2" }]) await expect(asked(more), JSON.stringify(more)).rejects.toThrow("was not filtered by the request_id");
});

describe("a batch that ended with its draft at Airwallex and was not refused", () => {
  /** Switched off a moment after the wait: the lines cannot be added, or the batch not submitted. */
  async function ended(): Promise<World> {
    const w = await world(), submit = w.batches.submitBatch.bind(w.batches);
    w.batches.submitBatch = async () => { throw new Error("made up: away"); };
    await expect(w.pay()).rejects.toThrow("away");
    w.batches.submitBatch = submit;
    expect([w.stands(), w.there()]).toEqual([STUCK("DRAFTING"), ["DRAFTING"]]);
    return w;
  }

  it("in its window it is left, for it may be tried again; after it the draft goes and the bills are free", async () => {
    const w = await ended();
    clock = new Date(w.expires - 1);
    w.batches.calls.length = 0;
    expect(await finishDrafts(w.db, { batches: w.batches, rail: w.awx }, now())).toEqual([]);
    expect(w.batches.calls).toEqual([]);
    expect(w.acts.reconcilable()).toBeGreaterThan(0);
    clock = new Date(w.expires);
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), w.there()]).toEqual([FREE, ["CANCELLED"]]);
  });

  it("this deletion's own answer is lost: written down before it is asked, so the next hour closes it, once", async () => {
    const w = await ended(), del = w.batches.deleteBatch.bind(w.batches), records: string[][] = [];
    w.batches.deleteBatch = async (id) => { records.push(w.stands().record); await del(id); throw new Error("no answer"); };
    clock = new Date(w.expires + HOUR);
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [] });
    expect([records, w.stands(), w.there()]).toEqual([[["DELETING"]], STUCK("DELETING"), ["CANCELLED"]]);
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), records.length, w.acts.reconcilable()]).toEqual([FREE, 1, 0]);
  });

  it("a person deleted the draft at Airwallex: left in its window, closed after it", async () => {
    const w = await ended();
    await w.batches.deleteBatch(w.awxId());
    clock = new Date(w.expires - 1);
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [] });
    // Nor does a person's new try close it: Purser refused nothing here.
    await expect(w.pay()).rejects.toThrow("404 not_found");
    expect(w.stands()).toEqual(STUCK("DRAFTING"));
    clock = new Date(w.expires);
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect(w.stands()).toEqual(FREE);
  });

  it("begun again or submitted while Airwallex was asked: not deleted, and no bill is free", async () => {
    for (const change of ["UPDATE proposals SET status = 'EXECUTING'", "UPDATE awx_batches SET status = 'IN_APPROVAL'"]) {
      clock = start;
      const w = await ended(), get = w.batches.getBatch.bind(w.batches);
      w.batches.getBatch = async (id) => { const b = await get(id); w.db.prepare(change).run(); return b; };
      clock = new Date(w.expires + HOUR);
      expect(await finishDrafts(w.db, { batches: w.batches, rail: w.awx }, now())).toEqual([]);
      expect([w.there(), w.stands().payouts]).toEqual([["DRAFTING"], ["SUBMITTING", "SUBMITTING"]]);
    }
  });

  it("tried again in its window it is submitted, once, and the reconciliation leaves it alone", async () => {
    const w = await ended();
    expect(await w.pay()).toMatchObject({ outcome: "SUBMITTED" });
    clock = new Date(w.expires + HOUR);
    expect(await finishDrafts(w.db, { batches: w.batches, rail: w.awx }, now())).toEqual([]);
    expect([w.stands().record, w.there(), w.batches.calls.filter((c) => c === "submitBatch")]).toEqual([["IN_APPROVAL"], ["IN_APPROVAL"], ["submitBatch"]]);
  });

  it("one under way, as a crash leaves it, is the resume's and not touched", async () => {
    const w = await ended();
    w.db.prepare("UPDATE proposals SET status = 'EXECUTING'").run();
    clock = new Date(w.expires + HOUR);
    expect(await finishDrafts(w.db, { batches: w.batches, rail: w.awx }, now())).toEqual([]);
    expect(w.there()).toEqual(["DRAFTING"]);
  });
});

describe("a batch whose record never got the id Airwallex gave it", () => {
  /** Creating the batch failed and so did the look-up after it. `made`: Airwallex made the draft, and only its answers were lost. */
  async function lostAtCreate(made: boolean): Promise<World> {
    const w = await world(), create = w.batches.createBatch.bind(w.batches), find = w.batches.findBatchByRequestId.bind(w.batches);
    w.batches.createBatch = async (a) => { if (made) await create(a); w.batches.findBatchByRequestId = async () => { throw new Error("away"); }; throw new Error("away"); };
    await expect(w.pay()).rejects.toThrow("away");
    w.batches.createBatch = create; w.batches.findBatchByRequestId = find;
    expect([w.stands(), w.there()]).toEqual([STUCK("CREATING"), made ? ["DRAFTING"] : []]);
    w.batches.calls.length = 0;
    return w;
  }
  /** The hourly reconciliation, `h` hours past the signed window. */
  const hour = (w: World, h: number) => { clock = new Date(w.expires + h * HOUR); return w.acts.reconcile(); };
  const line = (w: World) => (w.db.prepare("SELECT request_id AS r FROM transfers ORDER BY rowid DESC").get() as { r: string }).r;
  const changing = (w: World) => w.batches.calls.filter((c) => /^(create|add|quote|submit|delete)/.test(c));

  it("made there: left in its window; after it, found by its request id, its draft deleted and its bills free", async () => {
    const w = await lostAtCreate(true);
    expect(w.acts.reconcilable()).toBeGreaterThan(0);
    clock = new Date(w.expires - 1);
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [] });
    expect([w.stands(), w.batches.calls]).toEqual([STUCK("CREATING"), []]);
    expect(await hour(w, 0)).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), w.there(), changing(w), w.acts.reconcilable()]).toEqual([FREE, ["CANCELLED"], ["deleteBatch"], 0]);
    expect(w.db.prepare("SELECT awx_batch_id FROM awx_batches").all()).toEqual([{ awx_batch_id: w.awxId() }]);
  });

  it("made there, and the deletion's answer is lost: its id was kept before, so the next hour closes it without a second deletion", async () => {
    const w = await lostAtCreate(true), del = w.batches.deleteBatch.bind(w.batches);
    w.batches.deleteBatch = async (id) => { await del(id); throw new Error("no answer"); };
    expect(await hour(w, 1)).toMatchObject({ closed_batches: [] });
    expect(w.stands()).toEqual(STUCK("DELETING"));
    expect(await hour(w, 2)).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), changing(w)]).toEqual([FREE, ["deleteBatch"]]);
  });

  it.each<[string, (w: World) => void]>([
    ["it carries another batch's hash", (w) => { [...w.batches.batches.values()][0]!.batch.metadata.approval_sha256 = "0".repeat(64); }],
    ["it is past its draft", (w) => { [...w.batches.batches.values()][0]!.batch.status = "IN_APPROVAL"; }],
  ])("made there, but %s: nothing is deleted, no bill is free, and a person is told once", async (_, change) => {
    const w = await lostAtCreate(true);
    change(w);
    const there = w.there();
    for (let h = 1; h <= 3; h++) expect(await hour(w, h)).toMatchObject({ closed_batches: [] });
    expect([w.stands().payouts, w.stands().bills, w.there(), changing(w)]).toEqual([["SUBMITTING", "SUBMITTING"], ["waiting_cfo", "waiting_cfo"], there, []]);
    expect(events(w.db, "awx_batch.draft_left")).toMatchObject([{ batch_id: w.id, status: there[0] }]);
    expect(w.acts.reconcilable()).toBe(0);
    // Another batch's id is never kept as this one's.
    expect(w.db.prepare("SELECT awx_batch_id AS i FROM awx_batches").all()).toEqual([{ i: there[0] === "DRAFTING" ? null : w.awxId() }]);
  });

  it("never made: closed only once two look-ups after the window, an hour apart, found nothing; each bill needs a new signature", async () => {
    const w = await lostAtCreate(false);
    clock = new Date(w.expires - 1);
    await w.acts.reconcile();
    // The first counts from the window's end, and one less than an hour after it is not the second.
    for (const h of [0, 0.5, 0.999]) expect(await hour(w, h)).toMatchObject({ closed_batches: [] });
    expect([w.stands(), events(w.db, "awx_batch.not_at_bank")]).toEqual([STUCK("CREATING"), [expect.objectContaining({ batch_id: w.id, at: new Date(w.expires).toISOString() })]]);
    expect(await hour(w, 1)).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), changing(w), w.acts.reconcilable()]).toEqual([FREE, [], 0]);
    expect(events(w.db, "awx_batch.never_made")).toMatchObject([{ batch_id: w.id, looked_up_at: [new Date(w.expires).toISOString(), new Date(w.expires + HOUR).toISOString()] }]);
    expect(events(w.db, "awx_batch.refused_and_deleted")).toEqual([]);
    // As src/payouts/neverSent.ts closes a payout, so a transfer that shows up after all still stops the bill's next one.
    expect(w.db.prepare("SELECT DISTINCT failure_type AS f FROM transfers").all()).toEqual([{ f: "closed_unsent" }]);
    await expect(w.pay()).rejects.toThrow("a new batch and signature are needed");
  });

  it("a first look-up from while a clock ran ahead counts for nothing", async () => {
    const w = await lostAtCreate(false);
    await hour(w, 5);
    for (const h of [1, 1.5]) expect(await hour(w, h)).toMatchObject({ closed_batches: [] });
    expect(w.stands()).toEqual(STUCK("CREATING"));
    expect(await hour(w, 2)).toMatchObject({ closed_batches: [w.id] });
  });

  it.each<[string, (w: World) => () => void]>([
    ["its own", (w) => { const find = w.batches.findBatchByRequestId; w.batches.findBatchByRequestId = async () => { throw new Error("503"); }; return () => { w.batches.findBatchByRequestId = find; }; }],
    ["a line's", (w) => { const find = w.awx.findTransferByRequestIdStrict; w.awx.findTransferByRequestIdStrict = async () => { throw new Error("503"); }; return () => { w.awx.findTransferByRequestIdStrict = find; }; }],
    ["its payees'", (w) => { w.awx.payeeUnreadable = true; return () => { w.awx.payeeUnreadable = false; }; }],
  ])("a look-up that fails (%s) is not one of the two, first or second", async (_, fail) => {
    const w = await lostAtCreate(false);
    let back = fail(w);
    for (let h = 1; h <= 4; h++) expect(await hour(w, h)).toMatchObject({ closed_batches: [] });
    expect(events(w.db, "awx_batch.not_at_bank")).toEqual([]);
    back();
    expect(await hour(w, 5)).toMatchObject({ closed_batches: [] });
    back = fail(w);
    for (let h = 6; h <= 8; h++) expect(await hour(w, h)).toMatchObject({ closed_batches: [] });
    expect(w.stands()).toEqual(STUCK("CREATING"));
    back();
    expect(await hour(w, 9)).toMatchObject({ closed_batches: [w.id] });
  });

  it("not found, but none of its payees either, as at another account: no bill is free however often it is asked", async () => {
    const w = await lostAtCreate(false), read = w.awx.readPayee.bind(w.awx);
    w.awx.readPayee = async () => { throw Object.assign(new Error("not found"), { status: 404 }); };
    for (let h = 1; h <= 4; h++) expect(await hour(w, h)).toMatchObject({ closed_batches: [] });
    expect([w.stands(), events(w.db, "awx_batch.not_at_bank")]).toEqual([STUCK("CREATING"), []]);
    expect(events(w.db, "awx_batch.draft_unsure")).toMatchObject([{ batch_id: w.id, reason: expect.stringContaining("another account") }]);
    w.awx.readPayee = read;
    await hour(w, 5);
    expect(await hour(w, 6)).toMatchObject({ closed_batches: [w.id] });
  });

  it.each([1, 2])("not found, but at the %i. look-up a line has a transfer: no bill is free, and it is left to a person", async (nth) => {
    const w = await lostAtCreate(false), find = w.awx.findTransferByRequestIdStrict.bind(w.awx), id = line(w);
    if (nth === 2) await hour(w, 0);
    w.awx.findTransferByRequestIdStrict = async (r) => (r === id ? { id: "tr_made_up", requestId: id, status: "SENT", currency: "EUR", amountCents: 1 } as never : find(r));
    clock = new Date(w.expires + 2 * HOUR);
    for (let i = 0; i < 2; i++) expect(await finishDrafts(w.db, { batches: w.batches, rail: w.awx }, now())).toEqual([]);
    expect(w.stands()).toEqual(STUCK("CREATING"));
    expect(events(w.db, "awx_batch.draft_left")).toMatchObject([{ batch_id: w.id, reason: expect.stringContaining("has a transfer") }]);
  });

  it("not found, but the bank holds a later attempt of one of its bills: this ledger is behind, and it is left to a person", async () => {
    const w = await lostAtCreate(false), find = w.awx.findTransferByRequestIdStrict.bind(w.awx), id = replacementRequestId(line(w));
    w.awx.findTransferByRequestIdStrict = async (r) => (r === id ? { id: "tr_made_up", requestId: id, status: "PAID", currency: "EUR", amountCents: 1 } as never : find(r));
    for (let h = 0; h <= 3; h++) expect(await hour(w, h)).toMatchObject({ closed_batches: [] });
    expect(w.stands()).toEqual(STUCK("CREATING"));
    expect(events(w.db, "awx_batch.draft_left")).toMatchObject([{ batch_id: w.id, reason: expect.stringContaining("a later attempt of this bill") }]);
  });

  it("found at the second look-up, as a list that lagged behind: its draft is deleted, not left there", async () => {
    const w = await lostAtCreate(true), find = w.batches.findBatchByRequestId.bind(w.batches);
    w.batches.findBatchByRequestId = async () => undefined;
    expect(await hour(w, 0)).toMatchObject({ closed_batches: [] });
    w.batches.findBatchByRequestId = find;
    expect(await hour(w, 1)).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), w.there(), events(w.db, "awx_batch.never_made")]).toEqual([FREE, ["CANCELLED"], []]);
  });

  it.each([true, false])("begun again, or its record moved on, while Airwallex was asked (made there: %s): nothing is deleted or closed", async (made) => {
    for (const change of ["UPDATE proposals SET status = 'EXECUTING'", "UPDATE awx_batches SET status = 'IN_APPROVAL'"]) {
      clock = start;
      const w = await lostAtCreate(made), find = w.batches.findBatchByRequestId.bind(w.batches);
      if (!made) await hour(w, 0);
      w.batches.findBatchByRequestId = async (id) => { const b = await find(id); w.db.prepare(change).run(); return b; };
      clock = new Date(w.expires + 2 * HOUR);
      expect(await finishDrafts(w.db, { batches: w.batches, rail: w.awx }, now())).toEqual([]);
      expect([w.stands().payouts, w.there(), changing(w)]).toEqual([["SUBMITTING", "SUBMITTING"], made ? ["DRAFTING"] : [], []]);
    }
  });

  it("one under way, as a crash leaves it, is the resume's and not asked about", async () => {
    const w = await lostAtCreate(false);
    w.db.prepare("UPDATE proposals SET status = 'EXECUTING'").run();
    clock = new Date(w.expires + 2 * HOUR);
    expect(await finishDrafts(w.db, { batches: w.batches, rail: w.awx }, now())).toEqual([]);
    expect(w.batches.calls).toEqual([]);
  });
});
