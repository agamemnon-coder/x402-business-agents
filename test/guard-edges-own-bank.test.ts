// The edges of paying from the company's own bank (src/payouts/ownBank.ts), 24 Dec 2026: each case was found by breaking
// a guard on purpose and seeing no test fail. What is refused before anything is planned (no valid IBAN, a blocked or
// changed payee, the emergency stop, a payout already on the ledger, a "not theirs" from the payee's bank, and a ledger
// row that is another version of this invoice in any one field); what the page says when a bank's lines and an owner's
// answers disagree; and that a line which came in since is never cleared unseen. Documentation IBANs, test money, no network.
import { beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { sha256Hex } from "../src/lib/terms.js";
import { clearOwnBankCheck, fileReadRefusal, openFlags, ownBankState, planFromOwnBank, reopens } from "../src/payouts/ownBank.js";
import { planRequestId } from "../src/payouts/requestId.js";
import { guardKeys } from "../src/policy/guardHold.js";
import { ensureVopTables } from "../src/policy/vop.js";
import { bankFileCompany, filedBankPayout, STRANGER_IBAN, SUPPLIER_IBAN } from "./support/bankFileLedger.js";

const NOW = new Date("2026-12-02T10:00:00Z");
const TEXT = "Invoice BTX-2026-12 of Bergtex Textil GmbH, EUR 1850.00";
const INV = { invoice_no: "BTX-2026-12", vendor: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR", due_date: "2026-12-10", iban: SUPPLIER_IBAN, bic: "COBADEFFXXX", reference: "RF18 BTX 2026 12" };
const rail = { findTransferByRequestIdStrict: () => { throw new Error("not asked"); } } as never;
let db: DB;
const set = (key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());
const proposals = () => (db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n;

describe("planning from the company's own bank: refused before anything is filed", () => {
  const plan = (over: Partial<typeof INV> = {}) => planFromOwnBank(db, rail, { ...INV, ...over }, TEXT, undefined, NOW);
  const refused = async (reason: RegExp, over: Partial<typeof INV> = {}) => {
    const r = await plan(over);
    expect(r).toMatchObject({ kind: "escalated", reason: expect.stringMatching(reason) as string });
    expect(proposals()).toBe(0);
  };
  beforeEach(async () => {
    db = openDb(":memory:");
    db.pragma("foreign_keys = OFF");
    await bankFileCompany(db, NOW);
    db.prepare("DELETE FROM invoices").run(); // the bill reaches the ledger through the plan itself
  });
  /** The supplier as one added through the inbox, with its account on file (src/payouts/plan.ts payoutBeneficiary). */
  const addedSupplier = () => db.prepare("UPDATE beneficiaries SET details_json = ? WHERE beneficiary_id = 'ben-bf-1'")
    .run(JSON.stringify({ country: "DE", method: "LOCAL", clearing: null, account: SUPPLIER_IBAN, account_key_sha256: ibanSha(SUPPLIER_IBAN) }));

  it("the same bill with nothing wrong is planned (so the refusals below are each about their one thing)", async () => {
    expect(await plan()).toMatchObject({ kind: "proposed", terms: { amount: "1850.00" } });
    expect(proposals()).toBe(1);
  });

  it("an IBAN with a wrong checksum, or none", async () => {
    await refused(/shows no valid IBAN/, { iban: `${SUPPLIER_IBAN.slice(0, -1)}1` });
    await refused(/shows no valid IBAN/, { iban: "" });
  });

  it("an account that is not the one on file for this supplier, in the invoice check's own words", async () => {
    const r = await plan({ iban: STRANGER_IBAN });
    expect(r).toMatchObject({ kind: "escalated", reason: expect.stringMatching(/fraud/) as string, fraud: { blocked: true } });
    expect(proposals()).toBe(0);
  });

  it("a supplier added through the inbox: blocked by the policy, or during the emergency stop", async () => {
    addedSupplier();
    set(`counterparty:${INV.vendor}`, "blocked");
    await refused(/^Bergtex Textil GmbH is blocked by the CFO policy$/);
    set(`counterparty:${INV.vendor}`, "allowed");
    set("freeze", "on");
    await refused(/^the CFO pulled the emergency stop$/);
    set("freeze", "off");
    expect(await plan()).toMatchObject({ kind: "proposed" });
  });

  it("a payout already on the ledger under the request id this plan would use", async () => {
    const id = planRequestId(db, { invoice_no: INV.invoice_no, vendor: INV.vendor });
    if (!id.ok) throw new Error(id.reason);
    db.prepare("INSERT INTO audit_log (ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES ('x', 'system', 'transfer.ledger_behind', ?, '{}', 'p', 'h')").run(id.requestId);
    await refused(/Airwallex already holds a later attempt of this bill/);
  });

  it("the payee's bank answered that the name is not this account's", async () => {
    ensureVopTables(db);
    db.prepare("INSERT INTO vop_checks (check_id, vendor, account_sha256, account_last4, result, provider, provider_ref, checked_by, checked_at) VALUES ('VC-1', ?, ?, '3000', 'no_match', 'test', 'ref', 'max', ?)").run(INV.vendor, ibanSha(SUPPLIER_IBAN), NOW.toISOString());
    await refused(/answered that this name does not belong to this account/);
  });

  // The proposal takes its amount and account from the ledger's row, so that row must be this very invoice.
  it.each([["vendor", "Bergtex Textil"], ["amount", "1850.01"], ["currency", "USD"], ["due_date", "2026-12-11"], ["iban_sha256", ibanSha(STRANGER_IBAN)], ["beneficiary_id", "ben-other"], ["doc_sha256", sha256Hex("another document")]])(
    "a ledger row of this invoice with another %s: no file from it", async (field, value) => {
      const row: Record<string, string> = { invoice_no: INV.invoice_no, vendor: INV.vendor, amount: INV.amount, currency: "EUR", due_date: INV.due_date, iban_sha256: ibanSha(SUPPLIER_IBAN), bic: INV.bic, beneficiary_id: "ben-bf-1", doc_sha256: sha256Hex(TEXT), extracted_json: JSON.stringify(INV), status: "RECEIVED", [field]: value };
      const put = () => db.prepare(`INSERT INTO invoices (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
      put();
      // A request for it that was signed and ran out: what it said may still be paid, so its row stays.
      db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-OLD', 'invoice_payment', ?, 'old', 'treasury', 'EXPIRED', '2026-12-01T10:00:00.000Z', '2026-12-01T09:00:00.000Z')").run(JSON.stringify({ invoice_no: INV.invoice_no }));
      db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES ('P-OLD', 'APPROVED', 'old', 'cfo', 'passkey', '', '2026-12-01T09:30:00.000Z')").run();
      expect(await plan()).toMatchObject({ kind: "escalated", reason: expect.stringMatching(/hold an earlier version of this invoice/) as string });
      expect(proposals()).toBe(1);
      expect(db.prepare(`SELECT ${field} AS v FROM invoices WHERE invoice_no = ?`).get(INV.invoice_no)).toEqual({ v: value });
    });
});

describe("a filed bank file: the bank's lines and the owner's answers", () => {
  let id: string;
  beforeEach(async () => {
    db = openDb(":memory:");
    const phone = await bankFileCompany(db, NOW);
    id = (await filedBankPayout(db, phone, NOW)).proposalId;
    db.pragma("foreign_keys = OFF");
  });
  const at = (hour: number) => `2026-12-05T${String(hour).padStart(2, "0")}:00:00.000Z`;
  /** One line of a statement as src/payouts/statementRecon.ts records it. */
  const line = (key: string, outcome: string, hour: number) =>
    db.prepare("INSERT INTO bank_statement_entries (entry_key, statement_sha256, stmt_id, proposal_id, outcome, entry_status, credit_debit, reversal, amount_cents, currency, booking_date, remittance, detail, content_sha256, recorded_at) VALUES (?, 's', 'st', ?, ?, 'BOOK', 'DBIT', 0, 185000, 'EUR', '2026-12-05', '', ?, ?, ?)").run(key, id, outcome, `line ${key}`, key, at(hour));
  const say = (answer: "paid" | "not_paid", flags: string[], hour: number) => clearOwnBankCheck(db, { proposal_id: id, flags, answer, reason: "asked the bank", by: "u_owner" }, new Date(at(hour)));
  const state = () => ownBankState(db, id)!.state;

  it("a line that came in since the owner looked: nothing is cleared, and the file stays closed", () => {
    line("k1", "amount_mismatch", 8);
    line("k2", "duplicate_booking", 9);
    expect(say("paid", ["k1"], 10)).toEqual({ ok: false, reason: "another bank statement line came in since: read it first" });
    expect(say("not_paid", [], 10)).toMatchObject({ ok: false });
    expect(openFlags(db, id, "paid").map((f) => f.key)).toEqual(["k1", "k2"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bank_statement_clears").get()).toEqual({ n: 0 });
    expect(fileReadRefusal(db, id, NOW)).toMatch(/shows something else than was signed/);
    expect(say("paid", ["k1", "k2"], 10)).toMatchObject({ ok: true, state: { state: "confirmed" } });
  });

  it("money returned stands after an owner's earlier \"paid\", and gives way to a later one", () => {
    line("k1", "amount_mismatch", 8);
    expect(say("paid", ["k1"], 9)).toMatchObject({ ok: true });
    line("k2", "returned", 10);
    expect(ownBankState(db, id)).toMatchObject({ state: "returned", on: "2026-12-05" });
    line("k3", "return_reversed", 11);
    expect(state()).toBe("check");
    expect(say("paid", ["k3"], 12)).toMatchObject({ ok: true, state: { state: "confirmed" } });
    expect(fileReadRefusal(db, id, NOW)).toMatch(/an owner recorded that your bank paid this/);
  });

  it("booked wins over an earlier pending line, also once an owner has said \"not paid\"", () => {
    line("k1", "pending", 8);
    expect(state()).toBe("pending");
    line("k2", "booked", 9);
    expect(state()).toBe("booked");
    line("k3", "amount_mismatch", 10);
    expect(say("not_paid", ["k3"], 11)).toMatchObject({ ok: true });
    // Not "pending" again, though a new pending line came after the answer: a booked line is on record.
    line("k4", "pending", 12);
    expect(state()).toBe("unpaid");
    expect(fileReadRefusal(db, id, NOW)).toMatch(/already shows this payment/);
  });

  it("a second flag after an answered one: \"not paid\" hands the file out only when no other line keeps it closed", () => {
    line("k1", "amount_mismatch", 8);
    expect(say("not_paid", ["k1"], 9)).toMatchObject({ ok: true, state: { state: "filed", reopened: true } });
    expect(fileReadRefusal(db, id, NOW)).toBeNull();
    line("k2", "currency_mismatch", 10);
    expect(reopens(db, id)).toBe(true); // k1 was answered "not paid", k2 asks: nothing else keeps it closed
    expect(ownBankState(db, id)).toMatchObject({ state: "check", flag: "currency_mismatch", reopens: true });
    // Answering k2 corrects nothing that was said before; putting both right does, and says so.
    expect(say("not_paid", ["k2"], 11)).toMatchObject({ ok: true });
    const cleared = () => (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'bank_statement.check_cleared' ORDER BY seq").all() as { payload_json: string }[]).map((r) => (JSON.parse(r.payload_json) as { corrects?: string }).corrects);
    expect(cleared()).toEqual([undefined, undefined]);
    expect(say("paid", ["k1", "k2"], 12)).toMatchObject({ ok: true, state: { state: "confirmed" } });
    expect(cleared()).toEqual([undefined, undefined, "not_paid"]);
  });

  it("a payment Sentinel Guard holds: the file is not handed out until a person lifts it", () => {
    expect(fileReadRefusal(db, id, NOW)).toBeNull();
    set(guardKeys.hold(id), "on");
    expect(fileReadRefusal(db, id, NOW)).toMatch(/^held by Sentinel Guard .*the file is not handed out until then$/);
  });
});
