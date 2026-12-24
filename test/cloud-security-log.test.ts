// ASVS 4.0.3 V7.1.3, V7.1.4, V7.2.1, V7.2.2, V8.1.4, V11.1.8, V2.2.3, V2.5.5 (docs/security/asvs-l2.md): Purser Cloud's
// security event log (cloud/src/securityLog.ts, cloud/src/securityAudit.ts). Each failed or successful sign-in, each
// refusal, each limit hit, the platform admin's actions, key and passkey changes and tamper alarms are one row, with who
// (an id) and from where (the network, never the full address), and never a secret. The table is append-only in the
// database itself. Crossing a threshold raises one alarm, counted on /v1/health. Passkey and key changes are told to the
// company's owners.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_TOKEN, ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { cleanDetail, truncatedIp, alarmRules, STRANGER_KINDS, STRANGER_NETWORK_ROWS_PER_HOUR, STRANGER_ROWS_PER_DAY, STRANGER_ROWS_PER_HOUR } from "../src/lib/securityEvents.js";
import { readFileSync } from "node:fs";
import { pruneSecurityLog, readSecurityLog, recordSecurityEvent, SECURITY_LOG_SCHEMA } from "../cloud/src/securityLog.js";
import { purgeExpired } from "../cloud/src/privacy.js";
import { DEMO_API_KEY } from "../cloud/src/auth.js";
import { tenantEvents } from "../cloud/src/guard.js";
import { runtimeSignals } from "../cloud/src/securitySignals.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { runDetectors } from "../src/guard/detectors.js";
import { signalSeverity } from "../src/sentinel/runtime.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";

type Row = { seq: number; at: string; kind: string; tenant_id: string | null; actor: string | null; ip: string; route: string | null; status: number | null; detail_json: string };

let c: TestCloud;
let t: TestTenant;
beforeEach(async () => { c = testCloud(); t = await c.tenant("acme"); });
afterEach(() => { c.close(); vi.restoreAllMocks(); });

const rows = async (kind?: string) => c.env.sql.all<Row>(`SELECT * FROM security_log${kind ? " WHERE kind = ?" : ""} ORDER BY seq`, kind ? [kind] : []);
const from = (ip: string) => ({ "cf-connecting-ip": ip });

describe("the shared rules (src/lib/securityEvents.ts)", () => {
  it("cut an address to its network, IPv4 and IPv6, and say unknown for anything else", () => {
    expect(truncatedIp("203.0.113.77")).toBe("203.0.113.0/24");
    expect(truncatedIp("2001:db8:85a3::8a2e:370:7334")).toBe("2001:db8:85a3::/48");
    expect(truncatedIp("2001:0db8:0000:0000:0000:0000:0000:0001")).toBe("2001:db8:0::/48");
    for (const x of ["", null, "999.1.1.1", "evil<script>", "::g"]) expect(truncatedIp(x)).toBe("unknown");
  });

  it("keep a detail's short plain values only, and nothing that names or looks like a secret", () => {
    const d = cleanDetail({ route: "POST /v1/keys", token: "pck_kabc_xyz", api_key: "x", session: "y", key_id: "kAbCdEfGhIjKl", reason: "Bearer pcs.abcdefgh.ijk from max@example.com, IBAN NL91ABNA0417164300",
      nested: { a: 1 }, n: 3, ok: true, "Bad Name": "z" });
    expect(d).toEqual({ route: "POST /v1/keys", key_id: "kAbCdEfGhIjKl", reason: "[redacted] from [redacted], IBAN [redacted]", n: 3, ok: true });
  });

  it("read thresholds from a setting, keeping the defaults for anything else", () => {
    const r = alarmRules("auth_failures=3, window=60, nonsense=5, rate_limited=-1");
    expect(r.find((x) => x.name === "auth_failures")).toMatchObject({ threshold: 3, windowSec: 60 });
    expect(r.find((x) => x.name === "rate_limited")).toMatchObject({ threshold: 200, windowSec: 60 });
  });
});

