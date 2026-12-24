// The platform owner's phone at a new security alarm (cloud/src/alarmPush.ts, 24 Dec 2026). The refusals first: what a
// stranger can set off is quiet, a standing alarm raised again gives no second push, at most one push per rule per hour,
// and a push never says which company or what was found. No network: the topic is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendAlarmPushes, type AlarmPushEnv } from "../cloud/src/alarmPush.js";
import { recordFinding, recordSecurityEvent, STANDING_REPEAT_MS, type Finding, type SecurityEvent } from "../cloud/src/securityLog.js";
import { newHoneytoken } from "../cloud/src/auth.js";
import { alarmRules, SECURITY_KINDS } from "../src/lib/securityEvents.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const MIN = 60_000, HOUR = 3_600_000, T0 = new Date("2026-12-24T01:00:00Z").getTime();
const at = (ms: number) => new Date(T0 + ms);
let c: TestCloud, A: TestTenant, sent: { url: string; init: RequestInit }[], answer: () => Promise<Response>, env: AlarmPushEnv;

beforeEach(async () => {
  c = testCloud(); A = await c.tenant("hearthside-dairy");
  sent = []; answer = () => Promise.resolve(new Response("{}"));
  env = { sql: c.env.sql, operatorNtfy: { url: "https://ntfy.sh/purser-alarm-test", token: "tk_test" }, outbound: (url, init) => { sent.push({ url, init }); return answer(); } };
  for (const k of ["log", "info", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); c.close(); });

const event = (kind: SecurityEvent["kind"], over: Partial<SecurityEvent> = {}): SecurityEvent => ({ kind, tenant: A.id, actor: "purser", detail: { what: "canary_tripped", agent: "payer" }, ...over });
const record = (e: SecurityEvent, ms: number, rules = alarmRules(undefined)) => recordSecurityEvent(c.env.sql, e, at(ms), rules);
const push = (ms: number) => sendAlarmPushes(env, at(ms));
const logged = () => (["log", "info", "warn", "error"] as const).flatMap((k) => vi.mocked(console[k]).mock.calls.flat().map(String)).join("\n");
const NEW_PASSKEY = { route: "POST /v1/admin/passkey", tenant: null, actor: "platform:owner" };

describe("what gives no push", () => {
  it("anything a stranger can set off, also past its alarm's threshold", async () => {
    const loud = new Set(["tamper.alarm", "honeytoken.used", "integrity.alarm", "admin.action"]);
    for (const kind of SECURITY_KINDS.filter((k) => !loud.has(k))) for (let i = 0; i < 4; i++) await record(event(kind, { route: NEW_PASSKEY.route }), i, alarmRules("auth_failures=2,access_denied=2,rate_limited=2"));
    expect(logged()).toContain("security.alarm");
    await push(MIN);
    expect(sent).toEqual([]);
  });

  it("the admin's ordinary work", async () => {
    for (const route of ["GET /v1/admin/companies", "POST /v1/admin/tenants", "POST /v1/admin/signin", null]) await record(event("admin.action", { route }), 0);
    await push(MIN);
    expect(sent).toEqual([]);
  });

  it("an event that is recorded without an alarm (a test company's planted sample)", async () => {
    await record(event("tamper.alarm"), 0, []);
    await push(MIN);
    expect(sent).toEqual([]);
  });

  it("a standing finding raised again a day later; another finding in the same minute still does", async () => {
    const f = (tenant: string): Finding => ({ tenant, what: "audit_anchor_unsigned", key: { n: 7 }, event: event("integrity.alarm", { tenant }) });
    await recordFinding(c.env.sql, f(A.id), at(0));
    await push(MIN);
    expect(sent).toHaveLength(1);
    expect(await recordFinding(c.env.sql, f(A.id), at(STANDING_REPEAT_MS))).toEqual({ raised: true, standing: true });
    await push(STANDING_REPEAT_MS + 1_000);
    expect(sent).toHaveLength(1);
    // The daily repeat came first in this window: the new one is not hidden behind it.
    await recordFinding(c.env.sql, f("t_another01"), at(STANDING_REPEAT_MS + 2_000));
    await push(STANDING_REPEAT_MS + 3_000);
    expect(sent).toHaveLength(2);
  });

  it("a second alarm of the same rule within the hour; it is told once the hour is over, not lost", async () => {
    await record(event("tamper.alarm"), 0);
    await push(1_000);
    for (const m of [5, 20, 40]) { await record(event("tamper.alarm", { detail: { what: `again_${m}` } }), m * MIN); await push(m * MIN + 1_000); }
    expect(sent).toHaveLength(1);
    await push(59 * MIN);
    expect(sent).toHaveLength(1);
    await push(HOUR + 2_000);
    expect(sent).toHaveLength(2);
    await push(3 * HOUR);
    expect(sent).toHaveLength(2);
  });

  it("two runs at the same moment send one", async () => {
    await record(event("integrity.alarm"), 0);
    await Promise.all([push(1_000), push(1_000), push(1_000)]);
    expect(sent).toHaveLength(1);
  });

  it("no topic, or one that is not a public https address: nothing is called, and the log says no push was sent", async () => {
    for (const operatorNtfy of [undefined, { url: "http://169.254.169.254/latest" }]) {
      await record(event("honeytoken.used"), 0);
      expect(await sendAlarmPushes({ ...env, operatorNtfy }, at(1_000))).toEqual({ sent: 0 });
      expect(logged()).toMatch(/alarm_push_off.*no push was sent/);
      vi.mocked(console.error).mockClear();
    }
    expect(sent).toEqual([]);
  });
});

describe("what does", () => {
  it("tampering, a honeytoken, an integrity alarm and a change to who is an admin: one each, on the owner's topic", async () => {
    await record(event("tamper.alarm"), 0);
    await record(event("honeytoken.used"), 0);
    await record(event("integrity.alarm"), 0);
    await record(event("admin.action", NEW_PASSKEY), 0);
    expect(await push(1_000)).toEqual({ sent: 4 });
    expect(new Set(sent.map((s) => s.url))).toEqual(new Set(["https://ntfy.sh/purser-alarm-test"]));
    expect(new Set(sent.map((s) => s.init.body)).size).toBe(4);
    for (const s of sent) expect(s.init).toMatchObject({ method: "POST", redirect: "manual", headers: { priority: "urgent", authorization: "Bearer tk_test" } });
  });

  it("says the rule and where to look: no company, no id, no detail, no address", async () => {
    await record(event("tamper.alarm", { ip: "203.0.113.77", detail: { what: "canary_tripped", supplier: "Stockline", amount: "890.00" } }), 0);
    await push(1_000);
    expect(JSON.stringify(sent[0])).not.toMatch(new RegExp(`hearthside|${A.id}|canary|Stockline|890|203\\.0|payer`));
    expect(sent[0]!.init.body).toBe("Something signed was changed. Read the security log.");
  });

  it("one the topic did not take is not counted as sent, and is tried again on the next run", async () => {
    await record(event("integrity.alarm"), 0);
    for (const bad of [() => Promise.resolve(new Response("no", { status: 503 })), () => Promise.reject(new Error("away"))]) { answer = bad; expect(await push(MIN)).toEqual({ sent: 0 }); }
    expect(logged()).toContain("alarm_push_failed");
    answer = () => Promise.resolve(new Response("{}"));
    expect(await push(5 * MIN)).toEqual({ sent: 1 });
    expect(await push(10 * MIN)).toEqual({ sent: 0 });
  });

  it("follows the owner's own thresholds", async () => {
    const rules = alarmRules("integrity=3");
    for (let i = 0; i < 2; i++) await record(event("integrity.alarm"), i, rules);
    await push(1_000);
    expect(sent).toEqual([]);
    await record(event("integrity.alarm"), 3, rules);
    await push(1_000);
    expect(sent).toHaveLength(1);
  });

  it("goes out with the request that raised it, and a push that fails never changes the answer", async () => {
    Object.assign(c.env, { operatorNtfy: env.operatorNtfy, outbound: env.outbound });
    expect((await c.req("GET", "/v1/invoices", { key: newHoneytoken() })).status).toBe(401);
    expect(sent.map((s) => s.init.body)).toEqual([expect.stringMatching(/planted key/)]);
    answer = () => Promise.reject(new Error("away"));
    expect((await c.req("GET", "/v1/invoices", { key: newHoneytoken() })).status).toBe(401);
    expect((await c.req("GET", "/v1/admin/security-log", { key: ADMIN_TOKEN })).status).toBe(200);
  });
});
