// Whose card is it? Every company's card at the one sandbox account has the same kind of nickname, so a nickname proves
// nothing. An outside reading, 24 Dec 2026: an agent without a card adopted any live card that matched by nickname, so a
// company could adopt, freeze, change or test another company's. These tests hold: a card belongs to the company whose own
// signed action made it, it is checked again right before the gateway is asked, and only the demo shows recorded cards.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../cloud/src/crypto.js";
import { canonicalAction, CARD_ACTION_KINDS } from "../cloud/src/agentCards.js";
import { DEMO_TENANT } from "../cloud/src/guest/guest.js";
import { AwxCardsDesk } from "../worker/src/awxCards.js";
import { approvalChallengeOf } from "../src/lib/challengeDomain.js";
import type { CardsAsk } from "../src/airwallex/cardGate.js";
import { fakeSandbox } from "./support/awxCardsFake.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
const RECORDED = "29c779e4-907b-43e5-b420-2f5cffc1ac58"; // docs/runs/2026-11-20-card-drill.json
type Agents = { agents: { agent: string; card: { last4: string; card_id_last4: string } | null; older: unknown[] }[]; caps: { cards: number } };

let c: TestCloud, A: TestTenant, B: TestTenant, s: ReturnType<typeof fakeSandbox>, asked: CardsAsk[], ownedByA: string;
const ask = (t: TestTenant, kind: string, agent = "sourcing") => c.req("POST", "/v1/cards/actions", { key: t.session, body: { kind, agent } });
const sign = (t: TestTenant, action: { id: string; challenge: string }) => {
  const a = t.ownerPasskey.pk.assert("0x00", { challenge: action.challenge, origin: ORIGIN, rpId: RP });
  return c.req("POST", `/v1/cards/actions/${action.id}/sign`, { key: t.session, body: { credential_id: t.ownerPasskey.credential_id, assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
};
const act = async (t: TestTenant, kind: string, agent = "sourcing") => { const a = await ask(t, kind, agent); expect(a.status, JSON.stringify(a.json)).toBe(201); return sign(t, a.json.action as { id: string; challenge: string }); };
const view = async (key: string) => (await c.req("GET", "/v1/cards", { key })).json as unknown as Agents;
const cardOf = (v: Agents, agent = "sourcing") => v.agents.find((x) => x.agent === agent)!;
const rowOf = (t: TestTenant) => c.env.sql.first<{ card_id: string; action_sha256: string }>("SELECT card_id, action_sha256 FROM agent_cards WHERE tenant_id = ? AND agent = 'sourcing'", [t.id]);
/** What the old code left behind: another company's card in B's own records, marked "adopted". */
const staleAdoption = async (cardId: string) => c.env.sql.run("INSERT INTO agent_cards (tenant_id, agent, card_id, last4, status, per_tx_cents, monthly_cents, created_at, updated_at, action_sha256) VALUES (?, 'sourcing', ?, '1902', 'ACTIVE', 3000, 10000, 'x', 'x', 'adopted')", [B.id, cardId]);
const touchesA = () => asked.filter((q) => JSON.stringify(q).includes(ownedByA));

beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("alpha"); B = await c.tenant("beta");
  s = fakeSandbox(); asked = [];
  const desk = new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: "id", AIRWALLEX_API_KEY: "k", AWX_CARDS_WRITE: "on" }, { fetchImpl: s.fetchImpl });
  c.env.awxCards = { ask: (q) => { asked.push(q); return desk.ask(q); } };
  await c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', '2026-11-15T00:00:00Z')");
  expect((await act(A, "issue")).json).toMatchObject({ status: "done" });
  ownedByA = (await rowOf(A))!.card_id;
  asked.length = 0;
});
afterEach(() => c.close());

