// One Face ID → ONE Airwallex batch transfer (src/executors/airwallexBatch.ts, AIRWALLEX_BATCH_TRANSFER=on). Breaks if
// the signed batch reaches Airwallex as anything but exactly the signed lines, if a batch whose read-back differs is
// submitted, if a batch is created twice, if Purser approves or simulates past Airwallex's approval workflow, or if the
// path runs with its flag off. No network: the in-memory stand-ins only.
import "./support/fixedDay.js";
import { keepSent, paymentsWithoutPayout } from "../src/payouts/sentBeforeRestore.js";
import { allStandAt, whereItStands } from "../src/payouts/atBank.js";
import { followPayouts } from "../src/payouts/follow.js";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { paidTwice } from "../cloud/src/stands.js";
import { closePaidElsewhere, reopenPaidElsewhere } from "../src/ap/paidElsewhere.js";
import { resumeInterrupted } from "../src/policy/saga.js";
import { syncPayments } from "../src/ap/pay.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { batchTransferOn, FakeBatchTransfers, toBatch, toItem, itemBody } from "../src/airwallex/batchTransfers.js";
import { AirwallexError } from "../src/airwallex/client.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { batchRequestId, compareReadBack, executeAsOneAirwallexBatch, followAirwallexBatch, lineShapeRefusal } from "../src/executors/airwallexBatch.js";
import { cancelApproved, decide } from "../src/policy/approvals.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { executePaymentBatch } from "../src/executors/paymentBatch.js";
import { reconcileOpenPayouts } from "../src/payouts/reconcileOpen.js";
import { replacementRequestId } from "../src/payouts/requestId.js";
import { laterAttemptIds } from "../src/payouts/requestId.js";
import { toCents } from "../src/lib/money.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud } from "./support/cloud.js";
import { collectedThenReleased } from "./support/collectedCopy.js";
import { push } from "./support/pushed.js";

const now = new Date();
const ON = { AIRWALLEX_BATCH_TRANSFER: "on" };
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const bergtex = (no: string, net: string, vat: string, total: string) => EN
  .replace(/BTX-2026-21/g, no).replace("Subtotal EUR 1,554.62", `Subtotal EUR ${net}`).replace("VAT 19% EUR 295.38", `VAT 19% EUR ${vat}`).replace("Total due EUR 1,850.00", `Total due EUR ${total}`);
const INVOICES = [bergtex("BTX-2026-41", "1,100.00", "209.00", "1,309.00"), bergtex("BTX-2026-42", "1,480.00", "281.20", "1,761.20")];

type FakeSent = NonNullable<ReturnType<FakeBatchTransfers["batches"]["get"]>>;

let dir: string;
let db: DB;
let awx: FakeAirwallex;
let batches: FakeBatchTransfers;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "awxbatch-"));
  db = permitTypedApprovals(openDb(":memory:"));
  awx = new FakeAirwallex();
  batches = new FakeBatchTransfers();
  await seedTreasury(db, awx, awx);
  // Enough free EUR that no line needs a conversion (a line with one runs line by line).
  setSetting(db, "treasury", "eur_floor", "1000.00");
  setSetting(db, "treasury", "eur_obligations", "0.00");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const row = (id: string) => db.prepare("SELECT proposal_id, status, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { proposal_id: string; status: string; terms_json: string; terms_sha256: string };
const C = bergtex("BTX-2026-43", "1,000.00", "190.00", "1,190.00"), D = bergtex("BTX-2026-44", "900.00", "171.00", "1,071.00");
const signed = async (at = now, bills = INVOICES) => {
  const deps: InboxDeps = { dir, reader: parserOnly, now: () => at };
  const ids: number[] = [];
  for (const t of bills) {
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(t), filename: "invoice.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    ids.push(out.invoice.id as unknown as number);
  }
  const out = await payApInvoices(db, awx, ids as never, at);
  const batch = out.batch!;
  decide(db, { proposalId: batch.proposal_id, decision: "APPROVED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, at);
  return batch;
};
const lines = (batchId: string) => (JSON.parse(row(batchId).terms_json) as { lines: { proposal_id: string; terms_sha256: string; terms: Record<string, string> }[] }).lines;
const transfers = () => db.prepare("SELECT request_id, invoice_no, amount, status, transfer_id FROM transfers ORDER BY invoice_no").all() as { request_id: string; invoice_no: string; amount: string; status: string; transfer_id: string | null }[];
const closings = () => (db.prepare("SELECT subject, payload_json AS p FROM audit_log WHERE event = 'transfer.closed_with_batch' ORDER BY subject").all() as { subject: string; p: string }[]).map((r) => [r.subject, JSON.parse(r.p) as Record<string, unknown>] as const);
const refusedLines = () => (db.prepare("SELECT subject FROM audit_log WHERE event = 'transfer.refused_at_airwallex' ORDER BY subject").all() as { subject: string }[]).map((r) => r.subject);

describe("one signed batch as ONE Airwallex batch transfer", () => {
  it("creates one batch with exactly the signed lines, reads it back item by item, then submits; it waits IN_APPROVAL", async () => {
    const batch = await signed();
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r).toMatchObject({ outcome: "SUBMITTED", status: "IN_APPROVAL", differences: [] });
    expect(batches.calls).toEqual(["findBatchByRequestId", "listBatches", "createBatch", "addItems", "quoteBatch", "listItems", "submitBatch", "listItems"]);
    expect(batches.batches.size).toBe(1);
    const b = [...batches.batches.values()][0]!;
    expect(b.batch.requestId).toBe(batchRequestId(batch.terms_sha256));
    expect(b.batch.metadata.approval_sha256).toBe(batch.terms_sha256);
    for (const l of lines(batch.proposal_id)) {
      const item = b.items.find((i) => i.requestId === l.terms.transfer_request_id)!;
      expect(item.input).toMatchObject({ beneficiaryId: l.terms.beneficiary_id, currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: l.terms.reference });
      expect(item.input.metadata.approval_sha256).toBe(l.terms_sha256);
      expect(row(l.proposal_id).status).toBe("EXECUTED");
    }
    expect(row(batch.proposal_id).status).toBe("EXECUTED");
    // No single transfer was created, nothing was simulated, and the payouts hold their invoices while they wait.
    expect(awx.calls.filter((c) => c === "createTransfer" || c.startsWith("transition"))).toEqual([]);
    expect(transfers().map((t) => [t.status, t.transfer_id])).toEqual([["IN_APPROVAL", null], ["IN_APPROVAL", null]]);
    expect(() => db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('x', ?, '1.00', 'EUR', 'SWIFT', '1.00', 'SUBMITTING', 'h', 'now')").run(transfers()[0]!.invoice_no)).toThrow();
  });

  it("follows the batch once a person approves it in Airwallex's web app: each booked transfer id lands on its payout row", async () => {
    const batch = await signed();
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(await followAirwallexBatch(db, batches, batch.proposal_id)).toMatchObject({ status: "IN_APPROVAL", changed: false, booked: 0 });
    batches.decideInWebApp(r.awx_batch_id!, "approve");
    expect(await followAirwallexBatch(db, batches, batch.proposal_id)).toMatchObject({ status: "BOOKED", changed: true, booked: 2, mismatch: null });
    expect(transfers().every((t) => t.status === "SCHEDULED" && /^tr_b/.test(t.transfer_id ?? ""))).toBe(true);
    expect(batches.calls.filter((c) => c === "submitBatch")).toHaveLength(1);
  });

  it("records a rejection at Airwallex as not paid, and the invoices stay held", async () => {
    const batch = await signed();
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    batches.decideInWebApp(r.awx_batch_id!, "reject");
    expect(await followAirwallexBatch(db, batches, batch.proposal_id)).toMatchObject({ status: "APPROVAL_REJECTED", changed: true });
    expect(transfers().map((t) => t.status)).toEqual(["APPROVAL_REJECTED", "APPROVAL_REJECTED"]);
    // Said of each line, once, and of the batch; with one line paid it is no longer said of the batch.
    await followAirwallexBatch(db, batches, batch.proposal_id);
    expect(refusedLines()).toEqual(lines(batch.proposal_id).map((l) => l.proposal_id).sort());
    expect(allStandAt(db, batch.proposal_id, "refused_there")).toBe(true);
    db.prepare("UPDATE transfers SET status = 'PAID', transfer_id = 'tr_1' WHERE rowid = (SELECT MIN(rowid) FROM transfers)").run();
    expect(allStandAt(db, batch.proposal_id, "refused_there")).toBe(false);
    expect(whereItStands(db, batch.proposal_id)).toMatch(/1 of 2: rejected at Airwallex.*1 of 2: the bank has paid it/);
  });

  it("deletes the batch and submits nothing when an amount at Airwallex differs from the signed line", async () => {
    const batch = await signed();
    batches.tamper = (items) => { items[1]!.input.amountCents += 1; };
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r.outcome).toBe("REFUSED");
    expect(r.differences.join("\n")).toMatch(/amount at Airwallex is \d+\.\d{2}, signed/);
    expect(batches.calls).not.toContain("submitBatch");
    expect(batches.calls).toContain("deleteBatch");
    expect([...batches.batches.values()][0]!.batch.status).toBe("CANCELLED");
    expect(transfers().map((t) => t.status)).toEqual(["CANCELLED", "CANCELLED"]);
    expect(row(batch.proposal_id).status).toBe("NEEDS_REAPPROVAL");
    for (const l of lines(batch.proposal_id)) expect(row(l.proposal_id).status).toBe("NEEDS_REAPPROVAL");
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow();
    expect(batches.calls.filter((c) => c === "createBatch")).toHaveLength(1);
  });

  it("refuses an item Airwallex holds that the CFO did not sign, and a dropped line", async () => {
    const batch = await signed();
    batches.tamper = (items) => { items.push({ ...structuredClone(items[0]!), id: "bti_extra", requestId: "not-signed" }); };
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r.outcome).toBe("REFUSED");
    expect(r.differences.join("\n")).toMatch(/not a line the CFO signed/);
    const b2 = await (async () => { db = permitTypedApprovals(openDb(":memory:")); awx = new FakeAirwallex(); batches = new FakeBatchTransfers(); await seedTreasury(db, awx, awx); setSetting(db, "treasury", "eur_floor", "1000.00"); setSetting(db, "treasury", "eur_obligations", "0.00"); return signed(); })();
    batches.tamper = (items) => { items.pop(); };
    const r2 = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, b2.proposal_id, { env: ON });
    expect(r2.outcome).toBe("REFUSED");
    expect(r2.differences.join("\n")).toMatch(/holds 1 items, the CFO signed 2/);
  });

  it("refuses an unknown payee at validation (VALIDATION_FAILED) before anything is submitted", async () => {
    const batch = await signed();
    batches.knownBeneficiaries = new Set();
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r.outcome).toBe("REFUSED");
    expect(r.differences.join("\n")).toMatch(/VALIDATION_FAILED/);
  });

  it("adopts the batch after a lost create answer, by its request_id: never two batches", async () => {
    const batch = await signed();
    batches.loseNextCreateAnswer = true;
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r.outcome).toBe("SUBMITTED");
    expect(batches.batches.size).toBe(1);
    expect(batches.calls.slice(0, 4)).toEqual(["findBatchByRequestId", "listBatches", "createBatch", "findBatchByRequestId"]);
  });

  it("a re-run after a failed submit resumes the same Airwallex batch and replays no item twice", async () => {
    const batch = await signed();
    const submit = batches.submitBatch.bind(batches);
    batches.submitBatch = async () => { throw new Error("network: no answer"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/no answer/);
    expect(row(batch.proposal_id).status).toBe("FAILED");
    expect(transfers().map((t) => t.status)).toEqual(["SUBMITTING", "SUBMITTING"]);
    batches.submitBatch = submit;
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r).toMatchObject({ outcome: "SUBMITTED", status: "IN_APPROVAL" });
    expect(batches.batches.size).toBe(1);
    expect([...batches.batches.values()][0]!.items).toHaveLength(2);
    expect(batches.calls.filter((c) => c === "createBatch")).toHaveLength(1);
  });

  it("a FAILED batch with one line cancelled since, run again by either executor: nothing is sent for that line", async () => {
    const batch = await signed(), [gone, stays] = lines(batch.proposal_id).map((l) => l.proposal_id) as [string, string];
    // The first run began no line (its executor failed before each), so both are still approved and the batch is FAILED.
    await executePaymentBatch(db, batch.proposal_id, async () => { throw new Error("the runner died"); }, now);
    expect(row(batch.proposal_id).status).toBe("FAILED");
    expect(cancelApproved(db, gone, { by: "cfo", how: "test" }, now)).toEqual({ ok: true, cancelled: [gone] });
    // As ONE Airwallex batch transfer: the whole batch is refused before Airwallex is called.
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(gone);
    expect(batches.calls).not.toContain("createBatch"); expect(transfers()).toEqual([]);
    // Line by line: the other line is paid, and the cancelled one is not even offered to its executor.
    const ran: string[] = [];
    const r = await executePaymentBatch(db, batch.proposal_id, async (id) => { ran.push(id); await executeInvoicePayment(db, awx, awx, id); }, now);
    expect(ran).toEqual([stays]);
    expect(r.lines.map((l) => [l.proposal_id, l.outcome, l.status])).toEqual([[gone, "not paid", "NEEDS_REAPPROVAL"], [stays, "paid", "EXECUTED"]]);
    expect(awx.transfers).toHaveLength(1); expect(transfers()).toHaveLength(1);
    // Its own executor refuses it as well, whoever asks.
    await expect(executeInvoicePayment(db, awx, awx, gone)).rejects.toThrow();
    expect(awx.transfers).toHaveLength(1);
  });

  it("is on by default; does nothing with its emergency stop set, and nothing at Airwallex when Purser's own checks refuse", async () => {
    const batch = await signed();
    expect(batchTransferOn({})).toBe(true);
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: { AIRWALLEX_BATCH_TRANSFER: "off" } })).rejects.toThrow(/AIRWALLEX_BATCH_TRANSFER is not on/);
    setSetting(db, "treasury", "eur_floor", "34000.00");
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/floor/);
    // Only the look-ups "was this already sent?", reads; nothing is made.
    expect(batches.calls).toEqual(["findBatchByRequestId", "listBatches"]);
    expect(transfers()).toEqual([]);
    expect(row(batch.proposal_id).status).toBe("APPROVED");
  });

  it("refuses an unapproved batch and lines it cannot carry", async () => {
    const deps: InboxDeps = { dir, reader: parserOnly, now: () => now };
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(INVOICES[0]!), filename: "invoice.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    const out2 = await ingestDocument(db, deps, { bytes: await pdfOf(INVOICES[1]!), filename: "invoice.pdf", source: "upload" });
    if (out2.kind !== "invoice") throw new Error(out2.kind);
    const b = (await payApInvoices(db, awx, [out.invoice.id, out2.invoice.id] as never, now)).batch!;
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, b.proposal_id, { env: ON })).rejects.toThrow(/not approved/);
    expect(lineShapeRefusal({ proposal_id: "P-1", kind: "supplier_payment", terms: {} })).toMatch(/line by line/);
    expect(lineShapeRefusal({ proposal_id: "P-1", kind: "invoice_payment", terms: { currency: "EUR", method: "SWIFT", conversion: { quote_id: "q" } } })).toMatch(/conversion/);
    expect(batches.calls).toEqual([]);
  });
});

