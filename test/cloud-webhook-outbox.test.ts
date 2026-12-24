// The signed webhook when its receiver is down (cloud/src/webhookOutbox.ts, migration 0082). It holds: an event the
// receiver did not take is sent again with the same id and body and a fresh signature, on the documented steps, then
// given up and shown; it never goes to a webhook set later, a removed or switched-off one, a closed company or an
// address on the inside; two runs at once send it once; one company's rows are never another's; the rows are bounded.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { notify, testWebhook } from "../cloud/src/monitor.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { OUTBOX_DAYS, OUTBOX_KEPT, OUTBOX_SENDS, OUTBOX_WAITING_MAX, RETRY_AFTER_MS, RETRY_PER_COMPANY, retryWebhooks, writeEvent } from "../cloud/src/webhookOutbox.js";
import { ORIGIN, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Call = { url: string; body: string; sig: string };
let c: TestCloud, t: TestTenant, other: TestTenant, calls: Call[], answer: (url: string) => number;
const HOOK = "https://hooks.example/purser";
const clock = () => c.clock.now;
const out = async (url: string, init: RequestInit) => { calls.push({ url, body: String(init.body), sig: (init.headers as Record<string, string>)["x-purser-signature"]! }); return new Response(null, { status: answer(url) }); };
const run = () => retryWebhooks(c.env.sql, clock, out);
const pass = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
const setHook = async (who = t, url = HOOK) => (await c.req("POST", "/v1/webhook", { key: who.key, body: { url } })).json.secret as string;
const event = (who = t, n = "1") => notify(c.env.sql, who.id, "payment.paid", { payment_id: `P-${n}`, amount: "12.50", currency: "EUR" }, c.clock.now, out, 0);
const rows = (id = t.id) => c.env.sql.all<{ id: string; status: string; attempts: number; next_at: string | null; body: string; created_at: string }>("SELECT * FROM webhook_outbox WHERE tenant_id = ? ORDER BY created_at, id", [id]);
const paid = () => calls.filter((x) => x.body.includes('"payment.paid"'));

beforeEach(async () => {
  c = testCloud(); c.env.retryDelayMs = 0;
  t = await c.tenant("northwind"); other = await c.tenant("southwind");
  calls = []; answer = () => 200;
});
afterEach(() => c.close());

describe("an event its receiver did not take", () => {
  it("is sent again with the same id and body, a new time and signature, until it arrives", async () => {
    const secret = await setHook();
    answer = () => 503;
    expect(await event()).toBe(false);
    expect(paid()).toHaveLength(3);
    expect(await rows()).toMatchObject([{ status: "waiting", attempts: 1 }]);
    // Not before its time.
    pass(RETRY_AFTER_MS[0] - 1000);
    expect(await run()).toMatchObject({ due: 0, sent: 0 });
    answer = () => 200;
    pass(1000);
    expect(await run()).toMatchObject({ due: 1, sent: 1, delivered: 1 });
    const [first, , , again] = paid();
    expect(again!.body).toBe(first!.body);
    expect(again!.sig).not.toBe(first!.sig);
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(again!.sig)!;
    expect(Number(m[1])).toBe(Math.floor(c.clock.now.getTime() / 1000));
    expect(m[2]).toBe(createHmac("sha256", secret).update(`${m[1]}.${again!.body}`).digest("hex"));
    // Done: its body is gone, the count of failures starts again, and nothing is sent twice.
    expect(await rows()).toMatchObject([{ status: "delivered", attempts: 2, next_at: null, body: "" }]);
    expect((await c.req("GET", "/v1/webhook", { key: t.key })).json).toMatchObject({ consecutive_failures: 0, last_status: 200 });
    pass(48 * 3_600_000);
    expect(await run()).toMatchObject({ due: 0 });
  });

  it("goes out after 5 and 30 minutes and 2, 6 and 24 hours, then is given up and shown; an owner may send it once more", async () => {
    await setHook();
    const down = async (url: string, init: RequestInit) => { await out(url, init); throw new Error("connection refused"); };
    await notify(c.env.sql, t.id, "payment.paid", { payment_id: "P-1" }, c.clock.now, down, 0);
    for (const [i, ms] of RETRY_AFTER_MS.entries()) {
      expect((await rows())[0]).toMatchObject({ status: "waiting", attempts: i + 1, next_at: new Date(c.clock.now.getTime() + ms).toISOString() });
      pass(ms);
      expect(await retryWebhooks(c.env.sql, clock, down)).toMatchObject({ sent: 1, delivered: 0 });
    }
    expect((await rows())[0]).toMatchObject({ status: "given_up", attempts: OUTBOX_SENDS, next_at: null });
    expect(new Set(paid().map((x) => (JSON.parse(x.body) as { id: string }).id)).size).toBe(1);
    // One event is one failure toward the twenty, however often it was tried.
    const s = await c.req("GET", "/v1/webhook", { key: t.key });
    expect(s.json).toMatchObject({ consecutive_failures: 1, disabled_at: null });
    const list = await c.req("GET", "/v1/webhook/deliveries", { key: t.key });
    const row = (list.json.deliveries as { id: string }[])[0]!;
    expect(row).toMatchObject({ type: "payment.paid", status: "given_up", sends: 6, last_status: 0, can_send_again: true });
    expect(JSON.stringify(list.json)).not.toMatch(/P-1|hook_ref|whsec|"body"/);
    c.env.outbound = out; answer = () => 200;
    // Another company does not find it.
    expect((await c.req("POST", `/v1/webhook/deliveries/${row.id}/again`, { key: other.key })).status).toBe(404);
    const again = await c.req("POST", `/v1/webhook/deliveries/${row.id}/again`, { key: t.key });
    expect(again.json).toMatchObject({ delivered: true, status: 200 });
    expect((await c.req("POST", `/v1/webhook/deliveries/${row.id}/again`, { key: t.key })).status).toBe(409);
  });

  it("is taken over by the job when the first request died half way", async () => {
    await setHook();
    answer = () => 500; await event();
    const ref = (await c.env.sql.first<{ hook_ref: string }>("SELECT hook_ref FROM webhook_outbox WHERE tenant_id = ?", [t.id]))!.hook_ref;
    await writeEvent(new TenantDb(c.env.sql, t.id), { id: "evt_died", type: "payment.paid", body: '{"id":"evt_died","type":"payment.paid"}', ref }, c.clock.now);
    answer = () => 200; calls = [];
    pass(RETRY_AFTER_MS[0]);
    expect(await run()).toMatchObject({ sent: 2, delivered: 2 });
    expect(calls.some((x) => x.body.includes("evt_died"))).toBe(true);
  });
});

describe("a business event offered twice", () => {
  const data = { invoice_id: "AP-1", proposal_id: "P-7", amount: "12.50", currency: "EUR", paid_at: "2026-11-08T11:00:00Z" };
  const offer = (type = "payment.paid", d: Record<string, string> = data, who = t, sql = c.env.sql) => notify(sql, who.id, type, d, clock(), out, 0);
  const ids = () => new Set(calls.map((x) => (JSON.parse(x.body) as { id: string }).id));

  it("after it arrived, or while it waits: one id, one row, and the job sends it once", async () => {
    await setHook();
    expect(await offer()).toBe(true);
    pass(60_000);
    // A replay may carry a later paid_at: it is the same payment.
    expect(await offer("payment.paid", { ...data, paid_at: "2026-11-08T12:01:00Z" })).toBe(true);
    expect(calls).toHaveLength(1);
    answer = () => 500;
    expect(await offer("approval.needed")).toBe(false);
    expect(await offer("approval.needed")).toBe(false);
    expect(calls).toHaveLength(1 + 3);
    expect(await rows()).toHaveLength(2);
    answer = () => 200; pass(RETRY_AFTER_MS[0]);
    expect(await run()).toMatchObject({ sent: 1, delivered: 1 });
    expect(ids().size).toBe(2);
  });

  it("by the engine and a request at the same moment: the first tries run once", async () => {
    await setHook();
    // The engine runs in a Durable Object of its own: another handle on the same database, nothing shared in memory.
    let seen = 0; let go!: () => void; const both = new Promise<void>((r) => { go = r; });
    const handle = () => ({ ...c.env.sql, first: c.env.sql.first, run: c.env.sql.run, all: async (q: string, p?: never) => { const r = await c.env.sql.all(q, p); if (/FROM webhook_outbox/.test(q) && ++seen <= 2) { if (seen === 2) go(); await both; } return r; } }) as typeof c.env.sql;
    const said = await Promise.all([offer("payment.paid", data, t, handle()), offer("payment.paid", data, t, handle())]);
    expect(said.sort()).toEqual([false, true]);
    expect(calls).toHaveLength(1);
    expect(await rows()).toMatchObject([{ status: "delivered" }]);
  });

  it("after a crash between the row and the answer: the job goes on with it, the second offer starts nothing", async () => {
    await setHook();
    const dies = { ...c.env.sql, batch: async () => { throw new Error("evicted"); } } as typeof c.env.sql;
    answer = () => 500;
    await expect(offer("payment.paid", data, t, dies)).rejects.toThrow("evicted");
    calls = [];
    expect(await offer()).toBe(false);
    expect(calls).toEqual([]);
    answer = () => 200; pass(RETRY_AFTER_MS[0]);
    expect(await run()).toMatchObject({ sent: 1, delivered: 1 });
    expect(await rows()).toMatchObject([{ status: "delivered", attempts: 2 }]);
  });

  it("is not another payment's, another approval's, another company's, nor the same invoice waiting again on another day", async () => {
    await setHook(); await setHook(other);
    await offer(); await offer("payment.paid", { ...data, proposal_id: "P-8" }); await offer("payment.paid", { ...data, invoice_id: "AP-2" });
    await offer("payment.paid", data, other);
    await offer("approval.needed", { invoice_id: "AP-3", amount: "1.00", due_date: "2026-11-20" }); await offer("approval.needed", { invoice_id: "AP-3", amount: "1.00", due_date: "2026-12-20" });
    expect(calls).toHaveLength(6);
    expect(ids().size).toBe(6);
    // An event that is no payment's is one each time.
    await notify(c.env.sql, t.id, "keylog.head", { size: "1" }, clock(), out, 0); await notify(c.env.sql, t.id, "keylog.head", { size: "1" }, clock(), out, 0);
    expect(ids().size).toBe(8);
  });

  it("is not sent to a webhook set after it", async () => {
    await setHook(); answer = () => 500; await offer(); calls = []; answer = () => 200;
    await setHook(t, "https://new.example/hook");
    expect(await offer()).toBe(false);
    expect(calls.filter((x) => x.body.includes("payment.paid"))).toEqual([]);
  });
});

describe("a payment that is reopened", () => {
  const of = (n: string, more: Record<string, string> = {}) => ({ invoice_id: "AP-1", proposal_id: "P-7", amount: "12.50", currency: "EUR", paid_count: n, ...more });
  const offer = (type: string, d: Record<string, string>, who = t) => notify(c.env.sql, who.id, type, d, clock(), out, 0);
  const sent = () => calls.map((x) => { const e = JSON.parse(x.body) as { type: string; data: Record<string, string> }; return `${e.type} ${e.data.invoice_id} ${e.data.paid_count}`; });

  it("its payment.paid that waits or was given up is not sent any more; another invoice's and another company's are", async () => {
    await setHook(); await setHook(other, "https://other.example/purser");
    answer = () => 500;
    await offer("payment.paid", of("1")); await offer("payment.paid", of("1", { invoice_id: "AP-2", proposal_id: "P-8" })); await offer("payment.paid", of("1"), other);
    const first = (await rows()).find((r) => r.body.includes('"AP-1"'))!;
    calls.length = 0; answer = () => 200;
    expect(await offer("payment.reopened", of("1"))).toBe(true);
    pass(RETRY_AFTER_MS[0]); await run();
    expect(sent().sort()).toEqual(["payment.paid AP-1 1", "payment.paid AP-2 1", "payment.reopened AP-1 1"]);
    expect(calls.find((x) => x.body.includes('"payment.paid"') && x.body.includes('"AP-1"'))!.url).toBe("https://other.example/purser");
    expect((await rows()).find((r) => r.id === first.id)).toMatchObject({ status: "stopped", body: "" });
    // Given up is the same: an owner cannot send it once more.
    await offer("payment.paid", of("2"));
    await c.env.sql.run("UPDATE webhook_outbox SET status = 'given_up', body = ? WHERE tenant_id = ? AND type = 'payment.paid' AND status = 'delivered' AND id <> ''", [JSON.stringify({ data: of("2") }), t.id]);
    await offer("payment.reopened", of("2"));
    expect((await rows()).filter((r) => r.status === "given_up")).toEqual([]);
  });

  it("each time is heard, a replay of any of them is silent, and a payment.paid told after its own reopening is not sent", async () => {
    await setHook();
    const story: [string, string][] = [["payment.paid", "1"], ["payment.reopened", "1"], ["payment.paid", "2"], ["payment.reopened", "2"], ["payment.paid", "3"]];
    for (const [type, n] of story) expect(await offer(type, of(n))).toBe(true);
    for (const [type, n] of story) await offer(type, of(n, { paid_at: "2026-12-01T00:00:00Z" }));
    expect(sent()).toEqual(story.map(([type, n]) => `${type} AP-1 ${n}`));
    await offer("payment.reopened", of("1", { invoice_id: "AP-9" }));
    expect(await offer("payment.paid", of("1", { invoice_id: "AP-9" }))).toBe(false);
    expect(sent()).toHaveLength(story.length + 1);
  });

  it("a replayed reopening does not stop the payment.paid of the time after it", async () => {
    await setHook();
    await offer("payment.paid", of("1")); await offer("payment.reopened", of("1"));
    answer = () => 500; await offer("payment.paid", of("2")); answer = () => 200;
    await offer("payment.reopened", of("1"));
    calls.length = 0; pass(RETRY_AFTER_MS[0]); await run();
    expect(sent()).toEqual(["payment.paid AP-1 2"]);
  });
});

describe("two runs at once", () => {
  it("send one event once", async () => {
    await setHook();
    answer = () => 500; await event();
    pass(RETRY_AFTER_MS[0]); calls = []; answer = () => 200;
    // Both runs read the due rows before either claims one.
    let held = 0; let go!: () => void; const both = new Promise<void>((r) => { go = r; });
    const sql = { ...c.env.sql, all: async (q: string, p?: never) => { const r = await c.env.sql.all(q, p); if (/ROW_NUMBER/.test(q)) { if (++held === 2) go(); await both; } return r; } } as typeof c.env.sql;
    const [a, b] = await Promise.all([retryWebhooks(sql, clock, out), retryWebhooks(sql, clock, out)]);
    expect([a.due, b.due]).toEqual([1, 1]);
    expect(a.sent + b.sent).toBe(1);
    expect(calls).toHaveLength(1);
  });
});

describe("an old event never goes to a new address", () => {
  let n = 0;
  const waiting = async () => { await setHook(); answer = () => 500; await event(t, `w${++n}`); calls = []; answer = () => 200; };
  it("after the webhook is replaced", async () => {
    await waiting();
    await setHook(t, "https://new.example/hook");
    pass(RETRY_AFTER_MS[0]);
    expect(await run()).toMatchObject({ sent: 0 });
    expect(paid()).toEqual([]);
    expect((await rows())[0]).toMatchObject({ status: "stopped", body: "" });
  });
  it("also when its row still says it waits (written while the webhook was being replaced)", async () => {
    await waiting();
    await setHook(t, "https://new.example/hook");
    await c.env.sql.run("UPDATE webhook_outbox SET status = 'waiting', next_at = created_at, body = '{}' WHERE tenant_id = ?", [t.id]);
    expect(await run()).toMatchObject({ due: 1, sent: 0, stopped: 1 });
    expect(calls).toEqual([]);
  });
  it("nor to a removed one, one that was switched off, or a company that closed", async () => {
    await waiting();
    expect((await c.req("DELETE", "/v1/webhook", { key: t.key })).json).toEqual({ removed: true });
    pass(RETRY_AFTER_MS[0]);
    expect((await run()).sent).toBe(0);
    await waiting();
    await c.env.sql.run("UPDATE webhooks SET disabled_at = ? WHERE tenant_id = ?", [c.clock.now.toISOString(), t.id]);
    pass(RETRY_AFTER_MS[0]);
    expect(await run()).toMatchObject({ sent: 0, stopped: 1 });
    await waiting();
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [c.clock.now.toISOString(), t.id]);
    pass(RETRY_AFTER_MS[0]);
    expect(await run()).toMatchObject({ sent: 0, stopped: 1 });
    expect(paid()).toEqual([]);
  });
  it("the twentieth failed event in a row switches the webhook off and stops what waits", async () => {
    await setHook(); answer = () => 500;
    for (let i = 0; i < 20; i++) await event(t, String(i));
    expect((await c.req("GET", "/v1/webhook", { key: t.key })).json.disabled_at).toBeTruthy();
    expect(new Set((await rows()).map((r) => r.status))).toEqual(new Set(["stopped"]));
  });
});

