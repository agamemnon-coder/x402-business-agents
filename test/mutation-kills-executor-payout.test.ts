// Mutation testing, 29 November (groups executor-payout and executor-fee): the gaps the surviving mutants of the invoice
// payment executor's payout (src/executors/invoicePayment.ts, submitTransfer to the end) showed. Its own file
// (stryker.config.mjs lists it for both groups): its helpers take more options than those of
// test/mutation-kills-executor.test.ts.
// executor-payout: a hold set after the payout row was written (the row closed as never sent, at most 300 characters,
// only by the run that wrote it) and before the conversion (audited under the conversion's request_id); a later run's
// resend and its EUR floor on a fresh balance; a re-run after the payout was recorded; a refusal at create only on a
// 400; a lost answer resent, adopted without a stated payee, or naming someone else's transfer; the fee retry's strict
// look-up failing or finding another payout; Airwallex's own error inside a lost answer. Breaks if a row is closed or
// left open wrongly, an audit row loses its actor, amount or words, or an error loses its cause.
// executor-fee: the payout row that changed under the create (missing, another transfer, this same transfer); what the
// create sends (source currency, the agreement hash); every documented refusal code; the UUID check on the id Airwallex
// names and on a listed transfer's payee; the fee retry only on a 400, and the expiry at its boundary before and after
// the wait. Breaks if any of them moves by a millisecond, a code or a character.
// In-memory ledger and the fake Airwallex: no network, no money.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury, type InvoicePaymentTerms } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import type { NewTransfer, Transfer } from "../src/airwallex/port.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment, holdReason, type FeeRetry } from "../src/executors/invoicePayment.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { decide } from "../src/policy/approvals.js";
import { revokePrincipal } from "../src/policy/principals.js";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";

const text = readFileSync(new URL("../fixtures/bergtex-invoice-BTX-2026-11.txt", import.meta.url), "utf8");

/** The Bergtex invoice proposed (a 370.00 EUR conversion, then the payout) and, unless `edit` changes its terms first, approved. */
async function approved(edit?: (t: InvoicePaymentTerms) => InvoicePaymentTerms, awx: FakeAirwallex = new FakeAirwallex()) {
  const db = permitTypedApprovals(openDb(":memory:"));
  await seedTreasury(db, awx, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const id = out.proposal.proposal_id;
  let terms = out.terms;
  let sha = out.proposal.terms_sha256;
  if (edit) {
    // Terms filed this way (before anyone signed): the hash the CFO approves is theirs.
    terms = edit(structuredClone(terms));
    sha = termsHash(terms as unknown as Terms);
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ?, expires_at = ? WHERE proposal_id = ?").run(JSON.stringify(terms), sha, terms.expires_at, id);
  }
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: sha.slice(0, 8), approver: "test", method: "cli" });
  return { db, awx, id, terms, sha };
}

type World = Awaited<ReturnType<typeof approved>>;
const FAST: FeeRetry = { delaysMs: [], sleep: async () => {} };
const ONE_RETRY: FeeRetry = { delaysMs: [1], sleep: async () => {} };
const run = (w: World, feeRetry: FeeRetry = FAST, now?: () => Date) => executeInvoicePayment(w.db, w.awx, w.awx, w.id, now, feeRetry);
const creates = (awx: FakeAirwallex) => awx.calls.filter((c) => c === "createTransfer").length;
const row = (w: World) => w.db.prepare("SELECT transfer_id, status, failure_type, failure_reason FROM transfers WHERE request_id = ?").get(w.terms.transfer_request_id) as
  { transfer_id: string | null; status: string; failure_type: string | null; failure_reason: string | null } | undefined;
const rows = (db: DB, event: string) => (db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { actor: string; subject: string; payload_json: string }[])
  .map((r) => ({ actor: r.actor, subject: r.subject, payload: JSON.parse(r.payload_json) as Record<string, unknown> }));
