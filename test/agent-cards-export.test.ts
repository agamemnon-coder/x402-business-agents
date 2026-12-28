// A company's export and the cards at the shared sandbox account (an outside reading, 24 Dec 2026). The old code wrote
// another company's card into a company's own records ("adopted"), and an old 'tidy' action listed other cards' full
// ids. These tests hold: neither export gives another company's card, a withheld id says so, the old rows are removed
// once, and an export built while they were there can no longer be fetched.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../cloud/src/crypto.js";
import { canonicalAction, cardsView } from "../cloud/src/agentCards.js";
import type { Caller } from "../cloud/src/auth.js";
import { download, signedLink, stageExport, sweepExports } from "../cloud/src/exports.js";
import { exportTenant } from "../cloud/src/privacy.js";
import type { Sql } from "../cloud/src/store.js";
import { AwxCardsDesk } from "../worker/src/awxCards.js";
import { fakeSandbox } from "./support/awxCardsFake.js";
import { ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
type Row = Record<string, unknown>;
const A_LAST4 = "7391", STRAY = "0f0f0f0f-0000-4000-8000-00000000c4d8";
/** A value as it stands on its own: four digits in the middle of a hash or a random id are no card's (28 Dec 2026: one test in many met them there). */
const holds = (text: string, leak: string): boolean => new RegExp(`(?<![0-9A-Za-z])${leak}(?![0-9A-Za-z])`).test(text);

let c: TestCloud, A: TestTenant, B: TestTenant, cardOfA: string;
const issue = async (t: TestTenant) => {
  const a = (await c.req("POST", "/v1/cards/actions", { key: t.session, body: { kind: "issue", agent: "sourcing" } })).json.action as { id: string; challenge: string };
  const s = t.ownerPasskey.pk.assert("0x00", { challenge: a.challenge, origin: ORIGIN, rpId: RP });
  const r = await c.req("POST", `/v1/cards/actions/${a.id}/sign`, { key: t.session, body: { credential_id: t.ownerPasskey.credential_id, assertion: { authenticatorData: b64u(s.authenticatorData), clientDataJSON: b64u(s.clientDataJSON), signature: b64u(s.signature) } } });
  expect(r.json, JSON.stringify(r.json)).toMatchObject({ status: "done" });
  return (await c.env.sql.first<{ card_id: string }>("SELECT card_id FROM agent_cards WHERE tenant_id = ? AND agent = 'sourcing'", [t.id]))!.card_id;
};
/** What the old code left in B's records: A's card as its own, and signed actions over cards B never made. */
const adopt = () => c.env.sql.run("INSERT INTO agent_cards (tenant_id, agent, card_id, last4, status, per_tx_cents, monthly_cents, created_at, updated_at, action_sha256) VALUES (?, 'support', ?, ?, 'ACTIVE', 3123, 10456, 'x', 'x', 'adopted')", [B.id, cardOfA, A_LAST4]);
async function oldAction(kind: "tidy" | "freeze", result: Row) {
  const json = canonicalAction({ company: B.id, agent: "support", kind, card_id: cardOfA, limits: null, amount_cents: null, card_ids: kind === "tidy" ? [cardOfA, STRAY] : null, by: "u", nonce: `n-${kind}`, issued_at: "2026-11-15T00:00:00Z", expires_at: "2026-11-15T00:05:00Z" });
  const sha = await sha256Hex(json);
  await c.env.sql.run("INSERT INTO card_actions (tenant_id, id, sha256, kind, agent, action_json, challenge, by_user, created_at, expires_at, status, result_json) VALUES (?, ?, ?, ?, 'support', ?, 'ch', 'u', 'x', 'x', 'done', ?)",
    [B.id, `ca_${sha.slice(0, 16)}`, sha, kind, json, JSON.stringify({ status: "done", kind, agent: "support", sha256: sha, ...result })]);
  return sha;
}
const staged = async (t: TestTenant) => {
  const x = await stageExport(c.env.sql, c.env.blobs, t.id, "test", new Date("2026-12-24T10:00:00Z"));
  const out: Record<string, Row[]> = {};
  for (const p of x.parts) (out[p.table] ??= []).push(...JSON.parse(new TextDecoder().decode((await c.env.blobs.get(`exports/${t.id}/${x.id}/${p.table}-${p.n}.json`))!)) as Row[]);
  return out;
};
const direct = async (t: TestTenant) => { const r = await c.req("GET", "/v1/export", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) }); expect(r.status).toBe(200); return r.json as unknown as Record<string, Row[]>; };
/** The same database as a new isolate sees it: nothing is remembered as set up. */
const newIsolate = (): Sql => ({ all: (q, p) => c.env.sql.all(q, p), first: (q, p) => c.env.sql.first(q, p), run: (q, p) => c.env.sql.run(q, p), batch: (s) => c.env.sql.batch(s), exec: (s) => c.env.sql.exec(s) }) as Sql;

beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("alpha"); B = await c.tenant("beta");
  const s = fakeSandbox();
  c.env.awxCards = new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: "id", AIRWALLEX_API_KEY: "k", AWX_CARDS_WRITE: "on" }, { fetchImpl: s.fetchImpl });
  await c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', '2026-11-15T00:00:00Z')");
  cardOfA = await issue(A);
});
afterEach(() => c.close());

it("the leak check finds each value where it would stand, and not inside a longer one", () => {
  for (const v of [A_LAST4, STRAY, "10456"]) for (const t of [`{"last4":"${v}"}`, `{"n":${v}}`, `ends in ${v}.`]) expect(holds(t, v), t).toBe(true);
  expect(holds(`{"hash":"ab${A_LAST4}cd"}`, A_LAST4)).toBe(false);
});

describe("the sign route's repeat of an action that ran", () => {
  const LEAKS = () => [cardOfA, STRAY, A_LAST4, STRAY.slice(-4), cardOfA.slice(-4), "3123", "10456"];
  const signAgain = async (t: TestTenant, sha: string) => (await c.req("POST", `/v1/cards/actions/ca_${sha.slice(0, 16)}/sign`, { key: t.session, body: { credential_id: "x", assertion: { authenticatorData: "AA", clientDataJSON: "AA", signature: "AA" } } })).json as Row;
  it("says nothing of another company's card, for an old freeze and an old tidy", async () => {
    await adopt();
    const freeze = await oldAction("freeze", { card: { last4: A_LAST4, card_id_last4: cardOfA.slice(-4), status: "INACTIVE", per_tx_cents: 3123, monthly_cents: 10456 } });
    const tidy = await oldAction("tidy", { frozen: [cardOfA, STRAY].map((id) => ({ card_id_last4: id.slice(-4), status: "INACTIVE", reason: null })) });
    for (const sha of [freeze, tidy]) {
      const said = await signAgain(B, sha);
      expect(said).toMatchObject({ status: "done", repeated: true, card: "[withheld]", withheld: expect.stringContaining("not one your company issued") });
      for (const leak of LEAKS()) expect(holds(JSON.stringify(said), leak), leak).toBe(false);
    }
  });
  it("a company's own action still answers whole", async () => {
    const mine = (await c.env.sql.first<{ sha256: string }>("SELECT sha256 FROM card_actions WHERE tenant_id = ? AND kind = 'issue'", [A.id]))!;
    const said = await signAgain(A, mine.sha256);
    expect(said).toMatchObject({ status: "done", repeated: true, card: { card_id_last4: cardOfA.slice(-4) } });
    expect(said).not.toHaveProperty("withheld");
  });
});

