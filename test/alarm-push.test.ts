// The platform owner's phone at a new security alarm (cloud/src/alarmPush.ts, 24 Dec 2026). The refusals first: what a
// stranger can set off is quiet, a standing alarm raised again gives no second push, at most one push per rule per hour,
// and a push never says which company or what was found. No network: the topic is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendAlarmPushes, type AlarmPushEnv } from "../cloud/src/alarmPush.js";
import { recordFinding, readSecurityLog, recordSecurityEvent, securityAlarms, STANDING_REPEAT_MS, type Finding, type SecurityEvent } from "../cloud/src/securityLog.js";
import { makeSecurityCheckpoint, runSecurityCheckpoints } from "../cloud/src/securityCheckpoints.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { guardCron } from "../cloud/src/guard.js";
import { CANARY_TENANT } from "../src/guard/canary.js";
import { revocationMirroring } from "../cloud/src/keylog/revocations.js";
import { newHoneytoken } from "../cloud/src/auth.js";
import { alarmRules, SECURITY_KINDS } from "../src/lib/securityEvents.js";
import { auditRequest } from "../cloud/src/securityAudit.js";
import { topicsOf, type Bindings } from "../cloud/src/worker.js";
import { addTarget, noChannelYet, removeTarget } from "../cloud/src/alerts.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const MIN = 60_000, HOUR = 3_600_000, T0 = new Date("2026-12-24T01:00:00Z").getTime();
const at = (ms: number) => new Date(T0 + ms);
let c: TestCloud, A: TestTenant, sent: { url: string; init: RequestInit }[], again: { url: string; init: RequestInit }[], answer: () => Promise<Response>, env: AlarmPushEnv;