const labels = (db: DB) => (db.prepare("SELECT label FROM balance_snapshots ORDER BY rowid").all() as { label: string }[]).map((r) => r.label);
/** The error a run that must fail throws (a run that succeeds fails the test). */
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error("the run succeeded"); }, (e: unknown) => e as Error);
const failedDetail = (db: DB) => rows(db, "proposal.failed").at(-1)!.payload;
const refusal = (code: string, status = 400) => new AirwallexError(status, code, { code, message: `refused: ${code}` }, "/transfers/create");
/** A crash right after this run wrote the payout row, before anything was sent: the next run is a resend. */
async function crashAfterInsert(w: World) {
  chaos.at = (point) => { if (point === "transfer:after-insert") throw new Error("crash"); };
  await expect(run(w)).rejects.toThrow("crash");
  chaos.at = null;
}
/** createTransfer refused with `err` for the first `times` calls (counted in awx.calls, nothing made), then as usual. */
function refuseCreates(awx: FakeAirwallex, err: () => Error, times = Infinity) {
  const real = awx.createTransfer.bind(awx);
  let n = 0;
  awx.createTransfer = async (t) => {
    if (n++ < times) { awx.calls.push("createTransfer"); throw err(); }
    return real(t);
  };
}
const UUID_ID = "3f2b8c1e-4d5a-4e6f-9a7b-1c2d3e4f5a6b";

afterEach(() => { chaos.at = null; });

