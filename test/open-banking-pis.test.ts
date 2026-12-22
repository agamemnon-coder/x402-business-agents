// Open banking payment initiation (PSD2 PIS), planned: the rail adapter's shape (src/openBanking/pis.ts) against the
// in-memory stand-in (src/openBanking/standIn.ts), no aggregator, no network, test money. The same exactly-once rules as
// the other rails: the execution guard first, the payment row SUBMITTING before the call, a request id derived from the
// company key and the bill, and after an ambiguous answer adopt only exactly this payment, never resend. Breaks if the
// stand-in is ever called for terms changed after the signature, if a lost answer leads to a second initiation, if a
// payment found under the request id with other terms is adopted, if the request id stops being derived (or depends on
// the amount), or if the runner's executor starts running this kind before an aggregator is connected.
import { beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { createProposal, nextProposalId } from "../src/policy/approvals.js";
import { setPayeeFreeze } from "../src/policy/guardHold.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { execute } from "../src/executors/index.js";
import { followPisPayment, initiatePisPayment, PIS_KIND, pisRequestId } from "../src/openBanking/pis.js";
import { InMemoryPis } from "../src/openBanking/standIn.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-12-02T10:00:00Z");
const IBAN = "DE89370400440532013000"; // the published example IBAN, test only
let tickets = 0, counter = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });

let db: DB, phone: FakeAuthenticator, bank: InMemoryPis;

