// Structuring (salami) detection (src/policy/structuringCore.ts, the pure rule; src/policy/structuring.ts, its reading of
// the ledger; asked by approveWithinLimit in src/policy/approvals.ts, the one place code approves a payment without a
// person, on the runner and in Purser Cloud's engine alike). Payments each within the limit to pay alone, to one payee or
// to a cluster of payees (one account, or all added recently), whose total within the CFO's window
// (ap.structuring_hours, default 72) passes the limit: the next one goes to the CFO, never paid alone. Each refusal has its
// non-refusal beside it; amounts are integer cents; another company's payments never count. Offline, test money only.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { loosens } from "../src/policy/loosens.js";
import { currentPolicy } from "../src/policy/rules.js";
import { STRUCTURING_HELD, structuringHours } from "../src/policy/structuring.js";
import { structuringFinding, type PayeeProfile, type WindowPayment } from "../src/policy/structuringCore.js";
import { testCompanyDefaults } from "./support/testDefaults.js";

const HOUR = 3_600_000;
const T0 = new Date("2026-11-20T10:00:00Z");
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const LIMIT = { currency: "EUR", amount: "500.00" };
const sha = (s: string) => createHash("sha256").update(s.replace(/\s+/g, "").toUpperCase()).digest("hex");

describe("the pure rule", () => {
  const me: PayeeProfile = { accountSha256: "acct-a", addedAt: null };
  const past = (over: Partial<WindowPayment>): WindowPayment => ({ samePayee: false, accountSha256: "acct-z", addedAt: null, cents: 30_000, at: T0.getTime() - HOUR, ...over });
  const ask = (history: WindowPayment[], cents = 30_000, payment: Partial<typeof me> = {}) =>
    structuringFinding({ payment: { ...me, ...payment, cents }, history, limitCents: 50_000, now: T0.getTime(), windowMs: 72 * HOUR });

  it("one payee: parts each within the limit that pass it together go to the CFO; parts that stay within it do not", () => {
    expect(ask([past({ samePayee: true })])).toEqual({ scope: "same_payee", count: 1, windowCents: 30_000, totalCents: 60_000, limitCents: 50_000 });
    expect(ask([past({ samePayee: true, cents: 20_000 })])).toBeNull();
    expect(ask([past({ samePayee: false })])).toBeNull();
  });

  it("a cluster: one account, or payees all added within the window", () => {
    expect(ask([past({ accountSha256: "acct-a" })])?.scope).toBe("shared_account");
    const fresh = T0.getTime() - 2 * HOUR;
    expect(ask([past({ addedAt: fresh })], 30_000, { addedAt: fresh })?.scope).toBe("new_payees");
    // Not a cluster: only one of them is new, or neither names an account.
    expect(ask([past({ addedAt: fresh })])).toBeNull();
    expect(ask([past({ addedAt: T0.getTime() - 100 * HOUR })], 30_000, { addedAt: fresh })).toBeNull();
    expect(ask([past({ accountSha256: null })], 30_000, { accountSha256: null })).toBeNull();
  });

  it("the window: a payment approved exactly at its start is out, one a millisecond later is in", () => {
    const start = T0.getTime() - 72 * HOUR;
    expect(ask([past({ samePayee: true, at: start })])).toBeNull();
    expect(ask([past({ samePayee: true, at: start + 1 })])?.scope).toBe("same_payee");
    // Nor one after now (a clock that ran ahead).
    expect(ask([past({ samePayee: true, at: T0.getTime() + 1 })])).toBeNull();
  });

  it("integer cents: up to the limit to the cent is within it, one cent more is not; a part above the limit is no part of it", () => {
    expect(ask([past({ samePayee: true, cents: 25_001 })], 24_999)).toBeNull();
    expect(ask([past({ samePayee: true, cents: 25_001 })], 25_000)).toMatchObject({ totalCents: 50_001 });
    expect(ask([past({ samePayee: true, cents: 50_001 })])).toBeNull();
    // Amounts that are not whole cents above zero hold nothing here (approveWithinLimit refuses those itself).
    expect(ask([past({ samePayee: true, cents: 300.5 })])).toBeNull();
    expect(ask([past({ samePayee: true })], 0.5)).toBeNull();
  });

  it("only ever holds: the answer is a reason to send to the CFO, or nothing", () => {
    expect(ask([])).toBeNull();
  });

  it("a payment that is not the same payee and shares no account matches nothing", () => {
    expect(ask([past({ samePayee: false, accountSha256: null })], 30_000, { accountSha256: null })).toBeNull();
  });
});