describe("executor-payout gaps (29 Nov)", () => {
  it("a hold set after the payout row was written closes it as never sent (at most 300 characters) and audits the payout", async () => {
    const w = await approved();
    chaos.at = (point) => { if (point === "transfer:after-insert") revokePrincipal(w.db, "treasury", "k".repeat(250), "test"); };
    const held = () => holdReason(w.db, w.terms, new Date())!;
    await expect(run(w)).rejects.toThrow("principal_revoked");
    expect(`not sent: ${held()}`.length).toBeGreaterThan(300);
    expect(row(w)).toEqual({ transfer_id: null, status: "CANCELLED", failure_type: "held_by_purser", failure_reason: `not sent: ${held()}`.slice(0, 300) });
    expect(rows(w.db, "transfer.held_before_create")).toEqual([{
      actor: "awx-executor", subject: w.terms.transfer_request_id,
      payload: expect.objectContaining({ before: "transfer", reason: held(), proposal_id: w.id, request_id: w.terms.transfer_request_id, amount: `EUR ${w.terms.amount}`, approval_sha256: w.sha }),
    }]);
    expect(creates(w.awx)).toBe(0);
  });

  it("a hold set before the conversion is audited under the conversion's request_id; nothing is converted", async () => {
    const w = await approved();
    chaos.at = (point) => { if (point === "conversion:before") setSetting(w.db, "human", "pause.treasury", "on"); };
    await expect(run(w)).rejects.toThrow("the treasury agent is paused by the CFO");
    const ref = w.terms.conversion!.request_id;
    expect(rows(w.db, "transfer.held_before_create")).toEqual([{
      actor: "awx-executor", subject: ref, payload: expect.objectContaining({ before: "conversion", request_id: ref, amount: `EUR ${w.terms.amount}` }),
    }]);
    expect(w.awx.calls).not.toContain("createConversion");
    expect(row(w)).toBeUndefined();
  });

  it("a hold set during a later run's resend leaves the earlier run's row SUBMITTING (Airwallex may hold its first send)", async () => {
    const w = await approved();
    await crashAfterInsert(w);
    chaos.at = (point) => { if (point === "transfer:after-insert") setSetting(w.db, "human", "pause.treasury", "on"); };
    await expect(run(w)).rejects.toThrow("the treasury agent is paused by the CFO");
    expect(row(w)).toMatchObject({ transfer_id: null, status: "SUBMITTING" });
    expect(creates(w.awx)).toBe(0);
  });

  it("a later run's resend checks the EUR floor on a fresh balance, counting a cent of another payout under way", async () => {
    const ok = await approved();
    await crashAfterInsert(ok);
    await expect(run(ok)).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(labels(ok.db)).toContain(`retry:${ok.id}`);

    const busy = await approved();
    await crashAfterInsert(busy);
    busy.db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES ('OTHER-1', 'Other GmbH', '0.01', 'EUR', '2026-11-30', 'h', 'b', 'd', 'APPROVED')").run();
    busy.db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('rq-x', 'OTHER-1', '0.01', 'EUR', 'SWIFT', '0.00', 'SUBMITTING', 'h', 'x')").run();
    await expect(run(busy)).rejects.toThrow("EUR would now drop under its floor, commitments and payouts under way; a new proposal is needed");
    expect(creates(busy.awx)).toBe(0);
    expect(row(busy)).toMatchObject({ status: "SUBMITTING" });
  });

  it("the first send takes no second balance read: the floor was judged when the execution began", async () => {
    const w = await approved();
    await expect(run(w)).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(labels(w.db).filter((l) => l.startsWith("retry:"))).toEqual([]);
  });

  it("a re-run after the payout was recorded reads the transfer back by its id, never adopts it a second time", async () => {
    const w = await approved();
    chaos.at = (point) => { if (point === "transfer:after-call") throw new Error("crash"); };
    // The bank has it: an error after that is not a failed payment. In the sandbox the resume finishes its last step.
    await expect(run(w)).rejects.toThrow("crash");
    chaos.at = null;
    expect(rows(w.db, "transfer.left_to_follow_up")).toHaveLength(1);
    expect(w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(w.terms.proposal_id)).toEqual({ status: "EXECUTING" });
    expect(await resumeInterrupted(w.db, async () => { await run(w); })).toEqual([{ id: w.id, outcome: "EXECUTED" }]);
    expect(row(w)!.status).toBe("PAID");
    expect(creates(w.awx)).toBe(1);
    expect(rows(w.db, "transfer.created")).toHaveLength(1);
    expect(rows(w.db, "transfer.adopted")).toEqual([]);
  });

  it("a documented refusal code with a status other than 400 is not a refusal at create: the row stays under way", async () => {
    const w = await approved();
    refuseCreates(w.awx, () => refusal("validation_failed", 500));
    await expect(run(w)).rejects.toMatchObject({ status: 500, code: "validation_failed" });
    expect(row(w)).toMatchObject({ transfer_id: null, status: "SUBMITTING" });
    expect(rows(w.db, "transfer.refused")).toEqual([]);
  });

  it("a refusal at create closes the row with Airwallex's code in its words, and audits it", async () => {
    const w = await approved();
    refuseCreates(w.awx, () => refusal("validation_failed"));
    await expect(run(w)).rejects.toMatchObject({ code: "validation_failed" });
    expect(row(w)).toEqual({ transfer_id: null, status: "CANCELLED", failure_type: "validation_failed", failure_reason: "refused by Airwallex at create: validation_failed" });
    expect(rows(w.db, "transfer.refused")).toEqual([{
      actor: "awx-executor", subject: w.terms.transfer_request_id,
      payload: expect.objectContaining({ code: "validation_failed", status: 400, request_id: w.terms.transfer_request_id, amount: `EUR ${w.terms.amount}`, attempts: 1 }),
    }]);
  });

  it("a lost answer with nothing under the request_id is resent with the same request_id, and audited so", async () => {
    const w = await approved();
    refuseCreates(w.awx, () => new AirwallexAmbiguous("/transfers/create", new Error("socket hang up")), 1);
    const sent: string[] = [];
    const create = w.awx.createTransfer;
    w.awx.createTransfer = async (t) => { sent.push(t.requestId); return create(t); };
    await expect(run(w)).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(sent).toEqual([w.terms.transfer_request_id, w.terms.transfer_request_id]);
    expect(rows(w.db, "transfer.ambiguous")).toEqual([{ actor: "awx-executor", subject: w.terms.transfer_request_id, payload: expect.objectContaining({ resolved: "resent with the same request_id" }) }]);
    expect(rows(w.db, "transfer.created")).toEqual([{
      actor: "awx-executor", subject: w.awx.transfers[0]!.id,
      payload: expect.objectContaining({ request_id: w.terms.transfer_request_id, amount: `EUR ${w.terms.amount}`, beneficiary_id: w.terms.beneficiary_id }),
    }]);
  });

  it("a lost answer whose look-up finds another payout stops for a person, with the lost answer as the cause", async () => {
    const w = await approved();
    w.awx.loseNextTransferAnswer = true;
    const real = w.awx.findTransferByRequestId.bind(w.awx);
    w.awx.findTransferByRequestId = async (rid) => { const t = await real(rid); return t && { ...t, amountCents: t.amountCents * 2 }; };
    const err = await failure(run(w));
    expect(err.message).toBe(`Airwallex holds a transfer under ${w.terms.transfer_request_id} that is not this payout; nothing is sent, a person checks it`);
    expect(err.cause).toBeInstanceOf(AirwallexAmbiguous);
  });

  it("a lost answer adopted without Airwallex stating the payee: adopted as ours, unconfirmed, and an alarm", async () => {
    const w = await approved();
    w.awx.loseNextTransferAnswer = true;
    const real = w.awx.findTransferByRequestId.bind(w.awx);
    w.awx.findTransferByRequestId = async (rid) => { const t = await real(rid); return t && { ...t, beneficiaryId: null } as never; };
    await expect(run(w)).resolves.toMatchObject({ transfer: { status: "PAID" } });
    const id = w.awx.transfers[0]!.id;
    expect(rows(w.db, "transfer.adopted")).toEqual([{
      actor: "awx-executor", subject: id,
      payload: expect.objectContaining({ request_id: w.terms.transfer_request_id, amount: `EUR ${w.terms.amount}`, our_beneficiary_id: w.terms.beneficiary_id, payee_confirmed: false }),
    }]);
    expect(rows(w.db, "transfer.payee_unconfirmed")).toEqual([{
      actor: "awx-executor", subject: id,
      payload: expect.objectContaining({
        request_id: w.terms.transfer_request_id, amount: `EUR ${w.terms.amount}`, our_beneficiary_id: w.terms.beneficiary_id,
        reason: "Airwallex's answers did not state the payee; the transfer was adopted on its request_id, amount and currency",
      }),
    }]);
  });

  it("after the fee retry's resends, a refusal whose strict look-up fails leaves the row open and says why", async () => {
    const w = await approved();
    refuseCreates(w.awx, () => refusal("fee_unknown"));
    // The payout's own request id, once it was sent (what is looked up before the first send finds nothing).
    w.awx.findTransferByRequestIdStrict = async (rid) => { if (rid === w.terms.transfer_request_id && creates(w.awx)) throw new Error("list unavailable"); return undefined; };
    await expect(run(w, ONE_RETRY)).rejects.toMatchObject({ code: "fee_unknown" });
    expect(creates(w.awx)).toBe(2);
    expect(row(w)).toMatchObject({ transfer_id: null, status: "SUBMITTING" });
    expect(rows(w.db, "transfer.left_open")).toEqual([{
      actor: "awx-executor", subject: w.terms.transfer_request_id,
      payload: expect.objectContaining({ request_id: w.terms.transfer_request_id, attempts: 2, amount: `EUR ${w.terms.amount}`, reason: "the look-up by request_id after 2 attempts failed: list unavailable" }),
    }]);
  });

  it("after the fee retry's resends, a strict look-up that finds another payout stops for a person, the refusal as the cause", async () => {
    const w = await approved();
    refuseCreates(w.awx, () => refusal("fee_unknown"));
    w.awx.findTransferByRequestIdStrict = async (rid) => (rid === w.terms.transfer_request_id && creates(w.awx) ? { id: "tr_else", requestId: rid, status: "PROCESSING", amountCents: 1, currency: "EUR", beneficiaryId: w.terms.beneficiary_id } : undefined) as never;
    const err = await failure(run(w, ONE_RETRY));
    expect(err.message).toBe(`Airwallex holds a transfer under ${w.terms.transfer_request_id} that is not this payout; nothing is sent, a person checks it`);
    expect(err.cause).toBeInstanceOf(AirwallexError);
    expect((err.cause as AirwallexError).code).toBe("fee_unknown");
  });

  it("a lost answer that carries Airwallex's own error records its code and trace on the failed proposal", async () => {
    const w = await approved();
    refuseCreates(w.awx, () => new AirwallexAmbiguous("/transfers/create", new AirwallexError(503, "service_unavailable", {}, "/transfers/create", { traceId: "trace-503", requestId: "awx-rq-1" })));
    await expect(run(w)).rejects.toBeInstanceOf(AirwallexAmbiguous);
    expect(failedDetail(w.db)).toMatchObject({ code: "service_unavailable", trace_id: "trace-503", awx_request_id: "awx-rq-1", awx_message: null });
  });
});

