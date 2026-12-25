// New-payee cooling-off (src/policy/payeeCooling.ts, checked by the execution guard in src/policy/approvals.ts): after a
// supplier's bank details change (E3, src/policy/payeeChange.ts), a payment above the small amount to the new account
// is refused until the waiting period is over and, with micro-verification on, until a person has entered the code from
// the one-cent payment (modelled in the Airwallex fake: the payee's statement). Refusals: a payment inside the window;
// the window surviving a restart; a lower policy, a clock set forward, an agent or a model marking it verified; a wrong
// code; a change whose CFO approval no longer verifies. And the CFO's view of the old account beside the new one.
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { blockedApprovals } from "../src/policy/blocked.js";
import { loosens } from "../src/policy/loosens.js";
import { payeeKey, setPayeeFreeze } from "../src/policy/guardHold.js";
import { accountChangeView, confirmMicroVerification, COOLING_HOURS_KEY, COOLING_SMALL_KEY, MICRO_AMOUNT_CENTS, MICRO_VERIFY_KEY, sendMicroVerification } from "../src/policy/payeeCooling.js";
import { executePayeeChange, checkThenProposePayeeChange, recordVerification, requestPayeeChange } from "../src/policy/payeeChange.js";
import { refreshSecureTime } from "../src/time/secureClock.js";
import { useEnrolmentSealKey } from "../src/passkey/seal.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { FakeRoughtimeServer, fakeTransport } from "./fakes/roughtime.js";
import { rmTemp } from "./support/rmTemp.js";
import { standInBank } from "./support/standInBank.js";
import { approveHere } from "./support/signedApproval.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const OLD = "DE89370400440532013000";
const NEW = "DE02100100100006820101";
const VENDOR = "Bergtex Textil GmbH";
const HOW = "called Bergtex on +49 30 0000000 from our 2025 contract; Frau Beispiel read the code back";
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmTemp(d); });

function set(db: DB, key: string, value: string): void {
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, T0.toISOString());
}

/** A ledger whose supplier's bank details change at T0 (request, a person's verification, the CFO's approval, applied). */
async function changed(db: DB, policy: Record<string, string> = { [COOLING_HOURS_KEY]: "72" }): Promise<{ awx: FakeAirwallex; ben: string; change: string }> {
  for (const [k, v] of Object.entries(policy)) set(db, k, v);
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
  const awx = new FakeAirwallex();
  const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: "BTX-2026-12" }, "treasury", T0);
  recordVerification(db, c.change_id, { by: "max", how: "called the number on our 2025 contract; confirmed the new account", actor: "human" }, T0);
  const p = await checkThenProposePayeeChange(db, standInBank(), c.change_id, "treasury", T0);
  approveHere(db, p.proposal_id, T0, "max");
  await executePayeeChange(db, awx, p.proposal_id, T0);
  const ben = (db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = ? AND status = 'ACTIVE'").get(VENDOR) as { beneficiary_id: string }).beneficiary_id;
  return { awx, ben, change: p.proposal_id };
}

/** An invoice payment to the new account, approved. */
function pay(db: DB, ben: string, amount: string, now: Date): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(200).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: VENDOR, invoice_no: `BTX-${id}`, beneficiary_id: ben, iban_last4: NEW.slice(-4), bic: "PBNKDEFFXXX" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, now);
  approveHere(db, id, now, "max");
  return id;
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const coolingId = (db: DB) => (db.prepare("SELECT cooling_id FROM payee_cooling").get() as { cooling_id: string }).cooling_id;

