// The whole account number on file, said beside the terms a person signs (src/engine/payeeOnFile.ts, 24 Dec 2026). The
// signed terms hold its last four only, and the ledger's supplier row its last four and hash: the number itself comes
// from where the ledger holds it whole, and only when it hashes to the account on file. Refused: an account on file that
// is not the signed one, a number that is not proven, and a caller who may not sign. Test IBANs, no network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { payeeOnFile } from "../src/engine/payeeOnFile.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { accountKey, maskAccount, type BankDetails } from "../src/payouts/routes.js";
import { addPerson, listedSession, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const IBAN = "DE89370400440532013000", OTHER = "NL91ABNA0417164300", NAME = "Bergtex Textil GmbH";
const TERMS = { kind: "invoice_payment", beneficiary_id: "ben-1", beneficiary_name: NAME, iban_last4: "3000", amount: "1.00", currency: "EUR" };
const put = (db: DB, id: string, iban: string, status = "ACTIVE", name = NAME) =>
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, status) VALUES (?, ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT', ?)").run(id, name, iban.slice(-4), ibanSha(iban), status);
const read = (db: DB, iban: string, hashed = iban, no = "INV-1") =>
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, extracted_json, status) VALUES (?, ?, '1.00', 'EUR', '2026-12-31', ?, 'COBADEFFXXX', ?, ?, 'PAID')").run(no, NAME, ibanSha(hashed), "a".repeat(64), JSON.stringify({ iban }));

describe("the account on file for the payee of the terms", () => {
  it("is given whole when it hashes to the account on file and ends as the signed terms say", () => {
    const db = openDb(":memory:"); put(db, "ben-1", IBAN); read(db, "DE89 3704 0044 0532 0130 00", IBAN);
    expect(payeeOnFile(db, TERMS)).toEqual([{ state: "match", account: IBAN }]);
  });
  it("refuses an account on file that ends in other digits, and gives no number of it", () => {
    const db = openDb(":memory:"); put(db, "ben-1", OTHER); read(db, OTHER);
    expect(payeeOnFile(db, TERMS)).toEqual([{ state: "differs" }]);
  });
  it("refuses when the supplier's account was replaced after the terms were made, even by one that ends the same", () => {
    const db = openDb(":memory:"); put(db, "ben-1", IBAN, "REPLACED"); put(db, "ben-2", "DE02120300000000203000"); read(db, IBAN);
    expect(payeeOnFile(db, TERMS)).toEqual([{ state: "differs" }]);
  });
  it("says there is none for a supplier that is not on file, or whose whole number is held nowhere", () => {
    const db = openDb(":memory:"); expect(payeeOnFile(db, TERMS)).toEqual([{ state: "none" }]);
    put(db, "ben-1", IBAN); expect(payeeOnFile(db, TERMS)).toEqual([{ state: "none" }]);
  });
  it("never gives a number that does not hash to the account on file, though it ends the same", () => {
    const db = openDb(":memory:"); put(db, "ben-1", IBAN); read(db, "DE02120300000000203000", IBAN);
    expect(payeeOnFile(db, TERMS)).toEqual([{ state: "none" }]);
  });
  it("a new supplier's own request, once applied and not before", () => {
    const db = openDb(":memory:"); put(db, "ben-1", IBAN);
    db.prepare("INSERT INTO payee_adds (add_id, vendor, iban, bic, requested_by, status, created_at) VALUES ('A-1', ?, ?, 'COBADEFFXXX', 'human', 'PROPOSED', '2026-12-24')").run(NAME, IBAN);
    expect(payeeOnFile(db, TERMS)).toEqual([{ state: "none" }]);
    db.prepare("UPDATE payee_adds SET status = 'APPLIED'").run();
    expect(payeeOnFile(db, TERMS)).toEqual([{ state: "match", account: IBAN }]);
  });
  it("a batch: one answer for each line, in order; a bank file: its creditor; terms that pay no supplier: nothing", () => {
    const db = openDb(":memory:"); put(db, "ben-1", IBAN); read(db, IBAN); put(db, "ben-3", OTHER, "ACTIVE", "Stockline");
    expect(payeeOnFile(db, { kind: "payment_batch", lines: [{ terms: { ...TERMS, beneficiary_id: "ben-3", beneficiary_name: "Stockline", iban_last4: "1111" } }, { terms: TERMS }] })).toEqual([{ state: "differs" }, { state: "match", account: IBAN }]);
    expect(payeeOnFile(db, { kind: "bank_file_payment", creditor: { name: NAME, beneficiary_id: "ben-1", iban_last4: "3000" } })).toEqual([{ state: "match", account: IBAN }]);
    // The terms of a bank file sign the account's hash too: one that ends the same is not that account.
    expect(payeeOnFile(db, { kind: "bank_file_payment", creditor: { name: NAME, beneficiary_id: "ben-1", iban_last4: "3000", iban_sha256: ibanSha("DE02120300000000203000") } })).toEqual([{ state: "differs" }]);
    expect(payeeOnFile(db, { kind: "policy_change" })).toEqual([]);
  });
});

