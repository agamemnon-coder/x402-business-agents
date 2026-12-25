// A laptop's reading key (cloud/src/auth.ts DEVICE_READ_PREFIX, X-591-119): what a Purser OS laptop's desk reads the
// money agents' decisions with. Breaks if the key reaches any route but POST /mcp and the pilot's progress, if a tool
// that proposes is given to it, if anyone but a signed-in owner with a fresh passkey assertion makes one, if a lost
// report leaves it working or a lost laptop gets a new one, or if it reads another company. Refusals first.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEVICE_READ_PREFIX, DEVICE_READ_ROUTES } from "../cloud/src/auth.js";
import { ROUTES } from "../cloud/src/app.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES, STEP_UP_ROUTES } from "../cloud/src/stepUp.js";
import { lostChallengeOf, type LostReport } from "../src/notary/revocation.js";
import { cloudReader } from "../appliance/workstation/src/cloudRead.js";
import { exactTerms } from "../appliance/workstation/src/exactTerms.js";
import { addPerson, cloudAssertion, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const LAPTOP = "purser-thinkpad", ROUTE = "/v1/security/device-read-keys";
let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud({ engine: true }); c.clock.now = new Date("2026-12-04T12:00:00Z"); A = await c.tenant("alpha"); B = await c.tenant("bravo"); });
afterEach(() => c.close());