describe("authentication decisions (V7.2.1)", () => {
  it("a refused API key: auth.failure with its key id, the network and the route; never the key", async () => {
    const forged = `${t.key.slice(0, -4)}AAAA`;
    expect((await c.req("GET", "/v1/me", { key: forged, headers: from("203.0.113.77") })).status).toBe(401);
    const [r] = await rows("auth.failure");
    expect(r).toMatchObject({ ip: "203.0.113.0/24", route: "GET /v1/me", status: 401 });
    expect(JSON.parse(r!.detail_json)).toMatchObject({ credential_kind: "api_key", key_id: forged.split("_")[1], reason: "unknown API key" });
    // The secret is base64url and may itself hold "_" (or start with it): everything after the key id.
    expect(JSON.stringify(await rows())).not.toContain(forged.split("_").slice(2).join("_"));
  });

  it("a passkey sign-in that verifies: passkey.success with the person and the company; one that does not: passkey.failure", async () => {
    const { pk, credential_id } = t.ownerPasskey;
    const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
    const ch = (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" } })).json as { challenge_id: string; challenge: string };
    const a = pk.assert("0x00", { challenge: signInChallengeFor(ch.challenge), origin: ORIGIN, rpId: "cloud.test" });
    const ok = await c.req("POST", "/v1/auth/login", { headers: from("198.51.100.4"), body: { tenant: "acme", challenge_id: ch.challenge_id, credential_id, assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
    expect(ok.status).toBe(200);
    const again = await c.req("POST", "/v1/auth/login", { headers: from("198.51.100.4"), body: { tenant: "acme", challenge_id: ch.challenge_id, credential_id, assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
    expect(again.status).toBe(401);
    const success = (await rows("passkey.success")).at(-1)!;
    expect(success).toMatchObject({ tenant_id: t.id, actor: t.owner, ip: "198.51.100.0/24", route: "POST /v1/auth/login", status: 200 });
    expect((await rows("passkey.failure")).at(-1)).toMatchObject({ tenant_id: t.id, route: "POST /v1/auth/login", status: 401 });
    expect(JSON.stringify(await rows())).not.toContain(ok.json.session as string);
  });
});

describe("access control decisions (V7.2.2)", () => {
  it("a key that may not: access.denied with the key's id and why", async () => {
    const read = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "reader", scopes: ["read"] } })).json as { id: string; api_key: string };
    expect((await c.req("POST", "/v1/keys", { key: read.api_key, body: { name: "x", scopes: ["admin"] } })).status).toBe(403);
    const [r] = await rows("access.denied");
    expect(r).toMatchObject({ tenant_id: t.id, actor: read.id, route: "POST /v1/keys", status: 403 });
    expect(JSON.parse(r!.detail_json).reason).toMatch(/may not manage this company/);
  });

  it("a request turned away by a limit: rate.limited", async () => {
    c.env.rate = { perMinute: 2, signInPerMinute: 100, failedAuthPerMinute: 100 };
    for (let i = 0; i < 3; i++) await c.req("GET", "/v1/me", { key: t.key });
    expect(await rows("rate.limited")).toHaveLength(1);
  });
});

describe("the platform admin, keys and passkeys (V7.1.3; V2.2.3, V2.5.5)", () => {
  it("the admin's actions and the admin's refused credentials", async () => {
    expect((await c.req("GET", "/v1/admin/companies", { key: ADMIN_TOKEN })).status).toBe(200);
    expect((await c.req("GET", "/v1/admin/companies", { key: "not-the-admin-token" })).status).toBe(401);
    expect((await rows("admin.action")).at(-1)).toMatchObject({ actor: "platform:legacy", route: "GET /v1/admin/companies", status: 200 });
    expect((await rows("admin.auth_failure")).at(-1)).toMatchObject({ route: "GET /v1/admin/companies", status: 401 });
    const log = await c.req("GET", "/v1/admin/security-log?kind=admin.action", { key: ADMIN_TOKEN });
    expect(log.status).toBe(200);
    expect((log.json.items as { kind: string }[]).every((x) => x.kind === "admin.action")).toBe(true);
    expect((await c.req("GET", "/v1/admin/security-log", { key: t.key })).status).toBe(401);
  });

  it("a key made and revoked: logged, a security event the owners read, and an event to the company's webhook", async () => {
    await c.req("POST", "/v1/webhook", { key: t.key, body: { url: "https://hooks.example/purser" } });
    const sent: { type: string; data: Record<string, string> }[] = [];
    c.env.outbound = async (_url, init) => { sent.push(JSON.parse(String(init.body)) as { type: string; data: Record<string, string> }); return new Response("", { status: 200 }); };
    c.env.retryDelayMs = 0;
    const k = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "ci", scopes: ["read"] } })).json as { id: string; api_key: string };
    expect((await c.req("DELETE", `/v1/keys/${k.id}`, { key: t.session })).status).toBe(200);
    expect((await rows("key.created")).at(-1)).toMatchObject({ tenant_id: t.id, actor: t.owner, route: "POST /v1/keys" });
    expect((await rows("key.revoked")).at(-1)).toMatchObject({ tenant_id: t.id, actor: t.owner, route: "DELETE /v1/keys/{id}" });
    const events = (await c.req("GET", "/v1/security/events", { key: t.key })).json.items as { kind: string }[];
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(["key.created", "key.revoked"]));
    expect(sent.map((s) => s.type)).toEqual(["security.key.created", "security.key.revoked"]);
    expect(JSON.stringify(sent)).not.toContain(k.api_key);
  });

  it("a passkey enrolled (the owner's first, in the test company's setup) is told to the owners too", async () => {
    expect((await rows("passkey.enrolled")).at(-1)).toMatchObject({ tenant_id: t.id, actor: t.owner, route: "POST /v1/auth/enrol", status: 201 });
    const events = (await c.req("GET", "/v1/security/events", { key: t.key })).json.items as { kind: string }[];
    expect(events.map((e) => e.kind)).toContain("passkey.enrolled");
  });
});

