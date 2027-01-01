// "This draft was deleted at the bank" (1 Jan 2027; src/payouts/draftDeleted.ts): an owner's word that ends the hold of a batch which Airwallex
// does not find any more. Refusals first, each with nothing changed: a clerk, a CFO, a viewer, a key, an account sign-in, another company, an
// agent; then the bank's own answers. Then what it does: it pays nothing, and the bills go through every rule and a new signature. Stand-in bank.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { SESSION_WRITE_ROUTES } from "../cloud/src/stepUp.js";
import { paidTwice } from "../cloud/src/stands.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { AirwallexBatchRest, FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { AirwallexError } from "../src/airwallex/client.js";
import type { ActGuard } from "../src/airwallex/routedRail.js";
import { RoutedRail } from "../src/airwallex/routedRail.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { closePaidElsewhere, outsideView } from "../src/ap/paidElsewhere.js";
import { syncPayments } from "../src/ap/pay.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { useDocStore } from "../src/ap/docStore.js";
import { airwallexActions, memoryActStore } from "../src/engine/awxActions.js";
import { EngineHost } from "../src/engine/host.js";
import { execute } from "../src/executors/index.js";
import { executeAsOneAirwallexBatch } from "../src/executors/airwallexBatch.js";
import { sayDraftDeleted } from "../src/payouts/draftDeleted.js";
import { keepSent, paymentsWithoutPayout } from "../src/payouts/sentBeforeRestore.js";
import { cancelApproved } from "../src/policy/approvals.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, listedSession, testCloud, type TestCloud } from "./support/cloud.js";
import { push } from "./support/pushed.js";
import { approveSigned } from "./support/signedApproval.js";
import { parserOnly } from "./support/supplierWorld.js";

