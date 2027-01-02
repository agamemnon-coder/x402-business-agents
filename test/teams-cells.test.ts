// Purser's functions in Excel (cloud/node-host/azure/officeCells.ts and officeCellsJs.ts): who may ask and what is refused first; that each figure
// is its source's own, for this company alone; and what a cell shows: a number that adds up, a card with what is not in it, and never an old
// figure as if it were today's. The script runs here as Excel runs it, with a clock and a line of its own. Excel is a stand-in: nothing of this
// ran in a real one. Made-up invoices, no network.
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MONTHS, type CellsAnswer } from "../cloud/node-host/azure/officeCells.js";
import { AGAIN_MS, cellsJs, cellsMetadata, EVERY_MS, FUNCTIONS, OLD_MS } from "../cloud/node-host/azure/officeCellsJs.js";
import { addPerson, ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { ANNA, audit, BORIS, FakeTeams, invoice, tie, withTeams } from "./support/fakeTeams.js";

const EXCEL_WEB = "93d53678-613d-4013-afc1-62e9e444a0a5";
let c: TestCloud, ms: FakeTeams, t: Awaited<ReturnType<typeof withTeams>>, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); c.clock.now = new Date("2026-11-10T10:02:00Z"); ms = await new FakeTeams().init(); t = await withTeams(c, ms); A = await c.tenant("company-a"); B = await c.tenant("company-b"); await tie(c, ms, A); }, 60_000);
afterEach(() => { t.off(); c.close(); });
const token = (who = ANNA) => ms.tabToken(who, { azp: EXCEL_WEB });
const ask = async (q = "", tk?: string | null) => { const r = await c.req("GET", `/v1/teams/outlook/cells?${q}`, { headers: tk === null ? {} : { authorization: `Bearer ${tk ?? await token()}` } }); return { status: r.status, json: r.json as unknown as CellsAnswer & { code?: string } }; };

describe("who may ask for the figures", () => {
  it("nobody without a token of Office's for a tied account; a key and a session of Purser's open nothing here", async () => {
    expect((await ask("", null)).status).toBe(401); expect((await ask("", await ms.tabToken())).status, "a token the tab in Teams got").toBe(401);
    for (const key of [A.key, A.session]) expect((await ask("", key)).status).toBe(401);
    expect((await ask("", await token(BORIS))).json.code).toBe("not_tied");
  });
  it("a period or an id that does not fit, more than it takes, or a field more: nothing is answered", async () => {
    const months = Array.from({ length: MONTHS + 1 }, (_x, i) => `${2001 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}`).join(",");
    for (const q of ["paid=2026-13", "paid=november", `paid=${months}`, "vat=2026Q5", "vat=2026", "invoices=AP%201", "invoices=%3Cb%3E", "tenant=x"]) expect((await ask(q)).status, q).toBe(400);
  });
  it("one person so often in a minute, and no more", async () => { let last = 0; for (let i = 0; i < 31; i++) last = (await ask()).status; expect(last).toBe(429); });
  it("the CFO sees them too, and a clerk, who cannot tie an account, never does", async () => {
    const cfo = await addPerson(c, "company-a", A.session, "cfo", "A cfo"); expect((await tie(c, ms, { ...A, session: cfo.session, ownerPasskey: cfo.passkey } as TestTenant, BORIS)).status).toBe(201);
    expect((await ask("", await token(BORIS))).status).toBe(200);
  });
});

