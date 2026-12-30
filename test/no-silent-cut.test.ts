// A list is never cut without a word (24 Dec 2026; cloud/src/tenant.ts): a read asked for more rows than one read gives
// is refused, and one that pages through says when it stopped before the end. Held to on the readers a company's own
// control rests on: the owners' monthly report, the five-minute guard, the Security page's counts and the agents' models.
// And the monthly report names what the month before it could not: a payment that reached Purser after its report, and a
// bill that stood on hold at the month's end since long before it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentModels, noticeModelChanges } from "../cloud/src/agentModels.js";
import { GUARD_ROWS_MAX, tenantEvents } from "../cloud/src/guard.js";
import { PAID_ROWS_MAX, paymentsSince } from "../cloud/src/guardFacts.js";
import { buildDigest, keptDigest, runMonthlyDigests } from "../cloud/src/monthlyDigest.js";
import { runtimeSignals, SIGNAL_ROWS_MAX, STRUCTURING_EVENT } from "../cloud/src/securitySignals.js";
import type { Caller } from "../cloud/src/auth.js";
import { mcpAnswer, type McpCtx } from "../cloud/src/claude/mcp.js";
import { READ_MAX } from "../cloud/src/pilotFigures.js";
import { claudeUse, saveTold, savings } from "../cloud/src/savings.js";
import { SELECT_MAX, TenantDb } from "../cloud/src/tenant.js";
import { BY_STATEMENT_OR_BILL } from "../src/lib/statementMark.js";
import { approvalsRegister, shadowDecisions, suppliersSummary } from "../cloud/src/valueRoutes.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant, seq = 0;
beforeEach(async () => { c = testCloud(); A = await c.tenant("whole-list"); B = await c.tenant("other-list"); seq = 0; });
afterEach(() => c.close());

/** `n` audit rows at one moment, made by SQL itself. */
async function rows(t: TestTenant, n: number, ts: string, event: string, payload: Record<string, unknown> = {}, subject = "x", actor = "system") {
  await c.env.sql.run(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ${n}) INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) SELECT ?, ? + i, ?, ?, ?, ?, ?, ?, ? FROM k`,
    [t.id, seq, ts, actor, event, subject, JSON.stringify(payload), "0".repeat(64), "1".repeat(64)]);
  seq += n;
}
async function invoices(t: TestTenant, prefix: string, n: number, status: string, at: string, paidAt: string | null = status === "paid" ? at : null) {
  await c.env.sql.run(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ${n}) INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) SELECT ?, ? || i, 'Paperclip BV', ? || i, '2026-11-30', 'EUR', '1.00', ?, ?, ?, ?, 1, ?, ? FROM k`,
    [t.id, prefix, prefix, status, "a".repeat(64), at, at, JSON.stringify({ paid_at: paidAt, proposal_id: null }), "b".repeat(64)]);
}

describe("one read", () => {
  it("asked for more than it gives is refused, not cut", async () => {
    const db = new TenantDb(c.env.sql, A.id);
    await expect(db.select("audit_rows", {}, { limit: SELECT_MAX + 1 })).rejects.toThrow(/at most 1000 rows/);
    expect(await db.select("audit_rows", {}, { limit: SELECT_MAX })).toEqual([]);
  });

  it("upTo pages through, in order either way, says when there was more, and never leaves its company", async () => {
    await rows(A, 2_500, "2026-11-02T00:00:00Z", "x.y");
    await rows(B, 10, "2026-11-02T00:00:00Z", "x.y");
    const db = new TenantDb(c.env.sql, A.id);
    const up = await db.upTo<{ tenant_id: string; seq: number }>("audit_rows", {}, { order: ["ts", "seq"], max: 5_000 });
    expect([up.rows.length, up.cut, new Set(up.rows.map((r) => r.tenant_id)).size]).toEqual([2_500, false, 1]);
    expect(up.rows.map((r) => r.seq)).toEqual([...Array(2_500).keys()].map((i) => i + 1));
    const down = await db.upTo<{ seq: number }>("audit_rows", { event: "x.y" }, { order: ["seq"], desc: true, max: 2_000 });
    expect([down.rows.length, down.cut, down.rows[0]!.seq, down.rows[1_999]!.seq]).toEqual([2_000, true, 2_500, 501]);
    expect((await db.upTo("audit_rows", {}, { order: ["seq"], max: 2_500 })).cut).toBe(false);
  });
});