describe("the request line carries who and from where (V7.1.4)", () => {
  it("the caller's id and the network, never the token", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((l: unknown) => { lines.push(String(l)); });
    await c.req("GET", "/v1/me", { key: t.key, headers: from("203.0.113.9") });
    const line = lines.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.event === "request")!;
    expect(line).toMatchObject({ route: "/v1/me", status: 200, tenant: t.id, caller: t.key.split("_")[1], ip: "203.0.113.0/24" });
    expect(lines.join("\n")).not.toContain(t.key);
  });
});

describe("one request id across the response, the request line and the security log (P20-002)", () => {
  it("a refused request's security-log row carries the request id the caller and the request line see", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((l: unknown) => { lines.push(String(l)); });
    const r = await c.req("GET", "/v1/me", { key: "pck_kAAAAAAAAAAAA_" + "B".repeat(43) });
    const id = r.res.headers.get("x-request-id");
    expect(id).toBeTruthy();
    const line = lines.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.event === "request")!;
    expect(line.request_id).toBe(id);
    const logged = (await rows()).filter((x) => JSON.parse(x.detail_json).request_id === id);
    expect(logged.length).toBeGreaterThan(0);
  });
});

describe("append-only (V7.3.3-style integrity of the log itself)", () => {
  it("refuses an update, and the deletion of a row younger than a year; the daily prune removes only older rows", async () => {
    c.clock.now = new Date(); // the trigger reads the database's own clock, so the row must be of today
    await c.req("GET", "/v1/me", { key: "pck_kAAAAAAAAAAAA_" + "A".repeat(43) });
    const [r] = await rows("auth.failure");
    await expect(c.env.sql.run("UPDATE security_log SET kind = 'auth.success' WHERE seq = ?", [r!.seq])).rejects.toThrow(/append-only/);
    await expect(c.env.sql.run("DELETE FROM security_log WHERE seq = ?", [r!.seq])).rejects.toThrow(/kept a year/);
    await pruneSecurityLog(c.env.sql, new Date()); // the company's own first rows are of the test cloud's day, 8 November 2026: gone first, once that is a year ago
    await c.env.sql.run("INSERT INTO security_log (at, kind, ip, detail_json) VALUES ('2020-01-01T00:00:00.000Z', 'auth.failure', 'unknown', '{}')");
    expect(await pruneSecurityLog(c.env.sql, new Date())).toBe(1);
    expect((await rows("auth.failure")).length).toBe(1);
  });
});

describe("the D1 migration", () => {
  it("is the table, index and triggers the module makes, word for word", () => {
    const statements = readFileSync("cloud/migrations/0006_security_log.sql", "utf8").split("\n").filter((l) => l.startsWith("CREATE")).map((l) => l.replace(/;$/, ""));
    expect(statements).toEqual(SECURITY_LOG_SCHEMA);
  });
});

