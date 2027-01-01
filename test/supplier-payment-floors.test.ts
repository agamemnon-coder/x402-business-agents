// The reserve floors at execution for supplier payments (docs/controls.md, "Guards in code", the "USD reserve floor, at
// execution" row): src/executors/supplierPayment.ts checks the payout currency's floor before it converts, counting what
// the conversion brings in, and holds what the payout speaks for in the same step; a conversion run again after a lost
// answer, with nothing at Airwallex under its request_id, checks the sell currency's floor again on fresh balances. Each
// test fails if its check is taken out. A UK invoice in GBP, bought from EUR, on the Airwallex stand-in; test money only.
import "./support/fixedDay.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { executePayeeAdd, checkThenProposePayeeAdd, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { doDb } from "../src/db/doSql.js";
import { prepareDb } from "../src/db/migrate.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { toCents } from "../src/lib/money.js";
import { holdPayout } from "../src/policy/payoutLock.js";
import { chaos } from "../src/policy/saga.js";
import type { PlatformFields, SupplierPaymentTerms } from "../src/payouts/plan.js";
import { getSetting, setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { UK } from "./fakes/fxInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { standInBank } from "./support/standInBank.js";
import { approveSigned } from "./support/signedApproval.js";

const now = new Date();
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const ADDRESS = { street: "1 Supplier Street", city: "Supplier City", postcode: "12345" };
const HOW = "called the supplier's accounts team on the number in our signed 2025 purchase contract; they confirmed the account";
/** A second invoice from the same supplier, for less. */
const UK_SECOND = UK.replace(/HR-0042/g, "HR-0043").replace("Subtotal GBP 800.00\nVAT 20% GBP 160.00\nTotal due GBP 960.00", "Subtotal GBP 500.00\nVAT 20% GBP 100.00\nTotal due GBP 600.00");

let dir: string;
let db: DB;
let awx: FakeAirwallex;
let deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "sp-floors-"));
  db = openDb(":memory:");
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setSetting(db, "human", "eur_obligations", "0.00");
  awx.bal.GBP = { availableCents: 0, pendingCents: 0, reservedCents: 0 };
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => { chaos.at = null; rmSync(dir, { recursive: true, force: true }); });

const approve = (id: string) => { approveSigned(db, id, now); };
async function ingest(text: string, filename: string): Promise<string> {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename, source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice.id;
}
async function proposeAndApprove(invoiceId: string): Promise<{ id: string; terms: SupplierPaymentTerms }> {
  const p = await payApInvoice(db, awx, invoiceId, now);
  if (p.kind !== "proposed") throw new Error(p.reason);
  approve(p.proposal.proposal_id);
  return { id: p.proposal.proposal_id, terms: JSON.parse(p.proposal.terms_json) as SupplierPaymentTerms };
}
/** The UK supplier added in three steps, then its invoice's payment proposed and approved: GBP bought from EUR. */
async function approvedUk(text = UK): Promise<{ id: string; terms: SupplierPaymentTerms }> {
  const invoiceId = await ingest(text, "uk.pdf");
  const req = requestPayeeAddForInvoice(db, invoiceId, "treasury", now);
  recordPayeeAddVerification(db, req.add_id, { by: "the CFO", how: HOW, actor: "human", address: ADDRESS }, now);
  const add = await checkThenProposePayeeAdd(db, standInBank(), req.add_id, "treasury", now);
  approve(add.proposal_id);
  await executePayeeAdd(db, awx, add.proposal_id, { now: () => now, reader: parserOnly }, now);
  const p = await proposeAndApprove(invoiceId);
  if (!p.terms.conversion) throw new Error("the UK invoice is expected to need a conversion from EUR");
  return p;
}

