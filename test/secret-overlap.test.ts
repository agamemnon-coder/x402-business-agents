// A shared secret changes without missing a message (P04-022; src/lib/secretOverlap.ts): the bank's events and card
// questions at the relay and at the runner, the partner events at Purser Cloud, and a company's own signed webhook. While
// both count either signature is taken; afterwards the old one is refused; a third one never counts.
import Database from "better-sqlite3";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { receivePartnerEvent, type ConnectEnv } from "../cloud/src/connect.js";
import { notify, WEBHOOK_OVERLAP_MS } from "../cloud/src/monitor.js";
import { openDb } from "../src/db/open.js";
import { secretsInForce, secretsOfFile } from "../src/lib/secretOverlap.js";
import { handleAirwallexHook } from "../src/policy/cardHooks.js";
import { answerCardAsk } from "../src/policy/remoteAuth.js";
import { sqlOver } from "../src/relay/local.js";
import { CARD_ASK_PATH } from "../worker/src/cardAsk.js";
import { Relay } from "../worker/src/core.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const [OLD, NEW, THIRD] = ["old-secret-for-tests-0123456789", "new-secret-for-tests-0123456789", "another-secret-for-tests-012345"] as const;
const now = new Date("2026-12-26T10:00:00Z"), ts = String(now.getTime());
const hex = (secret: string, text: string) => createHmac("sha256", secret).update(text).digest("hex");

describe("which secrets count", () => {
  it("one, or two during a change; the same value twice is one at the relay, and refused in the runner's file", () => {
    expect([secretsInForce(OLD, undefined), secretsInForce(OLD, NEW), secretsInForce(NEW, NEW), secretsInForce(undefined, "")]).toEqual([[OLD], [OLD, NEW], [NEW], []]);
    expect(secretsOfFile(`${OLD}\n`, "f")).toEqual([OLD]);
    expect(secretsOfFile(`${OLD}\n${NEW}\n`, "f")).toEqual([OLD, NEW]);
    expect(() => secretsOfFile(`${OLD}\n${OLD}\n`, "f")).toThrow(/same secret twice/);
    expect(() => secretsOfFile(`${OLD}\n${NEW}\n${THIRD}`, "f")).toThrow(/holds 3 secrets/);
  });
});

describe("the bank's own messages", () => {
  const body = JSON.stringify({ id: "evt-1", name: "payout.transfer.sent", data: { id: "t" } });
  const relay = (present?: string, next?: string) => new Relay(sqlOver(new Database(":memory:")), { relayToken: "t".repeat(64), now: () => now, ...(present ? { webhookSecret: present, cardAskSecret: present } : {}), ...(next ? { webhookSecretNext: next, cardAskSecretNext: next } : {}), cardAskWaitMs: 1 });
  const hook = async (r: Relay, secret: string, text = body) => (await r.fetch(new Request("https://relay.example/hooks/airwallex", { method: "POST", body: text, headers: { "x-timestamp": ts, "x-signature": hex(secret, ts + body) } }))).status;
  it("an event signed with either is taken while both count, and the old one is refused after it; a changed body never", async () => {
    const during = relay(OLD, NEW);
    expect([await hook(during, OLD), await hook(during, NEW), await hook(during, THIRD), await hook(during, NEW, `${body} `)]).toEqual([200, 200, 401, 401]);
    const after = relay(NEW);
    expect([await hook(after, NEW), await hook(after, OLD)]).toEqual([200, 401]);
    // The moment the new value also has the present name: they are one, and nothing is refused.
    expect(await hook(relay(NEW, NEW), NEW)).toBe(200);
    // A next one alone switches nothing on.
    expect(await hook(relay(undefined, NEW), NEW)).toBe(503);
  });
  it("a question about a card the same, at the relay and at the runner", async () => {
    const nonce = `${ts}.abcdefgh12345678`, sig = (s: string) => createHmac("sha256", s).update(nonce).digest("base64");
    const ask = JSON.stringify({ card_transaction_event_id: "te-1" });
    const put = async (r: Relay, s: string) => (await r.fetch(new Request(`https://relay.example${CARD_ASK_PATH}`, { method: "POST", body: ask, headers: { "content-type": "application/json", "x-nonce": nonce, "x-signature": sig(s) } }))).status;
    expect(await put(relay(OLD, NEW), THIRD)).toBe(401);
    for (const s of [OLD, NEW]) expect(await put(relay(OLD, NEW), s)).toBe(200);
    expect(await put(relay(NEW), OLD)).toBe(401);
    const db = openDb(":memory:"), why = async (s: string, held: string | string[]) => (await answerCardAsk(db, { nonce, signature: sig(s), body: ask }, held, { now: () => now }))?.status_reason;
    expect(await why(THIRD, [OLD, NEW])).toBe("bad signature");
    for (const s of [OLD, NEW]) expect(await why(s, [OLD, NEW])).not.toBe("bad signature");
    expect(await why(OLD, [])).toBe("bad signature");
  });
  it("the runner checks the event again with both of its own", () => {
    const db = openDb(":memory:"), h = (s: string) => ({ id: `evt-${s.slice(0, 3)}`, ts, body, signature: hex(s, ts + body) });
    expect(handleAirwallexHook(db, h(THIRD), [OLD, NEW], now)).toMatch(/bad signature/);
    for (const s of [OLD, NEW]) expect(handleAirwallexHook(db, h(s), [OLD, NEW], now)).not.toMatch(/bad signature/);
    expect(handleAirwallexHook(db, h(OLD), [NEW], now)).toMatch(/bad signature/);
    expect(handleAirwallexHook(db, h(OLD), [], now)).toMatch(/bad signature/);
  });
  it("a partner event at Purser Cloud the same", async () => {
    const text = JSON.stringify({ name: "x" }), env = (present?: string, next?: string) => ({ tokenKey: "", clients: {}, ...(present ? { airwallexWebhookSecret: present } : {}), ...(next ? { airwallexWebhookSecretNext: next } : {}) }) as unknown as ConnectEnv;
    const got = (e: ConnectEnv, s: string) => receivePartnerEvent({} as never, e, new Headers({ "x-timestamp": ts, "x-signature": hex(s, ts + text) }), text, now).then(() => 200, (x: { status: number }) => x.status);
    expect([await got(env(OLD, NEW), OLD), await got(env(OLD, NEW), NEW), await got(env(OLD, NEW), THIRD), await got(env(NEW), OLD), await got(env(undefined, NEW), NEW)]).toEqual([200, 200, 401, 401, 404]);
  });
});

