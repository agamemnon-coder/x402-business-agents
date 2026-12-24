// Ask Purser's tools where there is little or nothing to read (cloud/src/ask/tools.ts): a bad argument is refused before
// any read, a company's own question reads its own rows only, the security posture is an owner's alone, a missing record
// or figure is said as missing and never filled in, and a long result is cut and says so. No model and no network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { quickActions, type AskContext } from "../cloud/src/ask/context.js";
import { demoWaiting, localRead, resultForPeople, runAskTool, TOOL_RESULT_MAX, type ToolCtx } from "../cloud/src/ask/tools.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-11-08T12:00:00Z");
let c: TestCloud, A: TestTenant, B: TestTenant, own: ToolCtx, other: ToolCtx, demo: ToolCtx;
let seq = 0;
const audit = (t: TestTenant, actor: string, event: string, subject: string | null, payload: Record<string, unknown>) =>
  c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, '2026-11-05T10:00:00Z', ?, ?, ?, ?, ?, ?)", [t.id, ++seq, actor, event, subject, JSON.stringify(payload), "0".repeat(64), "1".repeat(64)]);

beforeAll(async () => {
  c = testCloud();
  A = await c.tenant("ask-a"); B = await c.tenant("ask-b");
  own = { sql: c.env.sql, origin: "https://cloud.test/", now: NOW, tenant: { id: A.id } };
  other = { sql: c.env.sql, origin: "https://cloud.test/", tenant: { id: B.id } };
  demo = { sql: c.env.sql, blobs: c.env.blobs, origin: "https://cloud.test/", now: NOW };
  await audit(A, "treasury", "card.issued", "treasury", { agent: "treasury", last4: "1111", currency: "EUR", limits: "250.00 / 900.00", nickname: "treasury agent: tools" });
  await audit(A, "sourcing", "card.issued", "sourcing", { agent: "sourcing", last4: "2222", currency: "EUR" });
});
afterAll(() => c.close());

