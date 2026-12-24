// One bill counts once (24 Dec 2026, review of the split rule). A payment that was cancelled, expired or refused and is
// filed again carries the same payout as the first time, or the next one after a closed attempt (src/payouts/requestId.ts):
// at most one of them can ever pay. Counted as two payments, an honest bill of EUR 6,000.00 under a EUR 10,000.00 limit
// was approved by one person and then stopped right before the bank, and kept needing two people for 27 days.
// Breaks if such a bill is not paid on one signature, if it is paid twice, or if another bill to the same supplier, or a
// lost answer, stops counting. Really planned terms through both executors; test money only, no network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexError } from "../src/airwallex/client.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { replacementRequestId } from "../src/payouts/requestId.js";
import { beginExecution, cancelApproved, createProposal, finishExecution, nextProposalId } from "../src/policy/approvals.js";
import { fourEyes, supplierPaymentEur } from "../src/policy/fourEyes.js";
import { secondChannelNeeded } from "../src/policy/secondChannel.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { UK } from "./fakes/fxInvoices.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";
import { supplierWorld } from "./support/supplierWorld.js";

const NOW = new Date(), EARLIER = new Date(NOW.getTime() - 3 * 3_600_000);
const LICENCE = readFileSync(new URL("../fixtures/stockline-licence-SLL-2026-11.txt", import.meta.url), "utf8");
const FAST = { delaysMs: [], sleep: async () => {} };
const set = (db: DB, key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());
const row = (db: DB, id: string) => db.prepare("SELECT kind, status, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; status: string; terms_json: string; terms_sha256: string };
const rid = (db: DB, id: string) => (JSON.parse(row(db, id).terms_json) as { transfer_request_id: string }).transfer_request_id;
const payouts = (db: DB) => (db.prepare("SELECT status FROM transfers ORDER BY rowid").all() as { status: string }[]).map((r) => r.status);

interface World { db: DB; awx: FakeAirwallex; first: string; again(at?: Date): Promise<string>; run(id: string): Promise<unknown>; sign(id: string, who?: string, at?: Date): string; other(amount: string): string; done(): void }

/** Another bill to the payee of `like`, not planned here: only its approval is asked about. */
function otherBill(db: DB, like: string, amount: string): string {
  const t = JSON.parse(row(db, like).terms_json) as Record<string, unknown>, id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: new Date(NOW.getTime() + 7_200_000).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: t.vendor, beneficiary_name: t.beneficiary_name, beneficiary_id: t.beneficiary_id, invoice_no: `INV-${id}`, transfer_request_id: `rq-${id}` };
  return createProposal(db, { terms: terms as unknown as Terms, createdBy: "treasury" }, NOW).proposal_id;
}

/** The bill of EUR 240.00, filed; one person may approve EUR 400.00. */
async function invoice(at = NOW): Promise<World> {
  const db = openDb(":memory:"), awx = new FakeAirwallex();
  for (const who of ["carla", "tom"]) testPasskey(db, who, new Date(NOW.getTime() - 86_400_000));
  await seedTreasury(db, awx, awx);
  set(db, "approval.four_eyes_eur", "400.00");
  const again = async (when = NOW) => {
    const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(LICENCE), LICENCE, when);
    if (out.kind !== "proposed") throw new Error(out.reason);
    return out.proposal.proposal_id;
  };
  const first = await again(at);
  return { db, awx, first, again, run: (id) => executeInvoicePayment(db, awx, awx, id, undefined, FAST), sign: (id, who = "carla", when = NOW) => approveSigned(db, id, when, who), other: (amount) => otherBill(db, first, amount), done: () => {} };
}

const EURO = `Zeeland Verpakkingen B.V.
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ZV-7000
Factuurdatum: 25-11-2026
Vervaldatum: 15-12-2026
Subtotaal € 1.000,00
BTW 21% € 210,00
Totaal te betalen € 1.210,00
IBAN: NL91 ABNA 0417 1643 00
BIC: ABNANL2A
Betalingskenmerk: ZV-7000`;

