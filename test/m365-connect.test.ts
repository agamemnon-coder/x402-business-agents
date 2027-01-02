// Microsoft 365 on the Node host: who may connect it, what is kept of it and how it ends (cloud/node-host/azure/m365.ts,
// m365Connection.ts, m365Settings.ts). The refusals first. Microsoft is a stand-in (./support/fakeMicrosoft.ts); no network.
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { M365_NAMES, M365SettingsRefused, readM365Settings } from "../cloud/node-host/azure/m365Settings.js";
import { z } from "zod";
import { fileD1 } from "../cloud/node-host/d1.js";
import { M365_TABLES, startM365 } from "../cloud/node-host/azure/m365.js";
import { FILE_TABLES } from "../cloud/node-host/azure/m365Files.js";
import { MAIL_TABLES } from "../cloud/node-host/azure/m365Mail.js";
import { Graph } from "../cloud/node-host/azure/m365Graph.js";
import { consolePage, MORE_IN_CONSOLE } from "../cloud/src/console.js";
import { NOTICE_WORDS } from "../cloud/src/ownerNotice.js";
import { NEVER_ASKED } from "../src/workplace/oauth.js";
import { openApi, ROUTES } from "../cloud/src/app.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { addPerson, ORIGIN, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { APP, connect, DIRECTORY, FakeMicrosoft, SETTINGS, withM365, type Account } from "./support/fakeMicrosoft.js";

let c: TestCloud, ms: FakeMicrosoft, m: Awaited<ReturnType<typeof withM365>>, A: TestTenant, B: TestTenant, anna: Account, up: Record<string, string>;
beforeEach(async () => {
  c = testCloud();
  ms = await new FakeMicrosoft().init();
  m = await withM365(c, ms);
  A = await c.tenant("company-a"); B = await c.tenant("company-b");
  anna = ms.account("aaaaaaaa-0000-4000-8000-000000000001", "invoices@made-up.example");
  up = await stepUpHeaders(c, A.session, A.ownerPasskey);
});
afterEach(() => { m.off(); c.close(); vi.restoreAllMocks(); });
/** The access token is at its end, and the owner signs in again. */
const later = async () => { c.clock.now = new Date(c.clock.now.getTime() + 56 * 60_000); A.session = await signIn(c, "company-a", A.ownerPasskey); };
const row = (t: TestTenant) => c.env.sql.first<Record<string, string | number | null>>("SELECT * FROM m365_connections WHERE tenant_id = ?", [t.id]);
const start = (t = A, headers = up, parts = ["mail"]) => c.req("POST", "/v1/m365/connect", { key: t.session, headers, body: { parts } });
const state = async (t = A) => (await c.req("GET", "/v1/m365", { key: t.session })).json as { connection: { status: string; account: string | null; parts: string[]; ended_reason: string | null }; last_run: { trouble: string | null } | null };

describe("its settings", () => {
  const good = { [M365_NAMES.tenant]: DIRECTORY, [M365_NAMES.client]: APP, [M365_NAMES.secret]: "a-made-up-client-secret" };
  it("none of them: off; all of them: on", () => {
    expect(readM365Settings({ PATH: "/bin" })).toBeNull();
    expect(readM365Settings(good)).toEqual(SETTINGS);
    expect(readM365Settings({ ...good, [M365_NAMES.secret]: "", [M365_NAMES.identity]: APP })).toEqual({ ...SETTINGS, proof: { identity: APP } });
    expect(readM365Settings({ ...good, [M365_NAMES.tenant]: "organizations" })?.tenant).toBe("organizations");
  });
  it.each([
    ["the directory missing", { [M365_NAMES.tenant]: "" }, "PURSER_AZURE_M365_TENANT is not set"],
    ["any private account let in", { [M365_NAMES.tenant]: "common" }, "PURSER_AZURE_M365_TENANT is not a directory's id"],
    ["the application missing", { [M365_NAMES.client]: "" }, "PURSER_AZURE_M365_CLIENT_ID is not set"],
    ["no proof", { [M365_NAMES.secret]: "" }, "PURSER_AZURE_M365_CLIENT_SECRET or PURSER_AZURE_M365_IDENTITY is not set"],
    ["two proofs", { [M365_NAMES.identity]: APP }, "both set"],
    ["the secret's id in place of the secret", { [M365_NAMES.secret]: APP }, "its id is not the secret"],
  ])("%s refuses the start, with the name and no value", (_what, change, words) => {
    const e = (() => { try { readM365Settings({ ...good, ...change }); return null; } catch (x) { return x as Error; } })();
    expect(e).toBeInstanceOf(M365SettingsRefused);
    expect(e!.message).toContain(words);
    expect(e!.message).not.toContain("a-made-up-client-secret");
    expect(e!.message).not.toContain(APP);
  });
});

