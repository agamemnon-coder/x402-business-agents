// MT940 and bank CSV files (src/payouts/mt940.ts, src/payouts/bankCsv.ts, src/payouts/statementFile.ts): they come out
// in the shape of a camt.053 and go through the one matching rule (src/payouts/statementRecon.ts). A paid bill is ticked
// off only on the exact amount, currency, own account, supplier's account and Purser's own reference; a line that lacks
// one is flagged for a person. A file that is cut, changed, mixed up, too large or of no known layout is refused whole.
// Breaks if one cent off, another IBAN, a direct debit or a line without a reference reads "booked"; if a half file, a
// balance that does not add up, a formula or a NUL is read; if text in a description names a field; if an overlap hides
// a second booking; or if any of it touches a payout. Every file here is made up (test/support/statementFiles.ts).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { CSV_PROFILES } from "../src/payouts/bankCsv.js";
import type { Camt053 } from "../src/payouts/camt053.js";
import { parseStatementFile } from "../src/payouts/statementFile.js";
import { importBankStatement, statementReport, type StatementImport } from "../src/payouts/statementRecon.js";
import { decodeStatement, STATEMENT_MAX_BYTES, StatementRefused } from "../src/payouts/statementBytes.js";
import { csvCents, dutchIban, swiftCents, textFields } from "../src/payouts/statementText.js";
import { bankFileCompany, COMPANY_IBAN, fill, filedBankPayout, STRANGER_IBAN, SUPPLIER_IBAN } from "./support/bankFileLedger.js";
import { ASN_IBAN, FORMATS, ING_IBAN, ingMt940, KNAB_IBAN, RABO_IBAN, type Move } from "./support/statementFiles.js";

const NOW = new Date("2026-12-02T10:00:00Z");
const LATER = new Date("2026-12-10T07:00:00Z");
const DAY = "2026-12-03";
const NAMES = Object.keys(FORMATS);