describe("the monthly report", () => {
  it("names every signer, limit and supplier change, however many rows came before them", async () => {
    await rows(A, 1_200, "2026-11-01T01:00:00Z", "agent.run", { agent: "Reader", model: "m-1" });
    await rows(A, 1, "2026-11-20T10:00:00Z", "policy.changed", { label: "Pay alone up to (EUR)", from: "0", to: "250.00", proposal_id: "P-9" }, "ap.alone_eur", "human");
    await rows(A, 1, "2026-11-20T09:59:00Z", "proposal.approved", { approver: "Clara Jansen" }, "P-9", "human");
    await rows(A, 1, "2026-11-21T10:00:00Z", "payee.changed", {}, "Bergtex Textil GmbH");
    const d = await buildDigest(c.env.sql, A.id, "2026-11");
    expect(d.limits).toEqual([expect.objectContaining({ subject: "Pay alone up to (EUR)", by: "Clara Jansen" })]);
    expect(d.suppliers.map((s) => s.what)).toEqual(["payee.changed"]);
    expect(d.capped).toEqual({ invoices: false, audit: false, exports: false });
  });

  it("lists every paid bill of a month with more than one read's worth", async () => {
    await invoices(A, "N", 1_100, "paid", "2026-11-10T10:00:00Z");
    await invoices(A, "D", 1_100, "ready", "2026-12-01T01:00:00Z");
    const d = await buildDigest(c.env.sql, A.id, "2026-11");
    expect([d.paid.length, d.paid_total, d.capped.invoices]).toEqual([1_100, { EUR: "1100.00" }, false]);
  });

  it("counts what stands on hold when it is made, whatever month it was last touched; it lists what the month brought", async () => {
    await invoices(A, "OLD", 1, "needs_review", "2026-08-28T10:00:00Z");
    await invoices(A, "NOV", 1, "needs_review", "2026-11-12T10:00:00Z");
    const d = await buildDigest(c.env.sql, A.id, "2026-11");
    expect([d.held.map((h) => h.invoice), d.still]).toEqual([["NOV1"], 2]);
  });

  it("a blocked bill is named in the month it came in, not again every month after it; what a person still has to look at stays counted", async () => {
    await invoices(A, "COPY", 1, "blocked", "2026-10-05T10:00:00Z");
    await invoices(A, "FRAUD", 1, "blocked", "2026-10-05T10:00:00Z");
    for (const [id, code] of [["COPY1", "duplicate"], ["FRAUD1", "possible_fraud"]]) await c.env.sql.run("UPDATE invoices SET body_json = json_set(body_json, '$.findings', json(?)) WHERE tenant_id = ? AND id = ?", [JSON.stringify([{ code, level: "block" }]), A.id, id!]);
    await invoices(A, "WAIT", 1, "needs_review", "2026-10-05T10:00:00Z");
    const of = async (m: string) => { const d = await buildDigest(c.env.sql, A.id, m); return { held: d.held.map((h) => h.invoice).sort(), still: d.still }; };
    expect((await of("2026-10")).held).toEqual(["COPY1", "FRAUD1", "WAIT1"]);
    // Blocked for another reason, a person still has to look: it is counted until they do.
    for (const m of ["2026-11", "2026-12"]) { const d = await of(m); expect(d.held).toEqual([]); expect(d.still).toBeGreaterThanOrEqual(2); }
  });

  it("a payment that arrives after its month's report is named once, in the next one, apart from that month's sum", async () => {
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z'");
    const env = { sql: c.env.sql }, kept = async (m: string) => (await keptDigest(c.env.sql, A.id, m))!.digest;
    await invoices(A, "PRE", 1, "paid", "2026-10-30T10:00:00Z");
    await invoices(A, "ON", 1, "paid", "2026-11-05T10:00:00Z");
    await runMonthlyDigests(env, new Date("2026-12-01T03:17:00Z"));
    // No report was made of October, so nothing of it is late: it is history, not a gap in a report.
    expect((await kept("2026-11")).late).toEqual([]);
    await invoices(A, "LATE", 1, "paid", "2026-11-30T18:00:00Z");
    await invoices(A, "DEC", 1, "paid", "2026-12-04T10:00:00Z");
    await runMonthlyDigests(env, new Date("2027-01-01T03:17:00Z"));
    const dec = await kept("2026-12");
    expect(dec.late!.map((p) => [p.invoice, p.at])).toEqual([["LATE1", "2026-11-30T18:00:00Z"]]);
    expect([dec.paid.map((p) => p.invoice), dec.paid_total]).toEqual([["DEC1"], { EUR: "1.00" }]);
    await runMonthlyDigests(env, new Date("2027-02-01T03:17:00Z"));
    expect((await kept("2027-01")).late).toEqual([]);
    // Kept as it was: a closed report is never rewritten.
    expect((await kept("2026-11")).paid.map((p) => p.invoice)).toEqual(["ON1"]);
  });
});