describe("who may connect", () => {
  it("not a key, not a CFO or a bookkeeper, and not an owner without a fresh passkey", async () => {
    expect((await c.req("POST", "/v1/m365/connect", { key: A.key, headers: up, body: { parts: ["mail"] } })).status).toBe(403);
    for (const role of ["cfo", "accountant"] as const) {
      const p = await addPerson(c, "company-a", A.session, role);
      expect((await c.req("GET", "/v1/m365", { key: p.session })).status, role).toBe(403);
      expect((await c.req("POST", "/v1/m365/connect", { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey), body: { parts: ["mail"] } })).status, role).toBe(403);
    }
    expect(await start(A, {})).toMatchObject({ status: 403, json: { code: "step_up_required" } });
    expect(ms.calls).toEqual([]);
  });
  it("not another role either if a session of one ever had the owner's scopes, nor an owner signed in another way", async () => {
    const route = m.routes.find((r) => r.method === "POST" && r.path === "/v1/m365/connect")!, caller = { tenantId: A.id, kind: "session", principal: "u", user: "u", scopes: new Set(["read", "admin", "approve"]) };
    for (const as of [{ role: "cfo" }, { role: "accountant" }, { role: "owner", via: "google" }, { role: "owner", user: null }]) {
      const c2 = { env: c.env, req: new Request(`${ORIGIN}/v1/m365/connect`, { method: "POST", headers: up }), url: new URL(ORIGIN), now: c.clock.now, params: [], caller: { ...caller, ...as }, db: null, audit: {} } as unknown as Parameters<typeof route.run>[0];
      await expect(route.run(c2), JSON.stringify(as)).rejects.toMatchObject({ status: 403 });
    }
  });
  it("nobody without signing in", async () => {
    for (const r of m.routes.filter((x) => x.need !== "public")) expect((await c.req(r.method, r.path.replace("{month}", "2026-11"), r.method === "POST" ? { body: {} } : {})).status, r.path).toBe(401);
  });
  it("not a company whose agreement is not recorded", async () => {
    const P = await c.tenant("no-agreement", { pilot: true, agreement: false });
    const r = await start(P, await stepUpHeaders(c, P.session, P.ownerPasskey));
    expect(r.status).toBe(403);
    expect(ms.calls).toEqual([]);
  });
  it("Microsoft is asked for the one right of each part, for one directory, with PKCE and a nonce", async () => {
    const u = new URL((await start(A, up, ["mail"])).json.url as string);
    expect(u.origin + u.pathname).toBe(`https://login.microsoftonline.com/${DIRECTORY}/oauth2/v2.0/authorize`);
    expect(u.searchParams.get("scope")).toBe("openid profile offline_access https://graph.microsoft.com/Mail.Read");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/v1/m365/callback`);
    expect(u.searchParams.get("nonce")!.length).toBeGreaterThan(30);
    const all = new URL((await start(A, up, ["mail", "onedrive", "sharepoint"])).json.url as string).searchParams.get("scope")!.split(" ");
    for (const broad of NEVER_ASKED) expect(all).not.toContain(broad);
    expect(all.filter((s) => s.includes("graph"))).toEqual(["Mail.Read", "Files.ReadWrite.AppFolder", "Sites.Selected"].map((s) => `https://graph.microsoft.com/${s}`));
  });
});