/** Airwallex makes the transfer (under the id `rename` gives it), then answers duplicate_request_id naming `named(id)`. */
class DuplicateAnswerAirwallex extends FakeAirwallex {
  rename: ((id: string) => string) | null = null;
  named: (id: string) => string = (id) => id;
  override async createTransfer(t: NewTransfer): Promise<Transfer> {
    const made = await super.createTransfer(t);
    const stored = this.transfers.find((x) => x.id === made.id)!;
    if (this.rename) stored.id = this.rename(stored.id);
    throw new AirwallexError(400, "duplicate_request_id", { code: "duplicate_request_id", details: { id: this.named(stored.id) } }, "/transfers/create");
  }
}

describe("executor-fee gaps (29 Nov)", () => {
  it("the payout row gone while the transfer was made: an alarm that names it missing", async () => {
    const w = await approved();
    chaos.at = (point) => {
      if (point !== "transfer:after-create") return;
      w.db.prepare("DELETE FROM platform_fees WHERE payout_request_id = ?").run(w.terms.transfer_request_id);
      w.db.prepare("DELETE FROM transfers WHERE request_id = ?").run(w.terms.transfer_request_id);
    };
    const err = await failure(run(w));
    const id = w.awx.transfers[0]!.id;
    expect(err.message).toBe(`Airwallex holds transfer ${id} (PROCESSING) under ${w.terms.transfer_request_id}, but the ledger's payout row is missing; nothing more is sent, a person checks it now`);
    expect(rows(w.db, "transfer.row_conflict")).toEqual([{
      actor: "awx-executor", subject: id,
      payload: expect.objectContaining({ request_id: w.terms.transfer_request_id, row_status: null, row_transfer_id: null, status: "PROCESSING", amount: `EUR ${w.terms.amount}` }),
    }]);
  });

  it("the payout row given another transfer meanwhile: the alarm names that transfer", async () => {
    const w = await approved();
    chaos.at = (point) => { if (point === "transfer:after-create") w.db.prepare("UPDATE transfers SET transfer_id = 'tr_other', status = 'PROCESSING' WHERE request_id = ?").run(w.terms.transfer_request_id); };
    await expect(run(w)).rejects.toThrow("but the ledger's payout row is PROCESSING; nothing more is sent");
    expect(rows(w.db, "transfer.row_conflict")).toEqual([expect.objectContaining({ payload: expect.objectContaining({ row_status: "PROCESSING", row_transfer_id: "tr_other" }) })]);
  });

  it("the payout row already holding this very transfer (recorded by another path) is no conflict", async () => {
    const w = await approved();
    chaos.at = (point) => {
      if (point === "transfer:after-create") w.db.prepare("UPDATE transfers SET transfer_id = ?, status = 'PROCESSING' WHERE request_id = ?").run(w.awx.transfers[0]!.id, w.terms.transfer_request_id);
    };
    await expect(run(w)).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(rows(w.db, "transfer.row_conflict")).toEqual([]);
  });

  it("the create sends the approved payout from euros, and a negotiated payment's agreement hash with it", async () => {
    const plain = await approved();
    const sent: NewTransfer[] = [];
    const create = plain.awx.createTransfer.bind(plain.awx);
    plain.awx.createTransfer = async (t) => { sent.push(t); return create(t); };
    await expect(run(plain)).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(sent).toEqual([expect.objectContaining({ requestId: plain.terms.transfer_request_id, beneficiaryId: plain.terms.beneficiary_id, currency: "EUR", sourceCurrency: "EUR", approvalSha256: plain.sha })]);
    expect(sent[0]).not.toHaveProperty("agreementSha256");

    const agreement = "a".repeat(64);
    const negotiated = await approved((t) => ({ ...t, negotiation: { agreement_sha256: agreement, transcript_sha256: "b".repeat(64) } }) as InvoicePaymentTerms);
    await expect(run(negotiated)).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(negotiated.awx.transfers[0]!.agreementSha256).toBe(agreement);
  });

  // One payout per documented create error, each through the real executor: 1.3 s on main's CI shard, 2.5 to 5.7 s on
  // #555's (4 Dec), over the 5 s default on a busy one.
  it("closes the row on every create error Airwallex documents as making no transfer", { timeout: 30_000 }, async () => {
    const codes = [
      "validation_failed", "amount_above_transfer_method_limit", "amount_below_transfer_method_limit", "amount_beneficiary_receives_below_limit",
      "amount_beneficiary_receives_above_cumulative_limit", "balance_insufficient", "beneficiary_type_unsupported", "currency_pair_invalid", "fee_unknown",
      "open_position_limit_exceeded", "transfer_currency_unsupported", "transfer_amount_above_account_limit", "transfer_amount_below_account_limit",
      "transfer_method_unsupported", "source_amount_above_account_limit", "source_amount_below_account_limit", "source_currency_unsupported",
      "quote_expired", "quote_id_invalid", "quote_id_required", "workflow_invalid", "transfer_date_invalid", "payer_unsupported", "unconfigured_client_fee",
    ];
    for (const code of codes) {
      const w = await approved();
      refuseCreates(w.awx, () => refusal(code));
      await expect(run(w), code).rejects.toMatchObject({ code });
      expect(row(w), code).toMatchObject({ transfer_id: null, status: "CANCELLED", failure_type: code });
    }
  });

  it("duplicate_request_id naming a UUID reads that transfer back by its id (the list lagging behind)", async () => {
    const awx = new DuplicateAnswerAirwallex();
    awx.rename = () => UUID_ID;
    const w = await approved(undefined, awx);
    awx.transferLookupMisses = 1;
    await expect(run(w)).resolves.toMatchObject({ transfer: { id: UUID_ID, status: "PAID" } });
    expect(rows(w.db, "transfer.adopted")).toHaveLength(1);
  });

  it("duplicate_request_id naming an id with anything before or after a UUID never puts it in a URL: looked up by request_id", async () => {
    for (const named of [(id: string) => `x${id}`,(id: string) => `${id}x`]) {
      const awx = new DuplicateAnswerAirwallex();
      awx.rename = () => UUID_ID;
      awx.named = named;
      const w = await approved(undefined, awx);
      await expect(run(w)).resolves.toMatchObject({ transfer: { id: UUID_ID, status: "PAID" } });
    }
  });

  it("a listed transfer that states a payee is judged on it, never read back by id for another answer", async () => {
    const w = await approved();
    await crashAfterInsert(w);
    w.awx.transfers.push({ id: UUID_ID, requestId: w.terms.transfer_request_id, status: "PROCESSING", amountCents: Math.round(Number(w.terms.amount) * 100), currency: "EUR", metadata: w.sha, beneficiaryId: w.terms.beneficiary_id } as never);
    const real = w.awx.findTransferByRequestId.bind(w.awx);
    w.awx.findTransferByRequestId = async (rid) => { const t = await real(rid); return t && { ...t, beneficiaryId: "ben_other" }; };
    await expect(run(w)).rejects.toThrow(`Airwallex holds a transfer under ${w.terms.transfer_request_id} that is not this payout`);
    expect(rows(w.db, "transfer.adopted")).toEqual([]);
  });

  it("retries only a 400: a fee code with another status ends at once", async () => {
    const w = await approved();
    refuseCreates(w.awx, () => refusal("fee_unknown", 500), 1);
    await expect(run(w, ONE_RETRY)).rejects.toMatchObject({ status: 500, code: "fee_unknown" });
    expect(creates(w.awx)).toBe(1);
    expect(rows(w.db, "transfer.retry")).toEqual([]);
  });

  /** Terms that expire 5 minutes from now, so the fee retry's expiry is reached before the quote's. */
  const soon = (t: InvoicePaymentTerms) => ({ ...t, expires_at: new Date(Date.now() + 5 * 60_000).toISOString() });

  it("no retry whose attempt would fall exactly at the terms' expiry; one a millisecond before it is made", async () => {
    const w = await approved(soon);
    const expires = Date.parse(w.terms.expires_at);
    const at = expires - 60_000;
    refuseCreates(w.awx, () => refusal("fee_unknown"), 1);
    await expect(run(w, { delaysMs: [60_000], sleep: async () => {} }, () => new Date(at))).rejects.toMatchObject({ code: "fee_unknown" });
    expect(creates(w.awx)).toBe(1);
    expect(rows(w.db, "transfer.retry")).toEqual([{
      actor: "awx-executor", subject: w.terms.transfer_request_id,
      payload: expect.objectContaining({
        attempt: 1, code: "fee_unknown", request_id: w.terms.transfer_request_id, amount: `EUR ${w.terms.amount}`, approval_sha256: w.sha,
        next_attempt_in_s: null, stopped: `the approved terms expire at ${w.terms.expires_at}; no attempt after that`,
      }),
    }]);

    const ok = await approved(soon);
    refuseCreates(ok.awx, () => refusal("fee_unknown"), 1);
    await expect(run(ok, { delaysMs: [59_999], sleep: async () => {} }, () => new Date(Date.parse(ok.terms.expires_at) - 60_000))).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(creates(ok.awx)).toBe(2);
  });

  it("stops after the wait when the terms expired exactly then; a millisecond earlier the retry is made", async () => {
    const w = await approved(soon);
    const expires = Date.parse(w.terms.expires_at);
    let clock = expires - 5_000;
    refuseCreates(w.awx, () => refusal("fee_unknown"), 1);
    await expect(run(w, { delaysMs: [1_000], sleep: async () => { clock = expires; } }, () => new Date(clock))).rejects.toMatchObject({ code: "fee_unknown" });
    expect(creates(w.awx)).toBe(1);
    expect(rows(w.db, "transfer.retry_stopped")).toEqual([{
      actor: "awx-executor", subject: w.terms.transfer_request_id,
      payload: expect.objectContaining({ after_attempt: 1, reason: `the approved terms expired at ${w.terms.expires_at} during the wait`, request_id: w.terms.transfer_request_id }),
    }]);

    const ok = await approved(soon);
    const end = Date.parse(ok.terms.expires_at);
    let t = end - 5_000;
    refuseCreates(ok.awx, () => refusal("fee_unknown"), 1);
    await expect(run(ok, { delaysMs: [1_000], sleep: async () => { t = end - 1; } }, () => new Date(t))).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(creates(ok.awx)).toBe(2);
  });
});