describe("alarms (V8.1.4, V11.1.8)", () => {
  it("raise once per window when failures cross the threshold; /v1/health says only whether any was raised (v1.7.0)", async () => {
    c.env.securityAlarms = "auth_failures=3";
    expect((await c.req("GET", "/v1/health")).json.security).toEqual({ ok: true });
    for (let i = 0; i < 5; i++) await c.req("GET", "/v1/me", { key: "pck_kAAAAAAAAAAAA_" + "A".repeat(43), headers: from(`192.0.2.${i}`) });
    const alarms = await rows("alarm.raised");
    expect(alarms).toHaveLength(1);
    expect(JSON.parse(alarms[0]!.detail_json)).toMatchObject({ rule: "auth_failures", threshold: 3 });
    const h = await c.req("GET", "/v1/health");
    expect(h.status).toBe(200);
    // Public: a boolean, never how many or which rule (it told an attacker how close they were to a threshold).
    expect(h.json.security).toEqual({ ok: false });
    expect(JSON.stringify(h.json)).not.toMatch(/acme|192\.0\.2|alarms_24h|auth_failures|rules/);
  });

  it("a runner newly reporting tampered terms is a tamper alarm, raised at once (threshold 1)", async () => {
    const sk = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "runner", scopes: ["sync"] } })).json.api_key as string;
    const report = () => c.req("POST", "/v1/health/report", { key: sk, body: { at: c.clock.now.toISOString(), status: "alert", alerts: [{ code: "passkey_terms_tampered", severity: "critical" }] } });
    expect((await report()).status).toBe(200);
    expect((await report()).status).toBe(200);
    expect(await rows("tamper.alarm")).toHaveLength(1);
    expect((await rows("alarm.raised")).map((r) => JSON.parse(r.detail_json).rule)).toEqual(["tamper"]);
  });
});