const payoutCents = (t: SupplierPaymentTerms) => toCents(t.amount) + toCents(t.fee_reserve) + toCents((t as PlatformFields).platform_fee?.amount ?? "0.00");
const held = (db: DB, key: string) => db.prepare("SELECT currency, cents FROM payout_reservations WHERE key = ? AND status = 'HELD'").get(key) as { currency: string; cents: number } | undefined;
const statusOf = (id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const eurFloor = () => toCents(getSetting(db, "eur_floor", ""));

/** Stops the first execution to reach a saga checkpoint there until `go()`; `at` resolves when it got there. */
function pauseAt(point: string) {
  let go!: () => void;
  let reached!: () => void;
  const at = new Promise<void>((r) => { reached = r; });
  const release = new Promise<void>((r) => { go = r; });
  let first = true;
  chaos.at = (p) => (p === point && first ? (first = false, reached(), release) : undefined);
  return { at, go };
}

describe("the payout currency's floor before the conversion (supplierPayment.ts, the check on the payout currency)", () => {
  it("GBP already held by another payment under way: refused before anything is converted, nothing stays held", async () => {
    const { id, terms } = await approvedUk();
    // Exactly what the conversion buys covers the payout; another supplier payment, executing now, holds GBP 1.00 of it.
    expect(toCents(terms.conversion!.buy_amount) - payoutCents(terms)).toBeLessThan(100);
    holdPayout(db, "P-OTHER", "other-gbp-payout", "GBP", 100);
    await expect(executeSupplierPayment(db, awx, awx, id)).rejects.toThrow(/^GBP would now drop under its floor, commitments and payouts under way; a new proposal is needed$/);
    // Without this check the conversion would be made and only the payout refused: EUR sold for GBP nobody can pay out.
    expect(awx.calls).not.toContain("createConversionAny");
    expect(awx.conversions).toHaveLength(0);
    expect(awx.transfers).toHaveLength(0);
    expect(statusOf(id)).toBe("APPROVED");
    expect(held(db, terms.conversion!.request_id)).toBeUndefined();
    expect(held(db, terms.transfer_request_id)).toBeUndefined();
  });

  it("with nothing else spoken for, the same payment converts once and pays", async () => {
    const { id } = await approvedUk();
    const r = await executeSupplierPayment(db, awx, awx, id);
    expect(r.conversionId).not.toBeNull();
    expect(awx.conversions).toHaveLength(1);
    expect(awx.transfers).toHaveLength(1);
  });
});

describe("the payout's hold, taken with the check (supplierPayment.ts, the hold on the payout currency)", () => {
  it("GBP already in the account that one payment counts on is held for it; a second payment counting on it is refused", async () => {
    // GBP 500.00 already there: each invoice buys only its shortfall and counts on those 500 pounds.
    awx.bal.GBP!.availableCents = 50_000;
    awx.bal.EUR.availableCents += 10_000_000;
    const a = await approvedUk();
    const b = await proposeAndApprove(await ingest(UK_SECOND, "uk-second.pdf"));
    if (!b.terms.conversion) throw new Error("the second UK invoice is expected to need a conversion too");
    const fromBalanceA = payoutCents(a.terms) - toCents(a.terms.conversion!.buy_amount);
    expect(fromBalanceA).toBeGreaterThan(0);

    // A has judged the floors and holds what it speaks for, but has not reached Airwallex yet.
    const pause = pauseAt("conversion:before");
    const runA = executeSupplierPayment(db, awx, awx, a.id);
    await pause.at;
    expect(held(db, a.terms.transfer_request_id)).toEqual({ currency: "GBP", cents: fromBalanceA });
    await expect(executeSupplierPayment(db, awx, awx, b.id)).rejects.toThrow(/^GBP would now drop under its floor, commitments and payouts under way/);
    expect(awx.conversions).toHaveLength(0);
    pause.go();
    await runA;
    expect(awx.conversions).toHaveLength(1);
    expect(awx.transfers).toHaveLength(1);
    expect(awx.bal.GBP!.availableCents).toBeGreaterThanOrEqual(0);
  });
});

describe("two payments at once through two handles on one ledger (src/policy/payoutLock.ts, src/db/sameLedger.ts)", () => {
  const SCHEMA = readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");
  const LEDGER = readFileSync(new URL("../src/db/ledger.sql", import.meta.url), "utf8");
  const twoHandles: [string, () => [DB, DB]][] = [
    ["one Durable Object's storage", () => {
      const raw = new Database(":memory:");
      raw.pragma("foreign_keys = ON");
      const storage = sqliteDoStorage(raw);
      const one = doDb(storage, "company");
      prepareDb(one, SCHEMA, LEDGER);
      return [one, doDb(storage, "company")];
    }],
    ["one ledger file", () => [openDb(join(dir, "l.sqlite")), openDb(`${dir}/./l.sqlite`)]],
  ];
  it.each(twoHandles)("%s: one runs after the other, and only one passes the balance check", async (_what, open) => {
    const [one, two] = open();
    db = one;
    awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    setSetting(db, "human", "eur_obligations", "0.00");
    // GBP 500.00 already there: each invoice buys only its shortfall and counts on those same 500 pounds.
    awx.bal.GBP = { availableCents: 50_000, pendingCents: 0, reservedCents: 0 };
    awx.bal.EUR.availableCents += 10_000_000;
    const a = await approvedUk();
    const b = await proposeAndApprove(await ingest(UK_SECOND, "uk-second.pdf"));

    // The bank takes a moment to answer: without one queue both would read the same balances before either holds money.
    const read = awx.balancesAll.bind(awx);
    let reading = 0, most = 0;
    awx.balancesAll = async () => {
      most = Math.max(most, ++reading);
      await new Promise((r) => setTimeout(r, 20));
      reading--;
      return read();
    };
    const [x, y] = await Promise.allSettled([executeSupplierPayment(one, awx, awx, a.id), executeSupplierPayment(two, awx, awx, b.id)]);
    expect(most).toBe(1);
    expect(x.status).toBe("fulfilled");
    expect(y.status === "rejected" ? String(y.reason) : "paid too").toMatch(/GBP would now drop under its floor, commitments and payouts under way/);
    expect(awx.conversions).toHaveLength(1);
    expect(awx.transfers).toHaveLength(1);
    expect(awx.bal.GBP.availableCents).toBeGreaterThanOrEqual(0);
    one.close();
    two.close();
  });
});

describe("a conversion run again after a lost answer (supplierPayment.ts, the fresh check on a retry)", () => {
  /** The create is lost on its way once: Airwallex never got it; the conversion step stays STARTED, its EUR held. */
  async function lostOnce() {
    const p = await approvedUk();
    const create = awx.createConversionAny.bind(awx);
    let drops = 1;
    awx.createConversionAny = async (a) => { if (drops > 0) { drops--; throw new AirwallexAmbiguous("/fx/conversions/create", new Error("socket hang up")); } return create(a); };
    await expect(executeSupplierPayment(db, awx, awx, p.id)).rejects.toThrow(AirwallexAmbiguous);
    expect(statusOf(p.id)).toBe("FAILED");
    expect(awx.conversions).toHaveLength(0);
    expect(db.prepare("SELECT status FROM money_steps WHERE action_id = ? AND step = 'conversion'").pluck().get(p.id)).toBe("STARTED");
    return p;
  }

  it("EUR spent before the re-run: nothing under its request_id at Airwallex, so the floor is checked again and nothing is converted", async () => {
    const { id, terms } = await lostOnce();
    // The EUR left the account meanwhile: selling the quote's EUR would now cross the floor by one cent.
    awx.bal.EUR.availableCents = eurFloor() + toCents(terms.conversion!.sell_amount) - 1;
    await expect(executeSupplierPayment(db, awx, awx, id)).rejects.toThrow(/^EUR would now drop under its floor; a new proposal is needed$/);
    expect(awx.calls.filter((c) => c === "createConversionAny")).toHaveLength(0);
    expect(awx.conversions).toHaveLength(0);
    expect(awx.transfers).toHaveLength(0);
  });

  it("with the EUR still there, the re-run converts once, under the same request_id, and pays", async () => {
    const { id, terms } = await lostOnce();
    awx.bal.EUR.availableCents = eurFloor() + toCents(terms.conversion!.sell_amount);
    const r = await executeSupplierPayment(db, awx, awx, id);
    expect(awx.conversions.map((c) => c.requestId)).toEqual([terms.conversion!.request_id]);
    expect(r.transfer.requestId).toBe(terms.transfer_request_id);
    expect(awx.transfers).toHaveLength(1);
    expect(held(db, terms.conversion!.request_id)).toBeUndefined();
  });

  // One conversion per bill (src/policy/conversions.ts): only an answer for its own request id frees the EUR.
  it.each([
    ["the look-up fails", () => { awx.findConversionByRequestId = async () => { throw new AirwallexError(500, "internal_error", {}, "/fx/conversions"); }; }],
    ["nothing is found and the create is refused", () => { awx.createConversionAny = async () => { throw new AirwallexError(403, "forbidden", {}, "/fx/conversions/create"); }; }],
  ] as const)("%s on the re-run: its EUR stays held until a look-up after the quote's time finds nothing", async (_n, fails) => {
    const { id, terms } = await lostOnce(), find = awx.findConversionByRequestId.bind(awx), key = terms.conversion!.request_id;
    fails();
    await expect(executeSupplierPayment(db, awx, awx, id)).rejects.toThrow(AirwallexError);
    expect(held(db, key)).toEqual({ currency: "EUR", cents: toCents(terms.conversion!.sell_amount) });
    awx.findConversionByRequestId = find;
    const waits = () => db.prepare("SELECT status FROM ap_invoices WHERE proposal_id = ? OR status = 'ready'").pluck().all(id);
    await syncPayments(db, { now: () => new Date(Date.parse(terms.conversion!.valid_to) + 1000), rail: awx });
    expect([held(db, key) !== undefined, waits()]).toEqual([true, ["waiting_cfo"]]);
    await syncPayments(db, { now: () => new Date(Date.parse(terms.conversion!.valid_to) + 120_000), rail: awx });
    expect([held(db, key), waits()]).toEqual([undefined, ["ready"]]);
    expect(awx.conversions).toHaveLength(0);
  });

  it("a re-run after the quote's time converts nothing, though the bank finds nothing", async () => {
    const { id, terms } = await lostOnce();
    awx.calls.length = 0;
    await expect(executeSupplierPayment(db, awx, awx, id, () => new Date(Date.parse(terms.conversion!.valid_to) + 1000))).rejects.toThrow(/expired/);
    expect(awx.calls).not.toContain("createConversionAny");
  });
});
