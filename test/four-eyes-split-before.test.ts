// The rule that weighs a payment with the earlier ones to its payee began on 24 December 2026. It judges an approval as
// the approval was made: one from before the rule carries no mark of it in its audit row, and stands on what it needed
// then. And it is never asked of a payment that ran, or whose payout may be out: that one is looked up, not judged again.
// Breaks if the dossier of a payment that was signed correctly says it was not, if a payment whose answer was lost can no
// longer be looked up, or if a part one person signed under the rule sends money. Test money only, no network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { paymentDossier } from "../src/dossier/dossier.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, finishExecution, nextProposalId } from "../src/policy/approvals.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { secondChannelRefusal } from "../src/policy/secondChannel.js";
import { approvalSignatureRefusal, signerStopped } from "../src/policy/signedApproval.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { asBefore } from "./support/beforeEarlierCounted.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";

const NOW = new Date();
const text = readFileSync(new URL("../fixtures/stockline-licence-SLL-2026-11.txt", import.meta.url), "utf8");
const FAST = { delaysMs: [], sleep: async () => {} };
const TWO = /needs the passkey signatures of 2 different people, and 1 verifies/;
const set = (db: DB, key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

function pay(db: DB, amount: string, vendor = "Kiel GmbH", ben = "ben_kiel"): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: new Date(NOW.getTime() + 7_200_000).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor, beneficiary_name: vendor, beneficiary_id: ben, iban_last4: "3000", bic: "COBADEFFXXX", invoice_no: `INV-${id}` };
  return createProposal(db, { terms: terms as unknown as Terms, createdBy: "treasury" }, NOW).proposal_id;
}
/** A company whose person signs from before today. */
function company(): DB {
  const db = openDb(":memory:");
  testPasskey(db, "carla", new Date(NOW.getTime() - 86_400_000));
  return db;
}

describe("two EUR 6,000.00 payments to one payee, each signed by one person before the rule", () => {
  it("both executed: the dossier says the second one's signature verifies", () => {
    const db = company(), a = pay(db, "6000.00"), b = pay(db, "6000.00");
    for (const id of [a, b]) { expect(approveSigned(db, id, NOW, "carla")).toBe("APPROVED"); beginExecution(db, id, () => {}, NOW); finishExecution(db, id, "EXECUTED", {}, NOW); }
    asBefore(db);
    set(db, "approval.four_eyes_eur", "10000.00");
    expect(paymentDossier(db, b, NOW)!.signature).toMatchObject({ verifies: true });
    expect(approvalSignatureRefusal(db, b)).toBeNull();
  });

  it("approved and not yet run at the deploy: each runs on the signature it needed then, also past the second channel", () => {
    const db = company(), a = pay(db, "6000.00"), b = pay(db, "6000.00");
    for (const id of [a, b]) approveSigned(db, id, NOW, "carla");
    asBefore(db);
    set(db, "approval.four_eyes_eur", "10000.00");
    set(db, "approval.second_channel_eur", "10000.00");
    expect(secondChannelRefusal(db, b)).toBeNull();
    expect(beginExecution(db, b, () => {}, NOW)).toMatchObject({ amount: "6000.00" });
    // The next one is asked under the rule, and counts them.
    expect(approveSigned(db, pay(db, "100.00"), NOW, "carla")).toBe("PENDING_APPROVAL");
  });

  it("refused: the same second part, approved under the rule by one person, or with no approval on the audit log at all", () => {
    const db = company(), a = pay(db, "6000.00"), b = pay(db, "6000.00"), c = pay(db, "6000.00");
    for (const id of [a, b]) approveSigned(db, id, NOW, "carla");
    set(db, "approval.four_eyes_eur", "10000.00");
    expect(approvalSignatureRefusal(db, b)).toMatch(TWO);
    expect(() => beginExecution(db, b, () => {}, NOW)).toThrow(TWO);
    expect(() => hashFirst(db, b, NOW)).toThrow(TWO);
    // Written past decide(), with one real signature: no record says it is from before, so it is not.
    expect(approveSigned(db, c, NOW, "carla")).toBe("PENDING_APPROVAL");
    const sha = (db.prepare("SELECT terms_sha256 AS s FROM proposals WHERE proposal_id = ?").get(c) as { s: string }).s;
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'carla', 'passkey', ?, ?)").run(c, sha, sha.slice(0, 8), NOW.toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(c);
    expect(() => beginExecution(db, c, () => {}, NOW)).toThrow(TWO);
  });
});