describe("where each figure comes from", () => {
  it("what is open as the tab has it, this company's alone: what counts, what does not, and no account number", async () => {
    await invoice(c, A.id, "AP-1"); await invoice(c, A.id, "AP-2", { status: "ready", total: "0.10" }); await invoice(c, A.id, "AP-3", { status: "blocked", total: "8425.50", findings: [{ code: "duplicate" }] }); await invoice(c, B.id, "AP-9", { total: "99.00" });
    await invoice(c, A.id, "AP-4", { total: "50.00" }); for (const e of ["proposal.created", "proposal.approved", "proposal.executing", "proposal.failed"]) await audit(c, A.id, e, "P-AP-4");
    const r = (await ask()).json;
    expect(r.open.map((x) => [x.id, x.cents, x.state, x.counts])).toEqual([["AP-1", 130900, "waits", true], ["AP-2", 10, "ready", true], ["AP-3", 842550, "stopped", false], ["AP-4", 5000, "unsure", false]]);
    expect([r.whole, r.currency, r.as_of]).toEqual([true, "EUR", "2026-11-10T10:02:00.000Z"]); expect(JSON.stringify(r)).not.toMatch(/NL91|4321|IBAN/);
  });
  it("an amount that does not read is no nought: it stands there without a figure", async () => { await invoice(c, A.id, "AP-1", { total: "12 or 13" }); expect((await ask()).json.open[0]!.cents).toBeNull(); });
  it("what was paid, as the monthly report reads it; and a quarter of VAT as the books have it", async () => {
    const { buildDigest } = await import("../cloud/src/monthlyDigest.js"), { report } = await import("../cloud/src/read.js"), { TenantDb } = await import("../cloud/src/tenant.js");
    for (const [id, total, day] of [["AP-1", "1309.00", "2026-11-03T09:00:00.000Z"], ["AP-2", "0.10", "2026-11-03T09:00:00.000Z"], ["AP-3", "5.00", "2026-10-31T23:30:00.000Z"], ["AP-4", "7.00", "2026-10-31T22:30:00.000Z"]] as const) await invoice(c, A.id, id, { status: "paid", total, paid: "PAID", more: { paid_at: day } });
    const g = await buildDigest(c.env.sql, A.id, "2026-11"), r = (await ask("paid=2026-11,2026-10")).json, sum = [...g.paid, ...g.practice.paid].reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0);
    // The day is Amsterdam's: half past midnight on the first is in November, half past eleven the evening before in October.
    expect([sum, r.paid["2026-11"], r.paid["2026-10"]]).toEqual([131_410, { sums: { EUR: { cents: 131_410, n: 3, practice: 0, own_bank: 0 } }, whole: true }, { sums: { EUR: { cents: 700, n: 1, practice: 0, own_bank: 0 } }, whole: true }]);
    // VAT: two purchases with a code, one of them charged to us, one line nobody gave a code, one the quarter before and one of another company.
    const line = async (of: string, n: number, day: string, code: string | null, vat: number, debit = 10_000) => { await c.env.sql.run("INSERT INTO ledger_entries (tenant_id, entry_id, posting_date, doc_date, description, entry_json, prev_hash, entry_hash) VALUES (?, ?, ?, ?, 'x', '{}', 'x', 'x')", [of, n, day, day]); await new TenantDb(c.env.sql, of).apply([new TenantDb(c.env.sql, of).insert("ledger_lines", { entry_id: n, line_no: 1, posting_date: day, account: "4000", debit_cents: debit, credit_cents: 0, currency: "EUR", vat_code: code, vat_cents: vat, party: null, doc_ref: null, due_date: null })]); };
    await line(A.id, 1, "2026-10-01", "P21", 2_100); await line(A.id, 2, "2026-12-31", "PRC_NL", 4_200, 20_000); await line(A.id, 3, "2026-11-01", null, 0); await line(A.id, 4, "2026-09-30", "P21", 9_900); await line(B.id, 1, "2026-11-01", "P21", 7_700);
    const v = await report(new TenantDb(c.env.sql, A.id), "vat", new URLSearchParams({ quarter: "2026Q4" }), c.clock.now) as { input_5b_cents: number; owed_5a_cents: number; balance_5c_cents: number }, x = (await ask("vat=2026Q4,2026Q3")).json.vat;
    expect([x["2026Q4"]!.input, x["2026Q4"]!.owed, x["2026Q4"]!.balance]).toEqual([v.input_5b_cents, v.owed_5a_cents, v.balance_5c_cents]); expect(x["2026Q4"]).toMatchObject({ input: 6_300, owed: 4_200, balance: -2_100, uncoded: 1 }); expect(x["2026Q3"]!.input).toBe(9_900);
  });
  /** One that went in a file for the company's own bank, and what that bank said of it since. */
  const own = (id: string, state: string, total: string, o: object = {}) => invoice(c, A.id, id, { status: "bank_file", total, proposal: `P-${id}`, more: { own_bank: { state, on: "2026-11-05", ...o } } });
  it("what the company's own bank paid is paid, and not due; what nobody is sure of is neither, and is named", async () => {
    await own("AP-1", "booked", "100.00"); await own("AP-2", "confirmed", "20.00"); await own("AP-3", "filed", "3.00"); await own("AP-4", "pending", "0.40"); await own("AP-5", "check", "5000.00"); await own("AP-6", "unpaid", "6000.00"); await own("AP-7", "returned", "7000.00");
    await invoice(c, A.id, "AP-8", { status: "ready", total: "8000.00", more: { unmatched_lines: [{ key: "x" }] } }); await invoice(c, A.id, "AP-9", { total: "9000.00", more: { unmatched_lines: [{ key: "x" }] } });
    const r = (await ask("paid=2026-11&invoices=AP-1")).json; expect(r.open.map((x) => [x.id, x.state, x.counts]).sort()).toEqual([["AP-3", "signed", true], ["AP-4", "signed", true], ["AP-5", "unsure", false], ["AP-6", "unsure", false], ["AP-7", "sent_back", false], ["AP-8", "unsure", false], ["AP-9", "unsure", false]]);
    expect(r.paid["2026-11"]).toEqual({ sums: { EUR: { cents: 12_000, n: 2, practice: 0, own_bank: 2 } }, whole: true }); expect(r.others["AP-1"]).toMatchObject({ state: "paid", says: "Je eigen bank betaalde hem." });
  });
  it("more invoices than the report reads: the same sums, from the database, and a figure for each", async () => {
    for (const [id, total, day] of [["AP-1", "1309.00", "2026-11-03T09:00:00.000Z"], ["AP-3", "5.00", "2026-10-31T23:30:00.000Z"], ["AP-4", "7.00", "2026-10-31T22:30:00.000Z"]] as const) await invoice(c, A.id, id, { status: "paid", total, paid: "PAID", more: { paid_at: day } });
    await invoice(c, B.id, "AP-1", { status: "paid", total: "999.00", paid: "PAID", more: { paid_at: "2026-11-03T09:00:00.000Z" } }); await own("AP-5", "booked", "100.00"); await own("AP-6", "check", "50.00"); await invoice(c, A.id, "AP-7"); await invoice(c, A.id, "AP-8", { status: "paid", total: "x", paid: "PAID", more: { paid_at: "2026-09-03T09:00:00.000Z" } });
    const { paidByMonth } = await import("../cloud/src/monthlyDigest.js"), months = ["2026-11", "2026-10", "2026-09"], all = await paidByMonth(c.env.sql, A.id, months), few = await paidByMonth(c.env.sql, A.id, months, 2), bare = (x: typeof all) => months.map((m) => [x.months[m]!.own, x.months[m]!.bank].map((l) => l.map((p) => [p.invoice, p.amount, p.currency]).sort()));
    expect([all.partial, few.partial]).toEqual([false, false]); expect(bare(few)).toEqual(bare(all)); expect(bare(all)[0]).toEqual([[["AP-1", "1309.00", "EUR"], ["AP-3", "5.00", "EUR"]], [["AP-5", "100.00", "EUR"]]]);
  });
  it("what was paid is read once in a minute for a company, whoever asks; a minute later anew, and never another company's", async () => {
    const paid = async (x: TestTenant, id: string) => invoice(c, x.id, id, { status: "paid", total: "1.00", paid: "PAID", more: { paid_at: "2026-11-03T09:00:00.000Z" } }), n = async (tk?: string) => (await ask("paid=2026-11", tk)).json.paid["2026-11"]!.sums["EUR"]?.n ?? 0;
    await paid(A, "AP-1"); expect(await n()).toBe(1); await paid(A, "AP-2"); expect(await n()).toBe(1); await tie(c, ms, B, BORIS); expect(await n(await token(BORIS))).toBe(0); c.clock.now = new Date(c.clock.now.getTime() + 60_000); expect(await n()).toBe(2);
  });
  it("one reading for every month that is asked in that minute, not one for each", async () => {
    await invoice(c, A.id, "AP-1", { status: "paid", total: "1.00", paid: "PAID", more: { paid_at: "2026-10-03T09:00:00.000Z" } }); const all = c.env.sql.all.bind(c.env.sql); let n = 0; const { sql } = c.env;
    sql.all = ((q: string, p: never) => { if (/FROM invoices/.test(q) && /received_at/.test(q)) n++; return all(q, p); }) as typeof sql.all;
    try { await ask("paid=2026-11"); const once = n; expect(once).toBeGreaterThan(0); expect((await ask("paid=2026-10,2026-09")).json.paid["2026-10"]!.sums["EUR"]!.n).toBe(1); expect(n).toBe(once); } finally { sql.all = all; }
  });
  it("many that were paid lately do not hide what is open: only what is open and cut makes no sum", async () => {
    for (let i = 0; i < 205; i++) await invoice(c, A.id, `OLD-${i}`, { status: "paid", total: "1.00", paid: "PAID" }); await invoice(c, A.id, "AP-1"); const r = (await ask()).json; expect([r.whole, r.open.length]).toEqual([true, 1]);
  });
  it("one invoice of another company is not there, as one that never was", async () => { await invoice(c, B.id, "AP-9"); expect((await ask("invoices=AP-9,AP-77")).json.others).toEqual({ "AP-9": null, "AP-77": null }); });
  it("reading changes nothing", async () => { await invoice(c, A.id, "AP-1"); const all = async () => JSON.stringify(await c.env.sql.all("SELECT * FROM invoices", [])), was = await all(); await ask("paid=2026-11&vat=2026Q4"); expect(await all()).toBe(was); });
});

