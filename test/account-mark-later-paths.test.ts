// What came in beside the marks (24 and 25 December 2026) on a converted ledger (src/db/accountConvert.ts): the account shown
// beside the terms, the payee read at Airwallex before a payment, an account that changed before the signature, an account
// another supplier denied, the note of a call about a bill, and a file that was thrown away. Each answers as on a plain
// ledger, and none says "nothing against it" while the company's key is away.
import { describe, expect, it } from "vitest";
import { thrownFileLike } from "../src/ap/billFamily.js";
import { fraudFacts } from "../src/ap/fraudFacts.js";
import { apInvoice } from "../src/ap/store.js";
import type { PayeeRead } from "../src/airwallex/port.js";
import { DocUnopenable } from "../src/db/ledgerSeal.js";
import { openDb, type DB } from "../src/db/open.js";
import { payeeOnFile } from "../src/engine/payeeOnFile.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { sameBill } from "../src/lib/invoiceKey.js";
import { fileStopped } from "../src/payouts/ownBank.js";
import { accountDiffers } from "../src/policy/accountOnFile.js";
import { accountDenied, ensureBillCallTable } from "../src/policy/billCall.js";
import { deniedByAnother, ensureCallbackTables } from "../src/policy/callbackVerify.js";
import { billOf } from "../src/policy/conversions.js";
import { fourEyes, payeeTotals } from "../src/policy/fourEyes.js";
import { payeeAtBankRefusal } from "../src/policy/payeeAtBank.js";
import { bankFileCompany, filedBankPayout, STRANGER_IBAN, SUPPLIER_IBAN } from "./support/bankFileLedger.js";
import { marked } from "./support/markedLedger.js";

