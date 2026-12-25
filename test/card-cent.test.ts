// One cent over the limit (15 Nov): the agents' cards sorted out honestly from one live read (src/airwallex/agentCardSet.ts),
// in Purser Cloud's demo and on /airwallex alike, Purser's recorded cards only; the limit L, then
// L + 0.01, at Airwallex's sandbox simulation, its own answers kept as a run record and shown only as the record says;
// and payees who are people shown by initials only (src/airwallex/personName.ts).
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AwxCardsDesk } from "../worker/src/awxCards.js";
import { agentCardsLive, POLICY_LIMITS, resetAgentCardsCache } from "../worker/src/agentCardsLive.js";
import { beneficiariesOf } from "../worker/src/awxRead.js";
import { cardCallCheck } from "../src/airwallex/cardGate.js";
import { agentOfCard, cardSetSummary, classifyAgentCards, type CardLite } from "../src/airwallex/agentCardSet.js";
import { initialsOf, looksLikePerson, publicNickname, publicPayeeName } from "../src/airwallex/personName.js";
import { centHolds, centHtml, centLine, centRecord as centRecordOf, type CentRecord } from "../src/redesign/cardCent.js";
import { proofPage } from "../src/redesign/proof.js";
import { buildPages } from "../src/relay/assets.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { annotateBeneficiaries } from "../cloud/src/awxLive.js";
import { RECORDED_EDGE_RUN, WRITES_PER_DAY as WRITES_CAP } from "../cloud/src/agentCards.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { CVV, fakeSandbox, PAN } from "./support/awxCardsFake.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
const lite = (o: Partial<CardLite> & { id: string; nickname: string }): CardLite => ({ last4: "0000", status: "ACTIVE", created_at: "2026-11-01T00:00:00Z", per_tx_cents: 3000, monthly_cents: 10000, ...o });

describe("sorting the sandbox's cards per agent (src/airwallex/agentCardSet.ts)", () => {
  const cards = [
    lite({ id: "a", nickname: "sourcing agent: warehouse (3efefc)", per_tx_cents: 4500, created_at: "2026-11-03T06:00:00Z" }),
    lite({ id: "b", nickname: "sourcing agent: market data", per_tx_cents: 5700, created_at: "2026-10-29T15:00:00Z" }),
    lite({ id: "c", nickname: "Sourcing agent: warehouse (Purser Cloud)", per_tx_cents: 3000, created_at: "2026-11-02T00:00:00Z" }),
    lite({ id: "d", nickname: "support agent: helpdesk", per_tx_cents: 6000, monthly_cents: 15000, status: "INACTIVE" }),
    lite({ id: "e", nickname: "a probe card", per_tx_cents: 100 }),
  ];
  it("knows the agent by the nickname, and only by it", () => {
    expect([agentOfCard("sourcing agent: x"), agentOfCard("Treasury agent: y"), agentOfCard("probe"), agentOfCard(null)]).toEqual(["sourcing", "treasury", null, null]);
  });
  it("picks the active card that matches the policy as live, even when an older one is newer; the rest are older test cards", () => {
    const [sourcing, support, treasury] = classifyAgentCards(cards, POLICY_LIMITS);
    expect(sourcing!.live?.id).toBe("c");
    expect(sourcing!.in_sync).toBe(true);
    expect(sourcing!.older.map((o) => [o.card.id, o.frozen])).toEqual([["a", false], ["b", false]]);
    // A frozen card is never live; an agent with no active card has none.
    expect(support!.live).toBeNull();
    expect(support!.older.map((o) => o.frozen)).toEqual([true]);
    expect(treasury!.live).toBeNull();
  });
  it("a card Purser Cloud pinned stays live, matching or not", () => {
    const [sourcing] = classifyAgentCards(cards, POLICY_LIMITS, { sourcing: "a" });
    expect(sourcing!.live?.id).toBe("a");
    expect(sourcing!.in_sync).toBe(false);
  });
  it("never says all match while an older card is still active or an agent has no live card", () => {
    const s = cardSetSummary(classifyAgentCards(cards, POLICY_LIMITS));
    expect(s).toEqual({ ok: false, text: "1 of 3 agents have a live card that matches the CFO policy; 2 older test cards are still active" });
  });
});

