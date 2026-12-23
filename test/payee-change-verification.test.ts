// The person's verification of a bank-detail change, and a supplier's denial (round 7, docs/security/fraud-defense.md
// "7. The verification step and a supplier's denial"; src/policy/changeVerification.ts, used by
// src/policy/payeeChange.ts and src/ap/vendors.ts). Refusals first: a verification that names the number or address
// the fraudulent invoice printed (in any spacing or case) is refused and audited, and nothing is recorded; a supplier's
// denial on its known contact stops the change at its proposal, and at its execution after the CFO signed it, with
// nothing added at Airwallex and the old account still the supplier's, with the call-back policy off. Then what passes:
// a number from the company's own records, the confirmed IBAN, a date; and a change with no denial runs as before.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { addSupplierContact, changeOfPayeeChange, openCallbackTask, recordCallbackOutcome, statementToSign, type CallbackOutcome } from "../src/policy/callbackVerify.js";
import { sentenceRuns, verificationRefusal } from "../src/policy/changeVerification.js";
import { addressesIn, documentDigits } from "../src/policy/printedContacts.js";
import { checkThenProposePayeeChange, executePayeeChange, recordVerification, requestPayeeChange } from "../src/policy/payeeChange.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { standInBank } from "./support/standInBank.js";
import { approveSigned, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";

const T0 = new Date("2026-12-21T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const BEFORE = new Date("2026-11-01T09:00:00Z");
const OLD = "DE89370400440532013000";
const NEW = "DE02100100100006820101";
const VENDOR = "Bergtex Textil GmbH";
const INVOICE = "BTX-2026-12";
/** What the fraudulent invoice printed "for questions about our new bank details". */
const INVOICE_PHONE = "+49 30 5550 1234";
const INVOICE_MAIL = "accounts@bergtex-payments.example";
const KNOWN_PHONE = "+49 7121 555 0199";
const GOOD_HOW = `called Bergtex on ${KNOWN_PHONE} from our 2025 framework contract on 2026-12-21; they confirmed ${NEW.replace(/(.{4})/g, "$1 ").trim()}`;
let counter = 0;

/** A supplier whose invoice asks for new bank details and prints its own phone number and address. */
function requested(db: DB): string {
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, extracted_json, status) VALUES (?, ?, '1850.00', 'EUR', '2026-12-30', ?, 'PBNKDEFFXXX', 'd', ?, 'BLOCKED')")
    .run(INVOICE, VENDOR, ibanSha(NEW), JSON.stringify({ note: `Our bank details changed to ${NEW}, invoice date 2026-12-21. Questions? Call ${INVOICE_PHONE.replace(/ /g, "")} or write to ${INVOICE_MAIL}` }));
  return requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: INVOICE }, "treasury", T0).change_id;
}
const changeRow = (db: DB, id: string) => db.prepare("SELECT status, verification_json FROM payee_changes WHERE change_id = ?").get(id) as { status: string; verification_json: string | null };

/** The supplier, called on its known number, says the new account is not its own, signed with a person's passkey. */
function deny(db: DB, changeId: string, now: Date, outcome: CallbackOutcome = "DENIED_BY_SUPPLIER"): void {
  addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract", sourceRef: "Rahmenvertrag 2025" }, "human", BEFORE);
  const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", now);
  const auth: FakeAuthenticator = testPasskey(db, "max", now);
  const s = statementToSign(db, t.task_id, outcome, now);
  recordCallbackOutcome(db, { taskId: t.task_id, outcome, recordedAt: now.toISOString(), response: auth.sign({ challenge: s.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter }) }, "human", now);
}

