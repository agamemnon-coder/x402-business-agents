// The order of things right before a bank on a host with a copy of the audit log outside it: the copy first, whose answer can
// take seconds, then every last check of the executor, then the create (src/executors/beforeCreate.ts,
// cloud/src/engine/auditCopied.ts askCopy, src/airwallex/routedRail.ts). Here everything those checks look at changes during
// that wait, on each road to the bank, in the real executors behind the real routed rail: the bank must then be sent nothing.
// And a create the copy was not asked for is refused. Both banks are stand-ins; test money only; no network.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askCopy } from "../cloud/src/engine/auditCopied.js";
import type { Sql } from "../cloud/src/store.js";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import type { NewTransfer, Transfer } from "../src/airwallex/port.js";
import { HeldBeforeCreate, NOT_ASKED_WORDS, RoutedRail, type ActGuard, type RouteRow, type RouteStore } from "../src/airwallex/routedRail.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { SANCTIONS_SCHEMA, type SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeAsOneAirwallexBatch, ITEMS_PER_CALL } from "../src/executors/airwallexBatch.js";
import { askedFirst } from "../src/executors/beforeCreate.js";
import { convertOnce } from "../src/executors/convertOnce.js";
import { executeFxConversion } from "../src/executors/fxConversion.js";
import { executeInvoicePayment, type FeeRetry } from "../src/executors/invoicePayment.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { BATCH_MAX_LINES } from "../src/policy/batchLines.js";
import { billOf, conversionSent, conversionUnanswered, recordNothingConverted, unansweredRefusal } from "../src/policy/conversions.js";
import { tripCanary } from "../src/policy/canary.js";
import { guardKeys } from "../src/policy/guardHold.js";
import { resuming } from "../src/policy/approvals.js";
import { startStep } from "../src/policy/saga.js";
import type { OutsidePayouts } from "../src/payouts/outside.js";
import { SENT_BEFORE_RESTORE } from "../src/payouts/sentBeforeRestore.js";
import { proposeFxConversion } from "../src/treasury/advisor.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { UK } from "./fakes/fxInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { bankFileCompany, filedBankPayout } from "./support/bankFileLedger.js";
import { approveSigned } from "./support/signedApproval.js";
import { parserOnly, supplierWorld } from "./support/supplierWorld.js";

const LICENCE = readFileSync("fixtures/stockline-licence-SLL-2026-11.txt", "utf8");
const start = new Date();
type What = "transfer" | "conversion" | "batch";
interface World { db: DB; id: string; awx: FakeAirwallex; rail: RoutedRail; pay: () => Promise<unknown>; sent: () => string[] }

let clock: Date, dir: string;
/** Called while the copy is awaited, before each create; words are the copy's refusal. */
let waiting: ((what: What) => string | void) | null;
/** The copy, each call at a bank and the rail's own last question (`stop`), in the order they came. */
let order: string[] = [];
const ends: (() => void)[] = [];
beforeEach(() => { clock = start; waiting = null; order = []; dir = mkdtempSync(join(tmpdir(), "copy-last-")); });
afterEach(() => { useSanctionsList(null); vi.useRealTimers(); for (const e of ends.splice(0)) e(); rmSync(dir, { recursive: true, force: true }); });

