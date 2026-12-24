// A standing finding (22 Dec 2026, cloud/src/securityLog.ts recordFinding): the same integrity finding of the same
// company, found again on every engine start, is recorded and raised when it first appears and then at most once a day.
// On the demo about 1,000 integrity.alarm rows a day came from ten smoke-test companies whose records a replaced
// checkpoint key had signed, so GET /v1/health said false for ever and a real alarm would drown. Never quieter than that:
// a new company, a new kind or any changed detail alarms at once; the engine refuses to pay on every start, raised or
// not; a database that does not answer is told, not skipped; the health stays false while the finding stands; the
// platform admin's log marks a daily repeat apart from a new finding. No network; the companies here are made up.
import { afterEach, describe, expect, it, vi } from "vitest";
import { audit } from "../src/audit/log.js";
import { checkpointRefusal, resetCheckpointMemory } from "../src/audit/checkpointer.js";
import { openDb, type DB } from "../src/db/open.js";
import { loadPq } from "../src/audit/pq.js";
import { sqliteSql } from "../cloud/src/node.js";
import type { Sql } from "../cloud/src/store.js";
import { companyCheckpoints } from "../cloud/src/engine/checkpoints.js";
import { companyKeyLog } from "../cloud/src/keylog/setup.js";
import { appendKeyEvent, dropKeyLog, verifiedKeyLog } from "../src/keylog/log.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EDGE_TENANT_TABLES } from "../cloud/src/privacy.js";
import { pruneSecurityLog, readSecurityLog, recordFinding, standingFindings, STANDING_REPEAT_MS, type Finding } from "../cloud/src/securityLog.js";
import { alarmRules } from "../src/lib/securityEvents.js";
import { ADMIN_TOKEN, ORIGIN, RP, testCloud } from "./support/cloud.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { readdirSync, readFileSync } from "node:fs";

/** Test values of the shape the Worker's secrets have: not secrets. */
const CP_SECRET = "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef";
const KL_SECRET = "dGVzdC1vbmx5LWtleWxvZy1zZWNyZXQtbm90LXNlY3JldA==";
const KL_NEXT = "bmV4dC10ZXN0LW9ubHkta2V5bG9nLXNlY3JldC1ub3Qtc2VjcmV0";
const HOUR = 3_600_000;

/** A cloud database as a deployment has it: every migration applied (the security log counts in its own tables). */
async function cloudSql(): Promise<ReturnType<typeof sqliteSql>> {
  const sql = sqliteSql();
  for (const f of readdirSync("cloud/migrations").filter((x) => x.endsWith(".sql")).sort()) await sql.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  return sql;
}

afterEach(() => { resetCheckpointMemory(); vi.restoreAllMocks(); });

const alarms = (sql: Sql, tenant?: string) => sql.all<{ at: string; tenant_id: string; detail_json: string }>(
  `SELECT at, tenant_id, detail_json FROM security_log WHERE kind = 'integrity.alarm'${tenant ? " AND tenant_id = ?" : ""} ORDER BY seq`, tenant ? [tenant] : []);
const raisedAlarms = (sql: Sql) => sql.all<{ at: string }>("SELECT at FROM security_log WHERE kind = 'alarm.raised' ORDER BY seq").catch(() => []);
const finding = (tenant: string, what: string, key: Finding["key"]): Finding => ({ tenant, what, key, event: { kind: "integrity.alarm", tenant, actor: "purser", detail: { what, ...key } } });