beforeEach(async () => {
  c = testCloud(); A = await c.tenant("hearthside-dairy");
  // `sent`: an alarm's own push. `again`: one that comes back because nobody saw it (P20-031, the last part of this file).
  sent = []; again = []; answer = () => Promise.resolve(new Response("{}"));
  env = { sql: c.env.sql, operatorNtfy: { url: "https://ntfy.sh/purser-alarm-test", token: "tk_test" }, outbound: (url, init) => { ((init.headers as Record<string, string>).title?.endsWith("not seen yet") ? again : sent).push({ url, init }); return answer(); } };
  for (const k of ["log", "info", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation(() => undefined);
});
afterEach(() => { useCloudPqSecret(null); vi.restoreAllMocks(); c.close(); });

const event = (kind: SecurityEvent["kind"], over: Partial<SecurityEvent> = {}): SecurityEvent => ({ kind, tenant: A.id, actor: "purser", detail: { what: "canary_tripped", agent: "payer" }, ...over });
const record = (e: SecurityEvent, ms: number, rules = alarmRules(undefined)) => recordSecurityEvent(c.env.sql, e, at(ms), rules);
const push = (ms: number) => sendAlarmPushes(env, at(ms));
const logged = () => (["log", "info", "warn", "error"] as const).flatMap((k) => vi.mocked(console[k]).mock.calls.flat().map(String)).join("\n");
const CHANGED = { detail: { what: "security_checkpoint_refused", agent: "payer" } };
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
    await record(event("tamper.alarm", CHANGED), 0, []);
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
    await record(event("tamper.alarm", CHANGED), 0);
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

  it("a finding that came back after a week without it is a new alarm", async () => {
    const f: Finding = { tenant: A.id, what: "sealing_key_mismatch", key: { n: 1 }, event: event("integrity.alarm") };
    await recordFinding(c.env.sql, f, at(0));
    await push(1_000);
    expect(await recordFinding(c.env.sql, f, at(8 * STANDING_REPEAT_MS))).toEqual({ raised: true, standing: false });
    await push(8 * STANDING_REPEAT_MS + 1_000);
    expect(sent).toHaveLength(2);
  });

  it("a canary in an invoice somebody mailed: anyone can send one, and it is not in the words of tampering", async () => {
    await record(event("tamper.alarm"), 0);
    await push(1_000);
    expect(sent).toEqual([]);
    expect(logged()).toContain("security.alarm");
  });

  it("a honeytoken while the owner listed none: the log says the list is missing", async () => {
    Object.assign(c.env, { operatorNtfy: env.operatorNtfy, outbound: env.outbound });
    expect((await c.req("GET", "/v1/invoices", { key: newHoneytoken() })).status).toBe(401);
    await push(MIN);
    expect(sent).toEqual([]);
    expect(logged()).toMatch(/alarm_push_off.*PLANTED_HONEYTOKENS/);
    expect(logged()).toContain("security.alarm");
  });

  it("a changed record that every daily run finds again: one push, not one a day", async () => {
    useCloudPqSecret(Buffer.alloc(32, 7).toString("base64url"));
    await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_x', ?, 'test.event', 'purser', '{}')", [A.id, at(0).toISOString()]);
    await makeSecurityCheckpoint(c.env.sql, A.id, at(1), { force: true });
    await c.env.sql.run("UPDATE security_events SET actor = 'somebody' WHERE tenant_id = ?", [A.id]);
    for (let d = 1; d < 6; d++) { await runSecurityCheckpoints(c.env.sql, at(d * STANDING_REPEAT_MS)); await push(d * STANDING_REPEAT_MS + 1_000); }
    expect(sent).toHaveLength(1);
  });

  it("a guard that keeps missing its canary: one push; one that saw it again and then misses it is a new alarm", async () => {
    const day = async (d: number, detected: 0 | 1) => {
      await c.env.sql.run("INSERT INTO guard_canaries (tenant_id, at, detected, note) VALUES (?, ?, ?, '')", [CANARY_TENANT, at(d * STANDING_REPEAT_MS).toISOString(), detected]);
      await guardCron(c.env, at(d * STANDING_REPEAT_MS + 1_000));
      await push(d * STANDING_REPEAT_MS + 2_000);
      return sent.length;
    };
    await guardCron(c.env, at(-STANDING_REPEAT_MS));
    expect([await day(1, 1), await day(2, 0), await day(3, 0), await day(4, 1), await day(5, 0)]).toEqual([0, 1, 1, 1, 2]);
  });

  it("each failure to keep a person's stop or a revoked key is an alarm of its own, also with the same words as the last", async () => {
    const api = revocationMirroring({ act: () => Promise.resolve(1) }, { db: () => new Proxy({}, { get: () => { throw new Error("away"); } }) as never, sql: c.env.sql, tenantId: A.id, known: () => new Set(), held: () => null });
    for (let i = 0; i < 2; i++) await expect(api.act()).rejects.toThrow(/reported as failed/);
    expect(await c.env.sql.all("SELECT 1 FROM security_log WHERE kind = 'integrity.alarm'")).toHaveLength(2);
  });

  it("'never chose a channel' is a sandbox company's, or a first day's; a channel that was removed, went with its person or lost its row was a protection", async () => {
    const S = await c.tenant("sandbox-dairy", { sandbox: true }), sql = c.env.sql, later = at(400 * 24 * HOUR), never = (t: TestTenant, now = later) => noChannelYet(sql, t.id, now);
    await sql.run("UPDATE tenants SET created_at = ?", [at(0).toISOString()]);
    expect([await never(S), await never(A, at(23 * HOUR)), await never(A, at(25 * HOUR))]).toEqual([true, true, false]);
    // Added, and still there: waiting its day before it is used. Then lost without a removal on record, as an erased person's was.
    const add = (t: TestTenant, target: string) => addTarget(sql, t.id, { channel: "email", target }, t.owner, at(HOUR), 24);
    const one = await add(S, "cfo@example.com"); expect(await never(S)).toBe(true);
    await sql.run("DELETE FROM alert_targets WHERE tenant_id = ? AND id = ?", [S.id, one.id]); expect(await never(S)).toBe(false);
    // Another one beside it does not make up for the one that is gone.
    await add(S, "ap@example.com"); expect(await never(S)).toBe(false);
    const T = await c.tenant("sandbox-bakery", { sandbox: true }), two = await add(T, "cfo@example.com"); await removeTarget(sql, T.id, two.id, T.owner, at(2 * HOUR)); expect(await never(T)).toBe(false);
    // What cannot be read is not taken for "never chose".
    expect(await noChannelYet({ ...sql, first: () => Promise.reject(new Error("down")), all: () => Promise.reject(new Error("down")) } as never, S.id, later)).toBe(false);
  });

  it("what every new company does once: its first checkpoints, and a payment before it chose who hears of it; the same later is loud", async () => {
    const first = event("integrity.alarm", { detail: { what: "audit_checkpoint_reset", reason: "first_use", stored: 0 } });
    await c.env.sql.run("UPDATE tenants SET created_at = ? WHERE id = ?", [at(0).toISOString(), A.id]);
    await record(first, MIN);
    await record(event("integrity.alarm", { detail: { what: "confirmation_undelivered", no_channel_yet: "yes" } }), MIN);
    await push(2 * MIN);
    expect(sent).toEqual([]);
    // Nor does /v1/health say for a day that security is not ok; both rows are in the log all the same, and the next alarm counts.
    expect(await securityAlarms(c.env.sql, at(2 * MIN))).toEqual({ last_24h: 0, rules: {} });
    expect((await readSecurityLog(c.env.sql, { kind: "integrity.alarm" }, at(2 * MIN))).items).toHaveLength(2);
    for (const [i, e] of [{ ...first, detail: { ...first.detail, reason: "owner_reset" } }, { ...first, detail: { ...first.detail, stored: 3 } }, { ...first, tenant: "t_unknown01" }, event("integrity.alarm", { detail: { what: "confirmation_undelivered" } })].entries()) {
      await record(e, (2 * i + 1) * HOUR);
      await push((2 * i + 1) * HOUR + 1_000);
      expect(sent, JSON.stringify(e.detail)).toHaveLength(i + 1);
      expect((await securityAlarms(c.env.sql, at((2 * i + 1) * HOUR + 1_000))).rules.integrity, JSON.stringify(e.detail)).toBe(i + 1);
    }
    await record(first, 25 * HOUR);
    await push(25 * HOUR + 1_000);
    expect(sent).toHaveLength(5);
  });

  it("a key that is not on the list of planted ones", async () => {
    const planted = newHoneytoken(), ids = `kHONEYaaaaaaa, ${planted.slice(4, 17)}`;
    Object.assign(c.env, { operatorNtfy: env.operatorNtfy, outbound: env.outbound, plantedTokens: ids });
    expect((await c.req("GET", "/v1/invoices", { key: newHoneytoken() })).status).toBe(401);
    expect(sent).toEqual([]);
    expect((await c.req("GET", "/v1/invoices", { key: planted })).status).toBe(401);
    expect(sent).toHaveLength(1);
  });

  it("two runs at the same moment send one", async () => {
    await record(event("integrity.alarm"), 0);
    await Promise.all([push(1_000), push(1_000), push(1_000)]);
    expect(sent).toHaveLength(1);
  });

  it("no topic, or one that is not a public https address: nothing is called, the log says no push was sent (once an hour), and it goes out once there is one", async () => {
    await record(event("honeytoken.used"), 0);
    for (const [h, operatorNtfy] of [undefined, { url: "http://169.254.169.254/latest" }].entries()) {
      expect(await sendAlarmPushes({ ...env, operatorNtfy }, at(h * HOUR + 1_000))).toEqual({ sent: 0 });
      expect(logged()).toMatch(/alarm_push_off.*no push was sent/);
      vi.mocked(console.error).mockClear();
      await sendAlarmPushes({ ...env, operatorNtfy }, at(h * HOUR + 5 * MIN));
      expect(logged()).not.toContain("alarm_push_off");
    }
    expect(sent).toEqual([]);
    expect(await push(2 * HOUR + 2_000)).toEqual({ sent: 1 });
  });
});

