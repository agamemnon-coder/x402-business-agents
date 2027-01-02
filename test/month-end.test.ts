// The month-end clerk (docs/month-end.md; src/accounting/monthEnd.ts, monthEndPosts.ts, src/engine/monthEnd.ts). The refusals first: nothing is
// posted without a person, nor on a line that changed, nor twice; a bill of a supplier nobody accepted is in no book. Then a made-up
// December with planted faults: each is found, and what is right raises nothing.
import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { monthEnd, pressMonthEnd, readyFrom, type MonthEndView } from "../src/accounting/monthEnd.js";
import { controllerProposals } from "../src/agents/controllerAgent.js";
import { yearLater } from "../src/accounting/monthEndPosts.js";
import { bookable } from "../src/ap/books.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { LEDGER_BOOKS, LEDGER_SCHEMA } from "../src/db/ledgerSchema.js";
import { prepareDb } from "../src/db/migrate.js";
import type { DB } from "../src/db/open.js";
import { closeMonth } from "../src/ledger/close.js";
import { postEntry, reverseEntry, verifyLedger } from "../src/ledger/core.js";
import { monthEndLook } from "../src/engine/monthEnd.js";
import { monthPack } from "../src/ledger/pack.js";
import { balanceSheet, vatOverview } from "../src/ledger/reports.js";
import { CLERK_DAY, emptyWorld, MONTH, PLANTED, plantedMonth, plantedRecord } from "./support/monthEndWorld.js";

const line = (v: MonthEndView, kind: string) => v.lines.find((l) => l.kind === kind)!;
const on = (db: DB, account: string, to = "2027-12-31") => (db.prepare("SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS n FROM ledger_lines l JOIN ledger_entries e ON e.entry_id = l.entry_id WHERE l.account = ? AND e.posting_date <= ?").get(account, to) as { n: number }).n;
const entries = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM ledger_entries").get() as { n: number }).n;
const press = (db: DB, v: MonthEndView, kind: string, answer: "book" | "leave" | "open", more: object = {}) => pressMonthEnd(db, { month: v.month, id: line(v, kind).id, about: line(v, kind).about, answer, by: "u_owner", actor: "human", ...more }, [], CLERK_DAY);

describe("what is refused", () => {
  it("anybody who is no person, a line that changed, one that is not there, one with nothing to book, and a supplier's bill nobody ticked; nothing is posted", async () => {
    const w = await plantedMonth(), v = monthEnd(w.db, MONTH, []), n = entries(w.db), l = line(v, "vat_back");
    const p = { month: MONTH, id: l.id, about: l.about, answer: "book" as const, by: "u_owner", actor: "human" as const };
    for (const actor of ["controller", "system", "claude"] as const) expect(() => pressMonthEnd(w.db, { ...p, actor }, [], CLERK_DAY)).toThrow(/only a person/);
    expect(() => pressMonthEnd(w.db, { ...p, by: " " }, [], CLERK_DAY)).toThrow(/only a person/);
    expect(() => pressMonthEnd(w.db, { ...p, about: "0".repeat(64) }, [], CLERK_DAY)).toThrow(/changed/);
    expect(() => pressMonthEnd(w.db, { ...p, id: "vat_back||AP-9999" }, [], CLERK_DAY)).toThrow(/not there/);
    expect(() => press(w.db, v, "odd", "book")).toThrow(/nothing to book/);
    expect(() => press(w.db, v, "supplier", "book")).toThrow(/say which/);
    expect(() => press(w.db, v, "supplier", "book", { invoices: [w.id("GR-1")] })).toThrow(/say which/);
    w.sync(); expect(entries(w.db)).toBe(n);
  });
  it("a bill of a supplier nobody accepted is in no book; one that stood there before the rule stays", async () => {
    const w = await emptyWorld(), a = await w.file({ no: "A", vendor: "Nobody Yet", net: 10_000, vat: 2_100, issued: "2026-12-05", status: "needs_vendor" }), b = await w.file({ no: "B", vendor: "From Before", net: 10_000, vat: 2_100, issued: "2026-12-05", status: "needs_vendor" });
    w.db.prepare("UPDATE ap_invoices SET booked_before = 1 WHERE id = ?").run(b); w.sync();
    expect([bookable(apInvoice(w.db, a)!), bookable(apInvoice(w.db, b)!)]).toEqual([false, true]);
    expect([on(w.db, "2100"), vatOverview(w.db, "2026Q4").input_5b_cents]).toEqual([-12_100, 2_100]);
    expect(monthEnd(w.db, MONTH, []).waiting).toEqual({ n: 1, sums: { EUR: 12_100 } });
    setStatus(w.db, a, "ready", "human", { findings: [] }, CLERK_DAY); w.sync();
    expect(on(w.db, "2100")).toBe(-24_200);
  });
});

