// The canary tripwire and a signed batch paid as ONE Airwallex batch transfer (src/executors/airwallexBatch.ts; second
// money-path review, item 1). Each line is judged by its own payee and its own document (src/policy/canary.ts canaryHold
// over the batch's lines), and again immediately before submitBatch (lineRefusalNow: canaryHoldWords per line):
//   - a batch resumed at DRAFTING, after a canary was found in line 2's document, never reaches submitBatch;
//   - a fresh run where the trip lands after the lines began (between their guards and the submit) never reaches it.
// The same batch with no trip is submitted as before. No network: the in-memory stand-ins only. Test money only.
import "./support/fixedDay.js";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { SANCTIONS_SCHEMA } from "../src/compliance/sanctions/list.js";
import { useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeAsOneAirwallexBatch } from "../src/executors/airwallexBatch.js";
import { audit } from "../src/audit/log.js";
import { decide, resuming } from "../src/policy/approvals.js";
import { tripCanary } from "../src/policy/canary.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const now = new Date();
const ON = { AIRWALLEX_BATCH_TRANSFER: "on" };
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const bergtex = (no: string, net: string, vat: string, total: string) => EN
  .replace(/BTX-2026-21/g, no).replace("Subtotal EUR 1,554.62", `Subtotal EUR ${net}`).replace("VAT 19% EUR 295.38", `VAT 19% EUR ${vat}`).replace("Total due EUR 1,850.00", `Total due EUR ${total}`);
const INVOICES = [bergtex("BTX-2026-41", "1,100.00", "209.00", "1,309.00"), bergtex("BTX-2026-42", "1,480.00", "281.20", "1,761.20")];
const HIT = { id: "canary-nl-1", rail: "iban" as const, last4: "0001" };

let dir: string;
let db: DB;
let awx: FakeAirwallex;
let batches: FakeBatchTransfers;
let submits = 0;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "canary-batch-"));
  db = permitTypedApprovals(openDb(":memory:"));
  awx = new FakeAirwallex();
  batches = new FakeBatchTransfers();
  submits = 0;
  const submit = batches.submitBatch.bind(batches);
  batches.submitBatch = async (id) => { submits++; return submit(id); };
  await seedTreasury(db, awx, awx);
  setSetting(db, "treasury", "eur_floor", "1000.00");
  setSetting(db, "treasury", "eur_obligations", "0.00");
});
afterEach(() => { useSanctionsList(null); rmSync(dir, { recursive: true, force: true }); });

