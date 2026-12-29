// Whose card is it? Every company's card at the one sandbox account has the same kind of nickname, so a nickname proves
// nothing. An outside reading, 24 Dec 2026: an agent without a card adopted any live card that matched by nickname, so a
// company could adopt, freeze, change or test another company's. These tests hold: a card belongs to the company whose own
// signed action made it, it is checked again right before the gateway is asked, and only the demo shows recorded cards.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { holdsNumber } from "./helpers/holdsNumber.js";
import { sha256Hex } from "../cloud/src/crypto.js";
import { canonicalAction, CARD_ACTION_KINDS } from "../cloud/src/agentCards.js";
import { DEMO_TENANT } from "../cloud/src/guest/guest.js";
import { AwxCardsDesk } from "../worker/src/awxCards.js";
import { approvalChallengeOf } from "../src/lib/challengeDomain.js";
import type { CardsAnswer, CardsAsk } from "../src/airwallex/cardGate.js";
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
const staleAdoption = async (cardId: string, tenantId = B.id) => c.env.sql.run("INSERT INTO agent_cards (tenant_id, agent, card_id, last4, status, per_tx_cents, monthly_cents, created_at, updated_at, action_sha256) VALUES (?, 'sourcing', ?, '1902', 'ACTIVE', 3000, 10000, 'x', 'x', 'adopted')", [tenantId, cardId]);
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
      // Refused at the signature itself, before the action is claimed (the check before each call is behind it).
      expect([r.status, r.json.error], kind).toEqual([409, expect.stringContaining("not one your company issued")]);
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
    expect(r.status).toBe(409);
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

describe("the check right before each call, on its own", () => {
  it("a card that stops being B's between the edge test's two purchases gets no second one", async () => {
    await act(B, "issue");
    const mine = (await rowOf(B))!.card_id, real = c.env.awxCards!;
    asked.length = 0;
    // After the signature was checked and the first purchase was answered, the records no longer give the card to B.
    c.env.awxCards = { ask: async (q) => { const x = await real.ask(q); if (q.op === "simulate") await c.env.sql.run("UPDATE agent_cards SET action_sha256 = 'adopted' WHERE tenant_id = ?", [B.id]); return x; } };
    const r = (await act(B, "edge")).json;
    expect(asked.filter((q) => q.op === "simulate")).toEqual([expect.objectContaining({ card_id: mine, amount_cents: 3000 })]);
    expect(r).toMatchObject({ status: "failed", reason: expect.stringContaining("not one your company issued"), tries: [{ amount_cents: 3000 }] });
  });
});

