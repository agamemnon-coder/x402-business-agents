// The hosted company's webhook really rings (24 Dec 2026; cloud/src/engine/events.ts): a company on Purser's own engine
// hears approval.needed and payment.paid as one with a runner does, each once, signed, with ids and amounts only. The
// message approves nothing, and a receiver that fails or hangs never stops a payment.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyWebhook } from "../sdk/typescript/src/index.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { DEMO_TENANT } from "../cloud/src/guest/guest.js";
import { flushEvents, raisesEvents } from "../cloud/src/engine/events.js";
import { stepUpHeaders, testCloud, type TestTenant } from "./support/cloud.js";
import { invoiceOf, twoAgents, type TwoAgents } from "./support/twoAgents.js";

const BERGTEX = { name: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic };
const HOOK = "https://hooks.example/a", OTHER = "https://hooks.example/b";
interface Got { url: string; body: string; signature: string }
let w: TwoAgents, B: TestTenant, secret: string, got: Got[] = [], answer: (url: string) => Promise<Response>, seq = 0;
const ok = async () => new Response("{}");
const setHook = async (t: TestTenant, url: string) => (await w.c.req("POST", "/v1/webhook", { key: t.session, headers: await stepUpHeaders(w.c, t.session, t.ownerPasskey), body: { url } })).json.secret as string;
beforeAll(async () => {
  w = await twoAgents("rings", { cloud: testCloud({ engine: true, engineEvents: true }) });
  B = await w.c.tenant("rings-b", { pilot: true });
  w.c.env.retryDelayMs = 0;
  answer = ok;
  w.c.env.outbound = async (url, init) => {
    // The security notices to owners (a webhook set, a confirmation that reached nobody) are another matter, told as before.
    if (String(init.body).includes('"type":"security.')) return ok();
    got.push({ url, body: String(init.body), signature: (init.headers as Record<string, string>)["x-purser-signature"] ?? "" });
    return answer(url);
  };
  secret = await setHook(w.A, HOOK);
  await setHook(B, OTHER);
  got = [];
}, 120_000);
afterAll(() => w.c.close());

const settled = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => { setTimeout(r, 10); }); };
const of = (type: string, id?: string) => got.filter((g) => (JSON.parse(g.body) as { type: string; data: { invoice_id: string } }).type === type && (!id || g.body.includes(`"${id}"`)));
const filed = async (no: string, price: string) => {
  const key = await w.supplierKey(BERGTEX.name);
  const r = await w.submit(key, invoiceOf(BERGTEX, no, price), `e-${++seq}`);
  expect(r.result?.status.state, JSON.stringify(r)).toBe("working");
  return { key, task: r.result!.id, id: (await w.invoices()).find((v) => v.invoice_no === no)!.id };
};
const later = (min: number) => { w.c.clock.now = new Date(w.c.clock.now.getTime() + min * 60_000); };
const sync = (t = w.A) => w.c.req("POST", "/v1/engine/sync", { key: t.session });

describe("end to end", () => {
  it("proposed: approval.needed once; signed: payment.paid once; the buyer's agent reads the proposal, not the body", async () => {
    const a = await filed("RING-1", "240.00");
    await settled();
    expect(got).toEqual([]);
    const p = (await w.propose(a.id)).json.proposal as { id: string };
    await settled();
    const asked = of("approval.needed", a.id);
    expect(asked.length).toBe(1);
    expect(asked[0]!.url).toBe(HOOK);
    const body = JSON.parse(asked[0]!.body) as { data: Record<string, string> };
    expect(body.data).toMatchObject({ invoice_id: a.id, amount: "240.00", currency: "EUR", proposal_id: p.id, note: "approval.needed: a payment waits for the CFO's Face ID. This message approves nothing. Read the proposal for its state now." });
    expect(await verifyWebhook(asked[0]!.body, asked[0]!.signature, secret, { now: w.c.clock.now })).toBe(true);
    // Posted back to Purser, the event's own body approves nothing.
    expect((await w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: w.buyerKey, body: JSON.parse(asked[0]!.body), headers: { origin: "null-omit" } })).status).toBe(403);
    expect((await w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: w.A.session, body: JSON.parse(asked[0]!.body) })).status).toBe(400);
    expect(await w.paidCount()).toBe(0);
    expect((await w.person.sign(p.id)).json.status).toBe("approved");
    await settled();
    const paid = of("payment.paid", a.id);
    expect(paid.length).toBe(1);
    expect(await verifyWebhook(paid[0]!.body, paid[0]!.signature, secret, { now: w.c.clock.now })).toBe(true);
    expect((await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: w.buyerKey })).json.proposal).toMatchObject({ status: "EXECUTED" });
    expect((await w.rpc(a.key, "tasks/get", { id: a.task })).json.result!.status.state).toBe("completed");
    // Fed again, twice: nothing more is sent.
    await sync(); await sync(); await settled();
    expect(got.length).toBe(2);
    for (const g of got) for (const secretish of [BERGTEX.name, BERGTEX.iban, "3000", secret, w.buyerKey]) expect(g.body).not.toContain(secretish);
    // Company A's payment never calls B's address.
    expect(got.every((g) => g.url === HOOK)).toBe(true);
  }, 120_000);
});