// Mutation testing, 30 November (the after-run of 29/30 November, group executor-fee): createOrAdopt, the fee ceiling,
// recordFee and the sandbox settle, which no group reached before. Breaks if: the legacy request_id_duplicate is not
// adopted; an answer without details, or with no body, throws instead of being looked up by request_id; an id Airwallex
// names that is not a string reaches getTransfer; a fee exactly at the ceiling is flagged over it; a transfer without a
// fee fails the run; the fee's audit row loses its event, actor or ceiling; the settle simulates past Airwallex's own
// approval, a transfer already PAID or already SENT, skips SENT, or loses a failed transfer's type, reason or actor.
/** Airwallex makes the transfer, then answers `code` with the body `body(id)` gives (by default the id in details). */
class DuplicateWithBody extends FakeAirwallex {
  code = "request_id_duplicate";
  rename: ((id: string) => string) | null = null;
  body: (id: string) => unknown = (id) => ({ code: this.code, details: { id } });
  override async createTransfer(t: NewTransfer): Promise<Transfer> {
    const made = await super.createTransfer(t);
    const stored = this.transfers.find((x) => x.id === made.id)!;
    if (this.rename) stored.id = this.rename(stored.id);
    throw new AirwallexError(400, this.code, this.body(stored.id), "/transfers/create");
  }
}

