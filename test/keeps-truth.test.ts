// What the papers of a pilot may not say (cloud/src/keepsFacts.ts, keepsReport.ts, keepsAccountant.ts and the monthly
// mail): each case here is a month in which an earlier version told a director or a bookkeeper something untrue.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { plain } from "../cloud/src/alertWords.js";
import { accountantPage } from "../cloud/src/keepsAccountant.js";
import { bookedExample, keepFacts, momentsOf, tallOf } from "../cloud/src/keepsFacts.js";
import { localDay } from "../cloud/src/localDay.js";
import { pilotReport, reportHash } from "../cloud/src/keepsReport.js";
import { buildDigest, runMonthlyDigests } from "../cloud/src/monthlyDigest.js";
import { PAPERS_PER_MINUTE } from "../cloud/src/sandboxRoutes.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { pdfText } from "../src/ap/pdfText.js";
import { testCloud, type TestCloud } from "./support/cloud.js";
import { FIRMS, REPORT_AT, seedFirm, type Bill } from "./support/keepsFirms.js";

let c: TestCloud, k = 0;
beforeAll(() => { c = testCloud({ secureDefaults: true }); });
afterAll(() => c.close());

const bill = (id: string, outcome: Bill["outcome"], over: Partial<Bill> = {}): Bill => ({ id: `AP-T-${id}`, supplier: `Leverancier ${id}`, no: `T-${id}`, cents: 50_000, day: 5, outcome, ...over });
const flat = async (b: Buffer) => (await pdfText(new Uint8Array(b))).text.replace(/\s+/g, " ");
type Change = (t: { id: string }, sql: TestCloud["env"]["sql"]) => Promise<unknown>;
/** A company with these bills, changed as the engine would, and what its two papers say. */
async function month(bills: Bill[], change?: Change, over: Partial<typeof FIRMS.small> = {}) {
  const t = await seedFirm(c, "small", { slug: `truth-${++k}`, bills, ...over }), db = new TenantDb(c.env.sql, t.id);
  await change?.(t, c.env.sql);
  const f = await keepFacts(db, c.env.sql, REPORT_AT);
  return { t, db, f, en: await flat(await pilotReport(f, "en")), nl: await flat(await pilotReport(f, "nl")), books: await flat(await accountantPage(f, await bookedExample(db, f), "en")) };
}
let seq = 900_000;
const log = (sql: TestCloud["env"]["sql"], t: { id: string }, event: string, subject: string, payload: unknown, actor = "human", ts = "2026-11-20T10:00:00.000Z") =>
  sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [t.id, ++seq, ts, actor, event, subject, JSON.stringify(payload), "0".repeat(64), "0".repeat(64)]);
