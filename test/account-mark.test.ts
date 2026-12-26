// The accounts of a converted ledger (24 Dec 2026, src/db/accountMark.ts, accountConvert.ts): marked with the company's own
// key, never answered for without it, and nothing of an account number readable in the ledger.
import { describe, expect, it } from "vitest";
import { pending, sendMessage } from "../src/autonomy/bus.js";
import { accountMark, AccountsHeld, isMarked, plainAccountSha, sameAccount, storeAccount } from "../src/db/accountMark.js";
import { convertAccounts } from "../src/db/accountConvert.js";
import { DocUnopenable, useLedgerSeal } from "../src/db/ledgerSeal.js";
import { openDb } from "../src/db/open.js";
import { openColumn, sealColumn } from "../src/db/sealedColumns.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { companyKeyFor, marked } from "./support/markedLedger.js";

const IBAN = "BE68539007547034", OTHER = "DE89370400440532013000";
const supplier = (db: ReturnType<typeof openDb>, id: string, iban: string) =>
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, 'KREDBEBB', 'EUR', 'LOCAL')").run(id, `Supplier ${id}`, iban.slice(-4), storeAccount(db, ibanSha(iban)));
const shaOf = (db: ReturnType<typeof openDb>, id: string) => (db.prepare("SELECT iban_sha256 AS v FROM beneficiaries WHERE beneficiary_id = ?").get(id) as { v: string }).v;

/** The search that gave a Belgian IBAN back from its plain hash and its last four digits (here, the last seven of the bank's own digits only). */
function guessed(stored: string): string | null {
  const last4 = IBAN.slice(-4);
  for (let n = 0; n < 1000; n++) {
    const head = IBAN.slice(4, 9), body = `${head}${String(n).padStart(3, "0")}`, ten = `${body}${last4.slice(0, 2)}`;
    const national = `${ten}${String(Number(BigInt(ten) % 97n) || 97).padStart(2, "0")}`;
    const check = String(98n - (BigInt(`${national}111400`) % 97n)).padStart(2, "0"), iban = `BE${check}${national}`;
    if (iban.endsWith(last4) && ibanSha(iban) === stored) return iban;
  }
  return null;
}

describe("a fingerprint of an account", () => {
  it("plain, it gives a Belgian IBAN back in a moment; marked with the company's key, it does not", () => {
    const db = openDb(":memory:");
    supplier(db, "a", IBAN);
    expect(guessed(shaOf(db, "a"))).toBe(IBAN);
    marked(db);
    expect(shaOf(db, "a")).toMatch(/^k1\.[0-9a-f]{8}\.[0-9a-f]{64}$/);
    expect(guessed(shaOf(db, "a"))).toBeNull();
    expect(shaOf(db, "a")).not.toContain(ibanSha(IBAN).slice(0, 16));
  });

  it("the same IBAN at two companies gives two marks, and in one company always the same", () => {
    const a = openDb(":memory:"), b = openDb(":memory:");
    marked(a, "t_a"); marked(b, "t_b");
    supplier(a, "x", IBAN); supplier(b, "x", IBAN); supplier(a, "y", IBAN);
    expect(shaOf(a, "x")).not.toBe(shaOf(b, "x"));
    expect(shaOf(a, "y")).toBe(shaOf(a, "x"));
    expect(sameAccount(a, shaOf(a, "x"), ibanSha(IBAN))).toBe(true);
    expect(sameAccount(a, ibanSha(OTHER), shaOf(a, "x"))).toBe(false);
    expect(() => sameAccount(a, shaOf(a, "x"), shaOf(b, "x"))).toThrow(AccountsHeld);
  });

  it("a ledger without a key, a runner's, stays plain and works as before", () => {
    const db = openDb(":memory:");
    expect(() => convertAccounts(db)).toThrow(/no key/);
    supplier(db, "a", IBAN);
    expect(isMarked(db)).toBe(false);
    expect(shaOf(db, "a")).toBe(ibanSha(IBAN));
    expect(sealColumn(db, "payee_changes.new_iban", "B-1", IBAN)).toBe(IBAN);
  });
});