describe("a receiver that fails", () => {
  it("a hanging or failing one stops no payment; an event not sent is tried again, at most three times and for a day", async () => {
    got = [];
    let free!: () => void;
    const hang = new Promise<Response>((r) => { free = () => { r(new Response("{}", { status: 500 })); }; });
    answer = () => hang;
    const a = await filed("RING-2", "90.00");
    const p = (await w.propose(a.id)).json.proposal as { id: string };
    expect((await w.person.sign(p.id)).json.status).toBe("approved");
    expect(await w.paidCount()).toBe(2);
    answer = async () => new Response("no", { status: 500 });
    free();
    await settled();
    // A feed at once does not send again while the first try may still be on its way.
    const n = got.length;
    await sync(); await settled();
    expect(got.length).toBe(n);
    for (let i = 0; i < 4; i++) { later(5); await sync(); await settled(); }
    const rows = await w.c.env.sql.all<{ type: string; attempts: number; sent_at: string | null }>("SELECT type, attempts, sent_at FROM engine_events WHERE tenant_id = ? AND invoice_id = ? ORDER BY type", [w.A.id, a.id]);
    expect(rows).toEqual([{ type: "approval.needed", attempts: 3, sent_at: null }, { type: "payment.paid", attempts: 3, sent_at: null }]);
    answer = ok; got = [];
    later(5); await sync(); await settled();
    expect(got).toEqual([]);
  }, 120_000);

  it("one that comes back within the day hears it once, two workers at once send it once, and after a day nothing is sent", async () => {
    answer = async () => new Response("no", { status: 503 });
    const a = await filed("RING-3", "97.00");
    await w.propose(a.id);
    await settled();
    answer = ok; got = [];
    later(5);
    const env = { sql: w.c.env.sql, tenantId: w.A.id, now: w.c.clock.now, out: w.c.env.outbound, providers: undefined, retryDelayMs: 0, origin: "https://cloud.test" };
    await Promise.all([flushEvents(env), flushEvents(env)]);
    expect(of("approval.needed", a.id).length).toBe(1);
    answer = async () => new Response("no", { status: 503 });
    const b = await filed("RING-4", "105.00");
    await w.propose(b.id);
    await settled();
    answer = ok; got = [];
    await flushEvents({ ...env, now: new Date(w.c.clock.now.getTime() + 25 * 3_600_000) });
    expect(got).toEqual([]);
  }, 120_000);

  it("a company with only a Slack channel hears that a payment waits: once, without the payee or the reason; one that fails changes no payment and no answer", async () => {
    const SLACK = "https://hooks.slack.com/services/T0000TEST/B0000TEST/abcdefghijklmnop";
    answer = ok;
    await w.c.req("DELETE", "/v1/webhook", { key: w.A.session, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey) });
    expect((await w.c.req("POST", "/v1/chat-hooks/slack", { key: w.A.session, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey), body: { url: SLACK } })).status).toBe(200);
    got = [];
    const a = await filed("RING-5", "113.00"), p = (await w.propose(a.id)).json.proposal as { id: string };
    await settled();
    const said = () => got.filter((g) => g.url === SLACK).map((g) => g.body), asks = () => said().filter((b) => b.includes("Waiting for the CFO"));
    expect(asks().length).toBe(1);
    expect(asks()[0]).toContain(a.id); expect(asks()[0]).toContain("[TEST MONEY]");
    for (const never of [BERGTEX.name, "Why", "3000", BERGTEX.iban]) expect(asks()[0]).not.toContain(never);
    later(5); await sync(); await settled(); await sync(); await settled();
    expect(asks().length).toBe(1);
    // The channel fails: the payment waits and is signed as ever.
    answer = async (url) => (url === SLACK ? new Response("no", { status: 500 }) : ok());
    const b = await filed("RING-6", "122.00"), q = await w.propose(b.id);
    expect(q.status).toBeLessThan(300);
    expect((await w.person.sign((q.json.proposal as { id: string }).id)).json.status).toBe("approved");
    expect((await w.person.sign(p.id)).json.status).toBe("approved");
    answer = ok; got = []; later(5); await sync(); await settled();
    expect(asks()).toEqual([]);
  }, 120_000);

  it("another company's events are its own, and a trial company sends none", async () => {
    got = [];
    await flushEvents({ sql: w.c.env.sql, tenantId: B.id, now: w.c.clock.now, out: w.c.env.outbound, providers: undefined, retryDelayMs: 0, origin: "https://cloud.test" });
    expect(got).toEqual([]);
    expect((await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM engine_events WHERE tenant_id = ?", [B.id]))!.n).toBe(0);
    expect([raisesEvents("t_try_abc"), raisesEvents(DEMO_TENANT), raisesEvents(B.id)]).toEqual([false, false, true]);
  });
});