// ── On the ledger: approveWithinLimit ──

function world(): DB {
  const db = permitTypedApprovals(openDb(":memory:"));
  testCompanyDefaults(db); // the first-payment, new-payee and company-wide caps off: the structuring check speaks alone
  setSystemDefaultAloneLimit(db, LIMIT.amount, T0);
  return db;
}
function payee(db: DB, id: string, iban: string, o: { addedAt?: Date } = {}): void {
  const name = `Supplier ${id}`;
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, 'TESTDEFFXXX', 'EUR', 'SWIFT')").run(id, name, iban.slice(-4), sha(iban));
  // The full account is kept where it was requested (payee_adds), as src/ap/vendors.ts keeps it.
  db.prepare("INSERT INTO payee_adds (add_id, vendor, iban, bic, requested_by, status, created_at) VALUES (?, ?, ?, 'TESTDEFFXXX', 'treasury', 'APPLIED', ?)").run(`N-${id}`, name, iban, T0.toISOString());
  if (o.addedAt) audit(db, "awx-executor", "payee.added", `N-${id}`, { vendor: name, beneficiary_id: id }, o.addedAt);
}
let seq = 0;
function file(db: DB, ben: string, amount: string, when: Date): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2027-01-30T11:00:00Z", amount, currency: "EUR", vendor: `Supplier ${ben}`, beneficiary_name: `Supplier ${ben}`, beneficiary_id: ben, invoice_no: `INV-${++seq}` } as Terms;
  createProposal(db, { terms, createdBy: "payer" }, when);
  return id;
}
const alone = (db: DB, ben: string, amount: string, when: Date) => approveWithinLimit(db, { proposalId: file(db, ben, amount, when), limit: LIMIT, rule: "within the limit", agent: "payer" }, when);
/** A payment the CFO approved (any approval counts, not only code's): the split check counts only code's. */
function signed(db: DB, ben: string, amount: string, when: Date): void {
  const id = file(db, ben, amount, when);
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, when);
}
const held = (db: DB) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").all(STRUCTURING_HELD) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as { scope: string });