describe("a supplier without an IBAN", () => {
  const US = { country: "US", currency: "USD", accountNumber: "000123456789", routingType: "aba", routingValue: "021000021", method: "LOCAL", clearing: "ACH" } as unknown as BankDetails;
  const GB = { country: "GB", currency: "GBP", accountNumber: "31926819", routingType: "sort_code", routingValue: "601613", method: "LOCAL", clearing: "FASTER_PAYMENTS" } as unknown as BankDetails;
  const add = (db: DB, d: BankDetails, id: string, name: string, onFile = maskAccount(d)) => {
    const add_id = `A-${(db.prepare("SELECT COUNT(*) AS n FROM payee_adds").get() as { n: number }).n + 1}`;
    // As src/ap/vendors.ts executePayeeAdd records it: the row, the request, and which request made the row.
    db.prepare("INSERT OR REPLACE INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, details_json) VALUES (?, ?, ?, ?, '', ?, 'LOCAL', ?)").run(id, name, accountKey(d).replace(/[^A-Z0-9]/gi, "").slice(-4), ibanSha(accountKey(d)), d.currency, JSON.stringify({ account: onFile }));
    db.prepare("INSERT INTO payee_adds (add_id, vendor, iban, bic, requested_by, status, created_at, details_json) VALUES (?, ?, ?, '', 'human', 'APPLIED', '2026-12-24', ?)").run(add_id, name, d.iban ?? "", JSON.stringify(d));
    audit(db, "awx-executor", "payee.added", add_id, { vendor: name, account: onFile, beneficiary_id: id });
    return { kind: "supplier_payment", beneficiary_id: id, beneficiary_name: name, account: maskAccount(d) };
  };
  it("a US account and a UK one: the whole number, alone and in a batch", () => {
    const db = openDb(":memory:"), us = add(db, US, "ben-us", "Pinecrest Inc"), gb = add(db, GB, "ben-gb", "Harbour Ltd");
    expect(payeeOnFile(db, us)).toEqual([{ state: "match", account: "000123456789" }]);
    expect(payeeOnFile(db, { kind: "payment_batch", lines: [{ terms: gb }, { terms: us }] })).toEqual([{ state: "match", account: "31926819" }, { state: "match", account: "000123456789" }]);
  });
  it("the number of the request that made the record on file, not of another one for the same account", () => {
    const short = { ...US, accountNumber: "123456789" } as BankDetails;
    for (const [first, second] of [[short, US], [US, short]] as const) for (const id of ["ben-1", "ben-2"]) {
      const db = openDb(":memory:"); add(db, first, "ben-1", "Pinecrest Inc"); const t = add(db, second, id, "Pinecrest Inc");
      if (id === "ben-2") db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = 'ben-1'").run();
      expect(payeeOnFile(db, t), `${first.accountNumber} then ${second.accountNumber} as ${id}`).toEqual([{ state: "match", account: second.accountNumber }]);
    }
  });
  it("a UK account given as an IBAN and then as a sort code and number: as the record on file was made", () => {
    const iban = { country: "GB", currency: "GBP", iban: "GB29NWBK60161331926819", method: "LOCAL", clearing: "FASTER_PAYMENTS" } as unknown as BankDetails;
    for (const [first, second, whole] of [[iban, GB, "31926819"], [GB, iban, "GB29NWBK60161331926819"]] as const) {
      const db = openDb(":memory:"); add(db, first, "ben-1", "Harbour Ltd"); const t = add(db, second, "ben-1", "Harbour Ltd");
      expect(payeeOnFile(db, t)).toEqual([{ state: "match", account: whole }]);
    }
  });
  it("no record of which request made it: no number is given", () => {
    const db = openDb(":memory:"), us = add(db, US, "ben-us", "Pinecrest Inc");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, details_json) SELECT 'ben-x', name, iban_last4, iban_sha256, bic, currency, method, details_json FROM beneficiaries").run();
    expect(payeeOnFile(db, { ...us, beneficiary_id: "ben-x" })).toEqual([{ state: "none" }]);
  });
  it("a short US account number, of one to four digits and with zeros in front", () => {
    for (const n of ["1234", "123", "7", "0012"]) {
      const db = openDb(":memory:"), t = add(db, { ...US, accountNumber: n } as BankDetails, "ben-s", "Shortline Inc");
      expect(payeeOnFile(db, t), n).toEqual([{ state: "match", account: n }]);
      // Signed as another number, or as one that only ends the same.
      expect(payeeOnFile(db, { ...t, account: maskAccount({ ...US, accountNumber: "9" + n.slice(1) + "5" } as BankDetails) }), n).toEqual([{ state: "differs" }]);
    }
  });
  it("refuses the same number at another bank", () => {
    const db = openDb(":memory:"), us = add(db, US, "ben-us", "Pinecrest Inc", maskAccount({ ...US, routingValue: "026009593" }));
    expect(payeeOnFile(db, us)).toEqual([{ state: "differs" }]);
  });
});