describe("coming back from Microsoft", () => {
  it("the code goes to the console in the part of the address no server sees, and only if it looks like one", async () => {
    const back = async (q: string) => (await c.req("GET", `/v1/m365/callback?${q}`)).res.headers.get("location")!;
    expect(await back("code=0.AX%21a*b&state=0123456789abcdefghij")).toBe(`${ORIGIN}/#/connections?m365=back&code=0.AX%21a*b&state=0123456789abcdefghij`);
    expect(await back("error=access_denied&error_description=%3Cscript%3E")).toBe(`${ORIGIN}/#/connections?m365=refused`);
    expect(await back("code=a%0Ab&state=0123456789abcdefghij")).toBe(`${ORIGIN}/#/connections?m365=refused`);
  });
  it("a state is good once, for ten minutes, and only for the owner and the company that asked", async () => {
    const answer = ms.allow((await start()).json.url as string, anna);
    expect((await c.req("POST", "/v1/m365/finish", { key: B.session, body: answer })).status).toBe(400);
    // Spent by that attempt: whoever tries another's state ends it.
    expect((await c.req("POST", "/v1/m365/finish", { key: A.session, body: answer })).status).toBe(400);
    const second = await addPerson(c, "company-a", A.session, "owner"), theirs = ms.allow((await start()).json.url as string, anna);
    expect((await c.req("POST", "/v1/m365/finish", { key: second.session, body: theirs })).status).toBe(400);
    const late = ms.allow((await start()).json.url as string, anna);
    c.clock.now = new Date(c.clock.now.getTime() + 11 * 60_000);
    expect((await c.req("POST", "/v1/m365/finish", { key: A.session, body: late })).status).toBe(400);
    expect(await row(A)).toBeNull();
  });
  it.each([
    ["another application", (x: Record<string, unknown>) => ({ ...x, aud: "ffffffff-0000-4000-8000-000000000000" })],
    ["another directory", (x: Record<string, unknown>) => ({ ...x, tid: "99999999-0000-4000-8000-000000000000", iss: "https://login.microsoftonline.com/99999999-0000-4000-8000-000000000000/v2.0" })],
    ["another sign-in", (x: Record<string, unknown>) => ({ ...x, nonce: "another" })],
    ["nobody", (x: Record<string, unknown>) => ({ ...x, oid: undefined })],
  ])("an ID token for %s: nothing is kept", async (_what, tamper) => {
    const answer = ms.allow((await start()).json.url as string, anna);
    ms.tamper = tamper;
    expect((await c.req("POST", "/v1/m365/finish", { key: A.session, body: answer })).status).toBe(502);
    expect(await row(A)).toBeNull();
  });
  it("less than was asked: nothing is kept", async () => {
    const answer = ms.allow((await start()).json.url as string, anna, { less: true });
    expect((await c.req("POST", "/v1/m365/finish", { key: A.session, body: answer })).status).toBe(409);
    expect(await row(A)).toBeNull();
  });
});

