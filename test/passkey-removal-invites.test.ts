// Removing a passkey (DELETE /v1/users/{id}/passkeys/{credential}) ends the person's sessions. An invite they hold, or one
// they started for someone else, must end with them: else whoever had the passkey lets themselves in again with it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { addPerson, ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
let c: TestCloud, t: TestTenant, eve: TestPerson;
beforeEach(async () => { c = testCloud(); t = await c.tenant("northwind"); eve = await addPerson(c, "northwind", t.session, "owner", "Eve Owner"); });
afterEach(() => c.close());

async function redeem(e: Record<string, unknown>): Promise<number> {
  const pk = softPasskey(), a = pk.assert("0x00", { challenge: signInChallengeFor(e.token as string), origin: ORIGIN, rpId: RP });
  return (await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: "northwind", enrolment_id: e.enrolment_id, token: e.token, credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))),
    x: Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url"),
    assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } })).status;
}
const invite = async (p: TestPerson, id: string) => {
  const r = await c.req("POST", `/v1/users/${id}/enrolment`, { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey) });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json;
};
const removeEves = async () => expect((await c.req("DELETE", `/v1/users/${eve.id}/passkeys/${eve.passkey.credential_id}`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) })).status).toBe(200);

describe("removing a person's passkey ends their open invites", () => {
  it("their own", async () => {
    const e = await invite(eve, eve.id);
    await removeEves();
    expect(await redeem(e)).toBe(401);
  });

  it("one they started for another person", async () => {
    const u = await c.req("POST", "/v1/users", { key: eve.session, headers: await stepUpHeaders(c, eve.session, eve.passkey), body: { display_name: "Mallory", role: "owner" } });
    const e = await invite(eve, u.json.id as string);
    await removeEves();
    expect(await redeem(e)).toBe(401);
  });

  it("an invite started after the removal lets them in; another owner's invites stay", async () => {
    const u = await c.req("POST", "/v1/users", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { display_name: "Noor", role: "viewer" } });
    const others = await invite({ id: t.owner, session: t.session, passkey: t.ownerPasskey } as TestPerson, u.json.id as string);
    await removeEves();
    const again = await invite({ id: t.owner, session: t.session, passkey: t.ownerPasskey } as TestPerson, eve.id);
    expect(await redeem(others)).toBe(201);
    expect(await redeem(again)).toBe(201);
  });
});
