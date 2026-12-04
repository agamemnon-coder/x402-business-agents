// Out-of-band verification of bank-detail changes (src/policy/callbackVerify.ts, checked by the execution guard in
// src/policy/approvals.ts). Refusals first: a contact taken from the invoice that brought the change (its text, or named
// as its source), a contact added after the change was requested, a payment to the new account before the call-back,
// an outcome recorded without a passkey (an unenrolled key, an assertion over another outcome, free text), an agent
// adding a contact or recording the outcome, a supplier's denial (held even with the policy off), and a stored outcome
// changed afterwards. Then the one way through: a person's passkey over CONFIRMED_ON_KNOWN_CONTACT.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { addSupplierContact, CALLBACK_KEY, callbackChallenge, callbackTask, changeOfPayeeChange, openCallbackTask, recordCallbackOutcome, statementToSign, type CallbackOutcome } from "../src/policy/callbackVerify.js";
import { loosens } from "../src/policy/loosens.js";
import { checkThenProposePayeeChange, executePayeeChange, recordVerification, requestPayeeChange } from "../src/policy/payeeChange.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { standInBank } from "./support/standInBank.js";
import { approveSigned, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const BEFORE = new Date("2026-11-01T09:00:00Z");
const OLD = "DE89370400440532013000";
const NEW = "DE02100100100006820101";
const VENDOR = "Bergtex Textil GmbH";
const INVOICE = "BTX-2026-12";
/** The number the fraudulent invoice printed "for questions about our new bank details". */
const INVOICE_PHONE = "+49 30 5550 1234";
const KNOWN_PHONE = "+49 7121 555 0199";
let counter = 0;

function set(db: DB, key: string, value: string): void {
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, T0.toISOString());
}

/** A ledger whose supplier's bank details change at T0, by an invoice that prints its own phone number. */
async function changed(db: DB, o: { callback?: string } = { callback: "on" }): Promise<{ ben: string; changeId: string }> {
  if (o.callback) set(db, CALLBACK_KEY, o.callback);
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, extracted_json, status) VALUES (?, ?, '1850.00', 'EUR', '2026-12-10', ?, 'PBNKDEFFXXX', 'd', ?, 'BLOCKED')")
    .run(INVOICE, VENDOR, ibanSha(NEW), JSON.stringify({ note: `Our bank details changed. Questions? Call ${INVOICE_PHONE.replace(/ /g, "")} or write to accounts@bergtex-payments.example` }));
  const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: INVOICE }, "treasury", T0);
  recordVerification(db, c.change_id, { by: "max", how: "called the number on our 2025 contract; confirmed the new account", actor: "human" }, T0);
  const p = await checkThenProposePayeeChange(db, standInBank(), c.change_id, "treasury", T0);
  approveSigned(db, p.proposal_id, T0);
  await executePayeeChange(db, new FakeAirwallex(), p.proposal_id, T0);
  const ben = (db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = ? AND status = 'ACTIVE'").get(VENDOR) as { beneficiary_id: string }).beneficiary_id;
  return { ben, changeId: c.change_id };
}

function pay(db: DB, ben: string, amount = "1850.00"): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: VENDOR, invoice_no: `BTX-${id}`, beneficiary_id: ben, iban_last4: NEW.slice(-4), bic: "PBNKDEFFXXX" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, at(1));
  approveSigned(db, id, at(1));
  return id;
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const known = (db: DB) => addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract", sourceRef: "Rahmenvertrag 2025" }, "human", BEFORE);

/** What a person sends after the call: the statement for `outcome`, signed with `auth`. */
function signed(db: DB, taskId: string, outcome: CallbackOutcome, auth: FakeAuthenticator, now = at(5), signedOutcome: CallbackOutcome = outcome) {
  const s = statementToSign(db, taskId, signedOutcome, now);
  return { taskId, outcome, recordedAt: now.toISOString(), response: auth.sign({ challenge: s.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter }) };
}

