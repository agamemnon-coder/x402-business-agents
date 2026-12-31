// A tie whose passkeys are gone (31 Dec 2026): after a new laptop the messages in Teams stopped, and nobody was told (cloud/node-host/azure/teamsTies.ts).
import { expect, it } from "vitest";
import { addPasskey, addPerson, signIn, stepUpHeaders, testCloud } from "./support/cloud.js";
import { BORIS, FakeTeams, tie, withTeams } from "./support/fakeTeams.js";

it("the passkey of the tie is replaced: it ends, and the company hears it once", async () => {
  const c = testCloud(); c.clock.now = new Date("2026-11-10T10:00:00Z");
  const ms = await new FakeTeams().init(), t = await withTeams(c, ms), A = await c.tenant("laptop"), cfo = await addPerson(c, "laptop", A.session, "cfo");
  const told = async () => (await c.env.sql.all<{ n: number }>("SELECT 1 AS n FROM security_events WHERE tenant_id = ? AND kind = 'teams.ended'", [A.id])).length;
  try {
    await tie(c, ms, { session: cfo.session, ownerPasskey: cfo.passkey } as never, BORIS);
    await t.round(); expect(await told()).toBe(0);
    c.clock.now = new Date("2026-11-12T10:00:00Z"); A.session = await signIn(c, "laptop", A.ownerPasskey);
    await addPasskey(c, "laptop", A.session, cfo.id); await t.round(); expect(await told()).toBe(0);
    expect((await c.req("DELETE", `/v1/users/${cfo.id}/passkeys/${cfo.passkey.credential_id}`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).status).toBe(200);
    await t.round(); await t.round();
    expect([await told(), await c.env.sql.all("SELECT 1 FROM teams_ties")]).toEqual([1, []]);
  } finally { t.off(); c.close(); }
});