describe("the hours saved, Claude's tokens, the suppliers and the register", () => {
  const NOW = new Date("2026-12-20T10:00:00Z"), told = { invoices: 100, invoices_per: "month", hours: 20, hours_per: "month" } as const;
  /** Each of these bills has its own proposal, P-<id>; alone() records that Purser paid the first `n` of them by itself. */
  const proposals = (t: TestTenant, prefix: string) => c.env.sql.run("UPDATE invoices SET body_json = json_set(body_json, '$.proposal_id', 'P-' || id) WHERE tenant_id = ? AND id GLOB ? || '[0-9]*'", [t.id, prefix]);
  async function alone(t: TestTenant, prefix: string, n: number) {
    await rows(t, n, "2026-11-10T10:00:00Z", "proposal.within_limit");
    await c.env.sql.run("UPDATE audit_rows SET subject = 'P-' || ? || CAST(seq - ? AS INTEGER) WHERE tenant_id = ? AND event = 'proposal.within_limit'", [prefix, seq - n, t.id]);
  }

  it("counts every bill and every call of a company with more than one read's worth, and says it is the whole", async () => {
    await invoices(A, "N", 1_100, "paid", "2026-11-10T10:00:00Z"); await proposals(A, "N"); await alone(A, "N", 1_100);
    await rows(A, 1_200, "2026-11-10T10:00:00Z", "claude.read", { usage: { input: 9, output: 1, cache_read: 0, cache_write: 0 } });
    await saveTold(c.env.sql, A.id, told, "u", NOW);
    const db = new TenantDb(c.env.sql, A.id), s = (await savings(db, c.env.sql))!;
    expect([s.seen, s.partial, s.ai]).toEqual([expect.objectContaining({ alone: 1_100, signed: 0, held: 0, open: 0, total: 1_100 }), false, { reads: 1_200, tokens: 12_000 }]);
    // The statement lists the newest thousand and says how many more there are.
    expect(s.rows).toHaveLength(1_000);
    expect(await claudeUse(db)).toMatchObject({ calls: 1_200, tokens: 12_000, partial: false });
  }, 60_000);

  it("past what they read, the hours saved and Claude's tokens say they are a part", async () => {
    await invoices(A, "N", READ_MAX + 1, "paid", "2026-11-10T10:00:00Z");
    await rows(A, READ_MAX + 1, "2026-11-10T10:00:00Z", "claude.read", { usage: { input: 9, output: 1, cache_read: 0, cache_write: 0 } });
    await saveTold(c.env.sql, A.id, told, "u", NOW);
    const db = new TenantDb(c.env.sql, A.id);
    expect(await savings(db, c.env.sql)).toMatchObject({ partial: true, seen: { total: READ_MAX }, ai: { partial: true } });
    expect(await claudeUse(db)).toMatchObject({ partial: true, calls: READ_MAX });
  }, 60_000);

  it("a paper that may be a statement of account is none of the supplier's invoices before a person says so, whatever its status", async () => {
    await invoices(A, "N", 3, "ready", "2026-11-10T10:00:00Z");
    const db = new TenantDb(c.env.sql, A.id), of = async () => ((await suppliersSummary(db, new URLSearchParams())) as { items: { invoices: number }[] }).items[0]!.invoices;
    expect(await of()).toBe(3);
    const as = async (status: string, more: object) => { await c.env.sql.run("UPDATE invoices SET status = ?, body_json = json_patch(body_json, ?) WHERE tenant_id = ? AND id = 'N1'", [status, JSON.stringify({ classified_by: BY_STATEMENT_OR_BILL, ...more }), A.id]); return of(); };
    const hold = { code: "maybe_a_bill", level: "review", detail: "Is it?" };
    for (const status of ["needs_review", "blocked", "needs_vendor"]) expect(await as(status, { findings: [hold] }), status).toBe(2);
    expect(await as("rejected", { findings: [] })).toBe(2);
    expect(await as("ready", { findings: [{ ...hold, cleared: "u_owner1" }] })).toBe(3);
  });

  it("a supplier's bills are all counted; the register finds the bill of an old approval; past what they read, both say so", async () => {
    await invoices(A, "OLD", 1, "paid", "2026-01-10T10:00:00Z"); await proposals(A, "OLD");
    await invoices(A, "N", 1_100, "paid", "2026-11-10T10:00:00Z");
    await rows(A, 1, "2026-01-10T10:00:00Z", "proposal.approved", { approver: "Clara" }, "P-OLD1", "human");
    const db = new TenantDb(c.env.sql, A.id), q = new URLSearchParams();
    expect(await suppliersSummary(db, q)).toMatchObject({ items: [{ name: "Paperclip BV", invoices: 1_101, paid: 1_101 }], read_rows: { invoices: 1_101, partial: false } });
    expect(await approvalsRegister(db, q)).toMatchObject({ items: [{ invoice_id: "OLD1", amount_source: "invoice_total" }], read_rows: { invoices: 1_101, partial: false } });
    await invoices(A, "M", READ_MAX, "paid", "2026-11-11T10:00:00Z");
    expect(await suppliersSummary(db, q)).toMatchObject({ read_rows: { invoices: READ_MAX, partial: true } });
    expect(await approvalsRegister(db, q)).toMatchObject({ items: [{ invoice_id: null, amount: null }], read_rows: { invoices: READ_MAX, partial: true } });
  }, 60_000);

  it("a person's rejection counts in Shadow mode however many of their own actions came after it", async () => {
    await invoices(A, "R", 1, "rejected", "2026-11-10T10:00:00Z");
    await rows(A, 1, "2026-11-10T11:00:00Z", "ap.status", { from: "needs_review", to: "rejected" }, "R1", "human");
    await rows(A, 1_100, "2026-11-11T10:00:00Z", "ap.words_released", {}, "gone", "human");
    expect(await shadowDecisions(new TenantDb(c.env.sql, A.id), c.env.sql)).toMatchObject({ items: [{ invoice_id: "R1", did: "rejected" }], read_rows: { partial: false } });
  }, 60_000);
});

