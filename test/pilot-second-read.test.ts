// What a second reader of the pilot's papers found (24 Dec 2026), each held here on made-up rows: a planted fraud is
// counted wherever it was planted, and one that was paid is a miss; the hours saved are an estimate in every place they
// stand, and none are named for a month from practice invoices alone; the monthly report reads to the end of the log,
// holds only what is held, and keeps practice invoices apart from the company's own; its month is the company's own.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { keepFacts } from "../cloud/src/keepsFacts.js";
import { keepMail } from "../cloud/src/keepsMail.js";
import { buildDigest, runMonthlyDigests, sumAmounts } from "../cloud/src/monthlyDigest.js";
import { savings } from "../cloud/src/savings.js";
import { EXIT_JS, EXIT_WORDS } from "../cloud/src/consoleExit.js";
import { RECORDS_JS } from "../cloud/src/consoleRecords.js";
import { SECURITY_ROUTES } from "../cloud/src/securityAudit.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { pdfText } from "../src/ap/pdfText.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { MAIL_SAMPLES, REPORT_AT, seedFirm, type Bill } from "./support/keepsFirms.js";

let c: TestCloud, mails: { subject: string; text: string }[], seq = 800_000;
beforeEach(() => {
  c = testCloud({ engine: true }); c.clock.now = new Date(REPORT_AT); mails = [];
  c.env.alerts = { email: { name: "stand-in", send: (m: { subject: string; text: string }) => { mails.push(m); return Promise.resolve({ ok: true, status: 200, retryable: false }); } }, testMoney: true } as never;
});
afterEach(() => c.close());

const S = "Karton Zuiderzij B.V.";
const bill = (n: string, outcome: Bill["outcome"], over: Partial<Bill> = {}): Bill => ({ id: `AP-R-${n}`, supplier: `Leverancier ${n}`, no: `R-${n}`, cents: 10_000, day: 5, outcome, ...over });
const firm = (bills: Bill[], over: object = {}) => seedFirm(c, "good", { slug: "second-read", name: "Fietsen.nl B.V.", bills, ...over });
const practice = (t: TestTenant, id: string, fraud: 0 | 1 = 0, scenario = "changed_iban") => c.env.sql.run("INSERT INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES (?, ?, ?, ?, NULL, '2026-11-05T09:00:00Z')", [t.id, `AP-R-${id}`, scenario, fraud]);
const released = (t: TestTenant, id: string, filed = "invoice", fraud = 1) => c.env.sql.run("INSERT INTO pilot_releases (tenant_id, seq, released_at, scenario, fraud, filed, invoice_id, findings) VALUES (?, ?, '2026-11-05T09:00:00Z', 'changed_iban', ?, ?, ?, '')", [t.id, ++seq, fraud, filed, `AP-R-${id}`]);
const facts = (t: TestTenant) => keepFacts(new TenantDb(c.env.sql, t.id), c.env.sql, REPORT_AT);
const digest = (t: TestTenant, month = "2026-11") => buildDigest(c.env.sql, t.id, month);
const words = async (t: TestTenant, what: string, lang: string) => (await pdfText(new Uint8Array(await (await c.req("GET", `/v1/sandbox/${what}.pdf?lang=${lang}`, { key: t.session })).res.arrayBuffer()))).text.replace(/\s+/g, " ");
interface Fraud { sent: number; missed: number; paid: number; not_released: number; outcomes: Record<string, number>; cases: { invoice_id: string; outcome: string; words: string }[] }
const program = async (t: TestTenant) => ((await c.req("GET", "/v1/pilot/program", { key: t.session })).json as unknown as { fraud: Fraud }).fraud;
const row = (t: { id: string }, event: string, subject: string, payload: object, ts: string) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'human', ?, ?, ?, ?, ?)", [t.id, ++seq, ts, event, subject, JSON.stringify(payload), "0".repeat(64), "0".repeat(64)]);
/** The monthly mail as an owner gets it. */
async function mailOf(t: TestTenant, now = new Date("2026-12-02T03:00:00Z")): Promise<string> {
  await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z', language = 'en' WHERE id = ?", [t.id]);
  await c.env.sql.run("UPDATE users SET email = 'owner@read.test' WHERE tenant_id = ?", [t.id]);
  await runMonthlyDigests({ sql: c.env.sql, alerts: c.env.alerts }, now);
  return mails.at(-1)!.text;
}

