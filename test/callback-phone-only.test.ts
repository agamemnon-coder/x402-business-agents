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
import { addFoundPhone, addSupplierContact, CALLBACK_KEY, callbackStatement, callbackTask, changeOfPayeeChange, changeToVerify, contactRefusal, ensureCallbackTables, openCallbackTask, recordCallbackOutcome, statementToSign, type CallbackOutcome, type ContactRow } from "../src/policy/callbackVerify.js";
import { addressesIn, documentDigits, printedMeta } from "../src/policy/printedContacts.js";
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

/** Emojis are two UTF-16 units each: an IBAN after them must still be the one that is blanked, not what follows it. */
const EMOJIS = "\u{1F600}".repeat(20);
const scanOf = (db: DB, o: { id: string; when: Date; says: string; vendor?: string }) => {
  db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, 'scan.pdf', 'application/pdf', 1, '/dev/null', 'upload', '{}', 0, ?)").run(`doc-${o.id}`, o.when.toISOString());
  db.prepare("INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, received_at, updated_at, period) VALUES (?, ?, 'invoice', 'test', ?, 'BTX-2026-31', '2026-12-01', '2026-12-20', 'EUR', '1850.00', '0.00', '1850.00', ?, 'PBNKDEFFXXX', ?, 'test', '6900', 'test', '', 'needs_review', '[]', ?, ?, '2026-12')")
    .run(o.id, `doc-${o.id}`, o.vendor ?? VENDOR, NEW.slice(-4), JSON.stringify({ vendor: o.vendor ?? VENDOR, iban: NEW, invoice_no: "BTX-2026-31" }), o.when.toISOString(), o.when.toISOString());
  db.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at, transcription) VALUES (?, ?, 1, '[]', '[]', 2, 'test', ?, ?)").run(o.id, `doc-${o.id}`, o.when.toISOString(), o.says);
};

describe("a number a bill prints is found whatever stands before it (the review of 22 Dec, 1)", () => {
  const TEXT = `${EMOJIS} New account ${NEW} call 030 5550 1234`;
  it("emojis before the IBAN hide no phone number of the page or the mail", () => {
    expect(documentDigits(TEXT)).toBe("03055501234");
    expect(printedMeta([TEXT])).toEqual({ printed_digits: "03055501234" });
    expect(addressesIn(`${EMOJIS} pay@thief.example`)).toEqual(["pay@thief.example"]);
  });

  it("nor from the person's own sentence about the call", async () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, extracted_json, status) VALUES (?, ?, '1850.00', 'EUR', '2026-12-10', ?, 'PBNKDEFFXXX', 'd', ?, 'BLOCKED')").run(INVOICE, VENDOR, ibanSha(NEW), JSON.stringify({ note: TEXT }));
    const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: INVOICE }, "treasury", T0);
    expect(() => recordVerification(db, c.change_id, { by: "max", how: "called 030 5550 1234, they confirmed the new account", actor: "human" }, T0)).toThrow(/ending 1234/);
    // And the other way: emojis in the sentence itself.
    expect(() => recordVerification(db, c.change_id, { by: "max", how: `${EMOJIS} ${NEW} is right, called 030 5550 1234`, actor: "human" }, T0)).toThrow(/ending 1234/);
  });

  it("nor from a number a person says they found themselves", () => {
    const db = openDb(":memory:");
    const change = { vendor: VENDOR, accountSha256: ibanSha(NEW), accountLast4: NEW.slice(-4), changeRef: "B-0001", requestedAt: at(2).toISOString(), source: null, arrivedWith: "", printed: [{ id: "AP-0009", at: at(0).toISOString(), digits: printedMeta([TEXT]).printed_digits!, addresses: "" }] };
    expect(() => addFoundPhone(db, change, { value: "030 5550 1234", where: "the company register" }, "human", at(3))).toThrow(/printed on AP-0009/);
  });

  it("a page of very many numbers says so, and does not claim the number is printed on it", () => {
    const db = openDb(":memory:");
    const long = (n: number) => printedMeta(["1234567890".repeat(n / 10)]).printed_digits!;
    const change = (digits: string) => ({ vendor: VENDOR, accountSha256: ibanSha(NEW), accountLast4: NEW.slice(-4), changeRef: "B-0001", requestedAt: at(2).toISOString(), source: null, arrivedWith: "", printed: [{ id: "AP-0009", at: at(0).toISOString(), digits, addresses: "" }] });
    expect(() => addFoundPhone(db, change(long(1_000_000)), { value: "+49 7121 555 0177", where: "the company register" }, "human", at(3))).toThrow(/AP-0009 holds more numbers than/);
    // A long price list is read whole.
    expect(addFoundPhone(db, change(long(60_000)), { value: "+49 7121 555 0177", where: "the company register" }, "human", at(3)).kind).toBe("phone");
  });
});

