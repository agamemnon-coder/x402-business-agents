// How a company closes (review of 21 Dec 2026): the database first, checked at commit, then the approval keys in its
// engine, with a stored marker until they are gone. Refusals first: under a legal hold (also one set while the close is
// under way), after an extension, and once it is no pilot any more, nothing of the company changes and its engine is
// never asked. An engine that fails is asked again until it answers; the company is closed all the while. An ended pilot
// is closed only two weeks after its owners were really told; the receipt ends whoever closed the company; and no company
// can take the name the purge reads as "already gone".
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pendingClosingKeys, dropClosedKeys } from "../cloud/src/closing.js";
import { CLOSE_DAYS, pilotsNotTold, runPilotEnds, type PilotEndEnv } from "../cloud/src/pilotEnd.js";
import { extendPilotWindow, pilotWindow } from "../cloud/src/pilotWindow.js";
import { OFFBOARD_GRACE_DAYS, offboardEndedPilot, purgeExpired } from "../cloud/src/privacy.js";
import type { Sql } from "../cloud/src/store.js";
import { signIn, stepUpHeaders, testCloud, twoRecoveryAdmins, type TestCloud, type TestTenant } from "./support/cloud.js";

const DAY = 86_400_000;
let c: TestCloud, p: TestTenant, t0: number, forgot: string[], away: boolean, mail: boolean, mails: string[];
const at = (days: number) => (c.clock.now = new Date(t0 + days * DAY));
const engine = ((id: string) => ({ forgetPasskey: async (u: string) => { if (away) throw new Error("the engine is away"); forgot.push(`${id}:${u}`); return { revoked: 1 }; }, wipe: async () => undefined })) as unknown as NonNullable<PilotEndEnv["engine"]>;
const env = (over: Partial<PilotEndEnv> = {}): PilotEndEnv => ({ sql: c.env.sql, origin: c.env.origin, retryDelayMs: 0, outbound: async () => new Response("{}", { status: 200 }), engine,
  alerts: { email: { name: "fake", send: async (m) => { if (mail) mails.push(m.subject); return { ok: mail, status: mail ? 200 : 503, retryable: !mail }; } } }, ...over });
const run = (days: number, over: Partial<PilotEndEnv> = {}) => runPilotEnds(env(over), at(days));
const closedAt = async () => (await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [p.id]))!.closed_at;
const hold = (sql: Sql = c.env.sql) => sql.run("INSERT INTO legal_holds (tenant_id, set_at, set_by, reason) VALUES (?, 'x', 'x', 'x')", [p.id]);
/** A database on which `what` happens just before the closing transaction commits: after every read, before the write. */
const between = (what: () => Promise<unknown>): Sql => new Proxy(c.env.sql, { get: (sql, name) => name !== "batch" ? Reflect.get(sql, name).bind(sql) as unknown : async (stmts: { sql: string }[]) => {
  if (stmts.some((s) => /UPDATE tenants SET closed_at/.test(s.sql))) await what();
  return sql.batch(stmts as Parameters<Sql["batch"]>[0]);
} });

beforeEach(async () => {
  c = testCloud();
  p = await c.tenant("pilot-co", { pilot: true });
  t0 = c.clock.now.getTime();
  forgot = []; mails = []; away = false; mail = true;
  await c.env.sql.run("UPDATE users SET email = 'owner@pilot.example' WHERE tenant_id = ?", [p.id]);
  await pilotWindow(c.env.sql, p.id, c.clock.now);
});
afterEach(() => c.close());

describe("an ended pilot that may not be closed keeps its approval keys", () => {
  it("under a legal hold", async () => {
    await run(30); await hold();
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 0 });
    expect(forgot).toEqual([]);
    expect(await closedAt()).toBeNull();
  });

  it("extended after the job read it", async () => {
    await run(30);
    expect(await run(30 + CLOSE_DAYS, { sql: between(() => extendPilotWindow(c.env.sql, p.id, { days: 60, invoices: 0 }, "platform:x", c.clock.now)) })).toMatchObject({ closed: 0 });
    expect(forgot).toEqual([]);
    expect(await closedAt()).toBeNull();
  });

  it("no pilot any more after the job read it", async () => {
    await run(30);
    expect(await run(30 + CLOSE_DAYS, { sql: between(() => c.env.sql.run("UPDATE company_modes SET pilot = 0 WHERE tenant_id = ?", [p.id])) })).toMatchObject({ closed: 0 });
    expect(forgot).toEqual([]);
    expect(await closedAt()).toBeNull();
  });

  it("a hold set between the read and the write wins: nothing is closed, nothing is erased", async () => {
    await run(30);
    expect(await offboardEndedPilot(between(() => hold()), { tenantId: p.id, endedBefore: new Date(t0 + 30 * DAY).toISOString(), now: at(60) })).toBeNull();
    expect(await closedAt()).toBeNull();
    expect(await c.env.sql.first("SELECT email FROM users WHERE tenant_id = ?", [p.id])).toEqual({ email: "owner@pilot.example" });
  });
});