// --- The script, as Excel runs it -------------------------------------------------------------------------------------

type Shown = number | string | { basicValue: number; numberFormat: string; properties?: Record<string, { basicValue: unknown }> } | { code: string; message: string } | Shown[][];
const row = (id: string, cents: number | null, o: object = {}) => ({ id, no: `NK-${id}`, supplier: `S ${id}`, cents, currency: "EUR", due: "2026-11-16", state: "waits", label: "Waits", says: "Every check passed.", counts: true, url: `${ORIGIN}/#/invoices/${id}`, ...o });
/** Excel's side: what each cell was given, a clock that is turned by hand, and a line that can be cut. */
function excel(o: { lang?: string; data?: () => object | null; status?: number; plain?: boolean; token?: boolean; api?: boolean } = {}) {
  let now = Date.parse("2026-11-10T10:02:00Z"), n = 0; const timers = new Map<number, { at: number; run: () => void }>(), made: Record<string, (...a: unknown[]) => void> = {}, asked: URL[] = [], state = { data: o.data ?? (() => ({ as_of: "", currency: "EUR", open: [row("AP-1", 130900), row("AP-2", 10, { due: "2026-12-01" }), row("AP-3", 842550, { state: "stopped", counts: false }), row("AP-4", 700, { currency: "USD", counts: false, state: "unsure" })], whole: true, paid: {}, vat: {}, others: {} })), status: o.status ?? 200, token: o.token ?? true };
  class Err { constructor(readonly code: string, readonly message: string) {} }
  class Day extends Date { constructor(...a: unknown[]) { super(...(a.length ? a : [now]) as [number]); } static override now() { return now; } }
  const office = { context: { displayLanguage: o.lang ?? "en-GB", requirements: { isSetSupported: () => o.api ?? true } }, auth: { getAccessToken: async () => { if (!state.token) throw new Error("13001"); return "t"; } }, onReady: async () => ({}) };
  const box: Record<string, unknown> = { Date: Day, Intl, URLSearchParams, AbortSignal: { timeout: () => undefined }, Promise, setTimeout: (run: () => void, ms: number) => { timers.set(++n, { at: now + (ms || 0), run }); return n; }, clearTimeout: (id: number) => { timers.delete(id); }, localStorage: { getItem: (k: string) => (k === "purser.plain" && o.plain ? "1" : null) },
    fetch: async (u: string) => { asked.push(new URL(u)); const d = state.data(); if (!d) throw new TypeError("fetch failed"); return { status: state.status, ok: state.status < 400, json: async () => JSON.parse(JSON.stringify(d)) as unknown }; } };
  box["window"] = Object.assign(box, { Office: office, CustomFunctions: { Error: Err, ErrorCode: { notAvailable: "#N/A", invalidValue: "#VALUE!" }, associate: (id: string, f: (...a: unknown[]) => void) => { made[id] = f; } } });
  runInNewContext(cellsJs(ORIGIN), box);
  const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((ok) => { setImmediate(ok); }); };
  const pass = async (ms: number) => { const until = now + ms; for (;;) { const next = [...timers].filter(([, x]) => x.at <= until).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = Math.max(now, next[1].at); timers.delete(next[0]); next[1].run(); await settle(); } now = until; await settle(); };
  /** A formula in a cell: what stands there, how often it was set, and what taking it out does. */
  const cell = (id: string, ...args: unknown[]) => { const all: Shown[] = [], call: { setResult(v: Shown): void; onCanceled?: () => void } = { setResult: (v) => { all.push(v); } }, f = FUNCTIONS.find((x) => x.id === id)!; made[id]!(...f.params.map((_p, i) => args[i]), call); return { all, now: () => all.at(-1)!, off: () => call.onCanceled!() }; };
  /** The computer slept: its clock went on and no timer did. */
  const sleep = (ms: number) => { now += ms; };
  const pane = (box["window"] as { PurserCells: { watch(f: string, a: unknown[], set: (v: Shown) => void): () => void; text(v: Shown, time?: boolean): string } }).PurserCells;
  return { cell, pass, sleep, asked, state, made, pane };
}
const err = (v: Shown) => v as { code: string; message: string }, num = (v: Shown) => v as { basicValue: number; numberFormat: string; properties: Record<string, { basicValue: unknown }> }, card = (v: Shown) => Object.fromEntries(Object.entries(num(v).properties).map(([k, x]) => [k, x.basicValue]));

