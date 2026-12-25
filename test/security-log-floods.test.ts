// The longest floods against the security log (test/cloud-security-log.test.ts has the others, on local D1 too): 600 to
// 2,400 events each, which take minutes on local D1, so these run on better-sqlite3 only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { STRANGER_KINDS, STRANGER_ROWS_PER_DAY, STRANGER_ROWS_PER_HOUR } from "../src/lib/securityEvents.js";
import { pruneSecurityLog, recordSecurityEvent } from "../cloud/src/securityLog.js";
import { purgeExpired } from "../cloud/src/privacy.js";

type Row = { seq: number; at: string; kind: string; tenant_id: string | null; actor: string | null; ip: string; route: string | null; status: number | null; detail_json: string };

let c: TestCloud;
let t: TestTenant;
beforeEach(async () => { c = testCloud(); t = await c.tenant("acme"); });
afterEach(() => { c.close(); vi.restoreAllMocks(); });

const rows = async (kind?: string) => c.env.sql.all<Row>(`SELECT * FROM security_log${kind ? " WHERE kind = ?" : ""} ORDER BY seq`, kind ? [kind] : []);
const from = (ip: string) => ({ "cf-connecting-ip": ip });

describe("what strangers together can write, in floods", () => {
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
});
