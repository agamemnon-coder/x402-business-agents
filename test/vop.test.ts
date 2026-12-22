// Verification of Payee before a first payment to an account or after a change (src/policy/vop.ts, asked by
// approveWithinLimit in src/policy/approvals.ts). Outcomes as the EPC scheme names them (EPC218-23): a close match is held
// for the CFO with the name the bank returned shown, a no match is held, "not possible" is held unless the policy says
// allow, no answer on record is held, and an unreadable answer counts as not possible. A check of another account than
// the beneficiary on file is refused. Off by default; off again loosens. A match approves nothing by itself.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { loosens } from "../src/policy/loosens.js";
import { runVop, vopFromAirwallex, vopHold, VOP_KEY, VOP_NOT_POSSIBLE_KEY } from "../src/policy/vop.js";
import { FakeVop } from "./fakes/vop.js";
import { testCompanyDefaults } from "./support/testDefaults.js";

const NOW = new Date("2026-12-04T10:00:00Z");
const LIMIT = { currency: "EUR", amount: "5000.00" };
const VENDOR = "Bergtex Textil GmbH";
const IBAN = "DE02100100100006820101";
const set = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());

function company(vop = "on"): DB {
  const db = openDb(":memory:");
  setSystemDefaultAloneLimit(db, LIMIT.amount, NOW);
  testCompanyDefaults(db);
  if (vop) set(db, VOP_KEY, vop);
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_btx', ?, ?, ?, 'PBNKDEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, IBAN.slice(-4), ibanSha(IBAN));
  return db;
}
function proposal(db: DB, amount = "900.00"): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-20T11:00:00Z", amount, currency: "EUR", vendor: VENDOR, beneficiary_name: VENDOR, beneficiary_id: "ben_btx" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, NOW);
  return id;
}
const row = (db: DB, id: string) => db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string };
const alone = (db: DB, id: string) => approveWithinLimit(db, { proposalId: id, limit: LIMIT, rule: "within the limit", agent: "payer" }, NOW);
const ask = (db: DB, bank: FakeVop, iban = IBAN) => runVop(db, bank, { vendor: VENDOR, iban, beneficiaryId: "ben_btx" }, "payer", NOW);