describe("a question about an account that cannot be answered is never 'nothing found'", () => {
  it("with the key away, or with another key after a loss, it throws; with the first key back it is answered again", () => {
    const db = openDb(":memory:");
    supplier(db, "a", IBAN);
    const key = marked(db);
    for (const lost of [key.away, key.another]) {
      lost();
      expect(() => accountMark(db, ibanSha(IBAN))).toThrow(AccountsHeld);
      expect(() => storeAccount(db, ibanSha(OTHER))).toThrow(AccountsHeld);
      expect(() => sameAccount(db, shaOf(db, "a"), ibanSha(IBAN))).toThrow(AccountsHeld);
      expect(() => plainAccountSha(db, shaOf(db, "a"))).toThrow(DocUnopenable);
      // Two stored ones need no key: the guards against paying twice go on.
      expect(sameAccount(db, shaOf(db, "a"), shaOf(db, "a"))).toBe(true);
      expect(accountMark(db, shaOf(db, "a"))).toBe(shaOf(db, "a"));
      key.back();
      expect(accountMark(db, ibanSha(IBAN))).toBe(shaOf(db, "a"));
    }
  });

  it("a ledger whose process names no key, or whose form row is gone, answers nothing either", () => {
    const db = openDb(":memory:");
    supplier(db, "a", IBAN);
    marked(db);
    expect(() => db.prepare("DELETE FROM account_form").run()).toThrow(/set once/);
    expect(() => db.prepare("UPDATE account_form SET form = 'deadbeef'").run()).toThrow(/set once/);
    db.exec("DROP TRIGGER account_form_stays; DELETE FROM account_form");
    expect(() => accountMark(db, ibanSha(IBAN))).toThrow(AccountsHeld);
  });

  it("a write that forgot the mark is refused by the ledger itself, and so is another company's mark", () => {
    const db = openDb(":memory:"), other = openDb(":memory:");
    marked(db, "t_a"); marked(other, "t_b");
    supplier(db, "a", IBAN); supplier(other, "a", IBAN);
    const put = (v: string) => db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('z', 'Z', '7034', ?, '', 'EUR', 'LOCAL')").run(v);
    expect(() => put(ibanSha(IBAN))).toThrow(/as its mark only/);
    expect(() => put(shaOf(other, "a"))).toThrow(/as its mark only/);
    // Of this key, and with no hash kept behind it: a signed statement could never be checked against it.
    expect(() => put(`${shaOf(db, "a").slice(0, 12)}${"0".repeat(64)}`)).toThrow(/as its mark only/);
    expect(() => db.prepare("UPDATE beneficiaries SET iban_sha256 = ? WHERE beneficiary_id = 'a'").run(ibanSha(IBAN))).toThrow(/as its mark only/);
    expect(() => db.prepare("UPDATE beneficiaries SET details_json = ? WHERE beneficiary_id = 'a'").run(JSON.stringify({ account_key_sha256: ibanSha(IBAN) }))).toThrow(/as its mark only/);
    db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = 'a'").run();
    put(shaOf(db, "a"));
  });
});

describe("the plain hash behind a mark, for what a person signed", () => {
  it("comes back exactly, and not from a row that was changed or moved", () => {
    const db = openDb(":memory:");
    marked(db);
    supplier(db, "a", IBAN); supplier(db, "b", OTHER);
    expect(plainAccountSha(db, shaOf(db, "a"))).toBe(ibanSha(IBAN));
    db.prepare("UPDATE account_marks SET sealed_sha = (SELECT sealed_sha FROM account_marks WHERE mark = ?) WHERE mark = ?").run(shaOf(db, "b"), shaOf(db, "a"));
    expect(() => plainAccountSha(db, shaOf(db, "a"))).toThrow(DocUnopenable);
    db.prepare("UPDATE account_marks SET sealed_sha = ? WHERE mark = ?").run(ibanSha(OTHER), shaOf(db, "a"));
    expect(() => plainAccountSha(db, shaOf(db, "a"))).toThrow(AccountsHeld);
  });
});