describe("approveWithinLimit: structuring across one payee", () => {
  it("parts the CFO signed and a part code would pay alone, together past the limit: the CFO signs it, recorded", () => {
    const db = world();
    payee(db, "ben_a", "NL91ABNA0417164300");
    signed(db, "ben_a", "300.00", at(0));
    expect(alone(db, "ben_a", "300.00", at(24))).toMatchObject({ ok: false, code: "structuring", reason: expect.stringMatching(/structuring: 1 payment each within the limit to the same payee in the last 72 hours \(EUR 300\.00\), with this one EUR 600\.00, above the EUR 500\.00/) });
    expect(held(db)).toEqual([expect.objectContaining({ scope: "same_payee" })]);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0002'").get()).toEqual({ status: "PENDING_APPROVAL" });
  });

  it("a file for the company's own bank to the same payee counts as well (22 Dec 2026)", () => {
    const db = world();
    payee(db, "ben_a", "NL91ABNA0417164300");
    const id = nextProposalId(db);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "bank_file_payment", proposal_id: id, expires_at: "2027-01-30T11:00:00Z", amount: "300.00", currency: "EUR", vendor: "Supplier by another name", creditor: { beneficiary_id: "ben_a", name: "Supplier ben_a" }, invoice_no: "INV-FILE" } as unknown as Terms, createdBy: "payer" }, at(0));
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
    decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, at(0));
    expect(alone(db, "ben_a", "300.00", at(24))).toMatchObject({ ok: false, code: "structuring" });
    expect(held(db)).toEqual([expect.objectContaining({ scope: "same_payee" })]);
  });

  it("within the limit together, or past the window, it is paid alone as before", () => {
    const db = world();
    payee(db, "ben_a", "NL91ABNA0417164300");
    signed(db, "ben_a", "300.00", at(0));
    expect(alone(db, "ben_a", "200.00", at(24))).toEqual({ ok: true });
    const later = world();
    payee(later, "ben_a", "NL91ABNA0417164300");
    signed(later, "ben_a", "300.00", at(0));
    expect(alone(later, "ben_a", "300.00", at(73))).toEqual({ ok: true });
  });

  it("the window's boundary, on Purser's clock: approved exactly 72 hours before is out, a minute less is in", () => {
    const edge = world();
    payee(edge, "ben_a", "NL91ABNA0417164300");
    signed(edge, "ben_a", "300.00", at(0));
    expect(alone(edge, "ben_a", "300.00", at(72))).toEqual({ ok: true });
    const inside = world();
    payee(inside, "ben_a", "NL91ABNA0417164300");
    signed(inside, "ben_a", "300.00", at(0));
    expect(alone(inside, "ben_a", "300.00", new Date(at(72).getTime() - 60_000))).toMatchObject({ ok: false, code: "structuring" });
  });

  it("integer cents: EUR 250.01 and EUR 249.99 make the limit exactly and pass; EUR 250.01 and EUR 250.00 do not", () => {
    const db = world();
    payee(db, "ben_a", "NL91ABNA0417164300");
    signed(db, "ben_a", "250.01", at(0));
    expect(alone(db, "ben_a", "249.99", at(1))).toEqual({ ok: true });
    const over = world();
    payee(over, "ben_a", "NL91ABNA0417164300");
    signed(over, "ben_a", "250.01", at(0));
    expect(alone(over, "ben_a", "250.00", at(1))).toMatchObject({ ok: false, code: "structuring", reason: expect.stringMatching(/EUR 500\.01/) });
  });
});

describe("approveWithinLimit: the same payee is samePayee's, and only the limit's currency is summed", () => {
  /** A payment by the terms given (no beneficiary unless named), approved by the CFO or by code. */
  function pay(db: DB, extra: Record<string, unknown>, when: Date, by: "cfo" | "code") {
    const id = nextProposalId(db);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2027-01-30T11:00:00Z", amount: "300.00", currency: "EUR", invoice_no: `INV-${++seq}`, ...extra } as Terms, createdBy: "payer" }, when);
    if (by === "code") return approveWithinLimit(db, { proposalId: id, limit: LIMIT, rule: "within the limit", agent: "payer" }, when);
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
    decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, when);
    return { ok: true as const };
  }

  it("a supplier named without a beneficiary is the same payee by its name, as the split check reads it", () => {
    const db = world();
    pay(db, { vendor: "Zeeland Verpakkingen B.V." }, at(0), "cfo");
    expect(pay(db, { vendor: "Zeeland Verpakkingen B.V." }, at(1), "code")).toMatchObject({ ok: false, code: "structuring", reason: expect.stringMatching(/to the same payee/) });
  });

  it("terms that name neither a beneficiary nor a supplier are no one's: never the same payee", () => {
    const db = world();
    pay(db, {}, at(0), "cfo");
    expect(pay(db, {}, at(1), "code")).toEqual({ ok: true });
  });

  it("a payment in another currency than the limit's is not summed", () => {
    const db = world();
    pay(db, { vendor: "Zeeland Verpakkingen B.V.", currency: "USD" }, at(0), "cfo");
    expect(pay(db, { vendor: "Zeeland Verpakkingen B.V." }, at(1), "code")).toEqual({ ok: true });
  });
});