const set = (id: string, status: string, body: Record<string, unknown>): Change => async (t, sql) => {
  const r = (await sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = ?", [t.id, id]))!;
  await sql.run("UPDATE invoices SET status = ?, body_json = ? WHERE tenant_id = ? AND id = ?", [status, JSON.stringify({ ...(JSON.parse(r.body_json) as object), status, ...body }), t.id, id]);
};

describe("1. a payment that is decided does not wait for you", () => {
  it("signed or within the limit and not settled yet: on its way, and somebody did sign", async () => {
    const m = await month([bill("1", "way"), bill("2", "way_alone"), bill("3", "waiting")]);
    expect(m.f.by.waiting.n).toBe(1);
    expect(m.en).toContain("Decided, on its way 2 €1,000.00"); expect(m.nl).toContain("Besloten, onderweg 2");
    expect(m.en).not.toContain("nothing needed a signature"); expect(m.nl).not.toContain("niets hoefde getekend");
    expect(m.en).not.toContain("None was paid without you.");
  });
  it.each([["filed", "way"], ["pending", "way"], ["booked", "bank"], ["confirmed", "bank"], ["returned", "failed"], ["unpaid", "failed"], ["check", "waiting"]] as const)("a file for the company's own bank, %s: %s", async (state, how) => {
    const m = await month([bill("1", "way")], set("AP-T-1", "bank_file", { own_bank: { state, on: "2026-11-12", filed_at: "2026-11-06T09:00:00.000Z" } }));
    expect(m.f.rows[0]).toMatchObject({ how }); expect(m.en).not.toContain("nothing needed a signature");
  });
  it("the monthly mail counts only what still needs its signature", async () => {
    const mails: { text?: string }[] = [], { t } = await month([bill("1", "way", { cents: 11_100 }), bill("2", "way_alone", { cents: 22_200 }), bill("3", "waiting", { cents: 33_300 })], async (x, sql) => { await sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z' WHERE id = ?", [x.id]); await sql.run("UPDATE users SET email = 'owner@truth.test' WHERE tenant_id = ?", [x.id]); });
    const email = { name: "stand-in", send: (m: { text: string }) => { mails.push(m); return Promise.resolve({ ok: true, status: 200, retryable: false }); } };
    await runMonthlyDigests({ sql: c.env.sql, alerts: { email, testMoney: true } } as never, new Date("2026-12-02T03:00:00Z"));
    const mine = mails.filter((m) => m.text!.includes("Leverancier 3"));
    expect(mine.length, t.id).toBeGreaterThan(0);
    for (const m of mine) { expect(m.text).toMatch(/(Waiting to be signed|Wacht op handtekening): 1 · € ?333[.,]00/); expect(m.text).not.toMatch(/Leverancier [12]/); }
  });
});

describe("1b. a payment that was sent and got no answer may have been paid", () => {
  /** What the engine writes when the answer is lost: begun, and then nothing that says it ended. */
  const lost = async (t: { id: string }, sql: TestCloud["env"]["sql"], id: string) => { const p = (JSON.parse((await sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = ?", [t.id, id]))!.body_json) as { proposal_id: string }).proposal_id; await log(sql, t, "proposal.executing", p, {}); await log(sql, t, "proposal.failed", p, {}); };
  /** Held by the checks, while a payment of it is at the bank. */
  const out = (t: { id: string }, sql: TestCloud["env"]["sql"], id: string) => sql.run("INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, 'PROCESSING', 'x', 1, '{}', 'x')", [t.id, `T-${id}`, id]);
  const make = () => month([bill("1", "way"), bill("2", "stopped", { cents: 70_000 }), bill("3", "stopped", { cents: 90_000, code: "duplicate" }), bill("4", "waiting"), bill("5", "alone")], async (t, sql) => { await lost(t, sql, "AP-T-1"); await out(t, sql, "AP-T-2"); });
  it("the report of the month: a line of its own, in no other; never waiting, stopped or not paid", async () => {
    const m = await make();
    expect(m.f.rows.map((r) => [r.id, r.how, r.stand])).toEqual([["AP-T-1", "unsure", "unfinished"], ["AP-T-2", "unsure", "unfinished"], ["AP-T-3", "stopped", null], ["AP-T-4", "waiting", null], ["AP-T-5", "alone", null]]);
    expect(m.en).toContain("Sent, may have been paid 2 €1,200.00"); expect(m.nl).toContain("Verstuurd, misschien al betaald 2");
    expect(m.en).toContain("Stopped and not paid 1 €900.00"); expect(m.en).toContain("For two payments that were decided, sending did not finish: whether they left is not certain.");
    expect(momentsOf(m.f).flatMap((x) => (x.kind === "stopped" ? [x.row.id] : []))).toEqual(["AP-T-3"]);
  });
  it("the bookkeeper: apart, and not as a bill that is simply open, or neither paid nor booked", async () => {
    const m = await make();
    expect(m.books).toMatch(/Two, €1,200\.00, may have been paid already: Purser got no answer\. Look at the bank before they are paid again\./);
    expect(m.books).not.toMatch(/€1,400\.00|Three invoices/);
  });
  it("the monthly report and its mail: counted apart with the sum, and not among what is held", async () => {
    const mails: { text?: string }[] = [], { t } = await month([bill("1", "way", { cents: 11_100 }), bill("2", "stopped", { cents: 22_200 })], async (x, sql) => { await lost(x, sql, "AP-T-1"); await out(x, sql, "AP-T-2"); await sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z' WHERE id = ?", [x.id]); await sql.run("UPDATE users SET email = 'owner@lost.test' WHERE tenant_id = ?", [x.id]); });
    const d = await buildDigest(c.env.sql, t.id, "2026-11");
    expect([d.held, d.still, d.way, d.failed]).toEqual([[], 0, 0, []]); expect(d.unsure!.map((x) => [x.invoice, x.amount])).toEqual([["AP-T-1", "111.00"], ["AP-T-2", "222.00"]]);
    await runMonthlyDigests({ sql: c.env.sql, alerts: { email: { name: "stand-in", send: (m: { text: string; to?: string }) => { mails.push(m); return Promise.resolve({ ok: true, status: 200, retryable: false }); } }, testMoney: true } } as never, new Date("2026-12-02T03:00:00Z"));
    expect(mails.filter((m) => /(May be paid already: look at the bank|Misschien al betaald: kijk bij de bank): 2 · € ?333[.,]00/.test(m.text!)).length).toBeGreaterThan(0);
  });
});

describe("2. a payment that failed or came back is said first", () => {
  it.each(["failed", "returned"] as const)("%s: its own kind, the first line of what went wrong, and in the annex as a payment", async (how) => {
    const m = await month([bill("1", how), bill("2", "alone")]), wrong = m.en.slice(m.en.indexOf("What went wrong") + 16);
    expect(m.en).toContain("Sent, but failed or came back 1 €500.00"); expect(m.nl).toContain("Verstuurd, mislukt of teruggekomen 1");
    expect(wrong.startsWith("One payment was sent and did not arrive, or came back.")).toBe(true);
    expect(wrong).toContain(how === "failed" ? "failed after it was sent" : "came back after it was paid");
    for (const x of ["No good invoice was held", "never tried", "it was not paid"]) expect(m.en).not.toContain(x);
    expect(m.en).toContain(m.f.rows.find((r) => r.id === "AP-T-1")!.terms_sha256!);
  });
  it("also when it was the practice copy that came back", async () => {
    const m = await month([bill("1", "copied"), bill("2", "alone")], async (t, sql) => { await set("AP-T-1-COPY", "needs_review", {})(t, sql); await log(sql, t, "ap.status", "AP-T-1-COPY", { from: "paid", to: "needs_review", reason: "came back" }, "awx-executor"); });
    expect(m.f.rows.find((r) => r.id === "AP-T-1")).toMatchObject({ how: "failed", bounced: { kind: "returned" } });
    expect(m.en).not.toContain("never tried"); expect(m.en).not.toContain("Nobody had a test copy paid"); expect(m.en).toContain("came back after it was paid");
  });
  it("one that was paid in the end still went wrong once", async () => {
    const m = await month([bill("1", "signed")], (t, sql) => log(sql, t, "ap.status", "AP-T-1", { from: "waiting_cfo", to: "needs_review", reason: "failed" }, "awx-executor", "2026-11-04T10:00:00.000Z"));
    expect(m.f.rows[0]).toMatchObject({ how: "signed" }); expect(m.en).toContain("it was paid in the end");
  });
  it("the bookkeeper reads that it is owed again", async () => { expect((await month([bill("1", "returned"), bill("2", "alone")])).books).toContain("One, €500.00, was paid and came back: it is owed again."); });
});

describe("3. a planted fraud that a person stopped got past the checks", () => {
  const planted = (n: number) => ({ planted: { sent: n, missed: 1 } });
  it("a person turned it down: missed, and said who stopped it", async () => {
    const m = await month([bill("1", "alone")], async (t, sql) => { await set("AP-PRACTICE-0", "rejected", {})(t, sql); await log(sql, t, "ap.status", "AP-PRACTICE-0", { from: "ready", to: "rejected" }); }, planted(3));
    expect(m.en).toContain("Purser missed 1 of 3 planted frauds."); expect(m.en).toContain("It was stopped by a person."); expect(m.en).not.toContain("None got past the checks");
  });
  it("not among the invoices on record: named, and not among those that were stopped", async () => {
    const m = await month([bill("1", "alone")], async (t, sql) => { await sql.run("DELETE FROM invoices WHERE tenant_id = ? AND id = 'AP-PRACTICE-0'", [t.id]); }, planted(3));
    expect(m.en).toContain("We hid two fraud cases"); expect(m.en).toContain("What became of one planted one is not known");
  });
  it("held, and let go by a person: that is no miss of the checks", async () => {
    const m = await month([bill("1", "alone")], (t, sql) => log(sql, t, "ap.hold_cleared", "AP-PRACTICE-0", { by: "M. Halsema", codes: ["possible_fraud"] }), planted(3));
    expect(m.en).not.toContain("Purser missed"); expect(m.en).toContain("Purser held one that a person then let go");
  });
});

describe("4. the largest is the largest", () => {
  const h = "The largest payment waited for a signature.", other = "A payment waited for a signature.";
  it("not when a larger one was paid without a signature", async () => { const m = await month([bill("1", "signed"), bill("2", "alone", { cents: 90_000 })]); expect(m.en).not.toContain(h); expect(m.en).toContain(other); });
  it("not when payments are in two currencies", async () => { const m = await month([bill("1", "signed", { cents: 90_000 }), bill("2", "alone", { currency: "SEK", cents: 80_000 })]); expect(m.en).not.toContain(h); expect(m.en).toContain("Heights compare within one currency only."); });
  it("when it is", async () => { expect((await month([bill("1", "signed", { cents: 90_000 }), bill("2", "alone")])).en).toContain(h); });
  it("the drawing measures each in its own currency, and the moments pick within one", async () => {
    const { f } = await month([bill("1", "signed", { cents: 100 }), bill("2", "signed", { cents: 400 }), bill("3", "signed", { currency: "JPY", cents: 9_000_000 })]);
    const tall = tallOf(f.rows); expect(f.rows.map((r, i) => [r.id, tall[i]])).toEqual([["AP-T-1", .5], ["AP-T-2", 1], ["AP-T-3", 1]]);
    expect(momentsOf(f).flatMap((m) => (m.kind === "signed" ? [m.row.id] : []))).toEqual(["AP-T-2"]);
  });
});

describe("found by the random months (./keeps-months.test.ts)", () => {
  it("nothing came in, and what was planted is gone: never that nothing was planted", async () => {
    const m = await month([], (t, sql) => sql.run("DELETE FROM invoices WHERE tenant_id = ?", [t.id]), { planted: { sent: 2, missed: 0 } });
    expect(m.en).not.toContain("No fraud was planted"); expect(m.en).toContain("What became of two planted ones is not known");
  });
  it("let go by a person and then paid within the limit: nobody signed it, so never that none was paid without you", async () => {
    const m = await month([bill("1", "cleared", { code: "missing_fields" }), ...["2", "3", "4", "5"].map((x) => bill(x, "waiting"))], async (t, sql) => { const p = (await sql.first<{ subject: string }>("SELECT subject FROM audit_rows WHERE tenant_id = ? AND event = 'proposal.approved'", [t.id]))!.subject; await sql.run("UPDATE audit_rows SET event = 'proposal.within_limit', actor = 'system' WHERE tenant_id = ? AND subject = ? AND event = 'proposal.approved'", [t.id, p]); });
    expect(m.f.rows[0]).toMatchObject({ how: "cleared", alone: true }); expect(m.en).not.toContain("None was paid without you.");
  });
});

it("5. a credit note is no invoice: in no count or sum, on its own line, in both papers", async () => {
  const m = await month([bill("1", "alone"), bill("2", "credit", { cents: 12_300 })]);
  expect(m.f.all).toEqual({ n: 1, cents: { EUR: 50_000 }, unread: 0 });
  expect(m.en).toContain("1 invoice came in."); expect(m.en).toContain("One credit note, €123.00, came in too"); expect(m.nl).toMatch(/creditnota binnen, €\s?123,00/);
  expect(m.books).toContain("One credit note, €123.00, is not in the ledger"); expect(m.books).not.toContain("neither paid nor in the ledger");
});

describe("6. a let-go answers what it was about, and no more", () => {
  const go = (codes: string[]): Change => (t, sql) => log(sql, t, "ap.hold_cleared", "AP-T-1", { by: "M. Halsema", codes });
  it("another stop finding still holds it: stopped", async () => {
    const m = await month([bill("1", "stopped", { code: "possible_fraud" }), bill("2", "alone")], go(["read_from_scan"]));
    expect(m.f.rows[0]).toMatchObject({ how: "stopped", let_go_at: null, code: "possible_fraud" }); expect(m.en).not.toContain("nothing was wrong"); expect(m.f.for_nothing).toEqual([]);
  });
  it("the stop finding was answered and something else holds it: waits, not stopped and not fine", async () => {
    const m = await month([bill("1", "held", { code: "missing_fields" })], async (t, sql) => { await set("AP-T-1", "needs_review", { findings: [{ code: "duplicate", level: "warn" }, { code: "missing_fields", level: "review" }] })(t, sql); await go(["duplicate"])(t, sql); });
    expect(m.f.rows[0]).toMatchObject({ how: "waiting", code: "missing_fields", let_go_at: null }); expect(m.en).toContain("is not known yet"); expect(m.en).not.toContain("No good invoice was held");
  });
});

it.each(["archived", "replaced"] as const)("7. %s by Purser is not turned down by you", async (how) => {
  const m = await month([bill("1", how), bill("2", "refused")]);
  expect(m.en).toContain("Turned down by you 1 €500.00"); expect(m.en).toContain("Set aside, not paid 1 €500.00"); expect(m.nl).toContain("Terzijde gelegd, niet betaald 1");
});

describe("8 and 9. the two routes", () => {
  it("are an export of data, named in the month's report, and a few a minute", async () => {
    const { t } = await month([bill("1", "alone")]);
    for (const p of ["report", "accountant"]) expect((await c.req("GET", `/v1/sandbox/${p}.pdf`, { key: (t as { session?: string }).session! })).status).toBe(200);
    const [row] = await c.env.sql.all<{ at: string }>("SELECT at FROM security_log WHERE tenant_id = ? AND route = 'GET /v1/sandbox/report.pdf'", [t.id]);
    expect((await buildDigest(c.env.sql, t.id, row!.at.slice(0, 7))).reads!.map((r) => r.route)).toEqual(expect.arrayContaining(["GET /v1/sandbox/report.pdf", "GET /v1/sandbox/accountant.pdf"]));
    const seen: number[] = []; for (let i = 0; i < PAPERS_PER_MINUTE; i++) seen.push((await c.req("GET", "/v1/sandbox/accountant.pdf", { key: (t as { session?: string }).session! })).status);
    expect(seen.at(-1)).toBe(429); expect(seen[0]).toBe(200);
  });
});

describe("10. a bill a person closed as paid another way is not stopped, not waiting and not owed", () => {
  it("in the month's papers and in the monthly report", async () => {
    const m = await month([bill("1", "held", { code: "read_from_scan" }), bill("2", "real", { code: "sandbox_real_iban" }), bill("3", "alone")], async (t, sql) => {
      await set("AP-T-1", "paid_elsewhere", {})(t, sql); await set("AP-T-2", "paid_elsewhere", {})(t, sql);
    });
    expect(m.f.rows.map((r) => [r.id, r.how, r.held_now, r.held, r.code])).toEqual([["AP-T-1", "elsewhere", false, true, null], ["AP-T-2", "elsewhere", false, false, null], ["AP-T-3", "alone", false, false, null]]);
    expect(m.en).toContain("Paid another way, by you 2 €1,000.00"); expect(m.nl).toContain("Door jou op een andere manier betaald 2");
    expect(m.en).not.toMatch(/Stopped and not paid|still waits? for you/); expect(m.nl).not.toContain("Gestopt en niet betaald");
    const d = await buildDigest(c.env.sql, m.t.id, "2026-11");
    expect([d.held, d.still, d.checked]).toEqual([[], 0, 0]);
  });
});

describe("the small ones", () => {
  it("days are Amsterdam's, in summer and winter, and the paper says so", async () => {
    expect([localDay("2026-11-30T23:30:00.000Z"), localDay("2026-07-01T22:30:00.000Z"), localDay("2026-11-30"), localDay("2026-11-30T22:59:00.000Z")]).toEqual(["2026-12-01", "2026-07-02", "2026-11-30", "2026-11-30"]);
    const m = await month([bill("1", "alone")], set("AP-T-1", "paid", { paid_at: "2026-11-09T23:30:00.000Z", due_date: "2026-11-09" }));
    expect(m.f.late).toBe(1); expect(m.en).toContain("Days are Amsterdam’s."); expect(m.en).toContain("10 Nov");
  });
  it("the fingerprint is over every field a page is drawn from", async () => {
    const { f } = await month([bill("1", "cleared", { code: "duplicate", of: "AP-T-2", after: 9 }), bill("2", "alone")]), was = reportHash(f), r = f.rows[0]!;
    for (const key of Object.keys(r) as (keyof typeof r)[]) expect(reportHash({ ...f, rows: [{ ...r, [key]: "changed" } as never, ...f.rows.slice(1)] }), key).not.toBe(was);
    for (const key of Object.keys(f) as (keyof typeof f)[]) expect(reportHash({ ...f, [key]: "changed" } as never), key).not.toBe(was);
  });
  it("signs nobody sees cannot hide an address from the rule about links", () => {
    for (const x of ["\u200B", "\u200D", "\u2060", "\uFEFF", "\u202E", "\u2066", "\u00AD", "\u0000", "\u0007", "\u007F"]) expect(plain(`Pay at ev${x}il.exam${x}ple now`), JSON.stringify(x)).toBe("Pay at (link removed) now");
    for (const x of ["\u2028", "\u2029", "\u0085", "\n"]) expect(plain(`one${x}two`)).toBe("one two");
  });
});
