// Purser's tab in Microsoft Teams: who may read what waits, with what, for how long, and how it ends (cloud/node-host/azure/teams.ts,
// teamsToken.ts, teamsTies.ts, teamsView.ts, teamsTab.ts, teamsSettings.ts). The refusals first. Microsoft is a stand-in
// (./support/fakeTeams.ts); no network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEAMS_NAMES, readTeamsSettings, TeamsSettingsRefused } from "../cloud/node-host/azure/teamsSettings.js";
import { TEAMS_JS } from "../cloud/node-host/azure/teamsTab.js";
import { TAB_CLIENTS } from "../cloud/node-host/azure/teamsToken.js";
import { TIE_DAYS } from "../cloud/node-host/azure/teamsTies.js";
import type { TabAnswer } from "../cloud/node-host/azure/teamsView.js";
import { ROUTES } from "../cloud/src/app.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { addPerson, ORIGIN, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { ANNA, audit, BORIS, FakeTeams, invoice, TEAMS_APP, TEAMS_DIRECTORY, TEAMS_SETTINGS, tie, withTeams } from "./support/fakeTeams.js";

let c: TestCloud, ms: FakeTeams, t: Awaited<ReturnType<typeof withTeams>>, A: TestTenant, B: TestTenant;
beforeEach(async () => {
  c = testCloud();
  ms = await new FakeTeams().init();
  t = await withTeams(c, ms);
  A = await c.tenant("company-a"); B = await c.tenant("company-b");
}, 60_000);
afterEach(() => { t.off(); c.close(); vi.restoreAllMocks(); });
const read = async (token: string | null, q = "") => c.req("GET", `/v1/teams/mine${q}`, token === null ? {} : { headers: { authorization: `Bearer ${token}` } });
const later = async (ms_: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms_); };
const DAY = 86_400_000, MIN = 60_000;
const rows = (j: unknown) => (j as TabAnswer).groups.flatMap((g) => g.rows.map((r) => ({ group: g.title, ...r })));

describe("its settings", () => {
  const good = { [TEAMS_NAMES.tenant]: TEAMS_DIRECTORY, [TEAMS_NAMES.client]: TEAMS_APP, [TEAMS_NAMES.secret]: "a-made-up-client-secret", [TEAMS_NAMES.notices]: "bot" };
  it("none of them: off; all of them: on; without a bot no messages", () => {
    expect(readTeamsSettings({ PATH: "/bin", PURSER_AZURE_M365_TENANT: "x" })).toBeNull();
    expect(readTeamsSettings(good)).toEqual(TEAMS_SETTINGS);
    expect(readTeamsSettings({ ...good, [TEAMS_NAMES.notices]: "" })?.notices).toBe(false);
    expect(readTeamsSettings({ ...good, [TEAMS_NAMES.secret]: "", [TEAMS_NAMES.identity]: TEAMS_APP })?.proof).toEqual({ identity: TEAMS_APP });
  });
  it.each([
    ["the directory missing", { [TEAMS_NAMES.tenant]: "" }, "PURSER_AZURE_TEAMS_TENANT is not set"],
    ["any directory let in", { [TEAMS_NAMES.tenant]: "organizations" }, "PURSER_AZURE_TEAMS_TENANT is not a directory's id"],
    ["the application missing", { [TEAMS_NAMES.client]: "" }, "PURSER_AZURE_TEAMS_CLIENT_ID is not set"],
    ["no proof", { [TEAMS_NAMES.secret]: "" }, "PURSER_AZURE_TEAMS_CLIENT_SECRET or PURSER_AZURE_TEAMS_IDENTITY is not set"],
    ["two proofs", { [TEAMS_NAMES.identity]: TEAMS_APP }, "both set"],
    ["the secret's id in place of the secret", { [TEAMS_NAMES.secret]: TEAMS_APP }, "its id is not the secret"],
    ["another way of posting", { [TEAMS_NAMES.notices]: "graph" }, "PURSER_AZURE_TEAMS_NOTICES is bot"],
    ["only the messages named", { [TEAMS_NAMES.tenant]: "", [TEAMS_NAMES.client]: "", [TEAMS_NAMES.secret]: "" }, "is not set"],
  ])("%s refuses the start, with the name and no value", (_what, change, words) => {
    const e = (() => { try { readTeamsSettings({ ...good, ...change }); return null; } catch (x) { return x as Error; } })();
    expect(e).toBeInstanceOf(TeamsSettingsRefused);
    expect(e!.message).toContain(words);
    for (const value of ["a-made-up-client-secret", TEAMS_APP, TEAMS_DIRECTORY, "graph"]) expect(e!.message).not.toContain(value);
  });
});