describe("what does", () => {
  it("tampering, a honeytoken, an integrity alarm and a change to who is an admin: one each, on the owner's topic", async () => {
    await record(event("tamper.alarm", CHANGED), 0);
    await record(event("honeytoken.used"), 0);
    await record(event("integrity.alarm"), 0);
    await record(event("admin.action", NEW_PASSKEY), 0);
    expect(await push(1_000)).toEqual({ sent: 4 });
    expect(new Set(sent.map((s) => s.url))).toEqual(new Set(["https://ntfy.sh/purser-alarm-test"]));
    expect(new Set(sent.map((s) => s.init.body)).size).toBe(4);
    for (const s of sent) expect(s.init).toMatchObject({ method: "POST", redirect: "manual", headers: { priority: "urgent", authorization: "Bearer tk_test" } });
  });

  it("says the rule and where to look: no company, no id, no detail, no address", async () => {
    await record(event("tamper.alarm", { ip: "203.0.113.77", detail: { what: "security_checkpoint_refused", supplier: "Stockline", amount: "890.00" } }), 0);
    await push(1_000);
    expect(JSON.stringify(sent[0])).not.toMatch(new RegExp(`hearthside|${A.id}|checkpoint|Stockline|890|203\\.0|payer`));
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

  it("a run that stopped in the middle of sending, or could not write that it failed, loses nothing", async () => {
    await record(event("integrity.alarm"), 0);
    answer = () => new Promise(() => undefined);
    void push(1_000);
    await vi.waitFor(() => { expect(sent).toHaveLength(1); });
    answer = () => Promise.resolve(new Response("{}"));
    expect(await push(5 * MIN)).toEqual({ sent: 1 });
    await record(event("tamper.alarm", CHANGED), 0);
    answer = () => Promise.resolve(new Response("no", { status: 503 }));
    let writes = 0;
    const sql = { ...c.env.sql, all: c.env.sql.all.bind(c.env.sql), run: (q: string, p?: never) => (/^UPDATE alarm_pushes/.test(q) && ++writes > 1 ? Promise.reject(new Error("away")) : c.env.sql.run(q, p)) } as typeof c.env.sql;
    await sendAlarmPushes({ ...env, sql }, at(6 * MIN));
    answer = () => Promise.resolve(new Response("{}"));
    expect(await push(10 * MIN)).toEqual({ sent: 1 });
  });

  it("an alarm that comes while a push is on its way is told by the next one", async () => {
    await record(event("integrity.alarm"), 0);
    answer = async () => { await record(event("integrity.alarm", { detail: { what: "another" } }), 1_500); return new Response("{}"); };
    await push(1_000);
    expect(await push(2 * HOUR)).toEqual({ sent: 1 });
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
    const planted = newHoneytoken();
    Object.assign(c.env, { operatorNtfy: env.operatorNtfy, outbound: env.outbound, plantedTokens: planted.slice(4, 17) });
    expect((await c.req("GET", "/v1/invoices", { key: planted })).status).toBe(401);
    expect(sent.map((s) => s.init.body)).toEqual([expect.stringMatching(/planted key/)]);
    answer = () => Promise.reject(new Error("away"));
    expect((await c.req("GET", "/v1/invoices", { key: newHoneytoken() })).status).toBe(401);
    expect((await c.req("GET", "/v1/admin/security-log", { key: ADMIN_TOKEN })).status).toBe(200);
  });
});

describe("an alarm nobody has seen comes back (P20-031)", () => {
  const PASSKEY = { route: "POST /v1/admin/step-up", tenant: null, actor: "platform:owner" }, LAST = 3;
  const minutes = async (from: number, to: number) => { for (let m = from; m <= to; m += 5) await push(m * MIN); };
  const watch = () => c.env.sql.all<{ rule: string; again: number; seen_at: string | null; seen_by: string | null }>("SELECT rule, again, seen_at, seen_by FROM alarm_watch ORDER BY since, rule");

  it("forgotten: every half hour, a fixed number of times, then silence; the words are fixed and name nothing", async () => {
    await record(event("tamper.alarm", CHANGED), 0);
    await push(0);
    await minutes(5, 25);
    expect(again).toEqual([]);
    await minutes(30, 6 * 60);
    expect([sent.length, again.length]).toEqual([1, LAST]);
    expect(new Set(again.map((a) => a.init.body)).size).toBe(1);
    expect(again[0]!.init.body).toBe("Something signed was changed. Read the security log. Nobody has said they have seen this. Sign in to Purser's console with your admin passkey, and it stops.");
    expect(JSON.stringify(again)).not.toMatch(new RegExp(`hearthside|${A.id}|checkpoint|payer`));
  });

  it("seen: a named admin's passkey stops it, and how long it took and who is kept", async () => {
    await record(event("integrity.alarm"), 0);
    await push(0);
    await push(30 * MIN);
    await record(event("admin.action", PASSKEY), 40 * MIN);
    await minutes(45, 4 * 60);
    expect(again).toHaveLength(1);
    expect(await watch()).toEqual([{ rule: "integrity", again: 1, seen_at: at(40 * MIN).toISOString(), seen_by: "owner" }]);
    expect(logged()).toMatch(/alarm_seen.*"after_minutes":40/);
    // The next one is a new alarm, and a new watch.
    await record(event("integrity.alarm"), 5 * HOUR);
    await minutes(5 * 60, 5 * 60 + 30);
    expect([sent.length, again.length]).toEqual([2, 2]);
  });

  it("not stopped by an admin's other work, an admin without a name, a company's sign-in or a failed one", async () => {
    await record(event("tamper.alarm", CHANGED), 0);
    await push(0);
    for (const e of [event("admin.action", { ...PASSKEY, route: "GET /v1/admin/security-log" }), event("admin.action", { ...PASSKEY, actor: "platform" }), event("admin.action", { ...PASSKEY, actor: null }), event("passkey.success", { route: "POST /v1/admin/step-up", actor: "platform:owner" }), event("admin.auth_failure", PASSKEY)]) await record(e, 10 * MIN);
    await minutes(15, 30);
    expect(again).toHaveLength(1);
    expect((await watch())[0]!.seen_at).toBeNull();
  });

  it("a change to who is an admin comes back once whoever signs in: the one who made it cannot quiet it", async () => {
    await record(event("admin.action", NEW_PASSKEY), 0);
    await push(0);
    await record(event("admin.action", PASSKEY), 5 * MIN);
    await minutes(10, 5 * 60);
    expect(again).toHaveLength(1);
    expect(again[0]!.init.body).toContain("whoever signs in");
  });

  it("the same alarm twice is one watch; two runs at the same moment tell once", async () => {
    await record(event("tamper.alarm", CHANGED), 0);
    await push(0);
    await record(event("tamper.alarm", { detail: { what: "again" } }), 65 * MIN);
    await push(30 * MIN);
    await push(65 * MIN);
    expect([sent.length, again.length, (await watch()).length]).toEqual([2, 1, 1]);
    await Promise.all([push(95 * MIN), push(95 * MIN), push(95 * MIN)]);
    expect(again).toHaveLength(2);
  });

  it("goes to the second topic too, if there is one, and only when it comes back; one that took it is enough", async () => {
    env = { ...env, operatorSecond: { url: "https://ntfy.sh/second-person" } };
    await record(event("honeytoken.used"), 0);
    await push(0);
    expect(sent.map((s) => s.url)).toEqual(["https://ntfy.sh/purser-alarm-test"]);
    let n = 0;
    answer = () => Promise.resolve(new Response("", { status: n++ % 2 ? 200 : 500 }));
    await push(30 * MIN);
    expect(again.map((a) => a.url)).toEqual(["https://ntfy.sh/purser-alarm-test", "https://ntfy.sh/second-person"]);
    await push(35 * MIN);
    expect(again).toHaveLength(2);
    // A second address that is not a public one is never called; one no topic took is tried again.
    env = { ...env, operatorSecond: { url: "http://10.0.0.1/x" } };
    answer = () => Promise.resolve(new Response("", { status: 500 }));
    await push(60 * MIN); await push(65 * MIN);
    expect(again.slice(2).map((a) => a.url)).toEqual(["https://ntfy.sh/purser-alarm-test", "https://ntfy.sh/purser-alarm-test"]);
    expect((await watch())[0]!.again).toBe(1);
  });

  it("the second topic is told also when an admin's request, not the clock, is what sends the reminder", async () => {
    const topics = topicsOf({ OPERATOR_NTFY_URL: "https://ntfy.sh/purser-alarm-test", OPERATOR_SECOND_NTFY_URL: "https://ntfy.sh/second-person" } as Bindings);
    expect(topicsOf({ OPERATOR_SECOND_NTFY_URL: "https://ntfy.sh/second-person" } as Bindings)).toEqual({ operatorSecond: { url: "https://ntfy.sh/second-person" } });
    await record(event("tamper.alarm", CHANGED), 0);
    await push(0);
    await auditRequest({ sql: c.env.sql, outbound: env.outbound!, ...topics }, new Request("https://purser.example/v1/admin/security-log"), Response.json({}), "/v1/admin/security-log", { platform: true, admin: "owner" }, at(30 * MIN));
    expect(again.map((a) => a.url)).toEqual(["https://ntfy.sh/purser-alarm-test", "https://ntfy.sh/second-person"]);
  });
});