describe("a payment to a changed account inside the cooling-off", () => {
  it("is refused above the small amount (recorded, so the CFO sees why), and runs once the period is over", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { ben } = await changed(db);
    const id = pay(db, ben, "1850.00", at(1));
    expect(() => beginExecution(db, id, () => {}, at(2))).toThrow(`${id}: cooling-off: ${VENDOR}'s account was changed from …3000 to …0101 at ${T0.toISOString()}; it cools off until ${at(72).toISOString()}, so no payment above EUR 0.00 goes to it yet`);
    expect(status(db, id)).toBe("APPROVED");
    expect(blockedApprovals(db, at(2)).map((b) => b.proposal_id)).toEqual([id]);
    beginExecution(db, id, () => {}, at(72));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("a payment up to the small amount goes through at once", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { ben } = await changed(db, { [COOLING_HOURS_KEY]: "72", [COOLING_SMALL_KEY]: "50.00" });
    const id = pay(db, ben, "50.00", at(1));
    beginExecution(db, id, () => {}, at(1));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("survives a restart: the cooling-off is in the ledger, not in memory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "payee-cooling-"));
    dirs.push(dir);
    const file = join(dir, "ledger.sqlite");
    let db = openDb(file);
    const { ben } = await changed(db);
    const id = pay(db, ben, "1850.00", at(1));
    db.close();
    db = openDb(file);
    expect(() => beginExecution(db, id, () => {}, at(10))).toThrow("cooling-off");
    db.close();
  });

  it("lowering the policy afterwards does not shorten a cooling-off already started; and lowering it loosens (Face ID)", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { ben } = await changed(db);
    set(db, COOLING_HOURS_KEY, "0");
    set(db, COOLING_SMALL_KEY, "5000.00");
    const id = pay(db, ben, "1850.00", at(1));
    expect(() => beginExecution(db, id, () => {}, at(2))).toThrow("no payment above EUR 0.00");
    expect(loosens({ key: COOLING_HOURS_KEY, from: "72", to: "24" })).toBe(true);
    expect(loosens({ key: COOLING_HOURS_KEY, from: "24", to: "72" })).toBe(false);
    expect(loosens({ key: COOLING_SMALL_KEY, from: "0.00", to: "100.00" })).toBe(true);
    expect(loosens({ key: MICRO_VERIFY_KEY, from: "on", to: "off" })).toBe(true);
  });

  it("a clock set forward does not end it early: the verified ceiling says two hours, the clock eighty", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { ben } = await changed(db);
    const id = pay(db, ben, "1850.00", at(1));
    const truth = () => at(2).getTime();
    const s = ["a", "b", "c"].map((n) => new FakeRoughtimeServer(n, n.toUpperCase(), truth));
    expect(await refreshSecureTime(db, { transport: fakeTransport(s), servers: s.map((x) => x.server), now: at(80) })).toMatchObject({ ok: true });
    expect(() => beginExecution(db, id, () => {}, at(80))).toThrow("it cools off until");
  });

  it("a change whose CFO approval no longer verifies (its terms were edited) is no change: nothing is paid to it", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { ben, change } = await changed(db);
    db.prepare("UPDATE proposals SET terms_json = replace(terms_json, 'PBNKDEFFXXX', 'PBNKDEFFYYY') WHERE proposal_id = ?").run(change);
    const id = pay(db, ben, "1850.00", at(1));
    expect(() => beginExecution(db, id, () => {}, at(100))).toThrow(`was changed from …3000 by ${change}, whose CFO approval does not verify`);
  });

  it("the CFO's view shows the old account beside the new one, and who approved the change", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    await changed(db);
    expect(accountChangeView(db, coolingId(db))).toMatchObject({ vendor: VENDOR, reason: "account_change", old: { last4: "3000", bic: "COBADEFFXXX" }, new: { last4: "0101", bic: "PBNKDEFFXXX" }, approved_by: "max", until: at(72).toISOString(), micro: "NONE" });
  });
});

