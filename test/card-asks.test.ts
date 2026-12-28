// Airwallex asks before a card pays (P13-026), from its request to its answer: the relay (worker/src/cardAsk.ts, core.ts),
// the runner's side (src/relay/cardAsks.ts), the decision in Airwallex's own protocol (src/policy/remoteAuth.ts
// answerCardAsk) and the setting at Airwallex (src/airwallex/remoteAuthConfig.ts). Breaks if a charge no open window
// expects is authorised, if a signed request is good for a second body, if anything but the runner answers, if no answer
// in time is anything but a decline, or if it is ever switched on with "no answer means yes". No network.
import Database from "better-sqlite3";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { Airwallex } from "../src/airwallex/client.js";
import { cardAskState, setCardAsks } from "../src/airwallex/remoteAuthConfig.js";
import { openDb, type DB } from "../src/db/open.js";
import { cardOf, openCardWindow, setupCards } from "../src/policy/cards.js";
import { answerCardAsk, answeredTooLate, windowExpects } from "../src/policy/remoteAuth.js";
import { FakeIssuing } from "../src/redteam/issuing.js";
import { cardAskLoop, cardAskTurn } from "../src/relay/cardAsks.js";
import { sqlOver } from "../src/relay/local.js";
import { RelayRunner } from "../src/relay/runner.js";
import { RELAY_KEY_FILE_ENV, RunnerKeyFile } from "../src/relay/runnerKey.js";
import { CARD_ASK_PATH, CARD_ASK_WAIT_MS, RUNNER_CARD_PATH } from "../worker/src/cardAsk.js";
import { Relay } from "../worker/src/core.js";
import { bucketOf } from "../worker/src/edgeLimit.js";

const SECRET = "test-shared-secret-not-a-real-one", TOKEN = "a".repeat(64), URL_ = "https://relay.test";
const t0 = new Date("2026-11-03T10:00:00Z");
let db: DB, card: string, n: number;
const nonceOf = (at = t0) => `${at.getTime()}.oIS519+CsXhPOM${++n}`;
const sign = (nonce: string, secret = SECRET) => createHmac("sha256", secret).update(nonce).digest("base64");
/** The body Airwallex documents (payload version 2). */
const question = (o: Record<string, unknown> = {}) => ({
  version: 2, account_id: "acct_1", card_id: card, card_transaction_event_id: "te-1", card_transaction_id: "ct-1", card_transaction_lifecycle_id: "lc-1", transaction_type: "AUTHORIZATION", transaction_category: "PURCHASE",
  transaction_date: "2026-11-03T10:00:00.000+0000", transaction_amount: 19, transaction_currency: "EUR", merchant: { id: "1", name: "Packwise", category_code: "5734" }, masked_card_number: "************5353", billing_order: [{ currency: "EUR", amount: 19 }], ...o,
});
const ask = (o: Record<string, unknown> = {}, nonce = nonceOf(), secret = SECRET) => ({ nonce, signature: sign(nonce, secret), body: JSON.stringify(question(o)) });
const now = () => t0;
beforeEach(async () => {
  n = 0;
  db = openDb(":memory:");
  const awx = new FakeIssuing();
  awx.clock = () => t0.getTime();
  await setupCards(db, awx, t0);
  card = cardOf(db, "sourcing")!.card_id;
  await openCardWindow(db, awx, "sourcing", { amountCents: 1900, merchant: "Packwise", why: "test" }, t0);
});

