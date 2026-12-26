// A payment, a supplier's change and an import on a converted ledger (24 Dec 2026, src/db/accountConvert.ts): what held
// before still holds, what ran before still runs, and where the company's key is away or another one an account question is
// never answered "no such row". Money path rules 1, 2 and 3; every refusal beside the honest use that keeps working.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { apJournal } from "../src/ap/books.js";
import { rejectApInvoice } from "../src/ap/pay.js";
import { publicInvoice } from "../src/ap/public.js";
import { apInvoice, apInvoices } from "../src/ap/store.js";
import { pending, sendMessage } from "../src/autonomy/bus.js";
import { AccountsHeld, isMarked, markUnder, sameAccount, storeAccount } from "../src/db/accountMark.js";
import { LEDGER_SEALED } from "../src/db/ledgerSeal.js";
import { openDb, type DB } from "../src/db/open.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { TERMS_SCHEMA } from "../src/lib/terms.js";
import type { InvoicePaymentTerms } from "../src/agents/euroBill.js";
import { holdReason } from "../src/executors/invoicePayment.js";
import type { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { bankFileHoldReason, bankFileOf, executeBankFile, proposeBankFilePayment, type BankFileTerms } from "../src/payouts/bankFile.js";
import { payoutRequestId, planRequestId } from "../src/payouts/requestId.js";
import { importBankStatement } from "../src/payouts/statementRecon.js";
import { unmatchedLines } from "../src/payouts/unmatchedLines.js";
import { beginExecution, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { addSupplierContact, CALLBACK_KEY, changeOfPayeeChange, openCallbackTask, recordCallbackOutcome, statementToSign, type CallbackOutcome } from "../src/policy/callbackVerify.js";
import { canaryOfTerms } from "../src/policy/canary.js";
import { frozenPayee, setPayeeFreeze } from "../src/policy/guardHold.js";
import { PAYOUT_COUNTRIES_KEY } from "../src/policy/corridorRule.js";
import { checkThenProposePayeeChange, executePayeeChange, recordVerification, requestPayeeChange } from "../src/policy/payeeChange.js";
import { CANARY_ACCOUNTS } from "../src/config/canaries.js";
import { payeeKey } from "../src/guard/types.js";
import { DE, EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { bankFileCompany, fill, filedBankPayout, STRANGER_IBAN, SUPPLIER_IBAN } from "./support/bankFileLedger.js";
import { companyKeyFor, marked } from "./support/markedLedger.js";
import { approveSigned, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";
import { standInBank } from "./support/standInBank.js";
import { parserOnly } from "./support/supplierWorld.js";

const NOW = new Date("2026-12-02T10:00:00Z"), at = (min: number) => new Date(NOW.getTime() + min * 60_000);
const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
const set = (db: DB, k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, NOW.toISOString());
const termsOf = (db: DB, id: string) => JSON.parse((db.prepare("SELECT terms_json AS j FROM proposals WHERE proposal_id = ?").get(id) as { j: string }).j) as BankFileTerms;
const check = { result: "match" as const, checked_at: "2026-12-02T09:30:00Z", provider_ref: "vop-test-0001" };
const thrown = async (f: () => unknown): Promise<string> => { try { await f(); return ""; } catch (e) { return (e as Error).message; } };

describe("a bank file payout on a converted ledger", () => {
  it("is planned, signed and filed; the terms name the account by its plain SHA-256, the ledger holds no account number in the clear", async () => {
    const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW);
    marked(db);
    const f = await filedBankPayout(db, phone, NOW);
    expect(termsOf(db, f.proposalId).creditor.iban_sha256).toBe(ibanSha(SUPPLIER_IBAN));
    expect(bankFileOf(db, f.proposalId)!.xml).toContain(SUPPLIER_IBAN);
    expect((db.prepare("SELECT xml FROM bank_files").get() as { xml: string }).xml.startsWith(LEDGER_SEALED)).toBe(true);
    expect(db.serialize().includes(Buffer.from(SUPPLIER_IBAN))).toBe(false);
  });

  it("proposed before the conversion, it is still filed after it, under the same signature", async () => {
    const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW);
    const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check }, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    await approvedBy(db, phone, out.proposal.proposal_id, NOW);
    marked(db);
    expect((await executeBankFile(db, out.proposal.proposal_id, NOW)).terms_sha256).toBe(out.proposal.terms_sha256);
  });

  it("one cent more, another account on file or on the invoice, or terms that name no SHA-256: refused, nothing filed", async () => {
    for (const change of ["cent", "payee", "invoice", "mark"] as const) {
      const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW), key = marked(db);
      const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check }, NOW);
      if (out.kind !== "proposed") throw new Error(out.reason);
      const id = out.proposal.proposal_id;
      await approvedBy(db, phone, id, NOW);
      const t = termsOf(db, id);
      if (change === "cent") db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...t, amount: "1850.01" }), id);
      if (change === "mark") db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...t, creditor: { ...t.creditor, iban_sha256: stored(db) } }), id);
      if (change === "payee" || change === "invoice") {
        const other = markUnder(db, null, ibanSha(STRANGER_IBAN));
        db.prepare("INSERT INTO account_marks (mark, sealed_sha) VALUES (?, 'x')").run(other);
        db.prepare(change === "payee" ? "UPDATE beneficiaries SET iban_sha256 = ?" : "UPDATE invoices SET iban_sha256 = ?").run(other);
      }
      expect(await thrown(() => executeBankFile(db, id, NOW)), change).not.toBe("");
      expect(db.prepare("SELECT COUNT(*) AS n FROM bank_files").get(), change).toEqual({ n: 0 });
      key.back();
    }
  });

  it("with the key away, or another key, nothing is planned or filed; with it back the same payment runs", async () => {
    const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW), key = marked(db);
    key.away();
    expect(await thrown(() => proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check }, NOW))).not.toBe("");
    key.another();
    expect(await thrown(() => proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check }, NOW))).not.toBe("");
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    key.back();
    expect((await filedBankPayout(db, phone, NOW)).proposalId).toMatch(/^P-/);
  });

  it("an IBAN that was read and is not the signed account refuses, also where the BIC's country is allowed; so does an IBAN in a country the policy forbids", async () => {
    // Before 24 December such an IBAN counted as none read, and only the BIC's country was asked.
    for (const convert of [false, true]) {
      const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW);
      set(db, PAYOUT_COUNTRIES_KEY, "DE");
      if (convert) marked(db);
      const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check }, NOW);
      if (out.kind !== "proposed") throw new Error(out.reason);
      const t = termsOf(db, out.proposal.proposal_id);
      expect(bankFileHoldReason(db, t, NOW)).toBeNull();
      expect(bankFileHoldReason(db, { ...t, creditor: { ...t.creditor, iban_sha256: ibanSha(STRANGER_IBAN) } }, NOW)).toMatch(/is not the account that was signed/);
      set(db, PAYOUT_COUNTRIES_KEY, "NL");
      expect(bankFileHoldReason(db, t, NOW)).toMatch(/not in DE/);
      expect(phone).toBeDefined();
    }
  });
});

