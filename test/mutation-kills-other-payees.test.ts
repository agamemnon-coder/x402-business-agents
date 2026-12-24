// The `cooling_id = ?` of each write on the new accounts that cool off, one by one (scripts/mutation-guards.ts, 24 Dec
// 2026). A new account takes no payment above the small amount until a person entered the code of its own one-cent
// payment (src/policy/payeeCooling.ts): a code of one supplier's must never confirm another supplier's account, and what
// happens to one (sent, a wrong code, confirmed) must leave the other as it was. Fakes only, no network.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { checkThenProposePayeeChange, executePayeeChange, recordVerification, requestPayeeChange } from "../src/policy/payeeChange.js";
import { confirmMicroVerification, COOLING_HOURS_KEY, coolingRefusal, MICRO_VERIFY_KEY, sendMicroVerification } from "../src/policy/payeeCooling.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { approveHere } from "./support/signedApproval.js";
import { standInBank } from "./support/standInBank.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const HOW = "called them on the number in our 2025 contract; Frau Beispiel read the code back";
const SUPPLIERS = [
  { vendor: "Bergtex Textil GmbH", old: "DE89370400440532013000", iban: "DE02100100100006820101", bic: "PBNKDEFFXXX" },
  { vendor: "Zuiderlicht Print GmbH", old: "DE75512108001245126199", iban: "DE02120300000000202051", bic: "COBADEFFXXX" },
] as const;

/** A ledger with two suppliers whose accounts changed at T0, each owing its own code. */
async function twoChanged() {
  const db = permitTypedApprovals(openDb(":memory:")), awx = new FakeAirwallex();
  for (const [k, v] of [[COOLING_HOURS_KEY, "72"], [MICRO_VERIFY_KEY, "on"]] as const) db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, T0.toISOString());
  const out: { vendor: string; ben: string; cid: string }[] = [];
  for (const [i, s] of SUPPLIERS.entries()) {
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(`ben_old_${i}`, s.vendor, s.old.slice(-4), ibanSha(s.old));
    const c = requestPayeeChange(db, { vendor: s.vendor, iban: s.iban, bic: s.bic, source: `BILL-${i}` }, "treasury", T0);
    recordVerification(db, c.change_id, { by: "max", how: "called the number on our 2025 contract; confirmed the new account", actor: "human" }, T0);
    const p = await checkThenProposePayeeChange(db, standInBank(), c.change_id, "treasury", T0);
    approveHere(db, p.proposal_id, T0, "max");
    await executePayeeChange(db, awx, p.proposal_id, T0);
    const ben = (db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = ? AND status = 'ACTIVE'").get(s.vendor) as { beneficiary_id: string }).beneficiary_id;
    out.push({ vendor: s.vendor, ben, cid: (db.prepare("SELECT cooling_id FROM payee_cooling WHERE beneficiary_id = ?").get(ben) as { cooling_id: string }).cooling_id });
  }
  return { db, awx, one: out[0]!, two: out[1]! };
}
const row = (db: DB, cid: string) => db.prepare("SELECT * FROM payee_cooling WHERE cooling_id = ?").get(cid);
const payment = (s: { vendor: string; ben: string }) => ({ kind: "invoice_payment", amount: "1850.00", currency: "EUR", vendor: s.vendor, beneficiary_id: s.ben });

describe("one supplier's one-cent code never speaks for another's account", () => {
  it("sent, answered wrong and confirmed for one: the other's row stays, and its payments stay refused", async () => {
    const { db, awx, one, two } = await twoChanged();
    // The other has its own code under way first, which is the state a confirmation could slip into.
    await sendMicroVerification(db, awx, two.cid, "human", at(1));
    const before = row(db, two.cid);
    const { reference } = await sendMicroVerification(db, awx, one.cid, "human", at(1)), code = reference.replace("PURSER VERIFY ", "");
    expect(row(db, two.cid)).toEqual(before);
    expect(() => confirmMicroVerification(db, one.cid, { code: code === "AAAAAA" ? "BBBBBB" : "AAAAAA", by: "max", how: HOW }, "human", at(2))).toThrow(/not the code/);
    expect(row(db, two.cid)).toEqual(before);
    expect(confirmMicroVerification(db, one.cid, { code, by: "max", how: HOW }, "human", at(3)).micro_status).toBe("CONFIRMED");
    expect(row(db, two.cid)).toEqual(before);
    // After the waiting time the one is payable; the other still owes its code.
    expect(coolingRefusal(db, payment(one), at(100))).toBeNull();
    expect(coolingRefusal(db, payment(two), at(100))).toMatch(/has not confirmed the micro-verification code/);
  });

  it("started for one: the other is not marked as started", async () => {
    const { db, awx, one, two } = await twoChanged(), before = row(db, two.cid);
    await sendMicroVerification(db, awx, one.cid, "human", at(1));
    expect(row(db, two.cid)).toEqual(before);
  });

  it("sent for one while the other's answer was lost: the other is not marked as sent, and takes no code", async () => {
    const { db, awx, one, two } = await twoChanged(), create = awx.createTransfer.bind(awx);
    awx.createTransfer = async () => { throw new Error("socket hang up"); };
    await expect(sendMicroVerification(db, awx, two.cid, "human", at(1))).rejects.toThrow(/hang up/);
    awx.createTransfer = create;
    const lost = row(db, two.cid);
    expect(lost).toMatchObject({ micro_status: "SUBMITTING" });
    await sendMicroVerification(db, awx, one.cid, "human", at(1));
    expect(row(db, two.cid)).toEqual(lost);
    expect(() => confirmMicroVerification(db, two.cid, { code: "AAAAAA", by: "max", how: HOW }, "human", at(2))).toThrow(/submitting, not waiting for a code/);
  });
});

describe("the change behind a new account", () => {
  it("must be one that was applied: after the wait and the code, still nothing is paid on one that was not", async () => {
    const { db, awx, one } = await twoChanged();
    const { reference } = await sendMicroVerification(db, awx, one.cid, "human", at(1));
    confirmMicroVerification(db, one.cid, { code: reference.replace("PURSER VERIFY ", ""), by: "max", how: HOW }, "human", at(3));
    expect(coolingRefusal(db, payment(one), at(100))).toBeNull();
    db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = (SELECT source_proposal_id FROM payee_cooling WHERE cooling_id = ?)").run(one.cid);
    expect(coolingRefusal(db, payment(one), at(100))).toMatch(/is FAILED, not a change that was applied/);
  });
});