describe("the decision, in Airwallex's own protocol", () => {
  it("authorises the purchase the window expects, once, and echoes the event it was asked about", async () => {
    expect(await answerCardAsk(db, ask(), SECRET, { now })).toEqual({ card_transaction_event_id: "te-1", response_status: "AUTHORIZED", status_reason: "the purchase a window Purser opened expects" });
    // Airwallex asks again about the same event (another nonce): the same answer. Another charge: the window is used.
    expect(await answerCardAsk(db, ask(), SECRET, { now })).toMatchObject({ response_status: "AUTHORIZED" });
    expect(await answerCardAsk(db, ask({ card_transaction_event_id: "te-2", card_transaction_id: "ct-2" }), SECRET, { now })).toMatchObject({ card_transaction_event_id: "te-2", response_status: "DECLINED" });
  });

  it("declines: a forged signature, an old one, a signed nonce with another body, an increase of the charge, cash, another shape", async () => {
    const no = async (a: Parameters<typeof answerCardAsk>[1], why: RegExp) => expect(await answerCardAsk(db, a, SECRET, { now })).toMatchObject({ response_status: "DECLINED", status_reason: expect.stringMatching(why) });
    await no(ask({}, undefined, "another"), /bad signature/);
    await no({ ...ask(), signature: "" }, /bad signature/);
    await no(ask({}, nonceOf(new Date(t0.getTime() - 6 * 60_000))), /not fresh/);
    await no(ask({ transaction_category: "CASH_DISBURSEMENT" }), /purchases only/);
    await no(ask({ version: 1 }), /not a card authorisation/);
    await no(ask({ transaction_amount: 19.004 }), /not a card authorisation/);
    await no(ask({ transaction_amount: 19.01, card_transaction_id: "ct-3", card_transaction_event_id: "te-3" }), /no purchase window/);
    const nonce = nonceOf();
    expect(await answerCardAsk(db, ask({}, nonce), SECRET, { now })).toMatchObject({ response_status: "AUTHORIZED" });
    // The signature is over the nonce alone: seen once, it carries no second body.
    await no(ask({ card_transaction_event_id: "te-9" }, nonce), /answered already/);
    await no(ask({ card_transaction_event_id: "te-8" }), /an increase, or a second take/);
    expect(await answerCardAsk(db, { ...ask(), body: "{}" }, SECRET, { now })).toBeNull();
    expect(await answerCardAsk(db, ask({ card_transaction_id: "ct-5", card_transaction_event_id: "te-5" }), "", { now })).toMatchObject({ response_status: "DECLINED" });
  });
});

describe("one window, one purchase, when an answer came late", () => {
  const two = { card_transaction_id: "ct-2", card_transaction_event_id: "te-2" };
  it("a charge whose approval came too late is decided afresh when it is asked again: the window may be another's by then", async () => {
    expect(await answerCardAsk(db, ask(), SECRET, { now })).toMatchObject({ response_status: "AUTHORIZED" });
    answeredTooLate(db, "te-1", t0);
    expect(await answerCardAsk(db, ask(two), SECRET, { now })).toMatchObject({ response_status: "AUTHORIZED" });
    expect(await answerCardAsk(db, ask(), SECRET, { now })).toMatchObject({ response_status: "DECLINED" });
  });

  it("asked twice and one of the two answers late: the other may have let the charge through, so the window stays used", async () => {
    await answerCardAsk(db, ask(), SECRET, { now }); await answerCardAsk(db, ask(), SECRET, { now });
    answeredTooLate(db, "te-1", t0);
    expect(windowExpects(db, "sourcing", "ct-2", 1900, "Packwise", t0)).toBe(false);
    expect(await answerCardAsk(db, ask(two), SECRET, { now })).toMatchObject({ response_status: "DECLINED" });
  });
});

const relayOf = (o: Partial<ConstructorParameters<typeof Relay>[1]> = {}) => new Relay(sqlOver(new Database(":memory:")), { relayToken: TOKEN, cardAskSecret: SECRET, now, ...o });
const post = (r: Relay, a: { nonce: string; signature: string; body: string }) => r.fetch(new Request(`${URL_}${CARD_ASK_PATH}`, { method: "POST", headers: { "x-nonce": a.nonce, "x-signature": a.signature, "content-type": "application/json" }, body: a.body }));
const deps = (r: Relay, token = TOKEN) => ({ db, cfg: { url: URL_, token }, fetch: ((u: string, i?: RequestInit) => r.fetch(new Request(u, i))) as typeof fetch, secret: SECRET, now });

