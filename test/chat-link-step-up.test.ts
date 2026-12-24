// Who may talk to a company from a chat or by mail (cloud/src/headless/routes.ts): a linked Slack workspace or Teams team
// reads what waits and the day's brief and files asks; a listed sender files asks. So linking one takes the owner's fresh
// passkey check, as a chat hook does, and each change is on the company's security log.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant;
beforeEach(async () => { c = testCloud(); t = await c.tenant("northwind"); });
afterEach(() => c.close());

describe.each([
  ["/v1/headless/channels", { channel: "slack", external_id: "T0TEST999" }],
  ["/v1/headless/email-senders", { email: "ap@supplier.example" }],
])("%s", (path, body) => {
  it("a session alone, or a key, adds none; a fresh passkey check does", async () => {
    const bare = await c.req("POST", path, { key: t.session, body });
    expect([bare.status, bare.json.code]).toEqual([403, "step_up_required"]);
    expect((await c.req("POST", path, { key: t.key, body })).status).toBe(403);
    expect((await c.req("POST", path, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body })).status).toBe(201);
  });

  it("adding and removing are on the security log; removing needs no second check", async () => {
    const id = (await c.req("POST", path, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body })).json.id as string;
    expect((await c.req("POST", `${path}/${id}/remove`, { key: t.session })).status).toBe(200);
    expect(await c.env.sql.all("SELECT kind, route, actor FROM security_log WHERE route LIKE ? AND status < 300 ORDER BY route", [`POST ${path}%`]))
      .toEqual([{ kind: "policy.change", route: `POST ${path}`, actor: t.owner }, { kind: "policy.change", route: `POST ${path}/{id}/remove`, actor: t.owner }]);
  });
});