describe("recordFinding: once when it appears, then at most once a day", () => {
  it("24 starts in a day with the same finding give one alarm; the day after it alarms again, marked standing", async () => {
    const sql = await cloudSql();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const t0 = new Date("2026-12-05T00:30:00Z").getTime();
    const f = finding("t_smoke_01", "audit_anchor_unsigned", { n: 7, checkpoint_id: "a".repeat(64) });
    const got = [];
    for (let h = 0; h < 24; h++) got.push(await recordFinding(sql, f, new Date(t0 + h * HOUR), alarmRules(undefined)));
    expect(got.map((g) => g.raised)).toEqual([true, ...Array(23).fill(false)]);
    expect(await alarms(sql)).toHaveLength(1);
    expect(JSON.parse((await alarms(sql))[0]!.detail_json)).toMatchObject({ what: "audit_anchor_unsigned", n: 7, standing: false, seen: 1 });
    expect((await standingFindings(sql, new Date(t0 + 23 * HOUR)))[0]).toMatchObject({ tenant_id: "t_smoke_01", what: "audit_anchor_unsigned", seen: 24, raised: 1 });
    // The day after: once more, marked standing, with when it first appeared and how often it was found.
    const next = await recordFinding(sql, f, new Date(t0 + STANDING_REPEAT_MS), alarmRules(undefined));
    expect(next).toEqual({ raised: true, standing: true });
    const rows = await alarms(sql);
    expect(rows).toHaveLength(2);
    expect(JSON.parse(rows[1]!.detail_json)).toMatchObject({ standing: true, first_at: new Date(t0).toISOString(), seen: 25 });
    // The platform admin sees the repeat marked standing, the first one not, and the findings that stand on their own.
    const log = await readSecurityLog(sql, { kind: "integrity.alarm" }, new Date(t0 + STANDING_REPEAT_MS));
    expect(log.items.map((x) => x.standing)).toEqual([true, false]);
    expect(log.standing.map((x) => [x.tenant_id, x.what, x.raised])).toEqual([["t_smoke_01", "audit_anchor_unsigned", 2]]);
  });

  it("a changed detail, a second company and a second kind each alarm at once, beside a finding that stands", async () => {
    const sql = await cloudSql();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const at = (m: number) => new Date(Date.parse("2026-12-05T10:00:00Z") + m * 60_000);
    const head = { head_size: 3, head: '{"size":3,"root":"r1"}', entries: 3 };
    expect((await recordFinding(sql, finding("t_a", "keylog_bad_head", head), at(0))).raised).toBe(true);
    expect((await recordFinding(sql, finding("t_a", "keylog_bad_head", head), at(1))).raised).toBe(false);
    // One byte of the stored head changed: a new finding.
    expect((await recordFinding(sql, finding("t_a", "keylog_bad_head", { ...head, head: '{"size":3,"root":"r2"}' }), at(2))).raised).toBe(true);
    expect((await recordFinding(sql, finding("t_b", "keylog_bad_head", head), at(3))).raised).toBe(true);
    expect((await recordFinding(sql, finding("t_a", "audit_anchor_unsigned", { n: 1, checkpoint_id: "c" }), at(4))).raised).toBe(true);
    // A changed n, and a changed checkpoint id, are new too.
    expect((await recordFinding(sql, finding("t_a", "audit_anchor_unsigned", { n: 2, checkpoint_id: "c" }), at(5))).raised).toBe(true);
    expect((await recordFinding(sql, finding("t_a", "audit_anchor_unsigned", { n: 2, checkpoint_id: "d" }), at(6))).raised).toBe(true);
    expect((await alarms(sql)).map((r) => r.tenant_id)).toEqual(["t_a", "t_a", "t_b", "t_a", "t_a", "t_a"]);
  });

  it("of two starts at the same moment with the same finding, one raises", async () => {
    const sql = await cloudSql();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const now = new Date("2026-12-05T10:00:00Z");
    const f = finding("t_twice", "keylog_bad_head", { head: "h" });
    const both = await Promise.all([recordFinding(sql, f, now), recordFinding(sql, f, now), recordFinding(sql, f, now)]);
    expect(both.filter((x) => x.raised)).toHaveLength(1);
    expect(await alarms(sql)).toHaveLength(1);
  });

  it("a database that does not answer is told as a fresh alarm every time, never skipped", async () => {
    const real = await cloudSql();
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((l: string) => { errors.push(String(l)); });
    // The findings' table does not answer; the security log does.
    const broken: Sql = { ...real, run: (q, p) => (/security_findings/.test(q) ? Promise.reject(new Error("D1 timed out")) : real.run(q, p)),
      batch: (s) => (s.some((x) => /security_findings/.test(x.sql)) ? Promise.reject(new Error("D1 timed out")) : real.batch(s)), all: real.all.bind(real), first: real.first.bind(real), exec: real.exec.bind(real) };
    const f = finding("t_down", "audit_anchor_unsigned", { n: 3, checkpoint_id: "x" });
    const now = new Date("2026-12-05T10:00:00Z");
    for (let i = 0; i < 3; i++) expect(await recordFinding(broken, f, new Date(now.getTime() + i * 60_000))).toEqual({ raised: true, standing: false });
    expect(await alarms(real)).toHaveLength(3);
    expect(errors.filter((l) => l.includes("security_finding_unchecked"))).toHaveLength(3);
  });
});