describe("what is checked again before each send", () => {
  it("the address: one on the inside network is not called", async () => {
    await setHook(); answer = () => 500; await event(); calls = [];
    for (const url of ["https://169.254.169.254/latest/meta-data", "https://127.0.0.1/x", "http://hooks.example/x", "https://localhost/x"]) {
      await c.env.sql.run("UPDATE webhooks SET url = ? WHERE tenant_id = ?", [url, t.id]);
      pass(24 * 3_600_000);
      expect((await run()).sent, url).toBe(0);
    }
    expect(calls).toEqual([]);
  });
  it("the sealed secret: one that does not open signs and sends nothing", async () => {
    await setHook(); answer = () => 500; await event(); calls = [];
    await c.env.sql.run("UPDATE webhooks SET secret = 'v1.not-this-company' WHERE tenant_id = ?", [t.id]);
    pass(RETRY_AFTER_MS[0]);
    await run();
    expect(calls.filter((x) => x.url === HOOK && /not-this/.test(x.sig))).toEqual([]);
    expect(paid()).toEqual([]);
  });
});

describe("bounds and other companies", () => {
  it("one company's events go to its own webhook only, and its dead receiver does not hold up another's", async () => {
    await setHook(t, "https://a.example/hook"); await setHook(other, "https://b.example/hook");
    answer = () => 500;
    for (let i = 0; i < 15; i++) await event(t, `a${i}`);
    await event(other, "b");
    await c.env.sql.run("INSERT INTO webhook_outbox SELECT tenant_id, id || '_x', hook_ref, type, body, status, attempts, created_at, next_at, last_attempt_at, last_status FROM webhook_outbox WHERE tenant_id = ?", [t.id]);
    calls = []; answer = (u) => (u.startsWith("https://b") ? 200 : 500);
    pass(RETRY_AFTER_MS[0]);
    expect(await run()).toMatchObject({ due: RETRY_PER_COMPANY + 1, delivered: 1 });
    for (const x of calls) expect(x.url.startsWith("https://a")).toBe(/P-a/.test(x.body));
    expect((await c.req("GET", "/v1/webhook/deliveries", { key: other.key })).json.deliveries).toHaveLength(1);
  });

  it("keeps a bounded number of rows, for a bounded time", async () => {
    const db = new TenantDb(c.env.sql, t.id);
    for (let i = 0; i < OUTBOX_WAITING_MAX + 5; i++) { pass(1); await writeEvent(db, { id: `evt_${i}`, type: "payment.paid", body: "{}", ref: "r" }, c.clock.now); }
    const all = await rows();
    expect(all.filter((r) => r.status === "waiting")).toHaveLength(OUTBOX_WAITING_MAX);
    expect(all.filter((r) => r.status === "given_up").map((r) => r.id)).toEqual(["evt_0", "evt_1", "evt_2", "evt_3", "evt_4"]);
    await c.env.sql.run("UPDATE webhook_outbox SET status = 'delivered', next_at = NULL WHERE tenant_id = ?", [t.id]);
    await setHook();
    expect(await event()).toBe(true);
    expect((await rows()).length).toBe(OUTBOX_KEPT);
    pass((OUTBOX_DAYS + 1) * 86_400_000);
    await run();
    expect(await rows()).toEqual([]);
  });

  it("the farewells, a test and the forwarded security events are never kept here", async () => {
    await setHook(); answer = () => 500; c.env.outbound = out;
    await setHook(t, "https://new.example/hook");
    await notify(c.env.sql, t.id, "security.events", { n: "1" }, c.clock.now, out, 0, { bucket: "hookev", max: 12 });
    await testWebhook(c.env.sql, t.id, c.clock.now, out);
    const types = (await c.env.sql.all<{ type: string }>("SELECT type FROM webhook_outbox WHERE tenant_id = ?", [t.id])).map((r) => r.type);
    for (const no of ["webhook.replaced", "webhook.removed", "security.events", "webhook.test"]) expect(types).not.toContain(no);
    expect(calls.map((x) => (JSON.parse(x.body) as { type: string }).type)).toEqual(expect.arrayContaining(["webhook.replaced", "security.events", "webhook.test"]));
  });
});

