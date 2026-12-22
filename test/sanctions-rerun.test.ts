// Sanctions screening and a payout whose answer was lost (money-path review of 21 Dec 2026, finding 2): a FAILED
// proposal's re-run after an ambiguous answer, and a restart's resume, may only look up their request id and adopt
// exactly that payout once the payee is a hit or the list went stale; they never send anew. Before the fix the execution
// guard refused the re-run outright, so the lookup never ran and the outbox row stayed SUBMITTING. A fixture list, the
// fake Airwallex, test money; no network. Breaks if a re-run or a resume sends a new create to a listed payee, or if the
// one that finds its payout at the bank cannot adopt it.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury, type InvoicePaymentTerms } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { SANCTIONS_SCHEMA, type SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { SANCTIONS_LOOKUP_ONLY, SANCTIONS_REFUSED } from "../src/compliance/sanctions/gate.js";
import { useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment, type FeeRetry } from "../src/executors/invoicePayment.js";
import { decide } from "../src/policy/approvals.js";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import { FakeAirwallex } from "./fakes/airwallex.js";

const bill = readFileSync(new URL("../fixtures/bergtex-invoice-BTX-2026-11.txt", import.meta.url), "utf8");
const noRetry: FeeRetry = { delaysMs: [], sleep: async () => {} };

/** A made-up list that names the fixture's supplier exactly (Bergtex Textil GmbH reads "bergtex textil"). */
function listNaming(builtAt = new Date().toISOString()): SanctionsDataset {
  return {
    schema: SANCTIONS_SCHEMA, version: "EU fixture (re-run)", built_at: builtAt,
    sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: builtAt, fetched_at: builtAt, sha256: "0".repeat(64), bytes: 1, entries: 1 }],
    entries: [{ id: "EU.9100.01", list: "EU", type: "entity", names: ["Bergtex Textil"], countries: [] }],
  };
}
/** A list that names someone else, updated long ago: stale, no hit. */
const staleList = (): SanctionsDataset => ({ ...listNaming("2026-01-01T00:00:00.000Z"), entries: [{ id: "EU.9100.02", list: "EU", type: "entity", names: ["Zarnovia Heavy Industries"], countries: [] }] });

afterEach(() => { useSanctionsList(null); chaos.at = null; });

async function approved(): Promise<{ db: DB; awx: FakeAirwallex; id: string; terms: InvoicePaymentTerms }> {
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(bill), bill);
  if (out.kind !== "proposed") throw new Error(out.reason);
  decide(db, { proposalId: out.proposal.proposal_id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "test", method: "cli" });
  return { db, awx, id: out.proposal.proposal_id, terms: out.terms as InvoicePaymentTerms };
}
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const rowOf = (db: DB, rid: string) => db.prepare("SELECT status, transfer_id FROM transfers WHERE request_id = ?").get(rid) as { status: string; transfer_id: string | null } | undefined;
const events = (db: DB, e: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(e) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, string>);

/** The first run's create reaches Airwallex and its answer is lost (reached: true), or is lost before it (false). */
async function ambiguous(w: Awaited<ReturnType<typeof approved>>, reached: boolean): Promise<void> {
  const create = w.awx.createTransfer.bind(w.awx);
  // The executor tries the create twice on an ambiguous answer; both answers are lost (only the first reaches the bank).
  let drops = 2;
  w.awx.createTransfer = async (t) => {
    if (drops > 0) { if (reached && drops === 2) await create(t); drops--; throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up")); }
    return create(t);
  };
  // Airwallex does not answer the look-ups either during this run (they find nothing it could adopt).
  const awx = w.awx as unknown as Record<string, unknown>;
  const lookups = ["findTransferByRequestId", "findTransferByRequestIdStrict"].filter((k) => typeof awx[k] === "function");
  const kept = lookups.map((k) => [k, awx[k]] as const);
  let created = false;
  const realCreate = w.awx.createTransfer;
  w.awx.createTransfer = async (t) => { try { return await realCreate(t); } finally { created = true; } };
  for (const k of lookups) awx[k] = async (...a: unknown[]) => { if (created) throw new AirwallexAmbiguous("/transfers", new Error("socket hang up")); return (kept.find(([n]) => n === k)![1] as (...x: unknown[]) => unknown).apply(w.awx, a); };
  await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), noRetry)).rejects.toThrow(AirwallexAmbiguous);
  for (const [k, f] of kept) awx[k] = f;
  w.awx.createTransfer = create;
  expect(statusOf(w.db, w.id)).toBe("FAILED");
  expect(rowOf(w.db, w.terms.transfer_request_id)?.status).toBe("SUBMITTING");
}

