// A new or changed bank account is confirmed by a phone call, never by an e-mail (22 Dec 2026, src/policy/callbackVerify.ts).
// Whoever took over a supplier's mailbox answers the mail that asks "is this your new account?". So an e-mail may record a
// "no" or "no answer" and never a "yes": refused when it is recorded, and an older "yes" by e-mail refused again just
// before the payment. And a number the invoice itself prints is not a number that was known before it came.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { ingestEmail } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { assertionSha256 } from "../src/passkey/storedSignature.js";
import { beginExecution, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { accountById, callbackQueue, changeOfAccount } from "../src/engine/callbacks.js";
import { addFoundPhone, addSupplierContact, CALLBACK_KEY, callbackStatement, callbackTask, changeOfPayeeChange, openCallbackTask, recordCallbackOutcome, statementToSign, type CallbackOutcome, type ContactRow } from "../src/policy/callbackVerify.js";
import { checkThenProposePayeeChange, executePayeeChange, recordVerification, requestPayeeChange } from "../src/policy/payeeChange.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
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

const email = (db: DB, when = BEFORE) => addSupplierContact(db, { vendor: VENDOR, kind: "email", value: "accounts@bergtex.example", source: "contract", sourceRef: "Rahmenvertrag 2025" }, "human", when);
/** The outcome signed by a person's passkey over the statement itself, as a page that skips Purser's own refusal would. */
function signedBy(db: DB, taskId: string, contact: ContactRow, outcome: CallbackOutcome, auth: FakeAuthenticator, now = at(5)) {
  const s = callbackStatement(callbackTask(db, taskId), contact, outcome, now.toISOString());
  return { taskId, outcome, recordedAt: now.toISOString(), response: auth.sign({ challenge: s.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter }) };
}
const refusals = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'callback.refused'").get() as { n: number }).n;

/** A "yes" by e-mail as a company's record holds it from before this rule: every signature in it verifies. */
async function oldYes(db: DB) {
  const { ben, changeId } = await changed(db);
  const c = email(db);
  const id = pay(db, ben);
  const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(3), c.contact_id);
  const max = testPasskey(db, "max", at(3));
  const s = signedBy(db, t.task_id, c, "CONFIRMED_ON_KNOWN_CONTACT", max);
  const sha = callbackStatement(callbackTask(db, t.task_id), c, "CONFIRMED_ON_KNOWN_CONTACT", s.recordedAt).outcome_sha256;
  db.prepare("UPDATE callback_tasks SET status = 'CONFIRMED', outcome = ?, recorded_at = ?, outcome_sha256 = ?, credential_id = ?, person = 'max', assertion_sha256 = ?, assertion_json = ? WHERE task_id = ?")
    .run(s.outcome, s.recordedAt, sha, s.response.id, assertionSha256(s.response as never), JSON.stringify(s.response), t.task_id);
  return { id, changeId, c, max };
}

describe("an e-mail never confirms an account", () => {
  it("is refused when it is recorded, on the page and past the page, and on record; the payment stays held", async () => {
    const db = openDb(":memory:");
    const { ben, changeId } = await changed(db);
    const c = email(db);
    const id = pay(db, ben);
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(3), c.contact_id);
    const max = testPasskey(db, "max", at(3));
    expect(() => statementToSign(db, t.task_id, "CONFIRMED_ON_KNOWN_CONTACT", at(4))).toThrow(/phone/);
    const before = refusals(db);
    expect(() => recordCallbackOutcome(db, signedBy(db, t.task_id, c, "CONFIRMED_ON_KNOWN_CONTACT", max), "human", at(5))).toThrow(/phone/);
    expect(refusals(db)).toBe(before + 1);
    expect(callbackTask(db, t.task_id).status).toBe("OPEN");
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/call-back/);
  });

  it("may record no answer, and a no: that holds the account", async () => {
    const db = openDb(":memory:");
    const { ben, changeId } = await changed(db);
    const c = email(db);
    const id = pay(db, ben);
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(3), c.contact_id);
    const max = testPasskey(db, "max", at(3));
    recordCallbackOutcome(db, signedBy(db, t.task_id, c, "NO_ANSWER", max, at(4)), "human", at(4));
    expect(callbackTask(db, t.task_id).status).toBe("OPEN");
    recordCallbackOutcome(db, signedBy(db, t.task_id, c, "DENIED_BY_SUPPLIER", max), "human", at(5));
    expect(callbackTask(db, t.task_id).status).toBe("FAILED");
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/DENIED_BY_SUPPLIER/);
  });

  it("an older yes by e-mail does not count for a payment that is not out yet; a call then does", async () => {
    const db = openDb(":memory:");
    const { id, changeId, max } = await oldYes(db);
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/phone/);
    known(db);
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(7));
    expect(t.contact.kind).toBe("phone");
    const s = statementToSign(db, t.task_id, "CONFIRMED_ON_KNOWN_CONTACT", at(8));
    recordCallbackOutcome(db, { taskId: t.task_id, outcome: "CONFIRMED_ON_KNOWN_CONTACT", recordedAt: at(8).toISOString(), response: max.sign({ challenge: s.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter }) }, "human", at(8));
    beginExecution(db, id, () => {}, at(9));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("the contact turned into a phone number in the database afterwards changes nothing", async () => {
    const db = openDb(":memory:");
    const { id, c } = await oldYes(db);
    db.prepare("UPDATE supplier_contacts SET kind = 'phone' WHERE contact_id = ?").run(c.contact_id);
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/phone/);
  });

  it("the date a contact was added moved past the request afterwards: a yes on it no longer counts", async () => {
    const db = openDb(":memory:");
    const { ben, changeId } = await changed(db);
    const k = known(db);
    const id = pay(db, ben);
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(3));
    recordCallbackOutcome(db, signedBy(db, t.task_id, k, "CONFIRMED_ON_KNOWN_CONTACT", testPasskey(db, "max", at(3))), "human", at(5));
    db.prepare("UPDATE supplier_contacts SET added_at = ? WHERE contact_id = ?").run(at(2).toISOString(), k.contact_id);
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/call-back/);
  });
});