describe("what is kept", () => {
  it("the tokens and the address are sealed for this company, and no answer or log holds one", async () => {
    const said: string[] = [];
    for (const f of ["log", "info", "warn", "error"] as const) vi.spyOn(console, f).mockImplementation((...a: unknown[]) => { said.push(a.join(" ")); });
    await connect(c, ms, A, anna);
    const r = (await row(A))!, whole = JSON.stringify(await c.env.sql.all("SELECT * FROM m365_connections"));
    expect(whole).not.toMatch(/access-\d|refresh-\d|made-up\.example/);
    for (const k of ["access_sealed", "refresh_sealed", "name_sealed"]) expect(r[k], k).toMatch(/^v4\./);
    const seen = await c.req("GET", "/v1/m365", { key: A.session });
    expect(seen.json.connection).toMatchObject({ status: "connected", account: "invoices@made-up.example", parts: ["mail"] });
    expect(JSON.stringify(seen.json) + said.join("\n") + JSON.stringify(await c.env.sql.all("SELECT * FROM security_events"))).not.toMatch(/access-\d|refresh-\d|a-made-up-client-secret/);
    // Moved into the other company's row it opens nothing there.
    await c.env.sql.run("INSERT INTO m365_connections SELECT ?, status, directory, person, name_sealed, parts, access_sealed, access_expires_at, refresh_sealed, ?, connected_at, version, ended_reason FROM m365_connections WHERE tenant_id = ?", [B.id, B.owner, A.id]);
    const before = ms.graphCalls().length;
    expect((await c.req("GET", "/v1/m365/folders", { key: B.session })).status).toBeGreaterThanOrEqual(400);
    expect(ms.graphCalls()).toHaveLength(before);
    expect((await state(B)).connection.account).toBeNull();
  });
  it("the other company sees nothing of it", async () => {
    await connect(c, ms, A, anna);
    expect((await state(B)).connection).toMatchObject({ status: "not_connected", account: null });
    expect((await c.req("GET", "/v1/m365/folders", { key: B.session })).status).toBe(409);
  });
  it("a token is renewed before its end, once for two that ask at once, and the old refresh token is replaced", async () => {
    await connect(c, ms, A, anna);
    const was = (await row(A))!.refresh_sealed;
    await later();
    const n = () => ms.calls.filter((x) => x.form.grant_type === "refresh_token").length;
    const both = await Promise.all([c.req("GET", "/v1/m365/folders", { key: A.session }), c.req("GET", "/v1/m365/folders", { key: A.session })]);
    expect(both.map((x) => x.status)).toEqual([200, 200]);
    expect(n()).toBe(1);
    expect((await row(A))!.refresh_sealed).not.toBe(was);
    expect(ms.calls.at(-1)!.redirect).toBe("error");
  });
  it("with a managed identity there is no secret: its token is the proof", async () => {
    m.off();
    m = await withM365(c, ms, { settings: { ...SETTINGS, proof: { identity: APP } }, proof: { get: async () => "identity-token", forget: () => {} } });
    await connect(c, ms, A, anna);
    const f = ms.calls.find((x) => x.form.grant_type === "authorization_code")!.form;
    expect(f).toMatchObject({ client_assertion: "identity-token", client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" });
    expect(f).not.toHaveProperty("client_secret");
    await expect(withM365(c, ms, { settings: { ...SETTINGS, proof: { identity: APP } }, proof: null })).rejects.toThrow("managed identity");
  });
});

describe("how it ends", () => {
  it("an owner disconnects: the tokens go, and a refresh that was under way brings nothing back", async () => {
    await connect(c, ms, A, anna);
    await later();
    let let_go = () => {}, asked = () => {};
    const at = new Promise<void>((ok) => { asked = ok; }), wait = new Promise<void>((ok) => { let_go = ok; }), real = ms.fetch;
    ms.fetch = async () => { throw new Error("not this one"); };
    m.off();
    m = await withM365(c, ms, { fetch: async (u, i) => { const r = await real(u, i); if (String(i.body).includes("refresh_token")) { asked(); await wait; } return r; } });
    const run = m.run(A.id);
    await at;
    const gone = await c.req("DELETE", "/v1/m365", { key: A.session });
    expect(gone.json).toMatchObject({ disconnected: true });
    expect(String(gone.json.note)).toContain("myapps.microsoft.com");
    let_go();
    await run;
    expect(await row(A)).toMatchObject({ status: "disconnected", access_sealed: null, refresh_sealed: null, name_sealed: null, ended_reason: "owner" });
    expect(ms.graphCalls()).toEqual([]);
  });
  it("Microsoft takes the refresh token no more: the connection ends, and every owner is told", async () => {
    await connect(c, ms, A, anna);
    ms.refresh.clear();
    await later();
    await m.round();
    expect((await state()).connection).toMatchObject({ status: "disconnected", ended_reason: "refused" });
    expect(await c.env.sql.all("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'm365.ended'", [A.id])).toHaveLength(1);
  });
  it("Purser's own registration refused, or no answer: the company's connection is kept", async () => {
    await connect(c, ms, A, anna);
    await later();
    for (const wrong of [() => new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 }), () => { throw new Error("down"); }]) {
      ms.wrong = (_m, u) => (u.hostname === "login.microsoftonline.com" ? wrong() : null);
      await m.run(A.id);
      expect(await state()).toMatchObject({ connection: { status: "connected" }, last_run: { trouble: "busy" } });
    }
    ms.wrong = null;
    await m.run(A.id);
    expect((await state()).last_run).toMatchObject({ trouble: null });
  });
  it("whoever connected it was deactivated: their mailbox is read no more", async () => {
    const second = await addPerson(c, "company-a", A.session, "owner");
    await connect(c, ms, { ...A, session: second.session, ownerPasskey: second.passkey }, anna);
    await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, '2026-11-08', '2026-11-08') ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = excluded.deactivated_at", [A.id, second.id]);
    const before = ms.graphCalls().length;
    await m.round();
    expect((await state()).connection).toMatchObject({ status: "disconnected", ended_reason: "person_left" });
    expect(ms.graphCalls()).toHaveLength(before);
  });
  it("a company that closed leaves nothing of it", async () => {
    await connect(c, ms, A, anna);
    await c.env.sql.run("UPDATE tenants SET closed_at = '2026-11-08' WHERE id = ?", [A.id]);
    await m.round();
    expect(await row(A)).toBeNull();
    expect(ms.graphCalls()).toEqual([]);
  });
  it("while the platform is frozen nothing is asked of Microsoft", async () => {
    await connect(c, ms, A, anna);
    await later();
    await setFreeze(c.env.sql, { on: true, by: "test", reason: "a test of the freeze", now: c.clock.now });
    const n = ms.calls.length;
    await m.round();
    expect(ms.calls).toHaveLength(n);
  });
});

it("a token goes to Graph and nowhere else, whatever address is asked", async () => {
  const asked: string[] = [], g = new Graph({ token: "t", fetch: async (u) => { asked.push(u); return new Response("{}"); } });
  for (const u of ["https://evil.example/v1.0/me", "https://graph.microsoft.com.evil.example/v1.0/me", "https://graph.microsoft.com@evil.example/v1.0/me", "http://graph.microsoft.com/v1.0/me", "https://graph.microsoft.com/beta/me", "/../beta/me", "me"]) await expect(g.json(u, z.object({})), u).rejects.toMatchObject({ kind: "invalid" });
  expect(asked).toEqual([]);
  await g.json("/me", z.object({}));
  expect(asked).toEqual(["https://graph.microsoft.com/v1.0/me"]);
});