describe("the owner's test event", () => {
  it("sends one signed webhook.test, says what came back, and switches a webhook that was off back on", async () => {
    const secret = await setHook(); c.env.outbound = out;
    await c.env.sql.run("UPDATE webhooks SET disabled_at = ?, consecutive_failures = 20 WHERE tenant_id = ?", [c.clock.now.toISOString(), t.id]);
    answer = () => 401;
    expect((await c.req("POST", "/v1/webhook/test", { key: t.key })).json).toEqual({ delivered: false, status: 401 });
    expect((await c.req("GET", "/v1/webhook", { key: t.key })).json.disabled_at).toBeTruthy();
    answer = () => 204; calls = [];
    expect((await c.req("POST", "/v1/webhook/test", { key: t.key })).json).toEqual({ delivered: true, status: 204 });
    expect(calls).toHaveLength(1);
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(calls[0]!.sig)!;
    expect(m[2]).toBe(createHmac("sha256", secret).update(`${m[1]}.${calls[0]!.body}`).digest("hex"));
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ type: "webhook.test" });
    for (const mine of ["northwind", t.id, t.owner]) expect(calls[0]!.body).not.toContain(mine);
    expect((await c.req("GET", "/v1/webhook", { key: t.key })).json).toMatchObject({ disabled_at: null, consecutive_failures: 0 });
    for (let i = 0; i < 8; i++) expect((await c.req("POST", "/v1/webhook/test", { key: t.key })).status).toBe(200);
    expect((await c.req("POST", "/v1/webhook/test", { key: t.key })).status).toBe(400);
  });

  it("is refused for a read key, a signed-in person whose passkey check is old, and a company without a webhook", async () => {
    expect((await c.req("POST", "/v1/webhook/test", { key: t.key })).status).toBe(400);
    await setHook();
    const read = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "reader", scopes: ["read"], expires_in_days: 30 } })).json.api_key as string;
    for (const [m, p] of [["POST", "/v1/webhook/test"], ["GET", "/v1/webhook/deliveries"], ["POST", "/v1/webhook/deliveries/evt_1/again"]] as const) expect((await c.req(m, p, { key: read })).status, p).toBe(403);
    pass(6 * 60_000);
    expect((await c.req("POST", "/v1/webhook/test", { key: t.session })).json).toMatchObject({ code: "step_up_required" });
    c.env.outbound = out;
    expect((await c.req("POST", "/v1/webhook/test", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) })).status).toBe(200);
    expect(calls.every((x) => !x.url.startsWith(ORIGIN))).toBe(true);
  });
});