describe("what a cell never shows", () => {
  it("nothing that was not asked and answered: no account, no tie, no line, each in a word of its own", async () => {
    for (const [o, word] of [[{ token: false }, /Open Purser in this workbook once/], [{ status: 401 }, /Open Purser in this workbook once/], [{ status: 403, data: () => ({ code: "not_tied" }) }, /Tie this Microsoft account/], [{ status: 500, data: () => ({}) }, /cannot be reached/], [{ data: () => null }, /cannot be reached/]] as const) {
      const x = excel(o), a = x.cell("DUE"); await x.pass(500); expect(err(a.now())).toMatchObject({ code: "#N/A", message: expect.stringMatching(word) as string });
    }
  });
  it("yesterday's figure as today's: one answer missed is waited for, and then the figure goes, with since when", async () => {
    const x = excel(), a = x.cell("DUE"); await x.pass(500); expect(num(a.now()).basicValue).toBe(1309.1);
    x.state.data = () => null; await x.pass(EVERY_MS + 1_000); expect(a.all).toHaveLength(1);
    await x.pass(OLD_MS); expect(err(a.now())).toMatchObject({ code: "#N/A", message: expect.stringMatching(/has not answered since 10 November.*no old figure/) as string });
    // And it comes back by itself, soon after the line does.
    x.state.data = excel().state.data; await x.pass(AGAIN_MS + 1_000); expect(num(a.now()).basicValue).toBe(1309.1);
  });
  it("after the computer slept: old at once, before any answer", async () => {
    const x = excel(), a = x.cell("DUE"); await x.pass(500); x.sleep(8 * 3_600_000); x.state.data = () => new Promise(() => undefined) as never; await x.pass(1); expect(err(a.now()).code).toBe("#N/A");
  });
  it("a sum that leaves something out: not all could be read, or an amount does not read", async () => {
    const base = excel().state.data() as unknown as CellsAnswer;
    for (const [data, word] of [[{ ...base, whole: false }, /more open than can be added up/], [{ ...base, open: [...base.open, row("AP-5", null)] }, /no amount that can be read/]] as const) { const x = excel({ data: () => data }), a = x.cell("DUE"); await x.pass(500); expect(err(a.now())).toMatchObject({ code: "#N/A", message: expect.stringMatching(word) as string }); }
    const y = excel({ data: () => ({ ...base, paid: { "2026-11": { sums: { EUR: { cents: 1, n: 1, practice: 0, own_bank: 0 } }, whole: false } } }) }), p = y.cell("PAID"); await y.pass(500); expect(err(p.now()).code).toBe("#N/A");
  });
  it("two currencies as one number: it asks which", async () => {
    const x = excel({ data: () => ({ as_of: "", currency: "EUR", open: [row("AP-1", 100), row("AP-2", 200, { currency: "USD" })], whole: true, paid: {}, vat: {}, others: {} }) }), a = x.cell("DUE"), b = x.cell("DUE", "usd"); await x.pass(500);
    expect(err(a.now())).toMatchObject({ code: "#VALUE!", message: expect.stringContaining("EUR / USD") as string }); expect(num(b.now())).toMatchObject({ basicValue: 2, numberFormat: '"USD" #,##0.00' }); expect(card(b.now())["Not in it"]).toBe("one in another currency");
  });
  it("words that are no period, day, currency or id: said at once, and Purser is not asked", async () => {
    const x = excel();
    for (const [f, ...a] of [["DUE", "euros"], ["DUE", "EUR", "tomorrow"], ["DUE", "EUR", "2026-02-30"], ["PAID", "2026-13"], ["PAID", "november"], ["VAT", "2026-11"], ["VAT", "2026Q4", "all"], ["INVOICE"], ["INVOICE", "=1+1"], ["INVOICE", "AP-1", "iban"]] as [string, ...unknown[]][]) expect(err(x.cell(f, ...a).now()).code, `${f} ${a.join()}`).toBe("#VALUE!");
    await x.pass(1_000); expect(x.asked).toEqual([]);
  });
});