const NOW = new Date("2026-12-02T10:00:00Z"), NAME = "Bergtex Textil GmbH", OTHER = "NL91ABNA0417164300";
const TERMS = { kind: "invoice_payment", beneficiary_id: "ben-bf-1", beneficiary_name: NAME, iban_last4: "3000", iban_sha256: ibanSha(SUPPLIER_IBAN), amount: "1.00", currency: "EUR" };
const company = async () => { const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW); return { db, phone }; };
const filed = (db: DB, terms: object) => {
  db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-0001', 'invoice_payment', ?, ?, 'treasury', 'PENDING_APPROVAL', '2027-01-01T00:00:00Z', ?)").run(JSON.stringify(terms), "a".repeat(64), NOW.toISOString());
  return "P-0001";
};
const bill = (db: DB, iban: string, vendor = "Kustwerk B.V.") => {
  const reading = { vendor, invoice_no: "K-1", currency: "EUR", total: "10.00", iban };
  db.prepare("INSERT INTO ap_documents (sha256, path, filename, mime, bytes, source, text_chars, received_at) VALUES ('d1', 'x', 'x.pdf', 'application/pdf', 1, 'upload', 1, ?)").run(NOW.toISOString());
  db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, received_at, updated_at)
    VALUES ('AP-0001', 'd1', 'invoice', 'rules', ?, 'K-1', '2026-12-01', '2026-12-31', 'EUR', '', '', '10.00', ?, '', ?, 'parser', '4000', 'r', 'c', 'needs_review', '[]', ?, ?)`).run(vendor, iban.slice(-4), JSON.stringify(reading), NOW.toISOString(), NOW.toISOString());
};

describe("later paths on a converted ledger", () => {
  it("the whole account on file is shown beside the terms, never another one, and none while the key is away", async () => {
    const { db } = await company(), key = marked(db);
    expect(payeeOnFile(db, TERMS)).toEqual([{ state: "match", account: SUPPLIER_IBAN }]);
    expect(payeeOnFile(db, { ...TERMS, iban_sha256: ibanSha("DE02120300000000203000") })).toEqual([{ state: "differs" }]);
    key.away();
    expect(payeeOnFile(db, TERMS)).toEqual([{ state: "none" }]);
  });

  it("the payee at Airwallex is compared: the same one goes on, another one and an unread file stop the payment", async () => {
    const { db } = await company(), key = marked(db);
    const paid = { proposal_id: "P-0001", beneficiary_id: "ben-bf-1", transfer_request_id: "r-1" };
    const rail = (iban: string) => ({ readPayee: async (id: string): Promise<PayeeRead> => ({ id, iban, accountNumber: null, bic: "COBADEFFXXX", country: "DE", currency: "EUR", methods: ["LOCAL"], routingType: null, routingValue: null }) as PayeeRead });
    expect(await payeeAtBankRefusal(db, rail(SUPPLIER_IBAN), paid)).toBeNull();
    expect(await payeeAtBankRefusal(db, rail(STRANGER_IBAN), paid)).toMatch(/not the one on file any more: the account/);
    key.away();
    expect(await payeeAtBankRefusal(db, rail(SUPPLIER_IBAN), paid)).toMatch(/cannot be read now; nothing is sent/);
  });

  it("an account that changed since the terms were made is said before the signature, the same one is not", async () => {
    const { db } = await company(), id = filed(db, TERMS), key = marked(db);
    expect(accountDiffers(db, id)).toBeNull();
    // Another account that ends the same: only the fingerprint tells them apart, and with the key away nothing does.
    db.prepare("UPDATE proposals SET terms_json = ?").run(JSON.stringify({ ...TERMS, iban_sha256: ibanSha("DE02120300000000203000") }));
    expect(accountDiffers(db, id)).toMatch(/is not the account on file now/);
    key.away();
    expect(accountDiffers(db, id)).toBeNull();
    db.prepare("UPDATE proposals SET terms_json = ?").run(JSON.stringify({ ...TERMS, iban_last4: "4300", iban_sha256: ibanSha(OTHER) }));
    expect(accountDiffers(db, id)).toMatch(/ending 4300/);
  });

  it("the earlier payments to a payee that make a payment need two people are counted, with the key away too", async () => {
    const { db } = await company(), key = marked(db);
    const file = { kind: "bank_file_payment", invoice_no: "B-1", vendor: NAME, amount: "900.00", currency: "EUR", creditor: { name: NAME, iban_last4: "3000", iban_sha256: ibanSha(SUPPLIER_IBAN), bic: "", beneficiary_id: "ben-bf-1" } };
    db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-0900', 'bank_file_payment', ?, ?, 'treasury', 'EXECUTED', '2027-01-01T00:00:00Z', ?)").run(JSON.stringify(file), "b".repeat(64), NOW.toISOString());
    db.prepare("INSERT INTO approvals (proposal_id, decision, approver, method, typed_prefix, approved_sha256, created_at) VALUES ('P-0900', 'APPROVED', 'one person', 'passkey', '', ?, ?)").run("b".repeat(64), NOW.toISOString());
    const next = (terms: object) => ({ kind: (terms as { kind: string }).kind, terms_json: JSON.stringify({ ...terms, proposal_id: "P-0901" }) });
    const paid = next({ ...TERMS, invoice_no: "B-2", vendor: NAME, amount: "800.00", iban_sha256: undefined }), again = next({ ...file, invoice_no: "B-2", amount: "800.00" });
    // The same account under another name: only the account says that it is one payee.
    const renamed = next({ ...file, invoice_no: "B-3", vendor: "Kustwerk B.V.", amount: "800.00", creditor: { ...file.creditor, name: "Kustwerk B.V.", beneficiary_id: "ben-other" } });
    for (const p of [paid, again, renamed]) expect(payeeTotals(db, p, NOW, () => false)[0]!.earlier, p.kind).toHaveLength(1);
    key.away();
    for (const p of [paid, again, renamed]) expect(payeeTotals(db, p, NOW, () => false)[0]!.earlier, p.kind).toHaveLength(1);
    expect(fourEyes(db, paid, () => "1000.00", NOW)).toBe(true);
  });

  it("an account another supplier denied is still found, and asked for without the key it throws", async () => {
    const { db } = await company();
    ensureCallbackTables(db);
    db.prepare("INSERT INTO supplier_contacts (contact_id, vendor, kind, value, value_norm, source, added_by, added_at, status) VALUES ('K-0001', ?, 'phone', '+31113555001', '+31113555001', 'master_data', 'human', ?, 'ACTIVE')").run(NAME, NOW.toISOString());
    db.prepare("INSERT INTO callback_tasks (task_id, vendor, account_sha256, account_last4, change_ref, requested_at, contact_id, opened_by, opened_at, status, outcome, recorded_at) VALUES ('CB-1', ?, ?, '4300', 'x', ?, 'K-0001', 'human', ?, 'FAILED', 'DENIED_BY_SUPPLIER', ?)").run(NAME, ibanSha(OTHER), NOW.toISOString(), NOW.toISOString(), NOW.toISOString());
    const key = marked(db), reading = { vendor: "Kustwerk B.V.", invoice_no: "K-1", currency: "EUR" } as never;
    expect(deniedByAnother(db, "Kustwerk B.V.", ibanSha(OTHER))?.task_id).toBe("CB-1");
    expect(deniedByAnother(db, NAME, ibanSha(OTHER))).toBeNull();
    expect(fraudFacts(db, reading, ibanSha(OTHER), null).denials).toEqual([{ task: "CB-1", supplier: NAME }]);
    expect(fraudFacts(db, reading, ibanSha(SUPPLIER_IBAN), null).denials).toEqual([]);
    key.away();
    expect(() => deniedByAnother(db, "Kustwerk B.V.", ibanSha(OTHER))).toThrow(DocUnopenable);
  });

  it("a note that an account is not a supplier's is found by its mark, and a new one is never kept as a plain hash", async () => {
    const { db } = await company();
    ensureBillCallTable(db); bill(db, OTHER);
    const add = (id: string, sha: string) => db.prepare("INSERT INTO bill_calls (note_id, tenant_id, invoice_id, doc_sha256, vendor, account_sha256, account_last4, contact_id, outcome, recorded_at, credential_id, statement_sha256, assertion_sha256, signed_sha256, assertion_json) VALUES (?, 't', 'AP-0009', 'd', ?, ?, '4300', 'K-0001', 'NOT_THEIRS', ?, 'cred', 's', ?, ?, '{}')").run(id, NAME, sha, NOW.toISOString(), id, id);
    add("BC-0001", ibanSha(OTHER));
    marked(db);
    expect((db.prepare("SELECT account_sha256 AS a FROM bill_calls").get() as { a: string }).a).toMatch(/^k1\./);
    expect(accountDenied(db, apInvoice(db, "AP-0001")!)?.note_id).toBe("BC-0001");
    expect(() => add("BC-0002", ibanSha(OTHER))).toThrow(/kept in this ledger as its mark only/);
  });

  it("a thrown-away file of the same amount to the same account is told; with the key away every one of the amount is", async () => {
    const { db, phone } = await company(), f = await filedBankPayout(db, phone, NOW), key = marked(db);
    db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = 'file_thrown_away'").run();
    const inv = { currency: "EUR", total: "1850.00" };
    expect(thrownFileLike(db, { ...inv, iban: SUPPLIER_IBAN })?.proposal_id).toBe(f.proposalId);
    expect(thrownFileLike(db, { ...inv, iban: OTHER })).toBeNull();
    expect(thrownFileLike(db, { ...inv, iban: null })).toBeNull();
    expect(thrownFileLike(db, { ...inv, iban: undefined })?.proposal_id).toBe(f.proposalId);
    expect(fileStopped(db, f.proposalId)).toBeNull();
    key.away();
    expect(() => fileStopped(db, f.proposalId)).toThrow(DocUnopenable);
  });

  it("two suppliers' bills with one number stay two bills, and one supplier's under two names stays one", async () => {
    const { db } = await company();
    marked(db);
    const mine = billOf(db, { invoice_no: "BTX-2026-12", vendor: "Kustwerk B.V." }, ibanSha(OTHER)), theirs = billOf(db, { invoice_no: "BTX-2026-12" });
    expect(sameBill(mine, theirs)).toBe(false);
    expect(sameBill(billOf(db, { invoice_no: "BTX-2026-12", vendor: "Bergtex Holding" }, ibanSha(SUPPLIER_IBAN)), theirs)).toBe(true);
  });
});