describe("route_money_out", () => {
  const ask = async (args: Record<string, unknown>) => {
    const caller: Caller = { tenantId: A.id, kind: "key", principal: "k_test", scopes: new Set(["read"]) as Caller["scopes"], user: null, purpose: "claude" };
    const x: McpCtx = { origin: "https://cloud.test", company: "Whole BV", demo: false, engine: null, now: new Date("2026-11-26T10:00:00Z"), db: new TenantDb(c.env.sql, A.id), caller };
    const r = (await mcpAnswer(x, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "route_money_out", arguments: args } }), new Headers({ "mcp-protocol-version": "2025-11-25" }))).body as { result: { content: { text?: string }[]; structuredContent: { route: string; matches: { invoice_id: string }[] } } };
    return { said: r.result.content[0]!.text!.split("\n")[0]!, ...r.result.structuredContent };
  };
  const names = (prefix: string, vendor: string) => c.env.sql.run("UPDATE invoices SET vendor = ?, body_json = json_set(body_json, '$.vendor', ?, '$.invoice_no', id, '$.currency', 'EUR', '$.total', '1.00', '$.due_date', due_date) WHERE tenant_id = ? AND id GLOB ? || '[0-9]*'", [vendor, vendor, A.id, prefix]);

  it("finds a bill behind more than one read's worth of others, and counts all that fit though it lists ten", async () => {
    await invoices(A, "N", 1_100, "ready", "2026-11-10T10:00:00Z"); await names("N", "Paperclip BV");
    await invoices(A, "Z", 1, "paid", "2026-11-12T10:00:00Z"); await names("Z", "Zeeland Visserij");
    await c.env.sql.run("UPDATE invoices SET due_date = '2027-12-31' WHERE tenant_id = ? AND id = 'Z1'", [A.id]);
    expect(await ask({ payee: "Zeeland Visserij" })).toMatchObject({ route: "paid", matches: [{ invoice_id: "Z1" }] });
    const many = await ask({ payee: "Paperclip BV" });
    expect([many.route, many.matches.length]).toEqual(["choose", 10]);
    expect(many.said).toContain("1100 invoices fit"); expect(many.said).toContain("the first 10 are listed");
  }, 60_000);

  it("past what it reads it says so, never that there is no such bill", async () => {
    await invoices(A, "OLD", 1, "paid", "2026-01-10T10:00:00Z"); await names("OLD", "Zeeland Visserij");
    await invoices(A, "N", READ_MAX, "ready", "2026-11-10T10:00:00Z"); await names("N", "Paperclip BV");
    const r = await ask({ payee: "Zeeland Visserij" });
    expect(r.route).toBe("needs_invoice");
    expect(r.said).toContain(`Only the newest ${READ_MAX} invoices were searched`); expect(r.said).not.toContain("Purser has no invoice");
    expect((await ask({ invoice_id: "OLD1" })).route).toBe("paid");
  }, 60_000);
});