describe("the conversion of a ledger", () => {
  const filled = () => {
    const db = openDb(":memory:");
    supplier(db, "a", IBAN); supplier(db, "b", OTHER);
    db.prepare("UPDATE beneficiaries SET details_json = ? WHERE beneficiary_id = 'a'").run(JSON.stringify({ country: "BE", account_key_sha256: ibanSha(IBAN) }));
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES ('INV-1', 'Supplier a', '10.00', 'EUR', '2026-12-31', ?, '', 'a', ?, ?, 'RECEIVED')")
      .run(ibanSha(IBAN), "d".repeat(64), JSON.stringify({ iban: IBAN }));
    db.prepare("INSERT INTO payee_changes (change_id, vendor, old_beneficiary_id, new_iban, new_bic, requested_by, status, created_at) VALUES ('B-1', 'Supplier a', 'a', ?, 'COBADEFF', 'human', 'REQUESTED', '2026-12-01T00:00:00.000Z')").run(OTHER);
    db.prepare("INSERT INTO agent_messages (from_agent, to_agent, text, created_at) VALUES ('sourcing', 'treasury', ?, '2026-12-01T00:00:00.000Z')").run(`pay ${IBAN}`);
    return db;
  };
  /** Everything the ledger's tables hold, as text. */
  const dump = (db: ReturnType<typeof openDb>) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => db.prepare(`SELECT * FROM "${t.name}"`).all()).filter((r) => r.length).map((r) => JSON.stringify(r)).join("\n");

  it("leaves no account number and no plain fingerprint of one in the ledger, and each opens with the key", () => {
    const db = filled();
    expect(dump(db)).toContain(IBAN);
    marked(db);
    const all = dump(db);
    for (const iban of [IBAN, OTHER]) { expect(all).not.toContain(iban); expect(all).not.toContain(ibanSha(iban)); }
    const change = (db.prepare("SELECT new_iban AS v FROM payee_changes").get() as { v: string }).v;
    expect(openColumn(db, "payee_changes.new_iban", "B-1", change)).toBe(OTHER);
    // Moved to another row, it does not open; put back as plain text, it is refused.
    expect(() => openColumn(db, "payee_changes.new_iban", "B-2", change)).toThrow(DocUnopenable);
    expect(() => openColumn(db, "payee_adds.iban", "B-1", change)).toThrow(DocUnopenable);
    expect(() => openColumn(db, "payee_changes.new_iban", "B-1", OTHER)).toThrow(/unencrypted/);
    expect(convertAccounts(db)).toBeNull();
  });

  it("stopped halfway, or with the key away, changes nothing at all", () => {
    const db = filled(), before = dump(db);
    const key = companyKeyFor(db);
    key.away();
    expect(() => convertAccounts(db)).toThrow();
    key.back();
    db.exec("CREATE TRIGGER stop BEFORE UPDATE ON agent_messages BEGIN SELECT RAISE(ABORT, 'stopped here'); END");
    expect(() => convertAccounts(db)).toThrow(/stopped here/);
    db.exec("DROP TRIGGER stop");
    expect(dump(db)).toBe(before);
    expect(isMarked(db)).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'ap_corrections_no_update'").get()).toEqual({ n: 1 });
    expect(convertAccounts(db)).toMatchObject({ marks: 2 });
    useLedgerSeal(db, { on: () => true, seal: () => "", open: () => "" });
    expect(() => accountMark(db, ibanSha(IBAN))).toThrow(AccountsHeld);
  });

  it("an agent's message is encrypted wherever the ledger has a key, before it is converted too, and reads as sent after", () => {
    const db = openDb(":memory:"), key = companyKeyFor(db);
    const id = sendMessage(db, "sourcing", "treasury", "Vlinder Verf sends its invoice on Friday");
    const stored = () => (db.prepare("SELECT text AS v FROM agent_messages WHERE id = ?").get(id) as { v: string }).v;
    const heard = () => pending(db, "treasury").messages.map((m) => m.text);
    expect(isMarked(db)).toBe(false);
    expect(stored()).not.toContain("Vlinder");
    expect(heard()).toEqual(["Vlinder Verf sends its invoice on Friday"]);
    // Without its key nothing is stored readable, and the message is not read as an empty one.
    key.away();
    expect(() => sendMessage(db, "sourcing", "treasury", "a second one")).toThrow(DocUnopenable);
    expect(heard).toThrow(DocUnopenable);
    key.back();
    expect(db.prepare("SELECT COUNT(*) AS n FROM agent_messages").get()).toEqual({ n: 1 });
    // Converting keeps the words: encrypted once, not twice.
    convertAccounts(db);
    expect(isMarked(db)).toBe(true);
    expect(heard()).toEqual(["Vlinder Verf sends its invoice on Friday"]);
    // A runner's ledger, on the company's own disk and with no key, keeps them as before.
    const own = openDb(":memory:");
    sendMessage(own, "sourcing", "treasury", "plain here");
    expect(own.prepare("SELECT text FROM agent_messages").get()).toEqual({ text: "plain here" });
  });
});
