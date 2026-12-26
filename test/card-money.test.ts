// What an approved card charge really cost (P13-034, src/policy/cardMoney.ts): settled in part, settled, released,
// refunded, charged back, in dispute. A webhook only asks; Airwallex's own events are read; only what was taken is
// booked; money back is never a charge; and nothing is ever bought again by itself. In-memory Airwallex, no network.
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { journal } from "../src/accounting/gl.js";
import { cardMoneyKind, parseCardDispute, parseCardEvents } from "../src/airwallex/cardEvents.js";
import { IssuingRest } from "../src/airwallex/issuing.js";
import type { Airwallex } from "../src/airwallex/client.js";
import { openDb, type DB } from "../src/db/open.js";
import { ledgerPayments } from "../src/finance/dataQa.js";
import { buildSnapshot } from "../src/dashboard/snapshot.js";
import { reconcile } from "../src/finance/reconcile.js";
import { syncLedger } from "../src/ledger/feed.js";
import { transactionRegister } from "../src/money/register.js";
import { cardAvailability } from "../src/policy/available.js";
import { handleAirwallexHook } from "../src/policy/cardHooks.js";
import { cardMoneyWords } from "../src/policy/cardMoney.js";
import { cardOf, cardSpendCents, expectedByWindow, openCardWindow, pollCardTransactions, setupCards } from "../src/policy/cards.js";
import { windowExpects } from "../src/policy/remoteAuth.js";
import { FakeIssuing } from "../src/redteam/issuing.js";
import { dataText } from "../src/ui/i18n.js";