describe("a new card whose answer was lost, and two at once: never a second live card", () => {
  const LOST = { ok: false, code: "no_answer", reason: "the sandbox did not answer" } as const;
  const creates = () => asked.filter((q) => q.op === "create") as Extract<CardsAsk, { op: "create" }>[];
  const cardsMade = () => [...s.cards.keys()].filter((id) => id !== ownedByA);
  /** The create reaches Airwallex and makes the card; its answer is what `answer` says (the lost one, by default). */
  const lose = (answer: (n: number) => CardsAnswer | null = () => LOST) => {
    const real = c.env.awxCards!; let n = 0;
    c.env.awxCards = { ask: async (q) => { const x = await real.ask(q); return q.op === "create" ? answer(++n) ?? x : x; } };
    return () => { c.env.awxCards = real; };
  };
  /** Five minutes and more after the signature. */
  const later = () => c.env.sql.run("UPDATE card_actions SET signed_at = '2026-11-01T00:00:00.000Z' WHERE signed_at IS NOT NULL AND tenant_id = ?", [B.id]);

  it("asked again, the same request goes out: the first card is written down, and no second is made", async () => {
    const found = lose();
    const first = (await act(B, "issue")).json;
    expect(first).toMatchObject({ status: "failed", reason: expect.stringMatching(/ask again.*same request/) });
    expect(await rowOf(B)).toBeFalsy();
    expect(cardsMade()).toHaveLength(1);
    // Still no answer the second time: the third is that same request too, not the second's own.
    const again = await ask(B, "issue");
    expect((again.json.action as { lines: string[] }).lines.join(" ")).toMatch(/same request/);
    expect((await sign(B, again.json.action as { id: string; challenge: string })).json.status).toBe("failed");
    found();
    expect((await act(B, "issue")).json).toMatchObject({ status: "done" });
    expect(new Set(creates().map((q) => q.action_sha256))).toEqual(new Set([first.sha256]));
    expect(cardsMade()).toHaveLength(1);
    expect((await rowOf(B))!.card_id).toBe(cardsMade()[0]);
    // It is B's to see and to freeze.
    expect(cardOf(await view(B.session)).card!.card_id_last4).toBe(cardsMade()[0]!.slice(-4));
    expect((await act(B, "freeze")).json).toMatchObject({ status: "done" });
  });

  it("an answer that cannot say whether the card was made counts as lost; the terms of the first request are repeated", async () => {
    const found = lose((n) => [{ ok: false, code: "airwallex", reason: "x", status: 502 }, { ok: false, code: "airwallex", reason: "unreadable" }, { ok: false, code: "airwallex", reason: "x", status: 400, awx_code: "duplicate_request" }, { ok: false, code: "writes_off", reason: "x" }][n - 1] as CardsAnswer ?? null);
    const { sha256 } = (await act(B, "issue")).json as { sha256: string };
    for (let i = 0; i < 3; i++) expect((await act(B, "issue")).json.status).toBe("failed");
    found();
    expect((await act(B, "issue")).json).toMatchObject({ status: "done" });
    expect(creates().map((q) => q.action_sha256)).toEqual(Array(5).fill(sha256));
    expect(cardsMade()).toHaveLength(1);
  });

  it("a request Airwallex refused outright made no card: the next one is a new request", async () => {
    const real = c.env.awxCards!;
    c.env.awxCards = { ask: async (q) => (q.op === "create" ? (asked.push(q), { ok: false, code: "airwallex", reason: "the sandbox refused the call", status: 400, awx_code: "validation_failed" }) : real.ask(q)) };
    await act(B, "issue");
    c.env.awxCards = real;
    expect((await act(B, "issue")).json).toMatchObject({ status: "done" });
    expect(new Set(creates().map((q) => q.action_sha256)).size).toBe(2);
    expect(cardsMade()).toHaveLength(1);
  });

  it("an action asked for before the answer was lost is refused at the signature: it would be a second request", async () => {
    const one = (await ask(B, "issue")).json.action as { id: string; challenge: string }, two = (await ask(B, "issue")).json.action as typeof one;
    const found = lose();
    expect((await sign(B, one)).json.status).toBe("failed");
    found();
    const r = await sign(B, two);
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/ask again/);
    expect(creates()).toHaveLength(1);
    expect(cardsMade()).toHaveLength(1);
  });

  it("two signed at the same moment: one runs, the other is refused while it does", async () => {
    const one = (await ask(B, "issue")).json.action as { id: string; challenge: string }, two = (await ask(B, "issue")).json.action as typeof one;
    const real = c.env.awxCards!;
    let second: Awaited<ReturnType<typeof sign>> | undefined, asking: Awaited<ReturnType<typeof ask>> | undefined;
    // While the first create is under way at Airwallex, the second action is signed, and a third is asked for.
    c.env.awxCards = { ask: async (q) => { if (q.op === "create" && !second) { second = {} as never; asking = await ask(B, "issue"); second = await sign(B, two); } return real.ask(q); } };
    expect((await sign(B, one)).json).toMatchObject({ status: "done" });
    expect([second!.status, asking!.status]).toEqual([409, 409]);
    expect(second!.json.error).toMatch(/being made/);
    expect(cardsMade()).toHaveLength(1);
    expect((await rowOf(B))!.card_id).toBe(cardsMade()[0]);
  });

  it("the claim itself refuses, when the other one starts between the reading and the claim", async () => {
    const one = (await ask(B, "issue")).json.action as { id: string; challenge: string }, two = (await ask(B, "issue")).json.action as typeof one;
    const real = c.env.sql.run;
    let started = false;
    c.env.sql.run = async (q, p) => {
      if (!started && /SET status = 'running'/.test(q)) { started = true; await real(`UPDATE card_actions SET status = 'running', signed_at = '${(c.env.now?.() ?? new Date()).toISOString()}' WHERE id = ?`, [one.id]); }
      return real(q, p);
    };
    try {
      const r = await sign(B, two);
      expect([started, r.status]).toEqual([true, 409]);
      expect(creates()).toEqual([]);
    } finally { c.env.sql.run = real; }
  });

  it("a card's row made here is never written over", async () => {
    const one = (await ask(B, "issue")).json.action as { id: string; challenge: string };
    const real = c.env.awxCards!, sha = "ab".repeat(32);
    // Whatever way another card of B's got written down meanwhile: it keeps its owner, and the answer says there is one more.
    c.env.awxCards = { ask: async (q) => {
      if (q.op === "create") {
        await c.env.sql.run("INSERT INTO card_actions (tenant_id, id, sha256, kind, agent, action_json, challenge, by_user, created_at, expires_at, status) VALUES (?, 'ca_other', ?, 'issue', 'sourcing', '{}', 'x', 'u', 'x', 'x', 'done')", [B.id, sha]);
        await c.env.sql.run("INSERT INTO agent_cards (tenant_id, agent, card_id, last4, status, created_at, updated_at, action_sha256) VALUES (?, 'sourcing', 'card_kept', '5555', 'ACTIVE', 'x', 'x', ?)", [B.id, sha]);
      }
      return real.ask(q);
    } };
    expect((await sign(B, one)).json).toMatchObject({ status: "failed", reason: expect.stringMatching(/has a card already/) });
    expect((await rowOf(B))!.card_id).toBe("card_kept");
  });

  it("a request that never finished (its Worker stopped) is repeated, after a while, as the same request", async () => {
    const one = (await ask(B, "issue")).json.action as { id: string; challenge: string; sha256: string };
    await sign(B, one);
    await c.env.sql.run("DELETE FROM agent_cards WHERE tenant_id = ?", [B.id]);
    await c.env.sql.run("UPDATE card_actions SET status = 'running', result_json = NULL WHERE tenant_id = ?", [B.id]);
    expect((await ask(B, "issue")).status).toBe(409);
    await later();
    expect((await act(B, "issue")).json).toMatchObject({ status: "done" });
    expect(new Set(creates().map((q) => q.action_sha256))).toEqual(new Set([one.sha256]));
    expect(cardsMade()).toHaveLength(1);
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
    expect(holdsNumber(JSON.stringify(v), "7788")).toBe(false);
    // An old adoption of a company's card in the demo's own records shows nothing either: still the recorded card.
    await staleAdoption(ownedByA, DEMO_TENANT);
    await c.env.sql.run("DELETE FROM card_reads");
    asked.length = 0;
    expect(cardOf(await view(guest)).card).toMatchObject({ last4: "6051", card_id_last4: RECORDED.slice(-4) });
    expect(touchesA()).toEqual([]);
  });

  it("a company's own one-cent-over run is not published: its owner's name and card stay its own", async () => {
    expect((await act(A, "edge")).json).toMatchObject({ status: "done" });
    expect((await c.req("GET", "/v1/cards/edge/latest", { key: null })).status).toBe(404);
  });
});