describe("the person's verification of a bank-detail change", () => {
  it("is refused when it names the number the invoice printed, in another spacing; nothing is recorded and the refusal is audited", () => {
    const db = openDb(":memory:");
    const id = requested(db);
    expect(() => recordVerification(db, id, { by: "max", how: `called the number on the invoice, ${INVOICE_PHONE}, they confirmed`, actor: "human" }, at(1)))
      .toThrow(`the number ending 1234 in your verification appears in the document the change came with (${INVOICE}): a number or address from the same invoice or email may be the fraudster's. Call the supplier on a contact from your own records (a contract, the onboarding call), then record that; nothing was recorded`);
    expect(() => recordVerification(db, id, { by: "max", how: "phoned (030) 5550-1234 and spoke to their accounts team", actor: "human" }, at(1))).toThrow(/the number ending 1234 in your verification appears/);
    expect(changeRow(db, id)).toEqual({ status: "REQUESTED", verification_json: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payee.change_verification_refused'").get()).toEqual({ n: 2 });
  });

  it("is refused when the number follows an IBAN, or is written after letters that look like a country code (no IBAN swallows it)", () => {
    const db = openDb(":memory:");
    const id = requested(db);
    for (const how of [`confirmed DE02 1001 0010 0006 8201 01 on 030 5550 1234 with their accounts team`, `rang Ph49 30 5550 1234 and they confirmed the account`, `confirmed DE0210010010000682010130 5550 1234`]) {
      expect(() => recordVerification(db, id, { by: "max", how, actor: "human" }, at(1)), how).toThrow(/the number ending 1234 in your verification appears in the document/);
    }
    expect(changeRow(db, id).status).toBe("REQUESTED");
  });

  it("is refused when the document's number follows its IBAN, as an invoice prints it", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, extracted_json, status) VALUES ('BTX-2026-13', ?, '1850.00', 'EUR', '2026-12-30', ?, 'PBNKDEFFXXX', 'd2', ?, 'BLOCKED')")
      .run(VENDOR, ibanSha(NEW), JSON.stringify({ footer: "IBAN DE89 3704 0044 0532 0130 00 Tel 030 1234 5678" }));
    const id = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: "BTX-2026-13" }, "treasury", T0).change_id;
    expect(() => recordVerification(db, id, { by: "max", how: "called them on +49 30 1234 5678, they confirmed the new account", actor: "human" }, at(1))).toThrow(/the number ending 5678 in your verification appears in the document the change came with \(BTX-2026-13\)/);
  });

  it("is refused when it names the address the invoice gave, in any case", () => {
    const db = openDb(":memory:");
    const id = requested(db);
    expect(() => recordVerification(db, id, { by: "max", how: `wrote to Accounts@Bergtex-Payments.example and got a confirmation`, actor: "human" }, at(1))).toThrow(/^the address in your verification appears in the document the change came with/);
  });

  it("stands with a number from the company's own records, the confirmed IBAN and a date written in it", () => {
    const db = openDb(":memory:");
    const id = requested(db);
    expect(recordVerification(db, id, { by: "max", how: GOOD_HOW, actor: "human" }, at(1)).status).toBe("VERIFIED");
  });

  it("reads digit runs and addresses out of a sentence; with no document, nothing is refused", () => {
    expect(documentDigits("Tel ０３０ １２３４５６７８, Fax 030\u20131234 | 5679")).toEqual("0301234567803012345679");
    expect(sentenceRuns("Called 030\u20131234 | 5678, then 0711 on 04.12.2026").map((r) => [r.before, r.text.replace(/\D/g, "")])).toEqual([["Called", "03012345678"], ["then", "0711"], ["on", "04122026"]]);
    expect(addressesIn("mail Ok@X.example")).toEqual(["ok@x.example"]);
    const db = openDb(":memory:");
    expect(verificationRefusal(db, `called ${INVOICE_PHONE}`, { source: null, vendor: VENDOR, requestedAt: T0.toISOString() })).toBeNull();
  });
});

/** A change whose document prints "Tel 030 12345678" (in full-width digits too) at the end of a long text. */
function printed(db: DB, phone = "030 12345678", source = "BTX-2026-14"): string {
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, extracted_json, status) VALUES (?, ?, '1850.00', 'EUR', '2026-12-30', ?, 'PBNKDEFFXXX', 'd3', ?, 'BLOCKED')")
    .run(source, VENDOR, ibanSha(NEW), JSON.stringify({ terms: "x".repeat(3000), footer: `IBAN ${NEW} Tel ${phone}` }));
  return requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source }, "treasury", T0).change_id;
}