const statusOf = (d: DB, id: string) => (d.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
/** Line 2's own document: the second invoice's file, as the payables inbox filed it. */
const line2Doc = (d: DB) => (d.prepare("SELECT doc_sha256 FROM ap_invoices WHERE invoice_no = 'BTX-2026-42'").get() as { doc_sha256: string }).doc_sha256;

async function signed() {
  const deps: InboxDeps = { dir, reader: parserOnly, now: () => now };
  const ids: string[] = [];
  for (const t of INVOICES) {
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(t), filename: "invoice.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    ids.push(out.invoice.id);
  }
  const out = await payApInvoices(db, awx, ids as never, now);
  const batch = out.batch!;
  decide(db, { proposalId: batch.proposal_id, decision: "APPROVED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
  const lines = (JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(batch.proposal_id) as { terms_json: string }).terms_json) as { lines: { proposal_id: string }[] }).lines.map((l) => l.proposal_id);
  return { id: batch.proposal_id, lines };
}

describe("a canary in one line of a batch paid as one Airwallex batch", () => {
  it("with no trip, the batch is submitted as before", async () => {
    const b = await signed();
    expect(await executeAsOneAirwallexBatch(db, { batches, rail: awx }, b.id, { env: ON })).toMatchObject({ outcome: "SUBMITTED" });
    expect(submits).toBe(1);
  });

  it("resumed at DRAFTING after a canary was found in line 2's document: refused before any outside call, submitBatch never called", async () => {
    const b = await signed();
    // The process dies just before submit: the Airwallex batch is DRAFTING, the batch and its lines EXECUTING.
    let image: Buffer | null = null;
    const submit = batches.submitBatch;
    batches.submitBatch = async () => { image = db.serialize(); throw new Error("killed"); };
    await expect(executeAsOneAirwallexBatch(db, { batches, rail: awx }, b.id, { env: ON })).rejects.toThrow(/killed/);
    batches.submitBatch = submit;
    const ledger = new Database(image!) as unknown as DB;
    ledger.pragma("foreign_keys = ON");
    expect(statusOf(ledger, b.id)).toBe("EXECUTING");
    expect(b.lines.map((id) => statusOf(ledger, id))).toEqual(["EXECUTING", "EXECUTING"]);
    expect((ledger.prepare("SELECT status FROM awx_batches WHERE batch_id = ?").get(b.id) as { status: string }).status).toBe("DRAFTING");
    // Meanwhile a canary was found in line 2's document (an agent deciding on it carried one).
    tripCanary(ledger, { agent: "checker", where: "agent_text", documentSha256: line2Doc(ledger), hit: HIT });
    resuming.add(ledger, b.id);
    try {
      await expect(executeAsOneAirwallexBatch(ledger, { batches, rail: awx }, b.id, { env: ON })).rejects.toThrow(/canary_tripped/);
    } finally { resuming.delete(ledger, b.id); }
    expect(submits).toBe(0);
  });

  it("a fresh run where the trip lands after the lines began, before the submit: deleted while DRAFTING, submitBatch never called", async () => {
    const b = await signed();
    const list = batches.listItems.bind(batches);
    batches.listItems = async (id) => { tripCanary(db, { agent: "checker", where: "agent_text", documentSha256: line2Doc(db), hit: HIT }); return list(id); };
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, b.id, { env: ON });
    expect(r.outcome).toBe("REFUSED");
    expect(r.differences.join("\n")).toMatch(new RegExp(`${b.lines[1]}: canary_tripped`));
    expect(submits).toBe(0);
  });

  it("the same when the sanctions list names a line's payee after the lines began: deleted while DRAFTING, never submitted", async () => {
    const b = await signed(), at = now.toISOString();
    const list = batches.listItems.bind(batches);
    batches.listItems = async (id) => {
      useSanctionsList({
        schema: SANCTIONS_SCHEMA, version: "EU fixture (batch)", built_at: at,
        sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: at, fetched_at: at, sha256: "0".repeat(64), bytes: 1, entries: 1 }],
        entries: [{ id: "EU.9100.01", list: "EU", type: "entity", names: ["Bergtex Textil"], countries: [] }],
      });
      return list(id);
    };
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, b.id, { env: ON });
    expect(r.outcome).toBe("REFUSED");
    expect(r.differences.join("\n")).toMatch(/sanctions_hit/);
    expect(submits).toBe(0);
  });

  it("the same when the bank names an earlier file of line 2's bill after the lines began: deleted while DRAFTING, never submitted", async () => {
    const b = await signed(), list = batches.listItems.bind(batches);
    let named = false;
    batches.listItems = async (id) => {
      if (!named) {
        named = true;
        const { no } = db.prepare("SELECT json_extract(terms_json, '$.invoice_no') AS no FROM proposals WHERE proposal_id = ?").get(b.lines[1]) as { no: string };
        db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, failure_type, approval_sha256, updated_at) VALUES ('first-file', ?, '1.00', 'EUR', 'BANK_FILE', '0.00', 'CANCELLED', 'file_thrown_away', 'x', ?)").run(no, now.toISOString());
        audit(db, "human", "bank_statement.after_thrown_away", "line-1", { request_id: "first-file", invoice_no: no }, now);
      }
      return list(id);
    };
    const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx }, b.id, { env: ON });
    expect(r.outcome).toBe("REFUSED");
    expect(r.differences.join("\n")).toMatch(new RegExp(`${b.lines[1]}: the bank held a payment of this bill under first-file`));
    expect(submits).toBe(0);
  });
});
