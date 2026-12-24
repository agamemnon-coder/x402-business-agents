// The books follow the company's own bank (24 Dec 2026): a bill paid with a bank file is ticked off by the bank's own
// statement line, and by nothing less. One entry per payout, on the bank's day (accounts payable against the company's own
// bank account); the same statement again, another format, and a process stopped halfway book nothing twice; money that
// came back is a reversing entry and an open bill nobody can pay a second time; and a line that is one cent off, in
// another currency, flagged, pending or without a day books nothing. The payout row, its proposal and the signed terms
// never change. Made-up files, documentation IBANs, test money; nothing reaches the network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { journal } from "../src/accounting/gl.js";
import { ledgerInvoiceNo } from "../src/ap/ledgerKey.js";
import { insights } from "../src/ap/insights.js";
import type { ApEntry, BookkeepingSink } from "../src/ap/books.js";
import { syncPayments } from "../src/ap/pay.js";
import { apInvoice } from "../src/ap/store.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { ledgerRows, lockMonth, verifyLedger, type LedgerEntry } from "../src/ledger/core.js";
import { syncLedger } from "../src/ledger/feed.js";
import { periodLockCheck } from "../src/ledger/periodLock.js";
import { ageing, trialBalance } from "../src/ledger/reports.js";
import { transactionRegister } from "../src/money/register.js";
import { proposeBankFilePayment } from "../src/payouts/bankFile.js";
import { clearOwnBankCheck, fileReadRefusal, ownBankState } from "../src/payouts/ownBank.js";
import { importBankStatement } from "../src/payouts/statementRecon.js";
import { unmatchedLines, unmatchedWarning } from "../src/payouts/unmatchedLines.js";
import { ledgerOpening } from "../src/treasury/advisor.js";
import { receiptData } from "../src/vault/data.js";
import { receiptPdf } from "../src/vault/pdf.js";
import { bankFileCompany, COMPANY_IBAN, fill, filedBankPayout, STRANGER_IBAN, SUPPLIER_IBAN, type Fill } from "./support/bankFileLedger.js";
import { FORMATS, type Move } from "./support/statementFiles.js";

const NOW = new Date("2026-12-02T10:00:00Z"), LATER = new Date("2026-12-10T07:00:00Z");
const VENDOR = "Bergtex Textil GmbH", NO = "BTX-2026-12", AP = "AP-BTX-1", KEY = ledgerInvoiceNo(NO, VENDOR);
const fixture = (n: string) => readFileSync(new URL(`./fixtures/camt053/${n}.xml`, import.meta.url), "utf8");
const DEBIT = fixture("statement-debit"), RETURN = fixture("statement-return");