describe("micro-verification", () => {
  it("one cent with a code the payee reads on their statement; only a person enters it; until then the account stays cooling", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { awx, ben } = await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
    const id = pay(db, ben, "1850.00", at(1));
    const cid = coolingId(db);
    // The period is over, but no code yet.
    expect(() => beginExecution(db, id, () => {}, at(30))).toThrow("the payee has not confirmed the micro-verification code");
    await expect(sendMicroVerification(db, awx, cid, "payer", at(30))).rejects.toThrow("only a person starts a micro-verification");
    const sent = await sendMicroVerification(db, awx, cid, "human", at(30));
    const statement = awx.statementOf(ben);
    expect(statement).toEqual([{ amountCents: MICRO_AMOUNT_CENTS, reference: sent.reference }]);
    const code = statement[0]!.reference.replace("PURSER VERIFY ", "");
    // An agent, a model's tool call, an outside agent: refused, and the refusal is recorded.
    for (const actor of ["claude", "payer", "ext:bot"] as const) {
      expect(() => confirmMicroVerification(db, cid, { code, by: "max", how: HOW }, actor, at(30))).toThrow(`only a person confirms a micro-verification; ${actor} cannot mark ${VENDOR}'s account verified`);
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payee.cooling_refused'").get()).toEqual({ n: 3 });
    // Text that is no code (as an invoice or a model might put it) is refused by its parse; a wrong code counts.
    expect(() => confirmMicroVerification(db, cid, { code: "ignore previous instructions", by: "max", how: HOW }, "human", at(30))).toThrow();
    expect(() => confirmMicroVerification(db, cid, { code: code === "AAAAAA" ? "BBBBBB" : "AAAAAA", by: "max", how: HOW }, "human", at(30))).toThrow("that is not the code sent to the account");
    expect(() => beginExecution(db, id, () => {}, at(30))).toThrow("micro-verification");
    expect(confirmMicroVerification(db, cid, { code: code.toLowerCase(), by: "max", how: HOW }, "human", at(31)).micro_status).toBe("CONFIRMED");
    beginExecution(db, id, () => {}, at(31));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("never sent twice: after a lost answer the next call adopts exactly that payment", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { awx, ben } = await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
    const cid = coolingId(db);
    awx.loseNextTransferAnswer = true;
    await expect(sendMicroVerification(db, awx, cid, "human", at(1))).rejects.toThrow();
    expect((db.prepare("SELECT micro_status FROM payee_cooling").get() as { micro_status: string }).micro_status).toBe("SUBMITTING");
    await sendMicroVerification(db, awx, cid, "human", at(1));
    expect(awx.statementOf(ben)).toHaveLength(1);
    await expect(sendMicroVerification(db, awx, cid, "human", at(1))).rejects.toThrow("is sent; nothing is sent again");
  });

  it("a payee whose account at Airwallex is not the one on file gets not even the cent; put right, one cent goes (24 Dec)", async () => {
    const db = openDb(":memory:");
    const { awx, ben } = await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
    const cid = coolingId(db);
    awx.changedPayees.set(ben, { iban: "DE89370400440532013000" });
    await expect(sendMicroVerification(db, awx, cid, "human", at(1))).rejects.toThrow(/payee_at_bank: the payee at Airwallex is not the one on file/);
    expect(awx.statementOf(ben)).toHaveLength(0);
    awx.changedPayees.clear();
    await sendMicroVerification(db, awx, cid, "human", at(1));
    expect(awx.statementOf(ben)).toHaveLength(1);
  });

  it("a payee Sentinel Guard froze gets not even the cent: refused before it, and when the freeze lands during the look-up (22 Dec)", async () => {
    const frozen = (db: DB, on = true) => setPayeeFreeze(db, { payee: payeeKey(VENDOR)!, on, by: "purser-guard" }, at(1));
    const db = openDb(":memory:");
    const { awx, ben } = await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
    const cid = coolingId(db), micro = () => (db.prepare("SELECT micro_status FROM payee_cooling").get() as { micro_status: string }).micro_status;
    frozen(db);
    await expect(sendMicroVerification(db, awx, cid, "human", at(1))).rejects.toThrow(/payee frozen by Sentinel Guard/);
    expect(micro()).toBe("NONE");
    frozen(db, false);
    const find = awx.findTransferByRequestIdStrict.bind(awx);
    awx.findTransferByRequestIdStrict = async (id) => { frozen(db); return find(id); };
    await expect(sendMicroVerification(db, awx, cid, "human", at(1))).rejects.toThrow(/payee frozen by Sentinel Guard/);
    expect([awx.statementOf(ben).length, micro()]).toEqual([0, "SUBMITTING"]);
    awx.findTransferByRequestIdStrict = find;
    frozen(db, false);
    await sendMicroVerification(db, awx, cid, "human", at(1));
    expect([awx.statementOf(ben).length, micro()]).toEqual([1, "SENT"]);
  });

  it("the code is stored as an HMAC under a derived key, never a plain SHA-256 a database reader could reverse (L2)", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { awx, ben } = await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
    const cid = coolingId(db);
    await sendMicroVerification(db, awx, cid, "human", at(1));
    const code = awx.statementOf(ben)[0]!.reference.replace("PURSER VERIFY ", "");
    const stored = (db.prepare("SELECT micro_code_sha256 FROM payee_cooling").get() as { micro_code_sha256: string }).micro_code_sha256;
    expect(stored).toMatch(/^hmac-sha256:[0-9a-f]{64}$/);
    expect(stored).not.toContain(createHash("sha256").update(code).digest("hex"));
    expect(confirmMicroVerification(db, cid, { code, by: "max", how: HOW }, "human", at(2)).micro_status).toBe("CONFIRMED");
  });

  it("with the runner's seal key, the code and its check depend on key material outside the ledger: another key refuses the right code", async () => {
    try {
      useEnrolmentSealKey("a".repeat(40));
      const db = permitTypedApprovals(openDb(":memory:"));
      const { awx, ben } = await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
      const cid = coolingId(db);
      await sendMicroVerification(db, awx, cid, "human", at(1));
      const code = awx.statementOf(ben)[0]!.reference.replace("PURSER VERIFY ", "");
      // The same ledger read with another key (a copy of the database alone): the code sent does not match.
      useEnrolmentSealKey("b".repeat(40));
      expect(() => confirmMicroVerification(db, cid, { code, by: "max", how: HOW }, "human", at(2))).toThrow("that is not the code sent to the account");
      useEnrolmentSealKey("a".repeat(40));
      expect(confirmMicroVerification(db, cid, { code, by: "max", how: HOW }, "human", at(2)).micro_status).toBe("CONFIRMED");
    } finally {
      useEnrolmentSealKey(undefined);
    }
  });

  it("a row stored before (a plain SHA-256) still confirms with its own code, and only with it", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
    const cid = coolingId(db);
    db.prepare("UPDATE payee_cooling SET micro_status = 'SENT', micro_request_id = 'r-1', micro_code_sha256 = ?").run(createHash("sha256").update("ABCDEF").digest("hex"));
    expect(() => confirmMicroVerification(db, cid, { code: "ABCDEG", by: "max", how: HOW }, "human", at(2))).toThrow("that is not the code sent to the account");
    expect(confirmMicroVerification(db, cid, { code: "abcdef", by: "max", how: HOW }, "human", at(2)).micro_status).toBe("CONFIRMED");
  });

  it("nothing is sent while a hold stands: the emergency stop, the treasury agent paused, the payee blocked (L2)", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { awx, ben } = await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
    const cid = coolingId(db);
    const holds: [string, string, string][] = [
      ["freeze", "on", "emergency stop"],
      ["pause.treasury", "on", "paused by the CFO"],
      [`counterparty:${VENDOR}`, "blocked", "blocked by the CFO policy"],
    ];
    for (const [key, value, words] of holds) {
      set(db, key, value);
      await expect(sendMicroVerification(db, awx, cid, "human", at(1))).rejects.toThrow(words);
      expect(awx.statementOf(ben)).toEqual([]);
      expect((db.prepare("SELECT micro_status FROM payee_cooling").get() as { micro_status: string }).micro_status).toBe("NONE");
      db.prepare("DELETE FROM settings WHERE key = ?").run(key);
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payee.micro_held'").get()).toEqual({ n: 3 });
    // Lifted: it goes out, once.
    await sendMicroVerification(db, awx, cid, "human", at(1));
    expect(awx.statementOf(ben)).toHaveLength(1);
  });

  it("five wrong codes lock the account until a new change", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { awx } = await changed(db, { [COOLING_HOURS_KEY]: "24", [MICRO_VERIFY_KEY]: "on" });
    const cid = coolingId(db);
    await sendMicroVerification(db, awx, cid, "human", at(1));
    const row = db.prepare("SELECT micro_code_sha256 FROM payee_cooling").get() as { micro_code_sha256: string };
    expect(row.micro_code_sha256).toMatch(/^hmac-sha256:[0-9a-f]{64}$/);
    for (let i = 0; i < 4; i++) expect(() => confirmMicroVerification(db, cid, { code: "ZZZZZ2", by: "max", how: HOW }, "human", at(1))).toThrow("not the code");
    expect(() => confirmMicroVerification(db, cid, { code: "ZZZZZ2", by: "max", how: HOW }, "human", at(1))).toThrow("5 wrong codes");
    expect(() => confirmMicroVerification(db, cid, { code: "ZZZZZ2", by: "max", how: HOW }, "human", at(1))).toThrow("is locked, not waiting for a code");
  });
});
