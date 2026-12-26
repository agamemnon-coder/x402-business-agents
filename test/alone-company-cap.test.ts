// A company-wide cap on what code pays alone (security review, 30 November, finding 3). The split check adds up what code
// approved alone per payee, and velocity limits watched the metal and card rails only: an agent could pay many payees,
// each within the limit to pay alone, as fast as it liked. Now every supplier payment code would approve alone is also
// counted against company-wide totals across all payees, on Purser's own clock (when code approved each): an hourly and a
// daily amount (default 2x and 3x the limit to pay alone) and a number of bank payouts an hour (default 5). Over any of
// them the payment goes to the CFO, with the reason, recorded. CFO policy: raising or removing a cap loosens (Face ID).
// Breaks if code pays past a company-wide cap, if a payment within them is held, or if the caps stop following the policy.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { aloneCaps, ALONE_CAP_HELD, useGatewayAloneCap } from "../src/policy/aloneCap.js";
import { currentPolicy, loosens } from "../src/policy/rules.js";

const T0 = new Date("2026-11-20T10:00:00Z");
const LIMIT = { currency: "EUR", amount: "500.00" };
const set = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, T0.toISOString());

function world(): DB {
  const db = openDb(":memory:");
  setSystemDefaultAloneLimit(db, LIMIT.amount, T0);
  // The test sets its own value: a first payment to a payee is not held here, so only the company-wide caps speak.
  set(db, "approval.anomaly_first_eur", "");
  set(db, "approval.anomaly_new_payee_eur", "");
  return db;
}
let n = 0;
function pay(db: DB, amount: string, at: Date, payee = `Supplier ${++n}`): { ok: true } | { ok: false; reason: string; code?: string } {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-30T11:00:00Z", amount, currency: "EUR", vendor: payee, beneficiary_name: payee, beneficiary_id: `ben_${payee.replace(/\W/g, "")}` } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, at);
  return approveWithinLimit(db, { proposalId: id, limit: LIMIT, rule: "within the limit", agent: "treasury" }, at);
}
const minutes = (m: number) => new Date(T0.getTime() + m * 60_000);

describe("what the bank gateway pays without a signature (worker/src/awxProof.ts)", () => {
  const big = { currency: "EUR", amount: "5000.00" };
  const alone = (db: DB, amount: string, at: Date) => {
    const id = nextProposalId(db), payee = `Supplier ${++n}`;
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-30T11:00:00Z", amount, currency: "EUR", vendor: payee, beneficiary_name: payee, beneficiary_id: `ben-${n}`, invoice_no: `INV-${n}`, reference: `INV-${n}` } as unknown as Terms, createdBy: "treasury" }, at);
    return approveWithinLimit(db, { proposalId: id, limit: big, rule: "within the limit", agent: "treasury" }, at);
  };
  const wide = () => {
    const db = openDb(":memory:");
    setSystemDefaultAloneLimit(db, big.amount, T0);
    for (const [k, v] of [["approval.anomaly_first_eur", ""], ["approval.anomaly_new_payee_eur", ""], ["ap.alone_hour_eur", "90000.00"], ["ap.alone_day_eur", "90000.00"], ["ap.alone_hour_count", "50"]] as const) set(db, k, v);
    useGatewayAloneCap(db, () => true);
    return db;
  };
  it("a higher limit of the company does not pass it: the payment goes to the CFO before anything is sent", () => {
    const db = wide();
    expect(alone(db, "2500.00", minutes(0))).toEqual({ ok: true });
    expect(alone(db, "2500.01", minutes(1))).toMatchObject({ ok: false, code: "cap", reason: expect.stringMatching(/no more than EUR 2500\.00 a payment through without a signature: the CFO signs it/) });
  });
  it("nor its day", () => {
    const db = wide();
    for (let k = 0; k < 4; k++) expect(alone(db, "2500.00", minutes(k * 80))).toEqual({ ok: true });
    expect(alone(db, "0.01", minutes(400))).toMatchObject({ ok: false, code: "cap", reason: expect.stringMatching(/no more than EUR 10000\.00 a day/) });
    expect(alone(db, "0.01", minutes(26 * 60 + 300))).toEqual({ ok: true });
  });
});

