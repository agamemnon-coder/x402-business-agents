// The monthly report on records that are incomplete, late or not one company's (cloud/src/monthlyDigest.ts): a refused or
// failed payment is listed as held with its reason, a broken row never stops the report or invents a signer, what falls
// outside the month or in another company stays out, and "not known" is never written as none. The mail is a stand-in.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildDigest, keptDigest, runMonthlyDigests, setDigestMail, sumAmounts } from "../cloud/src/monthlyDigest.js";
import type { OwnerNoticeEnv } from "../cloud/src/ownerNotice.js";
import type { Sql } from "../cloud/src/store.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-02T03:00:00Z");
let c: TestCloud, A: TestTenant, B: TestTenant, seq = 0;
let mails: { to: string; text: string }[];
let env: OwnerNoticeEnv;
beforeEach(async () => {
  c = testCloud(); A = await c.tenant("report-a"); B = await c.tenant("report-b");
  mails = [];
  env = { sql: c.env.sql, alerts: { email: { name: "stand-in", send: async (m: { to: string; text: string }) => { mails.push(m); return { ok: true, status: 200, retryable: false, providerRef: "em" }; } }, testMoney: true } } as unknown as OwnerNoticeEnv;
  for (const t of [A, B]) await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z' WHERE id = ?", [t.id]);
});
afterEach(() => c.close());

const invoice = (t: TestTenant, id: string, status: string, at: string, body: string | Record<string, unknown>, total = "100.00") =>
  c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'Example Supplies BV', ?, '2026-11-30', 'EUR', ?, ?, ?, ?, ?, 1, ?, ?)",
    [t.id, id, `INV-${id}`, total, status, "a".repeat(64), at, at, typeof body === "string" ? body : JSON.stringify(body), "b".repeat(64)]);
const row = (t: TestTenant, ts: string, event: string, subject: string | null, payload: string | Record<string, unknown>) =>
  c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'system', ?, ?, ?, ?, ?)", [t.id, ++seq, ts, event, subject, typeof payload === "string" ? payload : JSON.stringify(payload), "0".repeat(64), "1".repeat(64)]);
const november = (t = A) => buildDigest(c.env.sql, t.id, "2026-11");

describe("payments that did not go through", () => {
  it("two refused payments are held with their reason, oldest first; one refused in another month is not", async () => {
    for (const id of ["1", "2", "3"]) await invoice(A, id, "ready", "2026-11-20T10:00:00Z", { proposal_id: `P-${id}` });
    await row(A, "2026-11-12T10:00:00Z", "payment.rationale", "P-1", { proposal_id: "P-1", outcome: "refused", refused: "the terms changed after the signature", amount: "75.50", currency: "USD", payee: "Example Payee" });
    // Written without its proposal id: the row's subject names it. Without a reason or its own amount: the outcome, and the invoice's.
    await row(A, "2026-11-05T10:00:00Z", "payment.rationale", "P-2", { outcome: "refused" });
    await row(A, "2026-10-31T22:59:59Z", "payment.rationale", "P-3", { outcome: "refused", refused: "October's" });
    const d = await november();
    expect(d.held).toEqual([
      { invoice: "2", payee: "Example Supplies BV", amount: "100.00", currency: "EUR", why: "refused", at: "2026-11-05T10:00:00Z" },
      { invoice: "1", payee: "Example Payee", amount: "75.50", currency: "USD", why: "the terms changed after the signature", at: "2026-11-12T10:00:00Z" },
    ]);
    expect([d.paid, d.paid_total]).toEqual([[], {}]);
    // The other company's report shows none of it.
    expect((await november(B)).held).toEqual([]);
  });

  it("the month is a month in Amsterdam and ends at its last instant: a payment at midnight there is the next month's", async () => {
    await invoice(A, "1", "paid", "2026-11-30T23:00:00.000Z", { paid_at: "2026-11-30T23:00:00.000Z" });
    await invoice(A, "2", "paid", "2026-11-30T22:59:59.999Z", { paid_at: "2026-11-30T22:59:59.999Z" });
    expect((await november()).paid.map((p) => p.invoice)).toEqual(["2"]);
    expect((await buildDigest(c.env.sql, A.id, "2026-12")).paid.map((p) => p.invoice)).toEqual(["1"]);
    await expect(buildDigest(c.env.sql, A.id, "2026-13")).rejects.toThrow("month is YYYY-MM");
  });
});