describe("the relay and the runner", () => {
  it("the question reaches the runner that waits for it, and its answer reaches Airwallex", async () => {
    const r = relayOf(), waiting = cardAskTurn(deps(r), []);
    const answer = post(r, ask());
    const answers = await waiting;
    expect(answers).toMatchObject([{ response_status: "AUTHORIZED" }]);
    void cardAskTurn(deps(r), answers);
    const res = await answer;
    expect([res.status, await res.json()]).toEqual([200, { card_transaction_event_id: "te-1", response_status: "AUTHORIZED", status_reason: "the purchase a window Purser opened expects" }]);
  });

  it("no runner, or one too slow: declined in time, and a late approval used no window", async () => {
    const r = relayOf({ cardAskWaitMs: 30 }), res = await post(r, ask());
    expect(await res.json()).toEqual({ card_transaction_event_id: "te-1", response_status: "DECLINED", status_reason: "Purser did not answer in time" });
    expect(CARD_ASK_WAIT_MS).toBeLessThan(2_500);
    const slow = post(r, ask()), answers = await cardAskTurn(deps(r), []);
    expect(answers).toMatchObject([{ response_status: "AUTHORIZED" }]);
    expect(await (await slow).json()).toMatchObject({ response_status: "DECLINED" });
    expect(windowExpects(db, "sourcing", "ct-2", 1900, "Packwise", t0)).toBe(false);
    await cardAskTurn(deps(r), answers);
    expect(windowExpects(db, "sourcing", "ct-2", 1900, "Packwise", t0)).toBe(true);
  });

  it("refused: a forged or old question, a runner without the relay's key, a bearer token, answers that are none, no secret set", async () => {
    const r = relayOf({ cardAskWaitMs: 20 });
    expect((await post(r, ask({}, undefined, "another"))).status).toBe(401);
    expect((await post(r, ask({}, nonceOf(new Date(t0.getTime() - 6 * 60_000))))).status).toBe(401);
    expect((await post(r, { ...ask(), body: "{}" })).status).toBe(400);
    await expect(cardAskTurn(deps(r, "b".repeat(64)), [])).rejects.toThrow(/401/);
    const bare = (headers: Record<string, string>) => r.fetch(new Request(`${URL_}${RUNNER_CARD_PATH}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{\"answers\":[]}" }));
    expect((await bare({ authorization: `Bearer ${TOKEN}` })).status).toBe(401);
    await expect(cardAskTurn(deps(r), [{ card_transaction_event_id: "te-1", response_status: "YES" as "DECLINED", status_reason: "" }])).rejects.toThrow(/400/);
    expect((await post(new Relay(sqlOver(new Database(":memory:")), { relayToken: TOKEN, now }), ask())).status).toBe(503);
    expect(bucketOf(new Request(`${URL_}${CARD_ASK_PATH}`, { method: "POST" }))).toBe("webhook");
  });

  it("once the runner's own key is pinned, the relay token alone answers no card question; the runner's key does, also after a change it did not hear", async () => {
    const dir = mkdtempSync(join(tmpdir(), "card-key-")), file = join(dir, "relay.key");
    try {
      const r = relayOf(), d = deps(r), cfg = { url: URL_, origin: URL_, rpId: "relay.test", token: TOKEN };
      const syncKey = RunnerKeyFile.fromEnv({ root: join(import.meta.dirname, ".."), relay: URL_, env: { [RELAY_KEY_FILE_ENV]: file } })!;
      expect(await syncKey.signers()).toBeNull();
      await new RelayRunner({ db, cfg, now, fetch: d.fetch, execute: async () => undefined, log: () => undefined, syncKey }).syncOnce();
      const yes = [{ card_transaction_event_id: "te-1", response_status: "AUTHORIZED" as const, status_reason: "" }];
      await expect(cardAskTurn(d, yes)).rejects.toThrow(/401/);
      let answer = post(r, ask());
      expect(await cardAskTurn({ ...d, syncKey }, [])).toMatchObject([{ response_status: "AUTHORIZED" }]);
      await expect(cardAskTurn(d, yes)).rejects.toThrow(/401/);
      const held = cardAskTurn({ ...d, syncKey }, yes);
      expect(await (await answer).json()).toMatchObject({ response_status: "AUTHORIZED" });
      // The relay took the next key and its answer got lost: the runner still answers, with that one.
      const later = new Date(t0.getTime() + 8 * 864e5), cut = (async (u: string, i?: RequestInit) => { await d.fetch(u, i); throw new Error("cut"); }) as typeof fetch;
      await expect(new RelayRunner({ db, cfg, now: () => later, fetch: cut, execute: async () => undefined, log: () => undefined, syncKey }).syncOnce()).rejects.toThrow("cut");
      answer = post(r, ask({ card_transaction_id: "ct-2", card_transaction_event_id: "te-2" }));
      expect(await held).toMatchObject([{ card_transaction_event_id: "te-2" }]);
      void cardAskTurn({ ...d, syncKey }, [{ card_transaction_event_id: "te-2", response_status: "DECLINED", status_reason: "" }]);
      expect(await (await answer).json()).toMatchObject({ response_status: "DECLINED" });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("the loop keeps answering, sends an answer once, and says once that the relay is away", async () => {
    const r = relayOf(), log: string[] = [];
    let down = 2, stopped = false;
    const d = deps(r), loop = cardAskLoop({ ...d, fetch: ((u: string, i?: RequestInit) => (down-- > 0 ? Promise.reject(new Error("fetch failed")) : d.fetch(u, i))) as typeof fetch, stopped: () => stopped, pause: async () => {}, log: (l) => log.push(l) });
    expect(await (await post(r, ask())).json()).toMatchObject({ response_status: "AUTHORIZED" });
    expect(await (await post(r, ask({ card_transaction_id: "ct-2", card_transaction_event_id: "te-2" }))).json()).toMatchObject({ response_status: "DECLINED" });
    stopped = true;
    expect(log.filter((l) => /fetch failed/.test(l))).toHaveLength(1);
    // The held request ends with the next question; the loop then sees that it was stopped.
    void post(r, ask({ card_transaction_id: "ct-3", card_transaction_event_id: "te-3" }));
    await loop;
  });
});

describe("the setting at Airwallex", () => {
  const url = `${URL_}${CARD_ASK_PATH}`;
  /** Airwallex's settings as it documents them: the secret only in the answer to an update. */
  const awx = (says: Record<string, unknown> = {}) => {
    const s: Record<string, unknown> = { enabled: false, default_action: "AUTHORIZED", version: 1, url: null }, sent: Record<string, unknown>[] = [];
    const api = { call: async (method: string, _path: string, body?: { remote_auth: Record<string, unknown> }) => {
      if (method === "POST") { sent.push(body!.remote_auth); const { new_shared_secret: fresh, ...rest } = body!.remote_auth; Object.assign(s, rest, says); return { remote_auth_settings: { ...s, shared_secret: fresh ? "s".repeat(32) : null } }; }
      return { remote_auth_settings: { ...s, shared_secret: null } };
    } } as unknown as Airwallex;
    return { api, s, sent };
  };

  it("goes on only with DECLINED for no answer, read back, and a secret both ends keep", async () => {
    const w = awx(), kept: string[] = [];
    const r = await setCardAsks(w.api, { on: true, url, haveSecret: false, keep: (x) => { kept.push(x); } });
    expect(r).toEqual({ ok: true, words: "Airwallex asks first; without an answer in time it declines" });
    expect(kept).toEqual(["s".repeat(32)]);
    expect(w.s).toMatchObject({ enabled: true, default_action: "DECLINED", version: 2, url });
    expect(w.sent.every((x) => x.default_action === "DECLINED")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("sss");
    expect(await cardAskState(w.api, url)).toMatchObject({ on: true, safe: true });
    expect(await setCardAsks(w.api, { on: false, url, haveSecret: true, keep: () => {} })).toMatchObject({ ok: true });
    expect(w.s.enabled).toBe(false);
  });

  it("refused, and off again: another default, a secret that was not kept or never came, an address that is not https", async () => {
    const lax = awx({ default_action: "AUTHORIZED" });
    expect(await setCardAsks(lax.api, { on: true, url, haveSecret: true, keep: () => {} })).toMatchObject({ ok: false, words: expect.stringMatching(/takes AUTHORIZED, not DECLINED.*switched off again/) });
    expect(lax.s.enabled).toBe(false);
    const unkept = awx();
    expect(await setCardAsks(unkept.api, { on: true, url, haveSecret: false, keep: () => { throw new Error("the Worker secret was not set"); } })).toMatchObject({ ok: false, words: expect.stringMatching(/stays off/) });
    expect(unkept.s.enabled).toBe(false);
    const http = awx();
    expect((await setCardAsks(http.api, { on: true, url: "http://relay.test/x", haveSecret: true, keep: () => {} })).ok).toBe(false);
    expect(http.sent).toEqual([]);
    expect(await cardAskState({ call: async () => ({}) } as unknown as Airwallex, url)).toMatchObject({ on: false, safe: false });
    // Switched on, and then it cannot be read back: nobody knows what no answer means there, so off again.
    const blind = awx(), call = blind.api.call.bind(blind.api) as (m: string, p: string, b?: unknown) => Promise<unknown>;
    const half = { call: async (m: string, p: string, b?: unknown) => { if (m === "GET") throw new Error("503"); return call(m, p, b); } } as unknown as Airwallex;
    expect(await setCardAsks(half, { on: true, url, haveSecret: true, keep: () => {} })).toMatchObject({ ok: false, words: expect.stringMatching(/switched off again/) });
    expect(blind.s.enabled).toBe(false);
  });
});