describe("who is given it (GET /v1/engine/proposals/{id}/terms)", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, id = "";
  const terms = (key: string) => c.req("GET", `/v1/engine/proposals/${id}/terms`, { key });
  beforeAll(async () => {
    c = testCloud({ engine: true }); A = await c.tenant("northwind"); B = await c.tenant("othercorp");
    const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
    id = ((await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session })).json.proposal as { id: string }).id;
  });
  afterAll(() => c.close());
  it("a signed-in person who may sign: beside the terms, which stay exactly what is signed", async () => {
    const r = await terms(A.session);
    expect(r.json.payee_on_file).toEqual([{ state: "match", account: IBAN }]);
    expect(String(r.json.canonical)).not.toContain(IBAN);
    expect(JSON.stringify(r.json.terms)).not.toContain(IBAN);
  });
  it("never a key, whatever its scopes", async () => {
    const r = await terms(A.key);
    expect(r.status).toBe(200); expect(r.json.payee_on_file).toBeUndefined(); expect(JSON.stringify(r.json)).not.toContain(IBAN);
  });
  it("never a signed-in person who may not sign, nor a sign-in that only reads", async () => {
    const clerk = await addPerson(c, "northwind", A.session, "clerk"), viewer = await addPerson(c, "northwind", A.session, "viewer");
    const me = (await c.req("GET", "/v1/me", { key: A.session })).json.user as { id: string };
    const oidc = await listedSession(c, { tenantId: A.id, userId: me.id, role: "owner", via: "oidc" });
    await addPerson(c, "northwind", A.session, "cfo");
    for (const [who, key] of [["clerk", clerk.session], ["viewer", viewer.session], ["Google sign-in", oidc], ["an owner beside a CFO", A.session]] as const) {
      const r = await terms(key);
      expect(r.status, who).toBe(200); expect(r.json.payee_on_file, who).toBeUndefined(); expect(JSON.stringify(r.json), who).not.toContain(IBAN);
    }
  });
  it("never another company", async () => {
    const r = await terms(B.session);
    expect(r.status).toBe(404); expect(JSON.stringify(r.json)).not.toContain(IBAN);
  });
});
