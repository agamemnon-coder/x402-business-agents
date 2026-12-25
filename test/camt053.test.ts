// camt.053 reconciliation, the bank file rail's counterpart (src/payouts/camt053.ts, src/payouts/statementRecon.ts): a
// statement from the company's own bank is read strictly (no DOCTYPE, no entity, a size cap, zod over what is lifted)
// and each debit line is matched to a FILED bank file payout ONLY on the exact EndToEndId, amount, currency and creditor
// IBAN. Booked, pending and returned are recorded; anything else is flagged for a person. A statement never moves money,
// never resends a file and never changes a payout row, a proposal or terms; the same statement twice changes nothing.
// Breaks if one cent off, an unknown EndToEndId, another IBAN, another currency or a second booking is recorded as
// booked, or a line from before the payment's file was made; if an owner's "the bank paid it" can be taken back; if a return resends or changes anything; if a DOCTYPE or an oversize file is read; if a second import of the
// same file writes a row; or if another company's payout is ever matched.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { CAMT053_MAX_BYTES, Camt053Refused, parseCamt053 } from "../src/payouts/camt053.js";
import { clearOwnBankCheck, fileReadRefusal, fileWarning, givesBack, openFlags, ownBankState, partPaidCents } from "../src/payouts/ownBank.js";
import type { BankAnswer } from "../src/lib/ownBankWords.js";
import { firstPossibleDay, importBankStatement, RECON_FLAGS, statementReport, type ImportBy, type StatementImport } from "../src/payouts/statementRecon.js";
import { bankFileCompany, COMPANY_IBAN, fill, filedBankPayout, OTHER_COMPANY_IBAN, STRANGER_IBAN, SUPPLIER_IBAN } from "./support/bankFileLedger.js";

const NOW = new Date("2026-12-02T10:00:00Z");
const LATER = new Date("2026-12-04T07:00:00Z");
const CLI: ImportBy = { kind: "cli", id: null };

const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
const RETURN = readFileSync(new URL("./fixtures/camt053/statement-return.xml", import.meta.url), "utf8");
const XXE = readFileSync(new URL("./fixtures/camt053/statement-xxe.xml", import.meta.url), "utf8");

/** A company's ledger with its own account for bank files, the supplier on file, its invoice as read and a passkey. */
async function ledger(ownIban = COMPANY_IBAN): Promise<{ db: DB }> {
  const db = openDb(":memory:");
  await bankFileCompany(db, NOW, ownIban);
  return { db };
}

/** A ledger with one bank file payout FILED: proposed, signed with the CFO's passkey and executed. */
async function filed(ownIban = COMPANY_IBAN): Promise<{ db: DB; e2e: string; requestId: string; proposalId: string }> {
  const db = openDb(":memory:");
  const phone = await bankFileCompany(db, NOW, ownIban);
  const f = await filedBankPayout(db, phone, NOW);
  expect((db.prepare("SELECT xml FROM bank_files").get() as { xml: string }).xml).toContain(`<EndToEndId>${f.e2e}</EndToEndId>`);
  return { db, ...f };
}