describe("the token of the tab", () => {
  beforeEach(async () => { expect((await tie(c, ms, A)).status).toBe(201); await invoice(c, A.id, "AP-1001"); });
  it("a good one reads what waits; without one, nothing", async () => {
    const r = await read(await ms.tabToken());
    expect(r.status).toBe(200);
    expect(rows(r.json)).toHaveLength(1);
    expect((await read(null)).status).toBe(401);
  });
  it("each reading stands in that company's security log, with who; one that is refused says nothing of a company", async () => {
    const log = () => c.env.sql.all<{ kind: string; tenant_id: string | null; actor: string | null }>("SELECT kind, tenant_id, actor FROM security_log WHERE route = 'GET /v1/teams/mine' AND kind = 'data.access'");
    await read(null); await read(await ms.tabToken(BORIS));
    expect(await log()).toEqual([]);
    await read(await ms.tabToken());
    expect(await log()).toEqual([{ kind: "data.access", tenant_id: A.id, actor: A.owner }]);
  });
  it("ends when every passkey of its time is gone: after a recovery the old laptop's Teams reads nothing", async () => {
    await later(MIN);
    await c.env.sql.run("UPDATE credentials SET credential_id = 'new-one', created_at = ? WHERE tenant_id = ?", [c.clock.now.toISOString(), A.id]);
    expect((await read(await ms.tabToken())).status).toBe(403);
  });
  const s = () => Math.floor(c.clock.now.getTime() / 1000);
  it.each<[string, () => Record<string, unknown>]>([
    ["for another application", () => ({ aud: "ffffffff-1111-4222-8333-444444444444" })],
    ["for Microsoft Graph", () => ({ aud: "https://graph.microsoft.com" })],
    ["of another directory", () => ({ tid: "99999999-2222-4333-8444-555555555555", iss: "https://login.microsoftonline.com/99999999-2222-4333-8444-555555555555/v2.0" })],
    ["with another issuer than its directory", () => ({ iss: "https://login.microsoftonline.com/common/v2.0" })],
    ["of version 1.0", () => ({ ver: "1.0", iss: `https://sts.windows.net/${TEAMS_DIRECTORY}/` })],
    ["asked for by this application itself", () => ({ azp: TEAMS_APP })],
    ["asked for by Word or Excel in a browser, which the tab does not open in", () => ({ azp: "93d53678-613d-4013-afc1-62e9e444a0a5" })],
    ["asked for by another program of Microsoft's (its command line)", () => ({ azp: "04b07795-8ddb-461a-bbee-02f9e1bf7b46" })],
    ["asked for by nobody it names", () => ({ azp: undefined })],
    ["with another scope", () => ({ scp: "openid profile" })],
    ["of a program, not a person", () => ({ idtyp: "app" })],
    ["with no scope", () => ({ scp: undefined, roles: ["access_as_user"] })],
    ["that names no person", () => ({ oid: undefined })],
    ["that is over", () => ({ exp: s() - 61 })],
    ["issued longer ago than two hours, whatever its end says", () => ({ iat: s() - 7_201, nbf: s() - 7_201, exp: s() + 80_000 })],
    ["issued in the future", () => ({ iat: s() + 120, nbf: s() + 120 })],
    ["not good yet", () => ({ nbf: s() + 120 })],
  ])("one %s is refused", async (_what, change) => {
    const r = await read(await ms.tabToken(ANNA, change()));
    expect(r.status).toBe(401);
    // Which of them is for the log: a stranger learns nothing.
    expect(r.json).toMatchObject({ error: "Microsoft's token does not check", code: "token" });
  });
  it("the seven programs Microsoft names for a tab may ask for one: Teams, Outlook and Microsoft 365", async () => {
    expect([...TAB_CLIENTS].sort()).toEqual(["0ec893e0-5785-4de6-99da-4ed124e5296c", "1fec8e78-bce4-4aaf-ab1b-5451cc387264", "27922004-5251-4030-b22d-91ecd9a37ea4", "4765445b-32c6-49b0-83e6-1d93765276ca", "5e3ce6c0-2b1f-4285-8d4b-75ee78787346", "bc59ab01-8403-45c6-8796-ac3ef710b3e3", "d3590ed6-52b3-4102-aeff-aad2292ab01c"]);
    for (const azp of TAB_CLIENTS) expect((await read(await ms.tabToken(ANNA, { azp }))).status, azp).toBe(200);
    // And the page a person registers them from names each one.
    const page = readFileSync("infra/azure/services/teams.md", "utf8");
    for (const azp of TAB_CLIENTS) expect(page).toContain(azp);
  });
  it("one that somebody else signed is refused, also when it names Microsoft's key, or no algorithm", async () => {
    expect((await read(await ms.sign(ms.tabClaims(), { key: ms.stranger }))).status).toBe(401);
    expect((await read(await ms.sign(ms.tabClaims(), { head: { kid: "another" } }))).status).toBe(401);
    expect((await read(await ms.sign(ms.tabClaims(), { head: { alg: "none" } }))).status).toBe(401);
    const [h, b, sig] = (await ms.tabToken()).split(".") as [string, string, string], other = (await ms.tabToken(BORIS)).split(".")[1]!;
    expect((await read(`${h}.${other}.${sig}`)).status).toBe(401);
    expect((await read(`${h}.${b}.`)).status).toBe(401);
  });
  it("made-up tokens make Purser ask Microsoft for its keys once a minute at most, and those of another directory never", async () => {
    const asked = () => ms.calls.filter((x) => x.url.endsWith("/keys") && x.redirect === "error").length;
    await read(await ms.tabToken(ANNA, { tid: "99999999-2222-4333-8444-555555555555" }));
    expect(asked()).toBe(0);
    for (let i = 0; i < 5; i++) await read(await ms.sign(ms.tabClaims(), { head: { kid: `made-up-${i}` } }));
    expect(asked()).toBe(1);
  });
  it("Microsoft's keys cannot be read: nothing is shown, and it says that nobody knows", async () => {
    ms.wrong = (_m, url) => (url.endsWith("/keys") ? new Response("no", { status: 500 }) : null);
    expect((await read(await ms.tabToken())).status).toBe(503);
  });
  it("Purser's own sessions and keys do not open it, and its token opens no other route of Purser", async () => {
    for (const k of [A.key, A.session]) expect((await read(k)).status).toBe(401);
    const token = await ms.tabToken();
    for (const [i, r] of ROUTES.filter((x) => x.need !== "public" && x.need !== "platform" && !x.path.includes("{") && x.method === "GET").slice(0, 60).entries()) {
      expect((await c.req("GET", r.path, { headers: { authorization: `Bearer ${token}`, "cf-connecting-ip": `10.0.0.${i}` } })).status, r.path).not.toBe(200);
    }
    for (const r of t.routes.filter((x) => x.need !== "public")) expect((await c.req(r.method, r.path.replace("{user}", A.owner), { headers: { authorization: `Bearer ${token}`, "cf-connecting-ip": "10.1.0.9" }, ...(r.method === "POST" ? { body: {} } : {}) })).status, r.path).toBe(401);
  });
  it("one address and one person can ask it so often, and no more", async () => {
    const token = await ms.tabToken();
    const seen: number[] = [];
    for (let i = 0; i < 32; i++) seen.push((await read(token)).status);
    expect(seen.filter((x) => x === 200)).toHaveLength(30);
    expect(seen.at(-1)).toBe(429);
    for (let i = 0; i < 120; i++) await read("x");
    expect((await read("x")).status).toBe(429);
  });
});