async function enrol(d: DB): Promise<FakeAuthenticator> {
  const p = new FakeAuthenticator();
  const { window, code } = openEnrolment(d, { rpId: RP, origin: ORIGIN }, NOW);
  await processRegistration(d, item("registration", { code, credential: p.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "cfo" }, NOW);
  confirmPasskey(d, fingerprintOf(p.spkiSha256), NOW);
  return p;
}

function terms(d: DB, over: Record<string, string> = {}): Terms {
  return { schema: TERMS_SCHEMA, kind: PIS_KIND, proposal_id: nextProposalId(d), expires_at: "2026-12-02T11:00:00Z", amount: "480.00", currency: "EUR",
    vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-31", creditor_name: "Bergtex Textil GmbH", creditor_iban: IBAN, reference: "BTX-2026-31", ...over } as Terms;
}

async function approved(d = db, p = phone, over: Record<string, string> = {}): Promise<string> {
  const t = terms(d, over);
  createProposal(d, { terms: t, createdBy: "treasury" }, NOW);
  const hash = termsHash(t);
  const out = await processAssertion(d, item("assertion", { proposal_id: t.proposal_id, terms_sha256: hash, credential: p.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, t.proposal_id), NOW);
  expect(out.status).toBe("approved");
  return t.proposal_id;
}

const status = (id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const rows = () => db.prepare("SELECT request_id, state, payment_id FROM pis_payments ORDER BY created_at, rowid").all() as { request_id: string; state: string; payment_id: string | null }[];

beforeEach(async () => {
  db = openDb(":memory:");
  phone = await enrol(db);
  bank = new InMemoryPis();
});

describe("open banking payment initiation on the stand-in (planned, not connected)", () => {
  it("writes the payment SUBMITTING before the call, then waits for the bank's SCA, then settles once", async () => {
    const id = await approved();
    const requestId = pisRequestId(db, { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-31" });
    bank.beforeInitiate = () => expect(rows()).toEqual([{ request_id: requestId, state: "SUBMITTING", payment_id: null }]);
    const out = await initiatePisPayment(db, id, bank, NOW);
    expect(out).toMatchObject({ outcome: "awaiting_sca", requestId, scaRedirect: expect.stringMatching(/^https:\/\/stand-in\.invalid\/sca\//) });
    expect(bank.initiated).toHaveLength(1);
    expect(bank.initiated[0]).toMatchObject({ requestId, amount: "480.00", currency: "EUR", creditor: { name: "Bergtex Textil GmbH", iban: IBAN }, reference: "BTX-2026-31" });
    expect(status(id)).toBe("EXECUTING");
    expect(await followPisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "awaiting_sca" });
    bank.completeSca(String((out as { paymentId: string }).paymentId), true);
    expect(await followPisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "paid" });
    expect(status(id)).toBe("EXECUTED");
    expect(rows()).toEqual([expect.objectContaining({ state: "PAID" })]);
    await expect(initiatePisPayment(db, id, bank, NOW)).rejects.toThrow(/EXECUTED, not approved/);
    expect(bank.initiated).toHaveLength(1);
  });

  it("derives the request id from the company key and the bill: not the amount, and another company's differs", async () => {
    const a = pisRequestId(db, { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-31" });
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(pisRequestId(db, { vendor: "BERGTEX Textil GmbH", invoice_no: "btx 2026 31" })).toBe(a);
    expect(pisRequestId(db, { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-32" })).not.toBe(a);
    expect(pisRequestId(openDb(":memory:"), { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-31" })).not.toBe(a);
  });

  it("refuses terms changed by one cent after the signature before any call to the bank", async () => {
    const id = await approved();
    const t = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string };
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(t.terms_json.replace("480.00", "480.01"), id);
    await expect(initiatePisPayment(db, id, bank, NOW)).rejects.toThrow(/terms do not match the approved hash/);
    expect(bank.calls).toBe(0);
    expect(rows()).toEqual([]);
  });

  it("an answer lost after the bank made the payment: adopted by the request id, never initiated again", async () => {
    const id = await approved();
    bank.failNextInitiate = "lost-after-create";
    expect(await initiatePisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "awaiting_sca", adopted: true });
    expect(bank.payments.size).toBe(1);
    expect(bank.initiated).toHaveLength(1);
  });

  it("an answer lost and the look-up failing: left open SUBMITTING, adopted on the next follow, still one payment", async () => {
    const id = await approved();
    bank.failNextInitiate = "lost-after-create";
    bank.failNextLookup = true;
    expect(await initiatePisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "left_open" });
    expect(rows()).toEqual([expect.objectContaining({ state: "SUBMITTING" })]);
    expect(status(id)).toBe("EXECUTING");
    await expect(initiatePisPayment(db, id, bank, NOW)).rejects.toThrow(/EXECUTING, not approved/);
    expect(await followPisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "awaiting_sca", adopted: true });
    expect(bank.initiated).toHaveLength(1);
    expect(bank.payments.size).toBe(1);
  });

  it("an answer lost before the bank made anything: left open for a person, never resent", async () => {
    const id = await approved();
    bank.failNextInitiate = "lost-before-create";
    expect(await initiatePisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "left_open" });
    expect(await followPisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "left_open" });
    expect(bank.initiated).toHaveLength(1);
    expect(bank.payments.size).toBe(0);
    expect(rows()).toEqual([expect.objectContaining({ state: "SUBMITTING" })]);
  });

  it("a payment found under the request id with other terms is not adopted", async () => {
    const id = await approved();
    const requestId = pisRequestId(db, { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-31" });
    bank.seed({ requestId, amount: "4800.00", currency: "EUR", creditor: { name: "Someone Else", iban: "GB33BUKB20201555555555" }, reference: "x", redirectUri: "https://purser.example/back" });
    bank.failNextInitiate = "lost-before-create";
    const out = await initiatePisPayment(db, id, bank, NOW);
    expect(out).toMatchObject({ outcome: "left_open", reason: expect.stringMatching(/not this payment/) });
    expect(rows()).toEqual([expect.objectContaining({ state: "SUBMITTING", payment_id: null })]);
  });

  it("a definite refusal closes the attempt; the next attempt takes the next derived id and pays once", async () => {
    const id = await approved();
    bank.failNextInitiate = "refuse";
    expect(await initiatePisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "refused" });
    expect(status(id)).toBe("FAILED");
    const out = await initiatePisPayment(db, id, bank, NOW);
    expect(out).toMatchObject({ outcome: "awaiting_sca" });
    const [first, second] = rows();
    expect(first).toMatchObject({ state: "CANCELLED" });
    expect(second!.request_id).not.toBe(first!.request_id);
    expect(bank.payments.size).toBe(1);
  });

  it("an SCA the account holder refused at the bank fails the payment; nothing settles", async () => {
    const id = await approved();
    const out = await initiatePisPayment(db, id, bank, NOW) as { paymentId: string };
    bank.completeSca(out.paymentId, false);
    expect(await followPisPayment(db, id, bank, NOW)).toMatchObject({ outcome: "rejected" });
    expect(status(id)).toBe("FAILED");
    expect(rows()).toEqual([expect.objectContaining({ state: "REJECTED" })]);
  });

  it("is not connected: the runner's executor has no executor for this kind", async () => {
    const id = await approved();
    const noHub = { fetch: () => Promise.reject(new Error("no network in tests")), log: () => {}, env: {} };
    await expect(execute(db, id, undefined, noHub)).rejects.toThrow(/no executor for open_banking_payment/);
    expect(bank.calls).toBe(0);
  });
});

describe("a payee Sentinel Guard froze (22 Dec)", () => {
  it("by the creditor's name or its account on file, whatever the vendor line says: nothing is initiated", async () => {
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('b-1', 'Bergtex Textil GmbH', '3000', ?, 'X', 'EUR', 'SWIFT')").run(ibanSha(IBAN));
    expect(setPayeeFreeze(db, { payee: "bergtex-textil-gmbh", on: true, by: "purser-guard" }, NOW)).toBe(true);
    const overs: Record<string, string>[] = [{ vendor: "Nova Handel B.V.", creditor_iban: "DE75512108001245126199" }, { vendor: "Nova Handel B.V.", creditor_name: "Nova Handel B.V." }];
    for (const [i, over] of overs.entries()) {
      const id = await approved(db, phone, { ...over, invoice_no: `BTX-2026-4${i}` });
      await expect(initiatePisPayment(db, id, bank, NOW)).rejects.toThrow(/payee frozen by Sentinel Guard/);
      expect(status(id)).toBe("APPROVED");
    }
    expect(rows()).toEqual([]);
  });
});