describe("whom to call", () => {
  it("a phone number is chosen before an older e-mail address", async () => {
    const db = openDb(":memory:");
    const { changeId } = await changed(db);
    email(db, new Date("2026-10-01T09:00:00Z"));
    const k = known(db);
    expect(openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(2)).contact_id).toBe(k.contact_id);
  });

  it("a number printed on the bill, or in the mail that brought it, is not one that was known before", async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "cb-phone-"));
    try {
      const db = openDb(":memory:");
      db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
      const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
      const pdf = await pdfOf(`${EN.replace("DE89 3704 0044 0532 0130 00", "DE02 1001 0010 0006 8201 01")}\nQuestions about our new account? Call +49 (30) 5550 1234.`);
      const [out] = await ingestEmail(db, { dir, reader, now: () => T0 }, emlWith(pdf, "b.pdf", "Our new number is 0711 / 555 77 88."), { sender_auth: "pass" });
      if (out!.kind !== "invoice") throw new Error(out!.kind);
      // The clerk copies the number from the bill, then asks for the change: added before the request, after the bill.
      const add = (value: string) => addSupplierContact(db, { vendor: VENDOR, kind: "phone", value, source: "master_data" }, "human", at(1));
      const printed = add("030 5550 1234"), mailed = add("+49 711 5557788"), own = add(KNOWN_PHONE);
      const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: out!.invoice.id }, "treasury", at(2));
      const change = changeOfPayeeChange(db, c.change_id);
      for (const k of [printed, mailed]) expect(() => openCallbackTask(db, change, "treasury", at(3), k.contact_id)).toThrow(/printed|appears/);
      expect(openCallbackTask(db, change, "treasury", at(3)).contact_id).toBe(own.contact_id);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("a supplier with no number from before the change", () => {
  const FOUND = { value: "+49 7121 555 0177", where: "the company register" };
  const waiting = (db: DB) => callbackQueue(db).waiting[0]!;
  const change = (db: DB) => changeOfAccount(db, accountById(db, waiting(db).account_id)!);

  it("is held and told how to find one; the number a person found, with where, is then called, and only the call lifts the hold", async () => {
    const db = openDb(":memory:");
    const { ben } = await changed(db);
    email(db);
    const id = pay(db, ben);
    expect(waiting(db)).toMatchObject({ contact: null, no_contact: expect.stringMatching(/company register.*never from this invoice/) as unknown });
    const late = addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: FOUND.value, source: "contract" }, "human", at(2));
    expect(() => openCallbackTask(db, change(db), "human", at(3), late.contact_id)).toThrow(/after the change was requested/);
    // The first one found is out of service: another may follow. A contact put on file otherwise since still does not count.
    addFoundPhone(db, change(db), { ...FOUND, value: "+49 7121 555 0188" }, "human", new Date(at(3).getTime() - 1000), "u_owner");
    const k = addFoundPhone(db, change(db), { ...FOUND, value: "+49 7121 555 0166" }, "human", at(3), "u_owner");
    expect(() => openCallbackTask(db, change(db), "human", at(4), late.contact_id)).toThrow(/after the change was requested/);
    expect(() => beginExecution(db, id, () => {}, at(4))).toThrow(/call-back/);
    expect(waiting(db).contact).toMatchObject({ kind: "phone" });
    const t = openCallbackTask(db, change(db), "human", at(4), k.contact_id);
    recordCallbackOutcome(db, signedBy(db, t.task_id, k, "CONFIRMED_ON_KNOWN_CONTACT", testPasskey(db, "max", at(3))), "human", at(5));
    beginExecution(db, id, () => {}, at(6));
    expect(status(db, id)).toBe("EXECUTING");
    expect(db.prepare("SELECT actor, payload_json FROM audit_log WHERE event = 'callback.restarted'").get()).toMatchObject({ actor: "human", payload_json: expect.stringContaining("u_owner") as unknown });
  });

  it("an agent finds none, a place is named, and never beside a known number or after a denial", async () => {
    const db = openDb(":memory:");
    const { changeId } = await changed(db);
    expect(() => addFoundPhone(db, change(db), FOUND, "treasury", at(2))).toThrow(/only a person/);
    expect(() => addFoundPhone(db, change(db), { ...FOUND, where: " " }, "human", at(2))).toThrow();
    expect(() => addFoundPhone(db, change(db), { ...FOUND, where: `on ${INVOICE}` }, "human", at(2))).toThrow(/fraudster/);
    expect(() => addFoundPhone(db, change(db), { ...FOUND, value: INVOICE_PHONE }, "human", at(2))).toThrow(/appears in the document/);
    const c = email(db);
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(3), c.contact_id);
    recordCallbackOutcome(db, signedBy(db, t.task_id, c, "DENIED_BY_SUPPLIER", testPasskey(db, "max", at(3))), "human", at(5));
    expect(() => addFoundPhone(db, change(db), FOUND, "human", at(6))).toThrow(/not theirs/);
    const other = openDb(":memory:");
    await changed(other);
    known(other);
    expect(() => addFoundPhone(other, change(other), FOUND, "human", at(2))).toThrow(/call that one/);
    expect(other.prepare("SELECT COUNT(*) AS n FROM callback_restarts").get()).toEqual({ n: 0 });
  });

  it("a number the bill prints: never for a changed account; for a new supplier only when the record says where else it was found", async () => {
    const db = openDb(":memory:");
    const { changeId } = await changed(db);
    const base = { ...changeOfPayeeChange(db, changeId), requestedAt: at(5).toISOString(), printed: [{ id: "AP-0009", at: at(0).toISOString(), digits: "4971215550199", addresses: "" }] };
    const bare = addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "master_data" }, "human", at(1));
    const found = addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "master_data", sourceRef: "the company register" }, "human", at(2));
    for (const [k, newSupplier, ok] of [[bare, false, false], [found, false, false], [bare, true, false], [found, true, true]] as const) {
      const open = () => openCallbackTask(db, { ...base, newSupplier }, "human", at(6), k.contact_id);
      if (ok) expect(open().contact.kind).toBe("phone"); else expect(open).toThrow(/is printed on AP-0009/);
    }
    // One on file before the bill came is the supplier's own, printed there or not.
    const own = known(db);
    expect(openCallbackTask(db, base, "human", at(6)).contact_id).toBe(own.contact_id);
  });
});

