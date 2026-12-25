// The one Airwallex sandbox account is shared: Purser's recorded runs, the hands-on demo and pilots' test payments all run
// through it. An outside reading, 24 Dec 2026: every reader of it showed the newest rows to anyone. These tests hold that
// another company's payment, payee, card or webhook leaves no reader: only rows of Purser's own records, and a count.
import Database from "better-sqlite3";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqlOver } from "../src/relay/local.js";
import { AwxReadDesk, AWX_VIEWS } from "../worker/src/awxRead.js";
import { AWX_EVENTS_KEPT, AwxEventFeed } from "../worker/src/awxEvents.js";
import { booksBadge } from "../worker/src/awxBooks.js";
import { agentCardsLive, resetAgentCardsCache } from "../worker/src/agentCardsLive.js";
import { awxLiveView } from "../cloud/src/awxLive.js";
import { AWX_CODEMODE_READS, runPlan } from "../cloud/src/claude/awxCodemode.js";
import { AwxGatewayDesk } from "../worker/src/awxGateway.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const OWN_T = "738a4263-6d6c-4de8-94a3-93da1c175fb4", OWN_T2 = "4140dee2-6373-4eb4-a71f-bf69130f96a7", OWN_B = "46c2bbca-8b37-4ac9-ad3e-ef975dd35eeb";
const OWN_CARD = "29c779e4-907b-43e5-b420-2f5cffc1ac58";
const uuid = (n: number) => `0f0f0f0f-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Another company's rows, each with words and figures that must never leave. */
const X = { transfer: uuid(1), request: uuid(2), payee: uuid(3), card: uuid(4), cardTx: uuid(5), ft: uuid(6), conversion: uuid(7) };
const LEAKS = [...Object.values(X), "Pilot Payee BV", "PILOT-REF-77", "4321.09", "4321", "Pilot Shop", "7788", "98765.43", "98765"];
const clean = (x: unknown) => { const s = JSON.stringify(x); for (const l of LEAKS) expect(s, l).not.toContain(l); return s; };

function account() {
  const sent: string[] = [];
  const own = (id: string) => ({ id, status: "PAID", transfer_amount: 240, transfer_currency: "EUR", beneficiary_id: OWN_B, reference: "SLL-2026-11", created_at: "2026-11-07T12:12:00+0000", metadata: { approval_sha256: "a".repeat(64) } });
  const other = { id: X.transfer, request_id: X.request, status: "PAID", transfer_amount: 4321.09, transfer_currency: "EUR", beneficiary_id: X.payee, reference: "PILOT-REF-77", created_at: "2026-12-23T09:00:00+0000", beneficiary: { bank_details: { account_name: "Pilot Payee BV" } } };
  const card = (id: string, last4: string, nick: string) => ({ card_id: id, card_status: "ACTIVE", nick_name: nick, card_number: `************${last4}`, created_at: "2026-12-23T09:00:00+0000", authorization_controls: { transaction_limits: { currency: "EUR", limits: [{ amount: 30, interval: "PER_TRANSACTION" }, { amount: 100, interval: "MONTHLY" }] } } });
  const cards = [card(OWN_CARD, "6051", "sourcing agent: warehouse and data software (card-drill)"), card(X.card, "7788", "support agent: helpdesk software (Purser Cloud)")];
  const fetchImpl = (async (input: string | URL) => {
    const u = new URL(String(input)), p = u.pathname.replace("/api/v1", "");
    sent.push(p);
    const list = (items: unknown[]) => Response.json({ items, has_more: true });
    if (p === "/authentication/login") return Response.json({ token: "t".repeat(40) }, { status: 201 });
    if (p === "/balances/current") return Response.json([{ currency: "EUR", available_amount: 98765.43, pending_amount: 0, reserved_amount: 0, total_amount: 98765.43 }, { currency: "USD", available_amount: 0, total_amount: 0 }]);
    if (p === "/transfers") return list([other, own(OWN_T)]);
    if (p.startsWith("/transfers/")) { const id = p.slice(11); return id === X.transfer ? Response.json(other) : Response.json(own(id)); }
    if (p === "/beneficiaries") return Response.json({ items: [{ id: X.payee, nickname: "Pilot Payee BV EUR SEPA", beneficiary: { entity_type: "COMPANY", company_name: "Pilot Payee BV", bank_details: { iban: "NL02ABNA0123457788" } } }, { id: OWN_B, nickname: "Stockline Data GmbH EUR SWIFT", beneficiary: { entity_type: "COMPANY", company_name: "Stockline Data GmbH" } }], has_more: false });
    if (p === "/financial_transactions") {
      const ft = (id: string, source_id: string | null, amount: number, source_type = "PAYOUT") => ({ id, source_id, source_type, transaction_type: source_type, currency: "EUR", amount, fee: 0, net: amount, status: "SETTLED", created_at: "2026-12-23T09:00:00+0000" });
      return Response.json({ items: [ft(X.ft, X.transfer, -4321.09), ft(uuid(8), null, -4321.09), ft("ftx_own", OWN_T, -240), ft("ftx_fee", OWN_T, -13.5, "FEE")], has_more: false });
    }
    if (p === "/fx/conversions") return list([{ conversion_id: X.conversion, buy_amount: 4321.09 }, { conversion_id: "fafcc208-bd1e-43d9-bd09-69191a8aa81f", buy_amount: 623.5 }]);
    if (p === "/issuing/cards") return Response.json({ items: cards, has_more: false });
    if (p.startsWith("/issuing/cards/")) { const c = cards.find((x) => x.card_id === p.slice(15)); return c ? Response.json(c) : Response.json({ code: "not_found" }, { status: 404 }); }
    if (p === "/issuing/transactions") return Response.json({ items: [{ transaction_id: X.cardTx, card_id: X.card, transaction_amount: -4321.09, transaction_currency: "EUR", status: "APPROVED", merchant: { name: "Pilot Shop" } }, { transaction_id: uuid(9), card_id: OWN_CARD, transaction_amount: -5, transaction_currency: "EUR", status: "APPROVED", merchant: { name: "Packwise" } }], has_more: false });
    if (p === "/global_accounts") return Response.json({ items: [] });
    if (p === "/fx/rates/current") return Response.json({ rate: 1.1, currency_pair: "EURUSD" });
    return Response.json({ code: "not_found" }, { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, sent, cards };
}
const desk = () => new AwxReadDesk(sqlOver(new Database(":memory:")), { clientId: "c", apiKey: "k", fetchImpl: account().fetchImpl, now: () => Date.parse("2026-12-24T10:00:00Z") });
type Data = Record<string, unknown> & { [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any -- loose JSON in a test
const dataOf = async (view: (typeof AWX_VIEWS)[number]) => { const a = await desk().read(view); expect(a.source).toBe("airwallex-sandbox"); return (a as { data: Data }).data; };

describe("the read gateway (worker/src/awxRead.ts) gives no caller another company's row", () => {
  it.each(AWX_VIEWS.filter((v) => v !== "rates"))("%s: no payee, amount, reference or id of another company's payment", async (v) => { clean(await desk().read(v)); });

  it("keeps Purser's recorded payouts, and only counts the rest", async () => {
    const t = await dataOf("transfers");
    expect(t.transfers.map((x: { id: string }) => x.id)).toEqual([OWN_T, OWN_T2]);
    expect(t.readback).toHaveLength(2);
    expect(t.not_shown).toBe(1);
    const b = await dataOf("beneficiaries");
    expect(b.beneficiaries.map((x: { id: string }) => x.id)).toEqual([OWN_B]);
    expect(b.not_shown).toBe(1);
    const i = await dataOf("issuing");
    expect(i.cards.map((x: { last4: string }) => x.last4)).toEqual(["6051"]);
    expect(i.transactions.map((x: { merchant: string }) => x.merchant)).toEqual(["Packwise"]);
    expect([i.cards_not_shown, i.transactions_not_shown]).toEqual([1, 1]);
    const f = await dataOf("financial");
    expect(f.recent.map((x: { id: string }) => x.id)).toEqual(["ftx_own", "ftx_fee"]);
    expect(f.recent_not_shown).toBe(2);
  });

  it("gives no balance: two readings around a payment would give that payment's amount", async () => {
    const b = await dataOf("balances");
    expect(b).toMatchObject({ withheld: true, currencies: ["EUR", "USD"] });
    expect(JSON.stringify(b)).not.toMatch(/available|total|pending|reserved/);
  });

  it("a row the ledger's window holds and the records do not is counted as unmatched, never shown and never '0 differences'", async () => {
    const d = desk();
    const r = await awxLiveView({ read: (v) => d.read(v as "financial") }, "reconcile", new Date("2026-12-24T10:00:00Z"));
    clean(r);
    expect((r as { data: Data }).data.unknown_not_shown).toBe(2);
    const badge = await booksBadge(() => d.read("financial"), new Date("2026-12-24T10:00:00Z"));
    clean(badge);
    expect(badge.state).toBe("unmatched");
  });
});

describe("the webhook feed (public JSON, /proof, the console)", () => {
  const ev = (n: number, object: string | null, name = "payout.transfer.paid") => ({ id: `evt_${n}`, name, created_at: "2026-12-23T09:00:00Z", data: { object: object ? { id: object } : {} } });
  it("lists only events about Purser's recorded objects; the others are a number, without their type, id or time", () => {
    const f = new AwxEventFeed(sqlOver(new Database(":memory:")));
    f.record(ev(1, OWN_T), new Date("2026-12-23T09:00:00Z"));
    f.record(ev(2, X.transfer, "payout.transfer.failed"), new Date("2026-12-23T10:00:00Z"));
    f.record(ev(3, null, "account.active"), new Date("2026-12-23T11:00:00Z"));
    const a = f.list(new Date("2026-12-24T10:00:00Z"), true);
    expect(a.events.map((e) => e.event_id)).toEqual(["evt_1"]);
    expect(a.not_shown).toBe(2);
    expect(a.last_event_at).toBe("2026-12-23T09:00:00.000Z");
    expect(clean(a)).not.toMatch(/failed|account\.active|T1[01]:00:00\.000Z","sig/);
  });
  it("other companies' events never push Purser's own out of the feed", () => {
    const f = new AwxEventFeed(sqlOver(new Database(":memory:")));
    f.record(ev(1, OWN_T), new Date("2026-12-01T09:00:00Z"));
    for (let i = 0; i < AWX_EVENTS_KEPT + 5; i++) f.record(ev(100 + i, uuid(100 + i)), new Date(Date.parse("2026-12-02T09:00:00Z") + i * 1000));
    const a = f.list(new Date(), true);
    expect(a.events.map((e) => e.event_id)).toEqual(["evt_1"]);
    expect(a.not_shown).toBe(AWX_EVENTS_KEPT);
  });
});

describe("/airwallex's agents' cards (public, kit11)", () => {
  beforeEach(() => resetAgentCardsCache());
  afterEach(() => resetAgentCardsCache());
  it("shows the recorded cards only, whatever another company's card is called", async () => {
    const lite = (card_id: string, last4: string, nickname: string) => ({ card_id, last4, status: "ACTIVE", nickname, brand: "VISA", created_at: "2026-12-23T09:00:00Z", limits: { currency: "EUR", per_tx_cents: 6000, monthly_cents: 15000 } });
    const a = await agentCardsLive((async () => ({ ok: true, op: "list", cut: false, cards: [lite(OWN_CARD, "6051", "sourcing agent: x"), lite(X.card, "7788", "support agent: helpdesk software (3efefc)")] })) as never) as unknown as { agents: { agent: string; live: { last4: string } | null }[]; not_shown: number };
    clean(a);
    expect(a.agents.map((x) => x.live?.last4 ?? null)).toEqual(["6051", null, null]);
    expect(a.not_shown).toBe(1);
  });
});

describe("the Code Mode MCP server over the same account", () => {
  const port = () => { const s = account(); return { s, port: new AwxGatewayDesk({ AWX_ACT_CLIENT_ID: "c", AWX_ACT_API_KEY: "k" }, { fetchImpl: s.fetchImpl }) }; };
  it.each(AWX_CODEMODE_READS.filter((o) => !o.path.includes("{id}") && o.path !== "/fx/rates/current").map((o) => o.path))("GET %s: nothing of another company, whatever is selected, filtered or summed", async (path) => {
    const { port: p } = port();
    const out = await runPlan(p, { calls: [
      { as: "all", method: "GET", path },
      { as: "sum", method: "GET", path, aggregate: { sum: path === "/balances/current" ? "available_amount" : path === "/fx/conversions" ? "buy_amount" : path === "/financial_transactions" ? "amount" : "transfer_amount" } },
      { as: "where", method: "GET", path, where: [{ field: "id", equals: X.transfer }] },
    ] });
    clean(out);
    // Whether more rows matched a narrow query is itself an answer about somebody's payment.
    expect(JSON.stringify(out)).not.toContain("has_more");
  });
  it("one transfer or card by id: another company's answers exactly as one that does not exist", async () => {
    const { port: p } = port();
    const get = async (path: string) => { const { as: _as, ...r } = (await runPlan(p, { calls: [{ method: "GET", path }] })).results[0]!; return r; };
    const none = await get(`/issuing/cards/${uuid(99)}`);
    expect(none).toMatchObject({ ok: false, status: 404 });
    expect(await get(`/issuing/cards/${X.card}`)).toEqual(none);
    const t = await get(`/transfers/${X.transfer}`);
    expect(t).toMatchObject({ ok: false, status: 404, code: "not_a_purser_record" });
    expect(await get(`/transfers/${OWN_T}`)).toMatchObject({ ok: true, data: { reference: "SLL-2026-11" } });
  });
});

describe("the console's route, as the guest and as an ordinary company", () => {
  let c: TestCloud;
  beforeEach(() => { c = testCloud(); });
  afterEach(() => c.close());
  it("neither gets another company's row from any view", async () => {
    const d = desk();
    c.env.awxRead = { read: (v: string) => d.read(v as "transfers") };
    const guest = ((await c.req("POST", "/v1/auth/guest", { key: null })).json as { session: string }).session;
    const company = (await c.tenant("acme")).session;
    for (const key of [guest, company]) for (const v of ["balances", "financial", "transfers", "beneficiaries", "issuing", "reconcile"]) {
      const r = await c.req("GET", `/v1/airwallex-live/${v}`, { key });
      expect(r.json.source, v).toBe("airwallex-sandbox");
      clean(r.json);
    }
  });
});

describe("the list of Purser's own records (src/airwallex/ownRecords.ts)", () => {
  it("holds every payout and conversion the books badge compares: one missing here would read as unmatched", async () => {
    const { AWX_RUN_RECORDED } = await import("../cloud/src/awxRecorded.js");
    const { ledgerMovementsFromRunRecord } = await import("../src/finance/awxReconcile.js");
    const { isOwnRecord } = await import("../src/airwallex/ownRecords.js");
    const moves = ledgerMovementsFromRunRecord(AWX_RUN_RECORDED as unknown as Parameters<typeof ledgerMovementsFromRunRecord>[0]);
    expect(moves.map((m) => m.kind)).toEqual(["payout", "payout", "conversion"]);
    expect(moves.filter((m) => !isOwnRecord(m.sourceId))).toEqual([]);
  });

  it("names only ids that the record beside them holds", async () => {
    const { OWN_RECORDS, OWN_CARD_ENDS } = await import("../src/airwallex/ownRecords.js");
    for (const [file, ids] of OWN_RECORDS) {
      expect(existsSync(file), file).toBe(true);
      const text = readFileSync(file, "utf8");
      for (const id of ids.trim().split(/\s+/)) expect(text, `${file} ${id}`).toContain(id);
    }
    for (const [file, last4, idLast4] of OWN_CARD_ENDS) {
      const text = readFileSync(file, "utf8");
      expect(text).toContain(`"last4": "${last4}"`);
      expect(text).toContain(`"card_id_last4": "${idLast4}"`);
    }
  });
});