describe("executor-fee gaps of the after-run (30 Nov)", () => {
  it("adopts the transfer a legacy request_id_duplicate answer names, never a second one", async () => {
    const w = await approved(undefined, new DuplicateWithBody());
    await expect(run(w)).resolves.toMatchObject({ transfer: { status: "PAID" } });
    expect(w.awx.transfers).toHaveLength(1);
    expect(rows(w.db, "transfer.adopted")).toHaveLength(1);
  });

  it("a duplicate answer without details, or with no body at all, is looked up by request_id and adopted", async () => {
    for (const body of [() => ({ code: "duplicate_request_id" }), () => null]) {
      const awx = new DuplicateWithBody();
      awx.code = "duplicate_request_id";
      awx.body = body;
      const w = await approved(undefined, awx);
      await expect(run(w)).resolves.toMatchObject({ transfer: { status: "PAID" } });
      expect(rows(w.db, "transfer.adopted")).toHaveLength(1);
    }
  });

  it("an id Airwallex names that is not a string never reaches getTransfer: looked up by request_id", async () => {
    const awx = new DuplicateWithBody();
    awx.rename = () => UUID_ID;
    awx.body = (id) => ({ code: "request_id_duplicate", details: { id: [id] } }); // a list whose text is the UUID
    const asked: unknown[] = [];
    const get = awx.getTransfer.bind(awx);
    awx.getTransfer = async (id) => { asked.push(id); return get(id); };
    const w = await approved(undefined, awx);
    await expect(run(w)).resolves.toMatchObject({ transfer: { id: UUID_ID, status: "PAID" } });
    expect(asked.every((id) => typeof id === "string")).toBe(true);
  });

  it("records the fee charged, exactly at the ceiling, as within it, with the approved maximum, as the executor's", async () => {
    const w = await approved();
    const ceiling = Math.min(Math.round(Number(w.terms.fee_max) * 100), 2000);
    w.awx.swiftEurFeeCents = ceiling;
    const out = await run(w);
    const fee = `EUR ${(ceiling / 100).toFixed(2)}`;
    expect(rows(w.db, "transfer.fee")).toEqual([{ actor: "awx-executor", subject: out.transfer.id, payload: { fee, fee_max: `EUR ${w.terms.fee_max}`, approval_sha256: w.sha } }]);
    expect(rows(w.db, "transfer.fee_over_ceiling")).toEqual([]);
    expect(w.db.prepare("SELECT fee_actual FROM transfers WHERE transfer_id = ?").get(out.transfer.id)).toEqual({ fee_actual: fee });
  });

  it("a transfer Airwallex reads back without a fee is paid all the same; nothing about a fee is recorded", async () => {
    const w = await approved();
    const get = w.awx.getTransfer.bind(w.awx);
    w.awx.getTransfer = async (id) => ({ ...(await get(id)), fee: null });
    const out = await run(w);
    expect(out.transfer.status).toBe("PAID");
    expect(rows(w.db, "transfer.fee")).toEqual([]);
    expect(rows(w.db, "transfer.fee_over_ceiling")).toEqual([]);
    expect(w.db.prepare("SELECT fee_actual FROM transfers WHERE transfer_id = ?").get(out.transfer.id)).toEqual({ fee_actual: null });
  });

  const transitions = (awx: FakeAirwallex) => awx.calls.filter((c) => c.startsWith("transition:"));
  const statuses = (w: World) => rows(w.db, "transfer.status").map((r) => [r.actor, r.subject, r.payload.status]);
  /** The run, with Airwallex's transfer in `status` by the time the settle reads it back (the create answered PROCESSING). */
  async function settledFrom(status: string) {
    const w = await approved();
    chaos.at = (point) => { if (point === "transfer:after-create") w.awx.transfers[0]!.status = status; };
    const out = await run(w);
    chaos.at = null;
    return { w, out };
  }

  it("the sandbox settle moves a new transfer to SENT, then PAID, recording each status as the executor's", async () => {
    const w = await approved();
    const out = await run(w);
    expect(transitions(w.awx)).toEqual(["transition:SENT", "transition:PAID"]);
    expect(statuses(w)).toEqual([["awx-executor", out.transfer.id, "SENT"], ["awx-executor", out.transfer.id, "PAID"]]);
    expect(row(w)).toMatchObject({ status: "PAID", failure_type: null, failure_reason: null });
  });

  it("the settle never simulates past Airwallex's own approval, a transfer already PAID, or SENT twice", async () => {
    const waiting = await settledFrom("IN_APPROVAL");
    expect(waiting.out.transfer.status).toBe("IN_APPROVAL");
    expect(transitions(waiting.w.awx)).toEqual([]);
    expect(statuses(waiting.w)).toEqual([]);

    const paid = await settledFrom("PAID");
    expect(paid.out.transfer.status).toBe("PAID");
    expect(transitions(paid.w.awx)).toEqual([]);
    expect(statuses(paid.w)).toEqual([]);

    const sent = await settledFrom("SENT");
    expect(sent.out.transfer.status).toBe("PAID");
    expect(transitions(sent.w.awx)).toEqual(["transition:PAID"]);
    expect(statuses(sent.w)).toEqual([["awx-executor", sent.out.transfer.id, "PAID"]]);
  });

  it("a transfer that fails in the settle keeps Airwallex's failure type and reason on the payout row", async () => {
    const w = await approved();
    const move = w.awx.transitionTransfer.bind(w.awx);
    w.awx.transitionTransfer = async (id, to) => {
      if (to !== "PAID") return move(id, to);
      const t = await move(id, "FAILED", "BENEFICIARY_ACCOUNT_CLOSED");
      w.awx.transfers.find((x) => x.id === id)!.failureReason = "the account is closed";
      return t;
    };
    const out = await run(w);
    expect(out.transfer.status).toBe("CANCELLED");
    expect(row(w)).toMatchObject({ status: "CANCELLED", failure_type: "BENEFICIARY_ACCOUNT_CLOSED", failure_reason: "the account is closed" });
  });
});
