// Card actions in Purser Cloud (cloud/src/agentCards.ts) where something is missing or fails half way: no gateway, a
// company without the agent, a sandbox that does not list its cards, a cap reached between asking and signing, two
// signatures at once, another person's passkey, another company's action, and a freeze of several cards that stops early.
// Each is refused in words or recorded as failed; what is not signed and within the caps never reaches Airwallex.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AwxCardsDesk } from "../worker/src/awxCards.js";
import { FREEZE_MANY_MAX, type CardsAnswer, type CardsPort } from "../src/airwallex/cardGate.js";
import { CARDS_PER_COMPANY, WRITES_PER_DAY, WRITES_PER_DAY_ALL } from "../cloud/src/agentCards.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { addPerson, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { fakeSandbox } from "./support/awxCardsFake.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
type Ask = Parameters<CardsPort["ask"]>[0];
type Action = { id: string; challenge: string; sha256: string; lines: string[] };
let c: TestCloud, t: TestTenant, s: ReturnType<typeof fakeSandbox>, desk: AwxCardsDesk;
/** What the gateway answers (the sandbox desk, unless a test replaces it), and every call it got. */
let gateway: (a: Ask) => Promise<CardsAnswer>;
let asks: Ask[];

type Signer = { pk: TestTenant["ownerPasskey"]["pk"]; credential_id: string };
const assertion = (challenge: string, p: Signer = t.ownerPasskey) => {
  const a = p.pk.assert("0x00", { challenge, origin: ORIGIN, rpId: RP });
  return { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) };
};
const ask = (kind: string, agent = "sourcing", key = t.session) => c.req("POST", "/v1/cards/actions", { key, body: { kind, agent } });
const sign = (a: Action, o: { key?: string; by?: Signer; challenge?: string } = {}) =>
  c.req("POST", `/v1/cards/actions/${a.id}/sign`, { key: o.key ?? t.session, body: { credential_id: (o.by ?? t.ownerPasskey).credential_id, assertion: assertion(o.challenge ?? a.challenge, o.by) } });
async function asked(kind: string, agent = "sourcing"): Promise<Action> {
  const a = await ask(kind, agent);
  expect(a.status, JSON.stringify(a.json)).toBe(201);
  return a.json.action as Action;
}
const act = async (kind: string, agent = "sourcing") => (await sign(await asked(kind, agent))).json as Record<string, unknown>;
/** The writes that reached the gateway: anything but a read. */
const writes = () => asks.filter((a) => !["list", "card", "transactions", "scope"].includes(a.op));
const statusOf = async (a: Action) => (await c.env.sql.first<{ status: string }>("SELECT status FROM card_actions WHERE id = ?", [a.id]))!.status;
const issuedAgents = async (x: TestTenant, agents: [string, string][]) => {
  const db = new TenantDb(c.env.sql, x.id);
  await db.apply(agents.map(([agent, limits], i) =>
    db.insert("audit_rows", { seq: i + 1, ts: "2026-11-01T10:00:00Z", actor: agent, event: "card.issued", subject: agent, payload_json: JSON.stringify({ agent, last4: "0000", limits, currency: "EUR", nickname: `${agent} agent: software` }), prev_hash: "0", row_hash: String(i) })));
};
/** Actions already sent today, by a company. */
const sentToday = async (tenantId: string, n: number) => {
  const today = new Date(c.clock.now).toISOString().slice(0, 10);
  for (let i = 0; i < n; i++) await c.env.sql.run("INSERT INTO card_actions (tenant_id, id, sha256, kind, agent, action_json, challenge, by_user, created_at, expires_at, status, day) VALUES (?, ?, ?, 'freeze', 'sourcing', '{}', 'x', 'u', ?, ?, 'done', ?)",
    [tenantId, `old_${i}`, `${tenantId}_${i}`, today, today, today]);
};

beforeEach(async () => {
  c = testCloud();
  t = await c.tenant("acme");
  s = fakeSandbox();
  desk = new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: "id", AIRWALLEX_API_KEY: "k", AWX_CARDS_WRITE: "on" }, { fetchImpl: s.fetchImpl });
  asks = [];
  gateway = (a) => desk.ask(a);
  c.env.awxCards = { ask: (a) => { asks.push(a); return gateway(a); } } satisfies CardsPort;
  await issuedAgents(t, [["sourcing", "30.00 / 100.00"], ["support", "60.00 / 150.00"]]);
  await c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', '2026-11-08T00:00:00Z')");
});
afterEach(() => c.close());