describe("the engine's approval keys after the close", () => {
  it("an engine that is away is asked again on the next run and it ends; the company is closed all the while", async () => {
    await run(30);
    away = true;
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 1 });
    expect(await closedAt()).not.toBeNull();
    expect((await c.req("GET", "/v1/me", { key: p.key })).status).toBe(401);
    expect(await pendingClosingKeys(c.env.sql)).toEqual([p.id]);
    expect(await dropClosedKeys(env(), at(45))).toEqual({ tried: 1, done: 0 });
    away = false;
    expect(await dropClosedKeys(env(), at(45))).toEqual({ tried: 1, done: 1 });
    expect(forgot).toEqual([`${p.id}:${p.owner}`]);
    expect(await pendingClosingKeys(c.env.sql)).toEqual([]);
    expect(await dropClosedKeys(env(), at(46))).toEqual({ tried: 0, done: 0 });
  });

  it("a hold set after the close passes them by until it is released", async () => {
    await run(30); away = true; await run(30 + CLOSE_DAYS); away = false;
    await hold();
    expect(await dropClosedKeys(env(), at(45))).toEqual({ tried: 0, done: 0 });
    expect(forgot).toEqual([]);
    await c.env.sql.run("DELETE FROM legal_holds");
    expect(await dropClosedKeys(env(), at(46))).toEqual({ tried: 1, done: 1 });
  });
});

describe("a hold is read again for each company, just before its engine is asked", () => {
  it("one set on the second company while the first one's engine answers: the second engine is not asked", async () => {
    const q = await c.tenant("other-co");
    for (const id of [p.id, q.id]) {
      await c.env.sql.run("UPDATE tenants SET closed_at = 'x' WHERE id = ?", [id]);
      await c.env.sql.run("INSERT INTO closing_keys (tenant_id, since) VALUES (?, ?)", [id, id === p.id ? "1" : "2"]);
    }
    const asked: string[] = [];
    const holding = ((id: string) => ({ forgetPasskey: async () => {
      asked.push(id);
      await c.env.sql.run("INSERT OR IGNORE INTO legal_holds (tenant_id, set_at, set_by, reason) VALUES (?, 'x', 'x', 'x')", [q.id]);
      return { revoked: 1 };
    } })) as unknown as NonNullable<PilotEndEnv["engine"]>;
    expect(await dropClosedKeys({ sql: c.env.sql, engine: holding }, at(1))).toEqual({ tried: 1, done: 1 });
    expect(asked).toEqual([p.id]);
    expect(await c.env.sql.all("SELECT tenant_id FROM closing_keys")).toEqual([{ tenant_id: q.id }]);
  });

  it("one set while a company's own people are done: the next person's key stays, and the marker with it", async () => {
    await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, 'u_zz', 'Second', 'cfo', 'x')", [p.id]);
    await c.env.sql.run("UPDATE tenants SET closed_at = 'x' WHERE id = ?", [p.id]);
    await c.env.sql.run("INSERT INTO closing_keys (tenant_id, since) VALUES (?, 'x')", [p.id]);
    const asked: string[] = [];
    const holding = (() => ({ forgetPasskey: async (u: string) => { asked.push(u); await hold(); return { revoked: 1 }; } })) as unknown as NonNullable<PilotEndEnv["engine"]>;
    expect(await dropClosedKeys({ sql: c.env.sql, engine: holding }, at(1))).toEqual({ tried: 1, done: 0 });
    expect(asked).toHaveLength(1);
    expect(await c.env.sql.all("SELECT tenant_id FROM closing_keys")).toEqual([{ tenant_id: p.id }]);
  });
});