/** A supplier's bill, planned from its PDF: EUR 1,210.00, or GBP 960.00 with a conversion; one person may approve it once, not twice. */
async function supplier(at = NOW, text = EURO): Promise<World> {
  const w = await supplierWorld(at, { passkeys: true });
  const { invoiceId, proposalId: first, terms } = await w.approvedPayment(text, "bill.pdf", () => set(w.db, "approval.four_eyes_eur", "1700.00"));
  const eur = Number(supplierPaymentEur(JSON.stringify(terms)));
  expect([eur < 1700, 2 * eur > 1700]).toEqual([true, true]);
  const again = async (when = NOW) => {
    await syncPayments(w.db, { now: () => when });
    const out = await payApInvoice(w.db, w.awx, invoiceId, when);
    if (out.kind !== "proposed") throw new Error(out.reason);
    return out.proposal.proposal_id;
  };
  return { db: w.db, awx: w.awx, first, again, run: (id) => executeSupplierPayment(w.db, w.awx, w.awx, id, () => NOW), sign: (id, who = "cfo", when = NOW) => approveSigned(w.db, id, when, who), other: (amount) => otherBill(w.db, first, amount), done: w.done };
}
const refuse = (awx: FakeAirwallex) => {
  const [a, b] = [awx.createTransfer, awx.createPayoutTransfer];
  const no = async () => { throw new AirwallexError(400, "transfer_method_unsupported", {}, "/api/v1/transfers/create"); };
  awx.createTransfer = no; awx.createPayoutTransfer = no;
  return () => { awx.createTransfer = a; awx.createPayoutTransfer = b; };
};

const converted = (at = NOW) => supplier(at, UK);

describe.each([["an invoice payment", invoice, "carla"], ["a supplier payment", supplier, "cfo"], ["a supplier payment with a conversion", converted, "cfo"]] as const)("%s under the limit, filed again", (_name, make, who) => {
  const signFirst = (w: World, at = NOW) => { if (row(w.db, w.first).status === "PENDING_APPROVAL") expect(w.sign(w.first, who, at)).toBe("APPROVED"); };
  const paidOnce = async (w: World, id: string) => {
    expect(w.sign(id, who)).toBe("APPROVED");
    await w.run(id);
    expect(row(w.db, id).status).toBe("EXECUTED");
    expect(w.awx.transfers).toHaveLength(1);
  };

  it("cancelled before it ran: one signature pays it, once", async () => {
    const w = await make();
    try {
      signFirst(w);
      expect(cancelApproved(w.db, w.first, { by: who, how: "test" }, NOW)).toMatchObject({ ok: true });
      const id = await w.again();
      expect(rid(w.db, id)).toBe(rid(w.db, w.first));
      await paidOnce(w, id);
      // What was cancelled never counts beside what was paid.
      expect(fourEyes(w.db, row(w.db, w.other("1.00")), undefined, NOW)).toBe(false);
    } finally { w.done(); }
  });

  it("its time ran out: one signature pays it, once", async () => {
    const w = await make(EARLIER);
    try {
      signFirst(w, EARLIER);
      expect(() => beginExecution(w.db, w.first, () => {}, NOW)).toThrow(/expired/);
      await paidOnce(w, await w.again());
    } finally { w.done(); }
  });

  it("the bank refused the first create: one signature pays it on the next attempt, once", async () => {
    const w = await make();
    try {
      signFirst(w);
      const open = refuse(w.awx);
      await expect(w.run(w.first)).rejects.toThrow(/transfer_method_unsupported/);
      open();
      expect([row(w.db, w.first).status, payouts(w.db)]).toEqual(["FAILED", ["CANCELLED"]]);
      const id = await w.again();
      expect(rid(w.db, id)).not.toBe(rid(w.db, w.first));
      if (make === converted) {
        // The conversion ran before the refusal, so the bill is now paid from its own currency: no euro value is stated,
        // and that alone needs two people, as it did before.
        expect(supplierPaymentEur(row(w.db, id).terms_json)).toBeNull();
        expect(w.sign(id, who)).toBe("PENDING_APPROVAL");
        return;
      }
      await paidOnce(w, id);
      expect(payouts(w.db)[0]).toBe("CANCELLED");
      expect(fourEyes(w.db, row(w.db, w.other("1.00")), undefined, NOW)).toBe(false);
    } finally { w.done(); }
  });

  it("refused: another bill to the same supplier that takes it over the limit, beside the one paid", async () => {
    const w = await make();
    try {
      signFirst(w);
      cancelApproved(w.db, w.first, { by: who, how: "test" }, NOW);
      await paidOnce(w, await w.again());
      const amount = supplierPaymentEur(row(w.db, w.first).terms_json)!;
      expect(w.sign(w.other(amount), who)).toBe("PENDING_APPROVAL");
    } finally { w.done(); }
  });
});