describe("before anything is signed", () => {
  it("without a card gateway: the stored card is shown as not live, no action is taken down, and the scope says so", async () => {
    await act("issue");
    delete c.env.awxCards;
    await c.env.sql.run("DELETE FROM card_reads");
    const v = (await c.req("GET", "/v1/cards", { key: t.session })).json as unknown as { on: boolean; can_act: boolean; agents: { agent: string; live: boolean; reason: string; card: { status: string; per_tx_cents: number } | null }[] };
    expect(v).toMatchObject({ on: false, can_act: false });
    expect(v.agents.find((a) => a.agent === "sourcing")).toMatchObject({ live: false, reason: "this deployment has no card gateway", card: { status: "ACTIVE", per_tx_cents: 3000 } });
    expect(v.agents.find((a) => a.agent === "support")).toMatchObject({ live: false, card: null, reason: "this deployment has no card gateway" });
    const before = await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM card_actions");
    expect((await ask("freeze")).status).toBe(409);
    expect(await c.env.sql.first("SELECT COUNT(*) AS n FROM card_actions")).toEqual(before);
  });

  it("an agent this company does not have gets no card, though Purser knows the agent", async () => {
    const r = await ask("issue", "treasury");
    expect(r.status).toBe(404);
    expect(r.json.error).toMatch(/no such agent/);
    expect(writes()).toEqual([]);
  });

  it("limits the records do not state as an amount are the CFO policy's starting ones, never none", async () => {
    const o = await c.tenant("other");
    await issuedAgents(o, [["sourcing", "as agreed"]]);
    const v = (await c.req("GET", "/v1/cards", { key: o.session })).json as unknown as { agents: { agent: string; policy: unknown }[] };
    expect(v.agents).toEqual([expect.objectContaining({ agent: "sourcing", policy: { per_tx_cents: 3000, monthly_cents: 10000 } })]);
  });

  it("a company at its most cards gets no other", async () => {
    await c.req("GET", "/v1/cards", { key: t.session });
    for (let i = 0; i < CARDS_PER_COMPANY; i++) await c.env.sql.run("INSERT INTO agent_cards (tenant_id, agent, card_id, status, created_at, updated_at, action_sha256) VALUES (?, ?, ?, 'ACTIVE', 'x', 'x', 'x')", [t.id, `before_${i}`, `card_before_${i}`]);
    const r = await ask("issue");
    expect(r.status).toBe(409);
    expect(r.json.error).toBe(`at most ${CARDS_PER_COMPANY} live cards a company`);
  });

  it("freezing older cards needs the sandbox's list: refused with its reason, or when it does not answer", async () => {
    for (const [answer, why] of [
      [async () => ({ ok: false, code: "airwallex", reason: "the sandbox refused the call" }) as CardsAnswer, "the sandbox refused the call"],
      [async () => { throw new Error("socket closed at 10.0.0.1"); }, "the card gateway did not answer"],
    ] as const) {
      gateway = answer;
      const r = await ask("tidy");
      expect(r.status).toBe(503);
      expect(r.json.error).toBe(why);
    }
    expect(await c.env.sql.first("SELECT COUNT(*) AS n FROM card_actions")).toEqual({ n: 0 });
  });
});

describe("at the signature", () => {
  it("another company's owner finds no such action, and nothing is sent", async () => {
    const o = await c.tenant("other");
    const a = await asked("issue");
    expect((await sign(a, { key: o.session, by: o.ownerPasskey })).status).toBe(404);
    expect(await statusOf(a)).toBe("pending");
    expect(writes()).toEqual([]);
  });

  it("another owner's passkey, or a signature over something else, sends nothing and leaves the action waiting", async () => {
    const second = await addPerson(c, "acme", t.session, "owner", "Second Owner");
    const a = await asked("issue"), b = await asked("issue", "support");
    // The person who asked is signed in, but the passkey is another owner's.
    expect((await sign(a, { by: second.passkey })).status).toBe(403);
    // The other owner, with their own passkey, on an action they did not ask for.
    expect((await sign(a, { key: second.session, by: second.passkey })).status).toBe(403);
    // The right passkey over another action's challenge.
    expect((await sign(a, { challenge: b.challenge })).status).toBe(401);
    expect(await statusOf(a)).toBe("pending");
    expect(writes()).toEqual([]);
  });

  it("two signatures at once run the action once", async () => {
    const a = await asked("issue");
    const both = await Promise.all([sign(a), sign(a)]);
    expect(both.filter((r) => r.status === 200 && r.json.repeated !== true)).toHaveLength(1);
    expect(writes().map((x) => x.op)).toEqual(["create"]);
    expect(s.cards.size).toBe(1);
  });

  it("the company's cap, reached after it was asked: refused, nothing sent, for a new card and for a freeze", async () => {
    await act("issue");
    const freeze = await asked("freeze"), issue = await asked("issue", "support");
    await sentToday(t.id, WRITES_PER_DAY - 1);
    asks = [];
    const f = await sign(freeze), i = await sign(issue);
    expect(f.status).toBe(429);
    expect(f.json.error).toBe(`the daily cap of card writes is reached (${WRITES_PER_DAY} a company, ${WRITES_PER_DAY_ALL} in all)`);
    expect(i.status).toBe(429);
    expect(i.json.error).toMatch(/a cap is reached/);
    expect(writes()).toEqual([]);
    expect([await statusOf(freeze), await statusOf(issue)]).toEqual(["pending", "pending"]);
  });

  it("the cap over all companies holds a company that sent nothing itself", async () => {
    const a = await asked("issue");
    await sentToday("t_someone_else", WRITES_PER_DAY_ALL);
    expect((await sign(a)).status).toBe(429);
    expect(writes()).toEqual([]);
    // The other company's writes are not shown as this one's.
    expect((await c.req("GET", "/v1/cards", { key: t.session })).json).toMatchObject({ caps: { writes_today: 0 } });
  });
});