describe("what strangers together can write (rows that stay a year)", () => {
  const FORGED = "pck_kAAAAAAAAAAAA_" + "A".repeat(43);
  const quiet = () => { for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {}); };
  const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
  const event = (x: Partial<Parameters<typeof recordSecurityEvent>[1]>, net = 0) =>
    recordSecurityEvent(c.env.sql, { kind: "auth.failure", ip: `10.${net >> 8}.${net & 255}.1`, route: "GET /v1/me", status: 401, ...x }, c.clock.now);
  const midnight = () => { c.clock.now = new Date("2026-12-24T00:00:30.000Z"); };
  beforeEach(quiet);

  it("an hour of refused requests from ever changing networks stops at a fixed number of rows, says so once, and still alarms", { timeout: 30_000 }, async () => {
    midnight();
    c.env.rate = { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 };
    for (let i = 0; i < 300; i++) {
      if (i % 5 === 0 && i) later(59_000);
      const headers = from(`10.${i >> 8}.${i & 255}.9`);
      await c.req("GET", "/v1/me", { key: FORGED, headers });
      await c.req("GET", "/v1/admin/companies", { key: "pak_wrong", headers });
    }
    expect(await rows("auth.failure")).toHaveLength(STRANGER_ROWS_PER_HOUR);
    expect(await rows("admin.auth_failure")).toHaveLength(STRANGER_ROWS_PER_HOUR);
    expect((await rows("log.suppressed")).map((r) => [r.tenant_id, JSON.parse(r.detail_json).of, JSON.parse(r.detail_json).by]).sort()).toEqual([[null, "admin.auth_failure", "strangers"], [null, "auth.failure", "strangers"]]);
    expect((await rows("alarm.raised")).map((r) => JSON.parse(r.detail_json).rule)).toContain("auth_failures");
  });

  it("one network gets a quarter of the hour's rows, so a second attacker is still seen", async () => {
    for (let i = 0; i < 200; i++) await event({});
    await event({}, 1);
    expect((await rows("auth.failure")).map((r) => r.ip)).toEqual([...Array(STRANGER_NETWORK_ROWS_PER_HOUR).fill("10.0.0.0/24"), "10.0.1.0/24"]);
  });

  it("a day of it stops at the day's cap, and the daily job says how many were left out, once", { timeout: 30_000 }, async () => {
    midnight();
    let sent = 0;
    for (let h = 0; h < 24; h++, later(3_600_000)) for (let i = 0; i < 100; i++, sent++) await event({}, h * 100 + i);
    expect(await rows("auth.failure")).toHaveLength(STRANGER_ROWS_PER_DAY);
    later(3 * 3_600_000);
    await purgeExpired(c.env.sql, c.env.blobs, c.clock.now);
    await pruneSecurityLog(c.env.sql, c.clock.now);
    await pruneSecurityLog(c.env.sql, c.clock.now);
    const told = (await rows("log.suppressed")).map((r) => JSON.parse(r.detail_json) as Record<string, unknown>).filter((d) => "suppressed" in d);
    expect(told).toEqual([{ of: "auth.failure", by: "strangers", day: "2026-12-24", suppressed: sent - STRANGER_ROWS_PER_DAY, first: expect.stringContaining("10.0.60.0/24 GET /v1/me; ") as string }]);
    await event({});
    expect(await rows("auth.failure")).toHaveLength(STRANGER_ROWS_PER_DAY + 1);
  });

  it("a flood never drops a signed-in company's own rows, from the same network or another", async () => {
    const b = await c.tenant("bravo");
    for (const kind of STRANGER_KINDS) for (let i = 0; i < 100; i++) await event({ kind }, i);
    // More than a minute's rows from the company's own network, by strangers and by another company's person.
    for (const kind of STRANGER_KINDS) for (let i = 0; i < 40; i++) { await event({ kind }); await event({ kind, tenant: b.id, actor: b.owner }); }
    const before = (await rows()).length;
    for (const kind of STRANGER_KINDS) await event({ kind, tenant: t.id, actor: t.owner, status: 403 });
    const own = (await rows()).slice(before);
    expect(own.map((r) => [r.kind, r.tenant_id, r.actor])).toEqual([...STRANGER_KINDS].map((k) => [k, t.id, t.owner]));
    // And through the front door: a read-only key of the company, refused.
    const read = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "reader", scopes: ["read"] } })).json as { id: string; api_key: string };
    expect((await c.req("POST", "/v1/keys", { key: read.api_key, body: { name: "x", scopes: ["admin"] }, headers: from("10.0.0.7") })).status).toBe(403);
    expect((await rows("access.denied")).at(-1)).toMatchObject({ tenant_id: t.id, actor: read.id });
    expect((await rows("key.created")).at(-1)).toMatchObject({ tenant_id: t.id });
  });

  it("nor anything about payments: approvals, stops, releases and every alarm, of a real or a /try company", async () => {
    const payment = [["passkey.success", "POST /v1/engine/proposals/{id}/approve"], ["policy.change", "POST /v1/engine/emergency-stop"], ["policy.change", "POST /v1/engine/payment-stop"],
      ["policy.change", "POST /v1/engine/proposals/{id}/release"], ["passkey.failure", "POST /v1/engine/proposals/{id}/approve"]] as const;
    for (const { id, person } of [{ id: t.id, person: t.owner }, { id: "t_try_0123456789abcdef", person: "u_guest" }]) {
      for (let i = 0; i < 100; i++) for (const kind of STRANGER_KINDS) { if (id === t.id) { await event({ kind, tenant: id }, i); await event({ kind }, i); } }
      const before = (await rows()).length;
      for (const [kind, route] of payment) await event({ kind, route, tenant: id, actor: person });
      for (const kind of ["tamper.alarm", "integrity.alarm"] as const) for (let i = 0; i < 20; i++) await event({ kind, tenant: id, actor: "purser", route: null });
      const got = (await rows()).slice(before).filter((r) => r.kind !== "alarm.raised");
      expect(got).toHaveLength(payment.length + 40);
      expect(got.every((r) => r.tenant_id === id)).toBe(true);
    }
  });

  it("a flood that names one company hides nothing of another", async () => {
    const b = await c.tenant("bravo");
    for (let i = 0; i < 200; i++) await event({ kind: "passkey.failure", tenant: t.id }, i);
    await event({ kind: "passkey.failure", tenant: b.id }, 5);
    const failures = await rows("passkey.failure");
    expect(failures.filter((r) => r.tenant_id === t.id)).toHaveLength(STRANGER_ROWS_PER_HOUR);
    expect(failures.filter((r) => r.tenant_id === b.id)).toHaveLength(1);
    expect((await rows("log.suppressed")).map((r) => r.tenant_id)).toEqual([t.id]);
  });

  it("/try companies, which anyone may start, share one cap for their refusals and reads", async () => {
    for (let i = 0; i < 300; i++) await event({ kind: "data.access", tenant: `t_try_${String(i).padStart(16, "0")}`, actor: "u_guest", status: 200 }, i);
    expect(await rows("data.access")).toHaveLength(STRANGER_ROWS_PER_HOUR);
    await event({ kind: "data.access", tenant: t.id, actor: t.owner, status: 200 });
    expect((await rows("data.access")).at(-1)).toMatchObject({ tenant_id: t.id });
    const log = await readSecurityLog(c.env.sql, { kind: "log.suppressed" }, c.clock.now);
    expect(log.items).toMatchObject([{ tenant_id: null, detail: { of: "data.access", by: "test companies" } }]);
  });

  /** The shared rows of a kind used up without any ten minutes reaching the auth_failures alarm. */
  const useUp = async (x: Parameters<typeof event>[0], hours = 8) => { for (let i = 0; i < hours * 60; i++, later(60_000)) await event(x, i % 4); };
  const alarms = async () => (await rows("alarm.raised")).map((r) => JSON.parse(r.detail_json) as Record<string, unknown>);

  it("a full log never blinds Sentinel Guard: a burst on a company's own passkey is still a critical finding", { timeout: 60_000 }, async () => {
    midnight();
    await useUp({ kind: "passkey.failure", tenant: t.id });
    later(2 * 3_600_000);
    const credential = t.ownerPasskey.credential_id.slice(0, 12);
    for (let i = 0; i < 30; i++, later(10_000)) await event({ kind: "passkey.failure", tenant: t.id, detail: { credential_id: credential } }, 9);
    const found = runDetectors(await tenantEvents(c.env.sql, t.id, c.clock.now), c.clock.now).filter((f) => f.kind === "signature-burst");
    expect(found.map((f) => [f.subject.credential ?? null, f.severity]).sort()).toEqual([[credential, "critical"], [null, "critical"]].sort());
    // Another company's events hold none of it, and a passkey that is not the company's makes no counter of its own.
    const b = await c.tenant("bravo");
    expect((await tenantEvents(c.env.sql, b.id, c.clock.now)).filter((e) => e.kind === "passkey.failure")).toEqual([]);
    for (let i = 0; i < 20; i++) await event({ kind: "passkey.failure", tenant: t.id, detail: { credential_id: `made-up-${1000 + i}` } }, 9);
    expect(JSON.stringify(await c.env.sql.all("SELECT bucket FROM rate_hits WHERE bucket LIKE 'seclog-missed%'"))).not.toContain("made-up");
  });

  it("shared rows used up slowly still raise an alarm, and a network not seen that day still gets its row", { timeout: 60_000 }, async () => {
    midnight();
    await useUp({});
    expect(new Set((await alarms()).map((a) => a.rule))).toEqual(new Set(["log_suppressed"]));
    expect((await alarms())[0]).toMatchObject({ of: "auth.failure", by: "strangers" });
    later(2 * 3_600_000);
    const before = (await alarms()).length;
    await event({ detail: { key_id: "kREVOKED00000", reason: "this API key was revoked" } }, 77);
    expect((await rows("auth.failure")).at(-1)).toMatchObject({ ip: "10.0.77.0/24" });
    expect((await rows("auth.failure")).at(-1)!.detail_json).toContain("kREVOKED00000");
    expect(await alarms()).toHaveLength(before + 1);
    // What gets no row is named in the day's count.
    await event({ detail: { key_id: "kREVOKED00001" } }, 77);
    later(24 * 3_600_000);
    await pruneSecurityLog(c.env.sql, c.clock.now);
    expect(JSON.parse((await rows("log.suppressed")).at(-1)!.detail_json).first).toContain("10.0.77.0/24 GET /v1/me kREVOKED00001");
  });

  it("a planted honeytoken has rows and an alarm of its own, whatever made-up ones did", async () => {
    const planted = "kHONEYplanted";
    const id = planted.slice(0, 13), key = (k: string) => `pck_${k}_${"A".repeat(43)}`;
    c.env.honeytokenIds = `kHONEY0000000, ${id}`;
    c.env.rate = { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 };
    for (let i = 0; i < 80; i++) await c.req("GET", "/v1/me", { key: key(`kHONEY${1_000_000 + i}`), headers: from(`10.0.${i}.9`) });
    expect((await rows("honeytoken.used"))).toHaveLength(STRANGER_ROWS_PER_HOUR);
    expect((await c.req("GET", "/v1/me", { key: key(id), headers: from("10.0.1.9") })).status).toBe(401);
    expect(JSON.parse((await rows("honeytoken.used")).at(-1)!.detail_json)).toMatchObject({ honeytoken_id: id, planted: true });
    expect((await alarms()).filter((a) => a.rule === "honeytoken").map((a) => [a.honeytoken_id, a.planted])).toEqual([["kHONEY1000000", undefined], [id, "yes"]]);
  });

  it("the company's own signals count what got no row: the severity is the attack's, not the cap's", async () => {
    for (let i = 0; i < 300; i++, later(10_000)) await event({ kind: "passkey.failure", tenant: t.id }, i % 30);
    const signals = async (hours: number) => (await runtimeSignals(c.env.sql, new TenantDb(c.env.sql, t.id), t.id, c.clock.now, hours)).signals.failed_passkey_attempts;
    const s = await signals(24);
    expect(s.count).toBe(300);
    expect(signalSeverity("failed_passkey_attempts", s)).toBe("high");
    expect(c.clock.now.getTime() - Date.parse(s.last_at!)).toBeLessThan(90_000);
    // Once the daily job has told it and the counters are gone, the week still counts it, once.
    for (let d = 0; d < 2; d++) { later(24 * 3_600_000); await purgeExpired(c.env.sql, c.env.blobs, c.clock.now); await pruneSecurityLog(c.env.sql, c.clock.now); }
    expect((await signals(24 * 7)).count).toBe(300);
    expect((await signals(24)).count).toBe(0);
  });

  it("guests, the demo company's public key and its reads share one cap, and hide nothing of a real company", { timeout: 60_000 }, async () => {
    c.env.rate = { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 };
    for (let i = 0; i < 90; i++) {
      const headers = from(`10.0.${i}.9`);
      expect((await c.req("POST", "/v1/auth/guest", { headers })).status).toBe(200);
      expect((await c.req("GET", "/v1/payments", { key: DEMO_API_KEY, headers })).status).toBe(200);
    }
    expect(await rows("auth.success")).toHaveLength(STRANGER_ROWS_PER_HOUR);
    expect(await rows("data.access")).toHaveLength(STRANGER_ROWS_PER_HOUR);
    expect((await rows("log.suppressed")).map((r) => JSON.parse(r.detail_json).by)).toEqual(["demo visitors", "demo visitors"]);
    expect(await alarms()).toEqual([]);
    expect((await c.req("GET", "/v1/payments", { key: t.key, headers: from("10.0.1.9") })).status).toBe(200);
    expect((await rows("data.access")).at(-1)).toMatchObject({ tenant_id: t.id });
  });

  it("the count of what was left out survives a missed job and a database that fails halfway: told once", async () => {
    for (let i = 0; i < 200; i++) await event({}, i);
    later(2 * 24 * 3_600_000);
    await purgeExpired(c.env.sql, c.env.blobs, c.clock.now);
    const told = async () => (await rows("log.suppressed")).map((r) => JSON.parse(r.detail_json) as { suppressed?: number }).filter((d) => d.suppressed);
    await c.env.sql.run("CREATE TRIGGER failing BEFORE INSERT ON security_log BEGIN SELECT RAISE(ABORT, 'D1 timeout'); END");
    await pruneSecurityLog(c.env.sql, c.clock.now);
    await c.env.sql.run("DROP TRIGGER failing");
    expect(await told()).toEqual([]);
    await pruneSecurityLog(c.env.sql, c.clock.now);
    await pruneSecurityLog(c.env.sql, c.clock.now);
    expect(await told()).toMatchObject([{ of: "auth.failure", suppressed: 200 - STRANGER_ROWS_PER_HOUR }]);
  });
});