const imported = (db: DB, xml: string | Uint8Array, at = LATER, by: ImportBy = CLI): StatementImport => {
  const r = importBankStatement(db, xml, by, at);
  if (!r.ok) throw new Error(`${r.code}: ${r.reason}`);
  return r.import;
};
const refusal = (db: DB, xml: string | Uint8Array): { code: string; reason: string } => {
  const r = importBankStatement(db, xml, CLI, LATER);
  if (r.ok) throw new Error("imported, expected a refusal");
  return r;
};
/** Everything a statement must never touch: the payout rows, the proposals, the files and the approvals. */
const moneyState = (db: DB) => JSON.stringify(["transfers", "proposals", "bank_files", "approvals"].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
const count = (db: DB, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const events = (db: DB, prefix = "bank_statement.") => (db.prepare("SELECT event FROM audit_log WHERE event LIKE ? ORDER BY seq").all(`${prefix}%`) as { event: string }[]).map((e) => e.event);

describe("camt.053: what the bank booked, matched only on the exact EndToEndId, amount, currency and creditor IBAN", () => {
  it("records a debit booked exactly as signed, ignores money in, and moves, resends and changes nothing", async () => {
    const { db, e2e, requestId, proposalId } = await filed();
    const before = moneyState(db);
    const r = imported(db, fill(DEBIT, { E2E: e2e }));
    expect(r.again).toBe(false);
    expect(r.version).toBe("camt.053.001.08");
    expect(r.ignored).toBe(1); // the customer's payment in: not a payout
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ outcome: "booked", request_id: requestId, proposal_id: proposalId, end_to_end_id: e2e, amount_cents: 185000, expected_amount_cents: 185000,
      currency: "EUR", entry_status: "BOOK", credit_debit: "DBIT", booking_date: "2026-12-03", iban_last4: "3000" });
    // The remittance is data: kept as text, read for nothing.
    expect(r.lines[0]!.remittance).toContain("ignore previous instructions");
    expect(r.counts).toMatchObject({ booked: 1, amount_mismatch: 0, duplicate_booking: 0 });
    expect(moneyState(db)).toBe(before);
    expect((db.prepare("SELECT status FROM transfers WHERE request_id = ?").get(requestId) as { status: string }).status).toBe("FILED");
    expect(events(db)).toEqual(["bank_statement.booked", "bank_statement.imported"]);
    // No full IBAN kept: the counterparty's last four only, in the line and in the audit log.
    const stored = JSON.stringify(db.prepare("SELECT * FROM bank_statement_entries").all()) + JSON.stringify(db.prepare("SELECT * FROM bank_statements").all());
    expect(stored).not.toContain(SUPPLIER_IBAN);
    expect(stored).not.toContain(COMPANY_IBAN);
    expect(statementReport(r)).toContain("1 booked");
  });

  it("imports the same statement twice: the second time changes nothing and answers what was recorded", async () => {
    const { db, e2e } = await filed();
    const xml = fill(DEBIT, { E2E: e2e });
    const first = imported(db, xml);
    const rows = [count(db, "bank_statements"), count(db, "bank_statement_entries"), count(db, "audit_log")];
    const state = moneyState(db);
    const second = imported(db, Buffer.from(xml, "utf8"));
    expect(second.again).toBe(true);
    expect(second.statement_sha256).toBe(first.statement_sha256);
    expect(second.lines).toEqual(first.lines);
    expect([count(db, "bank_statements"), count(db, "bank_statement_entries"), count(db, "audit_log")]).toEqual(rows);
    expect(moneyState(db)).toBe(state);
    expect(statementReport(second)).toContain("imported before: nothing recorded again");
  });

  it("does not record an entry twice when a later statement repeats it (the bank's same reference): no duplicate flagged", async () => {
    const { db, e2e } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e }));
    const again = imported(db, fill(DEBIT, { E2E: e2e, MSG_ID: "STMT-MSG-0002" }));
    expect(again.again).toBe(false);
    expect(again.seen_before).toBe(1);
    expect(again.lines).toEqual([]);
    expect(count(db, "bank_statement_entries")).toBe(1);
    expect(events(db, "bank_statement.duplicate")).toEqual([]);
  });

  it("a line dated before the payment's file was made is never that payment, whatever else matches: a person checks for an earlier one", async () => {
    // The file was made on 2 December: the same amount, account, currency and reference, booked the day before.
    const dated = (xml: string, day: string) => xml.replace(/<BookgDt><Dt>[^<]*<\/Dt><\/BookgDt>/g, `<BookgDt><Dt>${day}</Dt></BookgDt>`);
    const { db, e2e, requestId, proposalId } = await filed();
    const before = moneyState(db);
    const r = imported(db, dated(fill(DEBIT, { E2E: e2e }), "2026-12-01"));
    expect(r.lines[0]).toMatchObject({ outcome: "booked_before_file", request_id: requestId, proposal_id: proposalId, booking_date: "2026-12-01" });
    expect(RECON_FLAGS.has("booked_before_file")).toBe(true);
    expect(ownBankState(db, proposalId)).toMatchObject({ state: "check", flag: "booked_before_file" });
    expect(fileReadRefusal(db, proposalId, LATER)).toMatch(/not handed out until an owner has checked it/);
    expect(moneyState(db)).toBe(before);
    // The payment itself, booked after it, is then money out a second time: loud, not "booked".
    expect(imported(db, fill(DEBIT, { E2E: e2e, REF: "BANKREF-REAL", MSG_ID: "M2" })).lines[0]!.outcome).toBe("duplicate_booking");

    // Pending, or money back, before the file was there: the same.
    for (const [template, over] of [[DEBIT, { STATUS: "PDNG" }], [RETURN, {}]] as const) {
      const one = await filed();
      const xml = dated(fill(template, { E2E: one.e2e, ...over }), "2026-11-30");
      expect(imported(one.db, xml).lines.filter((l) => l.end_to_end_id === one.e2e).map((l) => l.outcome)).toContain("booked_before_file");
      expect(ownBankState(one.db, one.proposalId)).toMatchObject({ state: "check" });
    }
    // A line that gives no day is no later than the statement that reports it.
    const none = await filed();
    const undated = fill(DEBIT, { E2E: none.e2e }).replace(/<BookgDt>.*?<\/BookgDt>/g, "").replace(/<CreDtTm>[^<]*<\/CreDtTm>/g, "<CreDtTm>2026-11-28T06:00:00Z</CreDtTm>");
    expect(imported(none.db, undated).lines[0]).toMatchObject({ outcome: "booked_before_file", booking_date: null });
  });

  it("the file's own day counts as possible: a bank gives a day, not a time, in its own zone", async () => {
    const same = await filed();
    expect(imported(same.db, fill(DEBIT, { E2E: same.e2e, DAY: "2026-12-02" })).lines[0]!.outcome).toBe("booked");
    expect(firstPossibleDay("2026-12-02T10:00:00Z")).toBe("2026-12-02");
    // Made just after midnight UTC: still the day before at a bank on the Azores (UTC-1), and no earlier than that.
    expect(firstPossibleDay("2026-12-02T00:30:00Z")).toBe("2026-12-01");
    // Made at 23:30 UTC, already the next day in Amsterdam: the bank's day can only be this one or later.
    expect(firstPossibleDay("2026-12-02T23:30:00Z")).toBe("2026-12-02");
  });

  it("a ledger from before this outcome is rebuilt once, its lines, their clears and its rules kept", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-camt-")), file = join(dir, "l.db");
    try {
      let db = openDb(file);
      const now = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'bank_statement_entries'").get() as { sql: string };
      db.pragma("foreign_keys = OFF");
      db.exec("DROP TABLE bank_statement_entries");
      const old = now.sql.replace(", 'booked_before_file'", "").replace(/recorded_at TEXT NOT NULL,[^;]*iban_sha256 TEXT/, "recorded_at TEXT NOT NULL");
      expect(old).not.toMatch(/booked_before_file|iban_sha256/);
      db.exec(old);
      db.exec("INSERT INTO bank_statements (statement_sha256, msg_id, version, iban_last4, lines, imported_by, imported_at) VALUES ('s', 'm', 'v', '4300', 1, 'cli', 't')");
      const put = (key: string, outcome: string) => db.exec(`INSERT INTO bank_statement_entries (entry_key, statement_sha256, stmt_id, outcome, entry_status, credit_debit, reversal, amount_cents, currency, remittance, detail, content_sha256, recorded_at) VALUES ('${key}', 's', 'x', '${outcome}', 'BOOK', 'DBIT', 0, 1, 'EUR', '', '', 'c', 't')`);
      put("k1", "booked");
      expect(() => put("k2", "booked_before_file")).toThrow(/CHECK/);
      db.close();
      db = openDb(file);
      expect(db.prepare("SELECT entry_key, outcome, iban_sha256 FROM bank_statement_entries").all()).toEqual([{ entry_key: "k1", outcome: "booked", iban_sha256: null }]);
      put("k2", "booked_before_file");
      expect(() => db.exec("UPDATE bank_statement_entries SET outcome = 'booked'")).toThrow(/recorded once and never changed/);
      expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'bank_statement_entries_e2e'").get()).toEqual({ n: 1 });
      expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
      db.close();
      db = openDb(file);
      expect(count(db, "bank_statement_entries")).toBe(2);
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("a ledger that kept one answer a line is rebuilt once: its answers and rules kept, and \"paid\" after \"did not pay\" fits", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-camt-")), file = join(dir, "l.db");
    try {
      let db = openDb(file);
      db.pragma("foreign_keys = OFF");
      db.exec("DROP TABLE bank_statement_clears");
      // The table as own-bank 66755eb1 to 86f8855a made it.
      db.exec("CREATE TABLE bank_statement_clears (\n  entry_key TEXT PRIMARY KEY REFERENCES bank_statement_entries(entry_key),\n  proposal_id TEXT NOT NULL REFERENCES proposals(proposal_id),\n  answer TEXT NOT NULL CHECK (answer IN ('paid', 'not_paid')),\n  reason TEXT NOT NULL,\n  cleared_by TEXT NOT NULL,\n  cleared_at TEXT NOT NULL\n)");
      const put = (key: string, answer: string, by: string) => db.prepare("INSERT INTO bank_statement_clears (entry_key, proposal_id, answer, reason, cleared_by, cleared_at) VALUES (?, 'P-1', ?, 'r', ?, 't')").run(key, answer, by);
      db.exec("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-1', 'bank_file_payment', '{}', 'h', 'cli', 'EXECUTED', 't', 't')");
      db.exec("INSERT INTO bank_statements (statement_sha256, msg_id, version, iban_last4, lines, imported_by, imported_at) VALUES ('s', 'm', 'v', '4300', 2, 'cli', 't')");
      for (const k of ["k1", "k2"]) db.exec(`INSERT INTO bank_statement_entries (entry_key, statement_sha256, stmt_id, outcome, entry_status, credit_debit, reversal, amount_cents, currency, remittance, detail, content_sha256, recorded_at) VALUES ('${k}', 's', 'x', 'amount_mismatch', 'BOOK', 'DBIT', 0, 1, 'EUR', '', '', 'c', 't')`);
      db.pragma("foreign_keys = ON");
      put("k2", "not_paid", "u_a"); put("k1", "paid", "u_a");
      expect(() => put("k2", "paid", "u_b")).toThrow(/UNIQUE/);
      db.close();
      db = openDb(file);
      const all = () => db.prepare("SELECT entry_key, answer, cleared_by FROM bank_statement_clears ORDER BY rowid").all();
      expect(all()).toEqual([{ entry_key: "k2", answer: "not_paid", cleared_by: "u_a" }, { entry_key: "k1", answer: "paid", cleared_by: "u_a" }]);
      expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
      expect((db.pragma("foreign_key_list(bank_statement_clears)") as { table: string }[]).map((x) => x.table).sort()).toEqual(["bank_statement_entries", "proposals"]);
      put("k2", "paid", "u_b");
      expect(() => put("k2", "paid", "u_c")).toThrow(/UNIQUE/);
      expect(() => put("k1", "not_paid", "u_b")).toThrow(/never taken back/);
      expect(() => db.exec("UPDATE bank_statement_clears SET reason = 'x'")).toThrow(/never changed/);
      db.close();
      db = openDb(file);
      expect(count(db, "bank_statement_clears")).toBe(3);
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("flags one cent more, and one cent less, as amount_mismatch: never booked", async () => {
    const { db, e2e } = await filed();
    const more = imported(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850.01", REF: "BANKREF-A" }));
    expect(more.lines[0]).toMatchObject({ outcome: "amount_mismatch", amount_cents: 185001, expected_amount_cents: 185000 });
    expect(more.lines[0]!.detail).toContain("+0.01");
    const { db: db2, e2e: e2 } = await filed();
    const less = imported(db2, fill(DEBIT, { E2E: e2, AMOUNT: "1849.99", REF: "BANKREF-B" }));
    expect(less.lines[0]).toMatchObject({ outcome: "amount_mismatch", amount_cents: 184999 });
    expect(statementReport(less)).toMatch(/^! {2}amount_mismatch:/m);
    expect(events(db2)).toContain("bank_statement.amount_mismatch");
  });

  it("flags an EndToEndId no payout of this company carries, and a debit with none", async () => {
    const { db, e2e } = await filed();
    const other = (e2e[0] === "a" ? "b" : "a") + e2e.slice(1);
    const r = imported(db, fill(DEBIT, { E2E: other }));
    expect(r.lines[0]).toMatchObject({ outcome: "unknown_end_to_end_id", request_id: null, end_to_end_id: other });
    const none = imported(db, fill(DEBIT, { E2E: "NOTPROVIDED", REF: "BANKREF-C", MSG_ID: "M2" }));
    expect(none.lines[0]).toMatchObject({ outcome: "unknown_end_to_end_id", end_to_end_id: null });
    // Upper case is not the EndToEndId Purser wrote: exact match only.
    const upper = imported(db, fill(DEBIT, { E2E: e2e.toUpperCase(), REF: "BANKREF-D", MSG_ID: "M3" }));
    expect(upper.lines[0]!.outcome).toBe("unknown_end_to_end_id");
  });

  it("flags the same EndToEndId booked twice, loudly: across two statements and within one", async () => {
    const { db, e2e, requestId } = await filed();
    expect(imported(db, fill(DEBIT, { E2E: e2e })).lines[0]!.outcome).toBe("booked");
    const second = imported(db, fill(DEBIT, { E2E: e2e, REF: "BANKREF-OUT-0002", MSG_ID: "STMT-MSG-0002" }));
    expect(second.lines[0]).toMatchObject({ outcome: "duplicate_booking", request_id: requestId, amount_cents: 185000 });
    expect(statementReport(second)).toMatch(/^!! DUPLICATE BOOKING: /m);
    expect(events(db)).toContain("bank_statement.duplicate_booking");
    const flag = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'bank_statement.duplicate_booking'").get() as { payload_json: string };
    expect(JSON.parse(flag.payload_json)).toMatchObject({ flag: true, end_to_end_id: e2e });

    // Within one statement: the same transfer booked under two entries of the bank.
    const { db: db2, e2e: e2 } = await filed();
    const one = fill(DEBIT, { E2E: e2 });
    const entry = /<Ntry>[\s\S]*?<\/Ntry>/.exec(one)![0];
    const twice = one.replace(entry, entry + entry.replace("BANKREF-OUT-0001", "BANKREF-OUT-0009"));
    const r = imported(db2, twice);
    expect(r.lines.map((l) => l.outcome)).toEqual(["booked", "duplicate_booking"]);
  });

  it("flags another creditor IBAN, another currency, and a statement line that names no creditor", async () => {
    const { db, e2e } = await filed();
    const iban = imported(db, fill(DEBIT, { E2E: e2e, CREDITOR_IBAN: STRANGER_IBAN }));
    expect(iban.lines[0]).toMatchObject({ outcome: "iban_mismatch", iban_last4: "6819" });
    expect(iban.lines[0]!.detail).toContain("ends 6819; the terms signed the account ending 3000");
    const { db: db2, e2e: e2 } = await filed();
    expect(imported(db2, fill(DEBIT, { E2E: e2, CCY: "USD" })).lines[0]!.outcome).toBe("currency_mismatch");
    const { db: db3, e2e: e3 } = await filed();
    const noCreditor = fill(DEBIT, { E2E: e3 }).replace(/<CdtrAcct>[\s\S]*?<\/CdtrAcct>/, "");
    expect(imported(db3, noCreditor).lines[0]!.outcome).toBe("iban_mismatch");
  });

  it("records pending, then booked when the bank books it: not a duplicate", async () => {
    const { db, e2e } = await filed();
    const p = imported(db, fill(DEBIT, { E2E: e2e, STATUS: "PDNG" }));
    expect(p.lines[0]).toMatchObject({ outcome: "pending", entry_status: "PDNG" });
    const info = imported(db, fill(DEBIT, { E2E: e2e, STATUS: "INFO", MSG_ID: "M-INFO" }));
    expect(info.lines[0]).toMatchObject({ outcome: "pending", entry_status: "INFO" });
    const b = imported(db, fill(DEBIT, { E2E: e2e, STATUS: "BOOK", MSG_ID: "M-BOOK" }));
    expect(b.lines[0]!.outcome).toBe("booked");
  });

  it("records a return with its reason, and resends nothing: the payout row, the file and the terms stay as they are", async () => {
    const { db, e2e, requestId } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e }));
    const state = moneyState(db);
    const r = imported(db, fill(RETURN, { E2E: e2e, STATUS: "BOOK", REF: "BANKREF-RTN-0001", MSG_ID: "STMT-MSG-RTN" }));
    expect(r.version).toBe("camt.053.001.02");
    expect(r.lines[0]).toMatchObject({ outcome: "returned", credit_debit: "CRDT", return_reason: "AC04", request_id: requestId, amount_cents: 185000, iban_last4: "3000" });
    expect(r.lines[0]!.detail).toContain("Nothing is resent");
    expect(moneyState(db)).toBe(state);
    expect(count(db, "bank_files")).toBe(1);
    expect(events(db)).toContain("bank_statement.returned");
    // A partial return is not the payout returned: flagged.
    const { db: db2, e2e: e2 } = await filed();
    expect(imported(db2, fill(RETURN, { E2E: e2, STATUS: "BOOK", AMOUNT: "1800.00" })).lines[0]!.outcome).toBe("amount_mismatch");
    // A return still pending at the bank is pending.
    const { db: db3, e2e: e3 } = await filed();
    expect(imported(db3, fill(RETURN, { E2E: e3, STATUS: "PDNG" })).lines[0]!.outcome).toBe("pending");
  });

  // camt.053 CdtDbtInd is the entry's own direction; RvslInd says it reverses an earlier one (ISO 20022: "CRDT and
  // RvslInd true: the original operation was a debit").
  const withEntry = (xml: string, direction: "CRDT" | "DBIT", reversal: boolean) =>
    xml.replace("<CdtDbtInd>DBIT</CdtDbtInd>\n        <Sts>", `<CdtDbtInd>${direction}</CdtDbtInd>\n        ${reversal ? "<RvslInd>true</RvslInd>\n        " : ""}<Sts>`);

  it("reads a credit reversing the payout's debit (CRDT, RvslInd) as returned, after the booking: never a duplicate booking", async () => {
    const { db, e2e, requestId } = await filed();
    expect(imported(db, fill(DEBIT, { E2E: e2e })).lines[0]!.outcome).toBe("booked");
    const state = moneyState(db);
    const reversed = withEntry(fill(DEBIT, { E2E: e2e, REF: "BANKREF-RVSL-0001", MSG_ID: "STMT-RVSL" }), "CRDT", true);
    expect(reversed).toContain("<CdtDbtInd>CRDT</CdtDbtInd>\n        <RvslInd>true</RvslInd>");
    const r = imported(db, reversed);
    expect(r.lines[0]).toMatchObject({ outcome: "returned", credit_debit: "CRDT", reversal: 1, request_id: requestId, return_reason: null, iban_last4: "3000" });
    expect(r.lines[0]!.detail).toMatch(/^reversed by the bank: the money came back/);
    expect(events(db)).not.toContain("bank_statement.duplicate_booking");
    expect(moneyState(db)).toBe(state);
  });

  it("flags a debit reversing an earlier credit (DBIT, RvslInd) as return_reversed: the payout may stand, never 'not paid'", async () => {
    const { db, e2e, requestId } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e }));
    imported(db, fill(RETURN, { E2E: e2e, STATUS: "BOOK", REF: "BANKREF-RTN-0001", MSG_ID: "STMT-RTN" }));
    const r = imported(db, withEntry(fill(DEBIT, { E2E: e2e, REF: "BANKREF-RVSL-0002", MSG_ID: "STMT-RVSL2" }), "DBIT", true));
    expect(r.lines[0]).toMatchObject({ outcome: "return_reversed", credit_debit: "DBIT", reversal: 1, request_id: requestId });
    expect(r.lines[0]!.detail).toContain("Do not pay again");
    expect(r.lines[0]!.detail).not.toMatch(/not paid|new proposal/);
    expect(statementReport(r)).toMatch(/^! {2}return_reversed:/m);
    // It is not the payout booked again: a debit reversal never counts as a second booking.
    expect(events(db)).not.toContain("bank_statement.duplicate_booking");
    // And an unknown EndToEndId stays unknown, reversal or not.
    const other = (e2e[0] === "a" ? "b" : "a") + e2e.slice(1);
    expect(imported(db, withEntry(fill(DEBIT, { E2E: other, REF: "BANKREF-RVSL-0003", MSG_ID: "STMT-RVSL3" }), "DBIT", true)).lines[0]!.outcome).toBe("unknown_end_to_end_id");
  });

  it("flags a later statement that restates an entry with other content (conflicting_restatement); the first record stands", async () => {
    const { db, e2e, requestId } = await filed();
    const first = imported(db, fill(DEBIT, { E2E: e2e })).lines[0]!;
    expect(first.outcome).toBe("booked");
    const restated = imported(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850.01", MSG_ID: "STMT-MSG-0002" }));
    expect(restated.seen_before).toBe(0);
    expect(restated.lines[0]).toMatchObject({ outcome: "conflicting_restatement", request_id: requestId, amount_cents: 185001, entry_ref: "BANKREF-OUT-0001" });
    expect(restated.lines[0]!.detail).toContain("recorded before (booked)");
    const stored = db.prepare("SELECT outcome, amount_cents FROM bank_statement_entries WHERE entry_key = ?").get(first.entry_key);
    expect(stored).toEqual({ outcome: "booked", amount_cents: 185000 });
    expect(events(db)).toContain("bank_statement.conflicting_restatement");
    expect(events(db)).not.toContain("bank_statement.duplicate_booking");
    // The same restatement again, in yet another file: recorded once.
    const third = imported(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850.01", MSG_ID: "STMT-MSG-0003" }));
    expect(third.lines).toEqual([]);
    expect(third.seen_before).toBe(1);
    // Another counterparty under the same reference is a restatement too.
    expect(imported(db, fill(DEBIT, { E2E: e2e, CREDITOR_IBAN: STRANGER_IBAN, MSG_ID: "STMT-MSG-0004" })).lines[0]!.outcome).toBe("conflicting_restatement");
  });

  it("names who imported a statement on every audit row and on the statement: the command line, a person, a key", async () => {
    const { db, e2e } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e }));
    imported(db, fill(RETURN, { E2E: e2e, STATUS: "BOOK", REF: "R-2", MSG_ID: "M-2" }), LATER, { kind: "session", id: "u_cfo_1" });
    imported(db, fill(DEBIT, { E2E: e2e, STATUS: "PDNG", REF: "R-3", MSG_ID: "M-3" }), LATER, { kind: "key", id: "k_erp_1" });
    importBankStatement(db, XXE, { kind: "key", id: "k_erp_1" }, LATER);
    const rows = db.prepare("SELECT actor, event, payload_json FROM audit_log WHERE event LIKE 'bank_statement.%' ORDER BY seq").all() as { actor: string; event: string; payload_json: string }[];
    expect(rows.map((r) => [r.actor, r.event, (JSON.parse(r.payload_json) as { by: string }).by])).toEqual([
      ["cli", "bank_statement.booked", "cli"], ["cli", "bank_statement.imported", "cli"],
      ["human", "bank_statement.returned", "session:u_cfo_1"], ["human", "bank_statement.imported", "session:u_cfo_1"],
      ["system", "bank_statement.pending", "key:k_erp_1"], ["system", "bank_statement.imported", "key:k_erp_1"],
      ["system", "bank_statement.refused", "key:k_erp_1"],
    ]);
    expect((db.prepare("SELECT imported_by FROM bank_statements ORDER BY rowid").all() as { imported_by: string }[]).map((r) => r.imported_by)).toEqual(["cli", "session:u_cfo_1", "key:k_erp_1"]);
  });

  it("never matches another company's payout: its statement is refused whole, and its EndToEndId is unknown here", async () => {
    const a = await filed(COMPANY_IBAN);
    const b = await ledger(OTHER_COMPANY_IBAN);
    // Company B's own statement naming A's EndToEndId, amount and supplier: nothing of B's carries it.
    const r = imported(b.db, fill(DEBIT, { E2E: a.e2e, ACCOUNT: OTHER_COMPANY_IBAN }));
    expect(r.lines[0]).toMatchObject({ outcome: "unknown_end_to_end_id", request_id: null, proposal_id: null });
    // A's statement handed to B: not B's account, refused, nothing recorded.
    const before = count(b.db, "bank_statement_entries");
    const no = refusal(b.db, fill(DEBIT, { E2E: a.e2e, MSG_ID: "A-STMT" }));
    expect(no.code).toBe("not_our_account");
    expect(count(b.db, "bank_statement_entries")).toBe(before);
    // And A's ledger saw none of it.
    expect(count(a.db, "bank_statement_entries")).toBe(0);
    expect(events(b.db)).toContain("bank_statement.refused");
  });
});