describe("what a cell shows", () => {
  it("a number of Excel's own, with what is in it, what is not, and where it comes from", async () => {
    const x = excel(), a = x.cell("DUE", "EUR"), until = x.cell("DUE", "EUR", 46_342), stopped = x.cell("STOPPED", "EUR"); await x.pass(500);
    expect(num(a.now())).toMatchObject({ type: "Double", basicType: "Double", basicValue: 1309.1, numberFormat: '"€" #,##0.00' });
    expect(card(a.now())).toEqual({ Invoices: 2, Largest: "S AP-1 EUR 1,309.00; S AP-2 EUR 0.10", "Not in it": "one stopped", "Comes from": "What waits in Purser", "So since": expect.stringContaining("10 November") as string });
    // 46,342 is 16 November 2026 as Excel counts days.
    expect([num(until.now()).basicValue, num(stopped.now()).basicValue]).toEqual([1309, 8425.5]);
  });
  it("in Dutch where Excel is", async () => { const x = excel({ lang: "nl-NL" }), a = x.cell("DUE"); await x.pass(500); expect(card(a.now())).toMatchObject({ Facturen: 2, Grootste: "S AP-1 € 1.309,00; S AP-2 € 0,10", "Niet meegeteld": "één tegengehouden" }); });
  it("what was paid in a month, a quarter and a year, and the VAT of a quarter and a year", async () => {
    const of = (q: URLSearchParams) => ({ as_of: "", currency: "EUR", open: [], whole: true, others: {}, paid: Object.fromEntries((q.get("paid") ?? "").split(",").filter(Boolean).map((m) => [m, { whole: true, sums: m.startsWith("2026") ? { EUR: { cents: 100, n: 1, practice: 1, own_bank: m === "2026-02" ? 1 : 0 } } : {} }])), vat: Object.fromEntries((q.get("vat") ?? "").split(",").filter(Boolean).map((k) => [k, { input: 2100, owed: 5000, balance: 2900, abroad: 0, uncoded: 3, other_currency: 0 }])) });
    const x = excel(); x.state.data = () => of(x.asked.at(-1)!.searchParams);
    const cells = [x.cell("PAID"), x.cell("PAID", "2026Q4"), x.cell("PAID", 2026), x.cell("PAID", "2025-12"), x.cell("VAT"), x.cell("VAT", 2026), x.cell("VAT", "2026-Q4", "balance")]; await x.pass(500);
    expect(cells.map((a) => num(a.now()).basicValue)).toEqual([1, 3, 12, 0, 21, 84, 29]); expect(x.asked).toHaveLength(1);
    expect(card(cells[4]!.now())).toMatchObject({ "VAT owed": "EUR 50.00", Balance: "EUR 29.00", "Lines without a VAT code, not in it": 3, "Comes from": "The books in Purser. An overview, not a return" }); expect(card(cells[2]!.now())).toMatchObject({ Invoices: 12, "Of these, practice": 12, "Of these, by your own bank": 1, "Not in it": "what you closed as paid another way" });
  });
  it("one invoice, and all that is open as a list: a supplier's words are words, a day is a day of Excel's", async () => {
    const evil = '=HYPERLINK("x")', x = excel({ data: () => ({ as_of: "", currency: "EUR", open: [row("AP-1", 130900, { supplier: evil })], whole: true, paid: {}, vat: {}, others: { "AP-77": null } }) });
    const a = x.cell("INVOICE", "AP-1"), due = x.cell("INVOICE", "AP-1", "due"), none = x.cell("INVOICE", "AP-77"), list = x.cell("OPEN"); await x.pass(500);
    expect(num(a.now()).basicValue).toBe(1309); expect(card(a.now())).toMatchObject({ Supplier: evil, State: "Waits", "In Purser": `${ORIGIN}/#/invoices/AP-1` }); expect(num(due.now())).toMatchObject({ basicValue: 46_342, numberFormat: "d mmm yyyy" }); expect(err(none.now())).toMatchObject({ code: "#N/A", message: "Purser has no invoice AP-77." });
    const [head, one] = list.now() as Shown[][]; expect(head).toEqual(["Supplier", "Number", "Amount", "Currency", "Due", "State", "In Purser"]); expect([one![0], num(one![2]!).basicValue, one![6]]).toEqual([evil, 1309, "AP-1"]);
  });
  it("bare numbers where Excel knows no card, or where somebody chose that", async () => { for (const o of [{ api: false }, { plain: true }]) { const x = excel(o), a = x.cell("DUE"), d = x.cell("INVOICE", "AP-1", "due"); await x.pass(500); expect([a.now(), d.now()]).toEqual([1309.1, 46_342]); } });
});

