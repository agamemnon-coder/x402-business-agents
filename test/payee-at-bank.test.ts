// The payee at Airwallex, read right before every create (src/policy/payeeAtBank.ts, 24 Dec 2026). A transfer names its
// payee by Airwallex's id only: an account changed behind that id after the CFO signed must stop the payout, on every way
// a create is sent (first send, resend, fee retry, replacement, a batch's items), and so must a payee that cannot be
// read. The honest payments still go once, and a payout Airwallex already holds is adopted without the read.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { AirwallexRest } from "../src/airwallex/adapter.js";
import { AirwallexAmbiguous, AirwallexError, type Airwallex } from "../src/airwallex/client.js";
import { gatewayCheck } from "../src/airwallex/gatewayRules.js";
import type { PayeeRead } from "../src/airwallex/port.js";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { checkThenProposePayeeAdd, executePayeeAdd, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeAsOneAirwallexBatch } from "../src/executors/airwallexBatch.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { replaceFailedPayout } from "../src/executors/replaceFailed.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { decide } from "../src/policy/approvals.js";
import { placeCloneHold, releaseCloneHolds } from "../src/policy/cloneHold.js";
import { payeeDifferences } from "../src/policy/payeeAtBank.js";
import { windowOver } from "../src/policy/submitSeal.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { ensureSecureTimeTables } from "../src/time/secureClock.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { UK, US } from "./fakes/fxInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { standInBank } from "./support/standInBank.js";