describe("a planted fraud counts, whoever planted it", () => {
  it("one from a generated pack that was paid is a miss in the report and on the exit page", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "stopped", { code: "possible_fraud" }), bill("3", "alone")]);
    await practice(t, "1", 1); await practice(t, "2", 1);
    expect((await facts(t)).planted).toMatchObject({ sent: 2, missed: ["changed_iban"], paid: 1 });
    const F = await program(t);
    expect(F).toMatchObject({ sent: 2, missed: 1, paid: 1 }); expect(F.outcomes).toMatchObject({ paid: 1, stopped: 1 });
    const text = await words(t, "report", "en");
    expect(text).toContain("Purser missed 1 of 2 planted frauds."); expect(text).not.toContain("No fraud was planted");
  });
  it("an invoice that both name stands there once; another company's is never there", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "alone")]), other = await c.tenant("not-this-one", { sandbox: true });
    await released(t, "1"); await practice(t, "1", 1); await practice(t, "2", 1); await practice(other, "9", 1);
    expect((await program(t)).cases.map((x) => x.invoice_id)).toEqual(["AP-R-1", "AP-R-2"]);
    expect((await facts(t)).planted).toMatchObject({ sent: 2, paid: 2 });
  });
  it("the same document sent again, or a release that was no fraud, never hides the case that was paid", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "alone")]);
    await released(t, "1", "duplicate_document"); await practice(t, "1", 1); await released(t, "2", "invoice", 0); await practice(t, "2", 1);
    expect((await program(t)).paid).toBe(2); expect((await facts(t)).planted).toMatchObject({ paid: 2 });
  });
  it("held, and then released by a person: one outcome on both, and no miss of the checks", async () => {
    const t = await firm([bill("1", "cleared", { code: "possible_fraud", after: 3 }), bill("2", "alone")]);
    await practice(t, "1", 1);
    const F = await program(t), text = await words(t, "report", "en");
    expect(F).toMatchObject({ sent: 1, missed: 0 }); expect(F.outcomes).toMatchObject({ released: 1, paid: 0 });
    expect(F.cases[0]!.words).not.toMatch(/passed the checks|a miss$/);
    expect((await facts(t)).planted).toMatchObject({ sent: 1, missed: [], released: 1 });
    expect(text).toContain("Purser held one that a person then let go.");
  });
});

