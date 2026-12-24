// The worst case of the limit agents pay alone (24 Dec 2026, src/policy/worstCase.ts). First what must never happen: that
// code decides on more in a day than the screen said, however it tries; that a limit nobody signed, or a value that is no
// amount, gives a figure; that it changes anything. Then the figures themselves.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { switchPracticeLimitOn } from "../src/policy/practiceAlone.js";
import { practiceCase, worstCase } from "../src/policy/worstCase.js";

const T0 = new Date("2026-11-20T10:00:00Z"), LIMIT = { currency: "EUR", amount: "500.00" };
const set = (db: DB, key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, T0.toISOString());
function world(): DB {
  const db = openDb(":memory:");
  setSystemDefaultAloneLimit(db, LIMIT.amount, T0);
  set(db, "approval.anomaly_first_eur", ""); set(db, "approval.anomaly_new_payee_eur", "");
  return db;
}
let n = 0;
/** One payment of `eur` to a new supplier at `at`; the euros code let go alone. */
function pay(db: DB, eur: number, at: Date): number {
  const id = nextProposalId(db), payee = `Supplier ${++n}`, amount = eur.toFixed(2);
  const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2027-12-30T11:00:00Z", amount, currency: "EUR", vendor: payee, beneficiary_name: payee, beneficiary_id: `ben_${n}`, method: "LOCAL", transfer_request_id: `r-${n}` } as unknown as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, at);
  return approveWithinLimit(db, { proposalId: id, limit: LIMIT, rule: "within the limit", agent: "treasury" }, at).ok ? eur : 0;
}
/** A day of an agent that pays the most it can, every half hour, each to another supplier. */
function worstDay(db: DB): number {
  let out = 0;
  for (let m = 0; m < 24 * 60; m += 30) for (const eur of [500, 500, 100]) out += pay(db, eur, new Date(T0.getTime() + m * 60_000));
  return out;
}

describe("the refusals", () => {
  it("no day an agent can make goes past the figure: the default caps, a cap of the company's own, and a low count", () => {
    for (const own of [{}, { "ap.alone_day_eur": "2300.00", "ap.alone_hour_eur": "900.00" }, { "ap.alone_day_eur": "90000.00", "ap.alone_hour_eur": "90000.00", "ap.alone_hour_count": "3" }] as Record<string, string>[]) {
      const db = world();
      for (const [k, v] of Object.entries(own)) set(db, k, v);
      const said = Number(worstCase(db)!.day), out = worstDay(db);
      expect(out, JSON.stringify(own)).toBeGreaterThan(0);
      expect(out, JSON.stringify(own)).toBeLessThanOrEqual(said);
    }
  });

  it("without a limit on record there is nothing to say: a setting written by hand gives no figure", () => {
    const db = openDb(":memory:");
    expect(worstCase(db)).toBeNull();
    set(db, "ap.alone_eur", "9000.00");
    expect(worstCase(db)).toBeNull();
    expect(worstCase(world(), { "ap.alone_eur": "" })).toBeNull();
    expect(worstCase(world(), { "ap.alone_eur": "0" })).toBeNull();
  });

  it("another key, or a value that is no amount, is refused; and asking changes nothing", () => {
    const db = world(), before = db.prepare("SELECT COUNT(*) AS n FROM audit_log").get();
    for (const bad of [{ freeze: "off" }, { "ap.alone_eur": "1e9" }, { "ap.alone_eur": "-5" }, { "ap.alone_hour_count": "0" }, { "ap.alone_day_eur": "NaN" }]) expect(() => worstCase(db, bad as unknown as Record<string, string>), JSON.stringify(bad)).toThrow();
    worstCase(db, { "ap.alone_eur": "5000" });
    expect(db.prepare("SELECT value FROM settings WHERE key = 'ap.alone_eur'").get()).toEqual({ value: "500.00" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log").get()).toEqual(before);
  });
});

describe("the figures", () => {
  it("the defaults: the limit, three times it a day, 31 days a month, once per supplier in the split window", () => {
    expect(worstCase(world())).toEqual({ currency: "EUR", one: "500.00", day: "1500.00", month: "46500.00", month_rule: "none", supplier: { amount: "500.00", days: 27 }, mandates: [] });
  });
  it("a new limit moves the default caps with it; a company's own cap stays where it is", () => {
    const db = world();
    expect(worstCase(db, { "ap.alone_eur": "2000" })).toMatchObject({ one: "2000.00", day: "6000.00", month: "186000.00" });
    set(db, "ap.alone_day_eur", "2500.00");
    expect(worstCase(db, { "ap.alone_eur": "2000" })).toMatchObject({ one: "2000.00", day: "2500.00", month: "77500.00" });
    expect(worstCase(db, { "ap.alone_eur": "2000", "ap.alone_day_eur": "1500" })).toMatchObject({ one: "1500.00", day: "1500.00" });
  });
  it("the practice limit is said apart, only while it is the one in force", () => {
    const db = openDb(":memory:");
    expect(practiceCase(db)).toBeNull();
    switchPracticeLimitOn(db, "u_1", T0);
    expect(practiceCase(db)).toEqual({ currency: "EUR", one: "500.00", payments: 60 });
    expect(worstCase(db)).toBeNull();
    expect(practiceCase(world())).toBeNull();
  });
});