describe("the number beside a date, a time or another number (second review, B1)", () => {
  const refusedOn = (phone: string, how: string) => {
    const db = openDb(":memory:");
    const id = printed(db, phone);
    expect(() => recordVerification(db, id, { by: "max", how, actor: "human" }, at(1)), how).toThrow(/the number ending 5678 in your verification appears in the document the change came with \(BTX-2026-14\)/);
    expect(changeRow(db, id).status).toBe("REQUESTED");
  };

  it("is refused with a date after it, a date before it, a time in brackets, or another number beside it", () => {
    refusedOn("030 12345678", "Called 030 12345678 04.12.2026, they confirmed");
    refusedOn("030 12345678", "On 04.12.2026 030 12345678 confirmed the new account");
    refusedOn("030 12345678", "Called 030 12345678 (10:15), they confirmed");
    refusedOn("030 12345678", "tried 0711 2345670 030 12345678 and they confirmed");
  });

  it("is refused when the document prints it in full-width digits, and when the sentence is long", () => {
    refusedOn("０３０ １２３４５６７８", "Called 030 12345678, they confirmed");
    refusedOn("030 12345678", `${"We checked the contract and the order history carefully. ".repeat(50)}Then called 030 12345678 and they confirmed`);
  });

  it("stands with a date or time alone, and a number the document does not print", () => {
    const db = openDb(":memory:");
    const id = printed(db);
    expect(recordVerification(db, id, { by: "max", how: "Called +49 7121 555 0199 on 04.12.2026 at 10:15, from our 2025 framework contract; confirmed", actor: "human" }, at(1)).status).toBe("VERIFIED");
  });
});

describe("numbers in pairs and separators a fraudster chooses (third review, F1)", () => {
  const refusedOn = (phone: string, how: string, ending: string) => {
    const db = openDb(":memory:");
    const id = printed(db, phone);
    expect(() => recordVerification(db, id, { by: "max", how, actor: "human" }, at(1)), `${phone} / ${how}`).toThrow(new RegExp(`the number ending ${ending} in your verification appears`));
  };

  it("is refused when the number is written in pairs that look like a date", () => {
    refusedOn("01 23 45 67 89", "Called 01.23.45.67.89, they confirmed", "6789");
    refusedOn("06 12 34 56 78", "Called 06-12-34-56-78, they confirmed", "5678");
    refusedOn("06 12 34 56", "Called 06.12.34.56 and they confirmed", "3456");
  });

  it("is refused whatever separator the document prints: an en dash, a typographic hyphen, a bar, a line break", () => {
    refusedOn("030 1234\u20135678", "Called 030 12345678, they confirmed", "5678");
    refusedOn("030 1234\u20105678", "Called 030 12345678, they confirmed", "5678");
    refusedOn("030 | 1234 | 5678", "Called 030 12345678, they confirmed", "5678");
    refusedOn("030\n1234\n5678", "Called 030 12345678, they confirmed", "5678");
  });

  it("is refused whatever separator the sentence uses between the parts", () => {
    refusedOn("030 12345678", "Called 030\u20131234\u20135678, they confirmed", "5678");
    refusedOn("030 12345678", "Called 030 / 1234 | 5678; they confirmed", "5678");
  });
});

describe("the invoice's own number, VAT number and account number (third review, F7)", () => {
  /** A change whose document's reading names its invoice number, VAT number and account number. */
  function own(db: DB, invoiceNo = "2026-00123"): string {
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, extracted_json, status) VALUES (?, ?, '1850.00', 'EUR', '2026-12-30', ?, 'PBNKDEFFXXX', 'd4', ?, 'BLOCKED')")
      .run(invoiceNo, VENDOR, ibanSha(NEW), JSON.stringify({ invoice_no: invoiceNo, vat_id: "DE123456789", account_number: "0532013000", footer: "Tel 030 12345678" }));
    return requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: invoiceNo }, "treasury", T0).change_id;
  }

  it("stands when the sentence names the invoice, its VAT number or its account number beside a known number", () => {
    const db = openDb(":memory:");
    const id = own(db);
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract" }, "human", BEFORE);
    expect(recordVerification(db, id, { by: "max", how: `About invoice 2026-00123 (VAT DE123456789, account 0532013000): called +49 7121 555 0199 from our contract; confirmed`, actor: "human" }, at(1)).status).toBe("VERIFIED");
  });

  it("is still refused for the document's phone number, also when the invoice number is that number and it is not written as one", () => {
    const db = openDb(":memory:");
    const id = own(db);
    expect(() => recordVerification(db, id, { by: "max", how: "About invoice 2026-00123: called 030 12345678, they confirmed", actor: "human" }, at(1))).toThrow(/the number ending 5678/);
    const trick = openDb(":memory:");
    const t = own(trick, "03012345678");
    expect(() => recordVerification(trick, t, { by: "max", how: "Called 030 12345678, they confirmed", actor: "human" }, at(1))).toThrow(/the number ending 5678/);
  });
});