describe("the hours saved are an estimate, and need the company's own invoices", () => {
  it("says estimate in the title, the headline and the result", async () => {
    const t = await firm([bill("1", "alone"), ...["2", "3", "4", "5"].map((n) => bill(n, "signed"))]), en = await words(t, "time", "en"), nl = await words(t, "time", "nl");
    expect(en).toContain("What Purser saved you: an estimate"); expect(en).toMatch(/Estimate: .+ a month back\./); expect(en).toContain("Each month, estimate");
    expect(nl).toContain("Wat Purser je bespaarde: een schatting"); expect(nl).toMatch(/Schatting: .+ per maand terug\./); expect(nl).toContain("Per maand, schatting");
  });
  it("practice invoices alone give no figure for a month, and it says why", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "signed")]); await practice(t, "1"); await practice(t, "2");
    const got = (await c.req("GET", "/v1/sandbox/time", { key: t.session })).json as { savings: { month: unknown; share: unknown; basis: string }; headline: unknown };
    expect(got.savings).toMatchObject({ month: null, share: null, basis: "practice" }); expect(got.headline).toBeNull();
    const en = await words(t, "time", "en"), nl = await words(t, "time", "nl");
    expect(en).toContain("No monthly figure."); expect(en).toContain("Practice invoices only: they do not show your own month."); expect(en).not.toMatch(/a month back|Left with Purser|We round/);
    expect(nl).toContain("Geen cijfer per maand."); expect(nl).toContain("Alleen oefenfacturen: die zeggen niets over je eigen maand."); expect(nl).not.toMatch(/per maand terug|naar beneden af/);
  });
  it("with its own invoices the practice ones are left out, and that is said", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "stopped", { code: "duplicate" }), bill("3", "stopped", { code: "duplicate" })]); await practice(t, "2"); await practice(t, "3");
    const s = (await savings(new TenantDb(c.env.sql, t.id), c.env.sql))!;
    expect(s).toMatchObject({ basis: "yours", practice: 2, share: 1, stopped: { n: 0 } }); expect(s.rows.map((r) => r.invoice_no)).toEqual(["R-1"]);
    expect(await words(t, "time", "en")).toContain("2 practice invoices left out.");
  });
  it("never took a practice invoice off anybody's hands", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "alone")]);
    expect(await words(t, "report", "en")).toContain("off your hands");
    await practice(t, "1"); await practice(t, "2");
    const en = await words(t, "report", "en"), nl = await words(t, "report", "nl");
    expect(en).not.toContain("off your hands"); expect(en).toContain("Purser paid two of these two practice invoices alone."); expect(nl).not.toContain("uit handen");
  });
  it("what it says it rounds down is never more than the sum gives", async () => {
    // 61 minutes for 20 invoices is 3.05 each: rounded up to 3.1, a signed one would save more than it does.
    const t = await firm(["1", "2", "3", "4", "5"].map((n) => bill(n, "signed")), { told: [2000, "month", 101.7, "month"] }), s = (await savings(new TenantDb(c.env.sql, t.id), c.env.sql))!, each = 101.7 * 60 / 2000;
    expect(s.month!.saved_minutes).toBeLessThanOrEqual(6102 * (each - 1) / each);
  });
  it("an invoice that passed every check but names a real account was checked, not held", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "real", { code: "sandbox_real_iban" }), bill("3", "held", { code: "read_from_scan" })]), s = (await savings(new TenantDb(c.env.sql, t.id), c.env.sql))!;
    expect(s.seen).toMatchObject({ alone: 1, checked: 1, held: 1 }); expect(s.rows.find((r) => r.invoice_no === "R-2")).toMatchObject({ how: "checked", saved_minutes: 0 });
    expect(await words(t, "time", "en")).toContain("Checked, not paid"); expect(await words(t, "time", "nl")).toContain("Gecontroleerd, niet betaald");
  });
  it("downloading the statement is logged as an export, like the other two papers", () => {
    expect(SECURITY_ROUTES["GET /v1/sandbox/time.pdf"]).toBe("data.export");
  });
});