it("switched on in a process: its tables, its routes, its card and its words, until the process stops", async () => {
  m.off();
  const file = new Database(":memory:"), n = ROUTES.length;
  file.exec("CREATE TABLE tenants (id TEXT, closed_at TEXT)");
  // A server that had these parts before the owners were told of what was missed: its tables get the column, and keep their rows.
  for (const t of [...MAIL_TABLES, ...FILE_TABLES]) file.exec(t.replace(/, to_tell TEXT/, ""));
  file.exec("INSERT INTO m365_mail (tenant_id, message_id, folder_id, state, found_at) VALUES ('t', 'm', 'f', 'filed', 'x')");
  try {
    const on = await startM365({ settings: SETTINGS, proof: null, everyMs: 5, bindings: { DB: fileD1(file, () => {}), ORIGIN, OAUTH_TOKEN_KEY: Buffer.alloc(32, 9).toString("base64"), ENGINE: {} } as never });
    expect(M365_TABLES.every((t) => file.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t))).toBe(true);
    expect(ROUTES.length - n).toBe(m.routes.length);
    for (const t of ["m365_mail", "m365_files"]) expect((file.pragma(`table_info(${t})`) as { name: string }[]).filter((x) => x.name === "to_tell")).toHaveLength(1);
    expect(file.prepare("SELECT message_id, to_tell FROM m365_mail").all()).toEqual([{ message_id: "m", to_tell: null }]);
    // Every notice it gives stands in words in the owners' list of what happened, in both languages, and in the page as it is sent.
    const kinds = Object.keys(NOTICE_WORDS).filter((k) => k.startsWith("m365.")), page = consolePage("n", { origin: ORIGIN, rpId: "x", mailDomain: "" });
    expect(kinds).toHaveLength(12);
    for (const k of kinds) { const [en, nl] = MORE_IN_CONSOLE.events[k]!; expect(en).toBe(NOTICE_WORDS[k]); expect(nl).not.toBe(en); for (const x of [en, nl]) expect(page).toContain(`"${k}":${JSON.stringify(x)}`); }
    expect(MORE_IN_CONSOLE.connections).toContain("function moreConnections");
    await new Promise((ok) => setTimeout(ok, 30));
    await on.stop();
  } finally { ROUTES.splice(n); MORE_IN_CONSOLE.connections = ""; MORE_IN_CONSOLE.events = {}; ROUTES.push(...m.routes); }
});

it("stopped as a part of the server, with the notices driving its clock: their round begins no company's turn any more", async () => {
  m.off();
  const file = new Database(":memory:"), n = ROUTES.length, turns: string[] = [], d1 = fileD1(file, () => {});
  file.exec("CREATE TABLE tenants (id TEXT, closed_at TEXT); CREATE TABLE platform_freeze (id INTEGER)");
  try {
    const on = await startM365({ settings: SETTINGS, proof: null, clock: false, bindings: { DB: { ...d1, prepare: (q: string) => { if (/SELECT not_before FROM m365_runs/.test(q)) turns.push(q); return d1.prepare(q); } }, ORIGIN, OAUTH_TOKEN_KEY: Buffer.alloc(32, 9).toString("base64"), ENGINE: {} } as never });
    file.exec("INSERT INTO tenants VALUES ('t_a', NULL); INSERT INTO m365_connections (tenant_id, status, directory, person, parts, connected_by, connected_at, version) VALUES ('t_a', 'connected', 'd', 'p', 'mail', 'u', '2026-12-30', 'v')");
    await on.mailboxes.round();
    expect(turns).toHaveLength(1);
    await on.stop();
    await on.mailboxes.round();
    expect(turns).toHaveLength(1);
  } finally { ROUTES.splice(n); MORE_IN_CONSOLE.connections = ""; MORE_IN_CONSOLE.events = {}; ROUTES.push(...m.routes); }
});

it("its routes are the Worker's in every way, and gone when the part is off", () => {
  expect(Object.keys((openApi(ORIGIN) as { paths: object }).paths).filter((p) => p.startsWith("/v1/m365")).length).toBe(12);
  m.off();
  expect(ROUTES.filter((r) => r.path.startsWith("/v1/m365"))).toEqual([]);
  ROUTES.push(...m.routes);
});