describe("POST /v1/close stores the same marker", () => {
  const closing = async () => c.req("POST", "/v1/close", { key: await signIn(c, "pilot-co", p.ownerPasskey), body: {} });
  it("an engine that is away: closed, the answer says the keys follow, and the next run drops them", async () => {
    c.env.engine = engine; away = true;
    expect((await closing()).json).toMatchObject({ approval_keys: "pending" });
    expect(await pendingClosingKeys(c.env.sql)).toEqual([p.id]);
    away = false;
    expect(await dropClosedKeys(env(), c.clock.now)).toEqual({ tried: 1, done: 1 });
    expect(forgot).toEqual([`${p.id}:${p.owner}`]);
  });

  it("closed under a legal hold: the marker waits and the engine is not asked", async () => {
    c.env.engine = engine;
    await hold();
    const r = await closing();
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ approval_keys: "pending" });
    expect(forgot).toEqual([]);
    expect(await c.env.sql.all("SELECT tenant_id FROM closing_keys")).toEqual([{ tenant_id: p.id }]);
  });
});

describe("an owner's offboarding keeps the same order", () => {
  const exported = async () => {
    const s = await c.req("POST", "/v1/export/staged", { key: p.key });
    await c.fetch(s.json.manifest_url as string);
    return s.json.id as string;
  };
  const offboard = async (id: string) => c.req("POST", "/v1/offboarding", { key: p.session, headers: await stepUpHeaders(c, p.session, p.ownerPasskey), body: { confirm: "pilot-co", export_id: id } });
  it("refused under a hold, also one set while it runs: no approval key is dropped", async () => {
    c.env.engine = engine;
    const id = await exported();
    await hold();
    expect((await offboard(id)).status).toBeGreaterThanOrEqual(400);
    await c.env.sql.run("DELETE FROM legal_holds");
    const real = c.env.sql;
    c.env.sql = between(() => hold(real));
    const r = await offboard(id);
    c.env.sql = real;
    expect(r.status, JSON.stringify(r.json)).toBeGreaterThanOrEqual(400);
    expect(await closedAt()).toBeNull();
    expect(forgot).toEqual([]);
  });

  it("an engine that is away: the company is closed, the answer says the keys follow, and the next run drops them", async () => {
    c.env.engine = engine; away = true;
    const r = await offboard(await exported());
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ approval_keys: "pending" });
    expect(await closedAt()).not.toBeNull();
    away = false;
    expect(await dropClosedKeys(env(), c.clock.now)).toEqual({ tried: 1, done: 1 });
  });
});

describe("told means that it arrived", () => {
  it("no e-mail, no other channel, no owner on the portal: tried again each run and never closed; the platform sees it", async () => {
    mail = false;
    await run(30);
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 0 });
    expect(await run(80)).toMatchObject({ closed: 0 });
    expect(await closedAt()).toBeNull();
    expect(await pilotsNotTold(c.env.sql)).toEqual([expect.objectContaining({ tenant_id: p.id, tries: 3 })]);
    const admins = await twoRecoveryAdmins(c);
    const seen = await c.req("GET", "/v1/admin/companies", { key: admins.first });
    expect(seen.json.pilots_not_told).toEqual([expect.objectContaining({ tenant_id: p.id, slug: "pilot-co", tries: 3 })]);
    // One event in the company's log for the end, however often the notice is tried.
    expect(await c.env.sql.all("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'pilot.ended'", [p.id])).toHaveLength(1);
    // The mail works again: told on day 81, closed two weeks after that and not before.
    mail = true;
    await run(81);
    expect(mails.length).toBeGreaterThan(0);
    expect(await pilotsNotTold(c.env.sql)).toEqual([]);
    expect(await run(80 + CLOSE_DAYS)).toMatchObject({ closed: 0 });
    expect(await run(81 + CLOSE_DAYS)).toMatchObject({ closed: 1 });
  });

  it("the portal's own notice counts only once an owner opened the portal after it; a key or another person does not", async () => {
    mail = false;
    await run(30);
    // The key the company's program uses reads the same answer: nobody saw it.
    await c.env.sql.run("UPDATE api_keys SET expires_at = '2099-01-01T00:00:00.000Z' WHERE tenant_id = ?", [p.id]);
    expect((await c.req("GET", "/v1/pilot/summary", { key: p.key })).json).toMatchObject({ ended: "days", closes_on: null });
    expect(await pilotsNotTold(c.env.sql)).toHaveLength(1);
    const owner = await signIn(c, "pilot-co", p.ownerPasskey);
    expect((await c.req("GET", "/v1/pilot/summary", { key: owner })).json).toMatchObject({ closes_on: new Date(t0 + (30 + CLOSE_DAYS) * DAY).toISOString().slice(0, 10) });
    expect(await pilotsNotTold(c.env.sql)).toEqual([]);
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 1 });
  });
});

