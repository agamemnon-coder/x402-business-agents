// Who hears about the company, and what a person who left still holds (24 Dec 2026):
//   - an outside auditor's link ends when its maker loses access; an owner lists and ends every link; making one asks
//     for the passkey, is logged and told (cloud/src/headless/auditor.ts);
//   - changing where a person's notices go asks for the passkey over this change, and the old address is told
//     (cloud/src/app.ts POST /v1/users/{id}/profile);
//   - a deactivated person gets their own deactivation's notice and nothing after it (cloud/src/ownerNotice.ts);
//   - closing the company, also with an admin key, tells every owner (POST /v1/close).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeAuditLink } from "../cloud/src/headless/auditor.js";
import { tellEveryOwner } from "../cloud/src/ownerNotice.js";
import { landLeaves } from "../cloud/src/eraseNow.js";
import { addPerson, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant, second: TestPerson, mails: { to: string; subject: string; text: string }[];
beforeEach(async () => {
  c = testCloud();
  mails = [];
  c.env.alerts = { email: { name: "test", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } } };
  c.env.retryDelayMs = 0;
  t = await c.tenant("acme");
  await address(t.owner, "olga@acme.test");
  second = await addPerson(c, "acme", t.session, "owner", "Second Owner");
  await address(second.id, "second@acme.test");
  mails.length = 0;
});
afterEach(() => c.close());