describe("a payout over Airwallex on a converted ledger", () => {
  const terms = { beneficiary_name: "Bergtex Textil GmbH", invoice_no: "BTX-2026-12", bic: "INGBNL2A", currency: "EUR", method: "LOCAL" } as unknown as InvoicePaymentTerms;
  it("an IBAN in a country the policy forbids is held, also under a BIC of a country it allows; one that is not the invoice's account is held whatever the policy", async () => {
    for (const convert of [false, true]) {
      const db = openDb(":memory:");
      await bankFileCompany(db, NOW);
      const key = convert ? marked(db) : null;
      expect(holdReason(db, terms, NOW)).toBeNull();
      set(db, PAYOUT_COUNTRIES_KEY, "NL");
      expect(holdReason(db, terms, NOW)).toMatch(/not in DE; nothing is paid/);
      set(db, PAYOUT_COUNTRIES_KEY, "");
      // Before 24 December: null here, the IBAN counted as none read.
      const other = storeAccount(db, ibanSha(STRANGER_IBAN));
      db.prepare("UPDATE invoices SET iban_sha256 = ?").run(other);
      expect(holdReason(db, terms, NOW)).toMatch(/is not the account Purser holds for it/);
      key?.away();
      if (key) expect(() => holdReason(db, terms, NOW)).toThrow();
    }
  });
});