async function readKey(t: TestTenant, device = LAPTOP): Promise<{ id: string; key: string }> {
  const r = await c.req("POST", ROUTE, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { device, name: `${device} desk` } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { id: r.json.id as string, key: r.json.api_key as string };
}
const mcp = (key: string, method: string, params: object = {}, path = "/mcp") => c.req("POST", path, { key, headers: { accept: "application/json" }, body: { jsonrpc: "2.0", id: 1, method, params } });
const http = async (r: { url: string; headers: Record<string, string>; body?: string }) => { const x = await mcp(r.headers.authorization!.slice(7), (JSON.parse(r.body!) as { method: string }).method, (JSON.parse(r.body!) as { params: object }).params); return { status: x.status, body: JSON.stringify(x.json) }; };
const desk = (key: string) => cloudReader({ http, host: () => "cloud.example", token: () => key, health: { note: () => undefined, usable: () => true }, now: Date.now });

describe("making a laptop's reading key", () => {
  it("is refused to a key, to another role, without a fresh assertion; never another scope, a longer life or a purpose of one's own", async () => {
    expect((await c.req("POST", ROUTE, { key: A.key, body: { device: LAPTOP, name: "x" } })).status).toBe(403);
    const cfo = await addPerson(c, "alpha", A.session, "cfo");
    expect((await c.req("POST", ROUTE, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: { device: LAPTOP, name: "x" } })).status).toBe(403);
    expect((await c.req("POST", ROUTE, { key: A.session, body: { device: LAPTOP, name: "x" } })).status).toBe(403);
    expect(ASSERTION_ROUTES.has(`POST ${ROUTE}`) && SESSION_ONLY_ROUTES.has(`POST ${ROUTE}`) && STEP_UP_ROUTES.has(`POST ${ROUTE}`)).toBe(true);
    const up = await stepUpHeaders(c, A.session, A.ownerPasskey);
    for (const extra of [{ expires_in_days: 91 }, { scopes: ["admin"] }, { device: "Not_A_Device" }]) expect((await c.req("POST", ROUTE, { key: A.session, headers: up, body: { device: LAPTOP, name: "x", ...extra } })).status).toBe(400);
    expect((await c.req("POST", "/v1/keys", { key: A.key, body: { name: "x", scopes: ["read"], purpose: `${DEVICE_READ_PREFIX}${LAPTOP}` } })).status).toBe(400);
    expect((await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE purpose LIKE 'device-read:%'"))[0]!.n).toBe(0);
  });
  it("an owner makes one: read scope, at most 90 days, every owner told, its secret nowhere", async () => {
    const k = await readKey(A);
    const row = await c.env.sql.first<{ scopes: string; purpose: string; tenant_id: string; expires_at: string }>("SELECT scopes, purpose, tenant_id, expires_at FROM api_keys WHERE id = ?", [k.id]);
    expect(row).toMatchObject({ scopes: "read", purpose: `device-read:${LAPTOP}`, tenant_id: A.id });
    expect(Date.parse(row!.expires_at) - c.clock.now.getTime()).toBeLessThanOrEqual(90 * 86_400_000);
    const ev = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'security.device_read_key_made'", [A.id]);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.detail_json).not.toContain(k.key.slice(-20));
  });
});

describe("what it can do: read, and never approve", () => {
  it("the laptop's own reader takes it: only reading tools, and the agents' decisions", async () => {
    const k = await readKey(A);
    const tools = ((await mcp(k.key, "tools/list")).json as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } }).result.tools;
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["agent_decisions", "pending_approvals"]));
    expect(tools.filter((t) => !t.annotations.readOnlyHint)).toEqual([]);
    expect(await desk(k.key).decisions()).toMatchObject({ stale: false, items: expect.any(Array) });
  });
  it("a tool that proposes is not there for it; the laptop refuses a token that has one", async () => {
    const k = await readKey(A);
    const no = await mcp(k.key, "tools/call", { name: "propose_invoice_payment", arguments: { invoice_id: "AP-0001" } });
    expect(JSON.stringify(no.json)).toMatch(/this token reads only/);
    const wide = (await c.req("POST", "/v1/claude/connectors", { key: A.session, body: { name: "proposes", propose: true } })).json.token as string;
    expect(await desk(wide).decisions()).toMatchObject({ stale: true, items: [], line: expect.stringMatching(/can do more than read/) });
  });
  it("reads a payment request's exact terms, and nothing about signing them", { timeout: 60_000 }, async () => {
    const k = await readKey(A);
    expect((await c.req("GET", "/v1/engine/proposals/P-9999/terms", { key: k.key })).status).toBe(404);
    expect((await c.req("GET", "/v1/engine/proposals/P-9999", { key: k.key })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/proposals/P-9999/approve", { key: k.key, body: {} })).status).toBe(403);
  });
  it("reads the exact terms of its own company's payment, which add up on the laptop, and never another company's", { timeout: 60_000 }, async () => {
    const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
    const paid = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session });
    const filed = (paid.json.proposal as { id: string }).id, mine = await readKey(A), other = await readKey(B);
    const r = await c.req("GET", `/v1/engine/proposals/${filed}/terms`, { key: mine.key });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(exactTerms(r.json, filed)).toMatchObject({ ok: true, proposal_id: filed, terms_sha256: r.json.terms_sha256 });
    expect((await c.req("GET", `/v1/engine/proposals/${filed}/terms`, { key: other.key })).status).toBe(404);
  });
  it("is refused every other route: approving, paying, keys, the books' API, the other MCP servers", async () => {
    const k = await readKey(A), tried: string[] = [];
    for (const r of ROUTES.filter((x) => !DEVICE_READ_ROUTES.has(`${x.method} ${x.path}`) && x.need !== "public" && x.need !== "platform")) {
      const res = await c.req(r.method as "GET", r.path.replace(/\{[a-z]+\}/g, "x1"), { key: k.key, ...(r.method === "GET" || r.method === "DELETE" ? {} : { body: {} }) });
      if (res.status === 404 && res.json.error === "no such route") continue;
      tried.push(`${r.method} ${r.path}`);
      expect({ route: `${r.method} ${r.path}`, status: res.status }).toEqual({ route: `${r.method} ${r.path}`, status: 403 });
    }
    expect(tried).toEqual(expect.arrayContaining(["POST /mcp/headless", "POST /mcp/airwallex", "POST /v1/keys", "GET /v1/invoices", "POST /v1/engine/proposals/{id}/approve", `POST ${ROUTE}`]));
  });
  it("reads its own company only, and ends with a lost report, which also refuses the laptop a new one", { timeout: 60_000 }, async () => {
    const k = await readKey(A), kb = await readKey(B);
    expect((await c.env.sql.first<{ tenant_id: string }>("SELECT tenant_id FROM api_keys WHERE id = ?", [kb.id]))!.tenant_id).toBe(B.id);
    expect(JSON.stringify((await mcp(k.key, "tools/call", { name: "company_overview", arguments: {} })).json)).not.toMatch(/bravo/i);
    const report: LostReport = { schema: "purser/device-lost/v1", company: A.id, device: LAPTOP, reported_at: c.clock.now.toISOString(), revoke: { notary_key_ids: [], vault_key_ids: ["cd".repeat(8)] }, wipe: true } as LostReport;
    const ch = await c.req("POST", "/v1/security/devices/lost/challenge", { key: A.session, body: { report } });
    const done = await c.req("POST", "/v1/security/devices/lost", { key: A.session, body: { challenge_id: ch.json.challenge_id, report, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, lostChallengeOf(ch.json.report_sha256 as string, ch.json.nonce as string)) } });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect((await mcp(k.key, "tools/list")).status).toBe(401);
    expect(await desk(k.key).decisions()).toMatchObject({ stale: true, items: [], line: expect.stringMatching(/refused this laptop's key/) });
    expect((await mcp(kb.key, "tools/list")).status).toBe(200);
    expect((await c.req("POST", ROUTE, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { device: LAPTOP, name: "again" } })).status).toBe(409);
  });
  it("a lost report that lands while the key is being made still ends it: no live key is left for that laptop", async () => {
    const up = await stepUpHeaders(c, A.session, A.ownerPasskey), { sql } = c.env, batch = sql.batch.bind(sql);
    let landed = 0;
    // The report is recorded between the route's own look and the key's insert.
    sql.batch = async (q) => { if (!landed && q.some((x) => /INSERT INTO api_keys/i.test(x.sql))) { landed++; await sql.run("INSERT INTO device_revocations (tenant_id, key_id, kind, device, revoked_at, report_sha256, by_user) VALUES (?, ?, 'device', ?, ?, 'x', 'u')", [A.id, `device:${LAPTOP}`, LAPTOP, c.clock.now.toISOString()]); } return batch(q); };
    const r = await c.req("POST", ROUTE, { key: A.session, headers: up, body: { device: LAPTOP, name: "desk" } });
    expect(landed).toBe(1);
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.api_key).toBeUndefined();
    expect(await sql.all("SELECT id FROM api_keys WHERE purpose = ? AND revoked_at IS NULL", [`${DEVICE_READ_PREFIX}${LAPTOP}`])).toEqual([]);
  });
});