describe("a company's own signed webhook", () => {
  let c: TestCloud, t: TestTenant, calls: { headers: Record<string, string>; body: string }[];
  beforeEach(async () => {
    calls = []; c = testCloud(); t = await c.tenant("northwind");
    c.env.outbound = (async (_u: string, i: RequestInit) => { calls.push({ headers: i.headers as Record<string, string>, body: String(i.body) }); return new Response("", { status: 200 }); }) as never;
  });
  afterEach(() => c.close());
  const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
  /** The receiver, with one secret: an event counts when one of the signatures holds. */
  const takes = (secret: string): boolean => {
    const { headers, body } = calls.at(-1)!, [time, ...sigs] = headers["x-purser-signature"]!.split(",");
    return sigs.some((s) => s === `v1=${hex(secret, `${time!.slice(2)}.${body}`)}`);
  };
  const count = () => calls.at(-1)!.headers["x-purser-signature"]!.split("v1=").length - 1;
  const event = async () => { expect(await notify(c.env.sql, t.id, "payment.paid", { id: "p" }, c.clock.now, c.env.outbound, 0)).toBe(true); };
  const change = async (body: object = {}, key = t.key) => await c.req("POST", "/v1/webhook/secret", { key, body });

  it("both signatures for seven days, the present one first; then the new one alone, and it is told", async () => {
    const first = String((await c.req("POST", "/v1/webhook", { key: t.key, body: { url: "https://hooks.example.com/p" } })).json.secret);
    later(25 * 3_600_000);
    await event();
    expect([takes(first), count()]).toEqual([true, 1]);
    const r = await change(), next = String(r.json.secret);
    expect(r.status).toBe(200);
    expect(r.json.both_until).toBe(new Date(c.clock.now.getTime() + WEBHOOK_OVERLAP_MS).toISOString());
    await event();
    expect([takes(first), takes(next), count()]).toEqual([true, true, 2]);
    expect(calls.at(-1)!.headers["x-purser-signature"]).toMatch(new RegExp(`^t=\\d+,v1=${hex(first, `${calls.at(-1)!.headers["x-purser-signature"]!.slice(2, 12)}.${calls.at(-1)!.body}`)},`));
    expect((await c.req("GET", "/v1/webhook", { key: t.key })).json).toMatchObject({ both_secrets_until: r.json.both_until });
    expect(JSON.stringify((await c.req("GET", "/v1/webhook", { key: t.key })).json)).not.toMatch(/whsec_/);
    expect((await change()).status).toBe(400); // one change at a time
    later(WEBHOOK_OVERLAP_MS);
    await event();
    expect([takes(first), takes(next), count()]).toEqual([false, true, 1]);
    await event();
    expect(await c.env.sql.all("SELECT id FROM webhooks WHERE tenant_id = ?", [t.id])).toEqual([{ id: "main" }]);
    expect((await c.env.sql.all("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'webhook.secret_changed'", [t.id])).length).toBe(1);
  });
  it("after a leak the old one ends at once, also in the middle of a change", async () => {
    const first = String((await c.req("POST", "/v1/webhook", { key: t.key, body: { url: "https://hooks.example.com/p" } })).json.secret);
    later(25 * 3_600_000);
    const mid = String((await change()).json.secret), last = await change({ end_old_now: true });
    expect(last.json.both_until).toBeNull();
    await event();
    expect([takes(first), takes(mid), takes(String(last.json.secret)), count()]).toEqual([false, false, true, 1]);
  });
  it("no webhook, no change; another company's is not touched; a new address takes a pending change with it", async () => {
    expect((await change()).status).toBe(404);
    const other = await c.tenant("other");
    for (const k of [t.key, other.key]) await c.req("POST", "/v1/webhook", { key: k, body: { url: "https://hooks.example.com/p" } });
    await change({}, other.key);
    expect(await c.env.sql.all("SELECT id FROM webhooks WHERE tenant_id = ?", [t.id])).toEqual([{ id: "main" }]);
    await change();
    await c.req("POST", "/v1/webhook", { key: t.key, body: { url: "https://hooks.example.com/q" } });
    expect(await c.env.sql.all("SELECT id FROM webhooks WHERE tenant_id = ?", [t.id])).toEqual([{ id: "main" }]);
    await change();
    await c.req("DELETE", "/v1/webhook", { key: t.key });
    expect(await c.env.sql.all("SELECT id FROM webhooks WHERE tenant_id = ?", [t.id])).toEqual([]);
  });
});
