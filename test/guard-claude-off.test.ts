// Sentinel Guard's triage follows the company's own say over Claude (24 Dec 2026; cloud/src/guard.ts, cloud/src/pilotReads.ts
// companyClaudeOff): turned off, or not readable, nothing of its findings goes to a model and code's own actions still run.
// The refusals first. Claude is a stand-in that counts its calls: none leaves the process.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AskModel } from "../cloud/src/ask/model.js";
import { activeRestrictions, guardCron } from "../cloud/src/guard.js";
import type { Sql } from "../cloud/src/store.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, P: TestTenant, O: TestTenant, seq = 0;
const sent: string[] = [];
const askModel = ((r: { messages: { content: string }[] }) => { sent.push(r.messages[0]!.content); return { text: (async function* () { /* no words */ })(), done: async () => ({ content: [] }) }; }) as unknown as AskModel;
const pass = (sql: Sql = c.env.sql) => guardCron({ sql, askModel }, c.clock.now);
async function row(tenant: string, event: string, subject: string, payload: object, minutesAgo: number) {
  seq++;
  await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'awx-executor', ?, ?, ?, ?, ?)",
    [tenant, seq, new Date(c.clock.now.getTime() - minutesAgo * 60_000).toISOString(), event, subject, JSON.stringify(payload), "0".repeat(64), String(seq).padStart(64, "0")]);
}
/** A supplier's bank details changed, and a payment to it right after: a critical finding of code's. */
async function finding(tenant: string) {
  await row(tenant, "payee.change_requested", "chg-1", { vendor: "Bergtex GmbH" }, 50);
  await row(tenant, "payee.changed", "chg-1", { vendor: "Bergtex GmbH" }, 40);
  await row(tenant, "proposal.created", "P-SWAP", { vendor: "Bergtex GmbH", proposal_id: "P-SWAP", agent: "treasury" }, 30);
}
const choose = async (claude: "on" | "off") => (await c.req("POST", "/v1/pilot/program/claude", { key: P.session, body: { claude } })).status;

beforeEach(async () => { sent.length = 0; c = testCloud(); P = await c.tenant("guard-pilot", { pilot: true }); O = await c.tenant("guard-other", { pilot: true }); });
afterEach(() => c.close());

describe("a company that turned Claude off", () => {
  it("has no finding sent to Claude, and code's own actions still run; another company's choice is its own", async () => {
    await finding(P.id);
    expect(await choose("off")).toBe(200);
    const r = await pass();
    expect(sent).toEqual([]);
    expect(r.report.tenants.map((t) => [t.tenant, t.findings.length > 0, t.triage.source])).toEqual([[P.id, true, "none"]]);
    expect((await activeRestrictions(c.env.sql, P.id)).map((x) => x.action).sort()).toContain("hold_payment");
    await finding(O.id);
    await pass();
    expect(sent.length).toBe(1);
    expect(sent[0]).toContain(O.id);
    expect(sent[0]).not.toContain(P.id);
  });

  it("nor when the choice cannot be read", async () => {
    await finding(P.id);
    const broken: Sql = Object.assign(Object.create(c.env.sql) as Sql, { first: async (q: string, p?: never) => { if (q.includes("company_claude")) throw new Error("D1 is not there"); return c.env.sql.first(q, p); } });
    const r = await pass(broken);
    expect(sent).toEqual([]);
    expect(r.report.tenants[0]!.findings.length).toBeGreaterThan(0);
  });

  it("the Security page says that Claude does not sort them for this company", async () => {
    c.env.guard = { triage: true };
    const seen = async () => (await c.req("GET", "/v1/security/guard", { key: P.session, headers: await stepUpHeaders(c, P.session, P.ownerPasskey) })).json.triage;
    expect(await seen()).toBe("on");
    expect(await choose("off")).toBe(200);
    expect(await seen()).toBe("off");
  });
});

it("with Claude on the findings are sorted by it once; after off and on again, once more only when they changed", async () => {
  await finding(P.id);
  await pass();
  expect(sent.length).toBe(1);
  expect(sent[0]).toContain("bergtex-gmbh");
  expect(await choose("off")).toBe(200);
  await finding(P.id);
  await pass();
  expect(sent.length).toBe(1);
  expect(await choose("on")).toBe(200);
  c.clock.now = new Date(c.clock.now.getTime() + 60_000);
  await pass();
  expect(sent.length).toBe(2);
});