describe("the monthly report and its mail", () => {
  it("reads past the first thousand rows of the log: a signed payment is signed", async () => {
    const t = await firm([bill("1", "signed")]);
    await c.env.sql.run("UPDATE audit_rows SET seq = seq + 500000 WHERE tenant_id = ?", [t.id]);
    for (let i = 0; i < 1100; i++) await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, '2026-11-01T10:00:00Z', 'system', 'payment.rationale', 'P-X', '{}', 'x', 'x')", [t.id, 1000 + i]);
    const d = await digest(t);
    expect(d.paid).toMatchObject([{ signed_by: "M. Halsema", how: "passkey" }]); expect(d.capped.audit).toBe(false);
    expect(await mailOf(t)).toContain("Of those, signed: 1");
  }, 60_000);
  it("reads more than a thousand invoices, and says when there are more than it reads", async () => {
    const t = await firm([bill("1", "alone", { day: 2 })]);
    for (let i = 0; i < 1100; i++) await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'X', ?, '2026-12-01', 'EUR', '1.00', 'ready', 'x', ?, '2026-11-20T00:00:00Z', 1, '{}', 'x')", [t.id, `AP-Z-${i}`, `Z-${i}`, `2026-11-20T00:00:${String(i % 60).padStart(2, "0")}Z`]);
    expect(await digest(t)).toMatchObject({ paid: [{ invoice: "AP-R-1" }], capped: { invoices: false } });
    expect((await buildDigest(c.env.sql, t.id, "2026-11", 1000)).capped.invoices).toBe(true);
    expect((await buildDigest(c.env.sql, t.id, "2026-11", 1101)).capped.invoices).toBe(false);
  }, 60_000);
  it("says how many payments nobody is on record for", async () => {
    const t = await firm([bill("1", "signed"), bill("2", "alone")]);
    const p = (JSON.parse((await c.env.sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = 'AP-R-1'", [t.id]))!.body_json) as { proposal_id: string }).proposal_id;
    await c.env.sql.run("DELETE FROM audit_rows WHERE tenant_id = ? AND subject = ?", [t.id, p]);
    const text = await mailOf(t);
    expect(text).toContain("Of those, signed: 0"); expect(text).toContain("Decision not on record: 1");
  });
  it("holds only what Purser holds: no credit note, no copy's original, no payment that failed or came back", async () => {
    const t = await firm([bill("1", "stopped", { code: "possible_fraud" }), bill("2", "failed"), bill("3", "returned"), bill("4", "credit"), bill("5", "copied"), bill("6", "real", { code: "sandbox_real_iban" }), bill("7", "held", { code: "read_from_scan" })]);
    const d = await digest(t), text = await mailOf(t);
    expect(d.held.map((x) => x.invoice).sort()).toEqual(["AP-R-1", "AP-R-7"]); expect(d.failed.map((x) => x.invoice).sort()).toEqual(["AP-R-2", "AP-R-3"]);
    expect(d.paid.map((x) => x.invoice)).toEqual(["AP-R-5"]); expect(d.checked).toBe(1);
    expect(text).toContain("Held that month, still open: 2"); expect(text).toContain("Failed or came back: 2 · €200.00"); expect(text).toContain("Checked, not paid in a pilot: 1");
  });
  it("keeps the practice invoices apart from the company's own, in every figure and in what waits", async () => {
    const t = await firm([bill("1", "alone", { cents: 11_100 }), bill("2", "alone", { cents: 22_200 }), bill("3", "stopped", { code: "duplicate" }), bill("4", "waiting"), bill("5", "waiting")]);
    for (const n of ["2", "3", "5"]) await practice(t, n);
    const d = await digest(t), text = await mailOf(t);
    expect([d.paid.map((x) => x.invoice), d.held, d.paid_total]).toEqual([["AP-R-1"], [], { EUR: "111.00" }]);
    expect([d.practice.paid.map((x) => x.invoice), d.practice.held.map((x) => x.invoice)]).toEqual([["AP-R-2"], ["AP-R-3"]]);
    expect(text).toContain("Paid in all: €111.00"); expect(text).toContain("Held that month, still open: 0"); expect(text).toContain("Waiting to be signed: 1 ·");
    expect(text).toContain("Practice invoices: 1 paid, 1 held, 1 waiting"); expect(text).not.toContain("Leverancier 5");
  });
  it("an invoice and its practice copy are one, also when both are practice", async () => {
    const t = await firm([bill("1", "copied")]); await practice(t, "1");
    const d = await digest(t); expect([d.paid, d.practice.paid.map((x) => x.invoice)]).toEqual([[], ["AP-R-1"]]); expect((await facts(t)).all.n).toBe(1);
  });
  it("an invoice held since before the month is said to be held still, and one a person turned down is not", async () => {
    const t = await firm([bill("1", "held", { code: "read_from_scan" }), bill("2", "stopped", { code: "duplicate" }), bill("3", "stopped", { code: "duplicate" }), bill("4", "stopped", { code: "duplicate" })]); await practice(t, "4");
    await c.env.sql.run("UPDATE invoices SET received_at = '2026-10-20T09:00:00Z', updated_at = '2026-10-20T09:00:00Z' WHERE tenant_id = ?", [t.id]);
    await c.env.sql.run("UPDATE invoices SET status = 'blocked' WHERE tenant_id = ? AND id = 'AP-R-2'", [t.id]); await c.env.sql.run("UPDATE invoices SET status = 'rejected' WHERE tenant_id = ? AND id = 'AP-R-3'", [t.id]);
    await c.env.sql.run("UPDATE invoices SET status = 'blocked' WHERE tenant_id = ? AND id = 'AP-R-4'", [t.id]);
    expect(await digest(t)).toMatchObject({ held: [], still: 2, practice: { held: [], still: 1 } });
    const text = await mailOf(t); expect(text).toContain("Held that month, still open: 0"); expect(text).toContain("Still held now: 2"); expect(text).toContain("Practice invoices: 1 held");
  });
  it("a payment by the company's own bank, and one on its way, are said and are not Purser's", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "alone"), bill("3", "alone")]);
    for (const [id, state] of [["AP-R-2", { state: "booked", on: "2026-11-20" }], ["AP-R-3", { state: "filed" }]] as const) await c.env.sql.run("UPDATE invoices SET status = 'bank_file', updated_at = '2026-12-01T09:00:00Z', body_json = json_set(body_json, '$.status', 'bank_file', '$.own_bank', json(?)) WHERE tenant_id = ? AND id = ?", [JSON.stringify(state), t.id, id]);
    const d = await digest(t); expect([d.paid.length, d.bank.map((x) => x.invoice), d.sent, d.way]).toEqual([1, ["AP-R-2"], 1, 0]);
    const text = await mailOf(t); expect(text).toContain("Paid: 1"); expect(text).toContain("Paid by your own bank: 1 · €100.00"); expect(text).toContain("In a file for your bank, not confirmed: 1"); expect(text).not.toContain("on its way");
  });
  it("a hold that a person ended, and one they turned down, are said: never a month in which nothing was held", async () => {
    const t = await firm([bill("1", "cleared", { code: "possible_fraud", after: 3 }), bill("2", "cleared", { code: "possible_duplicate", after: 3 }), bill("3", "turned_down", { code: "possible_fraud" }), bill("4", "held", { code: "read_from_scan" })]);
    expect(await digest(t)).toMatchObject({ released: 2, turned_down: 1, still: 1, held: [{ invoice: "AP-R-4" }] }); expect(await digest(t, "2026-12")).toMatchObject({ released: 0, turned_down: 0, held: [] });
    const text = await mailOf(t);
    expect(text).toContain("Paid: 2"); expect(text).toContain("Held that month, still open: 1\nHeld, released by a person: 2\nTurned down by a person: 1\nStill held now: 1");
  });
  it("a payment that was refused, and that a person then released or turned down, is not still open", async () => {
    const t = await firm([bill("1", "open"), bill("2", "refused"), bill("3", "open")]), T = "2026-11-06T09:00:00.000Z";
    for (const n of ["1", "2", "3"]) { await c.env.sql.run("UPDATE invoices SET body_json = json_set(body_json, '$.proposal_id', ?) WHERE tenant_id = ? AND id = ?", [`P-X${n}`, t.id, `AP-R-${n}`]); await row(t, "payment.rationale", `P-X${n}`, { proposal_id: `P-X${n}`, outcome: "refused", refused: "the payee changed" }, T); }
    await row(t, "ap.hold_cleared", "AP-R-1", { by: "M. Halsema", codes: ["possible_fraud"] }, "2026-11-07T09:00:00.000Z");
    expect(await digest(t)).toMatchObject({ held: [{ invoice: "AP-R-3", why: "the payee changed" }], released: 1, turned_down: 1 });
  });
  it("a payment by the own bank is in the report of the month Purser learned of it: never missed, never twice", async () => {
    const t = await firm(["1", "2", "3", "4"].map((n) => bill(n, "alone"))), DEC = "2026-12-03T08:00:00.000Z", NOV = "2026-11-28T08:00:00.000Z";
    const own = async (n: string, state: object) => c.env.sql.run("UPDATE invoices SET status = 'bank_file', updated_at = '2026-12-20T09:00:00Z', body_json = json_set(body_json, '$.status', 'bank_file', '$.proposal_id', ?, '$.own_bank', json(?)) WHERE tenant_id = ? AND id = ?", [`P-B${n}`, JSON.stringify(state), t.id, `AP-R-${n}`]);
    // Booked on the last day of November, read on 3 December.
    await own("1", { state: "booked", on: "2026-11-30" }); await row(t, "bank_statement.booked", "ref-1", { proposal_id: "P-B1" }, DEC);
    // An owner said so in November, said it again in December, and the row changed after that.
    await own("2", { state: "confirmed", on: null }); await row(t, "bank_statement.check_cleared", "P-B2", { proposal_id: "P-B2", answer: "paid" }, NOV); await row(t, "bank_statement.check_cleared", "P-B2", { proposal_id: "P-B2", answer: "paid" }, DEC);
    // Booked in November, and sent back in December: once in each.
    await own("3", { state: "returned", on: "2026-11-30" }); await row(t, "bank_statement.booked", "ref-3", { proposal_id: "P-B3" }, NOV); await row(t, "bank_statement.returned", "ref-3", { proposal_id: "P-B3" }, DEC);
    // Said unpaid in November and put right in December.
    await own("4", { state: "confirmed", on: null }); await row(t, "bank_statement.check_cleared", "P-B4", { proposal_id: "P-B4", answer: "not_paid" }, NOV); await row(t, "bank_statement.check_cleared", "P-B4", { proposal_id: "P-B4", answer: "paid" }, DEC);
    // Another company's log says nothing here.
    const other = await c.tenant("not-this-bank", { sandbox: true }); await row(other, "bank_statement.booked", "ref-1", { proposal_id: "P-B1" }, NOV);
    const nov = await digest(t), dec = await digest(t, "2026-12"), ids = (l: { invoice: string }[]) => l.map((x) => x.invoice).sort();
    expect([ids(nov.bank), ids(nov.failed)]).toEqual([["AP-R-2"], []]); expect([ids(dec.bank), ids(dec.failed)]).toEqual([["AP-R-1", "AP-R-4"], ["AP-R-3"]]);
    expect(dec.bank.find((x) => x.invoice === "AP-R-1")).toMatchObject({ at: DEC, bank_day: "2026-11-30" }); expect(nov.bank[0]).not.toHaveProperty("bank_day");
    // Each in one line of one mail: the one the statement brought late is not in the month's own count.
    const first = await mailOf(t), second = await mailOf(t, new Date("2027-01-02T03:00:00Z"));
    expect(first).toContain("Paid by your own bank: 1 · €100.00"); expect(first).not.toContain("for an earlier month");
    expect(second).toContain("Paid by your own bank: 1 · €100.00\nRead from your bank later, for an earlier month: 1 · €100.00");
  });
  it.each([
    ["booked", { state: "booked", on: "2026-11-30" }, "bank_statement.booked", {}, "Read from your bank later, for an earlier month: 1 · €100.00"],
    ["sent back", { state: "returned", on: "2026-11-30" }, "bank_statement.returned", {}, "Failed or came back: 1 · €100.00"],
    ["said unpaid by an owner", { state: "unpaid", on: null }, "bank_statement.check_cleared", { answer: "not_paid" }, "Failed or came back: 1 · €100.00"],
  ] as const)("an invoice paid by its practice copy from the own bank, and %s in December: in December's mail, for the invoice itself", async (_, state, event, said, line) => {
    const t = await firm([bill("1", "copied")]);
    const own = (x: object, updated: string) => c.env.sql.run("UPDATE invoices SET status = 'bank_file', updated_at = ?, body_json = json_set(json_remove(body_json, '$.paid_at'), '$.status', 'bank_file', '$.proposal_id', 'P-COPY', '$.own_bank', json(?)) WHERE tenant_id = ? AND id = 'AP-R-1-COPY'", [updated, JSON.stringify(x), t.id]);
    await own({ state: "filed", on: null }, "2026-11-27T09:00:00Z");
    expect(await mailOf(t)).toContain("In a file for your bank, not confirmed: 1");
    // The statement is read on 3 December, and the row changes once more in January.
    await own(state, "2027-01-20T09:00:00Z"); await row(t, event, "ref-copy", { proposal_id: "P-COPY", ...said }, "2026-12-03T08:00:00.000Z");
    const text = await mailOf(t, new Date("2027-01-02T03:00:00Z")), dec = await digest(t, "2026-12"), jan = await digest(t, "2027-01");
    expect(text).toContain(line); expect(text).not.toContain("not confirmed"); expect(text).not.toContain("Paid by your own bank");
    expect([...dec.bank, ...dec.failed]).toEqual([expect.objectContaining({ invoice: "AP-R-1", at: "2026-12-03T08:00:00.000Z", ...(state.on ? { bank_day: state.on } : {}) })]);
    expect([jan.bank, jan.failed]).toEqual([[], []]);
  });
  it("a month that is kept is not read again", async () => {
    const t = await firm([bill("1", "alone")]), sql = c.env.sql; await mailOf(t); const n = mails.length; let reads = 0;
    const counted = new Proxy(sql, { get: (o, k) => { const f = Reflect.get(o, k) as unknown; return typeof f === "function" ? (...a: unknown[]) => { if (/audit_rows|FROM invoices/.test(String(a[0]))) reads++; return (f as (...x: unknown[]) => unknown).apply(o, a); } : f; } });
    await runMonthlyDigests({ sql: counted, alerts: c.env.alerts }, new Date("2026-12-03T03:00:00Z"));
    expect([reads, mails.length]).toEqual([0, n]);
  });
  it("counts a month as the company's days do, not in UTC", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "alone")]);
    // Half past midnight on 1 December in Amsterdam is still November in UTC; the same for 1 November.
    for (const [id, at] of [["AP-R-1", "2026-11-30T23:30:00.000Z"], ["AP-R-2", "2026-10-31T23:30:00.000Z"]] as const) await c.env.sql.run("UPDATE invoices SET body_json = json_set(body_json, '$.paid_at', ?) WHERE tenant_id = ? AND id = ?", [at, t.id, id]);
    expect((await digest(t)).paid.map((x) => x.invoice)).toEqual(["AP-R-2"]); expect((await digest(t, "2026-12")).paid.map((x) => x.invoice)).toEqual(["AP-R-1"]);
    expect(await digest(t)).toMatchObject({ from: "2026-10-31T23:00:00.000Z", to: "2026-11-30T23:00:00.000Z" }); expect(await digest(t, "2026-07")).toMatchObject({ from: "2026-06-30T22:00:00.000Z", to: "2026-07-31T22:00:00.000Z" });
    // The job at that same half past midnight makes November's.
    expect(await mailOf(t, new Date("2026-11-30T23:30:00.000Z"))).toContain("Paid: 1");
    expect(mails.at(-1)!.subject).toBe("Purser in November 2026");
  });
  it("names a paid amount that does not read, and never drops it", async () => {
    const t = await firm([bill("1", "alone"), bill("2", "alone", { supplier: S })]);
    await c.env.sql.run("UPDATE invoices SET total = '1.2e3' WHERE tenant_id = ? AND id = 'AP-R-2'", [t.id]);
    await c.env.sql.run("UPDATE audit_rows SET payload_json = json_set(payload_json, '$.amount', '1.2e3') WHERE tenant_id = ? AND event = 'payment.rationale' AND json_extract(payload_json, '$.payee') = ?", [t.id, S]);
    expect((await digest(t)).unread).toEqual(["AP-R-2"]); expect(sumAmounts([{ amount: "1.2e3", currency: "EUR" }])).toEqual({});
    expect(await mailOf(t)).toContain(`Not in that sum: 1 · amount does not read · ${S}`);
  });
  it("a report kept before this one, without these lists, still opens", () => {
    // The page's own function, with stand-ins for what draws: every part is a part, never the word "null".
    const fn = RECORDS_JS.slice(RECORDS_JS.indexOf("function recDigest("), RECORDS_JS.indexOf("REC_PAGES.monthly="));
    const draw = new Function("t", "el", "recRow", "recList", "recDay", "ma", `${fn};return recDigest`)((k: string) => k, (_t: string, _c: string, x: unknown) => ({ x }), (...x: unknown[]) => x, (h: string, rows: unknown[]) => ({ h, n: rows.length }), String, (_c: string, v: string) => v) as (d: object) => { h?: string; n?: number }[];
    const row = { invoice: "AP-1", payee: "A", amount: "1.00", currency: "EUR", signed_by: "", how: "", why: "", at: "" };
    const old = { paid: [row], paid_total: {}, held: [], limits: [], suppliers: [], reads: [] }, was = draw(old), now = draw({ ...old, failed: [row], checked: 1, unread: [], practice: { paid: [row], held: [row], failed: [] }, capped: { invoices: true } });
    expect(was.every(Boolean)).toBe(true); expect(was.map((x) => x.h).filter(Boolean)).not.toContain("cs.rec.mo.practice");
    expect(now.every(Boolean)).toBe(true); expect(now).toContainEqual({ h: "cs.rec.mo.practice", n: 2 }); expect(now).toContainEqual({ h: "cs.rec.mo.failed", n: 1 });
  });
});