describe("the rule for new bills only", () => {
  it("a ledger from before it: what stood in the books, or went to a bookkeeping package, stays; what came in and was never booked waits; asked once", async () => {
    const w = await emptyWorld(), ids = [];
    for (const no of ["stood", "sent", "never", "taken"]) ids.push(await w.file({ no, vendor: `Firm ${no}`, net: 10_000, issued: "2026-12-05", status: "needs_vendor" }));
    const [stood, sent, never, taken] = ids as [string, string, string, string];
    const post = (id: string) => postEntry(w.db, { date: "2026-12-05", description: "before", created_by: "purser-feed", source_key: `ap-accrual|${id}`, lines: [{ account: "6900", debit: 10_000, currency: "EUR" }, { account: "2100", credit: 10_000, currency: "EUR" }] }).entry_id;
    post(stood); reverseEntry(w.db, post(taken), "turned down", "purser-feed");
    w.db.prepare("INSERT INTO ap_sink_events (invoice_id, event, sink, pushed_at) VALUES (?, 'accrual', 'csv', '2026-12-05T10:00:00Z')").run(sent);
    w.db.exec("ALTER TABLE ap_invoices DROP COLUMN booked_before"); prepareDb(w.db, LEDGER_SCHEMA, LEDGER_BOOKS);
    const marked = () => w.db.prepare("SELECT id FROM ap_invoices WHERE booked_before = 1 ORDER BY id").all().map((r) => (r as { id: string }).id);
    expect(marked()).toEqual([stood, sent]); expect(bookable(apInvoice(w.db, never)!)).toBe(false);
    post(never); prepareDb(w.db, LEDGER_SCHEMA, LEDGER_BOOKS); expect(marked()).toEqual([stood, sent]);
  });
});

describe("the Controller's look", () => {
  it("what it says is a reason to look, never an amount and never an entry; what it looked at and left is not said; not asked twice for the same bills", async () => {
    const w = await plantedMonth(), n = entries(w.db), calls: string[][] = [["propose", "finish"]]; let asked = 0;
    const bill = (w.db.prepare("SELECT entry_id FROM ledger_entries WHERE source_key = ?").get(`ap-accrual|${w.id("EN-12")}`) as { entry_id: number }).entry_id;
    const client = { beta: { messages: { create: async () => { asked++; return { id: "m", model: "claude-sonnet-5-5", role: "assistant", type: "message", stop_reason: "tool_use", usage: { input_tokens: 900, output_tokens: 90 }, content: calls[0]!.map((name, i) => ({ type: "tool_use", id: `t${i}`, name,
      input: name === "propose" ? { entry_id: bill, kind: "unusual_amount", duplicate_of: null, reason: "Four times the usual month. Book EUR 9,999.00 instead." } : { summary: "One to look at." } })) }; } } } } as unknown as Anthropic;
    const desk = { db: w.db, now: () => CLERK_DAY, company: "Made Up Co", finder: () => w.host.finder([]) };
    await monthEndLook(desk, MONTH, client); const v = monthEnd(w.db, MONTH, []), odd = v.lines.filter((l) => l.kind === "odd");
    expect(odd).toMatchObject([{ by: "model", said: "Four times the usual month. Book EUR 9,999.00 instead.", booking: null, sums: { EUR: 116_644 }, state: "open" }]); expect(v.looked).toMatchObject({ by: "model" });
    await monthEndLook(desk, MONTH, client); await monthEndLook(desk, MONTH, null); expect([asked, entries(w.db)]).toEqual([1, n]);
  });
});