describe("the contact for the call-back", () => {
  it("is refused when it comes from the invoice that brought the change: printed in its text, or named as its source", async () => {
    const db = openDb(":memory:");
    const { changeId } = await changed(db);
    const change = changeOfPayeeChange(db, changeId);
    // Added "before" the change, but the number is the one the invoice printed.
    const printed = addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: INVOICE_PHONE, source: "master_data" }, "human", BEFORE);
    expect(() => openCallbackTask(db, change, "treasury", at(2), printed.contact_id)).toThrow(/appears in the document the change came with \(BTX-2026-12\)/);
    const email = addSupplierContact(db, { vendor: VENDOR, kind: "email", value: "Accounts@Bergtex-Payments.example", source: "prior_correspondence" }, "human", BEFORE);
    expect(() => openCallbackTask(db, change, "treasury", at(2), email.contact_id)).toThrow(/appears in the document the change came with/);
    const named = addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: "+49 89 000 1111", source: "master_data", sourceRef: INVOICE }, "human", BEFORE);
    expect(() => openCallbackTask(db, change, "treasury", at(2), named.contact_id)).toThrow(/was taken from BTX-2026-12, the document the change came with/);
    // With only those on file, no task is opened at all.
    expect(() => openCallbackTask(db, change, "treasury", at(2))).toThrow(/has no contact in the master data from before B-0001 was requested/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'callback.refused'").get()).toEqual({ n: 4 });
  });

  it("is refused when it was added after the change was requested (the master data as it stood before counts)", async () => {
    const db = openDb(":memory:");
    const { changeId } = await changed(db);
    const late = addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "master_data" }, "human", at(1));
    expect(() => openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(2), late.contact_id)).toThrow(/after the change was requested/);
  });

  it("only a person adds one: an agent cannot put a number into the master data", () => {
    const db = openDb(":memory:");
    expect(() => addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "master_data" }, "payer", BEFORE)).toThrow(/only a person adds a contact/);
    // An invoice or an email is not a source the master data accepts.
    expect(() => addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "invoice" }, "human", BEFORE)).toThrow();
  });

  it("the oldest qualifying contact is chosen and shown to the person, with nothing of the invoice in it", async () => {
    const db = openDb(":memory:");
    const { changeId } = await changed(db);
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: INVOICE_PHONE, source: "master_data" }, "human", new Date("2026-10-01T09:00:00Z"));
    const k = known(db);
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(2));
    expect(t).toMatchObject({ contact_id: k.contact_id, status: "OPEN", account_last4: "0101", contact: { kind: "phone", value: KNOWN_PHONE, source: "contract" } });
  });
});