describe("Verification of Payee before a first payment", () => {
  it("with no answer on record, the payment is not paid alone: the CFO signs it", () => {
    const db = company();
    const id = proposal(db);
    expect(alone(db, id)).toEqual({ ok: false, code: "vop", reason: `${id}: Verification of Payee: the first payment to this account (…0101) has no current answer from the payee's bank on record, so the CFO signs it` });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payment.vop_held'").get()).toEqual({ n: 1 });
  });

  it("a close match is held for the CFO, showing the name the payee's bank returned", async () => {
    const db = company();
    await ask(db, new FakeVop({ [IBAN]: { holder: "Bergtex Textil Handels GmbH & Co. KG" } }));
    const id = proposal(db);
    const r = alone(db, id);
    expect(r).toMatchObject({ ok: false, code: "vop" });
    expect((r as { reason: string }).reason).toContain(`close match (V-0001): the payee's bank holds …0101 as "Bergtex Textil Handels GmbH & Co. KG", not "${VENDOR}"`);
  });

  it("a no match is held for the CFO", async () => {
    const db = company();
    await ask(db, new FakeVop({ [IBAN]: { holder: "Jan Kowalski" } }));
    expect(vopHold(db, row(db, proposal(db)), NOW)).toMatch(/no match \(V-0001\): the payee's bank says …0101 is not "Bergtex Textil GmbH"'s/);
  });

  it("not possible is held by default; \"allow\" passes only the bank's own \"cannot verify\" (CANNOT_VERIFY)", async () => {
    const db = company();
    await ask(db, new FakeVop({ [IBAN]: { holder: VENDOR, reachable: false } }));
    const p = row(db, proposal(db));
    expect(vopHold(db, p, NOW)).toMatch(/no usable answer from the payee's bank \(V-0001, RESPONDER_UNAVAILABLE\)/);
    // Any other not possible holds whatever the policy says.
    set(db, VOP_NOT_POSSIBLE_KEY, "allow");
    expect(vopHold(db, p, NOW)).toMatch(/no usable answer from the payee's bank/);
    await ask(db, new FakeVop({}, { result: "not_possible", reason: "CANNOT_VERIFY", providerRef: "r-cv" }));
    expect(vopHold(db, p, NOW)).toBeNull();
    set(db, VOP_NOT_POSSIBLE_KEY, "hold");
    expect(vopHold(db, p, NOW)).toMatch(/verification check not possible \(V-0002, CANNOT_VERIFY\) for …0101; the policy holds it/);
  });

  it("an answer Purser cannot read counts as not possible, never as a match", async () => {
    const db = company();
    const c = await ask(db, new FakeVop({}, { result: "match", providerRef: "ok; DROP TABLE" }));
    expect(c).toMatchObject({ result: "not_possible", reason: "UNREADABLE_ANSWER" });
    const close = await ask(db, new FakeVop({}, { result: "close_match", providerRef: "r1" }));
    expect(close.result).toBe("not_possible");
    expect(vopHold(db, row(db, proposal(db)), NOW)).toMatch(/no usable answer from the payee's bank \(V-0002/);
    // Held under "allow" too: an unreadable answer is no "cannot verify".
    set(db, VOP_NOT_POSSIBLE_KEY, "allow");
    expect(vopHold(db, row(db, proposal(db)), NOW)).toMatch(/no usable answer/);
  });

  it("a check of another account than the beneficiary on file is refused, and asks nothing", async () => {
    const db = company();
    const bank = new FakeVop({ DE89370400440532013000: { holder: VENDOR } });
    await expect(ask(db, bank, "DE89370400440532013000")).rejects.toThrow(/is not Bergtex Textil GmbH's beneficiary ben_btx on file; nothing was asked/);
    expect(bank.asked).toEqual([]);
  });

  it("a match lets the rules that were there before decide; an old answer, or one from before a change, does not count", async () => {
    const db = company();
    await ask(db, new FakeVop({ [IBAN]: { holder: VENDOR } }));
    const id = proposal(db);
    expect(vopHold(db, row(db, id), NOW)).toBeNull();
    expect(vopHold(db, row(db, id), new Date(NOW.getTime() + 25 * 3_600_000))).toMatch(/no current answer/);
    // The account changed after the answer (a cooling-off row records the change): the answer is from before it.
    db.exec("CREATE TABLE IF NOT EXISTS payee_cooling (beneficiary_id TEXT PRIMARY KEY, started_at TEXT NOT NULL)");
    db.prepare("INSERT INTO payee_cooling (beneficiary_id, started_at) VALUES ('ben_btx', ?)").run(new Date(NOW.getTime() + 60_000).toISOString());
    expect(vopHold(db, row(db, id), new Date(NOW.getTime() + 120_000))).toMatch(/the first payment since the account changed/);
  });

  it("once the account was paid, VoP has nothing to add; off (the default) holds nothing", () => {
    const db = company();
    db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(proposal(db));
    expect(vopHold(db, row(db, proposal(db)), NOW)).toBeNull();
    const off = company("");
    expect(vopHold(off, row(off, proposal(off)), NOW)).toBeNull();
  });
});

describe("the policy and the providers", () => {
  it("off, or not possible allowed, loosens (Face ID); on, or hold, tightens", () => {
    expect(loosens({ key: VOP_KEY, from: "on", to: "off" })).toBe(true);
    expect(loosens({ key: VOP_KEY, from: "off", to: "on" })).toBe(false);
    expect(loosens({ key: VOP_NOT_POSSIBLE_KEY, from: "hold", to: "allow" })).toBe(true);
    expect(loosens({ key: VOP_NOT_POSSIBLE_KEY, from: "", to: "allow" })).toBe(true);
    expect(loosens({ key: VOP_NOT_POSSIBLE_KEY, from: "allow", to: "hold" })).toBe(false);
  });

  it("Airwallex's account verification reads as the EPC outcomes", () => {
    expect(vopFromAirwallex({ code: "VERIFIED", match: "FULL_MATCH", resolvedName: null, resolvedBank: null }, "r").result).toBe("match");
    expect(vopFromAirwallex({ code: "VERIFIED", match: "PARTIAL_MATCH", resolvedName: "Bergtex KG", resolvedBank: null }, "r")).toMatchObject({ result: "close_match", matchedName: "Bergtex KG" });
    expect(vopFromAirwallex({ code: "VERIFIED", match: "NOT_MATCHED", resolvedName: null, resolvedBank: null }, "r").result).toBe("no_match");
    expect(vopFromAirwallex({ code: "INVALID", match: null, resolvedName: null, resolvedBank: null }, "r").result).toBe("no_match");
    // Each other answer is not possible with its reason named; only CANNOT_VERIFY is the bank's own "cannot verify"
    // ("allow" passes it), and EXTERNAL_SERVICE_UNAVAILABLE is no answer (asked again).
    const np = (c: Parameters<typeof vopFromAirwallex>[0]) => { const a = vopFromAirwallex(c, "r"); return [a.result, a.reason]; };
    expect(np({ code: "CANNOT_VERIFY", match: null, resolvedName: null, resolvedBank: null })).toEqual(["not_possible", "CANNOT_VERIFY"]);
    expect(np({ code: "EXTERNAL_SERVICE_UNAVAILABLE", match: null, resolvedName: null, resolvedBank: null })).toEqual(["not_possible", "EXTERNAL_SERVICE_UNAVAILABLE"]);
    expect(np({ code: "VERIFIED", match: "FULL_MATCH_INCORRECT_TYPE", resolvedName: "Bergtex Textil GmbH", resolvedBank: null })).toEqual(["not_possible", "FULL_MATCH_INCORRECT_TYPE"]);
    expect(np({ code: "VERIFIED", match: "PARTIAL_MATCH_INCORRECT_TYPE", resolvedName: "Bergtex", resolvedBank: null })).toEqual(["not_possible", "PARTIAL_MATCH_INCORRECT_TYPE"]);
    expect(np({ code: "VERIFIED", match: null, resolvedName: null, resolvedBank: null })).toEqual(["not_possible", "NO_NAME_RESULT"]);
    expect(np({ code: "weird code!", match: null, resolvedName: null, resolvedBank: null })).toEqual(["not_possible", "UNKNOWN_ANSWER"]);
    // A partial match with no name returned is not a close match the CFO can read.
    expect(np({ code: "VERIFIED", match: "PARTIAL_MATCH", resolvedName: null, resolvedBank: null })).toEqual(["not_possible", "PARTIAL_MATCH_NO_NAME"]);
  });
});