describe("the review's cases (12 November): never twice, never past a refusal, never on a partial read-back", () => {
  it("a lost submit answer, then a line-by-line run or a line on its own: refused, nothing sent as a single transfer", async () => {
    const batch = await signed();
    const submit = batches.submitBatch.bind(batches);
    batches.submitBatch = async (id) => { await submit(id); throw new Error("network: no answer"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/no answer/);
    expect([...batches.batches.values()][0]!.batch.status).toBe("IN_APPROVAL");
    await expect(executePaymentBatch(db, batch.proposal_id, async (id) => { await executeInvoicePayment(db, awx, awx, id); }, now)).rejects.toThrow(/never also run line by line/);
    for (const l of lines(batch.proposal_id)) await expect(executeInvoicePayment(db, awx, awx, l.proposal_id)).rejects.toThrow(/never sent on its own/);
    expect(awx.calls.filter((c) => c === "createTransfer")).toEqual([]);
    // The batch path resumes it: adopted after checking the items, recorded as waiting, never submitted twice.
    batches.submitBatch = submit;
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r).toMatchObject({ outcome: "SUBMITTED", status: "IN_APPROVAL" });
    expect(batches.calls.filter((c) => c === "submitBatch")).toHaveLength(1);
  });

  it("a refusal whose delete answer was lost finishes as refused on the re-run, never as executed", async () => {
    const batch = await signed();
    batches.tamper = (items) => { items[0]!.input.amountCents += 1; };
    const del = batches.deleteBatch.bind(batches);
    batches.deleteBatch = async (id) => { await del(id); throw new Error("network: no answer"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/no answer/);
    batches.deleteBatch = del;
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r.outcome).toBe("REFUSED");
    expect(row(batch.proposal_id).status).toBe("NEEDS_REAPPROVAL");
    expect(transfers().map((t) => t.status)).toEqual(["CANCELLED", "CANCELLED"]);
    expect(batches.calls).not.toContain("submitBatch");
  });

  it("a batch submitted elsewhere with an item the CFO did not sign is not adopted as executed", async () => {
    const batch = await signed();
    batches.submitBatch = async () => { throw new Error("network: no answer"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow();
    const b = [...batches.batches.values()][0]!;
    b.items.push({ ...structuredClone(b.items[0]!), id: "bti_x", requestId: "not-signed" });
    b.batch.status = "IN_APPROVAL";
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r.outcome).toBe("NOT_PAID");
    expect(r.differences.join()).toMatch(/not a line the CFO signed/);
    expect(row(batch.proposal_id).status).toBe("NEEDS_REAPPROVAL");
    expect(transfers().map((t) => t.status)).toEqual(["IN_APPROVAL", "IN_APPROVAL"]);
  });

  it("a rejection seen at submit is not recorded as executed", async () => {
    const batch = await signed();
    const submit = batches.submitBatch.bind(batches);
    batches.submitBatch = async (id) => { const b = await submit(id); batches.decideInWebApp(id, "reject"); return { ...b, status: "APPROVAL_REJECTED" }; };
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r.outcome).toBe("NOT_PAID");
    expect(row(batch.proposal_id).status).toBe("NEEDS_REAPPROVAL");
    expect(refusedLines()).toHaveLength(2);
  });

  it.each(["one transfer for both lines", "a transfer that carries the other line's request id"] as const)("%s: never two bills booked by it", async (what) => {
    const batch = await signed();
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    batches.decideInWebApp(r.awx_batch_id!, "approve");
    await followAirwallexBatch(db, batches, batch.proposal_id);
    // Two lines of one supplier and one amount, as the bank answers them.
    const [a, b] = lines(batch.proposal_id).map((l) => l.terms), idOf = (x: typeof a) => transfers().find((t) => t.request_id === x!.transfer_request_id)!.transfer_id!;
    const first = idOf(a), second = idOf(b);
    if (what === "one transfer for both lines") db.prepare("UPDATE transfers SET transfer_id = ? WHERE request_id = ?").run(first, b!.transfer_request_id!);
    const answers = (own: typeof a) => ({ requestId: a!.transfer_request_id, status: "PAID", currency: "EUR", amountCents: Math.round(Number(own!.amount) * 100), beneficiaryId: own!.beneficiary_id });
    let asked = 0;
    const rail = { getTransfer: async (id: string) => ({ id, ...answers(id === second || (what === "one transfer for both lines" && asked++ > 0) ? b : a) }) };
    await followPayouts(db, rail as never, now);
    expect(transfers().filter((t) => t.status === "PAID").map((t) => t.request_id)).toEqual([a!.transfer_request_id]);
  });

  it.each(["the signed payee", "another payee", "no payee named"] as const)("a booked line whose transfer has a request id of its own (%s) goes to a person, not to the books", async (who) => {
    const batch = await signed();
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    batches.decideInWebApp(r.awx_batch_id!, "approve");
    await followAirwallexBatch(db, batches, batch.proposal_id);
    const at = new Map(lines(batch.proposal_id).map((l) => [transfers().find((t) => t.request_id === l.terms.transfer_request_id)!.transfer_id!, l.terms]));
    const rail = (own: boolean) => ({ getTransfer: async (id: string) => ({ id, requestId: own ? `own-${id}` : at.get(id)!.transfer_request_id, status: "PAID", currency: "EUR", amountCents: Math.round(Number(at.get(id)!.amount) * 100), beneficiaryId: !own || who === "the signed payee" ? at.get(id)!.beneficiary_id : who === "another payee" ? "ben_999" : null }) });
    await followPayouts(db, rail(true) as never, now);
    expect(transfers().filter((t) => t.status === "PAID")).toEqual([]);
    // Under the request id that was signed it is paid.
    await followPayouts(db, rail(false) as never, now);
    expect(transfers().every((t) => t.status === "PAID")).toBe(true);
  });

  it("checks the EUR floor again on a re-run before anything is submitted", async () => {
    const batch = await signed();
    batches.createBatch = async () => { throw new Error("Airwallex /batch_transfers/create -> 400 validation_error"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/400/);
    setSetting(db, "treasury", "eur_floor", "34000.00");
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/floor/);
    // Its own payout rows are not counted twice: with room for exactly this batch, the re-run goes ahead.
    setSetting(db, "treasury", "eur_floor", "1000.00");
    batches.createBatch = FakeBatchTransfers.prototype.createBatch.bind(batches);
    expect((await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).outcome).toBe("SUBMITTED");
  });

  it("honours an emergency stop set while the batch was being read back: deleted, nothing submitted", async () => {
    const batch = await signed();
    const list = batches.listItems.bind(batches);
    batches.listItems = async (id) => { db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('freeze', 'on', ?)").run(now.toISOString()); return list(id); };
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    expect(r.outcome).toBe("REFUSED");
    expect(r.differences.join()).toMatch(/emergency stop/);
    expect(batches.calls).not.toContain("submitBatch");
  });

  it("closes the payout row of an item Airwallex failed to book, so its invoice is not held for ever", async () => {
    const batch = await signed();
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    batches.decideInWebApp(r.awx_batch_id!, "approve");
    const b = [...batches.batches.values()][0]!;
    b.items[1]!.status = "BOOKING_FAILED"; b.items[1]!.transferId = null; b.batch.status = "PARTIALLY_BOOKED";
    await followAirwallexBatch(db, batches, batch.proposal_id);
    expect(transfers().map((t) => t.status).sort()).toEqual(["CANCELLED", "SCHEDULED"]);
    // Written down under the line's own payout, once: the record says how it ended, and the cloud that nothing of it is out.
    await followAirwallexBatch(db, batches, batch.proposal_id);
    const off = transfers().find((t) => t.status === "CANCELLED")!.request_id, line = lines(batch.proposal_id).find((l) => l.terms.transfer_request_id === off)!;
    expect(closings()).toEqual([[off, { request_id: off, proposal_id: line.proposal_id, batch_id: batch.proposal_id, how: "BOOKING_FAILED" }]]);
    const c = testCloud(); try { const up = await push(c, db); expect(transfers().map((t) => up.payouts.get(t.request_id)).sort()).toEqual(["cancelled", "scheduled"]); } finally { c.close(); }
  });

  it("a batch that ends at Airwallex after it was submitted closes each line's payout, and says so of each, once", async () => {
    const batch = await signed();
    await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    [...batches.batches.values()][0]!.batch.status = "CANCELLED";
    for (let i = 0; i < 2; i++) await followAirwallexBatch(db, batches, batch.proposal_id);
    expect(closings().map(([id, p]) => [id, p.how])).toEqual(lines(batch.proposal_id).map((l) => [l.terms.transfer_request_id, "CANCELLED"]).sort());
    const c = testCloud(); try { const up = await push(c, db); expect([...up.payouts.values()]).toEqual(["cancelled", "cancelled"]); } finally { c.close(); }
  });
});

describe("the read-back comparison and the REST mapping", () => {
  const line = { proposal_id: "P-0002", terms_sha256: "a".repeat(64), terms: { transfer_request_id: "rq-1", beneficiary_id: "ben-1", amount: "100.00", fee_max: "20.00", reference: "INV-1", invoice_no: "INV-1", reason: "x" } as never };
  const batch = toBatch({ id: "b1", request_id: "r", status: "DRAFTING", total_item_count: 1, valid_item_count: 1, metadata: { approval_sha256: "s".repeat(64) }, quote_summary: { quotes: [{ amount_payer_pays: 113.4, fee_amount: 13.4, fee_currency: "EUR", source_currency: "EUR", transfer_currency: "EUR" }] } });
  const item = toItem({ id: "i1", request_id: "rq-1", status: "VALIDATED", transfer_draft: { beneficiary_id: "ben-1", transfer_amount: 100, transfer_currency: "EUR", source_currency: "EUR", transfer_method: "SWIFT", reference: "INV-1", reason: "x", fee_amount: 13.4, fee_currency: "EUR", amount_payer_pays: 113.4, metadata: { approval_sha256: "a".repeat(64) } } });

  it("agrees when everything matches, to the cent", () => {
    expect(compareReadBack([line], "s".repeat(64), batch, [item])).toEqual([]);
  });

  it("names each difference: payee, fee above its ceiling, a missing draft, the batch hash, the payer's total", () => {
    const d = compareReadBack([line], "t".repeat(64), { ...batch, quotes: [{ ...batch.quotes[0]!, payerPaysCents: 12_001 }] },
      [{ ...item, draft: { ...item.draft!, beneficiaryId: "ben-2", feeCents: 2001, payerPaysCents: 12_001 } }]);
    expect(d.join("\n")).toMatch(/approval hash/);
    expect(d.join("\n")).toMatch(/payee at Airwallex is ben-2, signed ben-1/);
    expect(d.join("\n")).toMatch(/fee EUR 20.01 is above the signed ceiling EUR 20.00/);
    expect(d.join("\n")).toMatch(/payer would pay EUR 120.01, above the signed EUR 120.00/);
    expect(compareReadBack([line], "s".repeat(64), batch, [{ ...item, draft: null }]).join()).toMatch(/no transfer draft/);
  });

  it("does not pass without a fee, a payer total or a quote, nor with a fee in another currency or totals that do not add up", () => {
    const S = "s".repeat(64);
    expect(compareReadBack([line], S, { ...batch, quotes: [] }, [{ ...item, draft: { ...item.draft!, feeCents: null, payerPaysCents: null } }]).join("\n"))
      .toMatch(/no fee[\s\S]*no amount the payer pays[\s\S]*no quote/);
    expect(compareReadBack([line], S, batch, [{ ...item, draft: { ...item.draft!, payerPaysCents: 99_900 } }]).join()).toMatch(/not the amount plus the fee/);
    expect(compareReadBack([line], S, batch, [{ ...item, draft: { ...item.draft!, feeCurrency: "USD" } }]).join()).toMatch(/fee is in USD/);
    expect(compareReadBack([line], S, batch, [{ ...item, draft: { ...item.draft!, reason: "other" } }]).join()).toMatch(/reason at Airwallex/);
    expect(compareReadBack([line], S, { ...batch, quotes: [{ ...batch.quotes[0]!, payerPaysCents: 11_000 }] }, [item]).join()).toMatch(/quote totals EUR 110.00, the items EUR 113.40/);
  });

  it("sends each item with the signed amount as a two-decimal string, a saved payee and its hash in metadata", () => {
    expect(itemBody({ requestId: "rq", beneficiaryId: "b", amountCents: 130_900, currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: "R", reason: "x", metadata: { approval_sha256: "h" } }))
      .toEqual({ request_id: "rq", beneficiary_id: "b", transfer_amount: "1309.00", transfer_currency: "EUR", source_currency: "EUR", transfer_method: "SWIFT", reference: "R", reason: "x", metadata: { approval_sha256: "h" } });
    expect(batchRequestId("a".repeat(64))).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(batchRequestId("a".repeat(64))).toBe(batchRequestId("a".repeat(64)));
  });
});

// Switched on in the flow (13 November): the approved batch's executor picks ONE Airwallex batch by default, with no
// setting in the environment; a host without a batch rail, or a batch whose lines do not all fit, runs line by line.
describe("was this already sent? The look-up a single payment makes, for the one batch (an outside reading, 24 Dec 2026)", () => {
  /** A payout Airwallex holds that this ledger, restored to an earlier point, knows nothing of. */
  const sentBefore = async (l: { terms: Record<string, string> }, over: { requestId?: string; amountCents?: number } = {}) => {
    const t = l.terms;
    await awx.createTransfer({ requestId: t.transfer_request_id!, beneficiaryId: t.beneficiary_id!, amountCents: toCents(t.amount!), currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: t.reference!, reason: "invoice", metadata: {}, ...over } as never);
    awx.calls.length = 0;
  };
  /** The rail refuses a repeated request id in Airwallex's own words. */
  const refusesRepeats = () => {
    const create = awx.createTransfer.bind(awx);
    awx.createTransfer = async (t) => {
      if (awx.transfers.some((x) => x.requestId === t.requestId)) throw new AirwallexError(400, "duplicate_request_id", {}, "/transfers/create");
      return create(t);
    };
  };
  const flow = async (id: string) => (await import("../src/executors/index.js")).execute(db, id, undefined, undefined, { rail: awx, sim: awx, batches });

  it("refused: a line Airwallex already holds under its request id; no batch is made, no row is written", async () => {
    const batch = await signed(), [first] = lines(batch.proposal_id);
    await sentBefore(first!);
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(new RegExp(`${first!.proposal_id}: Airwallex already holds`));
    expect(batches.batches.size).toBe(0);
    expect(transfers()).toEqual([]);
    expect(row(batch.proposal_id).status).toBe("APPROVED");
  });

  it("refused: a later attempt of a line's bill is at Airwallex", async () => {
    const batch = await signed(), [, second] = lines(batch.proposal_id);
    await sentBefore(second!, { requestId: laterAttemptIds(second!.terms.transfer_request_id!)[1]! });
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/already holds a later attempt/);
    expect(batches.batches.size).toBe(0);
    expect(transfers()).toEqual([]);
  });

  it("a look-up that fails sends nothing", async () => {
    const batch = await signed();
    awx.findTransferByRequestIdStrict = async () => { throw new Error("network: no answer"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/no answer/);
    expect(batches.batches.size).toBe(0);
    expect(transfers()).toEqual([]);
  });

  it("in the flow: exactly this payout is adopted and never sent again; the other line is paid", async () => {
    const batch = await signed(), [first] = lines(batch.proposal_id);
    await sentBefore(first!);
    refusesRepeats();
    await flow(batch.proposal_id);
    expect(batches.batches.size).toBe(0);
    expect(transfers().filter((t) => t.transfer_id)).toHaveLength(2);
    expect(awx.transfers.filter((t) => t.requestId === first!.terms.transfer_request_id)).toHaveLength(1);
  });

  it("refused in the flow: another amount under the line's request id is held for a person, not adopted", async () => {
    const batch = await signed(), [first] = lines(batch.proposal_id);
    await sentBefore(first!, { amountCents: 100 });
    refusesRepeats();
    await expect(flow(batch.proposal_id)).rejects.toThrow(/1 of 2 lines not paid/);
    expect(transfers().filter((t) => t.transfer_id)).toHaveLength(1);
    expect(batches.batches.size).toBe(0);
  });

  it("the signed batch itself is there already: adopted by its request id, not made again", async () => {
    const batch = await signed();
    await batches.createBatch({ requestId: batchRequestId(batch.terms_sha256), name: "before the restore", metadata: { approval_sha256: batch.terms_sha256 } });
    batches.calls.length = 0;
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).toMatchObject({ outcome: "SUBMITTED" });
    expect(batches.calls).not.toContain("createBatch");
    expect(batches.batches.size).toBe(1);
  });
});