describe("company B and company A's card", () => {
  it("does not see it, does not adopt it, and can still get a card of its own", async () => {
    const v = await view(B.session);
    expect(v.agents.map((x) => [x.card, x.older])).toEqual([[null, []], [null, []], [null, []]]);
    expect(v.caps.cards).toBe(0);
    expect(await rowOf(B)).toBeFalsy();
    expect((await act(B, "issue")).json).toMatchObject({ status: "done" });
    expect((await rowOf(B))!.card_id).not.toBe(ownedByA);
    expect(cardOf(await view(A.session)).card!.card_id_last4).toBe(ownedByA.slice(-4));
  });

  it("cannot freeze, unfreeze, change, test, edge-test or tidy it, with or without an old adoption in B's records", async () => {
    for (const stale of [false, true]) {
      if (stale) await staleAdoption(ownedByA);
      for (const kind of CARD_ACTION_KINDS.filter((k) => k !== "issue")) {
        const r = await ask(B, kind);
        expect(r.status, `${kind} ${stale}`).toBe(409);
      }
      expect(cardOf(await view(B.session)).card).toBeNull();
    }
    expect(touchesA()).toEqual([]);
    expect(s.cards.get(ownedByA)).toMatchObject({ card_status: "ACTIVE" });
    // The old adoption is no card of B's: it does not stand in the way of B's own.
    expect((await act(B, "issue")).json).toMatchObject({ status: "done" });
    expect((await rowOf(B))!.card_id).not.toBe(ownedByA);
  });

  it("an action already written down before this check is refused at the signature, and nothing is asked of the gateway", async () => {
    await staleAdoption(ownedByA);
    const at = c.env.now?.() ?? new Date();
    const user = (await c.env.sql.first<{ user_id: string }>("SELECT user_id FROM credentials WHERE tenant_id = ? AND credential_id = ?", [B.id, B.ownerPasskey.credential_id]))!.user_id;
    for (const kind of ["freeze", "unfreeze", "limits", "test", "edge", "tidy"] as const) {
      const limits = { per_tx_cents: 3000, monthly_cents: 10000 };
      const json = canonicalAction({ company: B.id, agent: "sourcing", kind, card_id: ownedByA, limits: kind === "limits" ? limits : null, amount_cents: kind === "test" ? 3500 : null, card_ids: kind === "tidy" ? [ownedByA] : null, amounts_cents: kind === "edge" ? [3000, 3001] : null, by: user, nonce: `n-${kind}`, issued_at: at.toISOString(), expires_at: "2027-12-31T00:00:00.000Z" });
      const sha = await sha256Hex(json), challenge = await approvalChallengeOf(sha), id = `ca_${sha.slice(0, 16)}`;
      await c.env.sql.run("INSERT INTO card_actions (tenant_id, id, sha256, kind, agent, action_json, challenge, by_user, created_at, expires_at, status) VALUES (?, ?, ?, ?, 'sourcing', ?, ?, ?, ?, '2027-12-31T00:00:00.000Z', 'pending')", [B.id, id, sha, kind, json, challenge, user, at.toISOString()]);
      const r = await sign(B, { id, challenge });
      expect(r.json.status, `${kind} ${JSON.stringify(r.json)}`).not.toBe("done");
    }
    expect(touchesA()).toEqual([]);
    expect(s.cards.get(ownedByA)).toMatchObject({ card_status: "ACTIVE" });
  });

  it("a card that stops being B's between the request and the signature is not acted on", async () => {
    await act(B, "issue");
    const mine = (await rowOf(B))!.card_id;
    const a = (await ask(B, "freeze")).json.action as { id: string; challenge: string };
    await c.env.sql.run("UPDATE agent_cards SET card_id = ? WHERE tenant_id = ?", [ownedByA, B.id]);
    asked.length = 0;
    const r = await sign(B, a);
    expect(r.json.status).not.toBe("done");
    expect(asked).toEqual([]);
    expect([mine, ownedByA].map((x) => s.cards.get(x)!.card_status)).toEqual(["ACTIVE", "ACTIVE"]);
  });

  it("a new card's answer that names A's card is not written down as B's", async () => {
    const real = c.env.awxCards!;
    c.env.awxCards = { ask: async (q) => (q.op === "create" ? real.ask({ op: "card", card_id: ownedByA }) : real.ask(q)) };
    expect((await act(B, "issue")).json.status).toBe("failed");
    expect(await rowOf(B)).toBeFalsy();
  });
});

describe("cards nobody's signed action made", () => {
  it("an unknown card, and a recorded one, are never adopted by an ordinary company", async () => {
    s.seed({ nick_name: "sourcing agent: warehouse and data software (3efefc)", card_status: "ACTIVE", per: 30, month: 100, last4: "1423" });
    s.seed({ card_id: RECORDED, nick_name: "sourcing agent: warehouse and data software (card-drill)", card_status: "ACTIVE", per: 30, month: 100, last4: "6051" });
    await c.env.sql.run("DELETE FROM card_reads"); // no list kept from A's visit
    const v = await view(B.session);
    expect(cardOf(v)).toMatchObject({ card: null, older: [] });
    expect(JSON.stringify(v)).not.toMatch(/1423|6051/);
    expect(asked.filter((q) => q.op === "list")).toEqual([]);
  });

  it("the demo shows the recorded cards only: no company's, no unknown one, and none another company holds", async () => {
    s.seed({ card_id: RECORDED, nick_name: "sourcing agent: warehouse and data software (card-drill)", card_status: "ACTIVE", per: 30, month: 100, last4: "6051" });
    s.seed({ nick_name: "support agent: helpdesk software (3efefc)", card_status: "ACTIVE", per: 60, month: 150, last4: "7788" });
    const guest = ((await c.req("POST", "/v1/auth/guest", { key: null })).json as { session: string }).session;
    const v = await view(guest);
    expect(cardOf(v).card).toMatchObject({ last4: "6051" });
    expect(v.agents.filter((x) => x.agent !== "sourcing").every((x) => !x.card && !x.older.length)).toBe(true);
    expect(cardOf(v).older).toEqual([]);
    expect(JSON.stringify(v)).not.toContain("7788");
    // An old adoption of a company's card in the demo's own records shows nothing either.
    await c.env.sql.run("UPDATE agent_cards SET card_id = ? WHERE tenant_id = ?", [ownedByA, DEMO_TENANT]);
    await c.env.sql.run("DELETE FROM card_reads");
    asked.length = 0;
    expect(cardOf(await view(guest)).card?.last4 ?? "6051").toBe("6051");
    expect(touchesA()).toEqual([]);
  });

  it("a company's own one-cent-over run is not published: its owner's name and card stay its own", async () => {
    expect((await act(A, "edge")).json).toMatchObject({ status: "done" });
    expect((await c.req("GET", "/v1/cards/edge/latest", { key: null })).status).toBe(404);
  });
});