describe("an answer that is not what was asked for", () => {
  /** Older active cards of the sourcing agent beside its live one. */
  const older = (n: number) => { for (let i = 0; i < n; i++) s.seed({ nick_name: "sourcing agent: market data", card_status: "ACTIVE", per: 57, month: 100, created_at: "2026-10-29T15:53:00.000+0000", last4: String(1000 + i) }); };
  const live = () => s.seed({ nick_name: "sourcing agent: warehouse and data software", card_status: "ACTIVE", per: 30, month: 100, created_at: "2026-11-02T10:00:00.000+0000", last4: "5550" });

  it("freezing several cards that stops early is recorded as failed: which were frozen, and why the rest were not reached", async () => {
    live(); older(3);
    const a = await asked("tidy");
    gateway = async (q) => (q.op === "freeze_many"
      ? { ok: true, op: "freeze_many", frozen: [{ card_id_last4: q.card_ids[0]!.slice(-4), ok: true, reason: null }, { card_id_last4: q.card_ids[1]!.slice(-4), ok: false, reason: "card writes are off" }] } as CardsAnswer
      : desk.ask(q));
    const r = (await sign(a)).json as { status: string; reason: string; frozen: { status: string | null; reason: string | null }[] };
    expect(r).toMatchObject({ status: "failed", reason: "not every older card was frozen" });
    expect(r.frozen.map((f) => [f.status, f.reason])).toEqual([["INACTIVE", null], [null, "card writes are off"], [null, "not reached: card writes are off"]]);
    expect(await statusOf(a)).toBe("failed");
  });

  it("a gateway that fails on the second call ends the loop there: no further call is made", async () => {
    live(); older(2 * FREEZE_MANY_MAX + 1);
    const a = await asked("tidy");
    let calls = 0;
    gateway = async (q) => { if (q.op === "freeze_many" && ++calls === 2) throw new Error("connection reset"); return desk.ask(q); };
    const r = (await sign(a)).json as { status: string; frozen: { status: string | null; reason: string | null }[] };
    expect(calls).toBe(2);
    expect(r.status).toBe("failed");
    expect(r.frozen).toHaveLength(2 * FREEZE_MANY_MAX + 1);
    expect(r.frozen.filter((f) => f.status === "INACTIVE")).toHaveLength(FREEZE_MANY_MAX);
    expect(r.frozen.at(-1)!.reason).toBe("not reached: the card gateway did not answer");
  });

  it("an edge test answered with something else is failed, and no run record is kept", async () => {
    await act("issue");
    const a = await asked("edge");
    gateway = async (q) => (q.op === "simulate" ? ({ ok: true, op: "scope", issuing: "ok" } as CardsAnswer) : desk.ask(q));
    expect((await sign(a)).json).toMatchObject({ status: "failed", reason: "an unexpected answer", tries: [] });
    expect(writes().filter((x) => x.op === "simulate")).toHaveLength(1);
    expect(await c.env.sql.all("SELECT id FROM card_edge_runs")).toEqual([]);
  });

  it("a card answered without its limits keeps the ones that were signed", async () => {
    gateway = async (q) => { const x = await desk.ask(q); return x.ok && "card" in x ? { ...x, card: { ...x.card, limits: null } } : x; };
    expect(await act("issue")).toMatchObject({ status: "done", card: { per_tx_cents: null } });
    expect(await act("freeze")).toMatchObject({ status: "done", card: { status: "INACTIVE" } });
    expect(await c.env.sql.first("SELECT status, per_tx_cents, monthly_cents FROM agent_cards WHERE tenant_id = ?", [t.id])).toEqual({ status: "INACTIVE", per_tx_cents: 3000, monthly_cents: 10000 });
  });
});