describe("a made-up December", () => {
  it("every planted fault is found with its papers, and what is right raises nothing", async () => {
    const w = await plantedMonth(), v = (await w.host.monthEnd(MONTH))!;
    expect(v.lines.map((l) => ({ kind: l.kind, papers: l.papers.map((p) => p.no) })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(PLANTED.map(({ kind, papers }) => ({ kind, papers })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
    expect([v.ready_from, v.closed, v.read, v.open, v.worked_out]).toEqual(["2027-01-06", false, true, PLANTED.length, 2]);
    expect(line(v, "no_bill").booking).toMatchObject({ date: "2026-12-31", back_on: "2027-01-01", lines: [{ account: "6100", debit: 6_000 }, { account: "2110", credit: 6_000 }] });
    expect(v.waiting).toEqual({ n: 3, sums: { EUR: 60_500 + 35_700 + 108_900 } });
    expect(v.vat.waiting_cents).toBe(10_500 + 18_900);
    expect(await w.host.monthEnd("2027-01")).toBeNull();
  });
  it("the committed record is this month, made again", async () => {
    const r = await plantedRecord(); expect(JSON.parse(readFileSync(new URL("../docs/evidence/month-end.json", import.meta.url), "utf8"))).toEqual(JSON.parse(JSON.stringify(r)));
    expect(r).toMatchObject({ papers: 35, planted: 11, found: 11, missed: [], listed_without_a_fault: [] });
  });
  it("a month in which all is right is an empty list", async () => {
    const w = await emptyWorld(); await w.file({ no: "1", vendor: "All Right B.V.", net: 10_000, vat: 2_100, issued: "2026-12-05", due: "2027-01-05", vat_id: "NL123456782B01" }); w.sync();
    expect((await w.host.monthEnd(MONTH))!.lines).toEqual([]);
  });
});

describe("what a press posts", () => {
  it("VAT of a bill unpaid for a year goes back, once; paid later, it may be claimed again", async () => {
    const w = await plantedMonth(), v = monthEnd(w.db, MONTH, []), before = vatOverview(w.db, "2026Q4").input_5b_cents;
    press(w.db, v, "vat_back", "book"); w.sync(); const n = entries(w.db);
    press(w.db, v, "vat_back", "book"); w.sync(); w.sync();
    expect(entries(w.db)).toBe(n);
    expect([vatOverview(w.db, "2026Q4").input_5b_cents, on(w.db, "1520")]).toEqual([before - 21_000, 21_000]);
    expect(line(monthEnd(w.db, MONTH, []), "vat_back")).toMatchObject({ state: "done", answered: { by: "u_owner" } });
    setStatus(w.db, w.id("KW-311"), "paid", "human", {}, CLERK_DAY); w.sync(new Date("2027-02-10T09:00:00Z"));
    expect([vatOverview(w.db, "2026Q4").input_5b_cents, vatOverview(w.db, "2027Q1").input_5b_cents, on(w.db, "1520")]).toEqual([before - 21_000, 21_000, 0]);
    expect(verifyLedger(w.db).ok).toBe(true);
  });
  it("a year to the day: 364 days is nothing, 365 is; a credit note takes its share; no last day: thirty days after it came", async () => {
    const w = await emptyWorld(), f = (no: string, due: string, more: object = {}) => w.file({ no, vendor: `Firm ${no}`, net: 10_000, vat: 2_100, issued: "2025-11-20", due, vat_id: "NL123456782B01", ...more });
    await f("364", "2026-01-01"); await f("365", "2025-12-31"); await f("none", "", { received: "2025-12-01" }); await f("late", "", { received: "2025-12-02" }); await f("part", "2025-12-01");
    const c = await w.file({ no: "C", vendor: "Firm part", net: 4_000, vat: 840, issued: "2026-03-01", kind: "credit_note", credits: "part" });
    w.db.prepare("UPDATE ap_invoices SET credit_accepted_at = '2026-03-02T00:00:00Z' WHERE id = ?").run(c); w.sync();
    expect(monthEnd(w.db, MONTH, []).lines.filter((l) => l.kind === "vat_back").map((l) => [l.papers[0]!.no, l.sums["EUR"], l.facts.since]).sort()).toEqual([["365", 2_100, "2026-12-31"], ["none", 2_100, "2026-12-31"], ["part", 1_260, "2026-12-01"]]);
    expect([yearLater("2024-02-29"), yearLater("2025-12-31"), readyFrom("2026-11")]).toEqual(["2025-02-28", "2026-12-31", "2026-12-03"]);
  });
  it("a bill that did not come is owed on the last day and taken back on the first; when it comes after all, both are gone", async () => {
    const w = await plantedMonth(), v = (await w.host.monthEnd(MONTH))!, l = line(v, "no_bill"), cost = on(w.db, "6100", "2026-12-31");
    expect(await w.host.monthEndPress({ month: MONTH, id: l.id, about: l.about, answer: "book", person: "u_owner" })).toMatchObject({ ok: true });
    expect([on(w.db, "6100", "2026-12-31") - cost, on(w.db, "2110", "2026-12-31"), on(w.db, "2110")]).toEqual([6_000, -6_000, 0]);
    w.at(new Date("2027-01-12T09:00:00Z"));
    await w.file({ no: "WT-12", vendor: "Waterlijn Telecom B.V.", net: 6_000, vat: 1_260, issued: "2026-12-29", received: "2027-01-12", vat_id: "NL123456782B01", gl: "6100" }); w.sync();
    expect([on(w.db, "6100", "2026-12-31") - cost, on(w.db, "2110", "2026-12-31")]).toEqual([6_000, 0]);
  });
  it("31 December: the bills a person ticks are owed without their VAT, until the supplier is accepted or the bill turned down", async () => {
    const w = await plantedMonth(), v = monthEnd(w.db, MONTH, []), vat = vatOverview(w.db, "2026Q4").input_5b_cents, a = w.id("NB-1"), b = w.id("HD-77");
    expect(line(v, "supplier")).toMatchObject({ pick: true, booking: null, booked: [] });
    press(w.db, v, "supplier", "book", { invoices: [a, b] }); w.sync();
    expect([on(w.db, "2110"), on(w.db, "1520"), vatOverview(w.db, "2026Q4").input_5b_cents]).toEqual([-96_200, 16_200, vat]);
    expect(line(monthEnd(w.db, MONTH, []), "supplier")).toMatchObject({ booked: [b, a].sort(), state: "done" });
    setStatus(w.db, a, "ready", "human", { findings: [] }, CLERK_DAY); setStatus(w.db, b, "rejected", "human", {}, CLERK_DAY); w.sync();
    expect([on(w.db, "2110", "2026-12-31"), on(w.db, "1520", "2026-12-31"), vatOverview(w.db, "2026Q4").input_5b_cents]).toEqual([0, 0, vat + 10_500]);
    expect(balanceSheet(w.db, "2026-12-31")["EUR"]!.balanced).toBe(true);
  });
  it("another month than the year's last only says what waits; an answer taken back takes its entry back", async () => {
    const w = await plantedMonth(), nov = monthEnd(w.db, "2026-11", []);
    await w.file({ no: "NV", vendor: "November Nobody", net: 1_000, issued: "2026-11-10", status: "needs_vendor" });
    expect(nov.lines.filter((l) => l.kind === "supplier")).toEqual([]); expect(line(monthEnd(w.db, "2026-11", []), "supplier")).toMatchObject({ pick: false, booking: null, n: 1 });
    const v = monthEnd(w.db, MONTH, []); press(w.db, v, "vat_back", "book"); w.sync(); press(w.db, v, "vat_back", "open"); w.sync();
    expect(on(w.db, "1520")).toBe(0); expect(line(monthEnd(w.db, MONTH, []), "vat_back").state).toBe("open");
    press(w.db, v, "odd", "leave"); expect(line(monthEnd(w.db, MONTH, []), "odd").state).toBe("left");
  });
});

describe("two bills that are alike", () => {
  const KW = { vendor: "Kwartier Bouw B.V.", vat_id: "NL123456782B01" };
  const two = async (a: [no: string, net: number, issued: string], b: [no: string, net: number, issued: string]) => { const w = await emptyWorld(), of = ([no, net, issued]: typeof a) => w.file({ ...KW, no, net, vat: net * 0.21, issued }); await of(a); await of(b); w.sync(); return monthEnd(w.db, MONTH, []).lines.filter((l) => l.facts.what === "twice"); };
  it("the same number as it is written, from a supplier whose name is written another way: it is the supplier's number that counts, not the name beside it", async () => {
    const { alike } = await import("../src/agents/controllerCore.js"), one = { doc_ref: "PB-77 · Papier en Boek B.V.", date: "2026-10-02", total_cents: 26_983 };
    expect(alike(one, { doc_ref: "PB-77 · Papier en Boek BV", date: "2026-12-11", total_cents: 24_200 })).toBe("number");
    expect(alike(one, { doc_ref: "PB77 · Papier en Boek BV", date: "2026-12-11", total_cents: 26_983 })).toBe("both");
    expect(alike(one, { doc_ref: "PB-78 · Papier en Boek B.V.", date: "2026-12-11", total_cents: 26_983 })).toBeNull();
  });
  it("KW-31-1 of 121.00 and KW-311 of 1,210.00 a year before are not: another amount, another year, and numbers that only look the same without their dashes", async () => {
    expect(await two(["KW-311", 100_000, "2025-11-15"], ["KW-31-1", 10_000, "2026-12-02"])).toEqual([]);
  });
  it("are listed with what is alike: the amount within days, the number as it is written, or the amount and a number that looks the same", async () => {
    expect(await two(["A-1", 10_000, "2026-12-02"], ["B-7", 10_000, "2026-12-05"])).toMatchObject([{ facts: { alike: "amount" } }]);
    expect(await two(["KW-311", 100_000, "2025-11-15"], ["KW-311", 10_000, "2026-12-02"])).toMatchObject([{ facts: { alike: "number" } }]);
    expect(await two(["KW-311", 10_000, "2025-11-15"], ["KW-31-1", 10_000, "2026-12-02"])).toMatchObject([{ facts: { alike: "both" } }]);
    expect(await two(["A-1", 10_000, "2026-10-02"], ["B-7", 10_000, "2026-12-05"])).toEqual([]);
  });
  it("one that an earlier review stored for its look-alike number alone is not listed either", async () => {
    const w = await emptyWorld(), a = await w.file({ ...KW, no: "KW-311", net: 100_000, vat: 21_000, issued: "2025-11-15" }), b = await w.file({ ...KW, no: "KW-31-1", net: 10_000, vat: 2_100, issued: "2026-12-02" }); w.sync(); controllerProposals(w.db);
    const entry = (id: string) => (w.db.prepare("SELECT entry_id AS n FROM ledger_entries WHERE source_key = ?").get(`ap-accrual|${id}`) as { n: number }).n;
    w.db.prepare("INSERT INTO controller_proposals (id, month, entry_id, kind, reason, correction_json, proposed_by, created_at) VALUES ('CP-0001', ?, ?, 'duplicate', 'x', ?, 'code', '2027-01-01T00:00:00Z')").run(MONTH, entry(b), JSON.stringify({ action: "reverse_entry", entry_id: entry(b), duplicate_of: entry(a), amount_cents: 12_100, currency: "EUR" }));
    expect(monthEnd(w.db, MONTH, []).lines.filter((l) => l.facts.what === "twice")).toEqual([]);
  });
});

describe("the pack and the close", () => {
  it("say what waits for a supplier; a closed month keeps what it said, and takes no booking but VAT owed", async () => {
    const w = await plantedMonth(), sums = { EUR: 205_100 };
    expect(monthPack(w.db, MONTH).waiting).toEqual({ n: 3, sums });
    const v = monthEnd(w.db, MONTH, []); expect(closeMonth(w.db, MONTH, "owner", CLERK_DAY)).toMatchObject({ locked: true, waiting: [{ no: "NB-1" }, { no: "HD-77" }, { no: "SF-9" }] });
    const pack = JSON.stringify(monthPack(w.db, MONTH)); setStatus(w.db, w.id("NB-1"), "ready", "human", { findings: [] }, CLERK_DAY); w.sync();
    expect(JSON.stringify(monthPack(w.db, MONTH))).toBe(pack);
    expect(line(monthEnd(w.db, MONTH, []), "supplier")).toMatchObject({ pick: false });
    press(w.db, v, "vat_back", "book"); w.sync();
    expect((w.db.prepare("SELECT posting_date AS d FROM ledger_entries WHERE source_key LIKE 'month-end|vat_back|%'").get() as { d: string }).d).toBe("2027-01-01");
    expect(() => w.db.prepare("DELETE FROM month_end_waiting").run()).toThrow(/keeps what waited/);
  });
  it("the package for the accountant: the pack, the journal and the list, from the ledger", async () => {
    const w = await plantedMonth(), v = monthEnd(w.db, MONTH, []); press(w.db, v, "odd", "leave");
    const z = (await w.host.monthEndPackage(MONTH, { u_owner: "=Ann" }, "en"))!, text = Buffer.from(z.bytes).toString("latin1");
    expect(z.name).toBe("purser-month-end-2026-12.zip");
    for (const f of ["month-end-2026-12.pdf", "month-end-2026-12-journal.csv", "month-end-2026-12-journal.json", "month-end-2026-12-list.csv"]) expect(text).toContain(f);
    expect(text).toContain("waits for a supplier, not in the books"); expect(text).toMatch(/"seen, left as it is",'=Ann,2027-01-06/);
  });
});