const stored = (db: DB) => (db.prepare("SELECT iban_sha256 AS v FROM beneficiaries").get() as { v: string }).v;
let counter = 100;
async function approvedBy(db: DB, phone: FakeAuthenticator, id: string, now: Date): Promise<void> {
  const { processAssertion } = await import("../src/passkey/process.js");
  const { challengeFor } = await import("../src/passkey/webauthn.js");
  const hash = (db.prepare("SELECT terms_sha256 AS h FROM proposals WHERE proposal_id = ?").get(id) as { h: string }).h;
  const a = await processAssertion(db, { ticket: `m-${++counter}`, kind: "assertion", proposal_id: id, received_at: now.toISOString(),
    body: JSON.stringify({ proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: "https://purser.example", rpId: "purser.example", counter: ++counter }) }) }, now);
  if (a.status !== "approved") throw new Error(JSON.stringify(a));
}

describe("the bank's statement on a converted ledger", () => {
  const by = { kind: "cli", id: null } as const;
  const read = (db: DB, xml: string) => { const r = importBankStatement(db, xml, by, at(24 * 60)); if (!r.ok) throw new Error(r.reason); return r.import; };

  it("the same line again is skipped and one restated with another amount is a conflict, also when it was recorded before the conversion", async () => {
    const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW), f = await filedBankPayout(db, phone, NOW);
    expect(read(db, fill(DEBIT, { E2E: f.e2e })).lines[0]!.outcome).toBe("booked");
    marked(db);
    const again = read(db, fill(DEBIT, { E2E: f.e2e, MSG_ID: "M-2" }));
    expect(again.lines).toHaveLength(0);
    expect(read(db, fill(DEBIT, { E2E: f.e2e, MSG_ID: "M-3", AMOUNT: "1850.01" })).lines.map((l) => l.outcome)).toEqual(["conflicting_restatement"]);
    expect(read(db, fill(DEBIT, { E2E: f.e2e, MSG_ID: "M-4", AMOUNT: "1850.01" })).lines).toHaveLength(0);
  });

  it("a payment without a reference to the supplier's account is shown beside the bill; with the key away it is shown too, never left out", async () => {
    const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW), f = await filedBankPayout(db, phone, NOW), key = marked(db);
    read(db, fill(DEBIT, { E2E: "SOMETHING-ELSE" }));
    const bill = { vendor: "Another name", invoice_no: "X-1", currency: "EUR", total: "1850.00", issue_date: null };
    expect(f.e2e).not.toBe("SOMETHING-ELSE");
    expect(unmatchedLines(db, { ...bill, iban: SUPPLIER_IBAN }, { settled: false })).toHaveLength(1);
    expect(unmatchedLines(db, { ...bill, iban: STRANGER_IBAN }, { settled: false })).toHaveLength(0);
    key.away();
    expect(unmatchedLines(db, { ...bill, iban: STRANGER_IBAN }, { settled: false })).toHaveLength(1);
    expect(unmatchedLines(db, { ...bill, iban: undefined }, { settled: false })).toHaveLength(1);
  });
});