const now = new Date();
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const OTHER_IBAN = "NL91ABNA0417164300";
const FAST = { delaysMs: [15_000], sleep: async () => {} };
let dir: string, db: DB, awx: FakeAirwallex, deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "payee-at-bank-"));
  db = permitTypedApprovals(openDb(":memory:"));
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setSetting(db, "treasury", "eur_floor", "1000.00");
  setSetting(db, "treasury", "eur_obligations", "0.00");
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Terms { transfer_request_id: string; beneficiary_id: string; expires_at: string }
const approve = (id: string) => {
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
};
async function invoiceIn(text: string): Promise<string> {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "inv.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice.id;
}
/** A bill filed and signed: EUR to a supplier on file (Kit 11's executor), or a new supplier's (the payables executor). */
async function signed(text: string, newSupplier: boolean): Promise<{ id: string; bill: string; terms: Terms }> {
  const bill = await invoiceIn(text);
  if (newSupplier) {
    const req = requestPayeeAddForInvoice(db, bill, "treasury", now);
    recordPayeeAddVerification(db, req.add_id, { by: "the CFO", how: "called the supplier's accounts team on the number in our signed 2025 purchase contract; they confirmed the account", actor: "human", address: { street: "1 Supplier Street", city: "Supplier City", postcode: "12345" } }, now);
    const add = await checkThenProposePayeeAdd(db, standInBank(), req.add_id, "treasury", now);
    approve(add.proposal_id);
    await executePayeeAdd(db, awx, add.proposal_id, { now: () => now, reader: parserOnly }, now);
  }
  const p = await payApInvoice(db, awx, bill, now);
  if (p.kind !== "proposed") throw new Error(p.reason);
  approve(p.proposal.proposal_id);
  return { id: p.proposal.proposal_id, bill, terms: JSON.parse(p.proposal.terms_json) as Terms };
}
const KINDS = [
  { name: "invoice payment", start: () => signed(EN, false), run: (id: string) => executeInvoicePayment(db, awx, awx, id, () => now, FAST), create: "createTransfer" as const },
  { name: "supplier payment", start: () => signed(UK, true), run: (id: string) => executeSupplierPayment(db, awx, awx, id, () => now), create: "createPayoutTransfer" as const },
];
const said = (p: Promise<unknown>) => p.then(() => "it went through", (e: Error) => e.message);
const rowOf = (rid: string) => db.prepare("SELECT status, transfer_id FROM transfers WHERE request_id = ?").get(rid) as { status: string; transfer_id: string | null } | undefined;
const refusals = () => (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'payee.at_bank_refused'").all() as { payload_json: string }[]).map((r) => r.payload_json);
const changeAt = (t: Terms, to: Partial<PayeeRead> = { country: "NL", iban: OTHER_IBAN, accountNumber: null, bic: "ABNANL2A" }) => awx.changedPayees.set(t.beneficiary_id, to);

describe.each(KINDS)("$name: the account behind the signed payee's id", (k) => {
  it("changed at Airwallex after the signature: no create, the row closed, the bill held, the last four digits on record", async () => {
    const w = await k.start();
    changeAt(w.terms);
    expect(await said(k.run(w.id))).toMatch(/^payee_at_bank: the payee at Airwallex is not the one on file any more: the account/);
    expect(awx.transfers).toEqual([]);
    expect(rowOf(w.terms.transfer_request_id)).toEqual({ status: "CANCELLED", transfer_id: null });
    const [audited] = refusals();
    expect(JSON.parse(audited!)).toMatchObject({ proposal_id: w.id, account_at_airwallex_last4: "4300" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE payload_json LIKE ?").get(`%${OTHER_IBAN}%`)).toEqual({ n: 0 });
    await syncPayments(db, { now: () => now, rail: awx, bills: null });
    const held = apInvoice(db, w.bill)!;
    expect(held).toMatchObject({ status: "needs_review", proposal_id: null });
    expect(held.findings).toContainEqual(expect.objectContaining({ code: "payee_at_bank", level: "review", detail: expect.stringContaining("ending 4300") as string }));
    // A second look by code does not end it: only a person does.
    await recheck(db, { now: () => now, reader: parserOnly }, [w.bill]);
    expect(apInvoice(db, w.bill)!.status).toBe("needs_review");
    // Nor does the old signature send it later.
    expect(await said(k.run(w.id))).not.toBe("it went through");
    expect(awx.transfers).toEqual([]);
  });

  it("not readable: nothing is sent, and the bill waits for a person", async () => {
    const w = await k.start();
    awx.payeeUnreadable = true;
    expect(await said(k.run(w.id))).toMatch(/^payee_at_bank: the payee's account could not be read at Airwallex/);
    expect(awx.transfers).toEqual([]);
    expect(rowOf(w.terms.transfer_request_id)?.status).toBe("CANCELLED");
    await syncPayments(db, { now: () => now, rail: awx, bills: null });
    expect(apInvoice(db, w.bill)!.status).toBe("needs_review");
  });

  it("the same account, written with spaces and small letters: paid, once", async () => {
    const w = await k.start(), at = await awx.readPayee(w.terms.beneficiary_id);
    const odd = (s?: string | null) => (s ? s.toLowerCase().replace(/(.{2})/g, "$1 ") : s ?? null);
    changeAt(w.terms, { iban: odd(at.iban), accountNumber: odd(at.accountNumber), bic: odd(at.bic) });
    await k.run(w.id);
    expect(awx.transfers).toHaveLength(1);
    expect(refusals()).toEqual([]);
  });

  it("a payout Airwallex already holds is adopted on the resume, with the read failing", async () => {
    const w = await k.start(), find = awx.findTransferByRequestIdStrict.bind(awx);
    let made = false;
    const create = awx[k.create].bind(awx) as (t: never) => Promise<never>;
    awx[k.create] = (async (t: never) => { made = true; await create(t); throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up")); }) as never;
    awx.findTransferByRequestIdStrict = async (id) => { if (made) throw new Error("the read timed out"); return find(id); };
    expect(await said(k.run(w.id))).not.toBe("it went through");
    expect(rowOf(w.terms.transfer_request_id)).toEqual({ status: "SUBMITTING", transfer_id: null });
    awx.findTransferByRequestIdStrict = find;
    awx.payeeUnreadable = true;
    changeAt(w.terms);
    const reads = awx.payeeReads;
    await k.run(w.id);
    expect(awx.payeeReads).toBe(reads);
    expect(awx.transfers).toHaveLength(1);
    expect(rowOf(w.terms.transfer_request_id)?.transfer_id).toBe(awx.transfers[0]!.id);
  });

  it("changed while the first answer was lost and nothing arrived: no resend, and the row stays under way", async () => {
    const w = await k.start();
    let creates = 0;
    awx[k.create] = (async () => { creates++; changeAt(w.terms); throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up")); }) as never;
    expect(await said(k.run(w.id))).not.toBe("it went through");
    expect(await said(k.run(w.id))).toMatch(/^payee_at_bank/);
    expect(creates).toBe(1);
    expect(rowOf(w.terms.transfer_request_id)).toEqual({ status: "SUBMITTING", transfer_id: null });
  });

  it("the approval runs out while the payee is read: nothing is sent", async () => {
    const w = await k.start(), read = awx.readPayee.bind(awx);
    let at = now;
    awx.readPayee = async (id) => { const r = await read(id); at = new Date(Date.parse(w.terms.expires_at) + 1); return r; };
    const run = k.create === "createTransfer" ? executeInvoicePayment(db, awx, awx, w.id, () => at, FAST) : executeSupplierPayment(db, awx, awx, w.id, () => at);
    expect(await said(run)).toMatch(/the approved terms expired at/);
    expect(awx.transfers).toEqual([]);
  });

  it("changed before a failed payout is replaced: the replacement is not sent", async () => {
    const w = await k.start(), move = awx.transitionTransfer.bind(awx);
    awx.transitionTransfer = async (id, to, why) => move(id, to === "PAID" ? "FAILED" : to, why);
    await k.run(w.id).catch(() => undefined);
    awx.transitionTransfer = move;
    awx.balOf("GBP").availableCents += 10_000_000;
    expect(awx.transfers.map((t) => t.status)).toEqual(["CANCELLED"]);
    changeAt(w.terms);
    const out = await replaceFailedPayout(db, awx, awx, w.id, () => now);
    expect(out).toMatchObject({ outcome: "stopped", code: "held", reason: expect.stringMatching(/^payee_at_bank/) as string });
    expect(awx.transfers).toHaveLength(1);
    // The bill says why, and a second look by code does not make it ready.
    await syncPayments(db, { now: () => now, rail: awx, bills: null });
    const why = () => apInvoice(db, w.bill)!;
    expect(why()).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([expect.objectContaining({ code: "payee_at_bank", level: "review" })]) as unknown });
    await recheck(db, { now: () => now, reader: parserOnly }, [w.bill]);
    expect(why().status).toBe("needs_review");
  });
});

it("a host clock set back does not lengthen the approval: the verified time counts", () => {
  const over = new Date(now.getTime() + 60_000), t = { expires_at: over.toISOString() };
  expect(windowOver(db, t, now)).toBeNull();
  ensureSecureTimeTables(db);
  db.prepare("INSERT INTO secure_time_readings (bundle_sha256, lo_ms, hi_ms, agree_json, outvoted_json, bundle_json, local_at, source) VALUES ('x', ?, ?, '[]', '[]', '{}', ?, 'measured')").run(over.getTime(), over.getTime() + 1000, now.toISOString());
  expect(windowOver(db, t, now)).toMatch(/the approved terms expired/);
});

it("the answer lost, nothing arrived, and the approval runs out while the payee is read again: no resend", async () => {
  const w = await KINDS[0]!.start(), read = awx.readPayee.bind(awx);
  let creates = 0, at = now;
  awx.createTransfer = async () => { creates++; throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up")); };
  awx.readPayee = async (id) => { const r = await read(id); if (creates) at = new Date(Date.parse(w.terms.expires_at) + 1); return r; };
  await said(executeInvoicePayment(db, awx, awx, w.id, () => at, FAST));
  expect(creates).toBe(1);
  expect(rowOf(w.terms.transfer_request_id)).toEqual({ status: "SUBMITTING", transfer_id: null });
  expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.held_before_create' AND payload_json LIKE '%resend%expired%'").get()).toEqual({ n: 1 });
});

it("changed during the fee retry's wait: the retry is not sent", async () => {
  const w = await KINDS[0]!.start();
  let creates = 0;
  awx.createTransfer = async () => { creates++; throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create"); };
  expect(await said(executeInvoicePayment(db, awx, awx, w.id, () => now, { delaysMs: [15_000], sleep: async () => { changeAt(w.terms); } }))).toMatch(/fee_unknown/);
  expect(creates).toBe(1);
  expect(refusals()).toHaveLength(1);
});

it("the emergency stop pulled while the fee retry reads the payee: the retry is not sent", async () => {
  const w = await KINDS[0]!.start();
  const read = awx.readPayee.bind(awx);
  let creates = 0;
  awx.createTransfer = async () => { creates++; throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create"); };
  awx.readPayee = async (id) => { const r = await read(id); if (creates) setSetting(db, "human", "freeze", "on"); return r; };
  expect(await said(executeInvoicePayment(db, awx, awx, w.id, () => now, FAST))).toMatch(/fee_unknown/);
  expect(creates).toBe(1);
  expect(refusals()).toEqual([]);
});

it("a bill also held as a possible copy keeps the finding about its payee, after the copy is let go too", async () => {
  const w = await KINDS[0]!.start(), other = await invoiceIn(EN.replace(/BTX-2026-21/g, "BTX-2026-77"));
  changeAt(w.terms);
  await said(KINDS[0]!.run(w.id));
  placeCloneHold(db, { invoiceId: w.bill, otherInvoiceId: other, proposalId: null }, now);
  await syncPayments(db, { now: () => now, rail: awx, bills: null });
  expect(apInvoice(db, w.bill)!.findings.map((f) => f.code)).toContain("payee_at_bank");
  releaseCloneHolds(db, { invoiceId: w.bill, by: "Olga Owner", how: "test" }, now);
  await recheck(db, { now: () => now, reader: parserOnly }, [w.bill]);
  expect(apInvoice(db, w.bill)!).toMatchObject({ status: "needs_review" });
  expect(apInvoice(db, w.bill)!.findings.map((f) => f.code)).toContain("payee_at_bank");
});

describe("a batch sent as one Airwallex batch transfer", () => {
  const bill = (no: string, net: string, vat: string, total: string) => EN.replace(/BTX-2026-21/g, no).replace("Subtotal EUR 1,554.62", `Subtotal EUR ${net}`).replace("VAT 19% EUR 295.38", `VAT 19% EUR ${vat}`).replace("Total due EUR 1,850.00", `Total due EUR ${total}`);
  const batch = async () => {
    const bills = [await invoiceIn(bill("BTX-2026-41", "1,100.00", "209.00", "1,309.00")), await invoiceIn(bill("BTX-2026-42", "1,480.00", "281.20", "1,761.20"))];
    const b = (await payApInvoices(db, awx, bills as never, now)).batch!;
    approve(b.proposal_id);
    const line = (JSON.parse(b.terms_json) as { lines: { terms: Terms }[] }).lines[0]!.terms;
    return { id: b.proposal_id, bills, line, rail: new FakeBatchTransfers() };
  };
  const run = (b: { id: string; rail: FakeBatchTransfers }) => executeAsOneAirwallexBatch(db, { batches: b.rail, rail: awx }, b.id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" } });

  it("changed before the items are added: none is added, the draft is deleted, the bills wait for a person", async () => {
    const b = await batch();
    changeAt(b.line);
    expect(await run(b)).toMatchObject({ outcome: "REFUSED" });
    expect(b.rail.calls).not.toContain("addItems");
    expect(b.rail.calls).not.toContain("submitBatch");
    await syncPayments(db, { now: () => now, rail: awx, bills: null });
    expect(b.bills.map((x) => apInvoice(db, x)!.status)).toEqual(["needs_review", "needs_review"]);
  });

  it("changed between the items and the submit: not submitted; unchanged: submitted", async () => {
    const b = await batch(), quote = b.rail.quoteBatch.bind(b.rail);
    b.rail.quoteBatch = async (id) => { changeAt(b.line); return quote(id); };
    expect(await run(b)).toMatchObject({ outcome: "REFUSED" });
    expect(b.rail.calls).not.toContain("submitBatch");
  });

  it("the honest batch is submitted", async () => {
    const b = await batch();
    expect(await run(b)).toMatchObject({ outcome: "SUBMITTED" });
  });
});

describe("what counts as the same account", () => {
  const file = { iban_last4: "4300", iban_sha256: ibanSha(OTHER_IBAN), bic: "ABNANL2A", currency: "EUR", method: "SWIFT", details_json: null };
  const at: PayeeRead = { id: "b", country: "NL", currency: "EUR", iban: OTHER_IBAN, bic: "ABNANL2AXXX", methods: ["SWIFT"] };
  it("each part that differs is named; a head office's BIC with XXX is the same one", () => {
    expect(payeeDifferences(file, at)).toEqual([]);
    expect(payeeDifferences(file, { ...at, iban: "DE89370400440532013000" })).toEqual(["the account"]);
    expect(payeeDifferences(file, { ...at, iban: null })).toContain("the account (none was given)");
    expect(payeeDifferences(file, { ...at, bic: "RABONL2U" })).toEqual(["the bank's BIC"]);
    // The same IBAN with another branch of the same bank is the same account; without an IBAN the whole BIC counts.
    expect(payeeDifferences(file, { ...at, bic: "ABNANL2A123" })).toEqual([]);
    expect(payeeDifferences(file, { ...at, currency: "USD" })).toEqual(["the currency"]);
    expect(payeeDifferences(file, { ...at, methods: ["LOCAL"] })).toEqual(["the transfer method"]);
    expect(payeeDifferences(file, { ...at, methods: [] })).toEqual(["the transfer method"]);
  });
  it("an account number put beside the unchanged IBAN is another account; the IBAN's own national number is not", () => {
    const gb = { ...file, iban_sha256: ibanSha("GB:601613:31926819"), bic: "NWBKGB2L", currency: "GBP", method: "LOCAL" };
    const read: PayeeRead = { id: "b", country: "GB", currency: "GBP", iban: "GB29NWBK60161331926819", bic: "NWBKGB2L", methods: ["LOCAL"] };
    expect(payeeDifferences(gb, read)).toEqual([]);
    expect(payeeDifferences(gb, { ...read, accountNumber: "31926819", routingType: "sort_code", routingValue: "60-16-13" })).toEqual([]);
    for (const other of [{ accountNumber: "99999999", routingType: "sort_code", routingValue: "040004" }, { accountNumber: "99999999" }, { accountNumber: "3192" }, { routingType: "sort_code", routingValue: "0161" }, { accountNumber: "31926819", routingType: "sort_code", routingValue: "040004" }]) {
      expect(payeeDifferences(gb, { ...read, ...other })).toEqual(["the account (a second account number beside the IBAN)"]);
    }
    expect(payeeDifferences(file, { ...at, accountNumber: "0417164300" })).toEqual([]);
    expect(payeeDifferences(file, { ...at, accountNumber: "0417164301" })).toHaveLength(1);
  });
  it("an older US row: the routing number in its masked words counts; one on neither is not taken from Airwallex", () => {
    const us = { iban_last4: "6789", iban_sha256: ibanSha("US:123456789"), bic: "", currency: "USD", method: "LOCAL", details_json: JSON.stringify({ account: "ABA 021000021 · account ending 6789" }) };
    const read: PayeeRead = { id: "b", country: "US", currency: "USD", accountNumber: "123456789", routingType: "aba", routingValue: "021000021", methods: ["LOCAL"] };
    expect(payeeDifferences(us, read)).toEqual([]);
    expect(payeeDifferences(us, { ...read, routingValue: "026009593" })).toEqual(["the bank's routing number"]);
    expect(payeeDifferences({ ...us, details_json: null }, read)).toEqual(["the bank's routing number"]);
  });
  it("a US account at another routing number is another account", async () => {
    const w = await signed(US, true);
    changeAt(w.terms, { routingValue: "026009593" });
    expect(await said(executeSupplierPayment(db, awx, awx, w.id, () => now))).toMatch(/the bank's routing number/);
    expect(awx.transfers).toEqual([]);
  });
  it("the REST read asks for one payee by its id, over the gateway's list too, and takes no other payee's answer", async () => {
    const asked: string[] = [];
    const rest = (json: unknown) => new AirwallexRest({ call: async (m: string, p: string) => { asked.push(`${m} ${p}`); return json; } } as unknown as Airwallex);
    const json = { id: "ben-1", transfer_methods: ["SWIFT"], beneficiary: { bank_details: { bank_country_code: "NL", account_currency: "EUR", iban: OTHER_IBAN, swift_code: "ABNANL2A" } } };
    expect(await rest(json).readPayee("ben-1")).toMatchObject({ id: "ben-1", iban: OTHER_IBAN, bic: "ABNANL2A", methods: ["SWIFT"] });
    expect(asked).toEqual(["GET /beneficiaries/ben-1"]);
    await expect(rest({ ...json, id: "ben-2" }).readPayee("ben-1")).rejects.toThrow(/without its id/);
    expect(gatewayCheck({ method: "GET", path: "/beneficiaries/ben-1" })).toHaveProperty("rule");
  });
});
