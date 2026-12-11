// Automatic revocation on an anomaly (P08-033): a signed-in person whose passkey checks keep failing (five in fifteen
// minutes: a step-up or an approval whose assertion does not verify) is signed out everywhere at once, and every owner
// is told. Only failures made with that person's own live session count, so no one can sign someone else out by
// failing in their name.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { softPasskey } from "../src/metal/softPasskey.js";
import { signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); });
afterEach(() => c.close());

const wrong = softPasskey();
async function failStepUp(session: string): Promise<number> {
  const ch = await c.req("POST", "/v1/auth/step-up/start", { key: session });
  const r = await c.req("POST", "/v1/auth/step-up", { key: session, body: { challenge_id: ch.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: signInAssertion({ ...A.ownerPasskey, pk: wrong }, ch.json.challenge as string) } });
  return r.status;
}

describe("signed out everywhere after repeated failed passkey checks", () => {
  it("four failures leave the session; the fifth ends every session of that person and tells the owners", async () => {
    for (let i = 0; i < 4; i++) expect([401, 403]).toContain(await failStepUp(A.session));
    expect((await c.req("GET", "/v1/me", { key: A.session })).status).toBe(200);
    expect([401, 403]).toContain(await failStepUp(A.session));
    expect((await c.req("GET", "/v1/me", { key: A.session })).status).toBe(401);
    const told = await c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'security.sessions_ended'", [A.id]);
    expect(told).toHaveLength(1);
    expect(told[0]!.detail_json).toContain("passkey_failures");
  });

  it("failures without a session (a sign-in with someone's name) sign no one out", async () => {
    for (let i = 0; i < 6; i++) {
      const ch = await c.req("POST", "/v1/auth/challenge", { body: { tenant: "alpha" } });
      await c.req("POST", "/v1/auth/login", { body: { tenant: "alpha", challenge_id: ch.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: signInAssertion({ ...A.ownerPasskey, pk: wrong }, ch.json.challenge as string) } });
    }
    expect((await c.req("GET", "/v1/me", { key: A.session })).status).toBe(200);
  });
});