describe("the tie", () => {
  const start = (session: string, headers = {}) => c.req("POST", "/v1/teams/tie", { key: session, headers, body: {} });
  it("only an owner or the CFO makes one that reads, with a fresh passkey: no key, no other sign-in; another role gets one that only asks for a key", async () => {
    expect((await start(A.session)).json).toMatchObject({ code: "step_up_required" });
    expect((await start(A.key, await stepUpHeaders(c, A.session, A.ownerPasskey))).status).toBe(403);
    for (const role of ["accountant", "viewer", "clerk"] as const) {
      const p = await addPerson(c, "company-a", A.session, role);
      expect((await start(p.session, await stepUpHeaders(c, p.session, p.passkey))).status, role).toBe(200);
      // What such a tie opens, and that it is nothing of this page's: test/teams-call.test.ts.
      expect((await c.req("GET", "/v1/teams", { key: p.session })).json, role).toEqual({ asks_only: true, me: null }); expect((await start(p.session)).json, role).toMatchObject({ code: "step_up_required" });
    }
    const route = t.routes.find((r) => r.method === "POST" && r.path === "/v1/teams/tie")!, caller = { tenantId: A.id, kind: "session", principal: "u", user: "u", role: "owner", scopes: new Set(["read", "admin"]) };
    for (const as of [{ via: "oidc" }, { user: null }, { kind: "key" }, { tenantId: "t_demo_company" }]) {
      await expect(route.run({ env: c.env, req: new Request(`${ORIGIN}/v1/teams/tie`, { method: "POST" }), url: new URL(ORIGIN), now: c.clock.now, params: [], caller: { ...caller, ...as }, db: null, audit: {} } as unknown as Parameters<typeof route.run>[0]), JSON.stringify(as)).rejects.toMatchObject({ status: 403 });
    }
    expect(ms.calls).toEqual([]);
  });
  it("asks Microsoft who it is and nothing else, for one directory, with PKCE and a nonce; no token is kept", async () => {
    const u = new URL((await start(A.session, await stepUpHeaders(c, A.session, A.ownerPasskey))).json.url as string);
    expect(u.origin + u.pathname).toBe(`https://login.microsoftonline.com/${TEAMS_DIRECTORY}/oauth2/v2.0/authorize`);
    expect(u.searchParams.get("scope")).toBe("openid profile");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("nonce")!.length).toBeGreaterThan(30);
    expect(u.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/v1/teams/callback`);
    const done = await c.req("POST", "/v1/teams/finish", { key: A.session, body: ms.allow(u.href) });
    expect(done.json).toMatchObject({ me: { account: "anna@made-up.example", user: A.owner } });
    const kept = JSON.stringify(await c.env.sql.all("SELECT * FROM teams_ties"));
    expect(kept).not.toContain("never-kept");
    expect(kept).not.toContain("anna@");
  });
  it("a state is good once, for ten minutes, and only for the person who started it", async () => {
    const go = async () => ms.allow((await start(A.session, await stepUpHeaders(c, A.session, A.ownerPasskey))).json.url as string), finish = (key: string, body: unknown) => c.req("POST", "/v1/teams/finish", { key, body });
    const one = await go(), cfo = await addPerson(c, "company-a", A.session, "cfo");
    // Somebody else's, in the same company too: their payments would show in the account of whoever started it.
    expect((await finish(cfo.session, one)).status).toBe(400);
    expect((await finish(A.session, one)).status).toBe(400);
    expect((await finish(B.session, await go())).status).toBe(400);
    const old = await go(); await later(11 * MIN);
    expect((await finish(A.session, old)).status).toBe(400);
    expect((await finish(A.session, { ...await go(), more: 1 })).status).toBe(400);
    expect(await c.env.sql.first("SELECT 1 FROM teams_ties")).toBeNull();
  });
  it.each<[string, Record<string, unknown>]>([["another directory", { tid: "99999999-2222-4333-8444-555555555555", iss: "https://login.microsoftonline.com/99999999-2222-4333-8444-555555555555/v2.0" }], ["another nonce", { nonce: "x" }], ["no person", { oid: "" }], ["another application", { aud: "ffffffff-1111-4222-8333-444444444444" }]])("an answer of Microsoft with %s ties nothing", async (_w, change) => {
    ms.tamper = (x) => ({ ...x, ...change });
    expect((await tie(c, ms, A)).status).toBe(502);
    expect(await c.env.sql.first("SELECT 1 FROM teams_ties")).toBeNull();
  });
  it("one account is one person's: a second person or company cannot tie it, and it goes on showing the first one's", async () => {
    await invoice(c, A.id, "AP-1001", { vendor: "Only In A" });
    await tie(c, ms, A);
    expect((await tie(c, ms, B)).status).toBe(409);
    expect(JSON.stringify((await read(await ms.tabToken())).json)).toContain("Only In A");
  });
  it("what comes back with the browser is only handed on when it looks like a code", async () => {
    const back = async (q: string) => (await c.req("GET", `/v1/teams/callback?${q}`)).res.headers.get("location")!;
    expect(await back("code=0.AX&state=0123456789abcdefghij")).toBe(`${ORIGIN}/#/connections?teams=back&code=0.AX&state=0123456789abcdefghij`);
    expect(await back("error=access_denied&error_description=%3Cscript%3E")).toBe(`${ORIGIN}/#/connections?teams=refused`);
  });
  it("it ends at once: by the person, by an owner, with their role, their access, the company, and after 90 days", async () => {
    const cfo = await addPerson(c, "company-a", A.session, "cfo"), token = () => ms.tabToken(BORIS), can = async () => (await read(await token())).status;
    const again = async () => { expect((await tie(c, ms, { session: await signIn(c, "company-a", cfo.passkey), ownerPasskey: cfo.passkey }, BORIS)).status).toBe(201); expect(await can()).toBe(200); };
    await again();
    expect((await c.req("DELETE", `/v1/teams/tie/${cfo.id}`, { key: await signIn(c, "company-a", cfo.passkey) })).status).toBe(200);
    expect(await can()).toBe(403);
    await again();
    expect((await c.req("DELETE", `/v1/teams/tie/${cfo.id}`, { key: await signIn(c, "company-a", A.ownerPasskey) })).status).toBe(200);
    expect(await can()).toBe(403);
    // A CFO ends their own and nobody else's; another company's owner none.
    await again();
    expect((await c.req("DELETE", `/v1/teams/tie/${A.owner}`, { key: await signIn(c, "company-a", cfo.passkey) })).status).toBe(403);
    expect((await c.req("DELETE", `/v1/teams/tie/${cfo.id}`, { key: B.session })).status).toBe(404);
    expect(await can()).toBe(200);
    await c.env.sql.run("UPDATE users SET role = 'viewer' WHERE id = ?", [cfo.id]);
    expect(await can()).toBe(403);
    // Back in the role is not back in Teams: the row went with the round in between.
    await t.round(); await c.env.sql.run("UPDATE users SET role = 'cfo' WHERE id = ?", [cfo.id]);
    expect(await can()).toBe(403);
    await again();
    await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, 'now', 'now') ON CONFLICT DO UPDATE SET deactivated_at = 'now'", [A.id, cfo.id]);
    expect(await can()).toBe(403);
    await c.env.sql.run("UPDATE people_access SET deactivated_at = NULL WHERE user_id = ?", [cfo.id]);
    expect(await can()).toBe(200);
    await later(TIE_DAYS * DAY - MIN); expect(await can()).toBe(200);
    await later(2 * MIN); expect(await can()).toBe(403);
    await again();
    await c.env.sql.run("UPDATE tenants SET closed_at = 'now' WHERE id = ?", [A.id]);
    expect(await can()).toBe(403);
  }, 60_000);
  it("every owner is told of it, and an owner sees whose accounts are tied; a CFO sees their own only", async () => {
    const cfo = await addPerson(c, "company-a", A.session, "cfo", "Carla Made Up");
    await tie(c, ms, A); await tie(c, ms, { session: cfo.session, ownerPasskey: cfo.passkey }, BORIS);
    expect((await c.req("GET", "/v1/teams", { key: A.session })).json).toMatchObject({ me: { user: A.owner }, others: [{ user: cfo.id, name: "Carla Made Up" }] });
    expect((await c.req("GET", "/v1/teams", { key: cfo.session })).json).toMatchObject({ me: { user: cfo.id }, others: [] });
    expect((await c.req("GET", "/v1/teams", { key: B.session })).json).toMatchObject({ me: null, others: [] });
    expect((await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? AND kind LIKE 'teams.%'", [A.id])).map((x) => x.kind)).toEqual(["teams.tied", "teams.tied"]);
  });
});

describe("what it shows", () => {
  let token: string;
  beforeEach(async () => { await tie(c, ms, A); token = await ms.tabToken(); });
  const show = async (q = "?lang=en") => { const r = await read(token, q); expect(r.status).toBe(200); return r.json as unknown as TabAnswer; };
  it("supplier, amount, due date, what the checks said and the state; and only this company's", async () => {
    await invoice(c, A.id, "AP-1001", { due: "2026-12-01" });
    await invoice(c, A.id, "AP-1002", { status: "blocked", vendor: "Noordzee Kabels", total: "84250.5", findings: [{ code: "bank_details_changed", level: "block" }] });
    await invoice(c, B.id, "AP-9001", { vendor: "Secret Of B" });
    const a = await show();
    expect(a.heading).toBe("One payment waits for you, one is stopped.");
    expect(rows(a)).toEqual([
      { group: "Waits for you", id: "AP-1001", brief: "Due 1 December", mine: true, supplier: "Bergtex Textil GmbH", amount: "EUR\u00a01,309.00", due: "due 1 December", late: false, state: "waits", label: "Waits for your passkey", says: "Every check passed", act: "Look and sign in Purser", url: `${ORIGIN}/#/invoices/AP-1001` },
      { group: "Stopped", id: "AP-1002", brief: "Bank account differs from the one on file", mine: true, supplier: "Noordzee Kabels", amount: "EUR\u00a084,250.50", due: "due 16 November", late: false, state: "stopped", label: "Stopped", says: "Bank account differs from the one on file", act: "Look in Purser", url: `${ORIGIN}/#/invoices/AP-1002` },
    ]);
    expect(JSON.stringify(a)).not.toContain("Secret Of B");
    const nl = await show("?lang=nl");
    expect(nl).toMatchObject({ lines: ["Eén betaling wacht op jou.", "Eén is tegengehouden."], sum: { figure: "€\u00a01.309,00", label: "te tekenen", late: "" } });
    expect(nl.heading).toBe("Eén betaling wacht op jou, één is tegengehouden.");
    expect(rows(nl)[0]).toMatchObject({ amount: "€\u00a01.309,00", due: "vervalt 1 december", says: "Alle controles in orde" });
  });
  it("nothing more of a payment than that: no account number, number of the invoice, note or person", async () => {
    await invoice(c, A.id, "AP-1001", { findings: [{ code: "new_supplier", level: "hold", message: "account NL91ABNA0417164300 of mr X" }] });
    const text = JSON.stringify(await show());
    for (const x of ["NL91ABNA", "4321", "BTX-21", "a note", "mr X", "P-AP", A.owner, A.id, "made-up.example"]) expect(text, x).not.toContain(x);
    expect(Object.keys(rows(JSON.parse(text))[0]!).sort()).toEqual(["act", "amount", "brief", "due", "group", "id", "label", "late", "mine", "says", "state", "supplier", "url"]);
  });
  it("where a payment stands is what the audit log says, never a guess", async () => {
    const at = async (id: string, status: string, events: [string, object?][], paid?: string) => { await invoice(c, A.id, id, { status, ...(paid ? { paid } : {}) }); await audit(c, A.id, "proposal.created", `P-${id}`); for (const [e, p] of events) await audit(c, A.id, e, `P-${id}`, p); };
    await at("AP-1", "waiting_cfo", []);
    await at("AP-2", "waiting_cfo", [["proposal.approved"]]);
    await at("AP-3", "waiting_cfo", [["proposal.approved"], ["execution.blocked", { check: "payee_changed" }]]);
    await at("AP-4", "waiting_cfo", [["proposal.approved"], ["guard.hold_set"]]);
    await at("AP-5", "waiting_cfo", [["proposal.approved"], ["proposal.executing"], ["proposal.failed"]]);
    await at("AP-6", "waiting_cfo", [["proposal.cosigned"]]);
    await at("AP-7", "paid", [], "PAID");
    await at("AP-8", "paid", [], "SENT");
    await at("AP-9", "ready", []);
    await at("AP-10", "rejected", []);
    const by = Object.fromEntries(rows(await show()).map((r) => [r.url.split("/").pop()!, [r.state, r.says]]));
    expect(by).toEqual({
      "AP-1": ["waits", "Every check passed"], "AP-2": ["signed", "On its way to the bank"], "AP-3": ["stopped", "The supplier's bank account was changed after it was signed"], "AP-4": ["stopped", "Purser's guard stopped this payment. An owner decides"],
      "AP-5": ["unsure", "Look at the bank first, and do not pay it again"], "AP-6": ["waits", "One person signed. A second one is needed"], "AP-7": ["paid", "The bank confirms it"], "AP-8": ["signed", "Sent, waiting for the bank"], "AP-9": ["ready", "Every check passed"],
    });
  });
  it("an invoice marked paid whose payout came back is stopped, never on its way; and with a word nobody knows it may be out", async () => {
    const at = async (paid: string) => { await invoice(c, A.id, "AP-1", { status: "paid", paid }); const a = await show(), [r] = rows(a); return [r!.state, r!.says, a.heading]; };
    for (const s of ["submitting", "IN_APPROVAL", "scheduled", "overdue", "processing", "sent"]) expect(await at(s), s).toEqual(["signed", "Sent, waiting for the bank", "Nothing waits for you."]);
    for (const s of ["FAILED", "cancelled", "refused"]) expect(await at(s), s).toEqual(["stopped", "The payment did not go through. Look in Purser what to do", "One is stopped."]);
    expect(await at("a_word_of_tomorrow")).toEqual(["unsure", "Look at the bank first, and do not pay it again", "One may have been paid already."]);
    // A second payout after the one that came back is what counts.
    await c.env.sql.run("INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, 'T-old', 'AP-1', 'failed', 'x', 1, '{}', 'x')", [A.id]);
    expect((await at("sent"))[0]).toBe("signed");
    expect((await at("paid"))[0]).toBe("paid");
  });
  it("a payment that got no answer has a state, a group and a count of its own: not stopped, not red, and nothing to hurry for", async () => {
    await invoice(c, A.id, "AP-1");
    await invoice(c, A.id, "AP-2", { status: "blocked", findings: [{ code: "duplicate", level: "block" }] });
    await invoice(c, A.id, "AP-3", { due: "2026-10-01" }); for (const e of ["proposal.created", "proposal.approved", "proposal.executing", "proposal.failed"]) await audit(c, A.id, e, "P-AP-3");
    // Held by a check, and a payment of it is at the bank all the same.
    await invoice(c, A.id, "AP-4", { status: "needs_review", findings: [{ code: "sum_mismatch", level: "review" }], paid: "PROCESSING" });
    for (const [l, heading, title, label, says] of [
      ["en", ["One payment waits for you.", "2 may have been paid already.", "One is stopped."], "May have been paid already", "May have been paid", "Look at the bank first, and do not pay it again"],
      ["nl", ["Eén betaling wacht op jou.", "2 kunnen al betaald zijn.", "Eén is tegengehouden."], "Misschien al betaald", "Misschien al betaald", "Kijk eerst bij de bank, en betaal hem niet nog een keer"]] as const) {
      const a = await show(`?lang=${l}`);
      expect(a.lines).toEqual(heading); expect(a.red).toBe(heading[2]);
      const own = a.groups[1]!; expect([own.title, own.count, own.first]).toEqual([title, 2, true]);
      expect(own.rows.map((r) => [r.id, r.state, r.label, r.says, r.due, r.late, r.mine])).toEqual([["AP-3", "unsure", label, says, "", false, true], ["AP-4", "unsure", label, says, "", false, true]]);
    }
    expect((await show()).heading).toBe("One payment waits for you, 2 may have been paid already, one is stopped.");
    // On the page: never in red, which is for what is refused, and with a sign of its own.
    const page = (await c.req("GET", "/v1/teams/tab")).res; const html = await page.text();
    expect(html).toContain("unsure:'triangle-alert'"); expect(html).not.toMatch(/\.unsure[^{}]*\{[^}]*--red/); expect(html).toContain("x===d.red?' red':''");
  });
  it("what it cannot read is no passed check and no state it knows", async () => {
    await invoice(c, A.id, "AP-1", { findings: null });
    await invoice(c, A.id, "AP-2", { status: "blocked", findings: [{ code: "a_code_of_tomorrow" }] });
    await invoice(c, A.id, "AP-3", { total: "about 5" });
    const by = Object.fromEntries(rows(await show()).map((r) => [r.url.split("/").pop()!, r]));
    expect(by["AP-1"]!.says).toBe("Purser does not know this state. Open it in Purser");
    expect(by["AP-2"]!.says).not.toContain("passed");
    expect(by["AP-3"]!.amount).toBe("-");
  });
  it("an owner beside a CFO sees it wait for someone else; the CFO sees it wait for them, and what is stopped too", async () => {
    await invoice(c, A.id, "AP-1");
    expect(rows(await show())[0]!.group).toBe("Waits for you");
    const cfo = await addPerson(c, "company-a", A.session, "cfo");
    await tie(c, ms, { session: cfo.session, ownerPasskey: cfo.passkey }, BORIS);
    const mine = await show();
    expect(rows(mine)[0]).toMatchObject({ group: "Waits for someone else", act: "Look in Purser" });
    expect(mine.heading).toBe("Nothing waits for you.");
    expect(rows((await read(await ms.tabToken(BORIS), "?lang=en")).json)[0]!.group).toBe("Waits for you");
  });
  it("words from an invoice are words: no link, no hidden turn, no address of theirs in the row's link", async () => {
    await invoice(c, A.id, "AP-1", { vendor: "Pay at https://evil.example/now [click](https://evil.example) \u202egnp.exe <img src=x onerror=alert(1)>" });
    await invoice(c, A.id, "../../x?y=1", { vendor: "Odd id" });
    const a = await show(), text = JSON.stringify(a);
    for (const x of ["evil.example", "\u202e", "<img", "[click]", "Odd id"]) expect(text, x).not.toContain(x);
    for (const r of rows(a)) expect(r.url).toMatch(new RegExp(`^${ORIGIN}/#/invoices/AP-\\d+$`));
  });
  it("more than a screen holds is counted, not left out without a word", async () => {
    for (let i = 0; i < 30; i++) await invoice(c, A.id, `AP-${2000 + i}`);
    const a = await show();
    expect(a.groups[0]!.rows).toHaveLength(25);
    expect(a.groups[0]!.more).toBe("And 5 more in Purser");
    expect(a.heading).toBe("30 payments wait for you.");
  });
  it("reading changes nothing in the company's rows", async () => {
    await invoice(c, A.id, "AP-1");
    const all = async () => JSON.stringify([await c.env.sql.all("SELECT * FROM invoices"), await c.env.sql.all("SELECT * FROM audit_rows"), await c.env.sql.all("SELECT * FROM teams_ties")]), before = await all();
    await show();
    expect(await all()).toBe(before);
    expect(t.routes.filter((r) => r.path === "/v1/teams/mine").map((r) => r.method)).toEqual(["GET"]);
  });
  it("while the platform is frozen it still reads, and a tie cannot be made", async () => {
    await setFreeze(c.env.sql, { on: true, by: "test", reason: "a test of the freeze", now: c.clock.now });
    expect((await read(token)).status).toBe(200);
    expect((await c.req("POST", "/v1/teams/tie", { key: A.session, body: {} })).status).toBe(503);
  });
});

describe("the page", () => {
  it("only Teams, Outlook and Microsoft 365 may frame it, at the addresses Microsoft names, it asks for no passkey, and it runs Purser's script and Microsoft's one file", async () => {
    const res = await c.fetch(`${ORIGIN}/v1/teams/tab?theme=dark&lang=nl-NL`), html = await res.text(), csp = res.headers.get("content-security-policy")!;
    expect(/frame-ancestors ([^;]+)/.exec(csp)![1]).toBe("https://*.cloud.microsoft https://outlook.office.com https://outlook.office365.com https://outlook-sdf.office.com https://outlook-sdf.office365.com https://teams.microsoft.com https://*.teams.microsoft.com https://*.microsoft365.com https://*.office.com");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toMatch(/unsafe|script-src [^;]*https:/);
    expect(res.headers.get("x-frame-options")).not.toMatch(/DENY|SAMEORIGIN/);
    expect(res.headers.get("permissions-policy")).toContain("publickey-credentials-get=()");
    expect(html).toContain(`src="${TEAMS_JS.src}" integrity="${TEAMS_JS.integrity}" crossorigin="anonymous"`);
    expect(html).toContain('<html lang="nl" data-theme="dark">');
    expect(html).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|navigator\.credentials|localStorage|sessionStorage|method:'POST'/);
    // Every other page of the cloud stays out of any frame.
    expect((await c.fetch(`${ORIGIN}/v1/teams`)).headers.get("x-frame-options")).toBe("DENY");
  });
  it("what stands in its address changes the colours and the language, and never reaches the page itself", async () => {
    const res = await c.fetch(`${ORIGIN}/v1/teams/tab?theme=%22%3E%3Cscript%3E&lang=%22%3E%3Cimg%3E`), html = await res.text();
    expect(html).toContain('<html lang="en" data-theme="default">');
    expect(html).not.toContain("<img>");
  });
});