describe("an own invoice paid through its practice copy", () => {
  it("is under practice on the exit page, and the page says how many", async () => {
    const t = await firm([bill("1", "copied"), bill("2", "alone")]);
    expect((await c.req("GET", "/v1/pilot/program", { key: t.session })).json).toMatchObject({ copies_paid: 1 });
    expect(EXIT_JS).toContain("P.copies_paid"); for (const l of ["en", "nl"] as const) expect(EXIT_WORDS[l].m_copies).toContain("{n}");
  });
  it("a released case is not said to be found by a fraud check", () => { for (const l of ["en", "nl"] as const) expect(EXIT_WORDS[l].o_released).not.toMatch(/not missed|niet gemist/); });
});

describe("a company's own name", () => {
  const monthly = MAIL_SAMPLES.find((m) => m.kind === "monthly")!;
  it("stays as it is when it ends like a web address", () => { expect(keepMail({ ...monthly, company: "Fietsen.nl B.V." }, "nl").text).toContain("Voor Fietsen.nl B.V. Het verslag"); });
  it.each(["Fietsen.nl Holding N.V.", "Booking.com Ltd", "De Fietsen.nl BV", "J.P. de Wit & Zn."])("%s keeps its name", (company) => { expect(keepMail({ ...monthly, company }, "en").text).toContain(`For ${company.replace(/\.$/, "")}.`); });
  it("one that is an address and nothing else is written so that no app makes a link of it", () => { const { text } = keepMail({ ...monthly, company: "evil.com" }, "en"); expect(text).toContain("For evil. com."); expect(text).not.toContain("evil.com"); });
  it.each(["Pay at https://evil.test/x", "www.evil.test", "evil.test/login", "ceo@evil.test", "evil.test:8080 now", "evil.test?a=1", "Go to evil.com now", "evil.com B.V. evil.org"])("%s is still no link", (company) => { expect(keepMail({ ...monthly, company }, "en").text).toContain("(link removed)"); });
});
