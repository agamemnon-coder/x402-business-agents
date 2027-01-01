// "Ask for the key" in Teams (cloud/node-host/azure/teamsCall.ts): first that the small tie of somebody who only asks opens nothing else, now and
// after they become more; that nobody answers there; and who may show these pages in a frame. Then that it is the core's own question
// (test/ask-key.test.ts). Microsoft is a stand-in: nothing of this ran in a real Teams. Made-up people, no network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { teamsTables } from "../cloud/node-host/azure/teams.js";
import { KEY_CHANNELS } from "../cloud/src/askKey.js";
import { addPerson, ORIGIN, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { ANNA, BORIS, FakeTeams, invoice, tie, withTeams, wordsOf } from "./support/fakeTeams.js";

let c: TestCloud, ms: FakeTeams, t: Awaited<ReturnType<typeof withTeams>>, A: TestTenant, B: TestTenant, tom: TestPerson, anna: TestPerson;
beforeEach(async () => {
  c = testCloud(); c.clock.now = new Date("2026-11-10T13:59:00Z"); ms = await new FakeTeams().init(); t = await withTeams(c, ms); A = await c.tenant("company-a"); B = await c.tenant("company-b");
  tom = await addPerson(c, "company-a", A.session, "clerk", "Tom de Wit"); anna = await addPerson(c, "company-a", A.session, "cfo", "Anna Visser"); await c.env.sql.run("UPDATE users SET language = 'en'", []); await invoice(c, A.id, "AP-1"); c.clock.now = new Date(c.clock.now.getTime() + 60_000);
}, 60_000);
afterEach(() => { delete KEY_CHANNELS.teams; t.off(); c.close(); });
const as = (p: TestPerson) => ({ ...A, session: p.session, ownerPasskey: p.passkey }) as TestTenant;
const call = async (method: string, path: string, who: string, body?: object) => c.req(method, path, { headers: { authorization: `Bearer ${await ms.tabToken(who)}` }, ...(body ? { body } : {}) });
const ask = (who = BORIS) => call("POST", "/v1/teams/its-me", who, { person: anna.id });

describe("a tie that only asks", () => {
  it("is anybody's who signed in, with their passkey; it says so, and every owner is told that it reads nothing", async () => {
    expect((await c.req("POST", "/v1/teams/tie", { key: tom.session, body: {} })).status).toBe(403); expect((await c.req("POST", "/v1/teams/tie", { key: A.key, body: {} })).status).toBe(403);
    const r = await tie(c, ms, as(tom), BORIS); expect([r.status, r.json.asks_only, (r.json.me as { asks_only: boolean }).asks_only]).toEqual([201, true, true]); expect((await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE kind LIKE 'teams.%'")).map((e) => e.kind)).toEqual(["teams.asks"]);
  });
  it("opens no list, no invoice, no figure, no question of the bot's and no message: as if there were no tie", async () => {
    await tie(c, ms, as(tom), BORIS); for (const p of ["/v1/teams/mine", "/v1/teams/mine/AP-1"]) { const r = await call("GET", p, BORIS); expect([r.status, r.json.code], p).toEqual([403, "not_tied"]); }
    for (const p of ["/v1/teams/outlook/me", "/v1/teams/outlook/cells", "/v1/teams/outlook/open"]) expect((await c.req("GET", p, { headers: { authorization: `Bearer ${await ms.tabToken(BORIS, { azp: "93d53678-613d-4013-afc1-62e9e444a0a5" })}` } })).status, p).toBe(403);
    await c.req("POST", "/v1/teams/bot", { headers: { authorization: `Bearer ${await ms.botToken()}` }, body: ms.activity("/due", {}, BORIS) }); expect(wordsOf(ms.there(BORIS)[0]!)).toContain("I do not know you yet");
    expect((await c.req("POST", "/v1/teams/notices", { key: tom.session, headers: await stepUpHeaders(c, tom.session, tom.passkey), body: { on: true } })).status).toBe(403);
  });
  it("asks without an amount, and reads none: what the records say of a sum is for whoever reads them in Purser", async () => {
    await tie(c, ms, as(tom), BORIS); const r = await call("POST", "/v1/teams/its-me", BORIS, { person: anna.id, amount: "1309" }); expect([r.status, r.json.money]).toEqual([201, null]); expect(await c.env.sql.first("SELECT amount FROM key_checks")).toEqual({ amount: null }); expect((await call("GET", "/v1/teams/its-me", BORIS)).json.amount).toBe(false);
    await call("POST", `/v1/teams/its-me/${r.json.id as string}`, BORIS, { do: "back" }); const own = (await c.req("POST", "/v1/its-me", { key: tom.session, body: { person: anna.id, amount: "1309" } })).json as { id: string; money: object }; expect(own.money).toMatchObject({ says: "waits" }); expect((await call("GET", `/v1/teams/its-me/${own.id}`, BORIS)).json.money).toBeNull(); expect((await call("GET", "/v1/teams/its-me", BORIS)).json.asks).toMatchObject({ id: own.id, money: null });
    await tie(c, ms, A); expect((await call("GET", "/v1/teams/its-me", ANNA)).json.amount).toBe(true);
  });
  it("gives nothing more when that person becomes the CFO or an owner: that takes a tie of its own", async () => {
    await tie(c, ms, as(tom), BORIS); for (const role of ["cfo", "owner"]) { await c.env.sql.run("UPDATE users SET role = ? WHERE id = ?", [role, tom.id]); await t.round(); expect((await call("GET", "/v1/teams/mine", BORIS)).status).toBe(403); } expect((await ask()).status).toBe(201);
  });
  it("and an owner's tie is none any more once they are no owner: not even to ask", async () => { await tie(c, ms, A); await c.env.sql.run("UPDATE users SET role = 'clerk' WHERE id = ?", [A.owner]); expect((await ask(ANNA)).status).toBe(403); await t.round(); expect(await c.env.sql.all("SELECT 1 FROM teams_ties")).toEqual([]); });
  it("ends with the person's access, their passkey, its days, or a press; somebody else's cannot be ended by it", async () => {
    await tie(c, ms, A); await tie(c, ms, as(tom), BORIS); expect((await c.req("DELETE", `/v1/teams/tie/${A.owner}`, { key: tom.session })).status).toBe(403); expect((await c.req("DELETE", `/v1/teams/tie/${tom.id}`, { key: tom.session })).json).toEqual({ asks_only: true, me: null }); expect((await ask()).status).toBe(403);
    for (const end of ["UPDATE teams_ties SET until = 1 WHERE asks_only = 1", "DELETE FROM credentials WHERE user_id = (SELECT user_id FROM teams_ties WHERE asks_only = 1)"]) { await tie(c, ms, as(tom), BORIS); await c.env.sql.run(end); expect((await ask()).status).toBe(403); await t.round(); expect(await c.env.sql.all("SELECT 1 FROM teams_ties WHERE asks_only = 1")).toEqual([]); }
  });
});

describe("the panel", () => {
  it("nobody without Teams' own token for a tied account; an owner too, and each only their own question", async () => {
    for (const k of ["", A.key, A.session, tom.session]) expect((await c.req("GET", "/v1/teams/its-me", { key: k })).status).toBe(401); expect((await ask()).status).toBe(403);
    await tie(c, ms, A); await tie(c, ms, as(tom), BORIS); const { id } = (await ask()).json as { id: string }; expect((await call("GET", `/v1/teams/its-me/${id}`, BORIS)).json).toMatchObject({ state: "open", person: "Anna Visser" }); expect((await call("GET", `/v1/teams/its-me/${id}`, ANNA)).status).toBe(404); expect((await ask(ANNA)).status).toBe(409);
  });
  it("there is no way to answer in Teams: no such route, no passkey on its pages, and its token answers nothing", async () => {
    await tie(c, ms, as(tom), BORIS); await ask(); const { answer_id } = (await c.env.sql.first<{ answer_id: string }>("SELECT answer_id FROM key_checks"))!; expect(t.routes.filter((r) => r.method === "POST" && /its-me/.test(r.path)).map((r) => r.path)).toEqual(["/v1/teams/its-me", "/v1/teams/its-me/{id}"]);
    for (const p of ["/v1/teams/call", `/v1/teams/call/stage?id=${"A".repeat(32)}`]) { const r = await c.fetch(`${ORIGIN}${p}`), h = await r.text(); expect(h).not.toContain("navigator.credentials"); expect(h).not.toContain(answer_id); expect(r.headers.get("content-security-policy")).toMatch(/frame-ancestors [^;]*teams/); expect(r.headers.get("content-security-policy")).not.toMatch(/unsafe/); }
    expect((await call("POST", `/v1/its-me/answer/${answer_id}`, BORIS, { answer: "not_me", code: "", credential_id: "x", assertion: { authenticatorData: "", clientDataJSON: "", signature: "" } })).status).toBe(401); expect((await c.fetch(`${ORIGIN}/key/a/${answer_id}`)).headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
  it("the stage takes an id and nothing else", async () => { for (const q of ["", "?id=x", "?id=%3Cscript%3E", `?id=${"A".repeat(20)}"`]) expect((await c.fetch(`${ORIGIN}/v1/teams/call/stage${q}`)).status, q).toBe(404); });
});

describe("the message in Teams to whoever is asked", () => {
  it("only with their messages on; also in their quiet hours; without the digits, with one link to answer on", async () => {
    KEY_CHANNELS.teams = t.asks!; await tie(c, ms, as(tom), BORIS); expect((await ask()).json.told).toEqual([]); await tie(c, ms, as(anna), ANNA); c.clock.now = new Date(c.clock.now.getTime() + 181_000); expect((await ask()).json.told).toEqual([]);
    await c.req("POST", "/v1/teams/notices", { key: anna.session, headers: await stepUpHeaders(c, anna.session, anna.passkey), body: { on: true, quiet_from: "14:00", quiet_to: "18:00", summary_at: null } }); const n = ms.there().length; c.clock.now = new Date(c.clock.now.getTime() + 181_000);
    expect((await ask()).json.told).toEqual(["teams"]); const m = ms.there()[n]!, { code, answer_id } = (await c.env.sql.first<{ code: string; answer_id: string }>("SELECT code, answer_id FROM key_checks WHERE state = 'open'"))!;
    expect(wordsOf(m)).toMatch(/^Tom de Wit asks: is this you, in this call, now\?\nAnswer within three minutes/); expect(wordsOf(m)).not.toContain(code); expect(m.activity.attachments[0]!.content.actions).toEqual([{ type: "Action.OpenUrl", title: "Answer in Purser", url: `${ORIGIN}/key/a/${answer_id}` }]);
  });
  it("another company's question reaches nobody here", async () => { KEY_CHANNELS.teams = t.asks!; await tie(c, ms, as(anna), ANNA); expect(await t.asks!({ tenantId: B.id, person: anna.id, asks: "X", url: ORIGIN, ends: "", now: c.clock.now })).toBe(false); });
});

describe("a server that made its tables before", () => {
  it("gets the columns that came later, once, and keeps the ties and chats it has; two at once do not trip", async () => {
    const { sql } = c.env; for (const t of ["teams_ties", "teams_rooms"]) await sql.run(`DROP TABLE ${t}`);
    await sql.run("CREATE TABLE teams_ties (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, directory TEXT NOT NULL, person TEXT NOT NULL, name_sealed TEXT, tied_at TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (tenant_id, user_id), UNIQUE (directory, person)) WITHOUT ROWID");
    await sql.run("CREATE TABLE teams_rooms (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, id TEXT NOT NULL, chat TEXT NOT NULL UNIQUE, service TEXT NOT NULL, added_at INTEGER NOT NULL, tied_at INTEGER, day TEXT, bills TEXT, activity TEXT, says_sha256 TEXT, trouble TEXT, not_before INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, id)) WITHOUT ROWID");
    await sql.run("INSERT INTO teams_ties VALUES (?, ?, 'd', 'p', NULL, ?, ?)", [A.id, A.owner, c.clock.now.toISOString(), c.clock.now.getTime() + 86_400_000]); await sql.run("INSERT INTO teams_rooms (tenant_id, user_id, id, chat, service, added_at) VALUES (?, ?, 'r', 'ch', 's', 1)", [A.id, A.owner]);
    await Promise.all([teamsTables(sql), teamsTables(sql)]); await teamsTables(sql); expect(await sql.first("SELECT user_id, asks_only FROM teams_ties")).toEqual({ user_id: A.owner, asks_only: 0 }); expect(await sql.first("SELECT id, name FROM teams_rooms")).toEqual({ id: "r", name: null });
    await sql.run("DELETE FROM teams_ties"); await sql.run("DELETE FROM teams_rooms"); await tie(c, ms, A); await tie(c, ms, as(tom), BORIS); expect((await call("GET", "/v1/teams/mine", ANNA)).status).toBe(200); expect((await call("GET", "/v1/teams/mine", BORIS)).status).toBe(403); expect((await ask()).status).toBe(201);
  });
});