describe("the one cent: whole cents in the allow-list, and the record's line computed, never typed", () => {
  it("takes 30.01 as a whole-cent amount (30.01 * 100 is not exactly 3001 in floating point)", () => {
    expect(cardCallCheck("POST", "/simulation/issuing/create", { card_id: "c", transaction_amount: 30.01, transaction_currency: "EUR", merchant_category_code: "5734", merchant_info: "x" })).toHaveProperty("rule");
    expect(cardCallCheck("POST", "/simulation/issuing/create", { card_id: "c", transaction_amount: 30.015, transaction_currency: "EUR", merchant_category_code: "5734", merchant_info: "x" })).toHaveProperty("refused");
  });
  const rec = (a: number, b: number, okA = true, okB = false): CentRecord => ({
    run: "card-cent", ran_at: "2026-11-15T09:00:00.000Z", label: "Airwallex sandbox · test money", method: "m", agent: "sourcing", action_sha256: "f".repeat(64),
    card: { last4: "1902", card_id_last4: "abcd", per_tx_cents: 3000, monthly_cents: 10000 },
    attempts: [
      { amount_cents: a, currency: "EUR", id: "ctx_1", at: "2026-11-15T09:00:01Z", status: okA ? "APPROVED" : "FAILED", approved: okA, failure_reason: okA ? null : "LIMIT_EXCEEDED" },
      { amount_cents: b, currency: "EUR", id: "ctx_2", at: "2026-11-15T09:00:02Z", status: okB ? "APPROVED" : "FAILED", approved: okB, failure_reason: okB ? null : "LIMIT_EXCEEDED" },
    ],
  });
  it("says what the record holds, word for word", () => {
    expect(centLine(rec(3000, 3001))).toBe("Airwallex itself: EUR 30.00 approved, EUR 30.01 declined (LIMIT_EXCEEDED)");
    expect(centHolds(rec(3000, 3001))).toBe(true);
    // Had Airwallex approved both, the page says so and does not claim the limit held.
    expect(centLine(rec(3000, 3001, true, true))).toBe("Airwallex itself: EUR 30.00 approved, EUR 30.01 approved");
    expect(centHolds(rec(3000, 3001, true, true))).toBe(false);
  });
  it("claims nothing for a run that is not exactly L and L + 0.01, or with no record", () => {
    expect(centLine(rec(3000, 3500))).toBeNull();
    expect(centLine(rec(2999, 3000))).toBeNull();
    expect(centHtml({ file: "docs/runs/x.json", rec: rec(3000, 3500) })).toBe("");
    expect(centHtml(null)).toBe("");
    const html = centHtml({ file: "docs/runs/airwallex-card-cent-2026-11-15.json", rec: rec(3000, 3001) });
    expect(html).toContain("Airwallex itself: EUR 30.00 approved, EUR 30.01 declined (LIMIT_EXCEEDED)");
    expect(html).toContain("ctx_1");
    expect(html).toContain("docs/runs/airwallex-card-cent-2026-11-15.json");
  });
});

describe("payees who are people, by initials only (src/airwallex/personName.ts)", () => {
  it("tells a person from a company", () => {
    for (const n of ["Jan de Vries", "Maria Garcia Lopez", "Anna Müller"]) expect(looksLikePerson(n), n).toBe(true);
    for (const n of ["Stockline Data GmbH", "Northwind Outdoor", "Packwise", "ACME Ltd", "Bergtex 2"]) expect(looksLikePerson(n), n).toBe(false);
    expect(looksLikePerson("Packwise", "PERSONAL")).toBe(true);
  });
  it("keeps initials only, and drops a person's nickname", () => {
    expect(initialsOf("Jan de Vries")).toBe("J. d. V.");
    expect(publicPayeeName("Jan de Vries", "COMPANY")).toBe("J. d. V.");
    expect(publicPayeeName("Stockline Data GmbH", "COMPANY")).toBe("Stockline Data GmbH");
    expect(publicNickname("Jan de Vries EUR SWIFT", true)).toBeNull();
    expect(publicNickname("Jan de Vries EUR SWIFT", false)).toBe("J. d. V. EUR SWIFT");
    expect(publicNickname("Stockline Data GmbH EUR SWIFT", false)).toBe("Stockline Data GmbH EUR SWIFT");
  });
  it("masks at the read gateway, and again in Purser Cloud's Airwallex tab", () => {
    const raw = { items: [
      { id: "b1", nickname: "Jan de Vries EUR", beneficiary: { entity_type: "PERSONAL", first_name: "Jan", last_name: "de Vries", bank_details: { account_name: "Jan de Vries", iban: "DE89370400440532013000" } } },
      { id: "b2", nickname: "Stockline Data GmbH EUR SWIFT", beneficiary: { entity_type: "COMPANY", company_name: "Stockline Data GmbH", bank_details: {} } },
    ] };
    const out = beneficiariesOf(raw);
    expect(out.map((b) => [b.name, b.nickname])).toEqual([["J. d. V.", null], ["Stockline Data GmbH", "Stockline Data GmbH EUR SWIFT"]]);
    expect(JSON.stringify(out)).not.toMatch(/Vries|Jan\b/);
    const cloud = annotateBeneficiaries({ beneficiaries: [{ id: "b3", name: "Piet Jansen", nickname: "Piet Jansen EUR", entity_type: "COMPANY" }] }) as { beneficiaries: { name: string; nickname: string | null }[] };
    expect(cloud.beneficiaries[0]).toMatchObject({ name: "P. J.", nickname: null });
  });
});