describe("an unusual amount, and payments made after it was signed", () => {
  const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
  const paid = (db: DB, amount: string, at: Date, ben = "ben_kiel") => { const id = pay(db, amount, "Kiel GmbH", ben); expect(approveSigned(db, id, at, "carla")).toBe("APPROVED"); beginExecution(db, id, () => {}, at); finishExecution(db, id, "EXECUTED", {}, at); return id; };

  it("a payment that ran is read as it was signed: four small ones later, under another account, do not undo its signature", () => {
    const db = company();
    for (let i = 0; i < 3; i++) paid(db, "300.00", NOW);
    const big = paid(db, "1000.00", later(1));
    for (let i = 0; i < 4; i++) paid(db, "100.00", later(2 + i), "ben_kiel_2");
    expect(paymentDossier(db, big, later(9))!.signature).toMatchObject({ verifies: true });
    expect(approvalSignatureRefusal(db, big)).toBeNull();
  });

  it("one not yet begun is weighed with what was approved before it, not with what came after", () => {
    const db = company();
    for (let i = 0; i < 3; i++) paid(db, "300.00", NOW);
    const big = pay(db, "1000.00");
    expect(approveSigned(db, big, later(1), "carla")).toBe("APPROVED");
    for (let i = 0; i < 4; i++) paid(db, "100.00", later(2 + i));
    expect(approvalSignatureRefusal(db, big)).toBeNull();
    expect(beginExecution(db, big, () => {}, later(9))).toMatchObject({ amount: "1000.00" });
  });

  it("refused: one not yet begun, far above what was paid before it, on one person's signature", () => {
    const db = company();
    set(db, "approval.two_people_multiple", "off");
    for (let i = 0; i < 4; i++) paid(db, "100.00", NOW, "ben_kiel_2");
    const big = pay(db, "1000.00");
    expect(approveSigned(db, big, later(1), "carla")).toBe("APPROVED");
    set(db, "approval.two_people_multiple", "3");
    expect(approvalSignatureRefusal(db, big)).toMatch(TWO);
    expect(() => beginExecution(db, big, () => {}, later(2))).toThrow(TWO);
    expect(signerStopped(db, big)).toMatch(TWO);
  });

  it("refused also once it ran: signed terms that ask for two people, with one signature behind them", () => {
    const db = company();
    for (let i = 0; i < 4; i++) paid(db, "100.00", NOW);
    const big = pay(db, "1000.00");
    expect(approveSigned(db, big, later(1), "carla")).toBe("PENDING_APPROVAL");
    const sha = (db.prepare("SELECT terms_sha256 AS s FROM proposals WHERE proposal_id = ?").get(big) as { s: string }).s;
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'carla', 'passkey', ?, ?)").run(big, sha, sha.slice(0, 8), later(1).toISOString());
    db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(big);
    expect(approvalSignatureRefusal(db, big)).toMatch(TWO);
    expect(paymentDossier(db, big, later(9))!.signature).toMatchObject({ verifies: false });
  });
});

