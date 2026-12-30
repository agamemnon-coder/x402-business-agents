// A batch that is never submitted any more and whose draft stayed at Airwallex (src/executors/batchDrafts.ts), finished by the
// hourly reconciliation of the company's engine as Purser Cloud runs it (src/engine/awxActions.ts over EngineHost): the draft is
// deleted, the payout rows close and the bills are free, once Airwallex may be used again; and what is not a draft any more, or
// may still be tried again, is left as it is. The case it was found with: Airwallex switched off while a host's copy of the
// audit log was awaited. Both banks are stand-ins; test money only; no network.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askCopy } from "../cloud/src/engine/auditCopied.js";
import type { Sql } from "../cloud/src/store.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { RoutedRail, type ActGuard } from "../src/airwallex/routedRail.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { useDocStore } from "../src/ap/docStore.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { openDb, type DB } from "../src/db/open.js";
import { airwallexActions, memoryActStore } from "../src/engine/awxActions.js";
import { EngineHost } from "../src/engine/host.js";
import { executeAsOneAirwallexBatch } from "../src/executors/airwallexBatch.js";
import { finishDrafts } from "../src/executors/batchDrafts.js";
import type { OutsidePayouts } from "../src/payouts/outside.js";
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
    db, id, batches, may, acts, rail, released,
    pay: () => rail.within("airwallex", () => executeAsOneAirwallexBatch(db, { batches: rail.batches!, rail }, id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" }, now })),
    expires: Date.parse((db.prepare("SELECT json_extract(terms_json, '$.expires_at') AS s FROM proposals WHERE proposal_id = ?").get(id) as { s: string }).s),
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

  it("the answer to the deletion was lost: found cancelled, closed without a second deletion", async () => {
    const w = await world(() => "made up: the copy says no"), del = w.batches.deleteBatch.bind(w.batches);
    w.batches.deleteBatch = async (id) => { await del(id); throw new Error("no answer"); };
    await expect(w.pay()).rejects.toThrow("no answer");
    w.batches.calls.length = 0;
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), w.batches.calls]).toEqual([FREE, ["getBatch", "listItems"]]);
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
    expect(events(w.db, "awx_batch.left_at_airwallex")).toMatchObject([{ batch_id: w.id, status: there[0] }]);
  });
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
    expect(await finishDrafts(w.db, w.batches, now())).toEqual([]);
    expect(w.batches.calls).toEqual([]);
    expect(w.acts.reconcilable()).toBeGreaterThan(0);
    clock = new Date(w.expires);
    expect(await w.acts.reconcile()).toMatchObject({ closed_batches: [w.id] });
    expect([w.stands(), w.there()]).toEqual([FREE, ["CANCELLED"]]);
  });

  it("tried again in its window it is submitted, once, and the reconciliation leaves it alone", async () => {
    const w = await ended();
    expect(await w.pay()).toMatchObject({ outcome: "SUBMITTED" });
    clock = new Date(w.expires + HOUR);
    expect(await finishDrafts(w.db, w.batches, now())).toEqual([]);
    expect([w.stands().record, w.there(), w.batches.calls.filter((c) => c === "submitBatch")]).toEqual([["IN_APPROVAL"], ["IN_APPROVAL"], ["submitBatch"]]);
  });

  it("one under way, as a crash leaves it, is the resume's and not touched", async () => {
    const w = await ended();
    w.db.prepare("UPDATE proposals SET status = 'EXECUTING'").run();
    clock = new Date(w.expires + HOUR);
    expect(await finishDrafts(w.db, w.batches, now())).toEqual([]);
    expect(w.there()).toEqual(["DRAFTING"]);
  });
});