describe("live cards, sorted out and tested at the limit (Purser Cloud and /airwallex)", () => {
  let c: TestCloud, t: TestTenant, s: ReturnType<typeof fakeSandbox>;
  const RECORDED = "29c779e4-907b-43e5-b420-2f5cffc1ac58"; // docs/runs/2026-11-20-card-drill.json
  const signWith = (tc: TestCloud, who: TestTenant, action: { id: string; challenge: string }) => {
    const a = who.ownerPasskey.pk.assert("0x00", { challenge: action.challenge, origin: ORIGIN, rpId: RP });
    return tc.req("POST", `/v1/cards/actions/${action.id}/sign`, { key: who.session, body: { credential_id: who.ownerPasskey.credential_id, assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
  };
  const ask = (kind: string, agent = "sourcing") => c.req("POST", "/v1/cards/actions", { key: t.session, body: { kind, agent } });
  async function act(kind: string, agent = "sourcing") {
    const a = await ask(kind, agent);
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    const action = a.json.action as { id: string; challenge: string; lines: string[]; signed_text: string };
    return { action, signed: await signWith(c, t, action) };
  }
  /** The run record a company's own edge test leaves (the public route serves only Purser's recorded run). */
  const runRecord = async () => JSON.parse((await c.env.sql.first<{ record_json: string }>("SELECT record_json FROM card_edge_runs"))!.record_json) as CentRecord;
  let desk: AwxCardsDesk;
  beforeEach(async () => {
    c = testCloud();
    t = await c.tenant("acme");
    s = fakeSandbox();
    // Purser's recorded cards (their ends in docs/runs), and one that no record holds.
    s.seed({ card_id: "card_0000251f", nick_name: "sourcing agent: warehouse and data software (3efefc)", card_status: "ACTIVE", per: 45, month: 100, created_at: "2026-11-03T06:06:27.783+0000", last4: "1423" });
    s.seed({ card_id: RECORDED, nick_name: "sourcing agent: warehouse and data software (card-drill)", card_status: "ACTIVE", per: 30, month: 100, created_at: "2026-11-02T10:00:00.000+0000", last4: "6051" });
    s.seed({ card_id: "card_000021cf", nick_name: "support agent: helpdesk software (3efefc)", card_status: "ACTIVE", per: 60, month: 150, created_at: "2026-11-03T06:06:29.394+0000", last4: "6203" });
    s.seed({ nick_name: "sourcing agent: market data", card_status: "ACTIVE", per: 57, month: 100, created_at: "2026-10-29T15:53:00.000+0000", last4: "1902" });
    desk = new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: "id", AIRWALLEX_API_KEY: "k", AWX_CARDS_WRITE: "on" }, { fetchImpl: s.fetchImpl });
    c.env.awxCards = { ask: (a) => desk.ask(a) };
    const db = new TenantDb(c.env.sql, t.id);
    await db.apply([["sourcing", "30.00 / 100.00"], ["support", "60.00 / 150.00"], ["treasury", "25.00 / 50.00"]].map(([agent, limits], i) =>
      db.insert("audit_rows", { seq: i + 1, ts: "2026-11-01T10:00:00Z", actor: agent!, event: "card.issued", subject: agent!, payload_json: JSON.stringify({ agent, last4: "0000", limits, currency: "EUR", nickname: `${agent} agent: software` }), prev_hash: "0", row_hash: String(i) })));
    await c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', '2026-11-15T00:00:00Z')");
    resetAgentCardsCache();
  });
  afterEach(() => c.close());

  it("the demo's Agents tab and /airwallex say the same, from the same read: Purser's recorded cards, and no other", async () => {
    const guest = ((await c.req("POST", "/v1/auth/guest", { key: null })).json as { session: string }).session;
    const v = (await c.req("GET", "/v1/cards", { key: guest })).json as { agents: { agent: string; card: { last4: string } | null; older: { last4: string; frozen: boolean }[] }[] };
    const site = await agentCardsLive((q) => desk.ask(q)) as { source: string; not_shown: number; summary: { ok: boolean; text: string }; agents: { agent: string; live: { last4: string } | null; older: { last4: string }[] }[] };
    expect(site.source).toBe("airwallex-sandbox");
    const all = (a: { older: { last4: string }[] }, live: { last4: string } | null) => [live?.last4, ...a.older.map((o) => o.last4)].filter(Boolean).sort();
    for (const [agent, cards] of [["sourcing", ["1423", "6051"]], ["support", ["6203"]], ["treasury", []]] as const) {
      const cloud = v.agents.find((a) => a.agent === agent)!, public_ = site.agents.find((a) => a.agent === agent)!;
      expect(all(cloud, cloud.card), agent).toEqual(cards);
      expect(all(public_, public_.live), agent).toEqual(cards);
    }
    expect(site.agents.find((a) => a.agent === "sourcing")!.live?.last4).toBe("6051");
    expect(site.summary).toEqual({ ok: false, text: "2 of 3 agents have a live card that matches the CFO policy; 1 older test card is still active" });
    expect(site.not_shown).toBe(1);
    for (const body of [v, site]) {
      expect(JSON.stringify(body)).not.toMatch(/\b\d{13,19}\b/);
      expect(JSON.stringify(body)).not.toMatch(new RegExp(`"cvv"|"${CVV}"|ch_secret_holder|${PAN}`));
    }
  });

  it("freezing the older test cards is refused: they are no company's, and none is touched", async () => {
    await act("issue");
    const r = await ask("tidy");
    expect(r.status).toBe(409);
    expect(r.json.error).toContain("not your company's to freeze");
    expect([...s.cards.values()].every((x) => x.card_status === "ACTIVE")).toBe(true);
    expect(s.calls.filter((x) => /\/update$/.test(x))).toEqual([]);
  });

  it("runs the limit, then one cent over, at the sandbox; keeps Airwallex's answers as the run record", async () => {
    await act("issue");
    const { action, signed } = await act("edge");
    expect(JSON.parse(action.signed_text).amounts_cents).toEqual([3000, 3001]);
    expect(signed.json).toMatchObject({ status: "done", kind: "edge" });
    const sims = s.calls.filter((x) => x === "POST /simulation/issuing/create");
    expect(sims).toHaveLength(2);
    const rec = await runRecord();
    expect(centLine(rec)).toBe("Airwallex itself: EUR 30.00 approved, EUR 30.01 declined (LIMIT_EXCEEDED)");
    expect(rec.card).toMatchObject({ last4: "1902", per_tx_cents: 3000 });
    expect(rec.attempts.map((a) => typeof a.id === "string" && a.id.length > 0)).toEqual([true, true]);
    expect(JSON.stringify(rec)).not.toMatch(/\b\d{13,19}\b|"cvv"|ch_secret_holder/);
  });

  it("the public route serves Purser's own recorded run, and only that one", async () => {
    const recorded = JSON.parse(readFileSync("docs/runs/airwallex-card-cent-2026-11-15.json", "utf8")) as CentRecord;
    expect(recorded.action_sha256).toBe(RECORDED_EDGE_RUN);
    await act("issue"); await act("edge");
    expect((await c.req("GET", "/v1/cards/edge/latest", { key: null })).status).toBe(404);
    await c.env.sql.run("INSERT INTO card_edge_runs (id, ran_at, record_json) VALUES (?, ?, ?)", [RECORDED_EDGE_RUN, recorded.ran_at, JSON.stringify(recorded)]);
    expect((await c.req("GET", "/v1/cards/edge/latest", { key: null })).json).toEqual(recorded);
  });

  it("asks for the policy's limits before the edge test when the live card differs", async () => {
    await act("issue");
    // The card's limit at Airwallex is no longer the policy's: the edge test waits for "Set limits to the policy".
    [...s.cards.values()].find((x) => x.nick_name.includes("(Purser Cloud)"))!.per = 45;
    const r = await ask("edge");
    expect(r.status).toBe(409);
    expect(r.json.error).toContain("limits to the CFO policy first");
    expect((await act("limits")).signed.json).toMatchObject({ status: "done", card: { per_tx_cents: 3000 } });
    expect((await act("edge")).signed.json).toMatchObject({ status: "done" });
  });

  it("does not issue a second card for an agent that has its own", async () => {
    await act("issue");
    const r = await ask("issue");
    expect(r.status).toBe(409);
    expect(r.json.error).toContain("has a live card already");
  });

  it("a company of its own with no agents in its records sees Kit 11's three when live cards are on, without anybody's card, and nothing when off", async () => {
    const c2 = testCloud();
    const t2 = await c2.tenant("ownco");
    c2.env.awxCards = { ask: (a) => desk.ask(a) };
    const view = async () => ((await c2.req("GET", "/v1/cards", { key: t2.session })).json as { agents: { agent: string; card: { last4: string } | null }[] }).agents;
    expect(await view()).toEqual([]);
    await c2.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', '2026-11-15T00:00:00Z')");
    expect((await view()).map((a) => [a.agent, a.card])).toEqual([["sourcing", null], ["support", null], ["treasury", null]]);
    // Its owner issues its own card, and the one-cent test runs on that one.
    for (const kind of ["issue", "edge"]) {
      const a = await c2.req("POST", "/v1/cards/actions", { key: t2.session, body: { kind, agent: "sourcing" } });
      expect(a.status, kind).toBe(201);
      expect((await signWith(c2, t2, a.json.action as { id: string; challenge: string })).json).toMatchObject({ status: "done", kind });
    }
    c2.close();
  });

  it("an edge test counts under the day's write cap", async () => {
    await act("issue");
    for (let i = 0; i < WRITES_CAP; i++) await c.env.sql.run("INSERT INTO card_actions (tenant_id, id, sha256, kind, agent, action_json, challenge, by_user, created_at, expires_at, status, day) VALUES (?, ?, ?, 'freeze', 'sourcing', '{}', 'x', 'u', 'x', 'x', 'done', '2026-11-08')", [t.id, `pad${i}`, `pad${i}`]);
    expect((await ask("edge")).status).toBe(429);
  });

  it("the run record names the owner who signed, and the page says so", async () => {
    await act("issue"); await act("edge");
    const rec = await runRecord();
    expect(rec.signed_by?.role).toBe("owner");
    expect(rec.signed_by?.name).toBeTruthy();
    expect(rec.method).toContain("the company owner's passkey");
    expect(rec.method).not.toContain("CFO");
    expect(centHtml({ file: "docs/runs/airwallex-card-cent-2026-11-15.json", rec })).toContain(`Signed by ${rec.signed_by!.name}, the company's owner`);
  });
});

describe("the recorded one-cent-over run (docs/runs/airwallex-card-cent-<date>.json)", () => {
  const r = centRecordOf();
  it("is exactly the limit then one cent over, at Airwallex, and the limit held", () => {
    expect(r).not.toBeNull();
    expect(centLine(r!.rec)).toMatch(/^Airwallex itself: EUR \d+\.\d\d approved, EUR \d+\.\d\d declined \(LIMIT_EXCEEDED\)$/);
    expect(centHolds(r!.rec)).toBe(true);
    expect(JSON.stringify(r!.rec)).not.toMatch(/\b\d{13,19}\b|"cvv"|"card_number"/i);
  });
  it("names its signer honestly: the company owner's software test passkey, never Face ID or the CFO", () => {
    expect(r!.rec.signed_by).toMatchObject({ role: "owner" });
    expect(r!.rec.signed_by!.name).toMatch(/software test passkey/);
    expect(`${r!.rec.method} ${JSON.stringify(r!.rec.signed_by)}`).not.toMatch(/Face ID|CFO/);
  });
  it("is on /airwallex and /proof with its line, both ids and the signer", () => {
    const pages = buildPages();
    for (const html of [pages.airwallex!, proofPage()]) {
      const block = html.match(/<div class="card" id="awx-cent"[^>]*>[\s\S]*?<\/div>/)?.[0] ?? "";
      expect(block).toContain(centLine(r!.rec)!);
      for (const a of r!.rec.attempts) expect(block).toContain(a.id!);
      expect(block).toContain(`Signed by ${r!.rec.signed_by!.name}, the company's owner`);
      expect(block).not.toMatch(/Face ID|CFO/);
    }
  });
});

// Security review, 16 Nov: a burst of public reads when the minute's cache ran out made one full card list each, and
// used up the reads owners' card actions share. Reads at the same moment now share one list.
describe("the public card block's reads at the same moment", () => {
  afterEach(() => resetAgentCardsCache());
  it("share one list at the card desk", async () => {
    resetAgentCardsCache();
    let lists = 0;
    const ask = async () => { lists++; await new Promise((r) => setTimeout(r, 5)); return { ok: true as const, op: "list" as const, cards: [], cut: false }; };
    const all = await Promise.all(Array.from({ length: 8 }, () => agentCardsLive(ask as never)));
    expect(lists).toBe(1);
    expect(new Set(all.map((a) => a.source)).size).toBe(1);
  });
});