describe("rows that cannot be read", () => {
  it("a paid invoice without a record of who signed says no signer, never a made-up one; one without a paid date is not counted", async () => {
    await invoice(A, "1", "paid", "2026-11-10T00:00:00Z", { paid_at: "2026-11-10T00:00:00Z", proposal_id: "P-1" }, "20.00");
    await invoice(A, "2", "paid", "2026-11-09T00:00:00Z", { paid_at: "2026-11-09T00:00:00Z", proposal_id: "P-2" }, "30.00");
    await invoice(A, "3", "paid", "2026-11-09T00:00:00Z", { paid_at: null });
    await invoice(A, "4", "paid", "2026-11-09T00:00:00Z", "{broken");
    await row(A, "2026-11-10T00:00:00Z", "payment.rationale", "P-1", "{broken");
    await row(A, "2026-11-09T00:00:00Z", "payment.rationale", "P-2", { approval: null });
    const d = await november();
    expect(d.paid.map((p) => [p.invoice, p.amount, p.signed_by, p.how])).toEqual([["2", "30.00", "", ""], ["1", "20.00", "", ""]]);
    expect(d.paid_total).toEqual({ EUR: "50.00" });
  });

  it("a limit's change with no signature on record says so (null), and a value set from nothing reads as one", async () => {
    await row(A, "2026-11-03T00:00:00Z", "policy.changed", "ap.alone_eur", { from: null, to: "500.00", proposal_id: "P-9" });
    await row(A, "2026-11-04T00:00:00Z", "policy.changed", "ap.alone_eur", { from: "500.00", to: null });
    await row(A, "2026-11-05T00:00:00Z", "policy.changed", null, "{broken");
    await row(A, "2026-11-03T00:00:00Z", "proposal.approved", "P-9", { approver: 42 });
    await row(A, "2026-11-06T00:00:00Z", "payee.changed", "Example Supplies BV", { value: "account ending 3000", by: "an owner" });
    const d = await november();
    expect(d.limits.map((l) => [l.subject, l.value, l.by])).toEqual([["ap.alone_eur", "— → 500.00", null], ["ap.alone_eur", "500.00 → —", null], [null, null, null]]);
    expect(d.suppliers).toEqual([{ what: "payee.changed", subject: "Example Supplies BV", value: "account ending 3000", by: "an owner", at: "2026-11-06T00:00:00Z" }]);
  });

  it("adds amounts exactly, per currency, and leaves out what is no amount", () => {
    expect(sumAmounts([{ amount: "0.10", currency: "EUR" }, { amount: "0.20", currency: "EUR" }, { amount: "1.005", currency: "BHD" }, { amount: "NaN", currency: "EUR" }, { amount: "-5.00", currency: "EUR" }, { amount: "300", currency: "JPY" }]))
      .toEqual({ EUR: "0.30", BHD: "1.005", JPY: "300" });
  });
});