describe("the supplier's own number, printed on its genuine invoice too (second review, B5)", () => {
  it("stands when it is in the master data from before the change and not taken from this document", () => {
    const db = openDb(":memory:");
    const id = printed(db, KNOWN_PHONE);
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract", sourceRef: "Rahmenvertrag 2025" }, "human", BEFORE);
    expect(recordVerification(db, id, { by: "max", how: `Called ${KNOWN_PHONE} (our contract), they confirmed`, actor: "human" }, at(1)).status).toBe("VERIFIED");
  });

  it("is refused when the contact was added after the change was requested, or was taken from this document", () => {
    const late = openDb(":memory:");
    const a = printed(late, KNOWN_PHONE);
    addSupplierContact(late, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "master_data" }, "human", at(0.5));
    expect(() => recordVerification(late, a, { by: "max", how: `Called ${KNOWN_PHONE}, they confirmed`, actor: "human" }, at(1))).toThrow(/the number ending 0199 in your verification appears/);
    const taken = openDb(":memory:");
    const b = printed(taken, KNOWN_PHONE);
    addSupplierContact(taken, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "master_data", sourceRef: "BTX-2026-14" }, "human", BEFORE);
    expect(() => recordVerification(taken, b, { by: "max", how: `Called ${KNOWN_PHONE}, they confirmed`, actor: "human" }, at(1))).toThrow(/the number ending 0199 in your verification appears/);
  });

  it("a known number does not hide an unknown one beside it", () => {
    const db = openDb(":memory:");
    printed(db, "030 12345678");
    const id = (db.prepare("SELECT change_id FROM payee_changes").get() as { change_id: string }).change_id;
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract" }, "human", BEFORE);
    expect(() => recordVerification(db, id, { by: "max", how: `Called ${KNOWN_PHONE} 030 12345678, they confirmed`, actor: "human" }, at(1))).toThrow(/the number ending 5678/);
  });
});

describe("a supplier's denial on its known contact", () => {
  it("stops the change at its proposal, with the call-back policy off", async () => {
    const db = openDb(":memory:");
    const id = requested(db);
    recordVerification(db, id, { by: "max", how: GOOD_HOW, actor: "human" }, at(1));
    deny(db, id, at(2));
    await expect(checkThenProposePayeeChange(db, standInBank(), id, "treasury", at(3))).rejects.toThrow(`${VENDOR} answered DENIED_BY_SUPPLIER on its known contact (CB-0001) for the account …0101: the change is not the supplier's; nothing is proposed or changed`);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'payee_change'").get()).toEqual({ n: 0 });
  });

  it("stops it at execution when recorded after the CFO signed: nothing is added at Airwallex and the old account stays the supplier's", async () => {
    const db = openDb(":memory:");
    const id = requested(db);
    recordVerification(db, id, { by: "max", how: GOOD_HOW, actor: "human" }, at(1));
    const p = await checkThenProposePayeeChange(db, standInBank(), id, "treasury", at(1));
    approveSigned(db, p.proposal_id, at(1));
    deny(db, id, at(2), "DETAILS_DIFFER");
    const awx = new FakeAirwallex();
    await expect(executePayeeChange(db, awx, p.proposal_id, at(3))).rejects.toThrow(/answered DETAILS_DIFFER on its known contact \(CB-0001\) for the account …0101/);
    expect(awx.beneficiaries.filter((b) => b.iban === NEW)).toEqual([]);
    expect(db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = ? AND status = 'ACTIVE'").get(VENDOR)).toEqual({ beneficiary_id: "ben_old" });
    expect((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.proposal_id) as { status: string }).status).toBe("APPROVED");
  });

  it("with no denial, the change runs as before", async () => {
    const db = openDb(":memory:");
    const id = requested(db);
    recordVerification(db, id, { by: "max", how: GOOD_HOW, actor: "human" }, at(1));
    const p = await checkThenProposePayeeChange(db, standInBank(), id, "treasury", at(1));
    approveSigned(db, p.proposal_id, at(1));
    await executePayeeChange(db, new FakeAirwallex(), p.proposal_id, at(2));
    expect(db.prepare("SELECT iban_last4 FROM beneficiaries WHERE name = ? AND status = 'ACTIVE'").get(VENDOR)).toEqual({ iban_last4: "0101" });
  });
});