describe("GET /v1/health stays false while a finding stands", () => {
  it("false while it is found again, though raised only once a day; true once it has not been found for a day", async () => {
    const c = testCloud();
    try {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const health = async () => ((await c.req("GET", "/v1/health")).json.security as { ok: boolean }).ok;
      expect(await health()).toBe(true);
      const f = finding("t_smoke_health", "audit_anchor_unsigned", { n: 4, checkpoint_id: "y" });
      await recordFinding(c.env.sql, f, c.clock.now);
      expect(await health()).toBe(false);
      // 23 hours later it is found again, and the alarm of the day before is all but out of the window: still false.
      c.clock.now = new Date(c.clock.now.getTime() + 23 * HOUR);
      expect((await recordFinding(c.env.sql, f, c.clock.now)).raised).toBe(false);
      c.clock.now = new Date(c.clock.now.getTime() + 2 * HOUR);
      expect((await raisedAlarms(c.env.sql)).filter((r) => r.at > new Date(c.clock.now.getTime() - 24 * HOUR).toISOString())).toEqual([]);
      expect(await health()).toBe(false);
      // Not found again for a day: it no longer stands.
      c.clock.now = new Date(c.clock.now.getTime() + 24 * HOUR);
      expect(await health()).toBe(true);
      // The platform admin's log lists what stands apart, newest kept a week.
      const log = (await c.req("GET", "/v1/admin/security-log?kind=integrity.alarm", { key: ADMIN_TOKEN })).json as { items: { standing: boolean }[]; standing: { tenant_id: string }[] };
      expect(log.items.map((x) => x.standing)).toEqual([false]);
      expect(log.standing.map((x) => x.tenant_id)).toEqual(["t_smoke_health"]);
    } finally { c.close(); }
  });
});

describe("the audit anchor signed by a replaced key: the engine refuses on every start, the alarm once a day", { timeout: 120_000 }, () => {
  const T = "t_anchor_smoke01";
  const T2 = "t_anchor_smoke02";
  async function tampered(sql: Sql, ledger: DB, tenantId: string, now: () => Date) {
    const cp = await companyCheckpoints({ db: ledger, sql, tenantId, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: CP_SECRET }, otherLedger: null, now });
    audit(ledger, "treasury", "refund.paid", "r1", { amount: "5.00", origin: null }, now());
    expect(checkpointRefusal(ledger, "payment", now())).toBeNull();
    await cp.anchor();
    // Signed by a key no longer configured: here, a signature replaced.
    await sql.run("UPDATE engine_checkpoint_anchor_sigs SET sig = ? WHERE tenant_id = ?", [Buffer.alloc(64, 7).toString("base64url"), tenantId]);
  }
  // The first start's "audit_checkpoint_reset" (first use) is another finding: only the anchor's are counted here.
  const unsigned = async (sql: Sql, tenant: string) => (await alarms(sql, tenant)).filter((r) => JSON.parse(r.detail_json).what === "audit_anchor_unsigned");
  const start = async (sql: Sql, ledger: DB, tenantId: string, now: () => Date) => {
    resetCheckpointMemory();
    const cp = await companyCheckpoints({ db: ledger, sql, tenantId, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: CP_SECRET }, otherLedger: null, now });
    expect(cp.on).toBe(false);
    expect(checkpointRefusal(ledger, "payment", now())).toMatch(/carries no signature this deployment's keys verify/);
  };

  it("24 starts: one alarm, every start refuses; a changed signature, a second company and the next day alarm at once", async () => {
    await loadPq();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sql = await cloudSql();
    let clock = new Date("2026-12-05T00:10:00Z");
    const now = () => clock;
    const ledger = openDb(":memory:");
    await tampered(sql, ledger, T, now);
    for (let h = 0; h < 24; h++) { await start(sql, ledger, T, now); clock = new Date(clock.getTime() + HOUR - 60_000); }
    expect(await unsigned(sql, T)).toHaveLength(1);
    // Two starts at the same moment: still that one.
    await Promise.all([start(sql, ledger, T, now), start(sql, ledger, T, now)]);
    expect(await unsigned(sql, T)).toHaveLength(1);
    // Another signature on the same anchor: a new finding, at once.
    await sql.run("UPDATE engine_checkpoint_anchor_sigs SET sig = ? WHERE tenant_id = ?", [Buffer.alloc(64, 9).toString("base64url"), T]);
    await start(sql, ledger, T, now);
    expect(await unsigned(sql, T)).toHaveLength(2);
    // A second company with the same finding: at once.
    const ledger2 = openDb(":memory:");
    await tampered(sql, ledger2, T2, now);
    await start(sql, ledger2, T2, now);
    expect(await unsigned(sql, T2)).toHaveLength(1);
    // The next day: once more, marked standing; the engine still refuses.
    clock = new Date(clock.getTime() + STANDING_REPEAT_MS);
    await start(sql, ledger, T, now);
    await start(sql, ledger, T, now);
    const rows = await unsigned(sql, T);
    expect(rows).toHaveLength(3);
    expect(JSON.parse(rows[2]!.detail_json)).toMatchObject({ what: "audit_anchor_unsigned", standing: true });
  });
});

