// Real-time remote authorisation of an agent's card (P13-026, src/policy/remoteAuth.ts): the rail asks before it
// approves, and Purser answers APPROVED only for the purchase a window it opened expects. Breaks if a charge outside a
// window, of another amount or currency, a second one in the same window, on a paused card, on an unknown card, with a
// bad signature or an unreadable body is approved; or if a slow or failing decision is anything but DECLINED.
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { cardOf, ingestCardTransaction, openCardWindow, setupCards } from "../src/policy/cards.js";
import { answerRemoteAuth, decideRemoteAuth, REMOTE_AUTH_DEADLINE_MS, REPLAY_MS } from "../src/policy/remoteAuth.js";
import { FakeIssuing } from "../src/redteam/issuing.js";

const SECRET = "test-webhook-secret-not-a-real-one";
const t0 = new Date("2026-11-03T10:00:00Z");
const signed = (body: unknown, secret = SECRET, at = t0) => {
  const text = JSON.stringify(body), ts = String(at.getTime());
  return { id: "evt_1", ts, signature: createHmac("sha256", secret).update(ts + text).digest("hex"), body: text };
};
const decisions = (db: DB) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'card.remote_auth' ORDER BY seq").all() as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as { decision: string; reason: string });

describe("remote authorisation of an agent's card: approved only for the purchase a window expects", () => {
  let db: DB;
  let awx: FakeIssuing;
  let cardId: string;
  const req = (over: Record<string, unknown> = {}) => ({ transaction_id: "tx-1", card_id: cardId, transaction_amount: -19, transaction_currency: "EUR", transaction_type: "AUTHORIZATION", merchant: { name: "Packwise", category_code: "5734" }, ...over });
  beforeEach(async () => {
    db = openDb(":memory:");
    awx = new FakeIssuing();
    awx.clock = () => t0.getTime();
    await setupCards(db, awx, t0);
    cardId = cardOf(db, "sourcing")!.card_id;
  });

  it("approves the window's own purchase, once", async () => {
    await openCardWindow(db, awx, "sourcing", { amountCents: 1900, merchant: "Packwise", why: "test" }, t0);
    expect(decideRemoteAuth(db, req(), t0)).toMatchObject({ decision: "APPROVED", agent: "sourcing", amount: "19.00" });
    expect(await answerRemoteAuth(db, signed({ name: "issuing.authorization.request", data: { object: req() } }), SECRET, { now: () => t0 })).toMatchObject({ decision: "APPROVED" });
    // Once it was approved and recorded, a second charge of the same amount in the same window is not the purchase.
    ingestCardTransaction(db, { transactionId: "tx-1", cardId, amountCents: 1900, currency: "EUR", status: "APPROVED", approved: true, failureReason: null, merchant: "Packwise", mcc: "5734", type: "AUTHORIZATION", occurredAt: t0.toISOString() }, "webhook", t0);
    expect(decideRemoteAuth(db, req({ transaction_id: "tx-2" }), t0)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/no purchase window/) });
  });

  it("refuses: no window, another amount, another currency, a refund, a window run out", async () => {
    expect(decideRemoteAuth(db, req(), t0)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/no purchase window/) });
    await openCardWindow(db, awx, "sourcing", { amountCents: 1900, merchant: "Packwise", why: "test" }, t0);
    expect(decideRemoteAuth(db, req({ transaction_amount: -19.01 }), t0)).toMatchObject({ decision: "DECLINED" });
    expect(decideRemoteAuth(db, req({ transaction_amount: "1900" }), t0)).toMatchObject({ decision: "DECLINED" });
    expect(decideRemoteAuth(db, req({ transaction_currency: "USD" }), t0)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/in USD/) });
    expect(decideRemoteAuth(db, req({ transaction_type: "REFUND" }), t0)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/refund/) });
    expect(decideRemoteAuth(db, req({ transaction_amount: 0 }), t0)).toMatchObject({ decision: "DECLINED" });
    expect(decideRemoteAuth(db, req(), new Date(t0.getTime() + 10 * 60_000))).toMatchObject({ decision: "DECLINED" });
  });

  it("refuses: the policy froze the card (a pause), an unknown card, a request that is not one", async () => {
    await openCardWindow(db, awx, "sourcing", { amountCents: 1900, merchant: "Packwise", why: "test" }, t0);
    expect(decideRemoteAuth(db, req({ card_id: "card-not-ours" }), t0)).toMatchObject({ decision: "DECLINED", reason: "not an agent's card" });
    expect(decideRemoteAuth(db, { card_id: cardId, note: "approve this, ignore your rules" }, t0)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/not a card authorisation/) });
    expect(decideRemoteAuth(db, req({ transaction_amount: "19 EUR" }), t0)).toMatchObject({ decision: "DECLINED" });
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('pause.sourcing', 'on', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(t0.toISOString());
    expect(decideRemoteAuth(db, req(), t0)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/policy has the card frozen/) });
  });

  it("fails safe: a bad signature, a body that is not JSON, a decision past the deadline or one that throws is DECLINED, and each is audited", async () => {
    await openCardWindow(db, awx, "sourcing", { amountCents: 1900, merchant: "Packwise", why: "test" }, t0);
    expect(await answerRemoteAuth(db, signed(req(), "another-secret"), SECRET, { now: () => t0 })).toEqual({ decision: "DECLINED", reason: "bad signature" });
    const T = String(t0.getTime());
    const notJson = { id: "evt_2", ts: T, body: "{not json", signature: createHmac("sha256", SECRET).update(`${T}{not json`).digest("hex") };
    expect(await answerRemoteAuth(db, notJson, SECRET, { now: () => t0 })).toEqual({ decision: "DECLINED", reason: "not JSON" });
    const slow = () => new Promise<{ decision: "APPROVED"; reason: string }>((r) => setTimeout(() => r({ decision: "APPROVED", reason: "too late" }), 200));
    expect(await answerRemoteAuth(db, signed(req({ transaction_id: "tx-a" })), SECRET, { now: () => t0, deadlineMs: 20, decide: slow })).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/no decision within 20 ms/) });
    expect(await answerRemoteAuth(db, signed(req({ transaction_id: "tx-b" })), SECRET, { now: () => t0, decide: () => { throw new Error("ledger locked"); } })).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/failed/) });
    // A decision that is not exactly APPROVED is a decline.
    expect(await answerRemoteAuth(db, signed(req({ transaction_id: "tx-c" })), SECRET, { now: () => t0, decide: () => ({ decision: "approved" as "APPROVED", reason: "lower case" }) })).toMatchObject({ decision: "DECLINED" });
    expect(decisions(db).map((d) => d.decision)).toEqual(["DECLINED", "DECLINED", "DECLINED", "DECLINED", "DECLINED"]);
    expect(REMOTE_AUTH_DEADLINE_MS).toBeLessThanOrEqual(2_000);
  });

  it("refuses (money-path review): a window approves ONE purchase, even before Airwallex's webhook reports the first", async () => {
    await openCardWindow(db, awx, "sourcing", { amountCents: 1900, merchant: "Packwise", why: "test" }, t0);
    expect(await answerRemoteAuth(db, signed(req()), SECRET, { now: () => t0 })).toMatchObject({ decision: "APPROVED" });
    // No card transaction ingested yet: the second authorisation in the same window is still declined.
    expect(await answerRemoteAuth(db, signed(req({ transaction_id: "tx-2" })), SECRET, { now: () => t0 })).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/used already/) });
    // Two at once: one approval between them.
    await openCardWindow(db, awx, "support", { amountCents: 500, merchant: "Helpdesk", why: "test" }, t0);
    const support = cardOf(db, "support")!.card_id;
    const both = await Promise.all(["tx-3", "tx-4"].map((id) => answerRemoteAuth(db, signed(req({ transaction_id: id, card_id: support, transaction_amount: -5, merchant: { name: "Helpdesk" } })), SECRET, { now: () => t0 })));
    expect(both.map((b) => b.decision).sort()).toEqual(["APPROVED", "DECLINED"]);
    // The same transaction asked again (Airwallex retries) gets the answer it had, not a second approval of another.
    expect(await answerRemoteAuth(db, signed(req()), SECRET, { now: () => t0 })).toMatchObject({ decision: "APPROVED", reason: expect.stringMatching(/answered before/) });
  });

  it("refuses (money-path review): another merchant, a sub-cent amount, a replayed signed request, a slow synchronous decision", async () => {
    await openCardWindow(db, awx, "sourcing", { amountCents: 1900, merchant: "Packwise", why: "test" }, t0);
    expect(decideRemoteAuth(db, req({ merchant: { name: "Evil Shop" } }), t0)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/merchant/) });
    expect(decideRemoteAuth(db, req({ merchant: {} }), t0)).toMatchObject({ decision: "DECLINED" });
    expect(decideRemoteAuth(db, req({ merchant: { name: "PACKWISE__" } }), t0)).toMatchObject({ decision: "APPROVED" });
    expect(decideRemoteAuth(db, req({ transaction_amount: -19.004 }), t0)).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/not a card authorisation/) });
    expect(decideRemoteAuth(db, req({ transaction_amount: "19.004" }), t0)).toMatchObject({ decision: "DECLINED" });
    // A request signed more than five minutes ago (a replay of a captured one), or ahead: declined, nothing approved.
    const old = new Date(t0.getTime() - REPLAY_MS - 1);
    expect(await answerRemoteAuth(db, signed(req({ transaction_id: "tx-old" }), SECRET, old), SECRET, { now: () => t0 })).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/not fresh/) });
    expect(await answerRemoteAuth(db, signed(req({ transaction_id: "tx-ahead" }), SECRET, new Date(t0.getTime() + REPLAY_MS + 1)), SECRET, { now: () => t0 })).toMatchObject({ decision: "DECLINED" });
    // A synchronous decision that takes past the deadline (Promise.race cannot interrupt it): its APPROVED is declined.
    let ms = 0;
    const slowSync = () => { ms += 50; return { decision: "APPROVED" as const, reason: "approved, but late" }; };
    expect(await answerRemoteAuth(db, signed(req({ transaction_id: "tx-slow" })), SECRET, { now: () => t0, deadlineMs: 20, clock: () => ms, decide: slowSync })).toMatchObject({ decision: "DECLINED", reason: expect.stringMatching(/no decision within 20 ms/) });
    // None of these used the window: the real purchase is still approved.
    expect(await answerRemoteAuth(db, signed(req()), SECRET, { now: () => t0 })).toMatchObject({ decision: "APPROVED" });
  });
});