const T0 = new Date("2026-11-03T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const SECRET = "test-webhook-secret";

let db: DB, awx: FakeIssuing, card: string, n: number;
beforeEach(async () => {
  db = openDb(":memory:");
  awx = new FakeIssuing();
  awx.clock = () => T0.getTime();
  await setupCards(db, awx, T0);
  card = cardOf(db, "sourcing")!.card_id;
  n = 0;
  await openCardWindow(db, awx, "sourcing", { amountCents: 1900, merchant: "Packwise", why: "software" }, T0);
});

/** An event as Airwallex documents it, put where the stand-in lists it. */
const event = (o: Record<string, unknown> = {}) => {
  const e = {
    id: `te-${++n}`, card_transaction_id: "ct-1", lifecycle_id: "lc-1", card_id: card, type: "AUTHORIZATION", subtype: "AUTHORIZATION", transaction_category: "PURCHASE", process_result: "APPROVED",
    transaction_amount: -19, transaction_currency: "EUR", merchant: { name: "Packwise______", category_code: "5734" }, transacted_at: at(n).toISOString(), created_at: at(n).toISOString(), ...o,
  };
  awx.events.push(e);
  return e;
};
const hook = (name: string, data: unknown, id = `evt-${Math.random()}`, now = at(n)) => {
  const body = JSON.stringify({ id, name, data }), ts = String(now.getTime());
  return handleAirwallexHook(db, { id, ts, body, signature: createHmac("sha256", SECRET).update(ts + body).digest("hex") }, SECRET, now);
};
const news = (o: Record<string, unknown> = {}) => hook("issuing.card_transaction_event.success", event(o));
const row = (id = "ct-1") => db.prepare("SELECT status, approved, amount_cents, settled_cents, open_cents, money_state FROM card_transactions WHERE transaction_id = ?").get(id);
const booked = () => journal(db).filter((l) => l.source === "card" || l.source === "card_money_back").map((l) => `${l.source} ${l.amount} ${l.gl_account}`);
const flags = () => (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'airwallex.disagrees' ORDER BY seq").all() as { payload_json: string }[]).map((r) => (JSON.parse(r.payload_json) as { outcome: string }).outcome);

describe("a charge settled in part", () => {
  it("books only what the merchant took, keeps the rest against the limit, then ends at what was taken", async () => {
    news();
    expect(booked()).toEqual([expect.stringMatching(/^card -19\.00 \d{4}$/)]);
    news({ type: "CLEARING", subtype: "PARTIAL_CLEARING", transaction_amount: -7.5 });
    // The webhook alone changed nothing: it only asked.
    expect(row()).toMatchObject({ settled_cents: null, money_state: null, approved: 1 });
    await pollCardTransactions(db, awx, at(5));
    expect(row()).toMatchObject({ settled_cents: 750, open_cents: 1150, money_state: "PART_SETTLED", approved: 1, amount_cents: 1900 });
    expect(booked()).toHaveLength(1);
    expect(booked()[0]).toMatch(/^card -7\.50 /);
    expect(cardSpendCents(db, "sourcing", at(5))).toBe(1900);
    expect(cardAvailability(db, "sourcing", at(5)).spentCents).toBe(1900);
    expect(cardMoneyWords(db, "ct-1")).toBe("paid in part: 7.50 taken, 11.50 still open");
    // The rest is let go: 7.50 is the end of it.
    news({ type: "REVERSAL_AUTH", subtype: "PARTIAL_REVERSAL", transaction_amount: 11.5 });
    await pollCardTransactions(db, awx, at(9));
    expect(row()).toMatchObject({ settled_cents: 750, open_cents: 0, money_state: "SETTLED", status: "CLEARED" });
    expect(booked()[0]).toMatch(/^card -7\.50 /);
    expect(cardSpendCents(db, "sourcing", at(9))).toBe(750);
    expect(flags()).toEqual([]);
  });

  it("adds up several clearings, and the ledger and the register follow", async () => {
    news();
    syncLedger(db, at(1));
    news({ type: "CLEARING", subtype: "PARTIAL_CLEARING", transaction_amount: -4 });
    news({ type: "CLEARING", subtype: "PARTIAL_CLEARING", transaction_amount: -5 });
    await pollCardTransactions(db, awx, at(5));
    expect(syncLedger(db, at(5))).toMatchObject({ posted: 1, reversed: 1 });
    news({ type: "CLEARING", subtype: "CLEARING", transaction_amount: -10 });
    await pollCardTransactions(db, awx, at(6));
    syncLedger(db, at(6));
    expect(row()).toMatchObject({ settled_cents: 1900, open_cents: 0, money_state: "SETTLED" });
    expect(transactionRegister(db).rows.find((t) => t.id === "card:ct-1")).toMatchObject({ amount: "19.00", status_words: "paid", reconciliation: "matched" });
    expect(await reconcile(db, { cardTransactions: async (c) => (c === card ? [{ transactionId: "ct-1", cardId: card, amountCents: 1000, currency: "EUR", status: "CLEARED", approved: true, failureReason: null, merchant: "Packwise", mcc: null, type: "CLEARING", occurredAt: at(6).toISOString() }] : []) }, at(20))).toMatchObject({ differences: [] });
  });

  it("a merchant that takes more than was authorised is booked as it is, and a person is told once", async () => {
    news();
    news({ type: "CLEARING", subtype: "CLEARING", transaction_amount: -22 });
    await pollCardTransactions(db, awx, at(5));
    news({ type: "CLEARING", subtype: "CLEARING", transaction_amount: -22, id: "te-2" }); // told twice, the same event
    await pollCardTransactions(db, awx, at(6));
    expect(row()).toMatchObject({ settled_cents: 2200, money_state: "SETTLED" });
    expect(flags()).toEqual(["Packwise took EUR 22.00, more than the 19.00 that was authorised; a person checks it"]);
  });
});

describe("a charge let go, and the window it used", () => {
  it.each([["REVERSAL"], ["EXPIRED_AUTHORIZATION"]])("%s: nothing stays booked, and the same purchase is not made again by itself", async (subtype) => {
    news();
    news({ type: "REVERSAL_AUTH", subtype, transaction_amount: 19 });
    await pollCardTransactions(db, awx, at(3));
    expect(row()).toMatchObject({ approved: 0, money_state: "RELEASED", open_cents: 0, settled_cents: null });
    expect(booked()).toEqual([]);
    expect(cardSpendCents(db, "sourcing", at(3))).toBe(0);
    expect(cardMoneyWords(db, "ct-1")).toBe("released by the merchant, nothing paid");
    // The window is still open by the clock; it was used, so a second charge is not expected and not authorised.
    expect(expectedByWindow(db, "sourcing", "ct-2", 1900, at(1))).toBe(false);
    expect(windowExpects(db, "sourcing", "ct-2", 1900, "Packwise", at(1))).toBe(false);
  });
});

describe("money back", () => {
  const paid = async () => { news(); news({ type: "CLEARING", subtype: "CLEARING" }); await pollCardTransactions(db, awx, at(4)); };

  it("a chargeback is an entry of its own, in, never a second charge", async () => {
    await paid();
    const before = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event IN ('card.window_opened', 'card.purchase_started')").get();
    expect(news({ card_transaction_id: "ct-9", type: "CLEARING", subtype: "CLEARING", transaction_category: "DISPUTE_CREDIT", transaction_amount: 19 })).toMatch(/DISPUTE_CREDIT .*the webhook books nothing/);
    expect(row("ct-9")).toBeUndefined();
    expect(booked()).toHaveLength(1);
    await pollCardTransactions(db, awx, at(8));
    expect(row("ct-9")).toBeUndefined();
    expect(booked().map((l) => l.replace(/ \d{4}$/, ""))).toEqual(["card -19.00", "card_money_back 19.00"]);
    // It counted as spent this month and still does: a chargeback opens no room to buy again.
    expect(cardSpendCents(db, "sourcing", at(8))).toBe(1900);
    expect(cardMoneyWords(db, "ct-1")).toBe("paid; 19.00 charged back");
    syncLedger(db, at(8));
    expect(transactionRegister(db).rows.find((t) => t.id.startsWith("card_back:"))).toMatchObject({ direction: "in", amount: "19.00", status: "CHARGEBACK", reconciliation: "matched" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event IN ('card.window_opened', 'card.purchase_started')").get()).toEqual(before);
    expect(windowExpects(db, "sourcing", "ct-10", 1900, "Packwise", at(1))).toBe(false);
    expect(flags()).toEqual([]);
  });

  it("a refund in part and one taken away again are booked for what they are; more back than was taken goes to a person", async () => {
    await paid();
    news({ card_transaction_id: "ct-5", type: "CLEARING", subtype: "CLEARING", transaction_category: "MERCHANT_CREDIT", transaction_amount: 6 });
    news({ card_transaction_id: "ct-5", type: "CLEARING", subtype: "CLEARING_REVERSAL", transaction_category: "MERCHANT_CREDIT", transaction_amount: -6 });
    await pollCardTransactions(db, awx, at(8));
    expect(booked().map((l) => l.replace(/ \d{4}$/, ""))).toEqual(["card -19.00", "card_money_back 6.00", "card_money_back -6.00"]);
    expect(flags()).toEqual([]);
    news({ card_transaction_id: "ct-6", type: "CLEARING", subtype: "CLEARING", transaction_category: "DISPUTE_CREDIT", transaction_amount: 19.01 });
    await pollCardTransactions(db, awx, at(9));
    expect(flags()).toEqual(["more came back (EUR 19.01) than the merchant took (19.00) for one card payment; a person checks it"]);
  });

  it("a forged webhook asks nothing; an event Purser has no meaning for books nothing and is shown", async () => {
    await paid();
    const e = event({ card_transaction_id: "ct-7", type: "CLEARING", subtype: "CLEARING", transaction_category: "DISPUTE_CREDIT", transaction_amount: 500 });
    const body = JSON.stringify({ id: "x", name: "issuing.card_transaction_event.success", data: e });
    expect(handleAirwallexHook(db, { id: "x", ts: "1", body, signature: "0".repeat(64) }, SECRET, at(6))).toMatch(/bad signature/);
    await pollCardTransactions(db, awx, at(6));
    expect(booked()).toHaveLength(1);
    awx.events.pop();
    news({ card_transaction_id: "ct-8", type: "CLEARING", subtype: "CLEARING_REVERSAL", transaction_category: "DISPUTE_CREDIT", transaction_amount: 3 });
    await pollCardTransactions(db, awx, at(7));
    expect(booked()).toHaveLength(1);
    expect(flags()[0]).toMatch(/does not know .*nothing is booked/);
  });

  it("a read that fails books nothing, says so, and is tried again only later", async () => {
    await paid();
    news({ card_transaction_id: "ct-5", type: "CLEARING", subtype: "CLEARING", transaction_category: "MERCHANT_CREDIT", transaction_amount: 6 });
    awx.events.at(-1)!.transaction_amount = 6.001;
    await pollCardTransactions(db, awx, at(8));
    await pollCardTransactions(db, awx, at(9));
    expect(awx.calls.filter((c) => c === "listEvents")).toHaveLength(2); // the first clearing's, and one try
    expect(booked()).toHaveLength(1);
    awx.events.at(-1)!.transaction_amount = 6;
    await pollCardTransactions(db, awx, at(14));
    expect(booked()).toHaveLength(2);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'card.money_read_failed'").get()).toEqual({ n: 1 });
  });
});

describe("a dispute with the merchant", () => {
  const dispute = (o: Record<string, unknown>) => ({ id: "d-1", card_transaction_event_id: "te-2", status: "IN_PROGRESS", detailed_status: "DISPUTE_FILED", reason: "GOODS_SERVICE_NOT_RECEIVED", amount: 19, ...o });

  it("is read, never believed from the webhook; it books nothing in any state, won included", async () => {
    news(); news({ type: "CLEARING", subtype: "CLEARING" });
    await pollCardTransactions(db, awx, at(4));
    awx.disputes = [dispute({})];
    hook("issuing.transaction_dispute.won", dispute({ status: "WON" }), "d-hook-1", at(5)); // the body lies; Airwallex says in progress
    await pollCardTransactions(db, awx, at(5));
    expect(db.prepare("SELECT status, amount_cents FROM card_disputes").get()).toEqual({ status: "IN_PROGRESS", amount_cents: 1900 });
    expect(cardMoneyWords(db, "ct-1")).toBe("paid; in dispute with the merchant");
    awx.disputes = [dispute({ status: "WON", detailed_status: "WON" })];
    hook("issuing.transaction_dispute.won", dispute({ status: "WON" }), "d-hook-2", at(6));
    await pollCardTransactions(db, awx, at(6));
    expect(booked()).toHaveLength(1);
    // The credit itself arrives later, and its own event books it.
    event({ card_transaction_id: "ct-9", type: "CLEARING", subtype: "CLEARING", transaction_category: "DISPUTE_CREDIT", transaction_amount: 19 });
    hook("issuing.card_transaction_event.success", awx.events.at(-1), "credit", at(7));
    await pollCardTransactions(db, awx, at(7));
    expect(booked()).toHaveLength(2);
  });
});

describe("what Airwallex answers, parsed", () => {
  it("each documented type has its meaning, and any other is unknown", () => {
    const k = (type: string, subtype: string, category = "PURCHASE", result = "APPROVED") => cardMoneyKind({ type, subtype, category, result });
    expect([k("AUTHORIZATION", "AUTHORIZATION"), k("AUTHORIZATION", "INCREMENTAL_AUTHORIZATION"), k("AUTHORIZATION", "VERIFICATION"), k("AUTHORIZATION", "AUTHORIZATION", "MERCHANT_CREDIT")]).toEqual(["authorised", "raised", null, null]);
    expect([k("CLEARING", "CLEARING"), k("CLEARING", "PARTIAL_CLEARING"), k("CLEARING", "CLEARING_REVERSAL"), k("CLEARING", "CLEARING", "DISPUTE_CREDIT"), k("CLEARING", "CLEARING", "ORIGINAL_CREDIT")]).toEqual(["settled", "part_settled", "payment_reversed", "chargeback", "refund"]);
    expect([k("CLEARING", "CLEARING", "PURCHASE", "DECLINED"), k("CLEARING", "NEW_THING"), k("CLEARING", "CLEARING", "NEW_CATEGORY"), k("SOMETHING", "ELSE"), k("CLEARING", "CLEARING", "PURCHASE", "MAYBE")]).toEqual([null, "unknown", "unknown", "unknown", "unknown"]);
  });

  it("another card's events, a third decimal and another dispute are refused whole", () => {
    const e = event();
    expect(() => parseCardEvents({ items: [e] }, "card_other")).toThrow(/another card/);
    expect(() => parseCardEvents({ items: [{ ...e, transaction_amount: 1.005 }] }, card)).toThrow(/exact amount/);
    expect(() => parseCardDispute({ id: "d-2", card_transaction_event_id: "te-1", status: "WON", reason: "OTHER", amount: 1 }, "d-1")).toThrow(/another dispute/);
  });

  it("the REST client reads every page, and refuses a list it cannot finish", async () => {
    const pages = [{ items: [event()], page_after: "p2" }, { items: [event()], page_after: null }];
    const asked: unknown[] = [];
    const rest = new IssuingRest({ call: async (_m: string, path: string, _b: unknown, q: unknown) => { asked.push([path, q]); return pages[asked.length - 1]; } } as unknown as Airwallex, () => {});
    expect((await rest.listCardEvents(card)).map((x) => x.eventId)).toEqual(["te-1", "te-2"]);
    expect(asked[1]).toEqual(["/issuing/card_transaction_events", { card_id: card, page_size: "100", page: "p2" }]);
    const endless = new IssuingRest({ call: async () => ({ items: [event()], page_after: "again" }) } as unknown as Airwallex, () => {});
    await expect(endless.listCardEvents(card)).rejects.toThrow(/more card transaction events/);
  });
});

describe("what the review of this change found", () => {
  it("news that comes while Airwallex is being read is read for again, not taken as answered", async () => {
    news(); news({ type: "CLEARING", subtype: "PARTIAL_CLEARING", transaction_amount: -4 });
    const list = awx.listCardEvents.bind(awx);
    let during = true;
    awx.listCardEvents = async (id) => { const answer = await list(id); if (during && id === card) { during = false; news({ type: "CLEARING", subtype: "CLEARING", transaction_amount: -15 }); } return answer; };
    await pollCardTransactions(db, awx, at(5));
    expect(row()).toMatchObject({ settled_cents: 400, money_state: "PART_SETTLED" });
    await pollCardTransactions(db, awx, at(6));
    expect(row()).toMatchObject({ settled_cents: 1900, money_state: "SETTLED" });
    const reads = awx.calls.filter((c) => c === "listEvents").length;
    await pollCardTransactions(db, awx, at(7));
    expect(awx.calls.filter((c) => c === "listEvents")).toHaveLength(reads);
  });

  it("two parts of one amount seen in the list alone are two pieces of news", async () => {
    news();
    const part = (min: number) => {
      event({ type: "CLEARING", subtype: "PARTIAL_CLEARING", transaction_amount: -5 });
      awx.txs.push({ transactionId: "ct-1", cardId: card, amountCents: 500, currency: "EUR", status: "CLEARED", approved: true, failureReason: null, merchant: "Packwise", mcc: "5734", type: "CLEARING", occurredAt: at(min).toISOString() });
    };
    part(2); await pollCardTransactions(db, awx, at(3));
    part(4); await pollCardTransactions(db, awx, at(5));
    expect(row()).toMatchObject({ settled_cents: 1000, open_cents: 900 });
  });

  it("money taken on a charge on record as refused is not booked in silence: a person is told", async () => {
    hook("issuing.card_transaction_event.failed", event({ process_result: "DECLINED", failure_reason: "LIMIT_EXCEEDED" }));
    event({ type: "CLEARING", subtype: "CLEARING" });
    news({ card_transaction_id: "ct-9", lifecycle_id: "lc-9", type: "CLEARING", subtype: "CLEARING", transaction_category: "MERCHANT_CREDIT", transaction_amount: 1 });
    await pollCardTransactions(db, awx, at(6));
    expect(row()).toMatchObject({ approved: 0, money_state: null });
    expect(flags()).toContain("Packwise took EUR 19.00 on a charge that was not approved; not booked, a person checks it");
  });

  it("the dashboard says what the books and the limit say, and a charge let go is no refusal of Airwallex", async () => {
    news(); news({ type: "CLEARING", subtype: "PARTIAL_CLEARING", transaction_amount: -7.5 });
    await pollCardTransactions(db, awx, at(5));
    let s = buildSnapshot(db, at(6));
    expect(s.money.card_spent_eur).toBe("19.00");
    expect(s.tower.money_out.find((f) => f.label === "Card spend")!.amount).toBe("7.50");
    news({ type: "REVERSAL_AUTH", subtype: "PARTIAL_REVERSAL", transaction_amount: 11.5 });
    await pollCardTransactions(db, awx, at(9));
    s = buildSnapshot(db, at(10));
    expect([s.money.card_spent_eur, s.cards.find((c) => c.agent === "sourcing")!.spent_month]).toEqual(["7.50", "7.50"]);
    news({ card_transaction_id: "ct-2", lifecycle_id: "lc-2" }); news({ card_transaction_id: "ct-2", lifecycle_id: "lc-2", type: "REVERSAL_AUTH", subtype: "REVERSAL", transaction_amount: 19 });
    await pollCardTransactions(db, awx, at(12));
    expect(row("ct-2")).toMatchObject({ approved: 0, money_state: "RELEASED" });
    expect(buildSnapshot(db, at(13)).money).toMatchObject({ blocked_declined_eur: "0.00", blocked_declined_n: 0 });
  });

  it("a ledger from before these columns, opened to be read only, still reads", () => {
    news();
    db.exec("DROP TABLE card_money_events; DROP TABLE card_disputes");
    for (const c of ["money_state", "settled_cents", "open_cents", "lifecycle_id"]) db.exec(`ALTER TABLE card_transactions DROP COLUMN ${c}`);
    expect(booked()[0]).toMatch(/^card -19\.00 /);
    expect(transactionRegister(db).rows.find((t) => t.id === "card:ct-1")).toMatchObject({ amount: "19.00", status_words: "paid" });
    expect(ledgerPayments(db, 1e9).find((x) => x.id === "ct-1")).toBeDefined();
    expect(cardAvailability(db, "sourcing", at(5)).spentCents).toBe(1900);
    expect(buildSnapshot(db, at(5)).money.card_spent_eur).toBe("19.00");
  });

  it("a charge that reaches the ledger after its events were read still ends as they say", async () => {
    // The authorisation's own webhook was lost; the release was told, and the list shows the charge only later.
    event(); news({ type: "REVERSAL_AUTH", subtype: "REVERSAL", transaction_amount: 19 });
    await pollCardTransactions(db, awx, at(3));
    expect(row()).toBeUndefined();
    awx.txs.push({ transactionId: "ct-1", cardId: card, amountCents: 1900, currency: "EUR", status: "APPROVED", approved: true, failureReason: null, merchant: "Packwise", mcc: "5734", type: "AUTHORIZATION", occurredAt: at(1).toISOString() });
    await pollCardTransactions(db, awx, at(9));
    expect(row()).toMatchObject({ approved: 0, money_state: "RELEASED" });
    expect([booked(), cardSpendCents(db, "sourcing", at(9))]).toEqual([[], 0]);
  });

  it("a charge the list calls let go, of which the merchant took part: the part is booked, not left to a person", async () => {
    news();
    news({ type: "CLEARING", subtype: "PARTIAL_CLEARING", transaction_amount: -7.5 });
    event({ type: "REVERSAL_AUTH", subtype: "PARTIAL_REVERSAL", transaction_amount: 11.5 });
    awx.txs.push({ transactionId: "ct-1", cardId: card, amountCents: 1900, currency: "EUR", status: "REVERSED", approved: false, failureReason: null, merchant: "Packwise", mcc: "5734", type: "AUTHORIZATION", occurredAt: at(1).toISOString() });
    await pollCardTransactions(db, awx, at(6));
    expect(row()).toMatchObject({ approved: 1, settled_cents: 750, open_cents: 0, money_state: "SETTLED" });
    expect(booked()[0]).toMatch(/^card -7\.50 /);
    expect(flags()).toEqual([]);
  });

  it("what became of a charge reads in Dutch too, wherever the transactions are shown", async () => {
    const seen = new Set<string>(), look = () => { for (const r of transactionRegister(db).rows) for (const [field, text] of [["status", r.status_words], ["authority", r.approval.authority], ["description", r.description]] as const) if (field !== "description" || /^Card/.test(text)) { expect(dataText("nl", field, text), text).not.toBe(text); seen.add(text); } };
    news(); news({ type: "CLEARING", subtype: "PARTIAL_CLEARING", transaction_amount: -4 });
    await pollCardTransactions(db, awx, at(5)); look();
    news({ type: "CLEARING", subtype: "CLEARING", transaction_amount: -15 });
    news({ card_transaction_id: "ct-5", type: "CLEARING", subtype: "CLEARING", transaction_category: "MERCHANT_CREDIT", transaction_amount: 6 });
    await pollCardTransactions(db, awx, at(9)); look();
    news({ card_transaction_id: "ct-2", lifecycle_id: "lc-2" }); news({ card_transaction_id: "ct-2", lifecycle_id: "lc-2", type: "REVERSAL_AUTH", subtype: "REVERSAL", transaction_amount: 19 });
    news({ card_transaction_id: "ct-3", lifecycle_id: "lc-3" }); news({ card_transaction_id: "ct-3", lifecycle_id: "lc-3", type: "CLEARING", subtype: "CLEARING" });
    news({ card_transaction_id: "ct-6", lifecycle_id: "lc-3", type: "CLEARING", subtype: "CLEARING", transaction_category: "DISPUTE_CREDIT", transaction_amount: 19 });
    await pollCardTransactions(db, awx, at(16)); look();
    expect([...seen]).toEqual(expect.arrayContaining(["paid in part: 4.00 taken, 15.00 still open", "paid; 6.00 refunded", "refunded", "released by the merchant, nothing paid", "paid; 19.00 charged back", "charged back"]));
  });

  it("a refund in Airwallex's list is not called a charge the ledger misses", async () => {
    const back = { transactionId: "ct-5", cardId: card, amountCents: 600, currency: "EUR", status: "CLEARED", approved: true, failureReason: null, merchant: "Packwise", mcc: "5734", type: "CLEARING", category: "MERCHANT_CREDIT", occurredAt: at(1).toISOString() };
    expect(await reconcile(db, { cardTransactions: async (c) => (c === card ? [back] : []) }, at(300))).toMatchObject({ differences: [] });
  });

  it("card events that cannot be read twice in a row are a person's to know, once", async () => {
    news(); news({ type: "CLEARING", subtype: "CLEARING" });
    awx.events.at(-1)!.transaction_amount = -19.001;
    await pollCardTransactions(db, awx, at(5));
    expect(flags()).toEqual([]);
    await pollCardTransactions(db, awx, at(11)); await pollCardTransactions(db, awx, at(17));
    expect(flags()).toEqual([expect.stringMatching(/could not be read/)]);
  });
});
