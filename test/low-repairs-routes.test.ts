// Small doors, each closed to the one wrong use found (24 Dec 2026): a chat message taken twice, a passkey's yes to one
// change used for another act, guests of the demo company reading each other, an agent's payee nobody can read, and a new
// supplier named like one on file.
import { createHmac, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { passportChallenge, signSpend } from "../src/agentpass/passport.js";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { slackCommand, teamsMessage } from "../cloud/src/headless/channels.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { addPerson, cloudAssertion, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant;
beforeEach(async () => { useCloudPqSecret("agent-passport-routes-test-secret-not-a-real-one-0123456789"); c = testCloud(); t = await c.tenant("northwind"); });
afterEach(() => { useCloudPqSecret(null); c.close(); });

describe("a signed chat message is taken once", () => {
  /** Every edge of a fixed counting window in the ten minutes a message may live. */
  const moments = (start: Date) => [0, 30, 61, 120, 299].map((s) => new Date(start.getTime() + s * 1000));

  it("Slack: the same signed command again is refused, also minutes later; the next command is taken", async () => {
    const env = { sql: c.env.sql, origin: "https://cloud.test", slackSecret: "slack-signing-secret-for-tests-only" };
    await c.env.sql.run("INSERT INTO headless_channel_links (tenant_id, id, channel, external_id, linked_by, linked_at) VALUES (?, 'l1', 'slack', 'T123', 'u', ?)", [t.id, c.clock.now.toISOString()]);
    const send = (start: Date, now: Date, text = "what is waiting") => {
      const body = `team_id=T123&user_id=U99&text=${encodeURIComponent(text)}&command=%2Fpurser`, ts = String(Math.floor(start.getTime() / 1000));
      return slackCommand(env, new Headers({ "x-slack-request-timestamp": ts, "x-slack-signature": `v0=${createHmac("sha256", env.slackSecret).update(`v0:${ts}:${body}`).digest("hex")}` }), body, now);
    };
    const [first, ...again] = moments(c.clock.now);
    expect(await send(first!, first!)).toMatchObject({ response_type: "ephemeral" });
    for (const at of again) await expect(send(first!, at)).rejects.toMatchObject({ code: "replayed" });
    expect(await send(first!, again[0]!, "brief")).toMatchObject({ response_type: "ephemeral" });
  });

  it("Teams: the same message again is refused on both sides of a ten-minute edge", async () => {
    const token = Buffer.from("teams-token-for-tests-only-0123456789").toString("base64"), env = { sql: c.env.sql, origin: "https://cloud.test", teamsTokens: { northwind: token } };
    const start = new Date(Math.ceil(c.clock.now.getTime() / 600_000) * 600_000 - 30_000);
    const body = JSON.stringify({ type: "message", id: "m-1", timestamp: start.toISOString(), text: "<at>Purser</at> what is waiting", from: { id: "p1" } });
    const send = (now: Date) => teamsMessage(env, "northwind", new Headers({ authorization: `HMAC ${createHmac("sha256", Buffer.from(token, "base64")).update(body, "utf8").digest("base64")}` }), body, now);
    const [first, ...again] = moments(start);
    expect(await send(first!)).toMatchObject({ type: "message" });
    for (const at of again) await expect(send(at)).rejects.toMatchObject({ code: "replayed" });
  });
});

it("an owner's passkey yes to one proposed change is no step-up for anything else, and still confirms that change", async () => {
  const p = await c.req("POST", "/v1/keys", { key: t.key, body: { name: "books", scopes: ["read"] } });
  const id = (p.json.change as { id: string }).id;
  const ask = async () => (await c.req("POST", `/v1/changes/${id}/challenge`, { key: t.session })).json as { challenge_id: string; challenge: string };
  const ch = await ask(), body = { challenge_id: ch.challenge_id, credential_id: t.ownerPasskey.credential_id, assertion: signInAssertion(t.ownerPasskey, ch.challenge) };
  expect((await c.req("POST", "/v1/auth/step-up", { key: t.session, body })).status).toBe(401);
  expect((await c.req("POST", `/v1/changes/${id}/confirm`, { key: t.session, body })).status).toBeLessThan(300);
  // The two are told apart by what they were issued for.
  const s = await c.req("POST", "/v1/auth/step-up/start", { key: t.session });
  expect([String(s.json.challenge_id)[0], ch.challenge_id[0]]).toEqual(["u", "v"]);
});

it("a guest of the demo company may leave a note for Purser, and reads nobody else's", async () => {
  const g = (await c.req("POST", "/v1/auth/guest", { key: null })).json as { session: string; tenant: string };
  await c.env.sql.run("INSERT INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES ('t_demo_company', 'fb_1', 'u_guest', 'call me on 06', ?)", [c.clock.now.toISOString()]);
  expect((await c.req("POST", "/v1/feedback", { key: g.session, body: { text: "my number is 06" } })).status).toBe(201);
  expect((await c.req("GET", "/v1/feedback", { key: g.session })).json.items).toEqual([]);
});

it("an agent's spend for a payee with a hidden character is refused before the CFO is asked", async () => {
  const agent = compositeSigner(new Uint8Array(32).fill(7)), cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
  const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: { agent_id: "sourcing", agent_name: "Sourcing agent",
    agent_key: { scheme: agent.scheme, key_id: agent.key_id, ed25519: agent.ed25519, ml_dsa_65: agent.ml_dsa_65 }, currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: cfo.passkey.credential_id } });
  const sha = d.json.sha256 as string;
  expect((await c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body: d.json.body, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) } })).status).toBe(201);
  const check = async (payee: string) => {
    const s = signSpend({ schema: "purser.agent-spend/v1", passport_sha256: sha, nonce: randomBytes(12).toString("base64url"), payee, amount_cents: 9_000_000, currency: "EUR", at: c.clock.now.toISOString() }, agent);
    return (await c.req("POST", "/v1/agents/spend-check", { body: { company: "northwind", passport_sha256: sha, request: s.request, signature: s.signature, charge: { payee, amount_cents: 9_000_000, currency: "EUR" } } })).json;
  };
  expect(await check("Bergtex\u200B Textil")).toMatchObject({ ok: false, code: "hidden_characters" });
  expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM agent_spend_asks"))!.n).toBe(0);
  expect(await check("Bergtex Textil")).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
});
