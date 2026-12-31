// The key the fraud lab hands its invoices in with (infra/azure/services/fraudLab.md) may read and manage everything in the lab's own company.
// An owner could always make one by the API; the page offers it only in the sandbox outside Cloudflare, to a company that is no pilot. What making one asks is as
// it was: a signed-in owner, and once more that owner's passkey where the company asks for it. A key may only propose it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { azureElsewhere } from "../src/azure/elsewhere.js";
import { forgetDeployment, useDeployment } from "../cloud/src/aiReader.js";
import { consolePage } from "../cloud/src/console.js";
import { ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, lab: TestTenant;
const KEY = { name: "fraud lab", scopes: ["read", "admin"], expires_in_days: 365 };
const offered = async (t: TestTenant) => (await c.req("GET", "/v1/sandbox", { key: t.session })).json.admin_key;
beforeEach(async () => { forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null, ["fraud-lab"]) }); c = testCloud(); lab = await c.tenant("fraud-lab", { sandbox: true }); });
afterEach(() => { c.close(); forgetDeployment(); });

describe("the lab's key", () => {
  it("is refused to nobody and to a key, which may only propose it; and to a session without a fresh passkey where the company asks for one", async () => {
    expect((await c.req("POST", "/v1/keys", { body: KEY })).status).toBe(401);
    const by = await c.req("POST", "/v1/keys", { key: lab.key, body: KEY });
    expect([by.status, JSON.stringify(by.json)]).toEqual([expect.any(Number) as number, expect.not.stringContaining("pck_") as string]);
    expect(by.status === 202 || by.status >= 400).toBe(true);
    expect((await c.req("POST", "/v1/security/settings", { key: lab.session, headers: await stepUpHeaders(c, lab.session, lab.ownerPasskey), body: { step_up: true } })).status).toBeLessThan(300);
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    expect(await c.req("POST", "/v1/keys", { key: lab.session, body: KEY })).toMatchObject({ status: 403, json: { code: "step_up_required" } });
  });
  it("is made by the owner with the passkey, and is what the lab asks for", async () => {
    const r = await c.req("POST", "/v1/keys", { key: lab.session, headers: await stepUpHeaders(c, lab.session, lab.ownerPasskey), body: KEY }), key = String(r.json.api_key);
    expect([r.status, key]).toEqual([201, expect.stringMatching(/^pck_/) as string]);
    expect((await c.req("GET", "/v1/me", { key })).json).toMatchObject({ tenant: { slug: "fraud-lab" }, kind: "key", scopes: ["read", "admin"], own_invoices: "open" });
  });
  it("is offered on the page only there: not to an ordinary company, not to a pilot, and nowhere on the live product", async () => {
    expect(await offered(lab)).toBe(true);
    expect(await offered(await c.tenant("ordinary"))).toBeUndefined();
    expect(await offered(await c.tenant("a-pilot", { pilot: true }))).toBe(false);
    forgetDeployment();
    expect(await offered(lab)).toBe(false);
    const page = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "", engine: true } as never);
    expect(page).toContain("if(x.admin_key){");
    expect(page).toContain("cs.scope.read_admin");
  });
});