// A batch waiting for Airwallex's approval holds no transfer yet, so a look-up of transfers alone does not see it.
describe("a restored ledger, and an earlier batch still at Airwallex (an outside reading, 24 Dec 2026)", () => {
  const flow = async (id: string) => (await import("../src/executors/index.js")).execute(db, id, undefined, undefined, { rail: awx, sim: awx, batches });
  /** Two bills sent in one batch; then the ledger as it was before, which signs the same two bills anew. */
  const restoredAfter = async (bills = INVOICES) => {
    const before = permitTypedApprovals(openDb(":memory:"));
    // The same company: its key travels with the ledger's backup.
    before.exec("DROP TRIGGER company_key_fixed");
    before.prepare("UPDATE company_key SET key = ?").run((db.prepare("SELECT key FROM company_key").get() as { key: string }).key);
    await seedTreasury(before, awx, awx);
    for (const [k, v] of [["eur_floor", "1000.00"], ["eur_obligations", "0.00"]] as const) setSetting(before, "treasury", k, v);
    const first = await signed(now, bills);
    await executeAsOneAirwallexBatch(db, { batches, rail: awx }, first.proposal_id, { env: ON });
    const sent = [...batches.batches.values()][0]!;
    expect(sent.batch.status).toBe("IN_APPROVAL");
    db = before;
    const again = await signed(new Date(now.getTime() + 1000), bills);
    expect(again.terms_sha256).not.toBe(first.terms_sha256);
    expect(lines(again.proposal_id).map((l) => l.terms.transfer_request_id).sort()).toEqual(sent.items.map((i) => i.requestId).sort());
    batches.calls.length = 0;
    return { again, sent };
  };
  const sends = () => awx.calls.filter((c) => c.startsWith("createTransfer") || c.startsWith("createPayoutTransfer"));

  it("refused: no second batch with the same bills, and nothing is written", async () => {
    const { again } = await restoredAfter();
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, again.proposal_id, { env: ON })).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    expect(batches.batches.size).toBe(1);
    expect(transfers()).toEqual([]);
    expect(row(again.proposal_id).status).toBe("APPROVED");
  });

  it.each(["IN_APPROVAL", "APPROVAL_REJECTED", "SCHEDULED", "BOOKED", "A_STATUS_NOT_KNOWN_HERE"])("refused in the flow, line by line too: the earlier batch is %s", async (status) => {
    const { again, sent } = await restoredAfter();
    sent.batch.status = status;
    await expect(flow(again.proposal_id)).rejects.toThrow(/2 of 2 lines not paid: .*is in batch btr_\d+ at Airwallex/);
    expect(batches.batches.size).toBe(1);
    expect(sends()).toEqual([]);
    expect(transfers()).toEqual([]);
  });

  it("refused: one of these bills paid on its own", async () => {
    const { again } = await restoredAfter();
    await expect(flow(lines(again.proposal_id)[0]!.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    expect(sends()).toEqual([]);
  });

  // The engine puts back the payout row of a payment its record outside the ledger says went out (src/payouts/sentBeforeRestore.ts).
  // That row is no send of this ledger's own: the batches are still read before the line goes out alone.
  it.each(["as a line of a batch", "as a payment"])("refused, on its own and line by line: the row of a payment that went out %s was put back after the restore", async (how) => {
    const { again } = await restoredAfter(), [first] = lines(again.proposal_id);
    expect(keepSent(db, paymentsWithoutPayout(db).map((p) => ({ ...p, in_batch: how === "as a line of a batch" })), now)).toHaveLength(2);
    expect(transfers().map((t) => t.status)).toEqual(["SUBMITTING", "SUBMITTING"]);
    await expect(flow(first!.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    await expect(flow(again.proposal_id)).rejects.toThrow(/2 of 2 lines not paid: .*is in batch btr_\d+ at Airwallex/);
    expect(batches.batches.size).toBe(1);
    expect(sends()).toEqual([]);
    expect(transfers().map((t) => t.status)).toEqual(["SUBMITTING", "SUBMITTING"]);
  });

  it("refused: a later attempt of a bill is in the earlier batch", async () => {
    const { again, sent } = await restoredAfter();
    sent.items[0]!.requestId = laterAttemptIds(sent.items[0]!.requestId)[0]!;
    sent.items.length = 1;
    await expect(flow(again.proposal_id)).rejects.toThrow(/1 of 2 lines not paid/);
    expect(sends()).toHaveLength(1);
  });

  it("a listing that fails sends nothing, in a batch or alone", async () => {
    const batch = await signed();
    batches.listBatches = async () => { throw new Error("Airwallex's batch list came without items"); };
    await expect(flow(batch.proposal_id)).rejects.toThrow(/batches could not be read in full/);
    await expect(flow(lines(batch.proposal_id)[0]!.proposal_id)).rejects.toThrow(/batches could not be read in full/);
    expect(batches.batches.size).toBe(0);
    expect(sends()).toEqual([]);
    expect(transfers()).toEqual([]);
  });

  it.each([["the earlier batch was cancelled", (b: FakeSent) => { b.batch.status = "CANCELLED"; }], ["its items will never be booked", (b: FakeSent) => { for (const i of b.items) i.status = "BOOKING_FAILED"; }],
    ["it is another company's", (b: FakeSent) => { b.batch.metadata.purser_company = "another"; }]])("paid as one batch: %s", async (_, change) => {
    const { again, sent } = await restoredAfter();
    change(sent);
    await flow(again.proposal_id);
    expect(batches.batches.size).toBe(2);
    expect(row(again.proposal_id).status).toBe("EXECUTED");
  });

  it("a batch this ledger knows is not read again: a second batch of other bills goes out", async () => {
    await executeAsOneAirwallexBatch(db, { batches, rail: awx }, (await signed()).proposal_id, { env: ON });
    const { heldInUnknownBatches } = await import("../src/payouts/openBatches.js");
    batches.calls.length = 0;
    expect(await heldInUnknownBatches(db, batches, [{ proposalId: "P", requestId: "an id no batch holds", all: ["an id no batch holds"] }])).toEqual([]);
    expect(batches.calls).toEqual(["listBatches"]);
  });

  // This ledger began its batch before it was restored a second time; an unknown batch holds the lines under the very ids
  // the refusal closes, so the bills' next plan takes other ids.
  it("a batch begun before is refused because its bills are in the earlier batch: they are not planned again, and a payment signed for them is not sent", async () => {
    const { again, sent } = await restoredAfter(), create = batches.createBatch.bind(batches), list = batches.listBatches.bind(batches);
    // Begun before that other batch was made: at that moment Airwallex listed none.
    batches.listBatches = async () => [];
    batches.createBatch = async () => { throw new Error("socket hang up"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, again.proposal_id, { env: ON })).rejects.toThrow(/hang up/);
    Object.assign(batches, { createBatch: create, listBatches: list });
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, again.proposal_id, { env: ON })).toMatchObject({ outcome: "REFUSED" });
    expect(sent.batch.status).toBe("IN_APPROVAL");
    expect(transfers().map((t) => t.status)).toEqual(["CANCELLED", "CANCELLED"]);
    const ready = (await syncPayments(db, { now: () => now })).map((i) => i.id);
    expect(ready).toHaveLength(2);
    expect(JSON.stringify(await payApInvoices(db, awx, ready as never, now))).toMatch(/already holds a later attempt of this bill/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE status = 'PENDING_APPROVAL'").get()).toEqual({ n: 0 });
    // The cloud is told what the earlier batch holds, not that these payouts ended with nothing out.
    const c = testCloud(); try { const up = await push(c, db); expect(transfers().map((t) => up.payouts.get(t.request_id))).toEqual(["conflict", "conflict"]); for (const id of ready) expect(await up.of(id)).toMatchObject({ status: "ready", stand: "unfinished" }); } finally { c.close(); }
  });

  // A probe of an outside reader (1 Jan 2027). `how`: the older batch holds the line under its own id, or its bill's next one; and how this ledger's own batch ends.
  it.each([["its own id", "CANCELLED"], ["a later id", "CANCELLED"], ["a later id", "APPROVAL_REJECTED"]])("its own draft stands there too, and an older batch holds a line under %s: adopted and then %s, its bills may still have been paid by the older one", async (under, end) => {
    const { again, sent } = await restoredAfter(), list = batches.listBatches.bind(batches), submit = batches.submitBatch.bind(batches), here = db;
    if (under === "a later id") for (const i of sent.items) i.requestId = replacementRequestId(i.requestId);
    // The life that was forgotten left the draft of this very batch there.
    db = permitTypedApprovals(new Database(here.serialize()) as unknown as DB); Object.assign(batches, { listBatches: async () => [], submitBatch: async () => { throw new Error("socket hang up"); } });
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, again.proposal_id, { env: ON })).rejects.toThrow(/hang up/);
    db = here; Object.assign(batches, { listBatches: list, submitBatch: submit });
    const draft = [...batches.batches.values()].find((x) => x !== sent)!; expect(draft.batch.status).toBe("DRAFTING");
    for (let i = 0; i < 2; i++) await expect(flow(again.proposal_id)).rejects.toThrow(new RegExp(`${draft.batch.id}.*DRAFTING.*delete`));
    const rids = lines(again.proposal_id).map((l) => l.terms.transfer_request_id!), noted = db.prepare("SELECT subject, payload_json AS p FROM audit_log WHERE event = 'transfer.in_unknown_batch' ORDER BY seq").all() as { subject: string; p: string }[];
    expect(noted.map((n) => [n.subject, (JSON.parse(n.p) as { request_id: string }).request_id]), "each line, once").toEqual(rids.map((id) => [id, under === "a later id" ? replacementRequestId(id) : id]));
    await batches.submitBatch(draft.batch.id);
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, again.proposal_id, { env: ON })).toMatchObject({ outcome: "SUBMITTED" });
    draft.batch.status = end as never; await followAirwallexBatch(db, batches, again.proposal_id);
    expect([transfers().map((t) => t.status), sent.batch.status]).toEqual([[end, end], "IN_APPROVAL"]);
    // A look-up of something else that was clear says nothing of that batch.
    for (const l of lines(again.proposal_id)) audit(db, "system", "execution.lookup_clear", l.proposal_id, { ends: ["filed_at_own_bank"] }, now);
    const c = testCloud(), bills = (db.prepare("SELECT id FROM ap_invoices WHERE proposal_id IS NOT NULL ORDER BY id").all() as { id: string }[]).map((x) => x.id);
    try { const up = await push(c, db); expect(rids.map((id) => up.payouts.get(id))).toEqual(["conflict", "conflict"]); expect(bills).toHaveLength(2); for (const id of bills) expect(await up.of(id)).toMatchObject({ open: ["sent"], stand: "unfinished" });
      // Asked again, as before the bills' next payment: the older batch is booked and no longer listed, so they may still have been paid; cancelled there, they were not.
      const { billRequestIds, heldInUnknownBatches } = await import("../src/payouts/openBatches.js"), ask = () => heldInUnknownBatches(db, batches, lines(again.proposal_id).map((l) => ({ proposalId: l.proposal_id, requestId: l.terms.transfer_request_id!, all: billRequestIds(db, l.terms as never, l.terms.transfer_request_id!) })));
      unlisted(sent.batch.id); sent.batch.status = "BOOKED"; expect(await ask()).toHaveLength(2); expect([...(await up.again(db)).payouts.values()]).toEqual(["conflict", "conflict"]);
      sent.batch.status = "CANCELLED"; expect(await ask()).toEqual([]); expect([...(await up.again(db)).payouts.values()]).toEqual(Array(2).fill(end === "CANCELLED" ? "cancelled" : "approval_rejected"));
    } finally { c.close(); }
  });

  const overs = () => (db.prepare("SELECT subject, payload_json AS p FROM audit_log WHERE event = 'transfer.unknown_batch_over' ORDER BY seq").all() as { subject: string; p: string }[]).map((r) => [r.subject, (JSON.parse(r.p) as { awx_batch_id?: string }).awx_batch_id]);
  const unlisted = (id: string) => { const list = batches.listBatches.bind(batches); batches.listBatches = async () => (await list()).filter((b) => b.id !== id); };
  const readAs = (change: (b: Awaited<ReturnType<FakeBatchTransfers["getBatch"]>>) => unknown) => { const get = batches.getBatch.bind(batches); batches.getBatch = async (id) => { const b = await get(id); return (change(b) ?? b) as never; }; };

  // A line that was once found in such a batch: only that batch, read by its own id, says that it ended with nothing paid.
  it.each<[string, (s: FakeSent) => void]>([
    ["booked, and no longer listed", (s) => { s.batch.status = "BOOKED"; for (const i of s.items) { i.status = "BOOKED"; i.transferId = `tr_${i.id}`; } unlisted(s.batch.id); }],
    ["partly booked, and no longer listed", (s) => { s.batch.status = "PARTIALLY_BOOKED"; unlisted(s.batch.id); }],
    ["not found there any more", (s) => { batches.batches.delete(s.batch.id); }],
    ["no longer listed, and its own read fails", (s) => { unlisted(s.batch.id); s.batch.status = "CANCELLED"; batches.getBatch = async () => { throw new Error("503"); }; }],
    ["no longer listed, and another batch is answered", (s) => { unlisted(s.batch.id); s.batch.status = "CANCELLED"; readAs((b) => { b.id = "btr_other"; }); }],
    ["no longer listed, and it is another company's", (s) => { unlisted(s.batch.id); s.batch.status = "CANCELLED"; readAs((b) => { b.metadata.purser_company = "another"; }); }],
    ["listed as cancelled, and its own read says it waits", (s) => { s.batch.status = "CANCELLED"; readAs((b) => { b.status = "IN_APPROVAL"; }); }],
    ["listed as waiting, and its own read says it is cancelled", (s) => { readAs((b) => { b.status = "CANCELLED"; }); void s; }],
    ["cancelled, with this line booked", (s) => { s.batch.status = "CANCELLED"; for (const i of s.items) { i.status = "BOOKED"; i.transferId = `tr_${i.id}`; } }],
    ["cancelled, and its lines cannot be read", (s) => { s.batch.status = "CANCELLED"; batches.listItems = async () => { throw new Error("503"); }; }],
    ["there, without this line", (s) => { s.batch.status = "BOOKED"; s.items.length = 0; }],
    ["there, its lines never booked, and not saying how many it has", (s) => { s.batch.status = "PARTIALLY_BOOKED"; for (const i of s.items) i.status = "BOOKING_FAILED"; readAs((b) => { b.totalItemCount = null; }); }],
    ["a draft still, in which its lines failed their validation", (s) => { s.batch.status = "DRAFTING"; for (const i of s.items) i.status = "VALIDATION_FAILED"; }],
    ["a draft that is no longer listed, in which its lines failed their validation", (s) => { s.batch.status = "DRAFTING"; for (const i of s.items) i.status = "VALIDATION_FAILED"; unlisted(s.batch.id); }],
    ["there, its lines never booked, and not all of them answered", (s) => { s.batch.status = "PARTIALLY_BOOKED"; for (const i of s.items) i.status = "BOOKING_FAILED"; readAs((b) => { b.totalItemCount = 9; }); }],
  ])("noted in an older batch that is now %s: nothing is sent, alone or in a batch, and a person is told which batch", async (name, change) => {
    const { again, sent } = await restoredAfter(), all = lines(again.proposal_id);
    for (const l of all) await expect(flow(l.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    change(sent);
    // Not a whole answer: tried again later. Not found, or another one answers: everything that was signed together waits.
    const unread = /own read fails|cannot be read|not all of them|not saying how many|there, without this line/.test(name), gone = /not found there|another batch is answered|another company's/.test(name), SAYS = unread ? /could not be read in full/ : new RegExp(sent.batch.id);
    for (let n = 0; n < 2; n++) { for (const l of all) await expect(flow(l.proposal_id)).rejects.toThrow(SAYS); await expect(flow(again.proposal_id)).rejects.toThrow(unread || gone ? SAYS : /2 of 2 lines not paid/); }
    expect([sends(), transfers(), overs(), all.map((l) => row(l.proposal_id).status)]).toEqual([[], [], [], ["APPROVED", "APPROVED"]]);
    expect([...batches.batches.keys()].filter((id) => id !== sent.batch.id)).toEqual([]);
  });

  it("noted, and no batches can be read here at all: nothing is sent; a payment that is in no such batch is not stopped by that", async () => {
    const { again, sent } = await restoredAfter(), [a, b] = lines(again.proposal_id), none = async (id: string) => (await import("../src/executors/index.js")).execute(db, id, undefined, undefined, { rail: awx, sim: awx });
    sent.items.splice(sent.items.findIndex((i) => i.requestId === b!.terms.transfer_request_id), 1);
    await expect(flow(a!.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    await expect(none(a!.proposal_id)).rejects.toThrow(/btr_/); expect(sends()).toEqual([]);
    await none(b!.proposal_id); expect(sends()).toHaveLength(1);
  });

  it("what a person reads names the batch, where to look and what then; the batch it was signed in is cancelled, and the bill closed as paid another way", async () => {
    const { again, sent } = await restoredAfter(), l = lines(again.proposal_id)[0]!, bill = (db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ?").get(l.proposal_id) as { id: string }).id;
    await expect(flow(l.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/); sent.batch.status = "BOOKED"; unlisted(sent.batch.id);
    await expect(flow(l.proposal_id)).rejects.toThrow(new RegExp(`batch ${sent.batch.id} at Airwallex.*Look up that batch there.*Close the bill as paid another way.*Pay the bill again.*once this payment is cancelled or over`));
    expect(JSON.parse((db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'execution.blocked' AND subject = ? ORDER BY seq DESC LIMIT 1").get(l.proposal_id) as { p: string }).p)).toMatchObject({ check: "paid_before_restore", reason: expect.stringContaining("paid another way") as string });
    expect(cancelApproved(db, again.proposal_id, { by: "cfo", how: "test" }, now)).toMatchObject({ ok: true });
    await syncPayments(db, { now: () => now });
    expect(closePaidElsewhere(db, bill, { by: "A person", actor: "human", how: "own_bank", paidOn: null }, now).invoice.status).toBe("paid_elsewhere");
  });

  it.each<[string, (s: FakeSent) => void]>([["cancelled", (s) => { s.batch.status = "CANCELLED"; }], ["failed, and no longer listed", (s) => { s.batch.status = "FAILED"; unlisted(s.batch.id); }], ["cancelled, with no lines in it any more", (s) => { s.batch.status = "CANCELLED"; s.items.length = 0; }],
    ["booked without these lines, which never will be", (s) => { s.batch.status = "PARTIALLY_BOOKED"; for (const i of s.items) i.status = "BOOKING_FAILED"; }]])("noted in an older batch whose own read says %s: that is over, said once of each line, and the same signed payment goes", async (_, change) => {
    const { again, sent } = await restoredAfter(), line = lines(again.proposal_id)[0]!, rid = line.terms.transfer_request_id!, ended = sent.items.map((i) => [i.requestId, sent.batch.id]).sort();
    for (let n = 0; n < 2; n++) await expect(flow(line.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    expect(overs()).toEqual([]); change(sent);
    await flow(line.proposal_id); expect([overs().sort(), sends().length, transfers().map((t) => t.request_id)], "it was read once, for each line that it had").toEqual([ended, 1, [rid]]);
    await flow(line.proposal_id).catch(() => undefined); expect([overs().length, sends().length]).toEqual([2, 1]);
  });

  const endOf = (id: string) => (db.prepare("SELECT expires_at AS e FROM proposals WHERE proposal_id = ?").get(id) as { e: string }).e;
  // The engine put the payouts' rows back after a restore, so nobody can cancel their payment; the batch that had them is booked and no longer listed.
  const stuck = async () => {
    const { again, sent } = await restoredAfter(), all = lines(again.proposal_id), [l] = all, bill = (db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ?").get(l!.proposal_id) as { id: string }).id;
    keepSent(db, paymentsWithoutPayout(db).map((p) => ({ ...p, in_batch: true })), now);
    await expect(flow(l!.proposal_id)).rejects.toThrow(/is in batch btr_/); sent.batch.status = "BOOKED"; unlisted(sent.batch.id);
    await expect(flow(l!.proposal_id)).rejects.toThrow(new RegExp(sent.batch.id)); expect(cancelApproved(db, again.proposal_id, { by: "cfo", how: "test" }, now)).toMatchObject({ ok: false });
    const late = new Date(Date.parse(endOf(l!.proposal_id)) + 60_000);
    return { again, sent, l: l!, rid: l!.terms.transfer_request_id!, bill, late, close: (at: Date) => closePaidElsewhere(db, bill, { by: "A person", actor: "human", how: "own_bank", paidOn: null }, at) };
  };
  const rowsNow = () => db.prepare("SELECT * FROM transfers ORDER BY request_id").all();

  it("a bill stopped for good, whose payment nobody can cancel: not closed inside its signed time, nor while it runs; after that a person closes it as paid another way", async () => {
    const s = await stuck(), before = rowsNow();
    expect(() => s.close(now)).toThrow(new RegExp(`${s.l.proposal_id} was signed and its time runs until`));
    for (const id of [s.l.proposal_id, s.again.proposal_id]) { db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(id); expect(() => s.close(s.late), id).toThrow(new RegExp(`${id} is running now`)); db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id); }
    expect(() => closePaidElsewhere(db, s.bill, { by: "x", actor: "treasury", how: "card", paidOn: null }, s.late)).toThrow(/only a person/);
    db.prepare("UPDATE transfers SET status = 'PROCESSING', transfer_id = 'tr_x' WHERE request_id = ?").run(s.rid); expect(() => s.close(s.late), "it is at the bank: followed, not closed").toThrow(/waits for the CFO/);
    db.prepare("UPDATE transfers SET status = 'SUBMITTING', transfer_id = NULL WHERE request_id = ?").run(s.rid);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_paid_elsewhere").get()).toEqual({ n: 0 });
    expect(s.close(s.late)).toMatchObject({ already: false, invoice: { status: "paid_elsewhere", proposal_id: s.l.proposal_id } }); expect(rowsNow()).toEqual(before);
    expect(JSON.parse((db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'ap.paid_elsewhere' AND subject = ?").get(s.bill) as { p: string }).p)).toEqual({ by: "A person", how: "own_bank", paid_on: null, was: "waiting_cfo" });
  });

  it("closed like that, no run, retry, restart or hourly look-up sends it, and it is not planned again; a transfer that is found later is told", async () => {
    const s = await stuck(); s.close(s.late); const c = testCloud();
    try {
      const again = async (at: Date) => { for (const id of [s.l.proposal_id, s.again.proposal_id]) await flow(id).catch(() => undefined); await resumeInterrupted(db, flow as never, at).catch(() => undefined); await syncPayments(db, { now: () => at, rail: awx as never }); await reconcileOpenPayouts(db, awx as never, at, () => true); };
      for (const h of [0, 2, 4, 48]) await again(new Date(s.late.getTime() + h * 3_600_000));
      // Also when the older batch ends unpaid after all: a bill a person closed is not sent.
      s.sent.batch.status = "CANCELLED"; await again(new Date(s.late.getTime() + 72 * 3_600_000));
      expect([sends(), batches.calls.filter((x) => /create|add|submit/.test(x)), transfers().find((t) => t.request_id === s.rid)!.status, closePaidElsewhere(db, s.bill, { by: "A person", actor: "human", how: "card", paidOn: null }, s.late).already]).toEqual([[], [], "SUBMITTING", true]);
      expect(JSON.stringify(await payApInvoices(db, awx, [s.bill] as never, s.late))).toMatch(/"planned":\[\].*paid elsewhere, not ready to pay/);
      const up = await push(c, db), told = async (u: typeof up) => [(await u.of(s.bill)).status, (await u.of(s.bill)).open, (await paidTwice(u.db, [{ id: s.bill, status: "paid_elsewhere", proposal_id: s.l.proposal_id }])).size];
      expect(await told(up)).toEqual(["paid_elsewhere", ["sent"], 1]);
      const t = s.l.terms; await awx.createTransfer({ requestId: s.rid, beneficiaryId: t.beneficiary_id!, amountCents: toCents(t.amount!), currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: t.reference!, reason: "invoice", metadata: {} } as never);
      expect((await reconcileOpenPayouts(db, awx as never, new Date(s.late.getTime() + 96 * 3_600_000), () => true)).adopted).toContainEqual(expect.objectContaining({ request_id: s.rid, outcome: "adopted" }));
      expect(await told(await up.again(db))).toEqual(["paid_elsewhere", ["out"], 1]);
    } finally { c.close(); }
  });

  it("opened again: it waits for its own payment as before, and nothing new is planned while that has no answer", async () => {
    const s = await stuck(); s.close(s.late);
    expect(await reopenPaidElsewhere(db, { now: () => s.late, agents: false } as never, s.bill, { by: "A person", actor: "human", note: "it was another bill" })).toMatchObject({ status: "waiting_cfo", proposal_id: s.l.proposal_id });
    await syncPayments(db, { now: () => s.late }); expect(JSON.stringify(await payApInvoices(db, awx, [s.bill] as never, s.late))).toMatch(/"planned":\[\]/);
    expect([sends(), transfers().map((t) => t.status)]).toEqual([[], ["SUBMITTING", "SUBMITTING"]]); expect(s.close(s.late).invoice.status).toBe("paid_elsewhere");
  });

  it("a line with no payout of its own, closed past its time and opened again: signed again it stops on the same batch", async () => {
    const { again, sent } = await restoredAfter(), [l] = lines(again.proposal_id), bill = (db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ?").get(l!.proposal_id) as { id: string }).id, person = { by: "A person", actor: "human" as const };
    await expect(flow(l!.proposal_id)).rejects.toThrow(/is in batch btr_/); sent.batch.status = "BOOKED"; unlisted(sent.batch.id);
    const late = new Date(Date.parse(endOf(l!.proposal_id)) + 60_000); expect(closePaidElsewhere(db, bill, { ...person, how: "card", paidOn: null }, late).invoice.status).toBe("paid_elsewhere");
    expect(await reopenPaidElsewhere(db, { now: () => late, agents: false } as never, bill, { ...person, note: "not this one" })).toMatchObject({ status: "ready", proposal_id: null });
    await syncPayments(db, { now: () => late }); const next = await payApInvoices(db, awx, [bill] as never, late), id = next.batch!.proposal_id, sha = (db.prepare("SELECT terms_sha256 AS s FROM proposals WHERE proposal_id = ?").get(id) as { s: string }).s;
    const day = Date.now(); vi.setSystemTime(late); try { decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: sha.slice(0, 8), approver: "cfo", method: "cli" }, late); await expect(flow(id)).rejects.toThrow(new RegExp(sent.batch.id)); expect(JSON.stringify(db.prepare("SELECT payload_json FROM audit_log WHERE event = 'execution.blocked' AND subject = ?").all(next.planned[0]!.proposal_id))).toContain(sent.batch.id); } finally { vi.setSystemTime(day); }
    expect(sends()).toEqual([]);
  });

  // A bank that takes the same request id for a second batch: what keeps Purser from making one is Purser.
  const takesAnyId = () => { const create = batches.createBatch.bind(batches); batches.createBatch = async (a) => { const was = [...batches.batches.values()].filter((b) => b.batch.requestId === a.requestId); for (const b of was) b.batch.requestId = `${a.requestId} `; try { return await create(a); } finally { for (const b of was) b.batch.requestId = a.requestId; } }; };
  it.each([["booked", false], ["booked", true], ["DRAFTING", false]] as const)("this very batch went out in the life that was forgotten, and is %s and in no list now (begun here before: %s): no other is made, and a person is told which", async (state, begun) => {
    const batch = await signed(), here = db, [a] = lines(batch.proposal_id);
    db = permitTypedApprovals(new Database(here.serialize()) as unknown as DB); const submit = batches.submitBatch.bind(batches); if (state === "DRAFTING") batches.submitBatch = async () => { throw new Error("socket hang up"); };
    await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON }).catch(() => undefined); batches.submitBatch = submit; db = here;
    const [first] = [...batches.batches.values()]; if (state === "booked") batches.decideInWebApp(first!.batch.id, "approve");
    await expect(flow(a!.proposal_id)).rejects.toThrow(new RegExp(first!.batch.id));
    takesAnyId(); unlisted(first!.batch.id); batches.findBatchByRequestId = async () => undefined; batches.calls.length = 0;
    if (begun) db.prepare("INSERT INTO awx_batches (batch_id, request_id, status, batch_sha256, updated_at) VALUES (?, ?, 'CREATING', ?, ?)").run(batch.proposal_id, batchRequestId(batch.terms_sha256), batch.terms_sha256, now.toISOString());
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(new RegExp(first!.batch.id));
    await expect(flow(batch.proposal_id), "the whole batch waits for a person").rejects.toThrow(new RegExp(`^(?!.*lines not paid).*${first!.batch.id}`));
    expect([sends(), batches.batches.size, batches.calls.filter((x) => /create|submit|add|delete/.test(x))]).toEqual([[], 1, []]);
  });

  // A bank that takes everything: a request id it has had before, and any line once more. What keeps Purser from sending is Purser.
  const takesAll = () => { const create = awx.createTransfer.bind(awx); awx.createTransfer = async (t) => { for (const x of awx.transfers) if (x.requestId === t.requestId) x.requestId = `${t.requestId} `; return create(t); }; takesAnyId(); };
  /** One line, and no other, was written down as in that batch: what a look that asked after that line alone left. */
  const noteOnly = (l: { proposal_id: string; terms: Record<string, string> }, batchId: string) => audit(db, "awx-executor", "transfer.in_unknown_batch", l.terms.transfer_request_id!, { proposal_id: l.proposal_id, request_id: l.terms.transfer_request_id!, awx_batch_id: batchId, status: "IN_APPROVAL" }, now);
  const sentFor = () => awx.transfers.map((t) => t.requestId), ridsOf = (batchId: string) => lines(batchId).map((l) => l.terms.transfer_request_id!);
  const booked = (s: FakeSent) => { s.batch.status = "BOOKED"; for (const i of s.items) { i.status = "BOOKED"; i.transferId = `tr_${i.id}`; } unlisted(s.batch.id); };
  /** This very batch went out in a life that this ledger forgot, and is booked, in no list, and not found under its request id. */
  const itselfBefore = async () => {
    const batch = await signed(now, [...INVOICES, C]), here = db;
    db = permitTypedApprovals(new Database(here.serialize()) as unknown as DB); await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON }); db = here;
    const [sent] = [...batches.batches.values()]; booked(sent!); batches.findBatchByRequestId = async () => undefined; takesAll(); awx.calls.length = 0; return { batch, sent: sent! };
  };

  it.each([0, 1, 2])("only line %i was ever noted, and the older batch is this very batch, booked: nothing of it is sent, in one batch or line by line", async (k) => {
    const { batch, sent } = await itselfBefore(); noteOnly(lines(batch.proposal_id)[k]!, sent.batch.id);
    for (let n = 0; n < 2; n++) await expect(flow(batch.proposal_id)).rejects.toThrow(new RegExp(`^(?!.*lines not paid).*${sent.batch.id}`));
    for (const l of lines(batch.proposal_id)) await expect(flow(l.proposal_id)).rejects.toThrow(new RegExp(sent.batch.id));
    expect([sends(), batches.batches.size, transfers(), row(batch.proposal_id).status]).toEqual([[], 1, [], "APPROVED"]);
  });

  it.each([0, 1])("only line %i was ever noted, and the older batch is another one, booked: both its lines are held, and a line that is in no older batch is paid", async (k) => {
    const { again, sent } = await restoredAfter([...INVOICES, C]), all = lines(again.proposal_id), c = all.find((l) => l.terms.invoice_no!.includes("43"))!, older = all.filter((l) => l !== c);
    sent.items.splice(sent.items.findIndex((i) => i.requestId === c.terms.transfer_request_id), 1); booked(sent); takesAll(); noteOnly(older[k]!, sent.batch.id);
    await expect(flow(again.proposal_id)).rejects.toThrow(/2 of 3 lines not paid/);
    for (const l of older) await expect(flow(l.proposal_id)).rejects.toThrow(new RegExp(sent.batch.id));
    expect([sentFor(), sends().length, batches.batches.size, row(c.proposal_id).status]).toEqual([[c.terms.transfer_request_id], 1, 1, "EXECUTED"]);
  });

  // No whole answer is no answer (1 Jan 2027). A and B are signed together again, and B sits in the older batch too; A is the one that is known.
  const says1 = (s: FakeSent) => { const all = batches.listItems.bind(batches); batches.listItems = async (id) => (id === s.batch.id ? (await all(id)).slice(0, 1) : all(id)); };
  const listCount = (n: () => number | null) => { const list = batches.listBatches.bind(batches); batches.listBatches = async () => (await list()).map((b) => ({ ...b, totalItemCount: n() })); }, listAs = (as: Partial<FakeSent["batch"]>) => { const list = batches.listBatches.bind(batches); batches.listBatches = async () => (await list()).map((b) => ({ ...b, ...as })); }, ownCount = (n: () => number | null) => readAs((b) => { b.totalItemCount = n(); });
  const noAnswer = (status: number, code: string) => () => { batches.getBatch = async () => { throw new AirwallexError(status, code, {}, "/batch_transfers/btr_1"); }; };
  it.each<[string, boolean, (s: FakeSent) => void, RegExp]>([
    ["is listed with two lines, and shows only the first", false, (s) => { const all = batches.listItems.bind(batches); batches.listItems = async (id) => (await all(id)).slice(0, 1); void s; }, /could not be read in full/],
    ["is listed with two lines, and shows the first one twice", false, () => { const all = batches.listItems.bind(batches); batches.listItems = async (id) => { const [x] = await all(id); return [x!, x!]; }; }, /could not be read in full/],
    ["is in no list, and its own read shows one of its two lines", true, (s) => { unlisted(s.batch.id); const all = batches.listItems.bind(batches); batches.listItems = async (id) => (await all(id)).slice(0, 1); }, /could not be read in full/],
    ["is in no list, and its own read is a 503", true, (s) => { unlisted(s.batch.id); noAnswer(503, "service_unavailable")(); }, /could not be read in full/],
    ["is in no list, and something else answers 404 for it", true, (s) => { unlisted(s.batch.id); noAnswer(404, "no_route")(); }, /could not be read in full/],
    ["is in no list, and is not found by its id", true, (s) => { unlisted(s.batch.id); noAnswer(404, "not_found")(); }, /batch btr_1, which Airwallex does not find any more.*Look in your bank first.*Cancel this payment, pay the bill from your own bank/],
    // An unknown count is no whole answer, and neither is a batch that was submitted and shows nothing.
    ["is listed without saying how many lines it has, and shows one of its two", false, (s) => { says1(s); listCount(() => null); ownCount(() => null); }, /batch B\S+ at Airwallex could not be read in full \(it does not say how many lines it has\)/],
    ["is listed without saying how many lines it has, says two by its own id, and shows one", false, (s) => { says1(s); listCount(() => null); }, /could not be read in full \(it shows 1 of its 2 lines\)/],
    ["is listed with one line, says two by its own id, and shows one", false, (s) => { says1(s); listCount(() => 1); }, /could not be read in full \(it shows 1 of its 2 lines\)/],
    ["is listed with two lines, says one by its own id, and shows one", false, (s) => { says1(s); ownCount(() => 1); }, /could not be read in full \(it shows 1 of its 2 lines\)/],
    ["is in no list, its own read does not say how many lines it has, and it shows the first", true, (s) => { says1(s); unlisted(s.batch.id); ownCount(() => null); }, /could not be read in full \(it does not say how many lines it has\)/],
    ["is listed as waiting for approval with no lines, and shows none", false, () => { batches.listItems = async () => []; listCount(() => 0); ownCount(() => 0); }, /could not be read in full \(it shows no lines\)/],
    ["is listed as waiting for approval without saying how many lines it has, and shows none", false, () => { batches.listItems = async () => []; listCount(() => null); ownCount(() => null); }, /could not be read in full \(it does not say how many lines it has\)/],
    ["is listed as a draft, waits for approval by its own id, and shows no lines", false, () => { batches.listItems = async () => []; listAs({ status: "DRAFTING", totalItemCount: 0 }); ownCount(() => 0); }, /could not be read in full \(it shows no lines\)/],
    ["is listed as waiting for approval, is a draft by its own id, and shows no lines", false, () => { batches.listItems = async () => []; listCount(() => 0); readAs((b) => { b.status = "DRAFTING"; b.totalItemCount = 0; }); }, /could not be read in full \(it shows no lines\)/],
    ...(["two", "", -1, 1.5, Number.NaN] as unknown as number[]).map((n): [string, boolean, (s: FakeSent) => void, RegExp] => [`is listed with ${JSON.stringify(n)} for its number of lines, by its own id too, and shows one of its two`, false, (s) => { says1(s); listCount(() => n); ownCount(() => n); }, /could not be read in full \(it does not say how many lines it has\)/]),
    ["shows two lines, of which the second does not say which payment it is", false, () => { const all = batches.listItems.bind(batches); batches.listItems = async (id) => (await all(id)).map((i, k) => (k ? { ...i, requestId: undefined as never } : i)); }, /could not be read in full \(one of its lines does not say which payment it is\)/],
    ["is listed, and its own read is a 200 with an error in it", false, () => { batches.getBatch = async () => toBatch({ code: "internal_error", message: "made up" } as never); }, /could not be read in full \(Airwallex answered with another batch\)/],
    ["is listed, and another batch answers for its id", false, () => readAs((b) => { b.requestId = "another"; }), /could not be read in full \(Airwallex answered with another batch\)/],
    ["is listed as cancelled, and its own read is a 503", false, () => { listAs({ status: "CANCELLED" }); noAnswer(503, "service_unavailable")(); }, /could not be read in full \(Airwallex answered with error 503\)/],
    ["is listed, and is not found by its own id", false, () => noAnswer(404, "not_found")(), /could not be read in full \(Airwallex answered with error 404\)/],
    ["is in no list, and Purser may not see it any more", true, (s) => { unlisted(s.batch.id); noAnswer(403, "forbidden")(); }, /batch btr_1 at Airwallex could not be read in full \(Airwallex does not let Purser see it, 403\).*Nothing is sent.*Open that batch there.*Cancel this payment/],
  ])("the older batch %s: nothing is sent, as one batch, line by line, or the other bill alone", async (_, known, change, says) => {
    const { again, sent } = await restoredAfter(), [a, b] = lines(again.proposal_id); takesAll(); change(sent); if (known) noteOnly(a!, sent.batch.id);
    for (const id of [b!.proposal_id, again.proposal_id, a!.proposal_id, b!.proposal_id]) await expect(flow(id), id).rejects.toThrow(says);
    vi.stubEnv("AIRWALLEX_BATCH_TRANSFER", "off"); try { await expect(flow(again.proposal_id)).rejects.toThrow(says); } finally { vi.unstubAllEnvs(); }
    expect([sends(), batches.batches.size, transfers(), row(b!.proposal_id).status]).toEqual([[], 1, [], "APPROVED"]);
    // What a person reads is kept with the payment, and is the same that was said.
    for (const id of [b!.proposal_id, again.proposal_id]) expect(JSON.parse((db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'execution.blocked' AND subject = ? ORDER BY seq DESC LIMIT 1").get(id) as { p: string }).p), id).toMatchObject({ reason: expect.stringMatching(says) as string });
  });

  it.each(["CANCELLED", "FAILED"])("the older batch is %s, in the list and by its own id, and one of its lines was booked: that bill is not sent, the other one is; one that is not ours is not read", async (status) => {
    const { again, sent } = await restoredAfter(), [a, b] = lines(again.proposal_id); takesAll(); sent.batch.status = status;
    for (const i of sent.items) if (i.requestId === b!.terms.transfer_request_id) { i.status = "BOOKED"; i.transferId = "tr_was"; } else i.status = "CANCELLED";
    await expect(flow(b!.proposal_id)).rejects.toThrow(/is in batch btr_1 at Airwallex/); await expect(flow(again.proposal_id)).rejects.toThrow(/1 of 2 lines not paid/); expect(sentFor()).toEqual([a!.terms.transfer_request_id]);
    delete sent.batch.metadata.purser_company; batches.calls.length = 0; const other = await signed(now, [C, D]); await flow(lines(other.proposal_id)[0]!.proposal_id); expect(batches.calls.filter((x) => x !== "listBatches").length, "ended and without our mark: not read from the list; its lines were all read before: not by its own id either").toBe(0);
  });
  it("a batch that was cancelled, and is listed still and not found by its own id: it ended, and the bills are paid", async () => {
    const { again, sent } = await restoredAfter(); sent.batch.status = "CANCELLED"; noAnswer(404, "not_found")(); batches.findBatchByRequestId = async () => undefined; const get = batches.getBatch; takesAll();
    vi.stubEnv("AIRWALLEX_BATCH_TRANSFER", "off"); try { await flow(again.proposal_id); } finally { vi.unstubAllEnvs(); } expect([sends().length, batches.getBatch === get]).toEqual([2, true]);
  });
  it("one request id is not given: the batch is compared by its id alone", async () => {
    const { again } = await restoredAfter(); readAs((b) => { b.requestId = undefined as never; }); await expect(flow(lines(again.proposal_id)[0]!.proposal_id)).rejects.toThrow(/is in batch btr_1 at Airwallex/); expect(sends()).toEqual([]);
  });
  it("a signed batch of three reads a batch that this ledger does not hold once for all its lines, and lists them anew for each; what the list shows otherwise is read again", async () => {
    const { again, sent } = await restoredAfter([...INVOICES, C]), all = lines(again.proposal_id), c = all.find((l) => l.terms.invoice_no!.includes("43"))!; takesAll();
    const reads = () => batches.calls.filter((x) => x === "getBatch" || x === "listItems").length, lists = () => batches.calls.filter((x) => x === "listBatches").length;
    sent.items.splice(sent.items.findIndex((i) => i.requestId === c.terms.transfer_request_id), 1); batches.calls.length = 0;
    await expect(flow(again.proposal_id)).rejects.toThrow(/2 of 3 lines not paid/); expect([reads(), lists(), sentFor()]).toEqual([2, 4, [c.terms.transfer_request_id]]);
    // A second run looks for itself; and within one, a batch that the list shows otherwise than before is read again.
    const list = batches.listBatches.bind(batches); let n = 0; batches.listBatches = async () => { n++; return (await list()).map((b) => (n > 2 ? { ...b, status: "SCHEDULED" } : b)); }; batches.calls.length = 0;
    await expect(flow(again.proposal_id)).rejects.toThrow(/2 of 3 lines not paid/); expect(reads()).toBe(4);
  });
  it.each([["the list and its own read", "DRAFTING", "DRAFTING"], ["the list alone", "DRAFTING", "IN_APPROVAL"], ["its own read alone", "IN_APPROVAL", "DRAFTING"]])("a draft by %s gets a line while the signed batch runs, and the list does not say so: that bill is not sent", async (_, inList, byId) => {
    const { again, sent } = await restoredAfter([...INVOICES, C]), all = lines(again.proposal_id), last = sent.items.find((i) => i.requestId === all[2]!.terms.transfer_request_id)!, state = sent.batch; sent.batch.status = "DRAFTING";
    sent.items.splice(0, sent.items.length, { ...last, id: "bti_other", requestId: "a bill of nobody here" }); listAs({ status: inList, totalItemCount: null, validItemCount: 0 }); readAs((b) => { b.status = byId; });
    takesAll(); const create = awx.createTransfer.bind(awx); let n = 0; awx.createTransfer = async (t) => { const made = await create(t); if (!n++) sent.items.push(last); return made; };
    vi.stubEnv("AIRWALLEX_BATCH_TRANSFER", "off"); try { await expect(flow(again.proposal_id)).rejects.toThrow(/1 of 3 lines not paid/); } finally { vi.unstubAllEnvs(); }
    expect([state.id, sentFor(), sends().length]).toEqual(["btr_1", all.slice(0, 2).map((l) => l.terms.transfer_request_id), 2]);
  });
  const refusedRow = (batchId: string, requestId: string, awxId: string | null) => db.prepare("INSERT INTO awx_batches (batch_id, request_id, awx_batch_id, status, batch_sha256, updated_at) VALUES (?, ?, ?, 'REFUSED', 'x', ?)").run(batchId, requestId, awxId, now.toISOString());
  it.each((["FAILED", "CANCELLED"] as const).flatMap((status) => ([true, false] as const).flatMap((withId) => (["booked lines", "one of its two lines"] as const).map((shows) => [status, withId, shows] as const))))("a batch that this ledger refused itself ended there as %s (its id known here: %s), and shows %s: its bills are not sent again", async (status, withId, shows) => {
    const { again, sent } = await restoredAfter(), other = await signed(now, [C, D]); takesAll(); sent.batch.status = status; refusedRow(other.proposal_id, sent.batch.requestId, withId ? sent.batch.id : null);
    if (shows === "booked lines") for (const i of sent.items) { i.status = "BOOKED"; i.transferId = `tr_${i.id}`; } else { for (const i of sent.items) i.status = "CANCELLED"; says1(sent); }
    const says = shows === "booked lines" ? /is in batch btr_1 at Airwallex/ : /could not be read in full \(it shows 1 of its 2 lines\)/;
    for (const id of [...lines(again.proposal_id).map((l) => l.proposal_id), again.proposal_id]) await expect(flow(id)).rejects.toThrow(says); expect([sends(), batches.batches.size]).toEqual([[], 1]);
  });
  it("its lines cannot be read: nothing is sent", async () => {
    const { again, sent } = await restoredAfter(), other = await signed(now, [C, D]); takesAll(); sent.batch.status = "FAILED"; refusedRow(other.proposal_id, sent.batch.requestId, sent.batch.id); batches.listItems = async () => { throw new AirwallexError(503, "service_unavailable", {}, "/x"); };
    await expect(flow(lines(again.proposal_id)[0]!.proposal_id)).rejects.toThrow(/could not be read in full \(Airwallex answered with error 503\)/); expect(sends()).toEqual([]);
  });
  it("refused at the read-back, at Airwallex all the same, and failed there with its lines booked: the same bills, signed again, are not sent", async () => {
    const first = await signed(); batches.tamper = (items) => { items[0]!.input.amountCents += 1; }; batches.deleteBatch = async () => undefined;
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, first.proposal_id, { env: ON })).toMatchObject({ outcome: "REFUSED" }); batches.tamper = null; expect(db.prepare("SELECT status FROM awx_batches").all()).toEqual([{ status: "REFUSED" }]);
    const [there] = [...batches.batches.values()]; there!.batch.status = "FAILED"; for (const i of there!.items) { i.status = "BOOKED"; i.transferId = `tr_${i.id}`; } takesAll();
    const ready = (await syncPayments(db, { now: () => now })).map((i) => i.id); expect(ready).toHaveLength(2); const next = (await payApInvoices(db, awx, ready as never, now)).batch!; decide(db, { proposalId: next.proposal_id, decision: "APPROVED", typedPrefix: next.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
    await expect(flow(next.proposal_id)).rejects.toThrow(/2 of 2 lines not paid/); expect([sends(), batches.batches.size]).toEqual([[], 1]);
  });
  it("a batch that this ledger refused itself and that ended at Airwallex stops no other payment when it shows no lines at all; one that its own read says is not over does", async () => {
    const first = await signed(); batches.tamper = (items) => { items[0]!.input.amountCents += 1; }; expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, first.proposal_id, { env: ON })).toMatchObject({ outcome: "REFUSED" }); batches.tamper = null;
    const [dead] = [...batches.batches.values()], view = (status: string) => ({ ...dead!.batch, status, totalItemCount: 2 }), list = batches.listBatches.bind(batches), get = batches.getBatch.bind(batches), items = batches.listItems.bind(batches);
    batches.listBatches = async () => [view("CANCELLED"), ...(await list())]; batches.listItems = async (id) => (id === dead!.batch.id ? [] : items(id)); takesAll();
    const [x, y] = lines((await signed(now, [C, D])).proposal_id); batches.getBatch = async (id) => (id === dead!.batch.id ? view("IN_APPROVAL") : get(id));
    await expect(flow(x!.proposal_id)).rejects.toThrow(/could not be read in full \(it shows 0 of its 2 lines\)/); expect(sends()).toEqual([]);
    batches.getBatch = async (id) => (id === dead!.batch.id ? view("CANCELLED") : get(id)); await flow(x!.proposal_id); await flow(y!.proposal_id); expect(sends()).toHaveLength(2);
    // The same of one that this ledger knows nothing of: no whole answer.
    db.prepare("DELETE FROM awx_batches").run(); const other = lines((await signed(now, [bergtex("BTX-2026-45", "800.00", "152.00", "952.00"), bergtex("BTX-2026-46", "700.00", "133.00", "833.00")])).proposal_id)[0]!; await expect(flow(other.proposal_id)).rejects.toThrow(/could not be read in full/); expect(sends()).toHaveLength(2);
  });

  it("not found any more, the other bill signed again without the first: it waits still; the batch is there after all without it: it is paid", async () => {
    const { again, sent } = await restoredAfter(), [a, b] = lines(again.proposal_id), get = batches.getBatch.bind(batches), list = batches.listBatches.bind(batches); takesAll(); noteOnly(a!, sent.batch.id);
    unlisted(sent.batch.id); noAnswer(404, "not_found")(); await expect(flow(again.proposal_id)).rejects.toThrow(/does not find any more/);
    expect(cancelApproved(db, again.proposal_id, { by: "cfo", how: "test" }, now)).toMatchObject({ ok: true }); await syncPayments(db, { now: () => now });
    const bill = (l: typeof a) => (db.prepare("SELECT id FROM ap_invoices WHERE invoice_no = ?").get(l!.terms.invoice_no!.split(" · ")[0]) as { id: string }).id, next = await payApInvoices(db, awx, [bill(b)] as never, now), id = lines(next.batch!.proposal_id)[0]!.proposal_id;
    decide(db, { proposalId: next.batch!.proposal_id, decision: "APPROVED", typedPrefix: next.batch!.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
    await expect(flow(id)).rejects.toThrow(/does not find any more/); await expect(flow(next.batch!.proposal_id)).rejects.toThrow(/does not find any more/); expect(sends()).toEqual([]);
    // A bill that was signed with neither of them is not stopped by it.
    const other = await signed(now, [C, D]); await flow(lines(other.proposal_id)[0]!.proposal_id); expect(sends()).toHaveLength(1);
    Object.assign(batches, { getBatch: get, listBatches: list }); sent.items.splice(sent.items.findIndex((i) => i.requestId === b!.terms.transfer_request_id), 1);
    await flow(id); expect(sentFor()).toContain(b!.terms.transfer_request_id);
  });

  it("noted for one bill by an older version, which wrote only that one down: a payment of another bill of that batch, signed on its own, finds it", async () => {
    const { again, sent } = await restoredAfter([...INVOICES, C]), [a, b] = lines(again.proposal_id); takesAll(); noteOnly(a!, sent.batch.id); booked(sent);
    db.prepare("DELETE FROM batch_lines").run(); await expect(flow(b!.proposal_id)).rejects.toThrow(new RegExp(sent.batch.id)); expect(sends()).toEqual([]);
    // Read once in full: not read again for a bill that is not in it.
    const other = await signed(now, [D, bergtex("BTX-2026-45", "800.00", "152.00", "952.00")]); batches.calls.length = 0; await flow(lines(other.proposal_id)[0]!.proposal_id); expect([batches.calls, sends().length]).toEqual([["listBatches"], 1]);
  });

  // The switch of the one batch is off: nothing asked for all lines yet, and the line that goes first is not the one that was noted.
  it.each([["another batch", 0], ["another batch", 1], ["this very batch", 0], ["this very batch", 2]] as const)("run line by line from the start, and %s has the lines, of which only line %i was noted: none of them is sent", async (which, k) => {
    vi.stubEnv("AIRWALLEX_BATCH_TRANSFER", "off");
    try {
      const { id, sent } = which === "this very batch" ? await itselfBefore().then((x) => ({ id: x.batch.proposal_id, sent: x.sent })) : await restoredAfter().then((x) => { booked(x.sent); takesAll(); return { id: x.again.proposal_id, sent: x.sent }; });
      noteOnly(lines(id)[k]!, sent.batch.id); await expect(flow(id)).rejects.toThrow(which === "this very batch" ? new RegExp(`^(?!.*lines not paid).*${sent.batch.id}`) : /2 of 2 lines not paid/);
      expect(sends()).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("one line is at Airwallex on its own, and the older batch that was noted for it is this very batch: the other lines are not sent", async () => {
    const { batch, sent } = await itselfBefore(), [a] = lines(batch.proposal_id), t = a!.terms; noteOnly(a!, sent.batch.id);
    await awx.createTransfer({ requestId: t.transfer_request_id!, beneficiaryId: t.beneficiary_id!, amountCents: toCents(t.amount!), currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: t.reference!, reason: "invoice", metadata: {} } as never); awx.calls.length = 0;
    await expect(flow(batch.proposal_id)).rejects.toThrow(new RegExp(sent.batch.id)); expect([sends(), batches.batches.size]).toEqual([[], 1]);
  });

  it("every line has a transfer at Airwallex under its own id: each is adopted, none is sent again, by a bank that would take them all", async () => {
    const batch = await signed(now, [...INVOICES, C]); takesAll();
    for (const { terms: t } of lines(batch.proposal_id).slice(0, 2)) await awx.createTransfer({ requestId: t.transfer_request_id!, beneficiaryId: t.beneficiary_id!, amountCents: toCents(t.amount!), currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: t.reference!, reason: "invoice", metadata: {} } as never); awx.calls.length = 0;
    await flow(batch.proposal_id); expect([sentFor().sort(), sends().length, batches.batches.size, transfers().filter((t) => t.transfer_id).length]).toEqual([ridsOf(batch.proposal_id).sort(), 1, 0, 3]);
  });

  it("a look that asked after one bill has seen the others of that batch: none of them is sent later, also one that this ledger gets only after it", async () => {
    const { again, sent } = await restoredAfter([...INVOICES, C, D].slice(0, 2)), [a, b] = lines(again.proposal_id), other = { ...sent.items[0]!, requestId: "" };
    // A bill that this ledger does not know yet, under the id that it will have.
    const key = db, probe = permitTypedApprovals(new Database(key.serialize()) as unknown as DB); db = probe; const later = ridsOf((await signed(now, [C, D])).proposal_id)[0]!; db = key;
    sent.items.push({ ...other, id: "bti_later", requestId: later }); takesAll();
    await expect(flow(a!.proposal_id)).rejects.toThrow(/is in batch btr_/); booked(sent);
    await expect(flow(b!.proposal_id)).rejects.toThrow(new RegExp(sent.batch.id));
    const next = await signed(now, [C, D]), [c, d] = lines(next.proposal_id); expect(c!.terms.transfer_request_id).toBe(later);
    await expect(flow(next.proposal_id)).rejects.toThrow(/1 of 2 lines not paid/); expect(sentFor()).toEqual([d!.terms.transfer_request_id]);
    const cloud = testCloud(); try { const up = await push(cloud, db); expect(up.payouts.get(later), "told of the payment that it is now").toBe("conflict"); } finally { cloud.close(); }
  });

  it("a bill with no payout of its own, in an older batch that is booked: closed as paid another way, it is still told that Purser may have paid it too, until that batch ends", async () => {
    const { again, sent } = await restoredAfter(), [l] = lines(again.proposal_id), bill = (db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ?").get(l!.proposal_id) as { id: string }).id, c = testCloud();
    await expect(flow(l!.proposal_id)).rejects.toThrow(/is in batch btr_/); booked(sent); await expect(flow(l!.proposal_id)).rejects.toThrow(new RegExp(sent.batch.id));
    const late = new Date(Date.parse(endOf(l!.proposal_id)) + 60_000); expect(closePaidElsewhere(db, bill, { by: "A person", actor: "human", how: "own_bank", paidOn: null }, late).invoice.status).toBe("paid_elsewhere"); expect(transfers()).toEqual([]);
    try {
      const up = await push(c, db), told = async (u: typeof up) => [(await u.of(bill)).status, (await u.of(bill)).open, (await paidTwice(u.db, [{ id: bill, status: "paid_elsewhere", proposal_id: l!.proposal_id }])).size];
      expect(await told(up)).toEqual(["paid_elsewhere", ["sent"], 1]);
      const { billRequestIds, heldInUnknownBatches } = await import("../src/payouts/openBatches.js"); sent.batch.status = "CANCELLED"; for (const i of sent.items) { i.status = "CANCELLED"; i.transferId = null; }
      expect(await heldInUnknownBatches(db, batches, [{ proposalId: l!.proposal_id, requestId: l!.terms.transfer_request_id!, all: billRequestIds(db, l!.terms as never, l!.terms.transfer_request_id!) }])).toEqual([]);
      expect(await told(await up.again(db))).toEqual(["paid_elsewhere", [], 0]);
    } finally { c.close(); }
  });

  it("this batch was there when its lines were looked up, and is not found a moment later: none is made", async () => {
    const batch = await signed(), here = db; db = permitTypedApprovals(new Database(here.serialize()) as unknown as DB); const submit = batches.submitBatch.bind(batches); batches.submitBatch = async () => { throw new Error("socket hang up"); };
    await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON }).catch(() => undefined); batches.submitBatch = submit; db = here; takesAnyId();
    const find = batches.findBatchByRequestId.bind(batches); let n = 0; batches.findBatchByRequestId = async (id) => (n++ ? undefined : find(id)); batches.calls.length = 0;
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/was at Airwallex a moment ago/); expect([batches.batches.size, batches.calls.includes("submitBatch")]).toEqual([1, false]);
  });

  it("the signed hash is asked first: changed terms reach no batch at Airwallex, also of a bill that was noted in one", async () => {
    const { again } = await restoredAfter(), [a, b] = lines(again.proposal_id), { refuseIfInUnknownBatch } = await import("../src/payouts/openBatches.js");
    await expect(flow(a!.proposal_id)).rejects.toThrow(/is in batch btr_/); batches.calls.length = 0;
    for (const l of [a!, b!]) { db.prepare("UPDATE proposals SET terms_json = json_set(terms_json, '$.amount', '1.00') WHERE proposal_id = ?").run(l.proposal_id); await expect(refuseIfInUnknownBatch(db, batches, l.proposal_id)).rejects.toThrow(/do not match the approved hash/); }
    expect(batches.calls).toEqual([]);
  });

  it("the older batch was cancelled there: this payment cancelled and the bill paid again, with a new signature, goes", async () => {
    const { again, sent } = await restoredAfter(), all = lines(again.proposal_id); for (const l of all) await expect(flow(l.proposal_id)).rejects.toThrow(/is in batch btr_/);
    expect(cancelApproved(db, again.proposal_id, { by: "cfo", how: "test" }, now)).toMatchObject({ ok: true }); sent.batch.status = "CANCELLED";
    const ready = (await syncPayments(db, { now: () => now })).map((i) => i.id), next = (await payApInvoices(db, awx, ready as never, now)).batch!; decide(db, { proposalId: next.proposal_id, decision: "APPROVED", typedPrefix: next.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
    await flow(next.proposal_id); expect([overs().length, [...batches.batches.values()].filter((x) => x.batch.status === "IN_APPROVAL").length]).toEqual([2, 1]);
  });

  it("a transfer under the id that ended says nothing of a batch that waits with it: the payout stays as uncertain as that batch", async () => {
    const { again, sent } = await restoredAfter(), [l] = lines(again.proposal_id), rid = l!.terms.transfer_request_id!; await expect(flow(l!.proposal_id)).rejects.toThrow(/is in batch btr_/);
    const close = (id: string, tr: string | null, status: string) => db.prepare("INSERT INTO transfers (request_id, transfer_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, ?, 'EUR', 'SWIFT', '0.00', ?, ?, ?)").run(id, tr, l!.terms.invoice_no!, l!.terms.amount!, status, l!.terms_sha256, now.toISOString());
    close(rid, "tr_ended", "CANCELLED"); audit(db, "awx-executor", "transfer.status", "tr_ended", { status: "CANCELLED" }, now);
    const c = testCloud(); try { const up = await push(c, db); expect(up.payouts.get(rid)).toBe("conflict"); sent.batch.status = "CANCELLED";
      // And its bill's next payment asks for that id too, though the payout under it is closed with a transfer.
      const { billRequestIds, heldInUnknownBatches } = await import("../src/payouts/openBatches.js"), ids = billRequestIds(db, l!.terms as never, replacementRequestId(rid)); expect(ids).toContain(rid);
      expect(await heldInUnknownBatches(db, batches, [{ proposalId: "P-NEXT", requestId: replacementRequestId(rid), all: ids }])).toEqual([]); expect((await up.again(db)).payouts.get(rid)).toBe("cancelled");
    } finally { c.close(); }
  });

  it("two older batches hold one line: it is over only when both are", async () => {
    const { again, sent } = await restoredAfter(), line = lines(again.proposal_id)[0]!, two = await batches.createBatch({ requestId: "older-still", name: "x", metadata: {} });
    await batches.addItems(two.id, sent.items.map((i) => i.input)); await batches.submitBatch(two.id);
    await expect(flow(line.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    sent.batch.status = "CANCELLED"; batches.batches.get(two.id)!.batch.status = "BOOKED"; unlisted(two.id);
    for (let n = 0; n < 2; n++) await expect(flow(line.proposal_id)).rejects.toThrow(new RegExp(two.id)); expect([sends(), overs().sort()]).toEqual([[], lines(again.proposal_id).map((l) => [l.terms.transfer_request_id, sent.batch.id]).sort()]);
    batches.batches.get(two.id)!.batch.status = "CANCELLED"; await flow(line.proposal_id); expect(sends()).toHaveLength(1);
  });

  it("a payment nobody noted asks what it asked before: the list, and of a batch this ledger does not know what it says of itself and its lines", async () => {
    const batch = await signed(), [a] = lines(batch.proposal_id), other = await batches.createBatch({ requestId: "others", name: "x", metadata: {} });
    await batches.addItems(other.id, [{ requestId: "an id of another bill", beneficiaryId: "ben", amountCents: 100, currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: "r", reason: "goods", metadata: {} }]); await batches.submitBatch(other.id); batches.calls.length = 0;
    await flow(a!.proposal_id); expect([batches.calls, sends().length]).toEqual([["listBatches", "getBatch", "listItems"], 1]);
  });

  it("this batch's own draft was noted as an unknown one: while it stands there that is not over, and this batch itself adopts it", async () => {
    const { again, sent } = await restoredAfter(), here = db, submit = batches.submitBatch.bind(batches); sent.batch.status = "CANCELLED";
    db = permitTypedApprovals(new Database(here.serialize()) as unknown as DB); batches.submitBatch = async () => { throw new Error("socket hang up"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, again.proposal_id, { env: ON })).rejects.toThrow(/hang up/); db = here;
    for (const l of lines(again.proposal_id)) await expect(flow(l.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    // Stopped after the look-up and before anything is written: what the look-up says of the draft is all there is.
    const at: unknown[] = []; batches.quoteBatch = async () => { at.push(overs()); throw new Error("socket hang up"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, again.proposal_id, { env: ON })).rejects.toThrow(/hang up/);
    expect(at).toEqual([[]]); delete (batches as { quoteBatch?: unknown }).quoteBatch; batches.submitBatch = submit;
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, again.proposal_id, { env: ON })).toMatchObject({ outcome: "SUBMITTED" }); expect(overs()).toEqual([]);
  });

  // The bills' first payouts are closed here as never sent, while that unknown batch holds them under those very ids.
  it.each(["as one batch", "on its own"])("refused %s: the earlier batch holds a payout of the bill this ledger closed", async (how) => {
    const { again } = await restoredAfter(), first = lines(again.proposal_id)[0]!;
    expect(cancelApproved(db, again.proposal_id, { by: "cfo", how: "test" }, now)).toMatchObject({ ok: true });
    for (const l of lines(again.proposal_id)) {
      db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, failure_type, approval_sha256, updated_at) VALUES (?, ?, ?, 'EUR', 'SWIFT', '0.00', 'CANCELLED', 'closed_unsent', 'h', ?)")
        .run(l.terms.transfer_request_id!, l.terms.invoice_no!, l.terms.amount!, now.toISOString());
    }
    const ready = (await syncPayments(db, { now: () => now })).map((i) => i.id), next = (await payApInvoices(db, awx, ready as never, now)).batch!;
    decide(db, { proposalId: next.proposal_id, decision: "APPROVED", typedPrefix: next.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
    const line = lines(next.proposal_id).find((l) => l.terms.invoice_no === first.terms.invoice_no)!;
    expect(line.terms.transfer_request_id).toBe(replacementRequestId(first.terms.transfer_request_id!));
    if (how === "as one batch") await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, next.proposal_id, { env: ON })).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    await expect(flow(how === "as one batch" ? next.proposal_id : line.proposal_id)).rejects.toThrow(/is in batch btr_\d+ at Airwallex/);
    expect(batches.batches.size).toBe(1);
    expect(sends()).toEqual([]);
  });

  it("a draft of this very batch with a line already sent: held for a person, who is told to delete the draft", async () => {
    const batch = await signed(), [first] = lines(batch.proposal_id);
    const draft = await batches.createBatch({ requestId: batchRequestId(batch.terms_sha256), name: "before the restore", metadata: { approval_sha256: batch.terms_sha256 } });
    const t = first!.terms;
    await awx.createTransfer({ requestId: t.transfer_request_id!, beneficiaryId: t.beneficiary_id!, amountCents: toCents(t.amount!), currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: t.reference!, reason: "invoice", metadata: {} } as never);
    awx.calls.length = 0;
    await expect(flow(batch.proposal_id)).rejects.toThrow(new RegExp(`${draft.id}.*DRAFTING.*delete`));
    expect(sends()).toEqual([]);
    expect(transfers()).toEqual([]);
    expect(batches.calls).not.toContain("submitBatch");
    expect(db.prepare("SELECT subject FROM audit_log WHERE event = 'awx_batch.left_at_airwallex'").all()).toEqual([{ subject: draft.id }]);
  });
});

describe("a batch signed before a person released a bill its supplier collects (src/policy/debitHold.ts)", () => {
  const run = (id: string) => executeAsOneAirwallexBatch(db, { batches, rail: awx }, id, { env: ON });
  const release = (id: string) => { const t = lines(id)[0]!.terms; collectedThenReleased(db, { invoice_no: t.invoice_no!, vendor: t.vendor! }); };
  const SAYS = /was signed before a person released invoice AP-COPY/;
  /** The first run ends in an error at this call, before (or, `after`, once) the bank has done it. */
  const breaksAt = async (call: "createBatch" | "addItems" | "submitBatch", after = false) => {
    const batch = await signed(), was = batches[call].bind(batches) as (...a: unknown[]) => Promise<unknown>;
    Object.assign(batches, { [call]: async (...a: unknown[]) => { if (after) await was(...a); throw new Error("socket hang up"); } });
    await expect(run(batch.proposal_id)).rejects.toThrow(/hang up/);
    Object.assign(batches, { [call]: was });
    batches.calls.length = 0;
    return batch.proposal_id;
  };

  it("no batch was made: none is made", async () => {
    const id = await breaksAt("createBatch");
    release(id);
    await expect(run(id)).rejects.toThrow(SAYS);
    expect(batches.batches.size).toBe(0);
  });

  it("a draft is at Airwallex: deleted, never submitted", async () => {
    const id = await breaksAt("addItems");
    release(id);
    expect(await run(id)).toMatchObject({ outcome: "REFUSED", differences: [expect.stringMatching(SAYS)] });
    expect(batches.calls).toContain("deleteBatch");
    expect(batches.calls).not.toContain("submitBatch");
  });

  it("released while the draft is read back: deleted, never submitted", async () => {
    const batch = await signed(), quote = batches.quoteBatch.bind(batches);
    batches.quoteBatch = async (id) => { release(batch.proposal_id); return quote(id); };
    expect(await run(batch.proposal_id)).toMatchObject({ outcome: "REFUSED", differences: [expect.stringMatching(SAYS)] });
    expect(batches.calls).not.toContain("submitBatch");
  });

  it("submitted already, its answer lost: adopted", async () => {
    const id = await breaksAt("submitBatch", true);
    release(id);
    expect(await run(id)).toMatchObject({ outcome: "SUBMITTED", status: "IN_APPROVAL" });
    expect(batches.calls).not.toContain("submitBatch");
  });
});

describe("in the flow: the payment batch executor (src/executors/index.ts)", () => {
  const was = process.env.AIRWALLEX_BATCH_TRANSFER;
  beforeEach(() => { delete process.env.AIRWALLEX_BATCH_TRANSFER; });
  afterEach(() => { if (was === undefined) delete process.env.AIRWALLEX_BATCH_TRANSFER; else process.env.AIRWALLEX_BATCH_TRANSFER = was; });

  it("sends several approved payouts as ONE Airwallex batch, read back and held IN_APPROVAL, by default", async () => {
    const { execute } = await import("../src/executors/index.js");
    const batch = await signed();
    await execute(db, batch.proposal_id, undefined, undefined, { rail: awx, sim: awx, batches });
    expect(batches.batches.size).toBe(1);
    expect(batches.calls.filter((c) => c === "createBatch" || c === "submitBatch")).toEqual(["createBatch", "submitBatch"]);
    expect([...batches.batches.values()][0]!.batch.status).toBe("IN_APPROVAL");
    expect(awx.calls.filter((c) => c.startsWith("createTransfer") || c.startsWith("createPayoutTransfer"))).toEqual([]);
    expect(row(batch.proposal_id).status).toBe("EXECUTED");
  });

  it("runs line by line on a host that holds no batch rail", async () => {
    const { execute } = await import("../src/executors/index.js");
    const batch = await signed();
    await execute(db, batch.proposal_id, undefined, undefined, { rail: awx, sim: awx });
    expect(batches.calls).toEqual([]);
    expect(transfers().filter((t) => t.transfer_id)).toHaveLength(2);
  });
});

describe("a bill of the batch and a payment of it Purser does not know of", () => {
  const ridOf = (l: { terms: Record<string, string> }) => l.terms.transfer_request_id!;
  /** The bill's first payment, closed as never sent, and what the bank then answers about it. */
  const closedBefore = (l: { terms_sha256: string; terms: Record<string, string> }, id: string) => db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, failure_type, approval_sha256, updated_at) VALUES (?, ?, ?, 'EUR', 'SWIFT', '0.00', 'CANCELLED', 'closed_unsent', 'h', ?)")
    .run(id, l.terms.invoice_no!, l.terms.amount!, now.toISOString());
  const held = (from: () => boolean) => { awx.findTransferByRequestIdStrict = async (rq: string) => (rq === "first-one" && from() ? { id: "tr_first", status: "PROCESSING", currency: "EUR", amountCents: 130_900 } as never : undefined); };

  it("found before the batch is made: none is created, nothing is submitted", async () => {
    const batch = await signed();
    closedBefore(lines(batch.proposal_id)[0]!, "first-one");
    held(() => true);
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/holds transfer tr_first/);
    expect(batches.calls, "only looked up").toEqual(["findBatchByRequestId", "listBatches"]);
    expect(transfers().filter((t) => t.status !== "CANCELLED")).toEqual([]);
  });

  it("found only once the batch stands as a draft: it is deleted, nothing is submitted", async () => {
    const batch = await signed();
    closedBefore(lines(batch.proposal_id)[0]!, "first-one");
    held(() => batches.calls.includes("quoteBatch"));
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).toMatchObject({ outcome: "REFUSED" });
    expect(batches.calls).toContain("deleteBatch");
    expect(batches.calls).not.toContain("submitBatch");
  });

  it.each(["the emergency stop", "another payee account"])("%s, set while Airwallex answers that look-up: the draft is deleted, nothing is submitted", async (what) => {
    const batch = await signed(), line = lines(batch.proposal_id)[0]!;
    closedBefore(line, "first-one");
    let set = 0;
    awx.findTransferByRequestIdStrict = async (rq: string) => {
      if (rq === "first-one" && batches.calls.includes("quoteBatch") && !set++) {
        if (what === "the emergency stop") setSetting(db, "human", "freeze", "on");
        else db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = ?").run(line.terms.beneficiary_id!);
      }
      return undefined;
    };
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).toMatchObject({ outcome: "REFUSED" });
    expect(set).toBeGreaterThan(0);
    expect(batches.calls).toContain("deleteBatch");
    expect(batches.calls).not.toContain("submitBatch");
  });

  it("a batch begun before, run again on an older ledger: a later payment of the bill at Airwallex stops it", async () => {
    const batch = await signed(), create = batches.createBatch.bind(batches);
    batches.createBatch = async () => { throw new Error("socket hang up"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/hang up/);
    batches.createBatch = create;
    const next = replacementRequestId(ridOf(lines(batch.proposal_id)[0]!));
    awx.findTransferByRequestIdStrict = async (rq: string) => (rq === next ? { id: "tr_later", status: "PAID", currency: "EUR", amountCents: 130_900 } as never : undefined);
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).toMatchObject({ outcome: "REFUSED" });
    expect(batches.calls).not.toContain("submitBatch");
    // Both bills are ready again, and the one the bank paid is not planned under the id it was paid with.
    const ready = (await syncPayments(db, { now: () => now })).map((i) => i.id);
    expect(ready).toHaveLength(2);
    const again = await payApInvoices(db, awx, ready as never, now);
    expect(JSON.stringify(again)).toMatch(/already holds a later attempt of this bill/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE json_extract(terms_json, '$.transfer_request_id') = ?").get(next)).toEqual({ n: 0 });
  });

  it.each(["before the batch is made", "while it is read back"])("Airwallex holds a transfer under a line's own request id, %s: nothing is submitted, and the bill is not planned again", async (when) => {
    const batch = await signed(), own = ridOf(lines(batch.proposal_id)[0]!);
    awx.findTransferByRequestIdStrict = async (rq: string) => (rq === own && (when === "before the batch is made" || batches.calls.includes("quoteBatch")) ? { id: "tr_x", requestId: own, status: "PAID", currency: "EUR", amountCents: 130_900 } as never : undefined);
    const run = executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON });
    if (when === "before the batch is made") { await expect(run).rejects.toThrow(/already holds/); expect(batches.calls).toEqual(["findBatchByRequestId", "listBatches"]); } else expect(await run).toMatchObject({ outcome: "REFUSED" });
    expect(batches.calls).not.toContain("submitBatch");
    const subject = when === "before the batch is made" ? own : replacementRequestId(own);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.ledger_behind' AND subject = ?").get(subject)).toEqual({ n: 1 });
  });

  it("and the cloud is not told that nothing of that bill is out: what the bank holds goes up as such, whatever the refused batch closed", async () => {
    const batch = await signed(), [a, b] = lines(batch.proposal_id), own = ridOf(a!), billOf = (l: { proposal_id: string }) => (db.prepare("SELECT subject AS s FROM audit_log WHERE event = 'ap.status' AND json_extract(payload_json, '$.proposal_id') = ?").get(l.proposal_id) as { s: string }).s, bills = [billOf(a!), billOf(b!)] as const;
    const there = async (rq: string) => (rq === own ? { id: "tr_x", requestId: own, status: "PAID", currency: "EUR", amountCents: toCents(a!.terms.amount!), beneficiaryId: a!.terms.beneficiary_id } as never : undefined);
    awx.findTransferByRequestIdStrict = async (rq: string) => (batches.calls.includes("quoteBatch") ? there(rq) : undefined);
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).toMatchObject({ outcome: "REFUSED" });
    await syncPayments(db, { now: () => now });
    expect(transfers().map((t) => t.status)).toEqual(["CANCELLED", "CANCELLED"]);
    expect(closings().map(([, p]) => p.how)).toEqual(["READ_BACK_DIFFERS", "READ_BACK_DIFFERS"]);
    const c = testCloud();
    try {
      const up = await push(c, db);
      expect([up.payouts.get(own), up.payouts.get(ridOf(b!))]).toEqual(["conflict", "cancelled"]);
      expect([await up.of(bills[0]), await up.of(bills[1])]).toEqual([{ status: "ready", open: ["sent"], stand: "unfinished" }, { status: "ready", open: [], stand: null }]);
      // The hourly look at closed payouts finds it too, and then the bill waits for a person.
      const looked = await reconcileOpenPayouts(db, { findTransferByRequestIdStrict: there, getTransfer: async () => { throw new Error("not asked"); } } as never, new Date(now.getTime() + 3_600_000), () => true);
      expect(looked.found_after_close).toEqual([own]);
      await syncPayments(db, { now: () => now });
      expect(await (await up.again(db)).of(bills[0])).toEqual({ status: "needs_review", open: ["sent"], stand: "unfinished" });
    } finally { c.close(); }
  });

  it("what the bank held had failed there: the bill is not said to be uncertain", async () => {
    const batch = await signed(), l = lines(batch.proposal_id)[0]!, own = ridOf(l), bill = (db.prepare("SELECT subject AS s FROM audit_log WHERE event = 'ap.status' AND json_extract(payload_json, '$.proposal_id') = ?").get(l.proposal_id) as { s: string }).s;
    awx.findTransferByRequestIdStrict = async (rq: string) => (rq === own && batches.calls.includes("quoteBatch") ? { id: "tr_x", requestId: own, status: "FAILED", currency: "EUR", amountCents: 130_900 } as never : undefined);
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).toMatchObject({ outcome: "REFUSED" });
    await syncPayments(db, { now: () => now });
    const c = testCloud(); try { const up = await push(c, db); expect([up.payouts.get(own), (await up.of(bill)).open]).toEqual(["cancelled", []]); } finally { c.close(); }
  });

  it("no answer about it: no batch is created", async () => {
    const batch = await signed();
    closedBefore(lines(batch.proposal_id)[0]!, "first-one");
    awx.findTransferByRequestIdStrict = async () => { throw new Error("503"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow("503");
    expect(batches.calls).toEqual(["findBatchByRequestId"]);
  });

  it("its lines are never closed as never sent while the batch waits at Airwallex, though no transfer is listed for them", async () => {
    const batch = await signed(), submit = batches.submitBatch.bind(batches);
    batches.submitBatch = async (id) => { await submit(id); throw new Error("socket hang up"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: ON })).rejects.toThrow(/hang up/);
    const nothing = { findTransferByRequestIdStrict: async () => undefined, getTransfer: async () => { throw new Error("not asked"); } };
    for (const hours of [2, 4, 6]) expect((await reconcileOpenPayouts(db, nothing as never, new Date(now.getTime() + hours * 3_600_000), () => true)).closed).toEqual([]);
    expect(transfers().map((t) => t.status)).toEqual(["SUBMITTING", "SUBMITTING"]);
    expect(lines(batch.proposal_id).map((l) => ridOf(l)).sort()).toEqual(transfers().map((t) => t.request_id).sort());
  });
});