describe("approveWithinLimit: structuring across a cluster of payees", () => {
  it("two payees paid to one account (a shared creditor IBAN): the second goes to the CFO", () => {
    const db = world();
    payee(db, "ben_a", "NL91ABNA0417164300");
    payee(db, "ben_b", "NL91ABNA0417164300");
    expect(alone(db, "ben_a", "300.00", at(0))).toEqual({ ok: true });
    expect(alone(db, "ben_b", "300.00", at(2))).toMatchObject({ ok: false, code: "structuring", reason: expect.stringMatching(/to payees paid to the same bank account/) });
  });

  it("not a cluster: two payees at the same bank code with different accounts, both on file longer than the window", () => {
    // Every supplier at one bank (an NL IBAN names only the bank, INGB here) is not one payee: each is paid alone.
    const db = world();
    payee(db, "ben_a", "NL69INGB0123456789", { addedAt: at(-500) });
    payee(db, "ben_b", "NL20INGB0001234567", { addedAt: at(-400) });
    expect(alone(db, "ben_a", "300.00", at(0))).toEqual({ ok: true });
    expect(alone(db, "ben_b", "300.00", at(2))).toEqual({ ok: true });
    expect(held(db)).toEqual([]);
  });

  it("new payees, each added within the window, at different banks: the second goes to the CFO", () => {
    const db = world();
    payee(db, "ben_a", "NL91ABNA0417164300", { addedAt: at(-5) });
    payee(db, "ben_b", "DE89370400440532013000", { addedAt: at(-4) });
    expect(alone(db, "ben_a", "300.00", at(0))).toEqual({ ok: true });
    expect(alone(db, "ben_b", "300.00", at(2))).toMatchObject({ ok: false, code: "structuring", reason: expect.stringMatching(/payees all added within the window/) });
  });

  it("not a cluster: different accounts, banks, and one payee long on file, are each paid alone", () => {
    const db = world();
    payee(db, "ben_a", "NL91ABNA0417164300", { addedAt: at(-5) });
    payee(db, "ben_b", "DE89370400440532013000");
    payee(db, "ben_c", "FR1420041010050500013M02606", { addedAt: at(-500) });
    expect(alone(db, "ben_a", "300.00", at(0))).toEqual({ ok: true });
    expect(alone(db, "ben_b", "300.00", at(1))).toEqual({ ok: true });
    expect(alone(db, "ben_c", "300.00", at(2))).toEqual({ ok: true });
    expect(held(db)).toEqual([]);
  });
});

describe("tenant isolation", () => {
  it("another company's payments to the same payee and account never count: each company is its own ledger", () => {
    const acme = world(), other = world();
    for (const db of [acme, other]) payee(db, "ben_a", "NL91ABNA0417164300");
    signed(acme, "ben_a", "300.00", at(0));
    expect(alone(acme, "ben_a", "300.00", at(1))).toMatchObject({ ok: false, code: "structuring" });
    expect(alone(other, "ben_a", "300.00", at(1))).toEqual({ ok: true });
  });
});

describe("the CFO's window", () => {
  it("is CFO policy, 72 hours by default, shown with the limit to pay alone; shorter loosens, longer tightens", () => {
    const db = world();
    expect(structuringHours(db)).toBe(72);
    expect(currentPolicy(db).find((e) => e.key === "ap.structuring_hours")).toMatchObject({ value: "72", display: "72 hours (the default)" });
    expect(loosens({ key: "ap.structuring_hours", from: "72", to: "24" })).toBe(true);
    expect(loosens({ key: "ap.structuring_hours", from: "72", to: "168" })).toBe(false);
    expect(loosens({ key: "ap.structuring_hours", from: "72", to: "nonsense" })).toBe(true);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('ap.structuring_hours', 'nonsense', ?)").run(T0.toISOString());
    expect(structuringHours(db)).toBe(72); // an unreadable value never shortens the window
  });

  it("a shorter window the CFO signed lets a payment through that the default holds; a longer one holds more", () => {
    const short = world();
    short.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('ap.structuring_hours', '24', ?)").run(T0.toISOString());
    payee(short, "ben_a", "NL91ABNA0417164300");
    signed(short, "ben_a", "300.00", at(0));
    expect(alone(short, "ben_a", "300.00", at(30))).toEqual({ ok: true });
    const long = world();
    long.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('ap.structuring_hours', '168', ?)").run(T0.toISOString());
    payee(long, "ben_a", "NL91ABNA0417164300");
    signed(long, "ben_a", "300.00", at(0));
    expect(alone(long, "ben_a", "300.00", at(100))).toMatchObject({ ok: false, code: "structuring" });
  });
});