describe("what the person sees", () => {
  it("an e-mail address takes no yes, and an old yes by e-mail is said to count no longer", async () => {
    const db = openDb(":memory:");
    const { id } = await oldYes(db);
    expect(callbackQueue(db)).toMatchObject({ tasks: [], waiting: [{ by_email: true, contact: null }] });
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/fraudster/);
    const fresh = openDb(":memory:");
    const { changeId } = await changed(fresh);
    openCallbackTask(fresh, changeOfPayeeChange(fresh, changeId), "human", at(3), email(fresh).contact_id);
    const q = callbackQueue(fresh);
    expect(q.tasks[0]!.outcomes).toEqual(["NO_ANSWER", "DENIED_BY_SUPPLIER", "DETAILS_DIFFER", "CONTACT_UNREACHABLE"]);
    expect(q.waiting).toHaveLength(1);
  });
});

describe("the word on how the change was checked", () => {
  it.each(["I e-mailed them and they confirmed the new account", "Per mail bevestigd door de administratie", "They replied to my email: the new IBAN is right", "Bestätigt per E-Mail von der Buchhaltung"])("%j is not a check: call them", async (how) => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
    const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: INVOICE }, "treasury", T0);
    expect(() => recordVerification(db, c.change_id, { by: "max", how, actor: "human" }, T0)).toThrow(/call/i);
    recordVerification(db, c.change_id, { by: "max", how: "called the number on our 2025 contract after their e-mail; confirmed", actor: "human" }, T0);
  });
});