describe.each([["GET /v1/export", direct], ["the staged export", staged]] as const)("%s", (_name, take) => {
  it("gives company B nothing of company A's card, also with an old adoption and old actions in B's records", async () => {
    const own = await issue(B);
    await adopt();
    const frozen = [cardOfA, STRAY].map((id) => ({ card_id_last4: id.slice(-4), status: "INACTIVE", reason: null }));
    const tidy = await oldAction("tidy", { frozen });
    const freeze = await oldAction("freeze", { card: { last4: A_LAST4, card_id_last4: cardOfA.slice(-4), status: "INACTIVE", per_tx_cents: 3123, monthly_cents: 10456 } });
    const out = await take(B);
    const text = JSON.stringify([out.agent_cards, out.card_actions]);
    for (const leak of [cardOfA, STRAY, A_LAST4, STRAY.slice(-4), cardOfA.slice(-4), "3123", "10456"]) expect(holds(text, leak), leak).toBe(false);
    expect(out.agent_cards!.map((r) => r.card_id)).toEqual([own]);
    // The two old actions are still B's own record: that they ran and their hash, with what was left out said.
    for (const sha of [tidy, freeze]) {
      const r = out.card_actions!.find((x) => x.sha256 === sha)!;
      expect(r).toMatchObject({ tenant_id: B.id, status: "done", withheld: expect.stringMatching(/not one your company issued.*sha256/s) });
      expect(JSON.parse(r.action_json as string)).toMatchObject({ company: B.id, card_id: "[withheld]" });
    }
    // B's own action leaves byte for byte: its text still gives its hash.
    const mine = out.card_actions!.find((x) => x.kind === "issue")!;
    expect(mine).not.toHaveProperty("withheld");
    expect(await sha256Hex(mine.action_json as string)).toBe(mine.sha256);
    expect(JSON.parse(mine.result_json as string)).toMatchObject({ card: { card_id_last4: own.slice(-4) } });
  });

  it("gives company A its own card and the actions on it, whole", async () => {
    await adopt();
    const out = await take(A);
    expect(out.agent_cards).toEqual([expect.objectContaining({ tenant_id: A.id, card_id: cardOfA })]);
    expect(out.card_actions!.every((r) => !("withheld" in r))).toBe(true);
  });

  it("an action whose text cannot be read is withheld, not passed on", async () => {
    await c.env.sql.run("INSERT INTO card_actions (tenant_id, id, sha256, kind, agent, action_json, challenge, by_user, created_at, expires_at, status, result_json) VALUES (?, 'ca_odd', 'odd', 'freeze', 'support', ?, 'ch', 'u', 'x', 'x', 'done', ?)", [B.id, `{"card_id":"${cardOfA}`, `{"card":"${cardOfA}`]);
    const r = (await take(B)).card_actions!.find((x) => x.id === "ca_odd")!;
    expect(JSON.stringify(r)).not.toContain(cardOfA);
    expect(r.withheld).toBeTruthy();
  });
});

describe("the old adoptions in the records", () => {
  const adopted = () => c.env.sql.all("SELECT tenant_id FROM agent_cards WHERE action_sha256 = 'adopted'");

  it("are removed the first time an isolate opens the cards, with what was read of them; a company's own card stays", async () => {
    await adopt();
    await c.env.sql.run("INSERT INTO card_reads (tenant_id, key, at, body_json) VALUES (?, 'card:support', 1, ?)", [B.id, JSON.stringify({ card: { card_id: cardOfA } })]);
    await cardsView({ sql: newIsolate(), caller: { kind: "session", role: "owner", tenantId: B.id, principal: "u" } as unknown as Caller, now: new Date("2026-12-24T10:00:00Z") });
    expect(await adopted()).toEqual([]);
    expect(await c.env.sql.all("SELECT key FROM card_reads WHERE tenant_id = ?", [B.id])).toEqual([]);
    expect(await c.env.sql.all("SELECT card_id FROM agent_cards")).toEqual([{ card_id: cardOfA }]);
  });

  it("an export built while they were there gives no more links, and its parts leave the store", async () => {
    const now = new Date("2026-12-24T10:00:00Z");
    const x = await stageExport(c.env.sql, c.env.blobs, B.id, "test", now), kept = await stageExport(c.env.sql, c.env.blobs, A.id, "test", now);
    await adopt();
    // Also a link given just before.
    const link = await signedLink("https://x.example", "s", B.id, x.id, "agent_cards-0", now);
    expect((await download(newIsolate(), c.env.blobs, "https://x.example", "s", x.id, "agent_cards-0", new URLSearchParams(), now, link.link.value)).status).toBe(404);
    await sweepExports(newIsolate(), c.env.blobs, new Date(now.getTime() + 60_000));
    expect(await adopted()).toEqual([]);
    expect(await c.env.blobs.list(`exports/${B.id}/${x.id}/`)).toEqual([]);
    expect(await c.env.sql.first("SELECT status FROM exports WHERE id = ?", [x.id])).toEqual({ status: "expired" });
    expect(await c.env.sql.first("SELECT status FROM exports WHERE id = ?", [kept.id])).toEqual({ status: "ready" });
  });

  it("a database where no card was ever made exports none, and says no error", async () => {
    const d = testCloud();
    try { const t = await d.tenant("gamma"); expect(await exportTenant(d.env.sql, t.id)).toMatchObject({ agent_cards: [], card_actions: [] }); } finally { d.close(); }
  });
});