describe("arguments are data, checked before any read", () => {
  it("no query, an empty one, a list instead of an object, or a company named: refused, nothing read", async () => {
    for (const [name, input] of [["search_docs", undefined], ["search_docs", { query: "   " }], ["search_docs", [{ query: "approval" }]], ["agents", { company: B.id }], ["security_posture", { tenant: B.id }], ["list_invoices", { tenant_id: B.id }]] as const) {
      const r = await runAskTool(own, name, input, 1);
      expect([r.isError, r.step.ok, r.sources, r.data], `${name} ${JSON.stringify(input)}`).toEqual([true, false, [], undefined]);
      expect(r.text).toMatch(/do not fit|needs a query/);
    }
  });

  it("a search that finds nothing new says so and adds no source", async () => {
    const r = await runAskTool(own, "search_docs", { query: "zzqxv wqjjkx" }, 1);
    expect(r).toMatchObject({ isError: false, sources: [], step: { ok: true } });
    expect(r.text).toMatch(/^No passage of Purser's docs fits/);
    // The passages already given are not given twice.
    const first = await runAskTool(own, "search_docs", { query: "passkey approval" }, 1);
    expect(first.sources.length).toBeGreaterThan(0);
    const seen = new Set(first.sources.map((s) => s.chunk!.id));
    const next = await runAskTool(own, "search_docs", { query: "passkey approval" }, 1, seen);
    expect(next.sources.some((s) => seen.has(s.chunk!.id))).toBe(false);
  });

  it("the public chat has no security posture, a company's chat no run records, and nobody a tool that pays", async () => {
    for (const [ctx, name] of [[demo, "security_posture"], [own, "run_records"], [own, "propose_payment"], [demo, "route_money_out"]] as const) {
      const r = await runAskTool(ctx, name, {}, 1);
      expect(r.isError, name).toBe(true);
      expect(r.text).toContain(`There is no tool ${name}`);
    }
  });
});

describe("a company's own records", () => {
  it("agents: a card's limits as issued, a limit the record does not name as ?, and none of them for another company", async () => {
    const r = await runAskTool(own, "agents", {}, 2);
    expect(r.text).toContain("card limits: EUR 250.00 a purchase, EUR 900.00 a month");
    expect(r.text).toMatch(/card limits: EUR \?? ?a purchase, EUR \? a month/);
    expect(r.sources).toEqual([{ title: "Your company · agents and limits", url: "https://cloud.test/", kind: "data" }]);
    const b = await runAskTool(other, "agents", {}, 2);
    expect(b.isError).toBe(false);
    expect(b.text).not.toContain("card limits");
  });

  it("the security posture is read by an owner only", async () => {
    const no = await runAskTool(own, "security_posture", {}, 1);
    expect([no.isError, no.sources]).toEqual([true, []]);
    expect(no.text).toMatch(/^Only a signed-in owner/);
    const yes = await runAskTool({ ...other, tenant: { id: B.id, owner: true } }, "security_posture", {}, 1);
    expect(yes.isError).toBe(false);
    expect(yes.text).toMatch(/Overall: .*\n- /);
  });

  it("a payment that is not there, or is another company's, is an error, with no source to cite", async () => {
    await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, 'AP-0077', 'Bravo Only BV', 'B-1', '2026-11-30', 'EUR', '10.00', 'ready', ?, '2026-11-01', '2026-11-01', 1, '{}', ?)", [B.id, "a".repeat(64), "b".repeat(64)]);
    for (const name of ["get_invoice", "explain_payment", "payment_audit_trail"]) {
      const r = await runAskTool(own, name, { id: "AP-0077" }, 1);
      expect([r.isError, r.step.ok, r.sources], name).toEqual([true, false, []]);
      expect(JSON.stringify(r)).not.toContain("Bravo Only");
    }
  });

  it("a result longer than its cap is cut, and says the rest was left out", async () => {
    for (let i = 0; i < 40; i++) await audit(A, "treasury", "agent.run", null, { agent: "treasury", task: `t-${i}` });
    for (let i = 0; i < 60; i++) await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'Example', ?, '2026-11-30', 'EUR', '10.00', 'ready', ?, '2026-11-01', '2026-11-01', 1, ?, ?)",
      [A.id, `AP-1${i}`, `N-${i}`, "a".repeat(64), JSON.stringify({ id: `AP-1${i}`, vendor: `Example ${"long name ".repeat(18)}`, invoice_no: `N-${i}`, currency: "EUR", total: "10.00", status: "ready" }), "b".repeat(64)]);
    const r = await runAskTool(own, "list_invoices", { limit: 50 }, 1);
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain("… (the rest left out)");
    expect(r.text.length).toBeLessThan(TOOL_RESULT_MAX + 300);
    expect(r.text.endsWith("</source>")).toBe(true);
  });

  it("a database that fails is a tool error without its reason", async () => {
    const down = { ...c.env.sql, all: () => Promise.reject(new Error("secret-host refused")), first: () => Promise.reject(new Error("secret-host refused")) } as unknown as ToolCtx["sql"];
    const r = await runAskTool({ ...own, sql: down }, "list_invoices", {}, 1);
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).not.toContain("secret-host");
    // The badge then shows no number, never 0.
    expect(await demoWaiting({ sql: down, origin: "", now: NOW })).toBeNull();
  });
});

describe("the demo company, for a visitor", () => {
  it("every result is labelled as made-up data, and the run records carry their links", async () => {
    const agents = await runAskTool(demo, "agents", {}, 1);
    expect(agents.text).toContain("made-up data");
    expect(agents.text).toMatch(/\(decided by /);
    const runs = await runAskTool(demo, "run_records", {}, 1);
    expect(resultForPeople(runs.text)).toMatch(/^Invoice token \(.*\nstages|^Invoice token \(/);
    expect(runs.sources[0]).toMatchObject({ title: "Purser's run records", kind: "data" });
    expect(await demoWaiting(demo)).toEqual(expect.any(Number));
  });
});

describe("a question answered by code: which record it may look up", () => {
  const reads = (x: AskContext) => quickActions(x).map((q) => localRead(q.q, x));
  it("a guest's payment is explained; a person's own payment is never looked up here", () => {
    expect(reads({ kind: "payment", id: "P-0042", demo: true })[0]).toEqual({ tool: "explain_payment", args: { id: "P-0042" } });
    for (const r of reads({ kind: "payment", id: "P-0042" })) expect(JSON.stringify(r)).not.toContain("P-0042");
    expect(reads({ kind: "agents" })[2]).toEqual({ tool: "agents", args: {} });
  });
});