/** The same bill filed once more on the same payout (or `payout`), for this amount. */
function copy(w: World, amount: string, payout?: string): string {
  const id = nextProposalId(w.db), t = JSON.parse(row(w.db, w.first).terms_json) as Record<string, unknown>;
  return createProposal(w.db, { terms: { ...t, proposal_id: id, amount, ...(payout ? { transfer_request_id: payout } : {}), expires_at: new Date(NOW.getTime() + 7_200_000).toISOString().replace(/\.\d{3}Z$/, "Z") } as unknown as Terms, createdBy: "treasury" }, NOW).proposal_id;
}

describe("what still counts", () => {
  it("a lost answer, then its time ran out: another bill needs two people, and so does the second channel's sum", async () => {
    const w = await invoice(EARLIER);
    w.sign(w.first, "carla", EARLIER);
    beginExecution(w.db, w.first, () => {}, EARLIER);
    const t = JSON.parse(row(w.db, w.first).terms_json) as { invoice_no: string };
    w.db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, '240.00', 'EUR', 'SWIFT', '0.00', 'SUBMITTING', ?, ?)").run(rid(w.db, w.first), t.invoice_no, row(w.db, w.first).terms_sha256, EARLIER.toISOString());
    w.db.prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(w.first);
    expect(w.sign(w.other("200.00"))).toBe("PENDING_APPROVAL");
    // A copy on the same payout is not the one whose payout is out, so the second channel weighs it with the others.
    const twin = copy(w, "240.00"), small = w.other("100.00");
    set(w.db, "approval.four_eyes_eur", "");
    w.sign(small);
    set(w.db, "approval.second_channel_eur", "300.00");
    expect(secondChannelNeeded(w.db, row(w.db, twin), NOW)).toBe(true);
    expect(secondChannelNeeded(w.db, row(w.db, w.first), NOW)).toBe(false);
  });

  it("a payout the bank failed: the same bill filed again is not a second one; for another bill it counts while it can still be replaced, or was", async () => {
    const w = await invoice(), id = rid(w.db, w.first), next = replacementRequestId(id);
    w.sign(w.first);
    await w.run(w.first);
    w.db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = 'PAYMENT_FAILED' WHERE request_id = ?").run(id);
    const again = copy(w, "240.00", next), over = w.other("200.00"), needsTwo = () => fourEyes(w.db, row(w.db, over), undefined, NOW);
    expect(rid(w.db, again)).toBe(next);
    expect(fourEyes(w.db, row(w.db, again), undefined, NOW)).toBe(false);
    expect(needsTwo()).toBe(true);
    // Replaced once by code, under the first approval: that payout is out, so it counts; closed too, nothing is left of it.
    w.db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, replaces_request_id, approval_sha256, updated_at) SELECT ?, invoice_no, amount, currency, method, fee_estimate, 'SUBMITTING', request_id, approval_sha256, updated_at FROM transfers WHERE request_id = ?").run(next, id);
    expect(needsTwo()).toBe(true);
    w.db.prepare("UPDATE transfers SET status = 'CANCELLED' WHERE request_id = ?").run(next);
    expect(needsTwo()).toBe(false);
  });

  it("a payout that was closed, under which the bank held a transfer all the same, counts as money that may be out", async () => {
    for (const event of ["transfer.found_after_close", "transfer.row_conflict"]) {
      const w = await invoice(), id = rid(w.db, w.first);
      w.sign(w.first);
      const open = refuse(w.awx);
      await expect(w.run(w.first)).rejects.toThrow(/transfer_method_unsupported/);
      open();
      const over = w.other("200.00"), needsTwo = () => fourEyes(w.db, row(w.db, over), undefined, NOW);
      expect([payouts(w.db), needsTwo()]).toEqual([["CANCELLED"], false]);
      audit(w.db, "awx-executor", event, "tr_1", { request_id: id });
      expect(needsTwo(), event).toBe(true);
    }
  });

  it("a payment that failed before it reached the bank still counts: it can be tried again", async () => {
    const w = await invoice();
    w.sign(w.first);
    beginExecution(w.db, w.first, () => {}, NOW);
    finishExecution(w.db, w.first, "FAILED", { error: "the balance could not be read" }, NOW);
    expect(w.sign(w.other("200.00"))).toBe("PENDING_APPROVAL");
  });

  it("two waiting copies of one bill count as its larger one, beside another bill", async () => {
    const w = await invoice();
    w.sign(w.first);
    const twin = copy(w, "300.00");
    expect(w.sign(twin)).toBe("APPROVED");
    expect(fourEyes(w.db, row(w.db, w.other("100.00")), undefined, NOW)).toBe(false);
    expect(fourEyes(w.db, row(w.db, w.other("100.01")), undefined, NOW)).toBe(true);
  });
});