interface Filed { db: DB; e2e: string; requestId: string; proposalId: string; hash: string }
/** The inbox's own bill, waiting on a file for the company's own bank that was signed and made. */
async function filed(own = COMPANY_IBAN): Promise<Filed> {
  const db = openDb(":memory:"), at = NOW.toISOString();
  const phone = await bankFileCompany(db, NOW, own);
  db.prepare("UPDATE invoices SET invoice_no = ?, extracted_json = json_set(extracted_json, '$.invoice_no', ?)").run(KEY, KEY);
  const f = await filedBankPayout(db, phone, NOW, KEY);
  db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, text_chars, received_at) VALUES ('d', 'a.pdf', 'application/pdf', 1, 'a.pdf', 'upload', 1, ?)").run(at);
  db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, proposal_id, received_at, updated_at)
    VALUES (?, 'd', 'invoice', 'rules', ?, ?, '2026-12-01', '2026-12-10', 'EUR', '1850.00', '0.00', '1850.00', '3000', 'COBADEFFXXX', '{}', 'parser', '6900', 'test', 'CC100', 'waiting_cfo', '[]', ?, ?, ?)`).run(AP, VENDOR, NO, f.proposalId, at, at);
  await follow(db, NOW);
  return { db, ...f, hash: (db.prepare("SELECT terms_sha256 AS h FROM bank_files").get() as { h: string }).h };
}
const read = (db: DB, xml: string) => { const r = importBankStatement(db, xml, { kind: "cli", id: null }, LATER); if (!r.ok) throw new Error(`${r.code}: ${r.reason}`); return r.import; };
const debit = (f: Filed, over: Partial<Fill> = {}) => read(f.db, fill(DEBIT, { E2E: f.e2e, ...over }));
const back = (f: Filed, over: Partial<Fill> = {}) => read(f.db, fill(RETURN, { E2E: f.e2e, MSG_ID: "STMT-MSG-0002", REF: "BANKREF-IN-0002", ...over }));
/** What the engine does after an import and on every sync: the invoices follow, then the ledger. */
const follow = async (db: DB, now = LATER, sink?: BookkeepingSink) => { await syncPayments(db, { now: () => now, ...(sink ? { sink } : {}) }); return syncLedger(db, now); };
const entries = (db: DB): LedgerEntry[] => ledgerRows(db).filter((e) => e.lines.some((l) => l.account === "1205"));
const sides = (e: LedgerEntry) => e.lines.map((l) => [l.account, l.debit_cents, l.credit_cents]).sort();
const balance = (db: DB, account: string) => trialBalance(db).filter((r) => r.account === account).reduce((n, r) => n + r.balance_cents, 0);
const payment = (db: DB) => JSON.stringify(["transfers", "proposals", "bank_files", "approvals"].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
/** The chain verifies, no closed month was written in, and debits equal credits. */
const sound = (db: DB) => {
  expect(verifyLedger(db)).toMatchObject({ ok: true });
  expect(periodLockCheck(db, ledgerRows(db)).breaches).toEqual([]);
  expect(trialBalance(db).reduce((n, r) => n + r.balance_cents, 0)).toBe(0);
};
const bill = (f: Filed) => apInvoice(f.db, AP)!;
const nothing = async (f: Filed) => {
  await follow(f.db);
  expect(entries(f.db)).toEqual([]);
  expect(bill(f)).toMatchObject({ status: "waiting_cfo", paid_at: null });
  expect(balance(f.db, "2100")).toBe(-185_000);
  sound(f.db);
};

describe("the bank booked it, exactly as signed", () => {
  it("one entry on the bank's own day, accounts payable against the own bank account; the bill counts as paid everywhere", async () => {
    const f = await filed(), before = payment(f.db);
    expect(ageing(f.db, "payables", "2026-12-10").items).toHaveLength(1);
    debit(f);
    expect(await follow(f.db)).toMatchObject({ posted: 1, reversed: 0 });
    const [e, ...more] = entries(f.db);
    expect(more).toEqual([]);
    expect(sides(e!)).toEqual([["1205", 0, 185_000], ["2100", 185_000, 0]]);
    expect(e).toMatchObject({ doc_date: "2026-12-03", posting_date: "2026-12-03" });
    expect(bill(f)).toMatchObject({ status: "paid", paid_at: "2026-12-03" });
    expect(balance(f.db, "2100")).toBe(0);
    expect(ageing(f.db, "payables", "2026-12-10").items).toEqual([]);
    sound(f.db);
    // The signed terms, the proposal and the payout row stay as they were: FILED.
    expect(payment(f.db)).toBe(before);
    // The register and the receipt say whose bank said so; no Airwallex transfer and no fee is claimed.
    expect(transactionRegister(f.db).rows.find((r) => r.id === `transfer:${f.requestId}`)).toMatchObject({ moved: true, at: "2026-12-03T12:00:00.000Z", rail: "bank_file", status_words: "paid, your own bank booked it on 2026-12-03" });
    const r = receiptData(f.db, AP)!;
    expect(r).toMatchObject({ method: "BANK_FILE", paid_at: "2026-12-03", fee: null, own_bank: { iban_last4: COMPANY_IBAN.slice(-4) } });
    for (const lang of ["en", "nl"] as const) expect((await receiptPdf("Northwind", r, lang)).length).toBeGreaterThan(1000);
    // A day is all the bank gives: no hours are made up from it.
    expect(JSON.stringify(insights(f.db, LATER))).not.toMatch(/NaN|null hours/);
  });

  it("the cash journal, and so T:0 and the ERPs, are not told; the own account is no cash Purser may plan with", async () => {
    const f = await filed(), before = JSON.stringify(journal(f.db)), cash = ledgerOpening(f.db);
    debit(f); await follow(f.db);
    expect(JSON.stringify(journal(f.db))).toBe(before);
    expect(ledgerOpening(f.db)).toEqual(cash);
  });

  it("the same statement again, and every sync after it, book nothing more", async () => {
    const f = await filed();
    debit(f); await follow(f.db);
    const head = verifyLedger(f.db);
    expect(debit(f).again).toBe(true);
    expect(await follow(f.db)).toMatchObject({ posted: 0, reversed: 0 });
    // An overlapping statement of the same bank, with the bank's own reference on the line.
    debit(f, { MSG_ID: "STMT-MSG-0009" });
    expect(await follow(f.db)).toMatchObject({ posted: 0, reversed: 0 });
    expect(verifyLedger(f.db)).toEqual(head);
    expect(entries(f.db)).toHaveLength(1);
  });

  it("stopped between recording the line and booking it: the next sync books it, once, and also when only the invoice had followed", async () => {
    const f = await filed();
    debit(f);
    expect(entries(f.db)).toEqual([]);
    expect(bill(f).status).toBe("waiting_cfo");
    await syncPayments(f.db, { now: () => LATER });
    expect(bill(f).status).toBe("paid");
    expect(entries(f.db)).toEqual([]);
    await follow(f.db); await follow(f.db);
    expect(entries(f.db)).toHaveLength(1);
    sound(f.db);
  });

  it("the same payment again in another format is flagged by the import: never a second entry, taken back until an owner answers, then booked again", async () => {
    const f = await filed();
    debit(f); await follow(f.db);
    const txt = FORMATS["TXT (ABN AMRO)"]!.build([{ cents: -185_000, day: "2026-12-03", e2e: f.e2e, text: `RF18 PURSER ${f.hash}` }]);
    expect(read(f.db, txt).lines.map((l) => l.outcome)).toEqual(["duplicate_booking"]);
    await follow(f.db);
    expect(entries(f.db)).toHaveLength(2);
    expect(balance(f.db, "1205")).toBe(0);
    expect(bill(f)).toMatchObject({ status: "waiting_cfo", paid_at: null });
    const flags = ownBankState(f.db, f.proposalId)!.lines!.map((l) => l.key);
    expect(clearOwnBankCheck(f.db, { proposal_id: f.proposalId, flags, answer: "paid", reason: "one payment, read from two files", by: "u-owner" }, LATER)).toMatchObject({ ok: true });
    await follow(f.db); await follow(f.db);
    expect(entries(f.db)).toHaveLength(3);
    expect(balance(f.db, "1205")).toBe(-185_000);
    expect(bill(f)).toMatchObject({ status: "paid", paid_at: "2026-12-03" });
    sound(f.db);
  });

  it.each(Object.keys(FORMATS))("%s: booked once from a file of that format", async (name) => {
    const { own, build } = FORMATS[name]!, f = await filed(own);
    const file = build([{ cents: -185_000, day: "2026-12-03", e2e: f.e2e, text: `RF18 PURSER ${f.hash}` }, { cents: -1_999, day: "2026-12-04", iban: STRANGER_IBAN, text: "Factuur 12" }]);
    read(f.db, file); await follow(f.db);
    read(f.db, file); await follow(f.db);
    expect(entries(f.db).map((e) => e.doc_date)).toEqual(["2026-12-03"]);
    expect(bill(f).status).toBe("paid");
    sound(f.db);
  });

  it("a closed month: the entry goes into the first open month with the bank's day kept, like every late entry", async () => {
    const f = await filed();
    lockMonth(f.db, "2026-12", "test", new Date("2027-01-05T08:00:00Z"));
    debit(f); await follow(f.db, new Date("2027-01-06T08:00:00Z"));
    expect(entries(f.db)[0]).toMatchObject({ doc_date: "2026-12-03", posting_date: "2027-01-01" });
    sound(f.db);
  });
});

describe("the bank sent the money back", () => {
  it("after it was booked: a reversing entry on the bank's day, the first entry stays, and the bill is open with no way to pay it twice", async () => {
    const f = await filed(), before = payment(f.db);
    debit(f); await follow(f.db);
    const first = entries(f.db)[0]!;
    back(f);
    expect(await follow(f.db)).toMatchObject({ posted: 0, reversed: 1 });
    await follow(f.db);
    const [kept, reversal, ...more] = entries(f.db);
    expect(more).toEqual([]);
    expect(kept).toEqual(first);
    expect(sides(reversal!)).toEqual([["1205", 185_000, 0], ["2100", 0, 185_000]]);
    expect(reversal).toMatchObject({ doc_date: "2026-12-05", description: expect.stringContaining("the bank sent the money back") as string });
    expect(balance(f.db, "2100")).toBe(-185_000);
    expect(balance(f.db, "1205")).toBe(0);
    expect(bill(f)).toMatchObject({ status: "waiting_cfo", paid_at: null, proposal_id: f.proposalId });
    expect(receiptData(f.db, AP)).toBeNull();
    sound(f.db);
    // Not payable by itself: no second proposal, no second file, and the first file is not handed out again.
    expect(proposeBankFilePayment(f.db, { invoiceNo: KEY, payeeCheck: { result: "match", checked_at: "2026-12-10T06:30:00Z", provider_ref: "vop-test-0002" } }, LATER).kind).not.toBe("proposed");
    expect(fileReadRefusal(f.db, f.proposalId, LATER)).toBeTruthy();
    expect(payment(f.db)).toBe(before);
  });

  it("booked and back in one file, or both on record before the books followed: nothing is booked, the bill stays open", async () => {
    const f = await filed();
    debit(f); back(f);
    await nothing(f);
    // In one file, as MT940 marks a return.
    const { own, build } = FORMATS["MT940 (Rabobank)"]!, g = await filed(own);
    const r = read(g.db, build([{ cents: -185_000, day: "2026-12-03", e2e: g.e2e, text: `PURSER ${g.hash}` }, { cents: 185_000, day: "2026-12-05", e2e: g.e2e, rtrn: "AC04", text: `PURSER ${g.hash}` }]));
    expect(r.lines.map((l) => l.outcome)).toEqual(["booked", "returned"]);
    await nothing(g);
  });

  it("money that came back is never booked again by itself, also when an owner says the bank paid after all", async () => {
    const f = await filed();
    debit(f); await follow(f.db); back(f); await follow(f.db);
    // The bank reports the return a second time, differently: a person is asked, and answers.
    back(f, { MSG_ID: "STMT-MSG-0003", REF: "BANKREF-IN-0003", AMOUNT: "1850.01" });
    const flags = (ownBankState(f.db, f.proposalId)!.lines ?? []).map((l) => l.key);
    expect(flags.length).toBeGreaterThan(0);
    expect(clearOwnBankCheck(f.db, { proposal_id: f.proposalId, flags, answer: "paid", reason: "the bank says it paid", by: "u-owner" }, LATER)).toMatchObject({ ok: true });
    await follow(f.db);
    expect(entries(f.db)).toHaveLength(2);
    expect(bill(f).status).toBe("waiting_cfo");
    sound(f.db);
  });

  it("outside books that took the payment take its return, once", async () => {
    const f = await filed(), took: ApEntry[][] = [], sink: BookkeepingSink = { name: "test-books", push: (e) => { took.push(e); } };
    debit(f); await follow(f.db, LATER, sink); await follow(f.db, LATER, sink);
    back(f); await follow(f.db, LATER, sink); await follow(f.db, LATER, sink);
    const own = took.filter((e) => e.some((l) => l.account === "1205"));
    expect(own.map((e) => [e[0]!.event, e[0]!.date])).toEqual([["payment", "2026-12-03"], ["return", "2026-12-05"]]);
    for (const e of own) expect(e.reduce((n, l) => n + Math.round(Number(l.debit || 0) * 100) - Math.round(Number(l.credit || 0) * 100), 0)).toBe(0);
  });
});

describe("money back in a file that does not say so", () => {
  const move = (f: Filed, over: Partial<Move> = {}): Move => ({ cents: -185_000, day: "2026-12-03", e2e: f.e2e, text: `PURSER ${f.hash}`, ...over });
  const answer = (f: Filed, said: "paid" | "not_paid") => clearOwnBankCheck(f.db, { proposal_id: f.proposalId, flags: ownBankState(f.db, f.proposalId)!.lines!.map((l) => l.key), answer: said, reason: "asked the bank about it", by: "u-owner" }, LATER);

  it.each(Object.keys(FORMATS))("%s: the bill stops being paid, the books take the entry back, and the file stays closed", async (name) => {
    const { own, build } = FORMATS[name]!, f = await filed(own), before = payment(f.db);
    read(f.db, build([move(f)])); await follow(f.db);
    expect(bill(f).status).toBe("paid");
    read(f.db, build([move(f, { cents: 185_000, day: "2026-12-05" })], 815_000));
    expect(ownBankState(f.db, f.proposalId)).toMatchObject({ state: "check", flag: "credit_unmarked" });
    await follow(f.db); await follow(f.db);
    expect(bill(f)).toMatchObject({ status: "waiting_cfo", paid_at: null });
    expect([balance(f.db, "1205"), balance(f.db, "2100"), entries(f.db).length]).toEqual([0, -185_000, 2]);
    // It came back, says an owner: the bill stays open and no second payment can leave.
    expect(answer(f, "not_paid")).toMatchObject({ ok: true, state: { state: "unpaid" } });
    await follow(f.db);
    expect(bill(f).status).toBe("waiting_cfo");
    expect(fileReadRefusal(f.db, f.proposalId, LATER)).toMatch(/already shows this payment/);
    expect(payment(f.db)).toBe(before);
    sound(f.db);
  });

  it("ASN marks it: the bill is open for good, whatever is answered later", async () => {
    const { own, build } = FORMATS["CSV (ASN)"]!, f = await filed(own);
    read(f.db, build([move(f)])); await follow(f.db);
    read(f.db, build([move(f, { cents: 185_000, day: "2026-12-05", rtrn: "RTI" })], 815_000)); await follow(f.db);
    expect(ownBankState(f.db, f.proposalId)).toMatchObject({ state: "returned", on: "2026-12-05" });
    expect([bill(f).status, balance(f.db, "1205")]).toEqual(["waiting_cfo", 0]);
    sound(f.db);
  });

  it("it was for something else, says an owner: the payment is booked again; the bank's own marked return still counts after it", async () => {
    const f = await filed();
    debit(f); await follow(f.db);
    read(f.db, FORMATS["TXT (ABN AMRO)"]!.build([move(f, { cents: 185_000, day: "2026-12-05" })]));
    await follow(f.db);
    expect(answer(f, "paid")).toMatchObject({ ok: true, state: { state: "booked" } });
    await follow(f.db);
    expect([bill(f).status, balance(f.db, "1205")]).toEqual(["paid", -185_000]);
    expect(importBankStatement(f.db, fill(RETURN, { E2E: f.e2e, MSG_ID: "STMT-MSG-0002", REF: "BANKREF-IN-0002" }), { kind: "cli", id: null }, new Date("2026-12-11T07:00:00Z")).ok).toBe(true);
    await follow(f.db);
    expect(ownBankState(f.db, f.proposalId)!.state).toBe("returned");
    expect([bill(f).status, balance(f.db, "1205")]).toEqual(["waiting_cfo", 0]);
    sound(f.db);
  });

  it("a credit alone, before any booking, never opens the file again", async () => {
    const f = await filed();
    read(f.db, FORMATS["TXT (ABN AMRO)"]!.build([move(f, { cents: 185_000 })]));
    expect(ownBankState(f.db, f.proposalId)!.reopens).toBeUndefined();
    expect(answer(f, "not_paid")).toMatchObject({ ok: true, state: { state: "unpaid" } });
    expect(fileReadRefusal(f.db, f.proposalId, LATER)).not.toBeNull();
    await nothing(f);
  });

  it("without Purser's reference, from the supplier's account for exactly the amount: shown beside the bill, and nothing changes", async () => {
    const f = await filed(), txt = FORMATS["TXT (ABN AMRO)"]!, o = { settled: true, filed: true, booked_on: "2026-12-03" };
    const inv = { vendor: VENDOR, invoice_no: NO, currency: "EUR", total: "1850.00", issue_date: "2026-12-01", iban: SUPPLIER_IBAN };
    debit(f); await follow(f.db);
    // Before the payment, one cent off, and from someone else: not shown.
    read(f.db, txt.build([move(f, { cents: 185_000, day: "2026-12-02", e2e: null, text: "x" }), move(f, { cents: 184_999, day: "2026-12-05", e2e: null, text: "x" }), move(f, { cents: 185_000, day: "2026-12-05", e2e: null, text: "x", iban: STRANGER_IBAN })]));
    expect(unmatchedLines(f.db, inv, o)).toEqual([]);
    read(f.db, txt.build([move(f, { cents: 185_000, day: "2026-12-06", e2e: null, text: "Credit" })]));
    expect(unmatchedLines(f.db, inv, o)).toEqual([{ amount: "1850.00", currency: "EUR", on: "2026-12-06", back: true }]);
    // A bill that is not booked from its file shows no money in, and never as a payment of it.
    expect(unmatchedLines(f.db, inv, { settled: false, filed: true })).toEqual([]);
    expect(unmatchedLines(f.db, inv, { settled: false })).toEqual([]);
    for (const lang of ["en", "nl"] as const) expect(unmatchedWarning(unmatchedLines(f.db, inv, o)[0]!, lang)).toMatch(/2026-12-06.*(may have come back|kan teruggekomen zijn)/);
    await follow(f.db);
    expect([bill(f).status, balance(f.db, "1205"), ownBankState(f.db, f.proposalId)!.state]).toEqual(["paid", -185_000, "booked"]);
  });
});

describe("outside books are given back what they took, on the account it was booked on", () => {
  /** A sink that is down until `up`, and a bill it holds as paid through Airwallex (P-AWX) that came back since. */
  const held = async () => {
    const f = await filed(), took: ApEntry[][] = [], sink: BookkeepingSink = { name: "test-books", push: (e) => { took.push(e); } }, early = "2026-12-01T09:00:00.000Z";
    f.db.pragma("foreign_keys = OFF");
    const copy = (t: string, where: string, over: Record<string, unknown>) => {
      const row = { ...(f.db.prepare(`SELECT * FROM ${t} WHERE ${where}`).get() as Record<string, unknown>), ...over }, k = Object.keys(row);
      f.db.prepare(`INSERT INTO ${t} (${k.join(", ")}) VALUES (${k.map(() => "?").join(", ")})`).run(...Object.values(row));
    };
    copy("proposals", `proposal_id = '${f.proposalId}'`, { proposal_id: "P-AWX", terms_sha256: "a".repeat(64), kind: "supplier_payment", terms_json: JSON.stringify({ transfer_request_id: "req-awx" }) });
    copy("transfers", `request_id = '${f.requestId}'`, { request_id: "req-awx", transfer_id: "tr-awx", status: "FAILED", method: "LOCAL", invoice_no: "BTX-OLD" });
    f.db.pragma("foreign_keys = ON");
    audit(f.db, "awx-executor", "ap.status", AP, { from: "waiting_cfo", to: "paid", reason: "paid under P-AWX", proposal_id: "P-AWX" }, new Date(early));
    f.db.prepare("INSERT INTO ap_sink_events (invoice_id, event, sink, pushed_at) VALUES (?, 'payment', 'test-books', ?)").run(AP, early);
    return { f, took, sink };
  };
  const cameBack = (db: DB) => audit(db, "awx-executor", "transfer.returned_after_paid", "tr-awx", {}, new Date("2026-12-01T12:00:00Z"));
  const banks = (took: ApEntry[][]) => took.flat().filter((l) => /^12/.test(l.account)).map((l) => [l.event, l.account]);

  it("a payment through Airwallex that came back is taken back on 1200, never on the own bank's 1205", async () => {
    const { f, took, sink } = await held();
    // The ledger does not say yet that it came back: nothing is reversed on a guess.
    await follow(f.db, NOW, sink);
    expect(banks(took)).toEqual([]);
    cameBack(f.db);
    await follow(f.db, NOW, sink); await follow(f.db, NOW, sink);
    expect(banks(took)).toEqual([["return", "1200"]]);
  });

  it("booked by the own bank before the outside books took that return: the return first, then the payment on 1205", async () => {
    const { f, took, sink } = await held();
    cameBack(f.db); debit(f);
    await follow(f.db, LATER, sink); await follow(f.db, new Date("2026-12-11T07:00:00Z"), sink);
    expect(banks(took)).toEqual([["return", "1200"], ["payment", "1205"]]);
    back(f); await follow(f.db, new Date("2026-12-12T07:00:00Z"), sink);
    expect(banks(took).slice(2)).toEqual([["return", "1205"]]);
  });
});

describe("anything less than the exact line books nothing", () => {
  it.each<[string, Partial<Fill>, string]>([
    ["one cent more", { AMOUNT: "1850.01" }, "amount_mismatch"], ["one cent less", { AMOUNT: "1849.99" }, "amount_mismatch"],
    ["another currency", { CCY: "USD" }, "currency_mismatch"], ["another account", { CREDITOR_IBAN: STRANGER_IBAN }, "iban_mismatch"],
    ["not booked yet", { STATUS: "PDNG" }, "pending"], ["dated before the file was made", { DAY: "2026-11-20" }, "booked_before_file"],
    ["dated after today", { DAY: "2026-12-20" }, "dated_ahead"],
  ])("%s", async (_n, over, outcome) => {
    const f = await filed();
    expect(debit(f, over).lines[0]!.outcome).toBe(outcome);
    await nothing(f);
  });

  it("what an owner records of the bank is not the bank's line: it closes the file and books nothing", async () => {
    const f = await filed();
    debit(f, { CREDITOR_IBAN: STRANGER_IBAN });
    const flags = ownBankState(f.db, f.proposalId)!.lines!.map((l) => l.key);
    expect(clearOwnBankCheck(f.db, { proposal_id: f.proposalId, flags, answer: "paid", reason: "the bank confirmed it", by: "u-owner" }, LATER)).toMatchObject({ ok: true });
    expect(ownBankState(f.db, f.proposalId)!.state).toBe("confirmed");
    await nothing(f);
  });

  it("a booked line that names no day: no day is made up", async () => {
    const f = await filed();
    debit(f);
    const g = f.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'bank_statement_entries'").all() as { name: string }[];
    for (const t of g) f.db.exec(`DROP TRIGGER ${t.name}`);
    f.db.prepare("UPDATE bank_statement_entries SET booking_date = NULL").run();
    expect(ownBankState(f.db, f.proposalId)!.state).toBe("booked");
    await nothing(f);
  });

  it("one cent changed in the payout row after the signature: neither the bill nor the ledger follows", async () => {
    const f = await filed();
    debit(f);
    f.db.prepare("UPDATE transfers SET amount = '1850.01'").run();
    await nothing(f);
  });

  it("a bill with no line on any statement stays open", async () => { await nothing(await filed()); });
});