describe("the key log under a replaced key: the alarm and the owners' notice once a day, a changed head at once", { timeout: 120_000 }, () => {
  const cose = (k: FakeAuthenticator) => Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(k.publicJwk.x, "base64url")], [-3, Buffer.from(k.publicJwk.y, "base64url")]]) as never)).toString("base64url");

  it("24 starts: one keylog_bad_head alarm and one notice; the log stays refused; a changed head alarms at once; the day after again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const c = testCloud();
    try {
      const tenantId = (await c.tenant("smoke-keylog")).id;
      const db = openDb(":memory:");
      const now = () => c.clock.now;
      const first = await companyKeyLog({ db, sql: c.env.sql, tenantId, secret: KL_SECRET, otherLedger: null, now });
      appendKeyEvent(db, { event: "enrol", credential_id: new FakeAuthenticator().credentialId, key: { cose: cose(new FakeAuthenticator()), rp_id: RP, origin: ORIGIN }, authorised_by: { kind: "first_key" } }, c.clock.now);
      await first.flush();
      const told = async () => (await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'keylog.alarm'", [tenantId])).length;
      const bad = async () => (await alarms(c.env.sql, tenantId)).filter((r) => JSON.parse(r.detail_json).what === "keylog_bad_head");
      for (let h = 0; h < 24; h++) {
        dropKeyLog(db);
        await companyKeyLog({ db, sql: c.env.sql, tenantId, secret: KL_NEXT, otherLedger: null, now });
        expect(verifiedKeyLog(db)).toMatchObject({ ok: false, kind: "bad_head" });
        c.clock.now = new Date(c.clock.now.getTime() + HOUR - 60_000);
      }
      expect(await bad()).toHaveLength(1);
      expect(await told()).toBe(1);
      // The stored head changed: a new finding, raised and told at once.
      db.prepare("UPDATE keylog_heads SET head_json = replace(head_json, '\"size\":1', '\"size\":1 ') WHERE tenant_id = ?").run(tenantId);
      dropKeyLog(db);
      await companyKeyLog({ db, sql: c.env.sql, tenantId, secret: KL_NEXT, otherLedger: null, now });
      expect(verifiedKeyLog(db)).toMatchObject({ ok: false });
      expect(await bad()).toHaveLength(2);
      expect(await told()).toBe(2);
      // The day after: once more.
      c.clock.now = new Date(c.clock.now.getTime() + STANDING_REPEAT_MS);
      dropKeyLog(db);
      await companyKeyLog({ db, sql: c.env.sql, tenantId, secret: KL_NEXT, otherLedger: null, now });
      expect(await bad()).toHaveLength(3);
      expect(await told()).toBe(3);
    } finally { c.close(); }
  });
});

describe("a finding leaves with its company, and when nobody has found it for a year", () => {
  it("the purge names the table, and the daily job keeps a finding that still stands", async () => {
    expect(EDGE_TENANT_TABLES).toContain("security_findings");
    const sql = await cloudSql();
    const at = (d: string) => new Date(`${d}T10:00:00.000Z`);
    const f = (tenant: string) => ({ tenant, what: "keylog_bad_head", key: { n: 1 }, event: { kind: "integrity.alarm" as const, tenant, actor: "purser", detail: {} } });
    await recordFinding(sql, f("t_gone"), at("2025-06-01"));
    await recordFinding(sql, f("t_stands"), at("2025-06-01"));
    await recordFinding(sql, f("t_stands"), at("2026-12-20"));
    await pruneSecurityLog(sql, at("2026-12-22"));
    expect((await sql.all<{ tenant_id: string }>("SELECT tenant_id FROM security_findings")).map((r) => r.tenant_id)).toEqual(["t_stands"]);
  });
});
