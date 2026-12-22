// Mutation testing, 29 November (group executor-checks: src/executors/invoicePayment.ts up to submitTransfer): the gaps
// its surviving mutants showed in the run's steps around the checks. Pinned here: the live fee retry's waits; the
// refusal that names another payout of the same bill (paid, or under way with its status); a resume after a crash
// (after the payout was sent, after the conversion was made, after the conversion step began), where a step already
// begun is finished and not judged again, and the euro check on a fresh balance counts payouts under way; a conversion
// Airwallex already made is adopted, never refused by a hold set meanwhile; what a conversion and an Airwallex-approval
// wait record (audit rows, snapshots, the proposal's outcome, the holds); Purser's fee in the EUR check and its payout id;
// a payout that failed in the sandbox fails the payment; the treasury agent's identity asked for this very tool.
// Each test breaks if its check is skipped, inverted, moved by a cent, or records something else.
// In-memory ledger and the fake Airwallex: no network, no money.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury, type InvoicePaymentTerms } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import type { SandboxSim, Transfer } from "../src/airwallex/port.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment, FEE_RETRY } from "../src/executors/invoicePayment.js";
import { fromCents, toCents } from "../src/lib/money.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { decide } from "../src/policy/approvals.js";
import { heldPayoutCents } from "../src/policy/payoutLock.js";
import { principal } from "../src/policy/principals.js";
import { chaos } from "../src/policy/saga.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { bind, BINDING_ENV } from "./support/platformBinding.js";

const text = readFileSync(new URL("../fixtures/bergtex-invoice-BTX-2026-11.txt", import.meta.url), "utf8");
const PLATFORM_ENV = { AIRWALLEX_PLATFORM: "on", AIRWALLEX_PLATFORM_FEE: "on", ...BINDING_ENV };

afterEach(() => {
  chaos.at = null;
  for (const k of Object.keys(PLATFORM_ENV)) delete process.env[k];
});

/**
 * The Bergtex invoice proposed (a 370.00 EUR conversion, then the payout) and approved. `before` runs before it is
 * proposed (Purser's fee switched on); `edit` changes its terms before anyone signs (the hash the CFO approves is theirs).
 */
async function approved(o: { edit?: (t: InvoicePaymentTerms) => InvoicePaymentTerms; before?: (db: DB, awx: FakeAirwallex) => Promise<void> } = {}) {
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  await o.before?.(db, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const id = out.proposal.proposal_id;
  let terms = out.terms;
  let sha = out.proposal.terms_sha256;
  if (o.edit) {
    terms = o.edit(structuredClone(terms));
    sha = termsHash(terms as unknown as Terms);
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ?, expires_at = ? WHERE proposal_id = ?").run(JSON.stringify(terms), sha, terms.expires_at, id);
  }
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: sha.slice(0, 8), approver: "test", method: "cli" });
  return { db, awx, id, terms, sha };
}

type World = Awaited<ReturnType<typeof approved>>;
const run = (w: World, o: { now?: () => Date; sim?: SandboxSim | null } = {}) => executeInvoicePayment(w.db, w.awx, o.sim === undefined ? w.awx : o.sim, w.id, o.now);
const moved = (awx: FakeAirwallex) => awx.calls.filter((c) => c === "createConversion" || c === "createTransfer");
const status = (w: World) => (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(w.id) as { status: string }).status;
const rows = (db: DB, event: string) => (db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { actor: string; subject: string; payload_json: string }[])
  .map((r) => ({ actor: r.actor, subject: r.subject, payload: JSON.parse(r.payload_json) as Record<string, unknown> }));
const labels = (db: DB) => (db.prepare("SELECT label FROM balance_snapshots ORDER BY id").all() as { label: string }[]).map((r) => r.label);
const out = (t: InvoicePaymentTerms) => toCents(t.amount) + toCents(t.fee_max) + toCents((t as { platform_fee?: { amount: string } }).platform_fee?.amount ?? "0.00");
/** The process dies at `point` once (the catch closes the run FAILED, and a person's re-run picks it up). */
const crashAt = (point: string) => { chaos.at = (p) => { if (p === point) { chaos.at = null; throw new Error(`crash at ${point}`); } }; };
const platform = async (db: DB, awx: FakeAirwallex) => {
  Object.assign(process.env, PLATFORM_ENV);
  await bind(db);
  setSetting(db, "human", "platform.fee_bps", "50");
  awx.payingAccount = "acct_northwind";
};