describe("a number that is out of service (the review of 22 Dec, 2 and 3)", () => {
  const FOUND = { value: "+49 7121 555 0177", where: "the company register" };
  const row = (db: DB) => callbackQueue(db).waiting[0]!;
  const change = (db: DB) => changeOfAccount(db, accountById(db, row(db).account_id)!);
  const call = (db: DB, k: ContactRow, outcome: CallbackOutcome, max: FakeAuthenticator, when: Date) => {
    const t = openCallbackTask(db, change(db), "human", new Date(when.getTime() - 1000), k.contact_id);
    recordCallbackOutcome(db, signedBy(db, t.task_id, k, outcome, max, when), "human", when);
    return t;
  };

  it("the known number: no other one before a signed call on it failed, and one after; the owners' record says why", async () => {
    const db = openDb(":memory:");
    const { ben } = await changed(db);
    const k = known(db);
    const id = pay(db, ben), max = testPasskey(db, "max", at(3));
    expect(() => addFoundPhone(db, change(db), FOUND, "human", at(3), "u_owner")).toThrow(/call that one/);
    call(db, k, "NO_ANSWER", max, at(4));
    db.prepare("DELETE FROM callback_tasks").run();
    expect(() => addFoundPhone(db, change(db), FOUND, "human", at(5), "u_owner")).toThrow(/call that one/);
    call(db, k, "CONTACT_UNREACHABLE", max, at(6));
    // The form is there again, with the number that could not be reached.
    expect(row(db)).toMatchObject({ contact: null, unreachable: [{ contact_id: k.contact_id }] });
    const f = addFoundPhone(db, change(db), FOUND, "human", at(7), "u_owner");
    expect(db.prepare("SELECT payload_json FROM audit_log WHERE event = 'callback.restarted'").get()).toMatchObject({ payload_json: expect.stringContaining(`"unreachable":"${k.contact_id}"`) as unknown });
    expect(row(db).contact!.contact_id).toBe(f.contact_id);
    expect(() => beginExecution(db, id, () => {}, at(8))).toThrow(/call-back/);
    call(db, f, "CONFIRMED_ON_KNOWN_CONTACT", max, at(9));
    beginExecution(db, id, () => {}, at(10));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("a record of it that does not verify opens no way", async () => {
    const db = openDb(":memory:");
    await changed(db);
    const k = known(db), max = testPasskey(db, "max", at(3));
    const t = call(db, k, "CONTACT_UNREACHABLE", max, at(4));
    db.prepare("UPDATE callback_tasks SET outcome_sha256 = ? WHERE task_id = ?").run("0".repeat(64), t.task_id);
    expect(() => addFoundPhone(db, change(db), FOUND, "human", at(5))).toThrow(/call that one/);
  });

  it("another account of the supplier, or a denial, opens none either", async () => {
    const db = openDb(":memory:");
    await changed(db);
    const k = known(db), max = testPasskey(db, "max", at(3));
    call(db, k, "CONTACT_UNREACHABLE", max, at(4));
    const other = { ...change(db), accountSha256: ibanSha(OLD), accountLast4: OLD.slice(-4) };
    expect(() => addFoundPhone(db, other, FOUND, "human", at(5))).toThrow(/call that one/);
    call(db, k, "DENIED_BY_SUPPLIER", max, at(6));
    expect(() => addFoundPhone(db, change(db), FOUND, "human", at(7))).toThrow(/not theirs/);
  });

  it("a wrong number a person found: the latest one is called, and one that could not be reached is passed over", async () => {
    const db = openDb(":memory:");
    await changed(db);
    const max = testPasskey(db, "max", at(3));
    const wrong = addFoundPhone(db, change(db), { ...FOUND, value: "+49 7121 555 0188" }, "human", at(3), "u_owner");
    expect(row(db).contact!.contact_id).toBe(wrong.contact_id);
    const right = addFoundPhone(db, change(db), FOUND, "human", at(4), "u_owner");
    expect(row(db).contact!.contact_id).toBe(right.contact_id);
    expect(openCallbackTask(db, change(db), "human", at(5)).contact_id).toBe(right.contact_id);
    db.prepare("DELETE FROM callback_tasks").run();
    call(db, right, "CONTACT_UNREACHABLE", max, at(6));
    expect(row(db).contact!.contact_id).toBe(wrong.contact_id);
    call(db, wrong, "CONTACT_UNREACHABLE", max, at(7));
    expect(row(db)).toMatchObject({ contact: null, no_contact: expect.stringMatching(/could not be reached/) as unknown });
    expect(() => openCallbackTask(db, change(db), "human", at(8))).toThrow(/could not be reached/);
    // The same number may still be tried again, named by the person.
    expect(openCallbackTask(db, change(db), "human", at(9), wrong.contact_id).contact_id).toBe(wrong.contact_id);
  });

  it("two numbers in the same millisecond are both kept, and a failed one leaves nothing behind", async () => {
    const db = openDb(":memory:");
    await changed(db);
    const c = change(db);
    addFoundPhone(db, c, FOUND, "human", at(3));
    addFoundPhone(db, c, { ...FOUND, value: "+49 7121 555 0166" }, "human", at(3));
    expect(db.prepare("SELECT COUNT(*) AS n FROM callback_restarts").get()).toEqual({ n: 2 });
    db.exec("CREATE TRIGGER no_more BEFORE INSERT ON callback_restarts BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    const before = db.prepare("SELECT COUNT(*) AS n FROM supplier_contacts").get();
    expect(() => addFoundPhone(db, c, { ...FOUND, value: "+49 7121 555 0155" }, "human", at(4))).toThrow(/disk full/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM supplier_contacts").get()).toEqual(before);
  });
});

describe("a scanned bill (the review of 22 Dec, 4)", () => {
  const SAYS = `Our bank details changed. Questions? Call ${KNOWN_PHONE}`;
  const changeFor = (source: string, newSupplier: boolean) => (db: DB) => changeToVerify(db, { vendor: VENDOR, accountSha256: ibanSha(NEW), accountLast4: NEW.slice(-4), changeRef: "B-0001", requestedAt: at(5).toISOString(), source, newSupplier });
  it.each([["a changed supplier", false], ["a new supplier", true]])("%s: a number on file before the scan came is the supplier's own; one put on file after it is not", async (_, newSupplier) => {
    const db = openDb(":memory:");
    ensureCallbackTables(db);
    const own = known(db);
    scanOf(db, { id: "AP-0031", when: at(0), says: SAYS });
    const change = changeFor("AP-0031", newSupplier);
    expect(openCallbackTask(db, change(db), "human", at(6)).contact_id).toBe(own.contact_id);
    const late = openDb(":memory:");
    ensureCallbackTables(late);
    scanOf(late, { id: "AP-0031", when: at(0), says: SAYS });
    const copied = addSupplierContact(late, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "master_data" }, "human", at(1));
    expect(() => openCallbackTask(late, change(late), "human", at(6), copied.contact_id)).toThrow(/printed on AP-0031/);
  });
});

describe("a new supplier's number that is on its own bill (the review of 22 Dec, 5)", () => {
  const PHONE = "+49 7121 555 0199";
  const change = (o: { newSupplier: boolean; digits?: string } = { newSupplier: true }) => ({ vendor: VENDOR, accountSha256: ibanSha(NEW), accountLast4: NEW.slice(-4), changeRef: "N-0001", requestedAt: at(2).toISOString(), source: "AP-0009", arrivedWith: "", newSupplier: o.newSupplier, printed: [{ id: "AP-0009", at: at(0).toISOString(), digits: o.digits ?? "4971215550199", addresses: "" }] });
  it.each(["the invoice", "on their bill", "their e-mail", "email footer", "op de factuur", "uit de mail erbij", "de nota", "de rekening die ze stuurden", "auf der Rechnung", "in der E-Mail", "sur la facture", "dans leur courriel", "their last invoice", "een eerdere factuur"])("found on %j: refused", (where) => {
    const db = openDb(":memory:");
    // An earlier bill is no place for a new supplier (there is none); for one on file before, it is.
    for (const newSupplier of where === "een eerdere factuur" ? [true] : [true, false]) expect(() => addFoundPhone(db, change({ newSupplier }), { value: PHONE, where, printed: true } as never, "human", at(3))).toThrow();
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'supplier_contacts'").get() ? db.prepare("SELECT COUNT(*) AS n FROM supplier_contacts").get() : { n: 0 }).toEqual({ n: 0 });
  });

  it("an earlier paid invoice may be named for a number this bill does not print; a mail never", () => {
    const db = openDb(":memory:");
    const c = change({ newSupplier: false, digits: "" });
    for (const where of ["the invoice", "a mail from last year", "the attached bill", "op de factuur"]) expect(() => addFoundPhone(db, c, { value: PHONE, where }, "human", at(3))).toThrow(/invoice or an e-mail/);
    expect(addFoundPhone(db, c, { value: PHONE, where: "an earlier paid invoice of 2024" }, "human", at(3)).source_ref).toBe("an earlier paid invoice of 2024");
    expect(addFoundPhone(db, c, { value: "+49 7121 555 0198", where: "een oude, betaalde factuur" }, "human", at(4)).kind).toBe("phone");
  });

  it("elsewhere: the person is told it is on the bill before it is taken, and the record says so", () => {
    const db = openDb(":memory:");
    const where = "the company register";
    let e: unknown;
    try { addFoundPhone(db, change(), { value: PHONE, where }, "human", at(3)); } catch (x) { e = x; }
    expect(e).toMatchObject({ code: "printed_on_bill", printed_on: "AP-0009" });
    const k = addFoundPhone(db, change(), { value: PHONE, where, printed: true } as never, "human", at(3), "u_owner");
    const row = (event: string) => db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").get(event);
    expect(row("callback.restarted")).toMatchObject({ payload_json: expect.stringContaining('"printed_on":"AP-0009"') as unknown });
    openCallbackTask(db, { ...change(), found: { askedAt: at(2).toISOString(), contacts: [k.contact_id] } }, "human", at(4), k.contact_id);
    expect(row("callback.opened")).toMatchObject({ payload_json: expect.stringContaining('"printed_on":"AP-0009"') as unknown });
  });
});

describe("a changed supplier's own number that is printed on the new bill too (the review of 22 Dec, must-fix 3)", () => {
  const WHERE = "an earlier paid invoice of 2024";
  const change = (db: DB) => changeOfAccount(db, accountById(db, callbackQueue(db).waiting[0]!.account_id)!);
  const person = (db: DB, k: FakeAuthenticator, id: string) => {
    db.exec("CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)");
    db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, ?)").run(k.credentialId, id);
  };
  /** The supplier's bill with the new account prints the number it always had; nobody put one on file before. */
  const stuck = async () => {
    const db = openDb(":memory:"), { ben } = await changed(db), id = pay(db, ben);
    scanOf(db, { id: "AP-0031", when: at(0), says: `Our bank details changed. Call ${KNOWN_PHONE}` });
    const max = testPasskey(db, "max", at(2));
    person(db, max, "u_owner");
    return { db, id, max };
  };
  const put = (db: DB, o: { where?: string; printed?: boolean } = { printed: true }) => addFoundPhone(db, change(db), { value: KNOWN_PHONE, where: o.where ?? WHERE, ...(o.printed ? { printed: true } : {}) }, "human", at(3), "u_owner");
  const audited = (db: DB, event: string) => JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq DESC LIMIT 1").get(event) as { payload_json: string }).payload_json) as Record<string, unknown>;

  it("is asked twice, never taken from this bill or a mail, and on record; in a firm of one the owner's own call then pays it", async () => {
    const { db, id, max } = await stuck();
    let e: unknown;
    try { put(db, {}); } catch (x) { e = x; }
    expect(e).toMatchObject({ code: "printed_on_bill", printed_on: "AP-0031" });
    for (const where of ["the invoice", "their new bill", "an old e-mail", "op de factuur"]) expect(() => put(db, { where, printed: true })).toThrow(/fraudster|printed on/);
    expect(callbackQueue(db).waiting[0]).toMatchObject({ contact: null });
    const k = put(db);
    expect(audited(db, "callback.restarted")).toMatchObject({ printed_on: "AP-0031", by: "u_owner" });
    expect(callbackQueue(db).waiting[0]!.contact).toMatchObject({ contact_id: k.contact_id, printed_on: "AP-0031" });
    expect(callbackQueue(db).waiting[0]!.contact!.other_person).toBeUndefined();
    const t = openCallbackTask(db, change(db), "human", at(4), undefined, "u_owner");
    expect(audited(db, "callback.opened")).toMatchObject({ printed_on: "AP-0031" });
    expect(() => beginExecution(db, id, () => {}, at(4))).toThrow(/call-back/);
    recordCallbackOutcome(db, signedBy(db, t.task_id, k, "CONFIRMED_ON_KNOWN_CONTACT", max), "human", at(5));
    // Someone who joins later takes nothing away from it.
    person(db, testPasskey(db, "olga", at(6)), "u_olga");
    beginExecution(db, id, () => {}, at(7));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("where someone else could call, the yes is never that of the person who put the number on file: not when it is recorded, not at the payment", async () => {
    const { db, id, max } = await stuck();
    const olga = testPasskey(db, "olga", at(2));
    person(db, olga, "u_olga");
    const k = put(db);
    expect(callbackQueue(db).waiting[0]!.contact).toMatchObject({ other_person: true });
    const t = openCallbackTask(db, change(db), "human", at(4), undefined, "u_owner");
    const own = signedBy(db, t.task_id, k, "CONFIRMED_ON_KNOWN_CONTACT", max);
    expect(() => recordCallbackOutcome(db, own, "human", at(5))).toThrow(/someone else/);
    expect(callbackTask(db, t.task_id).status).toBe("OPEN");
    // The same yes written into the record past Purser: the guard reads whose key it is.
    db.prepare("UPDATE callback_tasks SET status = 'CONFIRMED', outcome = 'CONFIRMED_ON_KNOWN_CONTACT', recorded_at = ?, outcome_sha256 = ?, credential_id = ?, person = 'max', assertion_sha256 = ?, assertion_json = ? WHERE task_id = ?")
      .run(own.recordedAt, callbackStatement(callbackTask(db, t.task_id), k, "CONFIRMED_ON_KNOWN_CONTACT", own.recordedAt).outcome_sha256, own.response.id, assertionSha256(own.response as never), JSON.stringify(own.response), t.task_id);
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/someone else/);
    db.prepare("UPDATE callback_tasks SET status = 'OPEN', outcome = NULL, recorded_at = NULL, outcome_sha256 = NULL, credential_id = NULL, person = NULL, assertion_sha256 = NULL, assertion_json = NULL WHERE task_id = ?").run(t.task_id);
    // The one who put it on file may still say it was no: that only holds.
    recordCallbackOutcome(db, signedBy(db, t.task_id, k, "CONFIRMED_ON_KNOWN_CONTACT", olga, at(8)), "human", at(8));
    beginExecution(db, id, () => {}, at(9));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("nor for a number no bill prints: the person who put it on file may say no, someone else says yes (24 Dec 2026)", async () => {
    const { db, id, max } = await stuck();
    person(db, testPasskey(db, "olga", at(2)), "u_olga");
    const k = addFoundPhone(db, change(db), { value: "+49 7121 555 0177", where: WHERE }, "human", at(3), "u_owner");
    const t = openCallbackTask(db, change(db), "human", at(4));
    expect(() => recordCallbackOutcome(db, signedBy(db, t.task_id, k, "CONFIRMED_ON_KNOWN_CONTACT", max), "human", at(5))).toThrow(/put on file by the same person/);
    expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/call-back/);
    recordCallbackOutcome(db, signedBy(db, t.task_id, k, "DENIED_BY_SUPPLIER", max, at(7)), "human", at(7));
    expect(callbackTask(db, t.task_id)).toMatchObject({ status: "FAILED", outcome: "DENIED_BY_SUPPLIER" });
  });

  it.each([["by a known owner", "u_owner"], ["from the runner's own command", undefined]] as const)("a number on file from before the change, put there %s", async (_what, by) => {
    const db = openDb(":memory:");
    const { ben, changeId } = await changed(db);
    const max = testPasskey(db, "max", at(1)), carla = testPasskey(db, "carla", at(1));
    person(db, max, "u_owner"); person(db, carla, "u_cfo");
    const k = addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract", sourceRef: "Rahmenvertrag 2025" }, "human", BEFORE, by);
    const id = pay(db, ben), t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "human", at(3));
    const own = signedBy(db, t.task_id, k, "CONFIRMED_ON_KNOWN_CONTACT", max);
    if (by) {
      expect(() => recordCallbackOutcome(db, own, "human", at(5))).toThrow(/someone else in the company calls it/);
      // Written into the record past Purser: the execution guard refuses it as well.
      const sha = callbackStatement(callbackTask(db, t.task_id), k, "CONFIRMED_ON_KNOWN_CONTACT", own.recordedAt).outcome_sha256;
      const write = db.prepare("UPDATE callback_tasks SET status = ?, outcome = ?, recorded_at = ?, outcome_sha256 = ?, credential_id = ?, person = ?, assertion_sha256 = ?, assertion_json = ? WHERE task_id = ?");
      write.run("CONFIRMED", own.outcome, own.recordedAt, sha, own.response.id, "max", assertionSha256(own.response as never), JSON.stringify(own.response), t.task_id);
      expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/someone else/);
      write.run("OPEN", null, null, null, null, null, null, null, t.task_id);
      recordCallbackOutcome(db, signedBy(db, t.task_id, k, "CONFIRMED_ON_KNOWN_CONTACT", carla, at(7)), "human", at(7));
    } else recordCallbackOutcome(db, own, "human", at(5));
    beginExecution(db, id, () => {}, at(8));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("a bill with more numbers than Purser can check is asked about in the same way", async () => {
    const { db } = await stuck();
    db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = 'doc-AP-0031'").run(JSON.stringify(printedMeta(["1234567890".repeat(100_000)])));
    const other = { value: "+49 7121 555 0177", where: "the company register" };
    expect(() => addFoundPhone(db, change(db), other, "human", at(3))).toThrow(/more numbers than Purser can check/);
    expect(addFoundPhone(db, change(db), { ...other, printed: true }, "human", at(3)).kind).toBe("phone");
    expect(callbackQueue(db).waiting[0]!.contact).toMatchObject({ value: other.value, printed_on: "AP-0031" });
  });
});

describe("the word 'phone' in a mail is no call (the review of 22 Dec, small 6)", () => {
  it.each(["confirmed by e-mail, the phone number in it matches", "per e-mail bevestigd, het telefoonnummer klopt", "per E-Mail bestätigt, die Telefonnummer stimmt", "confirmé par e-mail, le numéro de téléphone est bon"])("%j is refused", async (how) => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
    const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: INVOICE }, "treasury", T0);
    expect(() => recordVerification(db, c.change_id, { by: "max", how, actor: "human" }, T0)).toThrow(/call/i);
    recordVerification(db, c.change_id, { by: "max", how: "called the phone number in our 2025 contract after their e-mail; confirmed", actor: "human" }, T0);
  });
});

// 24 Dec 2026: a scan nobody could read, typed in by a person, printed the thief's number and Purser said nothing about it.
describe("a bill Purser could not read", () => {
  const world = (o: { read: "nothing" | "differs" | "transcribed" }) => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
    scanOf(db, { id: "AP-0031", when: at(0), says: "Invoice BTX-2026-31, total EUR 1,850.00" });
    if (o.read === "nothing") db.prepare("DELETE FROM ap_scan_readings").run();
    if (o.read === "differs") db.prepare("UPDATE ap_scan_readings SET agreed = 0, differ_json = '[\"total\"]'").run();
    const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: "AP-0031" }, "treasury", at(1));
    return { db, change: () => changeOfPayeeChange(db, c.change_id) };
  };
  const put = (w: ReturnType<typeof world>, printed?: true) => addFoundPhone(w.db, w.change(), { value: "+49 30 5550 1234", where: "their website", ...(printed ? { printed } : {}) }, "human", at(3), "u_owner");

  it("a number put on file may be on it: said as such, and the one who found it stays on record", () => {
    const w = world({ read: "nothing" });
    expect(() => put(w)).toThrow(/could not read AP-0031.*somewhere else/s);
    let said: unknown; try { put(w); } catch (e) { said = e; }
    expect(said).toMatchObject({ code: "printed_on_bill", printed_on: "AP-0031", how: "unread" });
    const c = put(w, true);
    expect(w.db.prepare("SELECT contact_id, finder FROM callback_restarts").all()).toEqual([{ contact_id: c.contact_id, finder: "u_owner" }]);
    // One put on file after the bill came, without that question, is not a number to call.
    const other = addSupplierContact(w.db, { vendor: VENDOR, kind: "phone", value: "+49 30 7777 0000", source: "master_data", sourceRef: "a call" }, "human", at(4));
    expect(contactRefusal(w.db.prepare("SELECT * FROM supplier_contacts WHERE contact_id = ?").get(other.contact_id) as never, { ...w.change(), requestedAt: at(9).toISOString(), found: undefined } as never)).toMatch(/could not read AP-0031/);
  });

  it.each(["differs", "transcribed"] as const)("a scan that was read (%s) asks nothing for a number it does not print", (read) => {
    expect(() => put(world({ read }))).not.toThrow();
  });
});