describe("the pane beside the sheet", () => {
  it("shows the same figures as the cells, as they read, with bare numbers too; and stops when it is gone", async () => {
    for (const plain of [false, true]) {
      const x = excel({ plain }), seen: string[] = [], off = [x.pane.watch("DUE", ["EUR"], (v) => { seen[0] = x.pane.text(v); }), x.pane.watch("ASOF", [], (v) => { seen[1] = x.pane.text(v, true); }), x.pane.watch("PAID", ["november"], (v) => { seen[2] = x.pane.text(v); })];
      await x.pass(500); expect(seen).toEqual(["EUR 1,309.10", expect.stringContaining("10 November"), expect.stringContaining("A period is")]);
      for (const o of off) o(); await x.pass(5 * EVERY_MS); expect(x.asked).toHaveLength(1);
    }
  });
});

describe("how often Purser is asked", () => {
  it("once a minute for a whole workbook, and a cell is set again only when its figure changed", async () => {
    const x = excel(), all = Array.from({ length: 200 }, () => x.cell("DUE", "EUR")), at = x.cell("ASOF"); await x.pass(500); expect(x.asked).toHaveLength(1);
    await x.pass(5 * EVERY_MS); expect(x.asked.length).toBeLessThanOrEqual(6); expect(all.every((a) => a.all.length === 1)).toBe(true); expect(at.all.length).toBeGreaterThanOrEqual(5);
    const d = x.state.data() as unknown as CellsAnswer; x.state.data = () => ({ ...d, open: d.open.slice(0, 1) }); await x.pass(EVERY_MS); expect(all.every((a) => a.all.length === 2 && num(a.now()).basicValue === 1309)).toBe(true);
  });
  it("one more for a period nobody asked for yet; and none once the last cell is gone", async () => {
    const x = excel(), a = x.cell("DUE"); await x.pass(500); x.state.data = () => ({ ...(excel().state.data() as object), paid: { "2025-01": { sums: {}, whole: true } } });
    const b = x.cell("PAID", "2025-01"); await x.pass(500); expect([x.asked.length, x.asked[1]!.searchParams.get("paid"), num(b.now()).basicValue]).toEqual([2, "2025-01", 0]);
    a.off(); b.off(); await x.pass(10 * EVERY_MS); expect(x.asked).toHaveLength(2);
  });
  it("more months than one question takes: the cells past them say so, and the others go on", async () => {
    const x = excel(); x.state.data = () => ({ ...(excel().state.data() as object), paid: Object.fromEntries((x.asked.at(-1)!.searchParams.get("paid") ?? "").split(",").map((m) => [m, { sums: {}, whole: true }])) });
    const years = [2024, 2025, 2026].map((y) => x.cell("PAID", y)); await x.pass(500); expect([num(years[0]!.now()).basicValue, num(years[1]!.now()).basicValue, err(years[2]!.now()).code]).toEqual([0, 0, "#VALUE!"]); expect(x.asked[0]!.searchParams.get("paid")!.split(",")).toHaveLength(MONTHS);
  });
});

