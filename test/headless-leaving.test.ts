// What a person's or a company's leaving ends in Headless Purser (22 Dec 2026, review of the joined work, finding 27):
// the devices that get a push ("N waiting for your Face ID") go with the person's erasure and with the company; the
// company's Slack and Teams links, its ask address and its auditors' links answer nothing once it is closed, and the
// workspace can be linked by another company. A deactivated person's device is told nothing. Made-up keys and companies.
import { createHmac, createECDH, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { receiveAskMail, slackCommand, teamsMessage } from "../cloud/src/headless/channels.js";
import { pushWaiting } from "../cloud/src/headless/push.js";
import { closeTenant, eraseUser } from "../cloud/src/privacy.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, a: TestTenant, b: TestTenant, cfo: TestPerson;
const TEAM = "T0NORTHWIND";
const SLACK = "slack-signing-secret-for-tests-only";
const TEAMS = Buffer.from("teams-outgoing-token-for-tests-0123456789").toString("base64");

beforeEach(async () => {
  c = testCloud();
  a = await c.tenant("northwind");
  b = await c.tenant("other-co");
  cfo = await addPerson(c, "northwind", a.session, "cfo", "Casey CFO");
});
afterEach(() => c.close());

function keyPair(): { pub: string; priv: string } {
  const k = createECDH("prime256v1");
  k.generateKeys();
  return { pub: k.getPublicKey().toString("base64url"), priv: k.getPrivateKey().toString("base64url") };
}
/** A device of this person subscribes, as the app does it. */
async function device(session: string, name: string): Promise<string> {
  const r = await c.req("POST", "/v1/headless/push/subscriptions", { key: session, body: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: keyPair().pub, auth: randomBytes(16).toString("base64url") } } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.id as string;
}
const link = async (session: string, channel: "slack" | "teams", external_id: string) => c.req("POST", "/v1/headless/channels", { key: session, headers: await stepUpHeaders(c, session, (session === a.session ? a : b).ownerPasskey), body: { channel, external_id } });
const rows = (table: string, tenantId: string) => c.env.sql.all<{ id: string; user_id?: string }>(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY id`, [tenantId]);

/** Slack gives every command its own trigger_id, so no two real ones have one signature. */
let commands = 0;
async function slack() {
  const ts = String(Math.floor(c.clock.now.getTime() / 1000));
  const body = new URLSearchParams({ team_id: TEAM, user_id: "U0CFO01", command: "/purser", text: "what is waiting", trigger_id: String(++commands) }).toString();
  const sig = `v0=${createHmac("sha256", SLACK).update(`v0:${ts}:${body}`).digest("hex")}`;
  return slackCommand({ sql: c.env.sql, origin: "https://cloud.test", slackSecret: SLACK }, new Headers({ "x-slack-request-timestamp": ts, "x-slack-signature": sig }), body, c.clock.now);
}
async function teams(id: string) {
  const body = JSON.stringify({ type: "message", id, timestamp: c.clock.now.toISOString(), text: "what is waiting", from: { id: "29:abc" } });
  const auth = `HMAC ${createHmac("sha256", Buffer.from(TEAMS, "base64")).update(body, "utf8").digest("base64")}`;
  return teamsMessage({ sql: c.env.sql, origin: "https://cloud.test", teamsTokens: { northwind: TEAMS } }, "northwind", new Headers({ authorization: auth }), body, c.clock.now);
}

describe("a person who is erased", () => {
  it("takes every push device of theirs along, also one they removed before; nobody else's", async () => {
    await device(cfo.session, "cfo-phone");
    const old = await device(cfo.session, "cfo-old-phone");
    expect((await c.req("POST", `/v1/headless/push/subscriptions/${old}/remove`, { key: cfo.session })).status).toBe(200);
    const owners = await device(a.session, "owner-phone"), others = await device(b.session, "other-phone");
    await eraseUser(c.env.sql, a.id, cfo.id, a.owner, c.clock.now);
    expect((await rows("headless_push_subs", a.id)).map((r) => r.id)).toEqual([owners]);
    expect((await rows("headless_push_subs", b.id)).map((r) => r.id)).toEqual([others]);
    const kept = await c.env.sql.first<{ detail: string }>("SELECT detail FROM erasures WHERE tenant_id = ? AND subject = ?", [a.id, cfo.id]);
    expect(kept?.detail).toContain("2 push device(s) deleted");
  });
});

describe("a person who is deactivated", () => {
  it("is told nothing on their device; once an owner reactivates them, they are again", async () => {
    await device(cfo.session, "cfo-phone");
    const asked: string[] = [];
    const { pub, priv } = keyPair();
    const env = { sql: c.env.sql, vapid: { publicKey: pub, privateKey: priv, subject: "mailto:test@purser.test" }, outbound: async (url: string) => { asked.push(url); return new Response(null, { status: 201 }); } };
    expect(await pushWaiting(env, a.id, 1, c.clock.now)).toMatchObject({ sent: 1 });
    await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = excluded.deactivated_at", [a.id, cfo.id, c.clock.now.toISOString(), c.clock.now.toISOString()]);
    expect(await pushWaiting(env, a.id, 1, c.clock.now)).toMatchObject({ sent: 0 });
    expect(asked).toHaveLength(1);
    await c.env.sql.run("UPDATE people_access SET deactivated_at = NULL WHERE tenant_id = ? AND user_id = ?", [a.id, cfo.id]);
    expect(await pushWaiting(env, a.id, 1, c.clock.now)).toMatchObject({ sent: 1 });
  });
});

describe("a company that leaves", () => {
  it("leaves no push device and no chat link behind; another company may link the workspace; the others keep theirs", async () => {
    await device(cfo.session, "cfo-phone");
    const others = await device(b.session, "other-phone");
    expect((await link(a.session, "slack", TEAM)).status).toBe(201);
    expect((await link(b.session, "teams", "other-team")).status).toBe(201);
    expect((await link(b.session, "slack", TEAM)).status).toBe(409);
    expect((await c.req("POST", "/v1/headless/email-senders", { key: a.session, headers: await stepUpHeaders(c, a.session, a.ownerPasskey), body: { email: "ap@supplier.example" } })).status).toBe(201);
    const s = await c.req("POST", "/v1/export/staged", { key: a.key });
    await c.fetch(s.json.manifest_url as string);
    const r = await c.req("POST", "/v1/offboarding", { key: a.session, body: { confirm: "northwind", export_id: s.json.id } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ hooks_removed: 2 });
    expect(await rows("headless_push_subs", a.id)).toEqual([]);
    expect(await rows("headless_channel_links", a.id)).toEqual([]);
    expect(await rows("headless_email_senders", a.id)).toEqual([]);
    expect((await rows("headless_push_subs", b.id)).map((x) => x.id)).toEqual([others]);
    expect(await rows("headless_channel_links", b.id)).toHaveLength(1);
    expect((await link(b.session, "slack", TEAM)).status).toBe(201);
  });
});

describe("a company that is closed", () => {
  const closedBefore = () => c.env.sql.run("UPDATE tenants SET closed_at = ?, purge_after = '2027-01-21' WHERE id = ?", [c.clock.now.toISOString(), a.id]);

  it("answers nothing in Slack, in Teams, by ask mail or on an auditor's link, also when it was closed before this and its rows are still there", async () => {
    await device(cfo.session, "cfo-phone");
    expect((await link(a.session, "slack", TEAM)).status).toBe(201);
    const audit = await c.req("POST", "/v1/headless/auditor-links", { key: a.session, headers: await stepUpHeaders(c, a.session, a.ownerPasskey), body: { days: 7, label: "Audit" } });
    const path = new URL(audit.json.url as string).pathname;
    const mail = { to: "northwind+asks@asks.test", from: "ap@supplier.example", raw: new TextEncoder().encode("From: ap@supplier.example\r\nTo: northwind+asks@asks.test\r\n\r\npay") };
    const asks = { sql: c.env.sql, origin: "https://cloud.test", mailDomain: "asks.test" };
    const { pub, priv } = keyPair();
    const push = () => pushWaiting({ sql: c.env.sql, vapid: { publicKey: pub, privateKey: priv, subject: "mailto:test@purser.test" }, outbound: async () => new Response(null, { status: 201 }) }, a.id, 1, c.clock.now);
    // Open: each answers.
    expect((await slack()).text).not.toMatch(/not linked/);
    expect(await teams("m-1")).toMatchObject({ type: "message" });
    expect((await c.req("GET", path)).status).toBe(200);
    expect(await receiveAskMail(asks, mail, c.clock.now)).toMatchObject({ outcome: "quarantined" });
    expect(await push()).toMatchObject({ sent: 1 });
    await closedBefore();
    expect((await slack()).text).toMatch(/not linked/);
    await expect(teams("m-2")).rejects.toMatchObject({ code: "bad_signature" });
    expect((await c.req("GET", path)).status).toBe(404);
    expect(await receiveAskMail(asks, mail, c.clock.now)).toEqual({ outcome: "ignored", reason: "no such company" });
    expect(await push()).toMatchObject({ sent: 0 });
    // And the workspace is free for the company that uses it now.
    expect((await link(b.session, "slack", TEAM)).status).toBe(201);
    expect((await slack()).text).not.toMatch(/not linked/);
  });

  it("closed without an offboarding, it keeps no push device and no chat link either; the other company keeps its own", async () => {
    await device(cfo.session, "cfo-phone");
    await device(b.session, "other-phone");
    expect((await link(a.session, "slack", TEAM)).status).toBe(201);
    expect((await link(b.session, "teams", "other-team")).status).toBe(201);
    await closeTenant(c.env.sql, a.id, c.clock.now);
    for (const t of ["headless_push_subs", "headless_channel_links"]) expect([t, (await rows(t, a.id)).length, (await rows(t, b.id)).length]).toEqual([t, 0, 1]);
  });
});