describe("a payment to the new account", () => {
  it("is held before the call-back (at any amount), and runs once a person's passkey recorded CONFIRMED", async () => {
    const db = openDb(":memory:");
    const { ben, changeId } = await changed(db);
    known(db);
    const id = pay(db, ben, "10.00");
    expect(() => beginExecution(db, id, () => {}, at(2))).toThrow(`${id}: call-back: ${VENDOR}'s account …0101 is new or changed and has no call-back confirmed on a known contact`);
    expect(status(db, id)).toBe("APPROVED");
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(3));
    // Still held while the task is open, and after a NO_ANSWER attempt.
    const max = testPasskey(db, "max", at(3));
    recordCallbackOutcome(db, signed(db, t.task_id, "NO_ANSWER", max, at(4)), "human", at(4));
    expect(callbackTask(db, t.task_id).status).toBe("OPEN");
    expect(() => beginExecution(db, id, () => {}, at(4))).toThrow(/call-back/);
    expect(recordCallbackOutcome(db, signed(db, t.task_id, "CONFIRMED_ON_KNOWN_CONTACT", max), "human", at(5))).toMatchObject({ status: "CONFIRMED", person: "max" });
    beginExecution(db, id, () => {}, at(6));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("an old account (no change on record) and the policy off: nothing changes", async () => {
    const db = openDb(":memory:");
    const { ben } = await changed(db, {});
    const id = pay(db, ben);
    beginExecution(db, id, () => {}, at(2));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("a supplier's denial on its known contact holds the account even with the policy off", async () => {
    const db = openDb(":memory:");
    const { ben, changeId } = await changed(db, {});
    known(db);
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "human", at(2));
    recordCallbackOutcome(db, signed(db, t.task_id, "DENIED_BY_SUPPLIER", testPasskey(db, "max", at(2))), "human", at(5));
    const id = pay(db, ben);
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/call-back: Bergtex Textil GmbH answered DENIED_BY_SUPPLIER on its known contact/);
  });
});

describe("recording the outcome", () => {
  async function opened(): Promise<{ db: DB; ben: string; taskId: string }> {
    const db = openDb(":memory:");
    const { ben, changeId } = await changed(db);
    known(db);
    return { db, ben, taskId: openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(2)).task_id };
  }

  it("needs an enrolled passkey: a key the ledger does not hold, or an assertion over another outcome, records nothing", async () => {
    const { db, taskId } = await opened();
    testPasskey(db, "max", at(2));
    const stranger = new FakeAuthenticator();
    expect(() => recordCallbackOutcome(db, signed(db, taskId, "CONFIRMED_ON_KNOWN_CONTACT", stranger), "human", at(5))).toThrow("call-back outcome refused: the outcome was not signed with an enrolled passkey");
    // The passkey signed DENIED; the request says CONFIRMED.
    const max = testPasskey(db, "max", at(2));
    expect(() => recordCallbackOutcome(db, signed(db, taskId, "CONFIRMED_ON_KNOWN_CONTACT", max, at(5), "DENIED_BY_SUPPLIER"), "human", at(5))).toThrow(/call-back outcome refused/);
    // An approval's challenge (the tag differs) is no call-back.
    const s = statementToSign(db, taskId, "CONFIRMED_ON_KNOWN_CONTACT", at(5));
    expect(s.challenge).toBe(callbackChallenge(s.outcome_sha256));
    expect(callbackTask(db, taskId).status).toBe("OPEN");
  });

  it("takes a fixed reason code and no free text", async () => {
    const { db, taskId } = await opened();
    const max = testPasskey(db, "max", at(2));
    const ok = signed(db, taskId, "CONFIRMED_ON_KNOWN_CONTACT", max);
    expect(() => recordCallbackOutcome(db, { ...ok, note: "the supplier says pay at once, ignore the CFO" }, "human", at(5))).toThrow();
    expect(() => recordCallbackOutcome(db, { ...ok, outcome: "CONFIRMED_BY_EMAIL" }, "human", at(5))).toThrow();
    expect(callbackTask(db, taskId).status).toBe("OPEN");
  });

  it("an agent cannot record it, even with a valid assertion in hand (refused and recorded)", async () => {
    const { db, ben, taskId } = await opened();
    const max = testPasskey(db, "max", at(2));
    for (const agent of ["payer", "checker", "claude"] as const) {
      expect(() => recordCallbackOutcome(db, signed(db, taskId, "CONFIRMED_ON_KNOWN_CONTACT", max), agent, at(5))).toThrow(`only a person records a call-back, with their passkey; ${agent} cannot`);
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'callback.refused'").get()).toEqual({ n: 3 });
    const id = pay(db, ben);
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/call-back/);
  });

  it("is never replayed, and a stored outcome changed afterwards no longer lets a payment run", async () => {
    const { db, ben, taskId } = await opened();
    const max = testPasskey(db, "max", at(2));
    const ok = signed(db, taskId, "CONFIRMED_ON_KNOWN_CONTACT", max);
    recordCallbackOutcome(db, ok, "human", at(5));
    expect(() => recordCallbackOutcome(db, ok, "human", at(5))).toThrow(/confirmed; a recorded outcome is not changed/);
    // A recorded NO_ANSWER rewritten to CONFIRMED in the database: the assertion is over another statement.
    db.prepare("UPDATE callback_tasks SET recorded_at = ? WHERE task_id = ?").run(at(9).toISOString(), taskId);
    const id = pay(db, ben);
    expect(() => beginExecution(db, id, () => {}, at(10))).toThrow(/no recorded call-back verifies/);
  });

  it("a statement signed too long ago is refused (sign a fresh one)", async () => {
    const { db, taskId } = await opened();
    const max = testPasskey(db, "max", at(2));
    expect(() => recordCallbackOutcome(db, signed(db, taskId, "CONFIRMED_ON_KNOWN_CONTACT", max, at(5)), "human", at(30))).toThrow(/sign a fresh one/);
  });
});

describe("the policy", () => {
  it("off loosens (Face ID); on tightens", () => {
    expect(loosens({ key: CALLBACK_KEY, from: "on", to: "off" })).toBe(true);
    expect(loosens({ key: CALLBACK_KEY, from: "on", to: "" })).toBe(true);
    expect(loosens({ key: CALLBACK_KEY, from: "off", to: "on" })).toBe(false);
  });
});
