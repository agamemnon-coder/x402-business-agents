// What one platform admin may not do to a company alone and in silence (cloud/src/platformActs.ts; P22-005, P08-040). Alone, a
// loosening act waits a day and every owner and CFO is told; a second named admin starts it at once; the same admin under a
// second key is not two, nor is one whose passkey is a day too new; an owner's stop holds; what tightens is never delayed;
// a row this cloud did not write starts nothing; and a freeze leaves a task that alarms when nobody looks back on it.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { ROUTES, startDueActs } from "../cloud/src/app.js";
import { alarmLookBacks, holderOf, LOOK_BACK_MS, LOOK_BACKS_SCHEMA, PLATFORM_WRITES } from "../cloud/src/platformActs.js";
import { companyMode } from "../cloud/src/pilot.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { addPerson, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const DAY = 86_400_000, b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
type Admin = { id: string; key: string; p: { pk: ReturnType<typeof softPasskey>; credential_id: string } };
let c: TestCloud, t: TestTenant, mails: { to: string; subject: string; text: string; waits?: true }[];

const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
async function admin(id: string): Promise<Admin> {
  const k = await newAdminKey({ id, scopes: ["tenants", "read", "recovery", "try"], days: 60, now: c.clock.now }), p = { pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) };
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } }), xy = (v: string) => Buffer.from(v.slice(2), "hex").toString("base64url");
  const r = await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, x: xy(p.pk.key.qx), y: xy(p.pk.key.qy), assertion: signInAssertion(p, ch.json.challenge as string) } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { id, key: k.key, p };
}
/** One platform call as this admin, with a fresh step-up. */
async function as(a: Admin, method: string, path: string, body?: unknown) {
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: a.key, body: { purpose: "step-up" } });
  const up = await c.req("POST", "/v1/admin/step-up", { key: a.key, body: { challenge_id: ch.json.challenge_id, credential_id: a.p.credential_id, assertion: signInAssertion(a.p, ch.json.challenge as string) } });
  return c.req(method, path, { key: a.key, headers: { [ADMIN_STEP_UP_HEADER]: up.json.step_up as string }, ...(body === undefined ? {} : { body }) });
}
const raise = (a: Admin, eur = 90_000) => as(a, "POST", `/v1/admin/tenants/${t.id}/pilot`, { day_eur: eur, reason: "They asked on the phone" });
const dayCents = async () => (await companyMode(c.env.sql, t.id))!.caps!.day_cents;
const events = async (kind: string) => (await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = ?", [t.id, kind])).map((e) => JSON.parse(e.detail_json) as Record<string, string>);

beforeEach(async () => {
  c = testCloud(); mails = [];
  c.env.alerts = { email: { send: async (m: { to: string; subject: string; text: string }) => { mails.push(m); return { ok: true, id: "x" }; } } } as never;
  t = await c.tenant("pilot-co", { sandbox: true, pilot: true });
  await c.env.sql.run("UPDATE users SET email = 'owner@pilot.example' WHERE tenant_id = ? AND id = ?", [t.id, t.owner]);
  c.env.adminPasskeys = "required";
});
afterEach(() => c.close());

describe("a platform act that loosens", () => {
  it("alone it waits a day, the owners are told with no link in it, asked twice it waits once, and then it starts by itself", async () => {
    const max = await admin("max-2026q4"), was = await dayCents(), r = await raise(max);
    expect(r.status, JSON.stringify(r.json)).toBe(202);
    const { id, starts_at } = r.json.waiting as { id: string; starts_at: string };
    expect(starts_at).toBe(new Date(c.clock.now.getTime() + DAY).toISOString());
    expect(await dayCents()).toBe(was);
    const told = mails.filter((m) => m.subject.includes("starts in a day"));
    expect(told.map((m) => m.to)).toEqual(["owner@pilot.example"]);
    expect(told[0]!.text).toContain("They asked on the phone");
    expect(told[0]!.text).not.toMatch(/https?:/);
    expect((await raise(max)).json.waiting).toMatchObject({ id });
    // Nothing of it is a change a key proposed: no owner can confirm it there.
    expect((await c.req("GET", "/v1/changes", { key: t.session })).json.items ?? []).toEqual([]);
    later(DAY - 60_000);
    expect(await startDueActs(c.env, c.clock.now)).toEqual({ started: 0, refused: 0 });
    later(60_000);
    expect(await startDueActs(c.env, c.clock.now)).toEqual({ started: 1, refused: 0 });
    expect(await dayCents()).toBe(9_000_000);
    expect(await events("platform.act_started")).toMatchObject([{ change: id, started_by: "purser:wait_over" }]);
    expect(await startDueActs(c.env, c.clock.now)).toEqual({ started: 0, refused: 0 });
  });

  it("a second admin starts it at once; not the same one, not their second key, not one whose passkey is a day too new", async () => {
    const max = await admin("max-2026q4"), ann = await admin("ann-lee-1");
    later(DAY + 1000);
    const maxAgain = await admin("max-2027q1"), fresh = await admin("bob");
    later(DAY / 2);
    const id = ((await raise(max)).json.waiting as { id: string }).id, go = (a: Admin) => as(a, "POST", `/v1/admin/acts/${id}/confirm`, {});
    for (const a of [max, maxAgain, fresh]) {
      const no = await go(a);
      expect([a.id, no.status, no.json.code]).toEqual([a.id, 403, "not_second"]);
    }
    expect(await dayCents()).not.toBe(9_000_000);
    const items = (await as(ann, "GET", "/v1/admin/acts")).json.items as { id: string; second_admin: string | null }[];
    expect(items).toMatchObject([{ id, second_admin: null }]);
    // The platform's page draws the server's own lines, in both languages: who may start it has the button, the asker only the stop.
    const lines = async (a: Admin) => (await as(a, "GET", "/v1/admin/companies")).json.waits as { h?: object; say?: { en: string; nl: string }; do?: { path: string }[] }[];
    const day = (await dayCents())! / 100;
    expect((await lines(ann)).at(-1)).toMatchObject({ say: { en: `pilot-co test company: higher limits, starts {at}. Asked by max-2026q4. most a day (euro): ${day} to 90000.`, nl: expect.stringContaining("hogere grenzen") }, do: [{ path: `/v1/admin/acts/${id}/confirm` }, { path: `/v1/admin/acts/${id}/stop` }] });
    expect((await lines(max)).at(-1)!.do!.map((d) => d.path)).toEqual([`/v1/admin/acts/${id}/stop`]);
    const yes = await go(ann);
    expect(yes.status, JSON.stringify(yes.json)).toBe(200);
    expect(await dayCents()).toBe(9_000_000);
    expect(await events("platform.act_started")).toMatchObject([{ started_by: "platform:ann-lee-1" }]);
    // Once: neither again, nor by its own day.
    expect((await go(ann)).status).toBe(404);
    later(DAY);
    expect(await startDueActs(c.env, c.clock.now)).toEqual({ started: 0, refused: 0 });
  });

  it("an owner sees it on their own list and stops it for good; a viewer, a key and another company cannot", async () => {
    const max = await admin("max-2026q4");
    c.env.adminPasskeys = "registered";
    const other = await c.tenant("other-co", { sandbox: true }), viewer = await addPerson(c, "pilot-co", t.session, "viewer");
    c.env.adminPasskeys = "required";
    const id = ((await raise(max)).json.waiting as { id: string }).id;
    for (const key of [viewer.session, t.key]) expect((await c.req("POST", `/v1/waiting/${id}/stop`, { key })).status).toBe(403);
    expect((await c.req("POST", `/v1/waiting/${id}/stop`, { key: other.session })).status).toBe(404);
    expect((await c.req("GET", "/v1/waiting", { key: t.session })).json.items).toMatchObject([{ id, kind: "platform", what: "pilot_limits", asked_by_name: "Purser", can_confirm: false }]);
    const cannot = await c.req("POST", `/v1/waiting/${id}/confirm`, { key: t.session, body: { credential_id: "x", assertion: { authenticatorData: "x", clientDataJSON: "x", signature: "x" } } });
    expect(cannot.status).toBeGreaterThanOrEqual(400);
    expect((await c.req("POST", `/v1/waiting/${id}/stop`, { key: t.session })).status).toBe(200);
    later(DAY + 1000);
    expect(await startDueActs(c.env, c.clock.now)).toEqual({ started: 0, refused: 0 });
    expect(await dayCents()).not.toBe(9_000_000);
    expect(await events("platform.act_stopped")).toHaveLength(1);
  });

  it("a legal hold is released after its day, a pilot that itself asked to go on gets more time at once, and one that did not waits", async () => {
    const max = await admin("max-2026q4"), at = `/v1/admin/tenants/${t.id}`, longer = () => as(max, "POST", `${at}/pilot/window`, { days: 30, invoices: 100, reason: "They go on" });
    expect((await as(max, "POST", `${at}/legal-hold`, { reason: "order 12" })).status).toBeLessThan(300);
    expect((await as(max, "DELETE", `${at}/legal-hold`)).status).toBe(202);
    expect((await longer()).status).toBe(202);
    later(DAY + 1000);
    expect((await startDueActs(c.env, c.clock.now)).started).toBe(2);
    expect(await c.env.sql.all("SELECT * FROM legal_holds")).toEqual([]);
    await c.env.sql.run("INSERT INTO pilot_next (tenant_id, id, kind, reach, contact, by_user, at) VALUES (?, 'n1', 'go_on', 'mail', 'x', ?, ?)", [t.id, t.owner, c.clock.now.toISOString()]);
    expect((await longer()).status).toBe(200);
  });

  it("what was asked for before the platform tightened never undoes it: a lower limit and a newer legal hold stand", async () => {
    const max = await admin("max-2026q4"), at = `/v1/admin/tenants/${t.id}`;
    expect((await as(max, "POST", `${at}/legal-hold`, { reason: "order 12" })).status).toBeLessThan(300);
    expect([(await raise(max)).status, (await as(max, "DELETE", `${at}/legal-hold`)).status]).toEqual([202, 202]);
    later(60_000);
    expect((await as(max, "POST", `${at}/pilot`, { day_eur: 10 })).status).toBe(200);
    expect((await as(max, "POST", `${at}/legal-hold`, { reason: "order 13, another court" })).status).toBeLessThan(300);
    later(DAY);
    expect(await startDueActs(c.env, c.clock.now)).toEqual({ started: 0, refused: 2 });
    expect(await dayCents()).toBe(1000);
    expect(await c.env.sql.all("SELECT reason FROM legal_holds")).toEqual([{ reason: "order 13, another court" }]);
    expect((await events("platform.act_dropped")).map((e) => e.why)).toEqual(["changed_since", "changed_since"]);
  });

  it("an act of an admin whose key is gone by then starts nothing, by its day or by a second admin", async () => {
    const max = await admin("max-2026q4"), ann = await admin("ann-lee-1"), was = await dayCents();
    later(DAY + 1000);
    const id = ((await raise(max)).json.waiting as { id: string }).id;
    c.env.adminKeys = c.env.adminKeys!.split(",").filter((k) => !k.startsWith("max-")).join(",");
    expect((await as(ann, "POST", `/v1/admin/acts/${id}/confirm`, {})).status).toBe(409);
    expect([await dayCents(), (await events("platform.act_dropped")).map((e) => e.why)]).toEqual([was, ["admin_gone"]]);
  });

  it("the owners and the second admin read what exactly is asked, also when one act does two things", async () => {
    const max = await admin("max-2026q4"), day = (await dayCents())! / 100;
    const r = await as(max, "POST", `/v1/admin/tenants/${t.id}/pilot`, { pilot: false, day_eur: 90_000, reason: "They go on for good" });
    expect(r.status).toBe(202);
    const en = `most a day (euro): ${day} to 90000`;
    expect(mails.find((m) => m.subject.includes("starts in a day"))!.text).toContain(en);
    expect((await c.req("GET", "/v1/waiting", { key: t.session })).json.items).toMatchObject([{ what: "pilot_end_off", asks: { en, nl: `hoogste bedrag per dag (euro): ${day} naar 90000` } }]);
    expect((await as(max, "GET", "/v1/admin/acts")).json.items).toMatchObject([{ asks: { en }, say: { en: expect.stringContaining(en) } }]);
  });

  it("what tightens starts at once, also for one admin", async () => {
    const max = await admin("max-2026q4");
    const lower = await as(max, "POST", `/v1/admin/tenants/${t.id}/pilot`, { day_eur: 10 });
    expect([lower.status, await dayCents()]).toEqual([200, 1000]);
    expect((await as(max, "POST", `/v1/admin/tenants/${t.id}/legal-hold`, { reason: "order 12" })).status).toBeLessThan(300);
  });

  it("a row this cloud did not write, or one changed after it was asked, starts nothing; one too late is closed and told", async () => {
    const max = await admin("max-2026q4"), id = ((await raise(max)).json.waiting as { id: string }).id;
    await c.env.sql.run("UPDATE pending_changes SET body = replace(body, '90000', '900000') WHERE id = ?", [id]);
    later(DAY + 1000);
    expect(await startDueActs(c.env, c.clock.now)).toEqual({ started: 0, refused: 1 });
    expect(await dayCents()).not.toBe(90_000_000);
    expect(await events("platform.act_dropped")).toMatchObject([{ change: id, why: "tampered" }]);
    const late = ((await raise(max)).json.waiting as { id: string }).id;
    later(2 * DAY + 1000);
    expect(await startDueActs(c.env, c.clock.now)).toEqual({ started: 0, refused: 0 });
    expect((await events("platform.act_dropped")).at(-1)).toMatchObject({ change: late, why: "too_late" });
  });
});

describe("the list, and looking back", () => {
  it("names every platform write about one company, and nothing that is no route", () => {
    const writes = ROUTES.filter((r) => r.need === "platform" && r.method !== "GET" && r.path.startsWith("/v1/admin/tenants/{id}")).map((r) => `${r.method} ${r.path}`).sort();
    expect(Object.keys(PLATFORM_WRITES).sort()).toEqual(writes);
    for (const [k, v] of Object.entries(PLATFORM_WRITES)) expect(v.why.length, k).toBeGreaterThan(10);
    expect(["max-2026q4", "max-2027q1", "ann-lee-1", "ops", "2026"].map(holderOf)).toEqual(["max", "max", "ann-lee", "ops", "2026"]);
  });

  it("payments going on from a restored record wait too: nothing is accepted before its day, a stop holds, and a number that moved on is asked again", async () => {
    let seen = 7;
    const taken: number[] = [], max = await admin("max-2026q4"), path = `/v1/admin/tenants/${t.id}/gateway-record`, body = { kept: 7, reason: "restored after a lost disk" };
    c.env.awxGateway = { call: async () => ({ ok: false, status: 503, code: null, trace_id: null }), record: async () => seen, acceptRecord: async (a: { kept: number }) => { if (a.kept !== seen) return "the gateway has seen another checkpoint"; taken.push(a.kept); return null; } } as never;
    expect((await as(max, "POST", path, { ...body, kept: 6 })).status).toBe(409);
    const first = await as(max, "POST", path, body);
    expect([first.status, taken]).toEqual([202, []]);
    const up = mails.find((m) => m.text.includes("lets payments go on"))!;
    expect([up.to, up.waits]).toEqual(["owner@pilot.example", true]);
    expect((await c.req("POST", `/v1/waiting/${(first.json.waiting as { id: string }).id}/stop`, { key: t.session })).status).toBe(200);
    later(DAY + 1000);
    expect([await startDueActs(c.env, c.clock.now), taken]).toEqual([{ started: 0, refused: 0 }, []]);
    expect((await as(max, "POST", path, body)).status).toBe(202);
    later(DAY + 1000);
    expect([await startDueActs(c.env, c.clock.now), taken]).toEqual([{ started: 1, refused: 0 }, [7]]);
    expect(await events("payments.record_accepted")).toMatchObject([{ reason: body.reason, kept_checkpoint: "7" }]);
    expect((await as(max, "POST", path, body)).status).toBe(202);
    seen = 9;
    later(DAY + 1000);
    expect([await startDueActs(c.env, c.clock.now), taken]).toEqual([{ started: 0, refused: 1 }, [7]]);
  });

  it("a freeze starts at once, leaves one task, and alarms every day once three days went by", async () => {
    const max = await admin("max-2026q4"), freeze = (on: boolean) => as(max, "POST", "/v1/admin/freeze", { on, reason: "a strange payment" });
    expect((await freeze(true)).json.on).toBe(true);
    await freeze(true);
    await freeze(false);
    const [task, ...more] = (await as(max, "GET", "/v1/admin/look-backs")).json.items as { id: string; due_at: string; overdue: boolean }[];
    expect([more.length, task!.overdue, task!.due_at]).toEqual([0, false, new Date(c.clock.now.getTime() + LOOK_BACK_MS).toISOString()]);
    const alarms = async () => (await c.env.sql.all("SELECT * FROM security_log WHERE kind = 'integrity.alarm' AND detail_json LIKE '%look_back_overdue%'")).length;
    expect([await alarmLookBacks(c.env.sql, c.clock.now), await alarms()]).toEqual([0, 0]);
    later(LOOK_BACK_MS + 1000);
    expect([await alarmLookBacks(c.env.sql, c.clock.now), await alarms()]).toEqual([1, 1]);
    expect((await as(max, "POST", `/v1/admin/look-backs/${task!.id}`, { note: "ok" })).status).toBe(400);
    expect((await as(max, "POST", `/v1/admin/look-backs/${task!.id}`, { note: "It was a real attack; the key was changed." })).status).toBe(200);
    expect((await as(max, "POST", `/v1/admin/look-backs/${task!.id}`, { note: "A second story about it." })).status).toBe(404);
    later(DAY);
    expect(await alarmLookBacks(c.env.sql, c.clock.now)).toBe(0);
    for (const f of ["0155_platform_look_backs", "0001_init"]) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${LOOK_BACKS_SCHEMA};`);
  });
});