describe("a FAILED re-run after an ambiguous answer, with the payee now on the list", () => {
  it("the payout reached the bank: the re-run looks it up and adopts exactly it; nothing new is sent", async () => {
    const w = await approved();
    await ambiguous(w, true);
    expect(w.awx.transfers).toHaveLength(1);
    useSanctionsList(listNaming());
    const r = await executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), noRetry);
    expect(r.transfer.id).toBe(w.awx.transfers[0]!.id);
    expect(w.awx.transfers).toHaveLength(1);
    expect(rowOf(w.db, w.terms.transfer_request_id)).toMatchObject({ transfer_id: w.awx.transfers[0]!.id });
    expect(events(w.db, SANCTIONS_LOOKUP_ONLY)).toEqual([expect.objectContaining({ where: "before execution", reason: expect.stringMatching(/lookup and adoption only.*sanctions_hit/) })]);
  });

  it("refused: nothing at the bank under the request id, so the re-run would send anew; the create is refused, the row stays open", async () => {
    const w = await approved();
    await ambiguous(w, false);
    expect(w.awx.transfers).toHaveLength(0);
    useSanctionsList(listNaming());
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), noRetry)).rejects.toThrow(/sanctions_hit/);
    expect(w.awx.transfers).toHaveLength(0);
    expect(rowOf(w.db, w.terms.transfer_request_id)?.status).toBe("SUBMITTING");
    expect(events(w.db, "transfer.held_before_create")).toEqual([expect.objectContaining({ before: "transfer", reason: expect.stringMatching(/^sanctions_hit:/) })]);
  });

  it("a stale list: the payout found at the bank is adopted; with nothing there, no new send above the limit", async () => {
    const found = await approved();
    await ambiguous(found, true);
    useSanctionsList(staleList());
    await executeInvoicePayment(found.db, found.awx, found.awx, found.id, () => new Date(), noRetry);
    expect(found.awx.transfers).toHaveLength(1);
    useSanctionsList(null);
    const lost = await approved();
    await ambiguous(lost, false);
    useSanctionsList(staleList());
    await expect(executeInvoicePayment(lost.db, lost.awx, lost.awx, lost.id, () => new Date(), noRetry)).rejects.toThrow(/sanctions_hold:.*waits until the list is updated/);
    expect(lost.awx.transfers).toHaveLength(0);
  });

  it("refused as before: a FAILED proposal with nothing that may have reached the bank is screened in the execution guard", async () => {
    const w = await approved();
    w.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(w.id);
    useSanctionsList(listNaming());
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), noRetry)).rejects.toThrow(/sanctions_hit/);
    expect(events(w.db, SANCTIONS_REFUSED)).toEqual([expect.objectContaining({ where: "before execution" })]);
    expect(events(w.db, SANCTIONS_LOOKUP_ONLY)).toEqual([]);
    expect(w.awx.transfers).toHaveLength(0);
  });
});

describe("a restart's resume, with the payee now on the list", () => {
  /** Stops the run at a checkpoint, as a crash would; the run never goes on. */
  function crashAt(point: string): Promise<void> {
    return new Promise<void>((reached) => { chaos.at = (p) => (p === point ? (reached(), new Promise<void>(() => {})) : undefined); });
  }

  it("died after the create reached the bank: the resume adopts it; nothing new is sent", async () => {
    const w = await approved();
    const crashed = crashAt("transfer:after-call");
    void executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), noRetry);
    await crashed;
    chaos.at = null;
    expect(statusOf(w.db, w.id)).toBe("EXECUTING");
    expect(w.awx.transfers).toHaveLength(1);
    useSanctionsList(listNaming());
    await resumeInterrupted(w.db, async (d, pid) => { await executeInvoicePayment(d, w.awx, w.awx, pid, () => new Date(), noRetry); });
    expect(w.awx.transfers).toHaveLength(1);
    expect(rowOf(w.db, w.terms.transfer_request_id)).toMatchObject({ transfer_id: w.awx.transfers[0]!.id });
  });

  it("refused: died after the payout row was written, before the create: the resume's send is refused at the create", async () => {
    const w = await approved();
    const crashed = crashAt("transfer:after-insert");
    void executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), noRetry);
    await crashed;
    chaos.at = null;
    expect(w.awx.transfers).toHaveLength(0);
    useSanctionsList(listNaming());
    const out = await resumeInterrupted(w.db, async (d, pid) => { await executeInvoicePayment(d, w.awx, w.awx, pid, () => new Date(), noRetry); });
    expect(out).toEqual([{ id: w.id, outcome: expect.stringMatching(/^error: sanctions_hit:/) }]);
    expect(w.awx.transfers).toHaveLength(0);
    expect(rowOf(w.db, w.terms.transfer_request_id)?.status).toBe("SUBMITTING");
  });
});