describe("a payment whose answer from the bank was lost", () => {
  /** An earlier one-person payment to the supplier, then this one, sent once: the bank made it (or not) and the answer was lost. */
  async function lost(made: boolean) {
    const db = company(), awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    // Filed with the threshold in force; signed by one person as the code before the rule let it.
    set(db, "approval.four_eyes_eur", "10000.00");
    const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const id = out.proposal.proposal_id, t = out.terms as unknown as { vendor: string; beneficiary_id: string };
    expect(approveSigned(db, pay(db, "9900.00", t.vendor, t.beneficiary_id), NOW, "carla")).toBe("APPROVED");
    set(db, "approval.four_eyes_eur", "");
    expect(approveSigned(db, id, NOW, "carla")).toBe("APPROVED");
    set(db, "approval.four_eyes_eur", "10000.00");
    asBefore(db);
    const create = awx.createTransfer.bind(awx), find = awx.findTransferByRequestIdStrict.bind(awx);
    let creates = 0;
    awx.createTransfer = async (x) => { creates++; if (made) await create(x); throw new Error("socket hang up"); };
    awx.findTransferByRequestIdStrict = async (r) => { if (creates) throw new Error("the list is unclear"); return find(r); };
    await expect(executeInvoicePayment(db, awx, awx, id, undefined, FAST)).rejects.toThrow();
    expect(status(db, id)).toBe("FAILED");
    expect(db.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    awx.findTransferByRequestIdStrict = find;
    awx.createTransfer = async (x) => { creates++; return create(x); };
    return { db, awx, id, creates: () => creates };
  }

  it("from before the rule: the retry looks up and adopts exactly that payout, and sends nothing new", async () => {
    const w = await lost(true);
    await executeInvoicePayment(w.db, w.awx, w.awx, w.id, undefined, FAST);
    expect(status(w.db, w.id)).toBe("EXECUTED");
    expect(w.creates()).toBe(1);
    expect(w.awx.transfers).toHaveLength(1);
    expect(w.db.prepare("SELECT transfer_id FROM transfers").all()).toEqual([{ transfer_id: w.awx.transfers[0]!.id }]);
  });

  it("nothing at the bank: one signature from before the rule still sends it, once, under the same request id", async () => {
    const w = await lost(false);
    await executeInvoicePayment(w.db, w.awx, w.awx, w.id, undefined, FAST);
    expect(status(w.db, w.id)).toBe("EXECUTED");
    expect(w.awx.transfers).toHaveLength(1);
  });
});

describe("a part one person signed under the rule, whose payout row says it may be out", () => {
  /** The row is there without the guard having let it begin (a restored or edited ledger); the bank holds the payout or not. */
  async function rowOnly(made: boolean) {
    const db = company(), awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    set(db, "approval.four_eyes_eur", "10000.00");
    const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const id = out.proposal.proposal_id, t = out.terms as unknown as { vendor: string; beneficiary_id: string };
    set(db, "approval.four_eyes_eur", "");
    approveSigned(db, id, NOW, "carla");
    const create = awx.createTransfer.bind(awx), find = awx.findTransferByRequestIdStrict.bind(awx);
    let creates = 0;
    awx.createTransfer = async (x) => { creates++; if (made) await create(x); throw new Error("socket hang up"); };
    awx.findTransferByRequestIdStrict = async (r) => { if (creates) throw new Error("the list is unclear"); return find(r); };
    set(db, "approval.four_eyes_eur", "10000.00");
    await expect(executeInvoicePayment(db, awx, awx, id, undefined, FAST)).rejects.toThrow();
    // The earlier payment, one person's, put before it.
    set(db, "approval.four_eyes_eur", "");
    expect(approveSigned(db, pay(db, "9900.00", t.vendor, t.beneficiary_id), NOW, "carla")).toBe("APPROVED");
    set(db, "approval.four_eyes_eur", "10000.00");
    db.prepare("UPDATE approvals SET approval_id = approval_id + 10 WHERE proposal_id = ?").run(id);
    awx.findTransferByRequestIdStrict = find;
    awx.createTransfer = async (x) => { creates++; return create(x); };
    return { db, awx, id, creates: () => creates };
  }

  it("is looked up and adopted when the bank holds it; when it does not, nothing is sent", async () => {
    const there = await rowOnly(true);
    expect(signerStopped(there.db, there.id)).toMatch(TWO);
    await executeInvoicePayment(there.db, there.awx, there.awx, there.id, undefined, FAST);
    expect(status(there.db, there.id)).toBe("EXECUTED");
    expect(there.creates()).toBe(1);
    const gone = await rowOnly(false);
    await expect(executeInvoicePayment(gone.db, gone.awx, gone.awx, gone.id, undefined, FAST)).rejects.toThrow(/nothing is sent again/);
    expect(gone.creates()).toBe(1);
    expect(gone.awx.transfers).toHaveLength(0);
  });
});