describe("executor-checks gaps (29 Nov)", () => {
  describe("the live fee retry", () => {
    it("waits 15, 30, 60, 90 and 120 seconds, and its sleep really waits, then resolves", async () => {
      expect(FEE_RETRY.delaysMs).toEqual([15_000, 30_000, 60_000, 90_000, 120_000]);
      const t0 = Date.now();
      const slept = FEE_RETRY.sleep(40);
      expect(slept).toBeInstanceOf(Promise);
      const done = await Promise.race([slept.then(() => "slept"), new Promise((r) => setTimeout(() => r("never resolved"), 2_000))]);
      expect(done).toBe("slept");
      expect(Date.now() - t0).toBeGreaterThanOrEqual(35);
    });
  });

  describe("another payout for the same invoice", () => {
    const another = (w: World, st: string) => w.db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('rq-older', ?, ?, 'EUR', 'SWIFT', '20.00', ?, 'h', 'x')")
      .run(w.terms.invoice_no, w.terms.amount, st);

    it("names it paid, or under way with its status; nothing is converted or paid", async () => {
      const sent = await approved();
      another(sent, "SENT");
      await expect(run(sent)).rejects.toThrow(`invoice ${sent.terms.invoice_no} already has a payout (SENT) by another proposal; nothing is converted or paid`);
      expect(moved(sent.awx)).toEqual([]);

      const paid = await approved();
      another(paid, "PAID");
      await expect(run(paid)).rejects.toThrow(`invoice ${paid.terms.invoice_no} is already paid by another proposal; nothing is converted or paid`);
      expect(moved(paid.awx)).toEqual([]);
    });
  });

  describe("a resume after a crash finishes a step already begun, without judging it again", () => {
    it("after the payout was sent (no conversion): the payout is adopted, not refused on the balance it has itself lowered", async () => {
      // No conversion; the euros it would have bought are there already, so the EUR check sits exactly at its boundary.
      const w = await approved({ edit: (t) => ({ ...t, conversion: null }) });
      w.awx.bal.EUR.availableCents += toCents((await approved()).terms.conversion!.buy_amount);
      crashAt("transfer:after-create");
      await expect(run(w)).rejects.toThrow("crash at transfer:after-create");
      expect(w.awx.transfers).toHaveLength(1);
      const r = await run(w);
      expect(r.transfer).toMatchObject({ id: w.awx.transfers[0]!.id, status: "PAID" });
      expect(moved(w.awx)).toEqual(["createTransfer"]);
      expect(status(w)).toBe("EXECUTED");
    });

    it("after the conversion was made: not refused on the USD it has itself sold; it is adopted (fx.adopted), and the euros are checked on a fresh balance", async () => {
      const w = await approved();
      const sell = toCents(w.terms.conversion!.sell_amount);
      setSetting(w.db, "treasury", "usd_floor", fromCents(w.awx.bal.USD.availableCents - sell)); // USD left exactly at its floor
      crashAt("conversion:after-call");
      await expect(run(w)).rejects.toThrow("crash at conversion:after-call");
      expect(w.awx.conversions).toHaveLength(1);
      let heldEur: number | null = null;
      chaos.at = (p) => { if (p === "transfer:before") heldEur = heldPayoutCents(w.db, "EUR"); };
      const r = await run(w);
      expect(r).toMatchObject({ conversionId: w.awx.conversions[0]!.conversionId, transfer: { status: "PAID" } });
      expect(moved(w.awx)).toEqual(["createConversion", "createTransfer"]);
      expect(rows(w.db, "fx.adopted")).toEqual([expect.objectContaining({ actor: "awx-executor", subject: w.awx.conversions[0]!.conversionId })]);
      expect(rows(w.db, "fx.converted")).toEqual([]);
      // The resume's own balance read, and the payout's euros held in EUR until its row is written.
      expect(labels(w.db)).toContain(`resume:${w.id}`);
      expect(heldEur).toBe(out(w.terms));
    });

    it("after the conversion step began but nothing was sent: the conversion is made, then the payout is refused on the fresh euro check", async () => {
      const w = await approved();
      crashAt("conversion:before");
      await expect(run(w)).rejects.toThrow("crash at conversion:before");
      expect(moved(w.awx)).toEqual([]);
      w.awx.bal.EUR.availableCents -= 1; // a cent less than the boundary since the step began
      await expect(run(w)).rejects.toThrow("EUR would now drop under its floor, commitments and payouts under way; a new proposal is needed");
      expect(moved(w.awx)).toEqual(["createConversion"]);
      expect(rows(w.db, "fx.converted")).toHaveLength(1);
    });

    it("the fresh euro check on a resume counts another payout written but not yet at Airwallex", async () => {
      const w = await approved();
      crashAt("conversion:after-call");
      await expect(run(w)).rejects.toThrow("crash at conversion:after-call");
      w.db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES ('OTHER-1', 'Other GmbH', '0.01', 'EUR', '2026-11-30', 'h', 'b', 'd', 'APPROVED')").run();
      w.db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('rq-x', 'OTHER-1', '0.01', 'EUR', 'SWIFT', '0.00', 'SUBMITTING', 'h', 'x')").run();
      await expect(run(w)).rejects.toThrow("EUR would now drop under its floor, commitments and payouts under way; a new proposal is needed");
      expect(moved(w.awx)).toEqual(["createConversion"]);
    });

    it("a conversion Airwallex already made is adopted even when a hold lands meanwhile; the hold stops the payout", async () => {
      const w = await approved();
      crashAt("conversion:after-call");
      await expect(run(w)).rejects.toThrow("crash at conversion:after-call");
      chaos.at = (p) => { if (p === "conversion:before") setSetting(w.db, "human", "pause.treasury", "on"); };
      await expect(run(w)).rejects.toThrow("the treasury agent is paused by the CFO");
      expect(w.db.prepare("SELECT conversion_id FROM fx_conversions").all()).toEqual([{ conversion_id: w.awx.conversions[0]!.conversionId }]);
      expect(rows(w.db, "transfer.held_before_create").map((r) => r.payload.before)).toEqual(["transfer"]);
      expect(moved(w.awx)).toEqual(["createConversion"]);
    });
  });

  describe("what a conversion records", () => {
    it("one fx.converted row with the quote, the amounts and the approval hash, never a second on a re-run", async () => {
      const w = await approved();
      const c = w.terms.conversion!;
      let heldEur: number | null = null;
      chaos.at = (p) => { if (p === "conversion:before") heldEur = heldPayoutCents(w.db, "EUR"); else if (p === "transfer:after-insert") throw new Error("crash"); };
      await expect(run(w)).rejects.toThrow("crash");
      // While converting, the payout holds only the euros it needs beyond what the conversion brings in.
      expect(heldEur).toBe(out(w.terms) - toCents(c.buy_amount));
      chaos.at = null;
      await expect(run(w)).resolves.toMatchObject({ transfer: { status: "PAID" } });
      expect(rows(w.db, "fx.converted")).toEqual([{
        actor: "awx-executor", subject: w.awx.conversions[0]!.conversionId,
        payload: { quote_id: c.quote_id, request_id: c.request_id, buy: `EUR ${fromCents(toCents(c.buy_amount))}`, sell: `USD ${fromCents(toCents(c.sell_amount))}`, approval_sha256: w.sha, origin: null },
      }]);
      expect(rows(w.db, "fx.adopted")).toEqual([]);
    });
  });

  describe("what a run records", () => {
    it("its balance before and after, its three steps, and the outcome with the conversion and the payout", async () => {
      const w = await approved();
      const r = await run(w);
      expect(labels(w.db).filter((l) => l.endsWith(w.id))).toEqual([`pre-exec:${w.id}`, `post-exec:${w.id}`]);
      expect(w.db.prepare("SELECT n, step FROM money_steps WHERE action_id = ? ORDER BY n").all(w.id)).toEqual([{ n: 1, step: "conversion" }, { n: 2, step: "transfer" }, { n: 3, step: "settle" }]);
      expect(rows(w.db, "proposal.executed")).toEqual([{ actor: "system", subject: w.id, payload: { conversion_id: r.conversionId, transfer_id: r.transfer.id, status: "PAID" } }]);
    });

    it("a payout waiting for Airwallex's own approval: recorded as waiting, the balance read after, EXECUTED waiting for Airwallex", async () => {
      const w = await approved();
      w.awx.approvalWorkflow = true;
      const r = await run(w);
      expect(r.transfer.status).toBe("IN_APPROVAL");
      expect(rows(w.db, "transfer.awaiting_airwallex_approval")).toEqual([{ actor: "awx-executor", subject: r.transfer.id, payload: { status: "IN_APPROVAL", in_words: expect.any(String), approval_sha256: w.sha } }]);
      expect(labels(w.db).at(-1)).toBe(`post-exec:${w.id}`);
      expect(status(w)).toBe("EXECUTED");
      expect(rows(w.db, "proposal.executed")).toEqual([{ actor: "system", subject: w.id, payload: { conversion_id: r.conversionId, transfer_id: r.transfer.id, status: "IN_APPROVAL", waiting_for: "Airwallex approval" } }]);
    });

    it("a payout that ends FAILED or CANCELLED in the sandbox fails the payment, with the payout named", async () => {
      for (const end of ["FAILED", "CANCELLED"] as const) {
        const w = await approved();
        const sim: SandboxSim = {
          simulateDeposit: (a) => w.awx.simulateDeposit(a),
          transitionTransfer: async (id: string): Promise<Transfer> => { const t = w.awx.transfers.find((x) => x.id === id)!; t.status = end; return { ...t }; },
        } as SandboxSim;
        const r = await run(w, { sim });
        expect(r.transfer.status).toBe(end);
        expect(status(w)).toBe("FAILED");
        expect(rows(w.db, "proposal.failed")).toEqual([{ actor: "system", subject: w.id, payload: { conversion_id: r.conversionId, transfer_id: r.transfer.id, status: end } }]);
      }
    });
  });

  describe("Purser's fee on this route", () => {
    it("counts in the EUR check: exactly enough pays, a cent less refuses", async () => {
      const exact = await approved({ before: platform });
      const fee = (exact.terms as { platform_fee?: { amount: string } }).platform_fee;
      expect(fee).toMatchObject({ currency: "EUR" });
      expect(toCents(fee!.amount)).toBeGreaterThan(0);
      expect(exact.terms.after.eur_free).toBe("0.00");
      await expect(run(exact)).resolves.toMatchObject({ transfer: { status: "PAID" } });

      const short = await approved({ before: platform });
      short.awx.bal.EUR.availableCents -= 1;
      await expect(run(short)).rejects.toThrow("EUR would now drop under its floor, commitments and payouts under way; a new proposal is needed");
      expect(moved(short.awx)).toEqual([]);
    });

    it("accepted at create with the payout is kept with it, so it is taken once paid even when the PAID answer leaves it out", async () => {
      const w = await approved({ before: platform });
      w.awx.applicationFeeOnlyAtCreate = true;
      await expect(run(w)).resolves.toMatchObject({ transfer: { status: "PAID" } });
      expect(w.db.prepare("SELECT status, fee_transfer_id FROM platform_fees").all()).toEqual([{ status: "SETTLED", fee_transfer_id: w.awx.transfers[0]!.id }]);
    });
  });

  describe("the treasury agent's identity", () => {
    it("is asked for this very tool: without invoice_payment among its tools nothing is paid", async () => {
      const w = await approved();
      const p = principal(w.db, "treasury")!;
      const caps = JSON.parse(p.capabilities_json) as Record<string, string[]>;
      caps.tools = caps.tools!.filter((x) => x !== "invoice_payment");
      w.db.prepare("UPDATE principals SET capabilities_json = ? WHERE principal_id = 'treasury'").run(JSON.stringify(caps));
      await expect(run(w)).rejects.toThrow("capability_denied: the treasury agent may not use invoice_payment; nothing is paid");
      expect(moved(w.awx)).toEqual([]);
    });
  });
});