describe("the guard and the Security page", () => {
  it("the guard reads the whole day, and says so when a day is larger than it reads", async () => {
    const now = new Date("2026-11-20T12:00:00Z"), said: string[] = [], log = console.log, warn = console.warn;
    await rows(A, 1, "2026-11-20T01:00:00Z", "payee.changed", {}, "Bergtex GmbH");
    await rows(A, 1_500, "2026-11-20T02:00:00Z", "agent.run", { agent: "Reader", model: "m-1" });
    expect((await tenantEvents(c.env.sql, A.id, now)).some((e) => e.kind === "payee.changed")).toBe(true);
    await rows(B, GUARD_ROWS_MAX + 1, "2026-11-20T02:00:00Z", "agent.run", { agent: "Reader", model: "m-1" });
    console.log = console.warn = (...a: unknown[]) => { said.push(a.join(" ")); };
    try { await tenantEvents(c.env.sql, B.id, now); } finally { console.log = log; console.warn = warn; }
    expect(said.join("\n")).toMatch(/guard_rows_cut/);
    expect(said.join("\n")).toContain(B.id);
  }, 120_000);

  it("a count is whole, and one that could not be is said to be at least that", async () => {
    const now = new Date("2026-11-20T12:00:00Z"), of = (t: TestTenant) => runtimeSignals(c.env.sql, new TenantDb(c.env.sql, t.id), t.id, now);
    await rows(A, 1_300, "2026-11-20T02:00:00Z", STRUCTURING_EVENT);
    const a = (await of(A)).signals.structuring_alerts;
    expect(a.count).toBe(1_300);
    expect(a.source).not.toMatch(/at least/);
    await rows(B, SIGNAL_ROWS_MAX + 1, "2026-11-20T02:00:00Z", STRUCTURING_EVENT);
    expect((await of(B)).signals.structuring_alerts).toMatchObject({ count: SIGNAL_ROWS_MAX, source: expect.stringMatching(/at least/) });
  }, 120_000);

  it("what was sent since a finding began is counted past one read, and is not known where even that is a part", async () => {
    await rows(A, 1_300, "2026-11-20T02:00:00Z", "proposal.approved", {}, "P-0001", "human");
    await rows(A, 1, "2026-11-20T03:00:00Z", "proposal.executed", {}, "P-0001");
    expect(await paymentsSince(c.env.sql, A.id, ["2026-11-20T00:00:00Z"])).toEqual([{ approved: 1, sent: 1 }]);
    await rows(B, PAID_ROWS_MAX + 1, "2026-11-20T02:00:00Z", "proposal.approved", {}, "P-0001", "human");
    expect(await paymentsSince(c.env.sql, B.id, ["2026-11-20T00:00:00Z"])).toEqual([null]);
  }, 120_000);
});

describe("the agents' models", () => {
  it("now is the newest run's model, and its owners hear of it, after any number of runs", async () => {
    await rows(A, 1_300, "2026-11-19T08:00:00Z", "agent.run", { agent: "Reader", model: "claude-old-1" }, "ap.read.AP-1");
    await rows(A, 1, "2026-11-20T08:00:00Z", "agent.run", { agent: "Reader", model: "claude-new-2" }, "ap.read.AP-2");
    const m = await agentModels(c.env.sql, A.id);
    expect(m.agents.map((x) => [x.agent, x.task, x.now, x.spans.map((s) => s.runs)])).toEqual([["Reader", "ap.read", "claude-new-2", [1_300, 1]]]);
    expect(m.changes.map((x) => x.to_model)).toEqual(["claude-new-2"]);
    expect(m.capped).toBe(false);
    expect(await noticeModelChanges({ sql: c.env.sql }, new Date("2026-11-20T12:00:00Z"))).toBe(1);
  }, 120_000);
});