describe("told counts only an active owner", () => {
  it("a Slack channel or a WhatsApp number alone does not: a channel is not an owner", async () => {
    mail = false;
    for (const [id, channel, target] of [["at_1", "slack", "https://hooks.slack.com/services/T0/B0/x"], ["at_2", "whatsapp", "+31600000000"]] as const) {
      await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, ?, ?, ?, 'x', 'x')", [p.id, id, channel, target]);
    }
    const posts: string[] = [];
    const over: Partial<PilotEndEnv> = { outbound: async (url) => { posts.push(url); return new Response("ok", { status: 200 }); } };
    await run(30, over);
    expect(posts.some((u) => u.startsWith("https://hooks.slack.com/"))).toBe(true);
    expect(await pilotsNotTold(c.env.sql)).toHaveLength(1);
    expect(await run(30 + CLOSE_DAYS, over)).toMatchObject({ closed: 0 });
    expect(await closedAt()).toBeNull();
  });

  it("a deactivated owner's address does not; an active owner's beside it does", async () => {
    await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, updated_at) VALUES (?, ?, 'x', 'x', 'x') ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = 'x'", [p.id, p.owner]);
    await run(30);
    expect(mails).toEqual([]); // They left: no company mail reaches them (24 Dec 2026).
    expect(await pilotsNotTold(c.env.sql)).toHaveLength(1);
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 0 });
    await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, email, created_at) VALUES (?, 'u_new', 'New owner', 'owner', 'new@pilot.example', 'x')", [p.id]);
    await run(50);
    expect(await pilotsNotTold(c.env.sql)).toEqual([]);
    expect(await run(50 + CLOSE_DAYS)).toMatchObject({ closed: 1 });
  });
});

describe("the receipt", () => {
  it("ends too when an owner closed the pilot, or the job stopped halfway", async () => {
    await run(30);
    const receipt = (await c.env.sql.first<{ receipt: string }>("SELECT receipt FROM pilot_end WHERE tenant_id = ?", [p.id]))!.receipt;
    const state = async () => (await c.req("GET", `/v1/pilot/deletion/${receipt}`)).json;
    expect((await c.req("POST", "/v1/close", { key: await signIn(c, "pilot-co", p.ownerPasskey), body: { confirm: "pilot-co" } })).status).toBe(200);
    expect(await state()).toMatchObject({ state: "open" });
    await run(31);
    expect(await state()).toMatchObject({ state: "closed", closed_on: at(30).toISOString().slice(0, 10) });
    const gone = at(31 + OFFBOARD_GRACE_DAYS + 1);
    expect(await purgeExpired(c.env.sql, c.env.blobs, gone)).toEqual([p.id]);
    await runPilotEnds(env(), gone);
    expect(await state()).toMatchObject({ state: "deleted" });
  });
});

describe("the name the purge reads as gone", () => {
  it("no company takes it: not when it is made, not when it is renamed", async () => {
    const admins = await twoRecoveryAdmins(c);
    for (const name of ["[purged]", "[swept]", " [Purged] "]) {
      const r = await c.req("POST", "/v1/company", { key: p.session, body: { name } });
      expect(r.status, name).toBe(400);
      expect((await c.req("POST", "/v1/admin/tenants", { key: admins.first, body: { slug: "sneaky", name, owner: { display_name: "S" } } })).status, name).toBe(400);
    }
    expect((await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [p.id]))!.name).not.toMatch(/purged|swept/i);
    expect((await c.req("POST", "/v1/company", { key: p.session, body: { name: "Purged Pears B.V." } })).status).toBe(200);
  });
});

describe("the scheduled job", () => {
  it("drops the keys of closed companies on both crons, also during the platform freeze; pilots end only outside it", () => {
    const src = readFileSync(new URL("../cloud/src/worker.ts", import.meta.url), "utf8");
    const guard = src.slice(src.indexOf("=== GUARD_CRON"), src.indexOf("\n", src.indexOf("=== GUARD_CRON")));
    expect(guard).toContain("await closedKeys();");
    const daily = src.slice(src.indexOf(guard) + guard.length);
    expect(daily.indexOf("await closedKeys();")).toBeGreaterThan(0);
    expect(daily.indexOf("await closedKeys();")).toBeLessThan(daily.indexOf("if (frozen) {"));
    expect(daily.indexOf("await pilotEnds();")).toBeGreaterThan(daily.indexOf("if (frozen) {"));
  });
});