describe("a supplier's new account", () => {
  const OLD = "DE89370400440532013000", NEW = "DE02100100100006820101", VENDOR = "Bergtex Textil GmbH";
  async function changed(db: DB): Promise<{ ben: string; changeId: string }> {
    set(db, CALLBACK_KEY, "on");
    const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: "BTX-1" }, "treasury", NOW);
    recordVerification(db, c.change_id, { by: "max", how: "called the number on our 2025 contract; confirmed the new account", actor: "human" }, NOW);
    const p = await checkThenProposePayeeChange(db, standInBank(), c.change_id, "treasury", NOW);
    approveSigned(db, p.proposal_id, NOW);
    await executePayeeChange(db, new FakeAirwallex(), p.proposal_id, NOW);
    return { ben: (db.prepare("SELECT beneficiary_id AS id FROM beneficiaries WHERE name = ? AND status = 'ACTIVE'").get(VENDOR) as { id: string }).id, changeId: c.change_id };
  }
  const onFile = (db: DB) => db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
  function pay(db: DB, ben: string): string {
    const id = nextProposalId(db);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-03T00:00:00Z", amount: "10.00", currency: "EUR", vendor: VENDOR, invoice_no: `BTX-${id}`, beneficiary_id: ben, iban_last4: NEW.slice(-4) } as never, createdBy: "treasury" }, at(1));
    approveSigned(db, id, at(1));
    return id;
  }
  function answered(db: DB, changeId: string, outcome: CallbackOutcome): string {
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: "+49 7121 555 0199", source: "contract", sourceRef: "Rahmenvertrag 2025" }, "human", new Date("2026-11-01T09:00:00Z"));
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(3)), s = statementToSign(db, t.task_id, outcome, at(5));
    recordCallbackOutcome(db, { taskId: t.task_id, outcome, recordedAt: at(5).toISOString(), response: testPasskey(db, "max", at(3)).sign({ challenge: s.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter }) }, "human", at(5));
    return t.task_id;
  }

  it("on a converted ledger it is asked, called back, confirmed with a passkey and paid; before the call it is held", async () => {
    const db = openDb(":memory:"); onFile(db); marked(db);
    const { ben, changeId } = await changed(db), id = pay(db, ben);
    expect(() => beginExecution(db, id, () => {}, at(2))).toThrow(/no call-back confirmed/);
    answered(db, changeId, "CONFIRMED_ON_KNOWN_CONTACT");
    beginExecution(db, id, () => {}, at(6));
    expect(db.serialize().includes(Buffer.from(ibanSha(NEW)))).toBe(false);
  });

  it("confirmed before the conversion, the signature still verifies after it; without the key, or with the hash behind the mark changed, the payment is held", async () => {
    const make = async () => { const db = openDb(":memory:"); onFile(db); const c = await changed(db), id = pay(db, c.ben); answered(db, c.changeId, "CONFIRMED_ON_KNOWN_CONTACT"); return { db, id, key: marked(db) }; };
    const ok = await make();
    beginExecution(ok.db, ok.id, () => {}, at(6));
    const away = await make();
    away.key.away();
    expect(() => beginExecution(away.db, away.id, () => {}, at(6))).toThrow();
    away.key.back();
    beginExecution(away.db, away.id, () => {}, at(6));
    const forged = await make();
    const other = forged.db.prepare("SELECT mark, sealed_sha FROM account_marks").all() as { mark: string; sealed_sha: string }[];
    forged.db.prepare("UPDATE account_marks SET sealed_sha = ? WHERE mark = ?").run(other[0]!.sealed_sha, other[1]!.mark);
    forged.db.prepare("UPDATE account_marks SET sealed_sha = ? WHERE mark = ?").run(other[1]!.sealed_sha, other[0]!.mark);
    expect(() => beginExecution(forged.db, forged.id, () => {}, at(6))).toThrow(/call-back/);
  });

  it("denied by the supplier, before or after the conversion, it is never paid, also with the policy off and the key away", async () => {
    for (const first of [true, false]) {
      const db = openDb(":memory:"); onFile(db);
      let key = first ? marked(db) : companyKeyFor(db);
      const { ben, changeId } = await changed(db), id = pay(db, ben);
      answered(db, changeId, "DENIED_BY_SUPPLIER");
      if (!first) key = marked(db);
      set(db, CALLBACK_KEY, "off");
      expect(() => beginExecution(db, id, () => {}, at(6))).toThrow(/DENIED_BY_SUPPLIER/);
      key.away();
      expect(() => beginExecution(db, id, () => {}, at(6))).toThrow();
      key.another();
      expect(() => beginExecution(db, id, () => {}, at(6))).toThrow();
    }
  });
});

