// An auditor's link (cloud/src/headless/auditor.ts) opens the company's approvals record to anyone who holds it. Making
// one is a change to who reads the company: a fresh passkey check, the owners told, a list to find it in, and its end
// when the person who made it leaves or changes role.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant, eve: TestPerson;
beforeEach(async () => { c = testCloud(); t = await c.tenant("northwind"); eve = await addPerson(c, "northwind", t.session, "owner", "Eve Owner"); });
afterEach(() => c.close());

const LINKS = "/v1/headless/auditor-links";
const body = { days: 30, label: "Year end" };
const make = async (p: TestPerson) => c.req("POST", LINKS, { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey), body });
const byOwner = async (path: string, b: unknown = {}) => c.req("POST", path, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: b });
const open = (url: unknown) => c.req("GET", new URL(url as string).pathname);

describe("an auditor's link", () => {
  it("needs a fresh passkey check: a session alone, or a key, makes none", async () => {
    const r = await c.req("POST", LINKS, { key: eve.session, body });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("step_up_required");
    expect((await c.req("POST", LINKS, { key: t.key, body })).status).toBe(403);
    expect((await make(eve)).status).toBe(201);
    const viewer = await addPerson(c, "northwind", t.session, "viewer", "Vic Viewer"), cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
    expect((await make(viewer)).status).toBe(403);
    expect((await make(cfo)).status).toBe(201);
  });

  it("is on the security log when made and when revoked", async () => {
    const id = (await make(eve)).json.id as string;
    expect((await c.req("POST", `${LINKS}/${id}/revoke`, { key: t.session })).status).toBe(200);
    const rows = await c.env.sql.all("SELECT kind, route, actor FROM security_log WHERE route LIKE '%auditor-links%' ORDER BY at, kind");
    expect(rows).toEqual([{ kind: "key.created", route: `POST ${LINKS}`, actor: eve.id }, { kind: "key.revoked", route: `POST ${LINKS}/{id}/revoke`, actor: t.owner }]);
  });

  it("is listed for an owner and the CFO, without its address; not for another role, a key or another company", async () => {
    const made = (await make(eve)).json;
    const list = await c.req("GET", LINKS, { key: t.session });
    expect(list.status).toBe(200);
    expect(list.json.links).toEqual([{ id: made.id, label: "Year end", made_by: eve.id, made_at: expect.any(String), expires_at: made.expires_at, revoked_at: null, status: "active" }]);
    expect(JSON.stringify(list.json)).not.toContain("/v1/headless/audit/");
    const viewer = await addPerson(c, "northwind", t.session, "viewer", "Vic Viewer");
    expect((await c.req("GET", LINKS, { key: viewer.session })).status).toBe(403);
    expect((await c.req("GET", LINKS, { key: t.key })).status).toBe(403);
    const other = await c.tenant("other");
    expect((await c.req("GET", LINKS, { key: other.session })).json.links).toEqual([]);
    expect((await c.req("POST", `${LINKS}/${made.id as string}/revoke`, { key: t.session })).status).toBe(200);
    expect((await c.req("GET", LINKS, { key: t.session })).json.links).toMatchObject([{ id: made.id, status: "revoked" }]);
  });

  it.each([["deactivate", {}], ["role", { role: "viewer" }], ["erase", {}]])("ends when its maker leaves (%s)", async (how, b) => {
    const url = (await make(eve)).json.url;
    expect((await open(url)).status).toBe(200);
    expect((await byOwner(`/v1/users/${eve.id}/${how}`, b)).status).toBe(200);
    expect((await open(url)).status).toBe(404);
  });

  it("ends when a passkey of its maker is removed", async () => {
    const url = (await make(eve)).json.url;
    expect((await c.req("DELETE", `/v1/users/${eve.id}/passkeys/${eve.passkey.credential_id}`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) })).status).toBe(200);
    expect((await open(url)).status).toBe(404);
  });

  it("another person's leaving ends no link of someone else", async () => {
    const url = (await make(eve)).json.url;
    const vic = await addPerson(c, "northwind", t.session, "viewer", "Vic Viewer");
    expect((await byOwner(`/v1/users/${vic.id}/deactivate`)).status).toBe(200);
    expect((await open(url)).status).toBe(200);
  });
});