const start = new Date("2026-12-07T09:00:00Z"), HOUR = 3_600_000;
let clock: Date, dir: string;
const now = () => clock;
beforeEach(() => { clock = start; dir = mkdtempSync(join(tmpdir(), "draft-deleted-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const ON = { AIRWALLEX_BATCH_TRANSFER: "on" };

/** Two bills that were sent as a draft in a life this ledger forgot; each was found in it since, and then somebody deleted that draft at the bank. */
async function world(o: { deleted?: boolean; putBack?: boolean } = {}) {
  const awx = new FakeAirwallex(), batches = new FakeBatchTransfers(), kept = new Map<string, Buffer>(), ids: string[] = [], may: { off: string | null } = { off: null };
  const docs = (db: DB) => useDocStore(db, { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => kept.get(path)! }), db = openDb(":memory:"); docs(db);
  await seedTreasury(db, awx, awx); setSetting(db, "treasury", "eur_floor", "1000.00"); setSetting(db, "treasury", "eur_obligations", "0.00");
  for (const text of [EN, EN.replace(/BTX-2026-21/g, "BTX-2026-42").replace("1,554.62", "1,480.00").replace("295.38", "281.20").replace("1,850.00", "1,761.20")]) {
    const got = await ingestDocument(db, { dir, reader: parserOnly, now }, { bytes: await pdfOf(text), filename: "invoice.pdf", source: "upload" }); if (got.kind !== "invoice") throw new Error(got.kind); ids.push(got.invoice.id);
  }
  const id = (await payApInvoices(db, awx, ids as never, start)).batch!.proposal_id; approveSigned(db, id, start);
  const before = new Database(db.serialize()) as unknown as DB; docs(before);
  const submit = batches.submitBatch.bind(batches); batches.submitBatch = async () => { throw new Error("socket hang up"); };
  await expect(executeAsOneAirwallexBatch(before, { batches, rail: awx }, id, { env: ON, now })).rejects.toThrow(/hang up/); batches.submitBatch = submit;
  const [draft] = [...batches.batches.values()], lines = (db.prepare("SELECT l.proposal_id AS p, json_extract(p.terms_json, '$.transfer_request_id') AS rid FROM batch_lines l JOIN proposals p ON p.proposal_id = l.proposal_id WHERE l.batch_id = ? ORDER BY l.position").all(id) as { p: string; rid: string }[]);
  if (o.putBack) keepSent(db, paymentsWithoutPayout(db).map((p) => ({ ...p, in_batch: true })), now());
  const store = memoryActStore(), guard: ActGuard = { blocked: async () => may.off, sendable: async () => undefined, spend: async () => true, release: async () => undefined };
  for (const b of db.prepare("SELECT beneficiary_id AS b FROM beneficiaries").all() as { b: string }[]) store.set(`ben:${b.b}`, { bank: "airwallex", twin: null });
  for (const l of lines) store.set(`req:${l.rid}`, { bank: "airwallex", twin: null });
  const rail = new RoutedRail(awx as never, new FakeAirwallex() as never, store, guard, batches), rails = { rail, sim: rail, get batches() { return rail.batches; } } as never;
  const host = new EngineHost({ db, now, reader: parserOnly, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, rails, company: { name: "Drafts Co", lang: "en" } } as never), acts = airwallexActions({ host, db, rail, guard, store });
  interface Row { actor: string; subject: string; by?: string; how?: string }
  const run = (p: string) => rail.within("airwallex", () => execute(db, p, undefined, undefined, rails)), rows = (event: string): Row[] => (db.prepare("SELECT actor, subject, payload_json AS p FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { actor: string; subject: string; p: string }[]).map((r) => ({ actor: r.actor, subject: r.subject, ...(JSON.parse(r.p) as Record<string, unknown>) }));
  await expect(run(lines[0]!.p)).rejects.toThrow(/is in batch btr_1 at Airwallex/);
  if (o.deleted !== false) await batches.deleteBatch(draft!.batch.id);
  const say = (bill = ids[0]!, batch = draft!.batch.id) => acts.outside({ person: "usr_owner", invoice_id: bill, act: "draft_deleted", batch_id: batch });
  return { db, awx, batches, may, acts, ids, id, lines, draft: draft!, batchId: draft!.batch.id, run, rows, say, view: (b = ids[0]!) => outsideView(db, apInvoice(db, b)!, now()),
    /** Everything that leaves for the bank, or changes something there. */
    sent: () => [...awx.calls, ...batches.calls].filter((c) => /^(create|add|quote|submit|delete)/.test(c)), forget: () => { awx.calls.length = 0; batches.calls.length = 0; },
    state: () => JSON.stringify([db.prepare("SELECT proposal_id, status FROM proposals ORDER BY 1").all(), db.prepare("SELECT * FROM transfers ORDER BY request_id").all(), db.prepare("SELECT id, status FROM ap_invoices ORDER BY id").all(), db.prepare("SELECT COUNT(*) AS n FROM audit_log").get()]) };
}

describe("who may say it", () => {
  let c: TestCloud; beforeAll(() => { c = testCloud({ engine: true }); }); afterAll(() => c.close());
  it("an owner in their own passkey session: never a clerk, a CFO, a viewer, a key, an account sign-in or another company", async () => {
    const A = await c.tenant("gone-a"), B = await c.tenant("gone-b"), body = { batch_id: "btr_1" };
    await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } });
    const bill = (await c.req("POST", "/v1/engine/documents", { key: A.key, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } })).json.invoice as { id: string }, path = `/v1/engine/invoices/${bill.id}/draft-deleted`;
    const clerk = await addPerson(c, "gone-a", A.session, "clerk", "Sanne"), viewer = await addPerson(c, "gone-a", A.session, "viewer"), oidc = await listedSession(c, { tenantId: A.id, userId: A.owner, role: "owner", via: "oidc" });
    for (const [who, key] of [["a clerk", clerk.session], ["a viewer", viewer.session], ["an API key with every scope", A.key], ["a Google or Microsoft sign-in", oidc]] as const) expect((await c.req("POST", path, { key, body })).status, who).toBe(403);
    expect((await c.req("POST", path, { body })).status, "nobody").toBe(401);
    expect((await c.req("POST", path, { key: clerk.session, body })).json.error).toMatch(/only an owner of this company/);
    expect((await c.req("POST", path, { key: B.session, body })).status, "an owner of another company").toBe(404);
    for (const bad of [{}, { batch_id: "" }, { batch_id: "../transfers/1" }, { batch_id: "btr_1", by: "the CFO" }]) expect((await c.req("POST", path, { key: A.session, body: bad })).status, JSON.stringify(bad)).toBe(400);
    const r = await c.req("POST", path, { key: A.session, body }); expect([r.status, r.json.error]).toEqual([409, expect.stringMatching(/no payment of this bill waits for batch btr_1/)]);
    const cfo = await addPerson(c, "gone-a", A.session, "cfo"); expect((await c.req("POST", path, { key: cfo.session, body })).status, "a CFO").toBe(403);
    expect(SESSION_WRITE_ROUTES.has("POST /v1/engine/invoices/{id}/draft-deleted")).toBe(true);
  }, 60_000);

  it("no agent says it, and no tool, connector or flow can reach it: the code names it only where a person does", async () => {
    const w = await world(), was = w.state();
    await expect(sayDraftDeleted(w.db, null, { invoiceId: w.ids[0]!, ids: [w.lines[0]!.rid], batchId: w.batchId, by: "payer", actor: "payer" as never }, now())).rejects.toThrow(/only an owner says.*an agent cannot/); expect(w.state()).toBe(was);
    const files = execFileSync("grep", ["-rlE", "draft[_-]deleted|[dD]raftDeleted", "src", "cloud/src", "worker/src"], { encoding: "utf8" }).trim().split("\n").filter((f) => !/i18n|recordsPdf|consoleNl|events\.ts|tryCopy|consolePa|\.gen\./.test(f)).sort();
    expect(files).toEqual(["cloud/src/apiSpec.ts", "cloud/src/engine/outsideRoutes.ts", "cloud/src/engine/routes.ts", "cloud/src/stepUp.ts", "src/ap/paidElsewhere.ts", "src/engine/awxActions.ts", "src/engine/host.ts", "src/payouts/draftDeleted.ts", "src/payouts/openBatches.ts"]);
  });
});

describe("the bank has to agree at that moment", () => {
  const pages = (answer: object) => new AirwallexBatchRest({ onBehalfOf: null, call: async () => answer } as never);
  it.each<[string, (w: Awaited<ReturnType<typeof world>>) => void, RegExp]>([
    ["it finds the batch by its id, a draft still", (w) => { w.batches.getBatch = async () => ({ ...w.draft.batch, status: "DRAFTING" }); }, /still has batch btr_1 \(DRAFTING\), so it was not deleted\. Nothing was changed/],
    ["it finds the batch by its id, booked", (w) => { w.batches.getBatch = async () => ({ ...w.draft.batch, status: "BOOKED" }); }, /still has batch btr_1 \(BOOKED\)/],
    ["it does not find it by its id, and still lists it", (w) => { w.batches.listBatches = async () => [{ ...w.draft.batch, status: "IN_APPROVAL" }]; }, /still lists batch btr_1 \(IN_APPROVAL\)/],
    ["its own read is a 503", (w) => { w.batches.getBatch = async () => { throw new AirwallexError(503, "service_unavailable", {}, "/x"); }; }, /did not answer in full.*Nothing was changed; try again/],
    ["a 404 that is not its own word for it", (w) => { w.batches.getBatch = async () => { throw new AirwallexError(404, "no_route", {}, "/x"); }; }, /did not answer in full/],
    ["its list does not come", (w) => { w.batches.listBatches = async () => { throw new Error("503"); }; }, /did not answer in full/],
    ["its list says that there is more, and not how to read it", (w) => { const r = pages({ items: [{ id: "btr_7", request_id: "r7", status: "BOOKED" }], has_more: true }); w.batches.listBatches = () => r.listBatches(); }, /did not answer in full/],
    ["its second page is the first one again", (w) => { const r = pages({ items: [{ id: "btr_7", request_id: "r7", status: "BOOKED" }], page_after: "next" }); w.batches.listBatches = () => r.listBatches(); }, /did not answer in full/],
    ["it has a transfer for the other bill of that batch", (w) => { w.awx.transfers.push({ id: "tr_x", requestId: w.lines[1]!.rid, status: "PAID", amountCents: 1, currency: "EUR", metadata: "" } as never); }, /has a transfer \(PAID\) for a payment of that batch/],
    ["it knows no payee of these payments", (w) => { w.awx.readPayee = async () => { throw new AirwallexError(404, "not_found", {}, "/x"); }; }, /another account may be answering/],
    ["it is switched off", (w) => { w.may.off = "switched off"; }, /did not answer in full/],
  ])("%s: refused, and nothing changes", async (_, change, says) => {
    const w = await world(); change(w); w.forget(); const was = w.state();
    expect(await w.say()).toEqual({ ok: false, code: "refused", reason: expect.stringMatching(says) as string });
    const r = await w.say(), why = r.ok ? "" : r.reason, nl = NL_PATTERNS.find(([re]) => new RegExp(re).test(why)); expect(nl && why.replace(new RegExp(nl[0]), nl[1]), why).toMatch(/Er is niets veranderd/);
    expect([w.state(), w.sent(), w.view()!.drafts]).toEqual([was, [], [w.batchId]]);
  });

  it("another batch than the one that holds the bill, or a bill that none holds: refused", async () => {
    const w = await world(), was = w.state(); expect(await w.say(w.ids[0], "btr_9")).toMatchObject({ ok: false, reason: expect.stringMatching(/no payment of this bill waits for batch btr_9/) as string }); expect(w.state()).toBe(was);
    expect(await w.acts.outside({ person: "usr_owner", invoice_id: "AP-9999", act: "draft_deleted", batch_id: w.batchId })).toMatchObject({ ok: false, code: "not_found" });
    // Without the bank to ask, as the host alone.
    expect(await sayDraftDeleted(w.db, null, { invoiceId: w.ids[0]!, ids: [w.lines[0]!.rid], batchId: w.batchId, by: "usr_owner", actor: "human" }, now()).catch((e: Error) => e.message)).toMatch(/cannot be asked now/); expect(w.state()).toBe(was);
  });
});

describe("what it does", () => {
  it("said twice at once: written down once, with who and when, for each bill of that batch; nothing is sent", async () => {
    const w = await world(); w.forget(); clock = new Date(start.getTime() + HOUR);
    for (const b of w.ids) expect(w.view(b)).toMatchObject({ drafts: [w.batchId] });
    const out = await Promise.all([w.say(), w.say(w.ids[1])]); expect(out.map((o) => o.ok && o.already)).toEqual([false, true]);
    expect(w.rows("ap.draft_deleted")).toEqual([expect.objectContaining({ actor: "human", subject: w.ids[0], by: "usr_owner", awx_batch_id: w.batchId, payments: 2 })]);
    expect(w.rows("transfer.unknown_batch_over").map((r) => [r.actor, r.subject, r.by, r.how]).sort()).toEqual(w.lines.map((l) => ["human", l.rid, "usr_owner", "draft_deleted"]).sort());
    expect(w.db.prepare("SELECT ts FROM audit_log WHERE event = 'ap.draft_deleted'").get()).toEqual({ ts: clock.toISOString() });
    expect([w.sent(), (w.db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n, w.ids.map((b) => w.view(b)?.drafts)]).toEqual([[], 0, [undefined, undefined]]);
    expect(await w.say()).toMatchObject({ ok: true, already: true }); expect(w.rows("ap.draft_deleted")).toHaveLength(1);
  });

  it("before it both bills wait, alone and together; after it each needs a new signature, and is then paid once", async () => {
    const w = await world(); w.forget();
    for (const p of [w.id, ...w.lines.map((l) => l.p)]) await expect(w.run(p)).rejects.toThrow(/does not find any more/);
    expect(await w.say()).toMatchObject({ ok: true, already: false }); expect(w.sent()).toEqual([]);
    expect(cancelApproved(w.db, w.id, { by: "cfo", how: "test" }, now())).toMatchObject({ ok: true }); await syncPayments(w.db, { now });
    const next = (await payApInvoices(w.db, w.awx, w.ids as never, now())).batch!.proposal_id; w.forget();
    await expect(w.run(next)).rejects.toThrow(/PENDING_APPROVAL|not approved/); expect(w.sent(), "not without a signature").toEqual([]);
    approveSigned(w.db, next, now()); vi.useFakeTimers({ toFake: ["Date"], now: start }); try { await w.run(next); } finally { vi.useRealTimers(); }
    expect([...w.batches.batches.values()].filter((b) => b !== w.draft).map((b) => [b.batch.status, b.items.length])).toEqual([["IN_APPROVAL", 2]]); expect(w.sent().filter((c) => c === "submitBatch")).toHaveLength(1);
  });

  it("the batch is there after all when a bill is to be paid: held again, by its list and by its own id alone; no answer about it stops it too", async () => {
    for (const how of ["listed", "by its id"]) {
      const w = await world(), back = { ...w.draft.batch, status: "IN_APPROVAL" }; expect(await w.say()).toMatchObject({ ok: true }); w.forget();
      w.batches.getBatch = async () => { throw new AirwallexError(503, "service_unavailable", {}, "/x"); }; await expect(w.run(w.lines[0]!.p)).rejects.toThrow(/could not be read in full/);
      w.batches.getBatch = async () => back; w.batches.listItems = async () => w.draft.items; if (how === "listed") w.batches.listBatches = async () => [back];
      for (const p of [...w.lines.map((l) => l.p), w.id]) await expect(w.run(p), how).rejects.toThrow(/btr_1/);
      expect([w.sent(), w.view()!.drafts]).toEqual([[], [w.batchId]]); expect(await w.say()).toMatchObject({ ok: false, reason: expect.stringMatching(/still has batch/) as string });
    }
  });

  it("a payout that was put back after the restore: its time over, it is closed as never sent only after it was said, and its bill is free", async () => {
    const w = await world({ putBack: true }), status = () => (w.db.prepare("SELECT status AS s FROM transfers ORDER BY request_id").all() as { s: string }[]).map((r) => r.s);
    const ends = Date.parse((w.db.prepare("SELECT json_extract(terms_json, '$.expires_at') AS s FROM proposals WHERE proposal_id = ?").get(w.id) as { s: string }).s), look = async (h: number) => { clock = new Date(ends + h * HOUR); await syncPayments(w.db, { now }); await w.acts.reconcile(); };
    await look(1); await look(3); expect(status()).toEqual(["SUBMITTING", "SUBMITTING"]);
    w.forget(); expect(await w.say()).toMatchObject({ ok: true }); expect([status(), w.sent()]).toEqual([["SUBMITTING", "SUBMITTING"], []]);
    await look(5); await look(7); expect(status()).toEqual(["CANCELLED", "CANCELLED"]); expect(w.ids.map((b) => apInvoice(w.db, b)!.status)).toEqual(["ready", "ready"]); expect(w.sent()).toEqual([]);
  });

  it("the pages say that it may have been paid until then, also of a bill that was closed as paid another way; not after it", async () => {
    const w = await world(), c = testCloud(); clock = new Date(start.getTime() + 400 * HOUR); await syncPayments(w.db, { now });
    try {
      expect(closePaidElsewhere(w.db, w.ids[0]!, { by: "A person", actor: "human", how: "own_bank", paidOn: null }, now()).invoice.status).toBe("paid_elsewhere");
      const up = await push(c, w.db), told = async (u: typeof up) => [(await u.of(w.ids[0]!)).open, (await paidTwice(u.db, [{ id: w.ids[0]!, status: "paid_elsewhere", proposal_id: w.lines[0]!.p }])).size, (await u.of(w.ids[1]!)).stand];
      expect(await told(up)).toEqual([["sent"], 1, "unfinished"]); expect(w.view()).toMatchObject({ closed: { how: "own_bank" }, drafts: [w.batchId] });
      expect(await w.say()).toMatchObject({ ok: true }); const after = await told(await up.again(w.db)); expect(after.slice(0, 2)).toEqual([[], 0]); expect(after[2]).not.toBe("unfinished");
      expect(apInvoice(w.db, w.ids[0]!)!.status, "closed it stays").toBe("paid_elsewhere");
    } finally { c.close(); }
  });
});