describe("what the owners are told", () => {
  it("an export log that cannot be read is 'not known', in the report and in the mail, never none", async () => {
    await c.env.sql.run("UPDATE users SET email = 'owner@example.com' WHERE tenant_id = ? AND role = 'owner'", [A.id]);
    for (const [id, at] of [["1", "2026-11-03"], ["2", "2026-11-04"]] as const) await row(A, `${at}T00:00:00Z`, "policy.changed", id, { from: "1", to: "2" });
    const noLog: Sql = { ...c.env.sql, run: (s, p) => c.env.sql.run(s, p), first: (s, p) => c.env.sql.first(s, p), batch: (s) => c.env.sql.batch(s),
      all: (s: string, p?: never) => (s.includes("FROM security_log") ? Promise.reject(new Error("no such table: security_log")) : c.env.sql.all(s, p)) } as Sql;
    expect(await runMonthlyDigests({ ...env, sql: noLog }, NOW)).toBe(2);
    expect((await keptDigest(c.env.sql, A.id, "2026-11"))!.digest.reads).toBeNull();
    expect(mails.map((m) => m.to)).toEqual(["owner@example.com"]);
    expect(mails[0]!.text).toMatch(/Betaald: 0\n[\s\S]*Grens, leverancier gewijzigd: 2\nExports van gegevens: niet bekend/);
    // Run again: kept once, nobody told twice.
    expect(await runMonthlyDigests(env, NOW)).toBe(0);
    expect(mails).toHaveLength(1);
  });

  it("a limit and a supplier changed are counted together, and an export by itself", async () => {
    await c.env.sql.run("UPDATE users SET email = 'owner@example.com' WHERE tenant_id = ? AND role = 'owner'", [A.id]);
    await row(A, "2026-11-03T00:00:00Z", "policy.changed", "k", { from: "1", to: "2" });
    await row(A, "2026-11-03T00:00:00Z", "payee.added", "k", {});
    await c.env.sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES ('2026-11-04T00:00:00Z', 'data.export', ?, 'someone', 'x', 'GET /v1/transactions/export.csv', 200, '{}')", [A.id]);
    expect((await november()).reads).toEqual([{ what: "export", route: "GET /v1/transactions/export.csv", by: "someone", at: "2026-11-04T00:00:00Z" }]);
    expect((await november(B)).reads).toEqual([]);
    await runMonthlyDigests(env, NOW);
    expect(mails[0]!.text).toMatch(/Grens, leverancier gewijzigd: 2\nExports van gegevens: 1(\n|$)/);
  });

  it("switching the mail back on is told too; when the telling fails, no owner is counted as told", async () => {
    const back = await setDigestMail(env, { tenantId: A.id, userId: A.owner, on: true, now: NOW });
    expect(back).toEqual({ mail_on: true, owners_in_portal: 1, mailed: 0 });
    expect(await c.env.sql.first("SELECT kind, actor FROM security_events WHERE tenant_id = ? AND kind LIKE 'digest.%'", [A.id])).toEqual({ kind: "digest.mail_on", actor: A.owner });
    const deaf: Sql = { ...c.env.sql, run: (s, p) => c.env.sql.run(s, p), first: (s, p) => c.env.sql.first(s, p), all: (s: string, p?: never) => (/FROM "?users/.test(s) ? Promise.reject(new Error("down")) : c.env.sql.all(s, p)), batch: (s) => c.env.sql.batch(s) } as Sql;
    expect(await setDigestMail({ ...env, sql: deaf }, { tenantId: A.id, userId: A.owner, on: false, now: NOW })).toEqual({ mail_on: false, owners_in_portal: 0, mailed: 0 });
  });

  it("one company's failure, whatever is thrown, never stops the next company's report", async () => {
    const first = [A.id, B.id].sort()[0]!, second = [A.id, B.id].sort()[1]!;
    const sql = { ...c.env.sql, run: (s: string, p?: never) => c.env.sql.run(s, p), first: (s: string, p?: never) => c.env.sql.first(s, p), batch: (s: never) => c.env.sql.batch(s), all: (s: string, p?: unknown[]) => (/FROM "?invoices/.test(s) && p?.includes(first) ? Promise.reject("down") : c.env.sql.all(s, p as never)) } as unknown as Sql;
    expect(await runMonthlyDigests({ ...env, sql }, NOW)).toBe(1);
    expect(await keptDigest(c.env.sql, first, "2026-11")).toBeNull();
    expect(await keptDigest(c.env.sql, second, "2026-11")).not.toBeNull();
  });
});
