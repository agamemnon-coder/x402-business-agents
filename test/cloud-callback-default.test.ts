// X-PLAN-062 (10 Dec 2026) through Purser Cloud's own routes and engine factory (cloud/src/engine/node.ts, with
// Purser Cloud's own defaults: secureDefaults): a real company's engine starts with the out-of-band call-back on
// (payee.callback_verify "on", labelled as Purser Cloud's default); a /try visitor's test company, started by POST
// /v1/try/start, with it off, labelled as the demo's. And the id /try gives a company is the shape the engine's defaults
// call a demo company (src/policy/companyDefaults.ts DEMO_TENANT_ID, cloud/src/try/start.ts TRY_PREFIX).
// Test money, the stand-in bank; nothing reaches the network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DB } from "../src/db/open.js";
import { DEMO_TENANT_ID, DEMO_TENANT_PREFIX, isDemoCompany, SYSTEM_DEFAULT_EVENT } from "../src/policy/companyDefaults.js";
import { CALLBACK_KEY } from "../src/policy/fraudDefenseRule.js";
import { isTryTenant, TRY_PREFIX } from "../cloud/src/try/start.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";

const ledgers = new Map<string, DB>();
let c: TestCloud;
const value = (db: DB) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(CALLBACK_KEY) as { value: string } | undefined)?.value ?? null;
const label = (db: DB) => (JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").get(SYSTEM_DEFAULT_EVENT, CALLBACK_KEY) as { payload_json: string }).payload_json) as { label: string }).label;

beforeAll(() => {
  c = testCloud({ engine: true, secureDefaults: true, tryIt: { claude: false }, onLedger: (tenantId, db) => { ledgers.set(tenantId, db); } });
});
afterAll(() => c.close());

describe("the call-back's default through Purser Cloud's engine factory", () => {
  it("a real company's engine starts with it on, labelled as Purser Cloud's secure default", async () => {
    const A = await c.tenant("northwind");
    expect(isDemoCompany(A.id)).toBe(false);
    expect((await c.req("GET", "/v1/engine", { key: A.session })).status).toBe(200);
    const db = ledgers.get(A.id)!;
    expect(value(db)).toBe("on");
    expect(label(db)).toMatch(/Purser Cloud's secure default/);
  });

  it("a /try visitor's test company, started by the demo's own route, starts with it off, labelled as the demo's", async () => {
    const set = await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const st = await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "198.51.100.7" } });
    expect(st.status, JSON.stringify(st.json)).toBe(201);
    const tenant = st.json.tenant as string;
    // The id /try gives is the exact shape the engine's defaults call a demo company.
    expect(tenant).toMatch(DEMO_TENANT_ID);
    expect(isDemoCompany(tenant)).toBe(true);
    const db = ledgers.get(tenant)!;
    expect(value(db)).toBe("off");
    expect(label(db)).toMatch(/hands-on demo's own value/);
  });

  it("the engine's notion of a demo company agrees with /try's own (cloud/src/try/start.ts)", () => {
    expect(DEMO_TENANT_PREFIX).toBe(TRY_PREFIX);
    expect(DEMO_TENANT_ID.source.startsWith(`^${TRY_PREFIX}`)).toBe(true);
    for (const id of ["t_try_0123456789abcdef", "t_try_ffffffffffffffff"]) expect([isDemoCompany(id), isTryTenant(id)]).toEqual([true, true]);
    // Fail closed: an id /try never gives (wrong length, not hex) is a real company for the defaults.
    for (const id of ["t_try_lookalike", "t_try_0123456789abcde", "t_try_0123456789ABCDEF", "t_try_0123456789abcdef0", "t_northwind1"]) expect(isDemoCompany(id), id).toBe(false);
  });
});