const now = () => clock;
const guard: ActGuard = { blocked: async () => null, sendable: async () => undefined, spend: async () => true, release: async () => undefined };
/** What was called at a stand-in goes to `order` too, the reads of a payee among them. */
function noted<T extends object>(bank: T): T {
  return new Proxy(bank, { get: (t, k) => {
    const v: unknown = Reflect.get(t, k, t);
    return typeof v === "function" ? (...a: unknown[]) => { order.push(String(k)); return (v as (...x: unknown[]) => unknown).apply(t, a); } : v;
  } });
}
/** What the host keeps outside the ledger: nothing is on record there. */
const outside = (): OutsidePayouts => {
  const none = async () => [], done = async () => undefined;
  return { payeeAtAirwallex: () => false, atAirwallex: (f) => f(), findAtAirwallex: done, sentToAirwallex: none, filed: none, keep: async () => true, made: done, drop: done };
};
/** Both banks behind the rail a company's engine has; `copy`: with the copy asked first, as the host wires it. */
function railOf(db: DB, awx: FakeAirwallex, batches?: FakeBatchTransfers, copy = true): RoutedRail {
  const routes = new Map<string, RouteRow>();
  const store: RouteStore = { get: (k) => routes.get(k) ?? (/^(ben|quote|tr):(?!sim)/.test(k) ? { bank: "airwallex", twin: null } : null), set: (k, r) => { routes.set(k, r); } };
  const rail = new RoutedRail(noted(awx) as never, new FakeAirwallex() as never, store, guard, batches && noted(batches), undefined, async () => { order.push("stop"); return null; });
  if (!copy) return rail;
  let what: What = "transfer";
  const ask = rail.beforeCreate.bind(rail);
  rail.beforeCreate = (w, ref) => { what = w; return ask(w, ref); };
  rail.outside = outside();
  askCopy(rail, { sql: {} as Sql, guard, over: async () => null, otherLedger: async () => null, copy: { refusal: async () => waiting?.("transfer") ?? null, after: async () => undefined, beforeCreate: async () => { order.push("copy"); return waiting?.(what) ?? null; } } });
  return rail;
}
const creates = (awx: FakeAirwallex) => awx.calls.filter((c) => /^create(Conversion|ConversionAny|Transfer|PayoutTransfer)$/.test(c));
const held = (db: DB) => (db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'transfer.held_before_create'").all() as { p: string }[]).map((r) => JSON.parse(r.p) as { before: string; reason: string });
const expiry = (w: World) => new Date(termsOf(w).expires_at);

/** `freeEur`: the free euros there are, so the payment has to convert first when they are too few. */
async function invoiceWorld(o: { awx?: FakeAirwallex; copy?: boolean; retry?: FeeRetry; freeEur?: number } = {}): Promise<World> {
  const db = openDb(":memory:"), awx = o.awx ?? new FakeAirwallex();
  await seedTreasury(db, awx, awx, o.freeEur);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(LICENCE), LICENCE, start);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const id = out.proposal.proposal_id, rail = railOf(db, awx, undefined, o.copy);
  approveSigned(db, id, start);
  awx.calls.length = 0;
  return { db, id, awx, rail, sent: () => creates(awx), pay: () => rail.within("airwallex", () => executeInvoicePayment(db, rail, null, id, now, o.retry)) };
}
/** One in pounds, with a conversion first. */
async function supplierPounds(o: { copy?: boolean } = {}): Promise<World> {
  const w = await supplierWorld(start, { passkeys: true });
  ends.push(() => { w.done(); });
  const { proposalId: id, terms } = await w.approvedPayment(UK, "uk.pdf");
  expect(terms.conversion).toBeTruthy();
  const awx = w.awx as unknown as FakeAirwallex, rail = railOf(w.db, awx, undefined, o.copy);
  awx.calls.length = 0;
  return { db: w.db, id, awx, rail, sent: () => creates(awx), pay: () => rail.within("airwallex", () => executeSupplierPayment(w.db, rail, null, id, now)) };
}
async function batchWorld(o: { copy?: boolean } = {}): Promise<World & { batches: FakeBatchTransfers; lines: string[] }> {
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
  const id = (await payApInvoices(db, awx, ids, start)).batch!.proposal_id, rail = railOf(db, awx, batches, o.copy);
  approveSigned(db, id, start);
  const lines = (db.prepare("SELECT proposal_id AS p FROM batch_lines WHERE batch_id = ? ORDER BY position").all(id) as { p: string }[]).map((r) => r.p);
  expect(lines).toHaveLength(2);
  return {
    db, id, awx, rail, batches, lines,
    sent: () => batches.calls.filter((c) => c === "addItems" || c === "submitBatch"),
    pay: () => rail.within("airwallex", () => executeAsOneAirwallexBatch(db, { batches: rail.batches!, rail }, id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" }, now })),
  };
}

const setting = (db: DB, key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
const list = (name: string): SanctionsDataset => ({
  schema: SANCTIONS_SCHEMA, version: "made up", built_at: start.toISOString(), entries: [{ id: "EU.9100.01", list: "EU", type: "entity", names: [name], countries: [] }],
  sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: start.toISOString(), fetched_at: start.toISOString(), sha256: "0".repeat(64), bytes: 1, entries: 1 }],
});
const termsOf = (w: World, id = w.id) => JSON.parse((w.db.prepare("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?").get(id) as { t: string }).t) as { beneficiary_name: string; beneficiary_id: string; transfer_request_id: string; expires_at: string };
const vendor = (w: World) => termsOf(w).beneficiary_name;
/** Somebody at Airwallex changes the account behind the payee's id: another one, made up. */
const otherAccount = (w: World, id = w.id) => { w.awx.changedPayees.set(termsOf(w, id).beneficiary_id, { iban: "NL91ABNA0417164300" }); };
const payout = (w: World) => w.db.prepare("SELECT status, failure_type FROM transfers").all();
const CLOSED = [{ status: "CANCELLED", failure_type: "held_by_purser" }];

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
const PAYEE_CHANGED: (typeof CHANGES)[number] = ["the payee's account is changed at Airwallex", otherAccount, /^payee_at_bank: the payee at Airwallex is not the one on file any more: the account/];
const COPY_SAYS = "made up: the copy did not answer";
/** Airwallex with a list of what its next transfer creates answer instead: a lost answer (nothing made), or its own fee refusal. */
class Faulty extends FakeAirwallex {
  plan: ("lost" | "fee")[] = [];
  lookUpFails = false;
  override async createTransfer(t: NewTransfer): Promise<Transfer> {
    const n = this.plan.shift();
    if (n) this.calls.push("createTransfer");
    if (n === "lost") throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up"));
    if (n === "fee") throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create");
    return super.createTransfer(t);
  }
  override async findTransferByRequestIdStrict(id: string) {
    if (this.lookUpFails && this.calls.includes("createTransfer")) throw new Error("look-up unavailable");
    return super.findTransferByRequestIdStrict(id);
  }
}

describe("the order right before the bank", () => {
  // From the copy's answer on: what was awaited there before there was a copy, in that order, and the balance ("again:") where it
  // was read only when the payment began.
  it("the copy first, then the executor's reads and last checks, then the create: and without a copy the same calls", async () => {
    const roads: [string, (copy: boolean) => Promise<World>, string[]][] = [
      ["invoice", (copy) => invoiceWorld({ copy }), ["copy", "again:balances", "readPayee", "stop", "createTransfer"]],
      ["invoice, converted first", (copy) => invoiceWorld({ copy, freeEur: 1_000 }), ["copy", "again:balances", "stop", "createConversion", "copy", "again:balances", "readPayee", "stop", "createTransfer"]],
      ["pounds", (copy) => supplierPounds({ copy }), ["copy", "again:balancesAll", "stop", "createConversionAny", "copy", "balancesAll", "readPayee", "stop", "createPayoutTransfer"]],
      ["batch", (copy) => batchWorld({ copy }), ["copy", "readPayee", "readPayee", "stop", "addItems", "copy", "quoteBatch", "listItems", "findTransferByRequestIdStrict", "findTransferByRequestIdStrict", "again:balances", "readPayee", "readPayee", "stop", "submitBatch"]],
    ];
    for (const [road, make, want] of roads) {
      const seen = { with: [] as string[], without: [] as string[] };
      for (const how of ["with", "without"] as const) {
        const w = await make(how === "with");
        order = [];
        await w.pay();
        seen[how] = order;
        expect(held(w.db)).toEqual([]);
      }
      const from = seen.with.indexOf("copy"), to = seen.with.indexOf(want.at(-1)!);
      expect(seen.with.slice(from, to + 1), road).toEqual(want.map((x) => x.replace("again:", "")));
      expect(seen.without, road).toEqual([...seen.with.slice(0, from), ...want.filter((x) => x !== "copy" && !x.startsWith("again:")), ...seen.with.slice(to + 1)]);
    }
  });

  it.each([...CHANGES, PAYEE_CHANGED])("an invoice payment, and %s: nothing is sent, and nothing stays under way", async (name, change, words) => {
    const w = await invoiceWorld();
    waiting = () => { change(w); };
    await expect(w.pay()).rejects.toThrow(words);
    expect(w.sent()).toEqual([]);
    // Before the payout row is written, but for the payee, which is read last.
    expect(payout(w)).toEqual(name === PAYEE_CHANGED[0] ? CLOSED : []);
    expect(held(w.db)).toEqual([expect.objectContaining({ before: "transfer", reason: expect.stringMatching(words) as string })]);
  });

  it.each([...CHANGES, PAYEE_CHANGED])("a supplier payment in pounds, and %s: its conversion is not made, and its payout is not sent", async (name, change, words) => {
    for (const at of name === PAYEE_CHANGED[0] ? ["transfer"] as const : ["conversion", "transfer"] as const) {
      clock = start;
      useSanctionsList(null);
      const w = await supplierPounds();
      waiting = (what) => { if (what === at) change(w); };
      await expect(w.pay(), at).rejects.toThrow(words);
      expect(w.sent(), at).toEqual(at === "conversion" ? [] : ["createConversionAny"]);
      expect(held(w.db).map((h) => h.before)).toEqual([at]);
    }
  });

  it.each<[string, () => Promise<World>, What, (w: World) => void, RegExp, string[]]>([
    ["an invoice payment", () => invoiceWorld(), "transfer", (w) => { w.awx.bal.EUR.availableCents = 2_000_000; }, /^EUR would now drop under its floor/, []],
    ["an invoice payment's conversion", () => invoiceWorld({ freeEur: 1_000 }), "conversion", (w) => { w.awx.bal.USD.availableCents = 0; }, /^USD would now drop under its floor/, []],
    ["an invoice payment, converted first", () => invoiceWorld({ freeEur: 1_000 }), "transfer", (w) => { w.awx.bal.EUR.availableCents = 2_000_000; }, /^EUR would now drop under its floor/, ["createConversion"]],
    ["a supplier payment's conversion", () => supplierPounds(), "conversion", (w) => { w.awx.bal.EUR.availableCents = 0; }, /^EUR would now drop under its floor/, []],
    ["a supplier payment", () => supplierPounds(), "transfer", (w) => { w.awx.balOf("GBP").availableCents = 0; }, /^GBP would now drop under its floor/, ["createConversionAny"]],
  ])("%s, and the balance goes down: its floor is judged on what is there after the wait", async (_, make, at, change, words, sent) => {
    const w = await make();
    waiting = (what) => { if (what === at) change(w); };
    await expect(w.pay()).rejects.toThrow(words);
    expect([w.sent(), payout(w), w.db.prepare("SELECT 1 FROM payout_reservations WHERE status = 'HELD'").all()]).toEqual([sent, [], []]);
  });

  it.each<[string, (w: World & { lines: string[]; batches: FakeBatchTransfers }) => void, RegExp]>([
    ["the signed window ends", (w) => { clock = expiry(w); }, /the approved terms expired at/],
    ["the balance goes down", (w) => { w.awx.bal.EUR.availableCents = 100_000; }, /^EUR would drop under its floor/],
    ["the second line's payee is changed at Airwallex", (w) => { otherAccount(w, w.lines[1]); }, /payee_at_bank: the payee at Airwallex is not the one on file any more/],
    ["somebody changes a line in Airwallex's draft", (w) => { const [b] = w.batches.batches.values(); b!.items[1]!.input.amountCents += 1; }, /amount at Airwallex is/],
    ["the second line's invoice is rejected", (w) => { w.db.prepare("UPDATE ap_invoices SET status = 'rejected' WHERE proposal_id = ?").run(w.lines[1]); }, /was rejected; nothing is sent for it/],
    ["a canary is found in the second line's document", (w) => {
      const { d } = w.db.prepare("SELECT doc_sha256 AS d FROM ap_invoices WHERE proposal_id = ?").get(w.lines[1]) as { d: string };
      tripCanary(w.db, { agent: "checker", where: "agent_text", documentSha256: d, hit: { id: "canary-nl-1", rail: "iban", last4: "0001" } });
    }, /canary_tripped/],
    ["the key that signed the batch is revoked", (w) => { w.db.prepare("UPDATE passkeys SET status = 'REVOKED'").run(); }, /revoked/],
  ])("a batch about to be submitted, and %s: its draft is deleted and nothing is submitted", async (_, change, words) => {
    const w = await batchWorld();
    let asked = 0;
    waiting = () => { if (++asked === 2) change(w); };
    expect(await w.pay()).toMatchObject({ outcome: "REFUSED", differences: expect.arrayContaining([expect.stringMatching(words)]) as string[] });
    expect(w.sent()).toEqual(["addItems"]);
    expect([...w.batches.batches.values()].map((b) => b.batch.status)).toEqual(["CANCELLED"]);
    // A later run submits nothing on that signature either.
    waiting = null;
    await expect(w.pay()).rejects.toThrow();
    expect(w.sent()).toEqual(["addItems"]);
  });

  it.each<[string, (w: World) => void]>([
    ["the signed window ends", (w) => { clock = expiry(w); }],
    ["its key is revoked", (w) => { w.db.prepare("UPDATE passkeys SET status = 'REVOKED'").run(); }],
    ["a payee is changed at Airwallex", (w) => { otherAccount(w, (w as World & { lines: string[] }).lines[0]); }],
  ])("a batch before its lines are added, and %s: no line is added", async (_, change) => {
    const w = await batchWorld();
    waiting = () => { change(w); };
    expect(await w.pay()).toMatchObject({ outcome: "REFUSED" });
    expect(w.sent()).toEqual([]);
  });

  it("a conversion the CFO signed by itself, and its window ends or the agent is paused: nothing is converted", async () => {
    for (const [change, words] of [[null, null], [(w: World) => { clock = expiry(w); }, /the approved terms expired at/], [(w: World) => { setting(w.db, "pause.treasury", "on"); }, /paused by the CFO/], ["refused", COPY_SAYS]] as const) {
      clock = start;
      const db = openDb(":memory:"), awx = new FakeAirwallex();
      await seedTreasury(db, awx, awx);
      setSetting(db, "human", "eur_obligations", "0.00");
      setting(db, "treasury.fx_threshold_eur", "1.00");
      const id = proposeFxConversion(db, SUGGESTED, FORECAST, start).proposal_id, rail = railOf(db, awx);
      approveSigned(db, id, start);
      const w: World = { db, id, awx, rail, sent: () => creates(awx), pay: () => rail.within("airwallex", () => executeFxConversion(db, rail, id, now)) };
      waiting = () => { if (change === "refused") return COPY_SAYS; change?.(w); };
      order = [];
      if (words) await expect(w.pay()).rejects.toThrow(words); else expect(await w.pay()).toMatchObject({ outcome: "EXECUTED" });
      expect(w.sent()).toEqual(words ? [] : ["createConversionAny"]);
      if (!words) expect(order.slice(order.indexOf("copy"))).toEqual(["copy", "balancesAll", "createQuoteAny", "stop", "createConversionAny"]);
    }
  });
});

describe("a payment sent more than once under one request id", () => {
  it("a lost answer: the copy is asked again before the resend, and what changed during that wait stops it", async () => {
    for (const change of [null, otherAccount, (w: World) => { clock = expiry(w); }, (w: World) => { setting(w.db, "pause.treasury", "on"); }]) {
      clock = start;
      const awx = new Faulty(), w = await invoiceWorld({ awx });
      awx.plan = ["lost"];
      let asked = 0;
      waiting = () => { if (++asked === 2) change?.(w); };
      if (change) await expect(w.pay()).rejects.toThrow(); else await w.pay();
      expect([asked, w.sent().length, awx.transfers.length]).toEqual([2, change ? 1 : 2, change ? 0 : 1]);
      // What may be at the bank stays under way.
      if (change) expect(payout(w)).toEqual([{ status: "SUBMITTING", failure_type: null }]);
    }
  });

  it("Airwallex's own fee refusal: the copy is asked again before each resend, its floor and payee read after it", async () => {
    const retry: FeeRetry = { delaysMs: [1_000], sleep: async () => { order.push("slept"); } };
    for (const change of [null, otherAccount, (w: World) => { w.awx.bal.EUR.availableCents = 0; }, (w: World) => { clock = expiry(w); }]) {
      clock = start;
      const awx = new Faulty(), w = await invoiceWorld({ awx, retry });
      awx.plan = ["fee"];
      let asked = 0;
      waiting = () => { if (++asked === 2) change?.(w); };
      order = [];
      if (change) await expect(w.pay()).rejects.toThrow("fee_unknown"); else await w.pay();
      expect([asked, w.sent().length, awx.transfers.length]).toEqual([2, change ? 1 : 2, change ? 0 : 1]);
      const after = order.slice(order.indexOf("slept"));
      expect(after.slice(0, 2)).toEqual(["slept", "copy"]);
      if (!change) expect(after.slice(2, 6)).toEqual(["balances", "readPayee", "stop", "createTransfer"]);
    }
  });

  it("a conversion begun before that the bank does not have: its quote is looked at after the wait, and one the bank has is adopted without the copy", async () => {
    const db = openDb(":memory:"), did: string[] = [];
    startStep(db, "P-1", 1, "conversion", "c-1", start);
    const made = { conversionId: "conv_1", requestId: "c-1", quoteId: "q_1", status: "SETTLED", buyAmountCents: 1, sellAmountCents: 1 };
    const run = (there: boolean, wait: number) => convertOnce(db, {
      proposalId: "P-1", requestId: "c-1", validTo: new Date(start.getTime() + 60_000).toISOString(), retry: true, now, find: async () => (there ? made : undefined),
      first: async () => { did.push("copy"); clock = new Date(clock.getTime() + wait); return null; }, before: () => { did.push("checks"); }, create: async () => { did.push("create"); return made; },
    });
    expect(await run(true, 0)).toMatchObject({ adopted: true });
    expect(did).toEqual([]);
    await expect(run(false, 60_000)).rejects.toThrow(/quote expired/);
    expect(did).toEqual(["copy"]);
    clock = start;
    expect(await run(false, 1_000)).toMatchObject({ adopted: false });
    expect(did).toEqual(["copy", "copy", "checks", "create"]);
  });

  /** A payment whose first send got no answer, in a run that ended there: its row stands SUBMITTING. */
  async function underWay(made: boolean): Promise<World & { awx: Faulty }> {
    const awx = new Faulty(), w = await invoiceWorld({ awx });
    if (made) awx.loseNextTransferAnswer = true; else awx.plan = ["lost"];
    awx.lookUpFails = true;
    await expect(w.pay()).rejects.toThrow();
    expect(payout(w)).toEqual([{ status: "SUBMITTING", failure_type: null }]);
    awx.lookUpFails = false;
    awx.calls.length = 0;
    order = [];
    return { ...w, awx };
  }
  it("a payment under way that the bank has is adopted, also while the copy does not answer: it is not asked", async () => {
    const w = await underWay(true);
    waiting = () => COPY_SAYS;
    await w.pay();
    expect([w.sent(), order.includes("copy"), w.awx.transfers.length]).toEqual([[], false, 1]);
    expect(w.db.prepare("SELECT transfer_id FROM transfers").all()).toEqual([{ transfer_id: w.awx.transfers[0]!.id }]);
  });
  it("one the bank does not have is sent once, after the copy and then the checks; refused, it stays under way", async () => {
    for (const change of [null, otherAccount, () => COPY_SAYS, (w: World) => { w.awx.bal.EUR.availableCents = 0; }]) {
      clock = start;
      waiting = null;
      const w = await underWay(false);
      waiting = () => change?.(w);
      if (change) await expect(w.pay()).rejects.toThrow(); else await w.pay();
      expect([w.sent().length, w.awx.transfers.length]).toEqual(change ? [0, 0] : [1, 1]);
      if (change) expect(payout(w)).toEqual([{ status: "SUBMITTING", failure_type: null }]);
      const after = order.slice(order.indexOf("copy"));
      if (!change) expect(after.slice(-5)).toEqual(["balances", "readPayee", "stop", "createTransfer", "balances"]);
    }
  });
});

describe("the process ends while the copy is awaited", () => {
  const status = (w: World) => (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(w.id) as { status: string }).status;
  const spokenFor = (w: World) => w.db.prepare("SELECT currency, status FROM payout_reservations WHERE status = 'HELD'").all();
  /** The ledger as the process left it on the disk when it ended in the `nth` wait before such a create, and the next process on it. */
  async function endedIn(w: World, at: What, execute: (db: DB, rail: RoutedRail) => Promise<unknown>, nth = 1, batches?: FakeBatchTransfers): Promise<World> {
    const file = join(dir, `ended-${ends.length}.sqlite`);
    let asked = 0;
    const ended = new Promise<void>((ok) => {
      const ask = w.rail.beforeCreate.bind(w.rail);
      w.rail.beforeCreate = (what, ref) => { if (what !== at || ++asked < nth) return ask(what, ref); w.db.prepare("VACUUM INTO ?").run(file); ok(); return new Promise(() => undefined); };
    });
    void w.pay();
    await ended;
    const db = openDb(file), rail = railOf(db, w.awx, batches);
    ends.push(() => { db.close(); });
    w.awx.calls.length = 0;
    return { ...w, db, rail, sent: () => creates(w.awx), pay: () => { resuming.add(db, w.id); return rail.within("airwallex", () => execute(db, rail)).finally(() => { resuming.delete(db, w.id); }); } };
  }
  const invoice = async (o: Parameters<typeof invoiceWorld>[0] = {}, at: What = "transfer") => { const w = await invoiceWorld(o); return endedIn(w, at, (db, rail) => executeInvoicePayment(db, rail, null, w.id, now)); };
  const pounds = async (at: What) => { const w = await supplierPounds(); return endedIn(w, at, (db, rail) => executeSupplierPayment(db, rail, null, w.id, now)); };
  const steps = (w: World) => (w.db.prepare("SELECT step, status FROM money_steps ORDER BY n").all() as { step: string; status: string }[]).map((s) => `${s.step} ${s.status}`);

  it("before a payout: its row is not written, and the next run pays it once", async () => {
    for (const [make, before] of [[() => invoice(), ["transfer STARTED"]], [() => pounds("transfer"), ["conversion DONE", "transfer STARTED"]], [() => pounds("conversion"), ["conversion STARTED"]]] as const) {
      const w = await make();
      expect([steps(w), payout(w), status(w)]).toEqual([before, [], "EXECUTING"]);
      await w.pay();
      expect([w.sent(), status(w), spokenFor(w)]).toEqual([before[0] === "conversion STARTED" ? ["createConversionAny", "createPayoutTransfer"] : [before.length === 1 ? "createTransfer" : "createPayoutTransfer"], "EXECUTED", []]);
    }
  });

  it.each([[undefined], [1_000]])("before a payout in euros (free before it: %s), and the balance falls meanwhile: judged anew, so nothing is sent, and it is over", async (freeEur) => {
    const w = await invoice({ freeEur });
    expect(steps(w)).toEqual([...(freeEur ? ["conversion DONE"] : []), "transfer STARTED"]);
    w.awx.bal.EUR.availableCents = 2_000_000;
    await expect(w.pay()).rejects.toThrow("EUR would now drop under its floor");
    expect([w.sent(), payout(w), status(w), spokenFor(w)]).toEqual([[], [], freeEur ? "FAILED" : "NEEDS_REAPPROVAL", []]);
    await expect(w.pay()).rejects.toThrow();
    expect(w.sent()).toEqual([]);
  });

  it.each<[What, string, (w: World) => void, RegExp]>([
    ["transfer", "the balance falls", (w) => { w.awx.balOf("GBP").availableCents = 0; }, /GBP would now drop under its floor/],
    ["transfer", "the payee on file is replaced", (w) => { w.db.prepare("UPDATE beneficiaries SET status = 'REPLACED'").run(); }, /is no longer the one on file/],
    ["conversion", "the payee on file is replaced", (w) => { w.db.prepare("UPDATE beneficiaries SET status = 'REPLACED'").run(); }, /is no longer the one on file/],
  ])("before a supplier's %s, and %s: the next run closes it and lets its money go", async (at, _, change, words) => {
    const w = await pounds(at);
    expect(spokenFor(w).length).toBeGreaterThan(0);
    change(w);
    await expect(w.pay()).rejects.toThrow(words);
    expect([w.sent(), payout(w), status(w), spokenFor(w), conversionUnanswered(w.db, w.id)]).toEqual([[], [], "NEEDS_REAPPROVAL", [], false]);
  });

  it("a line of a batch that is paid line by line is closed the same way", async () => {
    const w = await invoice();
    w.db.prepare("INSERT INTO batch_lines (batch_id, proposal_id, position, terms_sha256) VALUES ('P-9000', ?, 0, 'x')").run(w.id);
    w.awx.bal.EUR.availableCents = 0;
    await expect(w.pay()).rejects.toThrow("EUR would now drop under its floor");
    expect([w.sent(), status(w)]).toEqual([[], "NEEDS_REAPPROVAL"]);
  });

  it("one whose bank refused the conversion outright before is closed too", async () => {
    const w = await pounds("conversion");
    recordNothingConverted(w.db, w.id, (w.db.prepare("SELECT key FROM money_steps").get() as { key: string }).key, "made up: refused", start);
    w.db.prepare("UPDATE beneficiaries SET status = 'REPLACED'").run();
    await expect(w.pay()).rejects.toThrow(/is no longer the one on file/);
    expect([w.sent(), status(w)]).toEqual([[], "NEEDS_REAPPROVAL"]);
  });

  it("before a conversion, and its quote ends: nothing is converted, and its money is let go", async () => {
    const w = await pounds("conversion");
    clock = new Date(Date.parse((w.db.prepare("SELECT json_extract(terms_json, '$.conversion.valid_to') AS v FROM proposals WHERE proposal_id = ?").get(w.id) as { v: string }).v));
    await expect(w.pay()).rejects.toThrow(/quote expired/);
    expect([w.sent(), status(w), spokenFor(w)]).toEqual([[], "FAILED", []]);
  });

  it("while a conversion waits for the copy, no other payment of its bill may convert; once its payment is closed, one may", async () => {
    const w = await pounds("conversion"), bill = billOf(w.db, JSON.parse((w.db.prepare("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?").get(w.id) as { t: string }).t) as { invoice_no: string });
    expect(unansweredRefusal(w.db, bill)).toMatch(/nothing more is converted for this bill/);
    w.db.prepare("UPDATE proposals SET status = 'NEEDS_REAPPROVAL' WHERE proposal_id = ?").run(w.id);
    expect(unansweredRefusal(w.db, bill)).toBeNull();
  });

  it("a batch whose draft is at Airwallex: submitted once by the next run, or its draft deleted and its bills free", async () => {
    for (const [change, nth] of [[null, 1], [null, 2], [(w: World) => { clock = expiry(w); }, 1], [(w: World) => { w.db.prepare("UPDATE beneficiaries SET status = 'REPLACED'").run(); }, 2], [(w: World) => { w.awx.bal.EUR.availableCents = 100_000; }, 2]] as const) {
      clock = start;
      const b = await batchWorld();
      const w = await endedIn(b, "batch", (db, rail) => executeAsOneAirwallexBatch(db, { batches: rail.batches!, rail }, b.id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" }, now }), nth, b.batches);
      b.batches.calls.length = 0;
      order = [];
      change?.(w);
      expect(await w.pay()).toMatchObject({ outcome: change ? "REFUSED" : "SUBMITTED" });
      // Refused before anything more is asked or added.
      if (change) expect(order.filter((c) => c === "copy" || c === "addItems")).toEqual([]);
      expect([b.batches.calls.filter((c) => c === "submitBatch").length, b.batches.batches.size, [...b.batches.batches.values()].map((x) => x.batch.status === "CANCELLED")]).toEqual([change ? 0 : 1, 1, [!!change]]);
      expect(w.db.prepare("SELECT DISTINCT status FROM proposals").all()).toEqual([{ status: change ? "NEEDS_REAPPROVAL" : "EXECUTED" }]);
      expect(w.db.prepare("SELECT 1 FROM transfers WHERE status = 'SUBMITTING'").all()).toEqual([]);
    }
  });
  it("a batch that Airwallex shows past its draft when the next run would refuse it: taken over, never closed", async () => {
    const b = await batchWorld(), submit = b.batches.submitBatch.bind(b.batches), file = join(dir, "submitted.sqlite");
    // The bank took it, and the process ended before its answer.
    await new Promise<void>((ok) => { b.batches.submitBatch = async (id) => { await submit(id); b.db.prepare("VACUUM INTO ?").run(file); ok(); return new Promise(() => undefined); }; void b.pay(); });
    const db = openDb(file), rail = railOf(db, b.awx, b.batches);
    ends.push(() => { db.close(); });
    b.batches.calls.length = 0;
    clock = expiry(b);
    resuming.add(db, b.id);
    expect(await rail.within("airwallex", () => executeAsOneAirwallexBatch(db, { batches: rail.batches!, rail }, b.id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" }, now }))).toMatchObject({ outcome: "SUBMITTED" });
    resuming.delete(db, b.id);
    expect(b.batches.calls.filter((c) => c === "submitBatch" || c === "deleteBatch")).toEqual([]);
  });
  it("a batch that failed and that a person tries again keeps its draft while something refuses it", async () => {
    const b = await batchWorld(), submit = b.batches.submitBatch.bind(b.batches);
    b.batches.submitBatch = async () => { throw new Error("made up: away"); };
    await expect(b.pay()).rejects.toThrow("away");
    b.batches.submitBatch = submit;
    b.awx.bal.EUR.availableCents = 100_000;
    await expect(b.pay()).rejects.toThrow(/^EUR would drop under its floor/);
    expect([...b.batches.batches.values()].map((x) => x.batch.status)).toEqual(["DRAFTING"]);
    b.awx.bal.EUR.availableCents = 100_000_000;
    expect(await b.pay()).toMatchObject({ outcome: "SUBMITTED" });
  });
  it("a batch that never got its draft, refused by the next run: none is made for it", async () => {
    const b = await batchWorld(), file = join(dir, "no-draft.sqlite"), create = b.batches.createBatch.bind(b.batches);
    await new Promise<void>((ok) => { b.batches.createBatch = () => { b.db.prepare("VACUUM INTO ?").run(file); ok(); return new Promise(() => undefined); }; void b.pay(); });
    b.batches.createBatch = create;
    const db = openDb(file), rail = railOf(db, b.awx, b.batches);
    ends.push(() => { db.close(); });
    clock = expiry(b);
    resuming.add(db, b.id);
    await expect(rail.within("airwallex", () => executeAsOneAirwallexBatch(db, { batches: rail.batches!, rail }, b.id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" }, now }))).rejects.toThrow(/ran out/);
    resuming.delete(db, b.id);
    expect(b.batches.batches.size).toBe(0);
  });

  it("what may be at the bank is never closed: a payout whose row is written, one the host knows went out, and a conversion that was sent", async () => {
    const row = await invoice();
    row.db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) SELECT json_extract(terms_json, '$.transfer_request_id'), json_extract(terms_json, '$.invoice_no'), '1.00', 'EUR', 'SWIFT', '0.00', 'SUBMITTING', terms_sha256, '' FROM proposals WHERE proposal_id = ?").run(row.id);
    const known = await invoice();
    audit(known.db, "system", SENT_BEFORE_RESTORE, known.id, { payout_row: "none" });
    const sent = await pounds("conversion"), key = (sent.db.prepare("SELECT key FROM money_steps").get() as { key: string }).key;
    conversionSent(sent.db, sent.id, key, start);
    // And a later run of that one, which ends in its own wait.
    const again = await endedIn(sent, "conversion", (db, rail) => executeSupplierPayment(db, rail, null, sent.id, now));
    for (const w of [row, known, sent, again]) {
      w.db.prepare("UPDATE beneficiaries SET status = 'REPLACED'").run();
      await expect(w.pay()).rejects.toThrow();
      expect([w.sent(), status(w)]).toEqual([[], "EXECUTING"]);
    }
  });
});

describe("a copy that says no, or was not asked", () => {
  it("no before a payout in euros, and a person tries it again after the balance fell: judged anew, nothing is sent", async () => {
    const w = await invoiceWorld();
    waiting = () => COPY_SAYS;
    await expect(w.pay()).rejects.toThrow(COPY_SAYS);
    waiting = null;
    w.awx.bal.EUR.availableCents = 2_000_000;
    await expect(w.pay()).rejects.toThrow("EUR would now drop under its floor");
    expect(w.sent()).toEqual([]);
    w.awx.bal.EUR.availableCents = 100_000_000;
    await w.pay();
    expect(w.sent()).toEqual(["createTransfer"]);
  });

  it("no: each road ends there, in those words, and nothing is sent", async () => {
    const one = await invoiceWorld();
    waiting = () => COPY_SAYS;
    await expect(one.pay()).rejects.toThrow(COPY_SAYS);
    expect([one.sent(), payout(one), held(one.db).map((h) => h.reason)]).toEqual([[], [], [COPY_SAYS]]);
    for (const at of ["conversion", "transfer"] as const) {
      const pounds = await supplierPounds();
      waiting = (what) => (what === at ? COPY_SAYS : undefined);
      await expect(pounds.pay()).rejects.toThrow(COPY_SAYS);
      expect([pounds.sent(), payout(pounds), held(pounds.db)]).toEqual([at === "conversion" ? [] : ["createConversionAny"], [], [expect.objectContaining({ before: at, reason: COPY_SAYS })]]);
    }
    for (const n of [1, 2]) {
      const batch = await batchWorld();
      let asked = 0;
      waiting = () => (++asked === n ? COPY_SAYS : undefined);
      expect(await batch.pay()).toMatchObject({ outcome: "REFUSED", differences: [COPY_SAYS] });
      expect([batch.sent(), [...batch.batches.batches.values()].map((b) => b.batch.status)]).toEqual([n === 1 ? [] : ["addItems"], ["CANCELLED"]]);
      expect(batch.db.prepare("SELECT DISTINCT status FROM transfers").all()).toEqual([{ status: "CANCELLED" }]);
    }
  });

  it("a file for the company's own bank: not made when the copy says no, nor when the signed window ended while it was asked", async () => {
    for (const [change, words] of [[null, null], [() => COPY_SAYS, COPY_SAYS], [() => { vi.setSystemTime(start.getTime() + 86_400_000); }, /expired/]] as const) {
      vi.useFakeTimers({ toFake: ["Date"], now: start });
      const db = openDb(":memory:"), phone = await bankFileCompany(db, start);
      waiting = () => change?.();
      const file = filedBankPayout(db, phone, start, railOf(db, new FakeAirwallex()).outside);
      if (words) await expect(file).rejects.toThrow(words); else await file;
      expect(db.prepare("SELECT 1 FROM bank_files").all()).toHaveLength(words ? 0 : 1);
    }
  });

  // One yes lets one call of the lines go. More lines than one call takes would need the question before each.
  it("the lines of the largest batch go in one call", () => { expect(BATCH_MAX_LINES).toBeLessThanOrEqual(ITEMS_PER_CALL); });

  it("not asked: the rail refuses each kind of create at once, in either bank; asked, it lets that one go once, in that action", async () => {
    const w = await invoiceWorld(), batches = new FakeBatchTransfers(), rail = railOf(w.db, w.awx, batches), t = termsOf(w);
    const send = (id: string) => rail.createTransfer({ requestId: id, beneficiaryId: t.beneficiary_id, amountCents: 100, currency: "EUR", sourceCurrency: "EUR", reference: "x", reason: "x", approvalSha256: "a".repeat(64) });
    const draft = await batches.createBatch({ requestId: "b", name: "b", metadata: {} }), quote = await w.awx.createQuote({ buyCurrency: "EUR", sellCurrency: "USD", buyAmountCents: 100, validity: "MIN_1" });
    batches.calls.length = 0;
    order = [];
    const refused = async (f: () => Promise<unknown>) => { const e = await f().then(() => null, (x: unknown) => x); expect(e).toBeInstanceOf(HeldBeforeCreate); expect((e as HeldBeforeCreate).reason).toBe(NOT_ASKED_WORDS); };
    await rail.within("airwallex", async () => {
      await refused(() => send("r-1"));
      await refused(() => rail.createConversion({ requestId: "r-1", quote, approvalSha256: "a".repeat(64) }));
      await refused(() => rail.batches!.addItems(draft.id, []));
      await refused(() => rail.batches!.submitBatch(draft.id));
      // Asked for another create, or for this id as something else: not this one.
      await rail.beforeCreate("transfer", "r-2");
      await rail.beforeCreate("conversion", "r-1");
      await refused(() => send("r-1"));
    });
    await rail.within("simulated", () => refused(() => rail.createPayoutTransfer({ requestId: "r-3", beneficiaryId: "simben_1", amountCents: 100, currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: "x", reason: "x", approvalSha256: "a".repeat(64) } as never)));
    expect([creates(w.awx), batches.calls, order.filter((x) => x !== "copy")]).toEqual([[], [], []]);
    // What was asked in another action does not count here.
    await rail.within("airwallex", () => refused(() => send("r-2")));
    await rail.within("airwallex", async () => {
      await rail.beforeCreate("transfer", "r-4");
      expect((await send("r-4")).requestId).toBe("r-4");
      await refused(() => send("r-4"));
      // Asked, and the answer was no.
      waiting = () => COPY_SAYS;
      expect(await rail.beforeCreate("transfer", "r-5")).toBe(COPY_SAYS);
      await refused(() => send("r-5"));
    });
    expect(w.awx.transfers).toHaveLength(1);
  });

  it("a rail without a copy is not asked, refuses nothing for it, and looks at no window for it", async () => {
    const w = await invoiceWorld({ copy: false }), over = { expires_at: new Date(0).toISOString() };
    expect(await askedFirst(w.db, w.rail, "conversion", "r-1", over, now)).toBeNull();
    expect(await askedFirst(w.db, w.awx, "conversion", "r-1", over, now)).toBeNull();
    await w.pay();
    expect(w.sent()).toEqual(["createTransfer"]);
    const withCopy = await invoiceWorld();
    expect(await withCopy.rail.within("airwallex", () => askedFirst(withCopy.db, withCopy.rail, "conversion", "r-1", over, now))).toMatch(/^the approved terms expired at/);
  });
});