describe("what Excel loads", () => {
  it("the list and the script are the same for everybody, hold nothing of a company, and fit Microsoft's rules for a list", async () => {
    const list = await c.fetch(`${ORIGIN}/v1/teams/excel/cells.json`), js = await c.fetch(`${ORIGIN}/v1/teams/excel/cells.js`), page = await c.fetch(`${ORIGIN}/v1/teams/excel`), html = await page.text();
    expect([list.status, js.status, page.status, list.headers.get("access-control-allow-origin")]).toEqual([200, 200, 200, "*"]);
    const m = await list.json() as { functions: { id: string; name: string; result: object; options: { stream: boolean } }[] }; expect(m).toEqual(JSON.parse(JSON.stringify(cellsMetadata(ORIGIN))));
    for (const f of m.functions) { expect(f.id).toMatch(/^[A-Z0-9.]{3,}$/); expect(f.name).toBe(f.id); expect(f.result).toBeTruthy(); expect(f.options).toEqual({ stream: true }); }
    expect(Object.keys(excel().made).sort()).toEqual(m.functions.map((f) => f.id).sort());
    expect(html).toMatch(new RegExp(`<script nonce="[^"]+" src="${ORIGIN}/v1/teams/excel/cells\\.js"></script>`)); expect(page.headers.get("content-security-policy")).not.toMatch(/unsafe/); expect(await js.text()).not.toMatch(/innerHTML|eval\(|document\.write/);
    expect(await (await c.fetch(`${ORIGIN}/v1/teams/office`)).text()).not.toContain("cells.js");
  });
});
