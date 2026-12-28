// One passkey for a published test account in a sandbox where nobody else can sign (src/policy/testSupplier.ts, 28 Dec 2026), and
// two people for every other new supplier, as before. Each condition is taken away on its own here: then two people sign.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { fourEyes, FOUR_EYES_KEY } from "../src/policy/fourEyes.js";
import { ONE_ENDED, ONE_SIGNS, oneCouldSign, oneSigns, peopleWithKeys, recordOneSigns, stillOne, type TestSupplier } from "../src/policy/testSupplier.js";

const now = new Date("2026-12-28T12:00:00Z");
const IBAN = "NL91ABNA0417164300", OK: TestSupplier = { ibanAllowed: (x) => x.replace(/\s/g, "") === IBAN, bank: "simulated" }, ACC = { iban: IBAN };
const add = (id: string, over: object = {}) => ({ proposal_id: id, kind: "payee_add", terms_json: JSON.stringify({ schema: TERMS_SCHEMA, expires_at: "2026-12-29T12:00:00Z", kind: "payee_add", proposal_id: id, vendor: "Practice firm 1", iban: IBAN, bank: { iban: IBAN, country: "NL", currency: "EUR" }, ...over }) });
const rule = (k: string) => (k === FOUR_EYES_KEY ? "10000.00" : "");
const two = (db: DB, p: { kind: string; terms_json: string }) => fourEyes(db, p as never, rule, now);
let nth = 0;
/** An approval key, of one person's account. */
function key(db: DB, label: string, person?: string): string {
  const id = `cred-${++nth}`, cols = (db.prepare("PRAGMA table_info(passkeys)").all() as { name: string; type: string; notnull: number; dflt_value: unknown; pk: number }[]).filter((c) => (c.notnull && c.dflt_value === null) || c.pk || c.name === "label");
  const v = (c: { name: string; type: string }) => (c.name === "credential_id" ? id : c.name === "label" ? label : c.name === "status" ? "ACTIVE" : /INT/i.test(c.type) ? 0 : /_at$/.test(c.name) ? now.toISOString() : /BLOB/i.test(c.type) ? Buffer.from("k") : "x");
  db.prepare(`INSERT INTO passkeys (${cols.map((c) => c.name).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map(v));
  if (person) { db.exec("CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)"); db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, ?)").run(id, person); }
  return id;
}

describe("one passkey for a test supplier", () => {
  it("is enough for exactly the terms the engine wrote it down for", () => {
    const db = openDb(":memory:"), p = add("P-1"); key(db, "Sam", "u_1");
    expect(two(db, p)).toBe(true); expect(recordOneSigns(db, p as never, OK, now)).toBe(true); expect(two(db, p)).toBe(false);
    // One letter, one digit of the account, or another proposal's number: two people.
    for (const other of [add("P-1", { vendor: "Practice firm 2" }), add("P-1", { iban: "NL91ABNA0417164301" }), add("P-2")]) expect(two(db, other), other.terms_json).toBe(true);
    // Asked twice, it is written once.
    expect(recordOneSigns(db, p as never, OK, now)).toBe(true); expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(ONE_SIGNS) as { n: number }).n).toBe(1);
  });

  it("not for a real company, a real account, or a bank that is not Purser's made-up one", () => {
    for (const w of [{ ...OK, ibanAllowed: null }, { ...OK, ibanAllowed: () => false }, { ...OK, bank: "airwallex" }, { ...OK, bank: null }]) {
      const db = openDb(":memory:"), p = add("P-1"); expect(oneCouldSign(db, w, ACC)).toBe(false); expect(recordOneSigns(db, p as never, w, now)).toBe(false); expect(two(db, p), JSON.stringify(w)).toBe(true);
    }
  });

  it("not once a second person can sign: by account, and by name where no account is known", () => {
    const db = openDb(":memory:"), p = add("P-1"); key(db, "Sam", "u_1"); key(db, "Sam's phone", "u_1"); expect(peopleWithKeys(db)).toBe(1); expect(oneCouldSign(db, OK, ACC)).toBe(true);
    key(db, "Robin", "u_2"); expect(peopleWithKeys(db)).toBe(2); expect(recordOneSigns(db, p as never, OK, now)).toBe(false); expect(two(db, p)).toBe(true);
    const names = openDb(":memory:"); key(names, "Sam"); key(names, "Robin"); expect(oneCouldSign(names, OK, ACC)).toBe(false);
  });

  it("not when the terms name an account beside the test IBAN, or another IBAN in the bank's details", () => {
    for (const bank of [{ iban: IBAN, accountNumber: "000123456789" }, { iban: IBAN, routingType: "aba", routingValue: "021000021" }, { iban: "DE89370400440532013000" }, { iban: null, accountNumber: "1" }, {}, undefined]) {
      const db = openDb(":memory:"), p = add("P-1", { bank }); expect(recordOneSigns(db, p as never, OK, now), JSON.stringify(bank)).toBe(false); expect(two(db, p)).toBe(true);
    }
    expect(oneCouldSign(openDb(":memory:"), OK, { iban: IBAN, accountNumber: "1" })).toBe(false); expect(oneCouldSign(openDb(":memory:"), OK, { iban: "" })).toBe(false);
  });

  it("looked at again when the signature comes: another bank, or a second person by then, and two people sign from there on", () => {
    for (const change of ["bank", "person"]) {
      const db = openDb(":memory:"), p = { ...add("P-1"), status: "PENDING_APPROVAL" }; key(db, "Sam", "u_1"); expect(recordOneSigns(db, p as never, OK, now)).toBe(true); expect(stillOne(db, p as never, OK, now)).toBe(true); expect(two(db, p)).toBe(false);
      if (change === "person") key(db, "Robin", "u_2");
      expect(stillOne(db, p as never, change === "bank" ? { ...OK, bank: "airwallex" } : OK, now), change).toBe(false); expect(two(db, p), change).toBe(true);
      // It does not come back when the bank does, and is said once.
      expect(stillOne(db, p as never, OK, now)).toBe(false); expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(ONE_ENDED) as { n: number }).n).toBe(1);
    }
    // Signed and done: what was right then stays right when it is checked again later.
    const db = openDb(":memory:"), p = { ...add("P-1"), status: "PENDING_APPROVAL" }; key(db, "Sam", "u_1"); recordOneSigns(db, p as never, OK, now); key(db, "Robin", "u_2");
    expect(stillOne(db, { ...p, status: "EXECUTED" } as never, OK, now)).toBe(true); expect(two(db, p)).toBe(false);
  });

  it("never for a payment, a changed account or a mandate, whatever the log says", () => {
    const db = openDb(":memory:"), t = { schema: TERMS_SCHEMA, expires_at: "2026-12-29T12:00:00Z", proposal_id: "P-9", kind: "payee_change", vendor: "Practice firm 1" } as unknown as Terms;
    audit(db, "system", ONE_SIGNS, "P-9", { terms_sha256: termsHash(t) }, now);
    for (const kind of ["payee_change", "mandate_replace"]) { const p = { proposal_id: "P-9", kind, terms_json: JSON.stringify(t) }; expect(recordOneSigns(db, p as never, OK, now)).toBe(false); expect(two(db, p), kind).toBe(true); }
    expect(two(db, { kind: "invoice_payment", terms_json: JSON.stringify({ proposal_id: "P-9", amount: "20000.00", currency: "EUR" }) })).toBe(true);
  });

  it("two records, an unreadable one, or terms that name no proposal: two people", () => {
    const db = openDb(":memory:"), p = add("P-1"), h = termsHash(JSON.parse(p.terms_json) as Terms);
    audit(db, "system", ONE_SIGNS, "P-1", { terms_sha256: h }, now); expect(oneSigns(db, p)).toBe(true);
    audit(db, "system", ONE_SIGNS, "P-1", { terms_sha256: h }, now); expect(oneSigns(db, p)).toBe(false);
    expect(oneSigns(db, { kind: "payee_add", terms_json: "{}" })).toBe(false); expect(oneSigns(db, { kind: "payee_add", terms_json: "not json" })).toBe(false);
  });
});