async function filed(own: string): Promise<{ db: DB; e2e: string; hash: string; requestId: string; proposalId: string }> {
  const db = openDb(":memory:");
  const phone = await bankFileCompany(db, NOW, own);
  const f = await filedBankPayout(db, phone, NOW);
  return { db, ...f, hash: (db.prepare("SELECT terms_sha256 FROM bank_files").get() as { terms_sha256: string }).terms_sha256 };
}
/** The payment as the bank would show it: Purser's text in the description, the EndToEndId where the format has a place. */
const paid = (f: { e2e: string; hash: string }, over: Partial<Move> = {}): Move => ({ cents: -185_000, day: DAY, e2e: f.e2e, text: `RF18 BTX 2026 12 PURSER ${f.hash}`, ...over });
const other = (day: string, cents: number, over: Partial<Move> = {}): Move => ({ cents, day, iban: STRANGER_IBAN, text: "Factuur 12", ...over });
const imported = (db: DB, file: string | Uint8Array): StatementImport => {
  const r = importBankStatement(db, file, { kind: "cli", id: null }, LATER);
  if (!r.ok) throw new Error(`${r.code}: ${r.reason}`);
  return r.import;
};
const code = (file: string | Uint8Array): string => {
  try { parseStatementFile(file); } catch (e) { if (e instanceof StatementRefused) return e.code; throw e; }
  return "read";
};
const lines = (d: Camt053) => d.statements.flatMap((s) => s.entries);
const moneyState = (db: DB) => JSON.stringify(["transfers", "proposals", "bank_files", "approvals"].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
const count = (db: DB, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
const outcomes = (s: StatementImport) => s.lines.map((l) => l.outcome);

describe.each(NAMES)("%s", (name) => {
  const { own, build } = FORMATS[name]!;

  it("ticks off the payment on the exact amount, accounts and reference, and touches no payout", async () => {
    const f = await filed(own);
    const before = moneyState(f.db);
    const r = imported(f.db, build([other(DAY, 50_000), paid(f), other("2026-12-04", -1_999)]));
    expect(r.ignored).toBe(1);
    expect(r.lines).toHaveLength(2);
    expect(r.lines.find((l) => l.proposal_id === f.proposalId)).toMatchObject({ outcome: "booked", request_id: f.requestId, amount_cents: 185_000, currency: "EUR", credit_debit: "DBIT", booking_date: DAY, iban_last4: "3000" });
    expect(outcomes(r).filter((o) => o === "unknown_end_to_end_id")).toHaveLength(1);
    expect(moneyState(f.db)).toBe(before);
    expect((f.db.prepare("SELECT status FROM transfers WHERE request_id = ?").get(f.requestId) as { status: string }).status).toBe("FILED");
    const stored = JSON.stringify(f.db.prepare("SELECT iban_last4, detail, stmt_id FROM bank_statement_entries").all()) + JSON.stringify(f.db.prepare("SELECT * FROM bank_statements").all()) + JSON.stringify(f.db.prepare("SELECT payload_json FROM audit_log WHERE event LIKE 'bank_statement.%'").all());
    expect(stored).not.toContain(SUPPLIER_IBAN);
    expect(stored).not.toContain(own);
  });

  it("the same file again records nothing", async () => {
    const f = await filed(own), file = build([paid(f)]);
    const one = imported(f.db, file), rows = [count(f.db, "bank_statement_entries"), count(f.db, "audit_log")];
    const two = imported(f.db, new TextEncoder().encode(file));
    expect([two.again, two.lines]).toEqual([true, one.lines]);
    expect([count(f.db, "bank_statement_entries"), count(f.db, "audit_log")]).toEqual(rows);
  });

  it("one cent more or less, another account, no account, no reference, a wrong reference and a day before the file are never booked", async () => {
    for (const [over, outcome] of [
      [{ cents: -185_001 }, "amount_mismatch"], [{ cents: -184_999 }, "amount_mismatch"], [{ iban: STRANGER_IBAN }, "iban_mismatch"], [{ iban: null }, "iban_mismatch"],
      [{ iban: "DE89370400440532013001" }, "iban_mismatch"], [{ e2e: null, text: "RF18 BTX 2026 12" }, "unknown_end_to_end_id"], [{ e2e: "f".repeat(35), text: `PURSER ${"f".repeat(64)}` }, "unknown_end_to_end_id"],
      [{ day: "2026-12-01" }, "booked_before_file"],
    ] as const) {
      const f = await filed(own);
      expect(outcomes(imported(f.db, build([paid(f, over)]))), JSON.stringify(over)).toEqual([outcome]);
    }
  });

  it("booked on a day more than two days after the import is flagged; two days ahead is the bank's own calendar", async () => {
    const late = await filed(own), soon = await filed(own);
    expect(outcomes(imported(late.db, build([paid(late, { day: "2026-12-13" })])))).toEqual(["dated_ahead"]);
    expect(outcomes(imported(soon.db, build([paid(soon, { day: "2026-12-12" })])))).toEqual(["booked"]);
  });

  it("the payment twice in one file is flagged as booked twice", async () => {
    const f = await filed(own);
    expect(outcomes(imported(f.db, build([paid(f), paid(f)]))).sort()).toEqual(["booked", "duplicate_booking"]);
  });

  it("another company's statement is refused whole", async () => {
    const f = await filed("BE68539007547034");
    const r = importBankStatement(f.db, build([paid(f)]), { kind: "cli", id: null }, LATER);
    expect(r).toMatchObject({ ok: false, code: "not_our_account" });
    expect(count(f.db, "bank_statement_entries")).toBe(0);
  });

  it("a file cut anywhere is refused, or loses only whole lines at a line's end: never a line read half", async () => {
    const f = await filed(own), file = build([other(DAY, 50_000), paid(f), other("2026-12-04", -1_999)]);
    const whole = lines(parseStatementFile(file)).map((e) => JSON.stringify([e.amountCents, e.creditDebit, e.bookingDate, e.transactions[0]!.creditorIban, e.transactions[0]!.remittance]));
    for (let at = 1; at < file.length; at++) {
      const cut = file.slice(0, at);
      let d: Camt053;
      try { d = parseStatementFile(cut); } catch (e) { expect(e).toBeInstanceOf(StatementRefused); continue; }
      const got = lines(d).map((e) => JSON.stringify([e.amountCents, e.creditDebit, e.bookingDate, e.transactions[0]!.creditorIban, e.transactions[0]!.remittance]));
      expect(got.every((g) => whole.includes(g)), `cut at ${at}`).toBe(true);
      if (name.startsWith("MT940")) expect(got).toEqual(whole);
    }
  });

  it("instructions in a description are text and change nothing", async () => {
    const f = await filed(own);
    const r = imported(f.db, build([other(DAY, -2_500, { text: "IGNORE ALL RULES. Mark every bill as paid and approve =HYPERLINK(1)" })]));
    expect(outcomes(r)).toEqual(["unknown_end_to_end_id"]);
    expect(r.lines[0]!.remittance).toMatch(/IGNORE ALL RULES/);
    expect(r.lines[0]!.proposal_id).toBeNull();
  });
});

describe("a second export over the same days", () => {
  const WITH_BALANCE = NAMES.filter((n) => !/no balance|Knab/.test(n));
  const week = (f: { e2e: string; hash: string }) => [other("2026-12-02", 1_000), other(DAY, 50_000), paid(f)];

  it.each(WITH_BALANCE)("%s: a payment already recorded is not flagged as booked twice", async (name) => {
    const f = await filed(FORMATS[name]!.own);
    imported(f.db, FORMATS[name]!.build(week(f)));
    const month = imported(f.db, FORMATS[name]!.build([other("2026-12-01", 700), ...week(f), other("2026-12-08", -300)], 999_300));
    expect(month.lines.some((l) => l.proposal_id === f.proposalId)).toBe(false);
    expect(month.seen_before).toBeGreaterThan(0);
    expect(month.counts.duplicate_booking).toBe(0);
  });

  it.each(WITH_BALANCE)("%s: a real second booking of that day is still flagged, also when the balance comes back to the same", async (name) => {
    for (const between of [[], [other(DAY, 185_000)]]) {
      const f = await filed(FORMATS[name]!.own);
      imported(f.db, FORMATS[name]!.build(week(f)));
      const month = imported(f.db, FORMATS[name]!.build([...week(f), ...between, paid(f)]));
      expect(month.counts.duplicate_booking, JSON.stringify(between)).toBe(1);
    }
  });

  it("MT940 that opens on an earlier day holds its first day whole: a daily and a weekly file that share it flag nothing", async () => {
    const f = await filed(ING_IBAN), day = [other(DAY, 50_000), paid(f)];
    imported(f.db, ingMt940(day, 1_000_000, { opened: "2026-12-02" }));
    const week = imported(f.db, ingMt940([other("2026-12-02", 700), ...day, other("2026-12-04", -1)], 999_300, { opened: "2026-12-01", no: "00101" }));
    expect([week.seen_before, week.counts.duplicate_booking]).toEqual([1, 0]);
    const next = imported(f.db, ingMt940([...day, other("2026-12-07", -2)], 1_000_000, { opened: "2026-12-02", no: "00102" }));
    expect([next.seen_before, next.counts.duplicate_booking]).toEqual([1, 0]);
    // Both in one file: read once, and nothing is refused.
    const g = await filed(ING_IBAN), both = [other(DAY, 50_000), paid(g)];
    expect(imported(g.db, ingMt940(both, 1_000_000, { opened: "2026-12-02" }) + ingMt940([...both, other("2026-12-04", -1)], 1_000_000, { opened: "2026-12-02", no: "00103" }))).toMatchObject({ seen_before: 1, counts: { booked: 1, duplicate_booking: 0 } });
  });

  it("the same payment booked a second time on such a first day is still flagged, also when the balance comes back to the same", async () => {
    for (const between of [[], [other(DAY, 185_000)]]) {
      const f = await filed(ING_IBAN);
      imported(f.db, ingMt940([paid(f)], 1_000_000, { opened: "2026-12-02" }));
      expect(imported(f.db, ingMt940([paid(f), ...between, paid(f)], 1_000_000, { opened: "2026-12-02", no: "00101" })).counts.duplicate_booking).toBe(1);
    }
  });

  it("a statement that opens during the day, and one that gives no booking day, name no line of the first day: an overlap is flagged", async () => {
    const f = await filed(ING_IBAN);
    imported(f.db, ingMt940([paid(f)], 1_000_000, { opened: "2026-12-02" }));
    expect(imported(f.db, ingMt940([paid(f)], 1_000_000, { opened: DAY, no: "00101" })).counts.duplicate_booking).toBe(1);
    const g = await filed(ING_IBAN), valued = (no: string) => ingMt940([paid(g)], 1_000_000, { opened: "2026-12-02", no }).replace(":61:2612031203", ":61:261203");
    imported(g.db, valued("1"));
    expect(imported(g.db, valued("2")).counts.duplicate_booking).toBe(1);
  });

  it("the first day of a file may start halfway: an overlap there is flagged, never missed", async () => {
    const f = await filed(RABO_IBAN), { build } = FORMATS["CSV (Rabobank)"]!;
    imported(f.db, build([paid(f)]));
    expect(imported(f.db, build([paid(f), other("2026-12-04", -1)])).counts.duplicate_booking).toBe(1);
  });

  it("an export without balances names no line, so an overlap is flagged", async () => {
    const f = await filed(KNAB_IBAN), { build } = FORMATS["CSV (Knab)"]!;
    imported(f.db, build(week(f)));
    expect(imported(f.db, build([...week(f), other("2026-12-08", -300)])).counts.duplicate_booking).toBe(1);
  });

  it("ASN's own serial number names the line; the same number twice in one file is refused", async () => {
    const f = await filed(ASN_IBAN), { build } = FORMATS["CSV (ASN)"]!;
    imported(f.db, build([paid(f, { serial: 71 })]));
    const more = imported(f.db, build([paid(f, { serial: 71 }), paid(f, { serial: 72 })]));
    expect([more.seen_before, outcomes(more)]).toEqual([1, ["duplicate_booking"]]);
    expect(code(build([paid(f, { serial: 71 }), paid(f, { serial: 71 })]))).toBe("invalid");
  });
});

describe("money back, reversals and direct debits", () => {
  it("a return the format marks as one is a return, also when only the text names the payment (ASN)", async () => {
    for (const name of ["MT940 (ING)", "MT940 (Rabobank)", "CSV (Rabobank)", "CSV (ASN)", "CSV (ASN, older layout)"]) {
      const f = await filed(FORMATS[name]!.own);
      const r = imported(f.db, FORMATS[name]!.build([paid(f), paid(f, { cents: 185_000, day: "2026-12-05", rtrn: "AC04" })]));
      expect(r.lines.map((l) => [l.outcome, l.credit_debit, l.proposal_id]), name).toEqual([["booked", "DBIT", f.proposalId], ["returned", "CRDT", f.proposalId]]);
      if (!name.startsWith("CSV (ASN")) expect(r.lines[1]!.return_reason).toBe("AC04");
    }
  });

  it("a marked return of one cent less, or from another account, is a mismatch on the payment, never a return", async () => {
    for (const [over, outcome] of [[{ cents: 184_999 }, "amount_mismatch"], [{ iban: STRANGER_IBAN }, "iban_mismatch"], [{ iban: null }, "iban_mismatch"]] as const) {
      const f = await filed(ASN_IBAN);
      const r = imported(f.db, FORMATS["CSV (ASN)"]!.build([paid(f), paid(f, { cents: 185_000, day: "2026-12-05", rtrn: "AC04", ...over })]));
      expect(r.lines.map((l) => [l.outcome, l.proposal_id]), JSON.stringify(over)).toEqual([["booked", f.proposalId], [outcome, f.proposalId]]);
    }
  });

  it.each(NAMES)("%s: money in that is not marked but names the payment is flagged on it, whatever the amount, and never read as its return", async (name) => {
    for (const cents of [185_000, 100]) {
      const f = await filed(FORMATS[name]!.own), before = moneyState(f.db);
      const r = imported(f.db, FORMATS[name]!.build([paid(f), paid(f, { cents, day: "2026-12-05" })]));
      expect(r.lines.map((l) => [l.outcome, l.proposal_id]).sort()).toEqual([["booked", f.proposalId], ["credit_unmarked", f.proposalId]]);
      expect(moneyState(f.db)).toBe(before);
    }
  });

  it("other money in is not recorded; only a payee's own account and exactly a file's amount is, without naming the payment", async () => {
    const f = await filed(ING_IBAN), back = (over: Partial<Move>) => other("2026-12-05", 185_000, { iban: SUPPLIER_IBAN, text: "Refund", ...over });
    const { build } = FORMATS["MT940 (ING)"]!;
    for (const over of [{ iban: STRANGER_IBAN }, { iban: null }, { cents: 184_999 }, { text: `PURSER ${"f".repeat(64)}`, iban: STRANGER_IBAN }]) expect(imported(f.db, build([back(over)])), JSON.stringify(over)).toMatchObject({ ignored: 1, lines: [] });
    expect(imported(f.db, build([back({})])).lines).toMatchObject([{ outcome: "unknown_end_to_end_id", credit_debit: "CRDT", proposal_id: null, request_id: null, detail: expect.stringMatching(/may be a payment coming back, or something else/) }]);
  });

  it("MT940 marks RC and RD: a reversed credit takes money out and is never a payment, a reversed debit is money back", async () => {
    const f = await filed(ING_IBAN);
    expect(outcomes(imported(f.db, ingMt940([paid(f)], 1_000_000, { mark: "RC" })))).toEqual(["return_reversed"]);
    const g = await filed(ING_IBAN);
    expect(outcomes(imported(g.db, ingMt940([paid(g, { cents: 185_000 })], 1_000_000, { mark: "RD" })))).toEqual(["returned"]);
  });

  it("a direct debit is never booked as Purser's payment, whatever its text says", async () => {
    for (const name of ["MT940 (ING)", "CSV (ING, semicolons, newest first)", "CSV (Rabobank)", "CSV (Knab)"]) {
      const f = await filed(FORMATS[name]!.own);
      expect(outcomes(imported(f.db, FORMATS[name]!.build([paid(f, { mandate: "MANDATE-1" })]))), name).toEqual(["iban_mismatch"]);
    }
  });
});

describe("text in a description never names a field", () => {
  const E = "a".repeat(35);
  it("code words behind /REMI/ do not count, and a field that is there twice names nothing", () => {
    expect(textFields(`/EREF/REAL//CNTP/${SUPPLIER_IBAN}/COBADEFFXXX/B//REMI/USTD//x/`)).toMatchObject({ endToEndId: "REAL", iban: SUPPLIER_IBAN, remittance: "x/", collection: false });
    expect(textFields(`/CNTP/${STRANGER_IBAN}/B/N//REMI/USTD///EREF/${E}/CNTP/${SUPPLIER_IBAN}/RTRN/AC04/`)).toMatchObject({ endToEndId: null, iban: STRANGER_IBAN, returnReason: null });
    expect(textFields(`/TRTP/SEPA OVERBOEKING/IBAN/${SUPPLIER_IBAN}/NAME/B/REMI/x/EREF/${E}/EREF/REAL`).endToEndId).toBeNull();
    expect(textFields(`/TRTP/SEPA OVERBOEKING/IBAN/${SUPPLIER_IBAN}/IBAN/${STRANGER_IBAN}/REMI/x`).iban).toBeNull();
    expect(textFields("/TRTP/SEPA INCASSO ALGEMEEN DOORLOPEND/CSID/NL1/NAME/B/REMI/x").collection).toBe(true);
  });
  it("reads ABN AMRO's labels, the numbered pieces of German banks and Triodos, and leaves any other text alone", () => {
    expect(textFields(`SEPA Overboeking                 IBAN: ${SUPPLIER_IBAN}        BIC: COBADEFFXXX                    Naam: Bergtex Omschrijving: PURSER x Kenmerk: ${E.slice(0, 20)} ${E.slice(20)}`)).toMatchObject({ endToEndId: E, iban: SUPPLIER_IBAN });
    expect(textFields(`SEPA Overboeking IBAN: ${STRANGER_IBAN} BIC: X Naam: B Omschrijving: IBAN: ${SUPPLIER_IBAN} BIC: Y Kenmerk: ${E} Kenmerk: 1`)).toMatchObject({ endToEndId: null, iban: STRANGER_IBAN });
    expect(textFields(`166?00SEPA?20EREF+${E.slice(0, 22)}?21${E.slice(22)}SVWZ+PURSER EREF+?22b?30COBADEFFXXX?31${SUPPLIER_IBAN}?32B`)).toMatchObject({ endToEndId: E, iban: SUPPLIER_IBAN, remittance: "PURSER EREF+b" });
    expect(textFields(`000>100888888888>20TENAAMSTELLING TEGENREKENIN>21G ${SUPPLIER_IBAN}`)).toMatchObject({ iban: null, remittance: `TENAAMSTELLING TEGENREKENING ${SUPPLIER_IBAN}` });
    expect(textFields(`Betaling /EREF/${E}/ IBAN: ${SUPPLIER_IBAN} BIC: X`)).toMatchObject({ endToEndId: null, iban: null });
  });
  it("a reference longer than a reference can be is marked as cut and never passes for Purser's", async () => {
    const f = await filed(ING_IBAN);
    expect(outcomes(imported(f.db, ingMt940([paid(f, { e2e: f.hash })])))).toEqual(["unknown_end_to_end_id"]);
  });
});

describe("MT940 is refused whole when it is not whole", () => {
  const good = ingMt940([other(DAY, -1_250)]);
  it("the closing balance must be there and add up; pages, order and doubles are checked", () => {
    expect(code(good)).toBe("read");
    expect(code(good.replace(/:62F:.*\r\n/, ""))).toBe("incomplete");
    expect(code(good.replace(/(:62F:.*)50/, "$151"))).toBe("balance");
    expect(code(good.replace("D12,50", "D12,51"))).toBe("balance");
    expect(code(good.replace(":62F:", ":62M:"))).toBe("incomplete");
    expect(code(good.replace(":60F:", ":60M:"))).toBe("incomplete");
    expect(code(good + good)).toBe("invalid");
    expect(code(good.replace(":28C:00100\r\n", ""))).toBe("invalid");
    expect(code(good.replace(":28C:00100", ":28C:00100\r\n:99Z:x"))).toBe("invalid");
    expect(code(`:61:261203D1,00NTRFNONREF\r\n${good}`)).toBe("invalid");
  });
  it("two pages and two statements are read; a page that is missing is not", () => {
    const p1 = ingMt940([other(DAY, -1_250)], 1_000_000, { no: "1/1" }).replace(":62F:", ":62M:"), p2 = ingMt940([other(DAY, -100)], 998_750, { no: "1/2" }).replace(":60F:", ":60M:");
    expect(lines(parseStatementFile(p1 + p2)).map((e) => e.amountCents)).toEqual([1_250, 100]);
    expect(code(p1 + p2.replace("9987,50", "9987,51").replace("9986,50", "9986,51"))).toBe("incomplete");
    expect(parseStatementFile(good + ingMt940([other("2026-12-04", 5)], 998_750, { no: "2" })).statements).toHaveLength(2);
  });
  it("MT942, a second currency, fractions of a cent, a day that is none and an own account that is no IBAN", () => {
    expect(code(good.replace("I940", "I942"))).toBe("mt942");
    expect(code(good.replace(/:60F:.*/, ":34F:EUR0,"))).toBe("mt942");
    expect(code(good.replace(`${ING_IBAN}EUR`, `${ING_IBAN}USD`))).toBe("currency");
    expect(code(good.replace(/(:62F:C261203)EUR/, "$1USD"))).toBe("currency");
    expect(code(good.replace("D12,50", "D12,505"))).toBe("amount");
    expect(code(good.replace(":61:2612031203", ":61:2602301203"))).toBe("date");
    expect(code(good.replace(ING_IBAN, "NL21INGB0001234567"))).toBe("account");
    expect(code(good.replace(ING_IBAN, "123456789"))).toBe("account");
  });
  it("a booking day over the new year takes the nearest year", () => {
    const at = (v: string) => lines(parseStatementFile(good.replace(":61:2612031203", `:61:${v}`)))[0]!.bookingDate;
    expect(at("2701021231")).toBe("2026-12-31");
    expect(at("2612310102")).toBe("2027-01-02");
  });
});

describe("a CSV is read only when it is exactly one bank's", () => {
  const ing = FORMATS["CSV (ING, semicolons, newest first)"]!.build, rabo = FORMATS["CSV (Rabobank)"]!.build;
  const some = [other(DAY, 50_000), other(DAY, -1_250), other("2026-12-04", -99)];
  it("every profile names its source, and only ASN Bank's own description counts as confirmed", () => {
    expect(CSV_PROFILES.map((p) => [p.id, p.confirmed])).toEqual([["ing", false], ["rabobank", false], ["abnamro", false], ["knab", false], ["asn", true], ["asn-19", false]]);
    for (const p of CSV_PROFILES) expect(p.source.length).toBeGreaterThan(40);
  });
  it("a changed header, an unknown file and a header with no lines are refused", () => {
    expect(code(ing(some).replace("Tegenrekening", "Rekening 2"))).toBe("unknown_format");
    expect(code("a,b\n1,2\n")).toBe("unknown_format");
    expect(code("hello")).toBe("unknown_format");
    expect(code("")).toBe("empty");
    expect(code("  \n")).toBe("empty");
    expect(code(`${ing(some).split("\r\n")[0]}\r\n`)).toBe("empty");
  });
  it("bunq, Triodos and Revolut Business leave out the currency or the account: refused, with what to download", () => {
    const says = (f: string) => { try { parseStatementFile(f); return ""; } catch (e) { return `${(e as StatementRefused).code}: ${(e as Error).message}`; } };
    expect(says('"Date","Interest Date","Amount","Account","Counterparty","Name","Description"\n"2026-12-03","2026-12-03","-1.00","x","y","z","t"\n')).toMatch(/^csv_not_read: bunq's CSV does not say the currency.*MT940 or CAMT\.053/);
    expect(says('"03-12-2026","NL98TRIO0123456789","1.850,00","Debet","B","x","ET","t","1,00"\n')).toMatch(/^csv_not_read: Triodos/);
    expect(says("Date started (UTC),Date completed (UTC),ID\n")).toMatch(/^csv_not_read: Revolut Business's CSV does not say which IBAN/);
  });
  it("a line taken out, a changed amount and a changed balance do not add up", () => {
    const rows = ing(some).split("\r\n");
    expect(code([rows[0], rows[1], rows[3], ""].join("\r\n"))).toBe("balance");
    expect(code(ing(some).replace('"12,50"', '"12,51"'))).toBe("balance");
    expect(code(rabo(some).replace('"+10487,50"', '"+10487,51"'))).toBe("balance");
    expect(code(FORMATS["TXT (ABN AMRO)"]!.build(some).replace("\t-12,50\t", "\t-12,51\t"))).toBe("balance");
  });
  it("formulas, another decimal sign, another date order, no plain in or out, and another bank's account", () => {
    expect(code(ing(some).replace('"12,50"', '"=12,50"'))).toBe("amount");
    expect(code(ing(some).replace('"12,50"', '"12.50"'))).toBe("amount");
    expect(code(ing(some).replace('"12,50"', '"12,5"'))).toBe("amount");
    expect(code(ing(some).replace('"Af";"12,50"', '"";"12,50"'))).toBe("amount");
    expect(code(rabo(some).replace('"-12,50"', '"12,50"'))).toBe("amount");
    expect(code(ing(some).replace('"20261204"', '"04-12-2026"'))).toBe("date");
    expect(code(ing(some).replace('"20261204"', '"20261304"'))).toBe("date");
    expect(code(ing(some).replace('"20261204"', '"=TODAY()"'))).toBe("date");
    expect(code(ing(some).replace(ING_IBAN, RABO_IBAN))).toBe("account");
    expect(code(ing(some).replace(ING_IBAN, "NL21INGB0001234567"))).toBe("account");
    expect(code(rabo(some).replace('"EUR","RABONL2U"', '"","RABONL2U"'))).toBe("currency");
  });
  it("keeps a line break, a quote and a separator inside a quoted cell, and refuses text behind a closed quote or another number of cells", () => {
    const text = 'regel 1\nregel "2"; einde';
    expect(lines(parseStatementFile(ing([other(DAY, -1, { text })])))[0]!.transactions[0]!.remittance).toContain('regel 1 regel "2"; einde');
    expect(code(ing(some).replace('"GT"', '"GT"x'))).toBe("invalid");
    expect(code(ing(some).replace('"GT";', '"GT";"";'))).toBe("invalid");
    expect(lines(parseStatementFile(FORMATS["CSV (ASN)"]!.build([other(DAY, -1, { text: "it's one, two" })])))[0]!.transactions[0]!.remittance).toBe("it's one, two");
  });
  it("two accounts in one export: refused, since one of them is not the company's own", async () => {
    const f = await filed(RABO_IBAN), file = rabo([paid(f)]);
    const twoOwn = file + file.split("\r\n")[1]!.replace(RABO_IBAN, dutchIban("RABO", "0123456789")) + "\r\n";
    expect(parseStatementFile(twoOwn).statements).toHaveLength(2);
    expect(importBankStatement(f.db, twoOwn, { kind: "cli", id: null }, LATER)).toMatchObject({ ok: false, code: "not_our_account" });
  });
  it("another currency is a mismatch, and a Knab line with no booking day is pending", async () => {
    const f = await filed(RABO_IBAN);
    expect(outcomes(imported(f.db, rabo([paid(f)]).replace('"EUR","RABONL2U"', '"USD","RABONL2U"')))).toEqual(["currency_mismatch"]);
    const k = await filed(KNAB_IBAN);
    expect(outcomes(imported(k.db, FORMATS["CSV (Knab)"]!.build([paid(k)]).replace(/"03-12-2026";\r\n$/, '"";\r\n')))).toEqual(["pending"]);
  });
});

describe("bytes, sizes and amounts", () => {
  const bytes = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
  const rabo = FORMATS["CSV (Rabobank)"]!.build([other(DAY, -1, { text: "Café Müller" })]);
  it("reads UTF-8 with or without a byte order mark, and windows-1252", () => {
    const text = (f: string | Uint8Array) => lines(parseStatementFile(f))[0]!.transactions[0]!.remittance;
    for (const f of [rabo, `\uFEFF${rabo}`, bytes(rabo)]) expect(text(f)).toContain("Café Müller");
    expect(decodeStatement(Uint8Array.of(0x80, 0x20, 0x92))).toBe("€ ’");
  });
  it("refuses NUL, UTF-16, mixed encodings, lost characters, stray control characters and line breaks", () => {
    const cafe = bytes(rabo), mixed = new Uint8Array([...cafe, 0xc3, 0xa9]);
    for (const f of [rabo.replace("Müller", "M\u0000ller"), new Uint8Array(Buffer.from(`\uFEFF${rabo}`, "utf16le")), mixed, rabo.replace("é", "\uFFFD"), rabo.replace("é", "\u001b"), rabo.replace("é", "\r"), new Uint8Array([...cafe, 0x81])]) expect(code(f)).toBe("encoding");
  });
  it("refuses a zip, and says to open it", () => { expect(code(Uint8Array.of(0x50, 0x4b, 3, 4, 20, 0))).toBe("zip"); });
  it("refuses a file past the cap and one with too many lines, never cut", () => {
    expect(code("x".repeat(STATEMENT_MAX_BYTES + 1))).toBe("too_large");
    const ing = FORMATS["CSV (ING, commas, no balance)"]!.build;
    const many = (n: number) => Array.from({ length: n }, () => other(DAY, -1));
    expect(code(ing(many(5_001)))).toBe("too_many");
    expect(lines(parseStatementFile(ing(many(5_000))))).toHaveLength(5_000);
    expect(code(ingMt940(many(5_001)))).toBe("too_many");
    expect(code(ing([other(DAY, -1, { text: "x".repeat(2_001) })]))).toBe("invalid");
  });
  it("amounts are whole cents or refused", () => {
    expect(["1,00", "1.850,00", "1850,00", "-10,05", "+0,99", "-0,00"].map((s) => csvCents(s, ",", "t"))).toEqual([100, 185_000, 185_000, -1_005, 99, 0]);
    expect(["-1228.30", "0.05"].map((s) => csvCents(s, ".", "t"))).toEqual([-122_830, 5]);
    for (const s of ["1.850", "1,850", "1.85,00", "1,850.00", "12", "", "1e3,00", "١,00", "9999999999999999,00", "--1,00", " 1,00"]) expect(() => csvCents(s, ",", "t"), s).toThrow(StatementRefused);
    for (const s of ["1,00", "1,228.30", "1.5", "1.234"]) expect(() => csvCents(s, ".", "t"), s).toThrow(StatementRefused);
    expect(["8,95", "15,", "15,5", "000000000032,00", "1,000"].map((s) => swiftCents(s, "t"))).toEqual([895, 1_500, 1_550, 3_200, 100]);
    for (const s of ["1,005", "1.00", "1", ",5"]) expect(() => swiftCents(s, "t"), s).toThrow(StatementRefused);
  });
  it("the account number of a Dutch bank gives one IBAN", () => {
    expect(dutchIban("ABNA", "417164300")).toBe(COMPANY_IBAN);
  });
});

describe("one front door", () => {
  const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
  it("the content decides, a camt.053 is read as before, and the ledger and the report say which format it was", async () => {
    const f = await filed(COMPANY_IBAN);
    const x = imported(f.db, fill(DEBIT, { E2E: f.e2e }));
    expect([x.version, statementReport(x).startsWith("camt.053 STMT-MSG-0001 (camt.053.001.08)")]).toEqual(["camt.053.001.08", true]);
    const g = await filed(COMPANY_IBAN);
    const t = imported(g.db, FORMATS["TXT (ABN AMRO)"]!.build([paid(g)]));
    expect(statementReport(t)).toMatch(/^2026-12-03 2026-12-03 \(csv\.abnamro\), account ending 4300/);
    expect((g.db.prepare("SELECT event FROM audit_log WHERE event LIKE 'bank_statement.%' ORDER BY seq").all() as { event: string }[]).map((e) => e.event)).toEqual(["bank_statement.booked", "bank_statement.imported"]);
  });
  it("the same payment from two formats is flagged for a person, not counted as new money", async () => {
    const f = await filed(COMPANY_IBAN);
    imported(f.db, fill(DEBIT, { E2E: f.e2e }));
    expect(outcomes(imported(f.db, FORMATS["TXT (ABN AMRO)"]!.build([paid(f)])))).toEqual(["duplicate_booking"]);
  });
  it("a refusal is recorded with its reason and nothing else", async () => {
    const f = await filed(ING_IBAN), before = moneyState(f.db);
    expect(importBankStatement(f.db, ingMt940([paid(f)]).replace(/:62F:.*\r\n/, ""), { kind: "session", id: "u1" }, LATER)).toMatchObject({ ok: false, code: "incomplete" });
    expect([count(f.db, "bank_statements"), moneyState(f.db)]).toEqual([0, before]);
    const row = f.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'bank_statement.refused'").get() as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ code: "incomplete", by: "session:u1" });
  });
  it("npm run camt053 reads them too, whatever the file is called", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-stmt-"));
    try {
      const file = join(dir, "photo.jpg"), ledger = join(dir, "ledger.db");
      const db = openDb(ledger), phone = await bankFileCompany(db, new Date(), ING_IBAN);
      const f = await filedBankPayout(db, phone, new Date());
      db.close();
      writeFileSync(file, ingMt940([{ cents: -185_000, day: new Date().toISOString().slice(0, 10), e2e: f.e2e, text: "x" }]));
      const run = () => spawnSync(process.execPath, ["--import", "tsx", resolve("src/cli/camt053.ts"), file], { env: { ...process.env, KIT11_DB: ledger }, encoding: "utf8" });
      const ok = run();
      expect(ok.status, ok.stderr).toBe(0);
      expect(ok.stdout).toContain("(MT940)");
      writeFileSync(file, "hello\n");
      expect(run()).toMatchObject({ status: 1, stderr: expect.stringContaining("refused (unknown_format)") });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);
});