describe("the company-wide cap on payments code approves alone", () => {
  it("is CFO policy, by default 2x the limit an hour, 3x a day and 5 bank payouts an hour; raising or removing loosens", () => {
    const db = world();
    expect(aloneCaps(db, LIMIT)).toEqual({ hourCents: 100_000, dayCents: 150_000, hourCount: 5 });
    const shown = currentPolicy(db).filter((e) => e.key.startsWith("ap.alone_"));
    expect(shown.map((e) => e.key)).toEqual(expect.arrayContaining(["ap.alone_hour_eur", "ap.alone_day_eur", "ap.alone_hour_count"]));
    expect(shown.find((e) => e.key === "ap.alone_day_eur")!.display).toMatch(/3x the limit to pay alone/);
    set(db, "ap.alone_day_eur", "4000.00");
    expect(aloneCaps(db, LIMIT).dayCents).toBe(400_000);
    expect(loosens({ key: "ap.alone_day_eur", from: "", to: "4000.00" })).toBe(true);
    expect(loosens({ key: "ap.alone_day_eur", from: "4000.00", to: "" })).toBe(true);
    expect(loosens({ key: "ap.alone_day_eur", from: "4000.00", to: "900.00" })).toBe(false);
    expect(loosens({ key: "ap.alone_hour_count", from: "5", to: "10" })).toBe(true);
    expect(loosens({ key: "ap.alone_hour_count", from: "5", to: "3" })).toBe(false);
  });

  it("across payees: past the hourly amount, then the daily amount, the payment goes to the CFO with the reason, recorded", () => {
    const db = world();
    expect(pay(db, "450.00", minutes(0))).toEqual({ ok: true });
    expect(pay(db, "450.00", minutes(5))).toEqual({ ok: true });
    // Each within the limit and to a payee never paid before: only the company-wide hour stops it (900 + 450 > 1000).
    expect(pay(db, "450.00", minutes(10))).toMatchObject({ ok: false, code: "cap", reason: expect.stringMatching(/EUR 1350\.00 approved alone in the last hour across all payees, above the company's EUR 1000\.00/) });
    // An hour on, the hour is free again, but the day is not: 900 + 450 + 450 > 1500.
    expect(pay(db, "450.00", minutes(70))).toEqual({ ok: true });
    expect(pay(db, "450.00", minutes(140))).toMatchObject({ ok: false, code: "cap", reason: expect.stringMatching(/in the last 24 hours across all payees, above the company's EUR 1500\.00/) });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(ALONE_CAP_HELD)).toEqual({ n: 2 });
    // A day later, it pays alone again.
    expect(pay(db, "450.00", minutes(60 * 25))).toEqual({ ok: true });
  });

  it("bank payout velocity: more than 5 payments approved alone in an hour go to the CFO, however small", () => {
    const db = world();
    for (let i = 0; i < 5; i++) expect(pay(db, "10.00", minutes(i))).toEqual({ ok: true });
    expect(pay(db, "10.00", minutes(6))).toMatchObject({ ok: false, code: "cap", reason: expect.stringMatching(/6 payments approved alone within an hour, the company's limit is 5/) });
    expect(pay(db, "10.00", minutes(61))).toEqual({ ok: true });
  });

  it("follows the policy: a higher cap pays more alone", () => {
    const db = world();
    set(db, "ap.alone_hour_eur", "5000.00");
    set(db, "ap.alone_day_eur", "5000.00");
    for (let i = 0; i < 4; i++) expect(pay(db, "450.00", minutes(i))).toEqual({ ok: true });
  });
});