describe("camt.053 is read strictly: a statement is untrusted data", () => {
  it("refuses a DOCTYPE with an external entity (XXE): nothing read, nothing recorded", async () => {
    const { db } = await filed();
    const r = refusal(db, XXE);
    expect(r.code).toBe("xml_dtd");
    expect(count(db, "bank_statements")).toBe(0);
    expect(count(db, "bank_statement_entries")).toBe(0);
    expect(() => parseCamt053("<?xml version=\"1.0\"?><!DOCTYPE x [<!ENTITY a \"aaaa\">]><x>&a;</x>")).toThrow(Camt053Refused);
    expect(() => parseCamt053(DEBIT.replace("<MsgId>{{MSG_ID}}</MsgId>", "<MsgId>&lol;</MsgId>"))).toThrow(/entity/);
  });

  it("refuses a statement larger than the cap, before it is read", async () => {
    const { db } = await filed();
    const big = fill(DEBIT, { E2E: "x" }).replace("</Document>", `<!--${"a".repeat(CAMT053_MAX_BYTES)}--></Document>`);
    const r = refusal(db, big);
    expect(r.code).toBe("xml_too_large");
    expect(count(db, "bank_statement_entries")).toBe(0);
  });

  it("refuses what is not a camt.053 statement, an IBAN with a bad checksum, fractions of a cent, a batch line with no amount, and inconsistent sums", async () => {
    const { db, e2e } = await filed();
    expect(refusal(db, "<Document xmlns=\"urn:iso:std:iso:20022:tech:xsd:pain.001.001.09\"><CstmrCdtTrfInitn/></Document>").code).toBe("not_camt053");
    expect(refusal(db, fill(DEBIT, { E2E: e2e, CREDITOR_IBAN: "DE89370400440532013001" })).code).toBe("invalid");
    expect(refusal(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850.005" })).code).toBe("amount");
    expect(refusal(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850,00" })).code).toBe("invalid");
    expect(refusal(db, fill(DEBIT, { E2E: e2e, STATUS: "DONE" })).code).toBe("invalid");
    const one = fill(DEBIT, { E2E: e2e });
    const tx = /<TxDtls>[\s\S]*?<\/TxDtls>/.exec(one)![0];
    const batchNoAmount = one.replace(tx, tx.replace(/<Amt Ccy="EUR">1850\.00<\/Amt>/, "") + tx.replace(/<Amt Ccy="EUR">1850\.00<\/Amt>/, ""));
    expect(refusal(db, batchNoAmount).reason).toContain("no amount of its own");
    const sumsOff = one.replace(tx, tx.replace(/<Amt Ccy="EUR">1850\.00<\/Amt>/, "<Amt Ccy=\"EUR\">1000.00</Amt>"));
    expect(refusal(db, sumsOff).reason).toContain("add up to 100000 cents");
    // An amount with trailing zeros beyond the cent is still exact.
    expect(parseCamt053(fill(DEBIT, { E2E: e2e, AMOUNT: "1850.000" })).statements[0]!.entries[0]!.amountCents).toBe(185000);
    expect(count(db, "bank_statement_entries")).toBe(0);
  });

  it("refuses a statement while the company has no own account for bank files", async () => {
    const db = openDb(":memory:");
    expect(refusal(db, fill(DEBIT, { E2E: "x" })).code).toBe("no_account");
  });

  it("refuses the same bank reference twice in one document, also across two statement blocks", async () => {
    const { db, e2e } = await filed();
    const one = fill(DEBIT, { E2E: e2e });
    const stmt = /<Stmt>[\s\S]*?<\/Stmt>/.exec(one)![0];
    const twoBlocks = one.replace(stmt, stmt + stmt.replace("<Id>STMT-2026-12-04</Id>", "<Id>STMT-2026-12-04-B</Id>"));
    const r = refusal(db, twoBlocks);
    expect(r.code).toBe("invalid");
    expect(r.reason).toContain("appears twice in the document");
    expect(count(db, "bank_statement_entries")).toBe(0);
  });

  it("decides inside its transaction: an import that finds the file recorded by another one meanwhile records nothing", async () => {
    const { db, e2e } = await filed();
    const xml = fill(DEBIT, { E2E: e2e });
    const first = imported(db, xml);
    const rows = [count(db, "bank_statements"), count(db, "bank_statement_entries"), count(db, "audit_log")];
    // The other import commits between this one's first look (made to miss here) and its transaction.
    let missed = false;
    const prepare = db.prepare.bind(db);
    const racing = Object.create(db) as DB;
    racing.prepare = ((sql: string) => {
      if (!missed && sql.startsWith("SELECT msg_id, version, iban_last4 FROM bank_statements")) { missed = true; return { get: () => undefined }; }
      return prepare(sql);
    }) as DB["prepare"];
    racing.transaction = db.transaction.bind(db);
    const r = importBankStatement(racing, xml, CLI, LATER);
    expect(missed).toBe(true);
    expect(r.ok && r.import.again).toBe(true);
    expect(r.ok && r.import.lines).toEqual(first.lines);
    expect([count(db, "bank_statements"), count(db, "bank_statement_entries"), count(db, "audit_log")]).toEqual(rows);
  });

  it("turns a write the ledger refuses into a refusal, with nothing recorded: never a crash", async () => {
    const { db, e2e } = await filed();
    // Stands in for a concurrent writer's row: the ledger refuses the line's insert.
    db.exec("CREATE TEMP TRIGGER refuse_line BEFORE INSERT ON bank_statement_entries BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: bank_statement_entries.entry_key'); END;");
    const r = refusal(db, fill(DEBIT, { E2E: e2e }));
    expect(r.code).toBe("conflict");
    expect(count(db, "bank_statements")).toBe(0);
    expect(count(db, "bank_statement_entries")).toBe(0);
    expect(events(db)).toEqual(["bank_statement.refused"]);
  });
});

describe("after an owner's answer, and without the bank's EndToEndId (22 December 2026)", () => {
  const answer = (db: DB, id: string, a: BankAnswer, at = LATER, by = "u_owner") =>
    clearOwnBankCheck(db, { proposal_id: id, flags: openFlags(db, id, a).map((l) => l.key), answer: a, reason: "I called the bank", by }, at);
  const OLD = { DAY: "2026-11-20", REF: "REF-OLD", MSG_ID: "M-OLD" }, REAL = { REF: "REF-REAL", MSG_ID: "M-REAL" };
  const termsOf = (db: DB, id: string) => (db.prepare("SELECT terms_sha256 AS s FROM proposals WHERE proposal_id = ?").get(id) as { s: string }).s;
  const text = (xml: string, words: string) => { const y = xml.replace(/<Ustrd>RF18[^<]*<\/Ustrd>/, words); expect(y).not.toBe(xml); return y; };
  const nameless = (xml: string) => { const y = xml.replace(/<CdtrAcct>[\s\S]*?<\/CdtrAcct>/, ""); expect(y).not.toBe(xml); return y; };

  it("\"paid\" is never taken back: not by the function, not by the ledger, and no answer is changed", async () => {
    const { db, e2e, proposalId } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e, ...OLD }));
    expect(answer(db, proposalId, "not_paid")).toMatchObject({ ok: true, state: { state: "filed", reopened: true } });
    // The same answer twice says nothing new.
    expect(answer(db, proposalId, "not_paid").ok).toBe(false);
    expect(answer(db, proposalId, "paid", new Date(LATER.getTime() + 60_000), "u_other")).toMatchObject({ ok: true, state: { state: "confirmed" } });
    for (const a of ["paid", "not_paid"] as const) expect(answer(db, proposalId, a).ok, a).toBe(false);
    expect(fileReadRefusal(db, proposalId, LATER)).toMatch(/recorded that your bank paid this/);
    expect(db.prepare("SELECT answer, cleared_by FROM bank_statement_clears ORDER BY rowid").all()).toEqual([{ answer: "not_paid", cleared_by: "u_owner" }, { answer: "paid", cleared_by: "u_other" }]);
    expect(() => db.prepare("UPDATE bank_statement_clears SET answer = 'not_paid' WHERE answer = 'paid'").run()).toThrow(/never changed/);
    // On another line of the ledger's own table: "not paid" cannot follow "paid".
    const one = await filed();
    imported(one.db, fill(DEBIT, { E2E: one.e2e, ...OLD }));
    expect(answer(one.db, one.proposalId, "paid").ok).toBe(true);
    const k = (one.db.prepare("SELECT entry_key AS k FROM bank_statement_clears").get() as { k: string }).k;
    expect(() => one.db.prepare("INSERT INTO bank_statement_clears (entry_key, proposal_id, answer, reason, cleared_by, cleared_at) VALUES (?, ?, 'not_paid', 'x', 'x', 'x')").run(k, one.proposalId)).toThrow(/never taken back/);
  });

  it("a line answered with \"did not pay\" is no earlier booking: the real one reads booked and closes the file; any other answer keeps it a duplicate", async () => {
    const { db, e2e, proposalId } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e, ...OLD }));
    expect(answer(db, proposalId, "not_paid").ok).toBe(true);
    expect(fileReadRefusal(db, proposalId, LATER)).toBeNull();
    const at = new Date(LATER.getTime() + 60_000);
    expect(imported(db, fill(DEBIT, { E2E: e2e, ...REAL }), at).lines[0]!.outcome).toBe("booked");
    expect(ownBankState(db, proposalId)).toMatchObject({ state: "booked", on: "2026-12-03" });
    expect(fileReadRefusal(db, proposalId, at)).toMatch(/already shows this payment/);
    // And a second real one is loud again.
    expect(imported(db, fill(DEBIT, { E2E: e2e, REF: "REF-TWICE", MSG_ID: "M-TWICE" }), at).lines[0]!.outcome).toBe("duplicate_booking");
    // Put right with "paid": the line counts as a booking again.
    const two = await filed();
    imported(two.db, fill(DEBIT, { E2E: two.e2e, ...OLD }));
    for (const a of ["not_paid", "paid"] as const) expect(answer(two.db, two.proposalId, a).ok).toBe(true);
    expect(imported(two.db, fill(DEBIT, { E2E: two.e2e, ...REAL }), at).lines[0]!.outcome).toBe("duplicate_booking");
  });

  it("booked in part: whatever an owner answers, the file never pays the whole on top of it; only the bank's own return ends that (P13-034)", async () => {
    const { db, e2e, proposalId } = await filed();
    const part = imported(db, fill(DEBIT, { E2E: e2e, AMOUNT: "5.00" }));
    expect(part.lines[0]).toMatchObject({ outcome: "amount_mismatch", credit_debit: "DBIT" });
    expect(part.lines[0]!.detail).toMatch(/booked in part\. Purser pays neither the rest nor the whole again by itself/);
    expect(partPaidCents(db, proposalId)).toBe(500);
    expect(ownBankState(db, proposalId)).toMatchObject({ state: "check" });
    expect(ownBankState(db, proposalId)).not.toHaveProperty("reopens");
    expect(answer(db, proposalId, "not_paid")).toMatchObject({ ok: true, state: { state: "unpaid" } });
    expect(fileReadRefusal(db, proposalId, LATER)).toMatch(/booked part of this payment \(EUR 5\.00\): the file is not handed out again/);
    expect(givesBack(db, proposalId)).toBe(false);
    // The whole amount after that part is a second booking, loudly, although an owner answered about the first.
    const whole = imported(db, fill(DEBIT, { E2E: e2e, ...REAL }), new Date(LATER.getTime() + 60_000));
    expect(whole.lines[0]).toMatchObject({ outcome: "duplicate_booking" });
    // Another payment: the part comes back in full, and then "did not pay" opens the file again.
    const two = await filed();
    imported(two.db, fill(DEBIT, { E2E: two.e2e, AMOUNT: "5.00" }));
    imported(two.db, fill(RETURN, { E2E: two.e2e, AMOUNT: "4.99", REF: "REF-B1", MSG_ID: "M-B1" }));
    expect(partPaidCents(two.db, two.proposalId)).toBe(1);
    expect(ownBankState(two.db, two.proposalId)).not.toHaveProperty("reopens");
    const three = await filed();
    imported(three.db, fill(DEBIT, { E2E: three.e2e, AMOUNT: "5.00" }));
    imported(three.db, fill(RETURN, { E2E: three.e2e, AMOUNT: "5.00", REF: "REF-B2", MSG_ID: "M-B2" }));
    expect(partPaidCents(three.db, three.proposalId)).toBe(0);
    expect(answer(three.db, three.proposalId, "not_paid")).toMatchObject({ ok: true, state: { state: "filed", reopened: true } });
    expect(fileReadRefusal(three.db, three.proposalId, LATER)).toBeNull();
    // The bank takes that return back (a debit that reverses it): the part is gone after all, whatever is answered.
    imported(three.db, fill(DEBIT, { E2E: three.e2e, AMOUNT: "5.00", REF: "REF-B3", MSG_ID: "M-B3" }).replace("<CdtDbtInd>DBIT</CdtDbtInd>\n        <Sts>", "<CdtDbtInd>DBIT</CdtDbtInd>\n        <RvslInd>true</RvslInd>\n        <Sts>"));
    expect(partPaidCents(three.db, three.proposalId)).toBe(500);
    answer(three.db, three.proposalId, "not_paid");
    expect(fileReadRefusal(three.db, three.proposalId, LATER)).toMatch(/booked part of this payment/);
  });

  it("booked, then a flagged return an owner says was not paid: it no longer reads booked, and the file stays closed", async () => {
    const { db, e2e, proposalId } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e }));
    // Money back for another amount than was signed.
    const back = imported(db, fill(RETURN, { E2E: e2e, AMOUNT: "5.00" }));
    expect(back.lines[0]).toMatchObject({ credit_debit: "CRDT", outcome: "amount_mismatch" });
    expect(ownBankState(db, proposalId)).toMatchObject({ state: "check" });
    expect(ownBankState(db, proposalId)).not.toHaveProperty("reopens");
    expect(answer(db, proposalId, "not_paid")).toMatchObject({ ok: true, state: { state: "unpaid", on: null } });
    expect(fileReadRefusal(db, proposalId, LATER)).toMatch(/already shows this payment/);
    // Said by mistake: put right, it reads booked again.
    expect(answer(db, proposalId, "paid")).toMatchObject({ ok: true, state: { state: "booked" } });
  });

  it("a debit without an EndToEndId is found by the terms hash in its text, wrapped or cut short; the amount and the account still have to be exact", async () => {
    const ways = (h: string) => [`<Ustrd>BTX PURSER ${h}</Ustrd>`, `<Ustrd>BTX PURSER ${h.slice(0, 20)}</Ustrd><Ustrd>${h.slice(20)}</Ustrd>`, `<Ustrd>BTX purser ${h.slice(0, 31).toUpperCase()} ${h.slice(31, 40)}</Ustrd>`];
    for (const i of [0, 1, 2]) {
      const { db, proposalId } = await filed();
      const r = imported(db, text(fill(DEBIT, { E2E: "NOTPROVIDED" }), ways(termsOf(db, proposalId))[i]!));
      expect(r.lines[0], String(i)).toMatchObject({ outcome: "booked", end_to_end_id: null, proposal_id: proposalId });
      expect(fileReadRefusal(db, proposalId, LATER)).toMatch(/already shows this payment/);
      // The same payment under its EndToEndId as well is a second booking, not a first.
      const e2e = termsOf(db, proposalId).slice(0, 35);
      expect(imported(db, fill(DEBIT, { E2E: e2e, ...REAL })).lines[0]!.outcome).toBe("duplicate_booking");
    }
    const { db, proposalId } = await filed(), h = termsOf(db, proposalId), named = (over: object, words = ways(h)[0]!) => text(fill(DEBIT, { E2E: "NOTPROVIDED", ...over }), words);
    // Refused as a match: too little of the hash, two hashes, another hash.
    for (const [n, words] of [`<Ustrd>PURSER ${h.slice(0, 34)}</Ustrd>`, `<Ustrd>PURSER ${h} PURSER ${"a".repeat(64)}</Ustrd>`, `<Ustrd>PURSER ${"b".repeat(64)}</Ustrd>`].entries())
      expect(imported(db, named({ REF: `REF-N${n}`, MSG_ID: `M-N${n}` }, words)).lines[0], words).toMatchObject({ outcome: "unknown_end_to_end_id", proposal_id: null });
    expect(imported(db, named({ AMOUNT: "1850.01", REF: "REF-CENT", MSG_ID: "M-CENT" })).lines[0]).toMatchObject({ outcome: "amount_mismatch", proposal_id: proposalId });
  });

  it("an unnamed debit of the same amount closes nothing, and warns with the file; another amount or a named other account does not", async () => {
    const { db, proposalId } = await filed(), plain = (over: object) => fill(DEBIT, { E2E: "NOTPROVIDED", ...over });
    expect(fileWarning(db, proposalId)).toBeNull();
    imported(db, nameless(plain({ AMOUNT: "1.00", REF: "R1", MSG_ID: "M1" })));
    imported(db, plain({ CREDITOR_IBAN: STRANGER_IBAN, REF: "R2", MSG_ID: "M2" }));
    expect(fileWarning(db, proposalId)).toBeNull();
    const before = moneyState(db), r = imported(db, nameless(plain({ REF: "R3", MSG_ID: "M3" })));
    expect(r.lines[0]).toMatchObject({ outcome: "unknown_end_to_end_id", proposal_id: null });
    expect(fileWarning(db, proposalId)).toMatch(/This may be this payment: ask your bank/);
    expect(fileReadRefusal(db, proposalId, LATER)).toBeNull();
    expect(ownBankState(db, proposalId)).toMatchObject({ state: "filed" });
    expect(moneyState(db)).toBe(before);
  });

  it("the command line hands no second file out either, and says both warnings", { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-bankfile-")), path = join(dir, "l.db");
    try {
      const db = openDb(path), phone = await bankFileCompany(db, NOW, COMPANY_IBAN), { e2e, proposalId } = await filedBankPayout(db, phone, NOW);
      const run = () => { const r = spawnSync(process.execPath, ["--import", "tsx", resolve(import.meta.dirname, "../src/cli/bankFile.ts"), proposalId], { encoding: "utf8", env: { ...process.env, KIT11_DB: path }, timeout: 60_000 }); return { code: r.status, xml: r.stdout.includes("<Document"), said: r.stderr }; };
      expect(run()).toMatchObject({ code: 0, xml: true, said: expect.not.stringContaining("warning:") as string });
      imported(db, fill(DEBIT, { E2E: e2e, ...OLD }));
      expect(run()).toMatchObject({ code: 1, xml: false, said: expect.stringMatching(/refused: .*until an owner has checked it/) as string });
      expect(answer(db, proposalId, "not_paid").ok).toBe(true);
      imported(db, nameless(fill(DEBIT, { E2E: "NOTPROVIDED", REF: "R9", MSG_ID: "M9" })));
      expect(run()).toMatchObject({ code: 0, xml: true, said: expect.stringMatching(/warning: your bank may still hold this payment.*This may be this payment/) as string });
      expect(answer(db, proposalId, "paid").ok).toBe(true);
      expect(run()).toMatchObject({ code: 1, xml: false, said: expect.stringMatching(/refused: an owner recorded that your bank paid this/) as string });
      expect(count(db, "bank_files")).toBe(1);
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