const address = (id: string, to: string) => c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ? AND id = ?", [to, t.id, id]);
const asOwner = async (method: string, path: string, body?: unknown) => c.req(method, path, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), ...(body === undefined ? {} : { body }) });
const by = async (p: TestPerson, path: string, body?: unknown) => c.req("POST", path, { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey), ...(body === undefined ? {} : { body }) });
const events = async (kind: string) => (await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = ? ORDER BY rowid", [t.id, kind])).map((r) => JSON.parse(r.detail_json) as Record<string, string>);
const to = () => mails.map((m) => m.to).sort();

describe("an outside auditor's link", () => {
  const LINK = { days: 30, label: "Annual audit" };
  const open = async (url: string) => (await c.req("GET", new URL(url).pathname)).status;

  it("asks for the passkey, is written in the log and told to every owner, without the link itself", async () => {
    const stale = await c.req("POST", "/v1/headless/auditor-links", { key: second.session, body: LINK });
    expect(stale.status).toBe(403);
    expect(stale.json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/headless/auditor-links", { key: t.key, body: LINK })).status).toBe(403);
    const made = await by(second, "/v1/headless/auditor-links", LINK);
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    expect(await events("auditor_link.made")).toEqual([expect.objectContaining({ link: made.json.id, label: "Annual audit" })]);
    expect(to()).toEqual(["olga@acme.test", "second@acme.test"]);
    for (const m of mails) expect(m.text).not.toContain(new URL(made.json.url as string).pathname.split("/").at(-1)!);
  });

  it("is listed for every owner, never with its address, and any owner ends it", async () => {
    const made = await by(second, "/v1/headless/auditor-links", LINK);
    const list = await c.req("GET", "/v1/headless/auditor-links", { key: t.session });
    expect(list.status, JSON.stringify(list.json)).toBe(200);
    expect(list.json.links).toEqual([expect.objectContaining({ id: made.json.id, label: "Annual audit", made_by: second.id, status: "active" })]);
    expect(JSON.stringify(list.json)).not.toMatch(/\/v1\/headless\/audit\//);
    expect((await c.req("GET", "/v1/headless/auditor-links", { key: t.key })).status).toBe(403);
    const viewer = await addPerson(c, "acme", t.session, "viewer", "Vera");
    expect((await c.req("GET", "/v1/headless/auditor-links", { key: viewer.session })).status).toBe(403);
    const other = await c.tenant("other");
    expect((await c.req("GET", "/v1/headless/auditor-links", { key: other.session })).json.links).toEqual([]);

    expect(await open(made.json.url as string)).toBe(200);
    expect((await c.req("POST", `/v1/headless/auditor-links/${made.json.id as string}/revoke`, { key: t.session })).status).toBe(200);
    expect(await open(made.json.url as string)).toBe(404);
    expect((await c.req("GET", "/v1/headless/auditor-links", { key: t.session })).json.links).toEqual([expect.objectContaining({ status: "revoked" })]);
    expect(await events("auditor_link.revoked")).toHaveLength(1);
  });

  it.each([["deactivated", "deactivate", undefined], ["given another role", "role", { role: "viewer" }], ["erased", "erase", undefined]] as const)("ends when its maker is %s; another person's link goes on", async (_, what, body) => {
    const theirs = await by(second, "/v1/headless/auditor-links", LINK);
    const mine = await asOwner("POST", "/v1/headless/auditor-links", LINK);
    expect(await open(theirs.json.url as string)).toBe(200);
    const r = await asOwner("POST", `/v1/users/${second.id}/${what}`, body);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(await open(theirs.json.url as string)).toBe(404);
    expect(await open(mine.json.url as string)).toBe(200);
  });
});

describe("an outside auditor's link whose maker has left", () => {
  const make = async (p: TestPerson) => (await by(p, "/v1/headless/auditor-links", { days: 30, label: "Annual audit" })).json.url as string;
  const open = async (url: string) => (await c.req("GET", new URL(url).pathname)).status;
  const set = (sql: string, ...params: (string | null)[]) => c.env.sql.run(sql, params);

  it.each([
    ["deactivated", "INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, last_sign_in_at, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z', 'x', NULL, '2026-01-01T00:00:00.000Z') ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = excluded.deactivated_at"],
    ["no owner or CFO any more", "UPDATE users SET role = 'viewer' WHERE tenant_id = ? AND id = ?"],
    ["erased", "UPDATE users SET erased_at = '2026-01-01T00:00:00.000Z' WHERE tenant_id = ? AND id = ?"],
  ])("does not open while its maker is %s, also when nothing ended the link's own row (one from before the rule, or one written at the same moment)", async (_, sql) => {
    const url = await make(second), mine = (await asOwner("POST", "/v1/headless/auditor-links", { days: 30, label: "Mine" })).json.url as string;
    expect(await open(url)).toBe(200);
    await set(sql, t.id, second.id);
    expect((await c.env.sql.first<{ revoked_at: string | null }>("SELECT revoked_at FROM headless_auditor_links WHERE tenant_id = ? AND created_by = ?", [t.id, second.id]))!.revoked_at).toBeNull();
    expect(await open(url)).toBe(404);
    expect(await open(mine)).toBe(200);
    // The list says so too: only the link that opens reads as active.
    const links = (await c.req("GET", "/v1/headless/auditor-links", { key: t.session })).json.links as { made_by: string; status: string }[];
    expect(Object.fromEntries(links.map((l) => [l.made_by, l.status]))).toEqual({ [second.id]: "ended", [t.owner]: "active" });
  });

  it("does not come back with its maker: a reactivation ends what their deactivation did not", async () => {
    const url = await make(second);
    expect((await asOwner("POST", `/v1/users/${second.id}/deactivate`)).status).toBe(200);
    await set("UPDATE headless_auditor_links SET revoked_at = NULL WHERE tenant_id = ? AND created_by = ?", t.id, second.id);
    expect((await asOwner("POST", `/v1/users/${second.id}/reactivate`)).status).toBe(200);
    expect(await open(url)).toBe(404);
    second.session = await signIn(c, "acme", second.passkey);
    expect(await open(await make(second))).toBe(200);
  });

  it("is not made by someone who was erased before it commits", async () => {
    const caller = { kind: "session" as const, tenantId: t.id, principal: second.id, user: second.id, role: "owner" as const, scopes: new Set<never>() };
    await set("UPDATE users SET erased_at = '2026-01-01T00:00:00.000Z' WHERE tenant_id = ? AND id = ?", t.id, second.id);
    await expect(makeAuditLink(c.env.sql, caller, { days: 1, label: "Late" }, { secret: "test-secret-not-a-real-one", origin: "https://x.example", now: c.clock.now })).rejects.toMatchObject({ status: 403 });
    expect(await c.env.sql.first("SELECT 1 AS x FROM headless_auditor_links WHERE tenant_id = ?", [t.id])).toBeNull();
  });
});

describe("where a person's notices go", () => {
  it("is not changed by a session alone, however fresh its sign-in", async () => {
    const r = await c.req("POST", `/v1/users/${second.id}/profile`, { key: await signIn(c, "acme", t.ownerPasskey), body: { email: "attacker@evil.example" } });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("step_up_required");
    expect((await c.env.sql.first<{ email: string }>("SELECT email FROM users WHERE id = ?", [second.id]))!.email).toBe("second@acme.test");
    expect(mails).toEqual([]);
  });

  it.each([["another address", "new@acme.test"], ["no address", null]] as const)("changed to %s with the passkey: the old address is told once, without the new one or a link", async (_, email) => {
    const r = await asOwner("POST", `/v1/users/${second.id}/profile`, { email });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const old = mails.filter((m) => m.to === "second@acme.test");
    expect(old).toHaveLength(1);
    expect(old[0]!.subject).toMatch(/no longer gets acme test company's security notices/i);
    expect(old[0]!.text).not.toMatch(/new@acme\.test|https?:\/\//);
    expect(mails.filter((m) => m.to === "olga@acme.test")).toHaveLength(1);
  });

  it("a new name alone writes nothing to the address beyond the owners' notice", async () => {
    expect((await asOwner("POST", `/v1/users/${second.id}/profile`, { display_name: "Tweede Eigenaar" })).status).toBe(200);
    expect(mails.map((m) => m.subject)).toEqual(Array(2).fill("[Purser] A person's name or e-mail address was corrected"));
  });
});

describe("a deactivated person", () => {
  it("is told of their own deactivation and gets no company mail after it; reactivated, they are told again", async () => {
    expect((await asOwner("POST", `/v1/users/${second.id}/deactivate`)).status).toBe(200);
    expect(to()).toEqual(["olga@acme.test", "second@acme.test"]);
    expect(mails.find((m) => m.to === "second@acme.test")!.text).toMatch(/Your access to your company on Purser Cloud was stopped/);

    const notice = (kind: string) => tellEveryOwner(c.env, t.id, { kind, actor: "purser", hook: "security.test", detail: { person: second.id } }, c.clock.now);
    mails.length = 0;
    const r = await notice("passkey.enrolled");
    expect(r.owners).toEqual([t.owner]);
    await notice("digest.monthly");
    expect(to()).toEqual(["olga@acme.test", "olga@acme.test"]);
    expect((await events("passkey.enrolled")).at(-1)).toMatchObject({ owners_told: t.owner });

    expect((await asOwner("POST", `/v1/users/${second.id}/reactivate`)).status).toBe(200);
    mails.length = 0;
    await notice("digest.monthly");
    expect(to()).toEqual(["olga@acme.test", "second@acme.test"]);
  });

  it("a CFO, who is no owner, is told of their deactivation too", async () => {
    const cfo = await addPerson(c, "acme", t.session, "cfo", "Carla CFO");
    await address(cfo.id, "carla@acme.test");
    mails.length = 0;
    expect((await asOwner("POST", `/v1/users/${cfo.id}/deactivate`)).status).toBe(200);
    expect(mails.filter((m) => m.to === "carla@acme.test")).toHaveLength(1);
  });
});

describe("an erased person", () => {
  const erased = () => mails.filter((m) => m.to === "carla@acme.test");
  let cfo: TestPerson;
  beforeEach(async () => {
    cfo = await addPerson(c, "acme", t.session, "cfo", "Carla CFO");
    await address(cfo.id, "carla@acme.test");
    mails.length = 0;
  });

  it("a CFO is told before it happens and once when it has, at the address they had; no link, and the address is in no event", async () => {
    const r = await asOwner("POST", `/v1/users/${cfo.id}/erase`);
    expect(r.status, JSON.stringify(r.json)).toBe(202);
    expect(erased().map((m) => m.subject)).toEqual(["[Purser] An owner asked to remove you as CFO"]);
    mails.length = 0;
    expect(await landLeaves(c.env, new Date(c.clock.now.getTime() + 72 * 3_600_000))).toEqual({ erased: 1, dropped: 0 });
    expect(erased()).toHaveLength(1);
    expect(erased()[0]!.text).toMatch(/You were removed as CFO .* Your passkeys, approval keys and personal data there are gone/);
    expect(erased()[0]!.text).not.toMatch(/https?:\/\//);
    expect(JSON.stringify(r.json)).not.toContain("carla@acme.test");
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ? AND detail_json LIKE '%carla@%'", [t.id]))!.n).toBe(0);
    // Asked again: already erased, and nothing more is sent.
    expect((await asOwner("POST", `/v1/users/${cfo.id}/erase`)).status).toBe(409);
    expect(erased()).toHaveLength(1);
  });

  it("an erasure that is refused tells nobody (a legal hold; the last owner)", async () => {
    await c.env.sql.run("INSERT INTO legal_holds (tenant_id, reason, set_by, set_at) VALUES (?, 'test', 'admin', '2026-01-01T00:00:00.000Z')", [t.id]);
    expect((await asOwner("POST", `/v1/users/${cfo.id}/erase`)).status).toBeGreaterThanOrEqual(400);
    await c.env.sql.run("DELETE FROM legal_holds WHERE tenant_id = ?", [t.id]);
    expect((await asOwner("POST", `/v1/users/${second.id}/erase`)).status).toBe(200);
    mails.length = 0;
    expect((await asOwner("POST", `/v1/users/${t.owner}/erase`)).status).toBeGreaterThanOrEqual(400);
    expect(mails).toEqual([]);
  });

  it("one without an address waits all the same, and the owner is told that Purser could not tell them", async () => {
    await c.env.sql.run("UPDATE users SET email = NULL WHERE id = ?", [cfo.id]);
    const r = await asOwner("POST", `/v1/users/${cfo.id}/erase`);
    expect([r.status, r.json.cfo_told]).toEqual([202, "no_address"]);
    expect(erased()).toEqual([]);
  });
});

describe("closing the company with an admin key", () => {
  it("tells every owner, and says until when the records are there; the key still closes it", async () => {
    const r = await c.req("POST", "/v1/close", { key: t.key });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(to()).toEqual(["olga@acme.test", "second@acme.test"]);
    for (const m of mails) { expect(m.subject).toBe("[Purser] Your company's account was closed"); expect(m.text).toContain(r.json.purge_after as string); }
    expect(await events("company.closed")).toEqual([expect.objectContaining({ purge_after: r.json.purge_after })]);
  });

  it("a key that may not close it closes nothing and tells nobody", async () => {
    const key = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "reader", scopes: ["read"] } })).json.api_key as string;
    expect((await c.req("POST", "/v1/close", { key })).status).toBe(403);
    expect(mails.filter((m) => /closed/.test(m.subject))).toEqual([]);
  });
});