describe("what a check asks of an account is never answered 'nothing against it' without the key", () => {
  it("a canary and a frozen payee are found with the key and held without it", () => {
    const db = openDb(":memory:"), canary = CANARY_ACCOUNTS.find((c) => c.id === "canary-de-1")!;
    const add = (id: string, name: string, iban: string) => db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, 'X', 'EUR', 'LOCAL')").run(id, name, iban.slice(-4), ibanSha(iban));
    add("ben_c", "Quiet GmbH", canary.value); add("ben_f", "Frozen BV", SUPPLIER_IBAN);
    const key = marked(db), renamed = { creditor: { name: "New name", iban_sha256: ibanSha(SUPPLIER_IBAN) } };
    setPayeeFreeze(db, { payee: payeeKey("Frozen BV")!, on: true, by: "max" }, NOW);
    expect(canaryOfTerms(db, { beneficiary_id: "ben_c" })).not.toBeNull();
    expect(canaryOfTerms(db, { beneficiary_id: "ben_f" })).toBeNull();
    expect(frozenPayee(db, renamed)).toBe(payeeKey("Frozen BV"));
    for (const gone of [key.away, key.another]) {
      gone();
      expect(() => canaryOfTerms(db, { beneficiary_id: "ben_c" })).toThrow(AccountsHeld);
      expect(() => frozenPayee(db, renamed)).toThrow(AccountsHeld);
      expect(() => sameAccount(db, stored(db), ibanSha(SUPPLIER_IBAN))).toThrow(AccountsHeld);
    }
  });

  it("a bill whose earlier payout stands under another key's mark gets no request id: one counted wrong is an id the bank has never seen", () => {
    const db = openDb(":memory:");
    const bill = (no: string, sha: string) => db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES (?, 'Bergtex GmbH', '10.00', 'EUR', '2026-12-10', ?, 'X', 'd', 'RECEIVED')").run(no, sha);
    bill("B-1", ibanSha(SUPPLIER_IBAN)); bill("B-1 · Bergtex GmbH", `k1.0a0b0c0d.${"1".repeat(64)}`);
    const plan = () => planRequestId(db, { invoice_no: "B-1", vendor: "Bergtex GmbH" });
    expect(plan()).toMatchObject({ ok: true, attempt: "1" });
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, approval_sha256, status, updated_at) VALUES (?, 'B-1 · Bergtex GmbH', '10.00', 'EUR', 'LOCAL', '0', 'a', 'CANCELLED', ?)").run(payoutRequestId(db, { invoice_no: "B-1", vendor: "Bergtex GmbH" }), NOW.toISOString());
    expect(plan).toThrow(/cannot be told/);
  });
});

describe("a reading that does not open holds its own invoice, not the company", () => {
  async function two() {
    const db = openDb(":memory:"), dir = mkdtempSync(join(tmpdir(), "marked-")), deps: InboxDeps = { dir, reader: parserOnly, now: () => NOW };
    const key = marked(db);
    const add = async (text: string, name: string) => { const r = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: name, source: "upload" }); if (r.kind !== "invoice") throw new Error(r.kind); return r.invoice.id; };
    return { db, deps, key, add, a: await add(DE, "a.pdf") };
  }

  it("it is listed, sent on and rejected; it is never read as an invoice without an account; the next invoice is taken in", async () => {
    const { db, deps, add, a } = await two();
    expect(isMarked(db)).toBe(true);
    expect((db.prepare("SELECT reading_json AS j FROM ap_invoices").get() as { j: string }).j.startsWith(LEDGER_SEALED)).toBe(true);
    expect(apInvoice(db, a)!.reading.iban).toMatch(/^DE/);
    db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(`${LEDGER_SEALED}AAAA`, a);
    const b = await add(EN, "b.pdf");
    expect(apInvoices(db)).toHaveLength(2);
    expect(apInvoice(db, b)!.reading.vendor).not.toBe("");
    const bad = apInvoice(db, a)!;
    expect(bad).toMatchObject({ unopened: true, id: a });
    expect(() => bad.reading.iban).toThrow();
    expect(publicInvoice(bad)).toMatchObject({ payable: false, reading: { account_sha256: "", vat_id: "" } });
    expect(() => apJournal(db)).not.toThrow();
    expect((await rejectApInvoice(db, a, "not ours", deps, NOW)).status).toBe("rejected");
  });

  it("another supplier's invoice with the same number as the unopened one waits for a person, not paid as if the two had nothing to do with each other", async () => {
    const { db, add, a } = await two();
    const no = apInvoice(db, a)!.invoice_no;
    db.prepare("UPDATE ap_invoices SET vendor = 'Quite another name' , reading_json = ? WHERE id = ?").run(`${LEDGER_SEALED}AAAA`, a);
    const b = await add(EN.replaceAll("BTX-2026-21", no), "b.pdf");
    const f = apInvoice(db, b)!;
    expect(f.invoice_no).toContain(no);
    expect(f.findings.map((x) => x.code)).toContain("possible_duplicate");
    expect(publicInvoice(f).payable).toBe(false);
  });

  it("what one agent wrote another is read back as it was, and does not lie readable in the ledger", async () => {
    const { db } = await two();
    sendMessage(db, "sourcing", "treasury", "pay nothing before Thursday", NOW);
    expect(pending(db, "treasury").messages.map((m) => m.text)).toEqual(["pay nothing before Thursday"]);
    expect(db.serialize().includes(Buffer.from("before Thursday"))).toBe(false);
  });
});
