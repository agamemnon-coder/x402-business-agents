// A payment Purser Cloud's own engine makes is told where the company chose (cloud/src/businessEvents.ts). Until 24 Dec
// 2026 only a runner's push told anyone. It holds: a proposal above the limit gives exactly one message per channel (the
// company's Slack, an alert target, the signed webhook, a phone); feeding the same again gives none; another company, a
// /try company and the guests' demo company hear nothing; the first fill of a company's books sends no burst; a crash
// after the batch is stored is made good by the next feed, once; the platform freeze holds it back; a dead channel stops
// neither the feed nor the payment; and no message carries anything that approves. Nothing here reaches the network.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addTarget, ALERTS_PER_HOUR } from "../cloud/src/alerts.js";
import { withinRate, type Caller } from "../cloud/src/auth.js";
import { applyAndTell, fedWhenFiled, pushAndTell, tellEnvOf, tellOpenNotes, type TellEnv } from "../cloud/src/businessEvents.js";
import { setChatHook } from "../cloud/src/chatHooks.js";
import { cloudTarget } from "../cloud/src/engine/target.js";
import { subscribe, vapidOf } from "../cloud/src/headless/push.js";
import { setWebhook } from "../cloud/src/monitor.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { syncState, type SyncBatch } from "../cloud/src/sync.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb } from "../src/db/open.js";
import { eventMessage } from "../cloud/src/messageFormats.js";
import { feedCloud, type FeedTarget } from "../src/engine/feed.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { retryWebhooks } from "../cloud/src/webhookOutbox.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });

const SLACK = "https://hooks.slack.com/services/T0000TEST/B0000TEST/notarealwebhook1";
const DISCORD = "https://discord.com/api/webhooks/123456789012345678/notarealwebhooktoken-0123456789-0123456789-0123456789";
const HOOK = "https://hooks.example/purser", PUSH = "https://fcm.googleapis.com/fcm/send/not-a-real-device";
const b64u = (u: ArrayBuffer) => Buffer.from(u).toString("base64url");
const PAIR = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const VAPID = { publicKey: b64u(await crypto.subtle.exportKey("raw", PAIR.publicKey)), privateKey: (await crypto.subtle.exportKey("jwk", PAIR.privateKey)).d!, subject: "mailto:ops@example.com" };
const DEVICE = b64u(await crypto.subtle.exportKey("raw", (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])).publicKey));

let c: TestCloud, t: TestTenant, other: TestTenant, sent: { url: string; body: string }[], broken: Set<string>, at: Date;

beforeEach(async () => {
  c = testCloud();
  t = await c.tenant("northwind");
  other = await c.tenant("southwind");
  await c.env.sql.run("UPDATE tenants SET language = 'en'", []);
  sent = []; broken = new Set(); at = new Date();
});
afterEach(() => c.close());

const env = (o: Partial<TellEnv> = {}): TellEnv => ({
  sql: c.env.sql, origin: ORIGIN, retryDelayMs: 0, alerts: { testMoney: true }, headless: { vapid: VAPID },
  outbound: async (url, init) => {
    sent.push({ url, body: typeof init.body === "string" ? init.body : "" });
    if (broken.has(new URL(url).host)) throw new Error("no answer");
    return new Response("{}", { status: url === PUSH ? 201 : 200 });
  }, ...o,
});
/** The company chose all four: its Slack channel, a person's Discord, the signed webhook and a phone. */
async function chosen(tenantId: string) {
  const before = new Date(at.getTime() - 48 * 3_600_000);
  await setChatHook(c.env.sql, tenantId, "slack", { url: SLACK }, "u_1", before, 0);
  await addTarget(c.env.sql, tenantId, { channel: "discord", target: DISCORD }, "u_1", before, 0);
  await setWebhook(c.env.sql, tenantId, HOOK, "u_1", before, { delayHours: 0 });
  const user = (await c.env.sql.first<{ id: string }>("SELECT id FROM users WHERE tenant_id = ? AND role IN ('cfo', 'owner')", [tenantId]))?.id;
  if (user) await subscribe(new TenantDb(c.env.sql, tenantId), { kind: "session", user } as unknown as Caller, { endpoint: PUSH, keys: { p256dh: DEVICE, auth: "A".repeat(22) } }, before);
}
const of = (url: string) => sent.filter((s) => s.url.startsWith(url));
const waits = () => of(HOOK).filter((s) => (JSON.parse(s.body) as { type: string }).type === "approval.needed");

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
  };
}
/** A company's engine whose feed fills the cloud's read model and tells, as the Durable Object's does. */
async function engine(tenantId: string, o: { tell?: () => TellEnv; feed?: boolean } = {}) {
  const target: FeedTarget = cloudTarget(new TenantDb(c.env.sql, tenantId), c.env.blobs, () => at, o.tell ?? (() => env()));
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store), phone = new FakeAuthenticator();
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: RP, origin: ORIGIN },
    company: { name: "Engine Tells Co", lang: "en" }, vault: null, feed: o.feed === false ? null : (d, now) => feedCloud(d, target, now),
  });
  await host.seed();
  const start = await host.passkeyStart();
  await host.passkeyFinish({ code: start.code, credential: phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Test Owner" });
  const propose = async () => {
    const up = await host.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    const out = await host.propose(up.invoice!.id);
    if (!out.ok) throw new Error(out.reason);
    await host.sync();
    return { invoice: up.invoice!.id, proposal: out.proposal };
  };
  const approve = (p: { id: string; terms_sha256: string; challenge: string }) => host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) });
  return { db, host, target, propose, approve };
}

describe("a proposal the engine makes above the limit", () => {
  it("is told once on every channel the company chose, with the payment's page, and approves nothing", async () => {
    await chosen(t.id);
    const e = await engine(t.id);
    const { invoice } = await e.propose();
    expect([of(SLACK).length, of(DISCORD).length, waits().length, of(PUSH).length]).toEqual([1, 1, 1, 1]);
    const slack = JSON.parse(of(SLACK)[0]!.body) as { text: string; blocks: { type: string; elements?: { type: string; url: string }[] }[] };
    expect(slack.text).toMatch(/^\[TEST MONEY\] A payment waits for you/);
    expect(slack.blocks.find((b) => b.type === "actions")!.elements).toEqual([expect.objectContaining({ type: "button", url: `${ORIGIN}/#/invoices/${invoice}` })]);
    expect(slack.text).not.toMatch(/Bergtex/);
    expect(of(DISCORD)[0]!.body).toMatch(/Bergtex/);
    expect(sent.map((s) => s.body).join("\n")).not.toMatch(/token=|code=|approve\?|"action_id"|Action\.(Submit|Execute)|custom_id|callback_data/);
    // The payment is still waiting: only the passkey pays it.
    expect(await new TenantDb(c.env.sql, t.id).one("invoices", { id: invoice })).toMatchObject({ status: "waiting_cfo" });
  });

  it("a feed sent again tells nobody again; the payment made is told once", async () => {
    await chosen(t.id);
    const e = await engine(t.id);
    const { proposal } = await e.propose();
    const n = sent.length;
    await feedCloud(e.db, e.target, at);
    await feedCloud(e.db, e.target, at, { all: true });
    expect(sent).toHaveLength(n);
    const paid = await e.approve(proposal);
    expect(paid.settled?.invoice_status).toBe("paid");
    const after = () => [...of(SLACK), ...of(HOOK)].filter((s) => /payment\.paid|Payment paid/.test(s.body));
    expect(after()).toHaveLength(2);
    await feedCloud(e.db, e.target, at, { all: true });
    expect(after()).toHaveLength(2);
  });

  it("another company hears nothing of it", async () => {
    await chosen(other.id);
    const e = await engine(t.id);
    await e.propose();
    expect(sent).toEqual([]);
  });

  it("a dead channel stops neither the other channels, nor the feed, nor the payment", async () => {
    await chosen(t.id);
    broken = new Set(["hooks.slack.com", "discord.com", "fcm.googleapis.com"]);
    const e = await engine(t.id);
    const { invoice, proposal } = await e.propose();
    expect(waits()).toHaveLength(1);
    expect((await e.approve(proposal)).settled?.invoice_status).toBe("paid");
    expect(await new TenantDb(c.env.sql, t.id).one("invoices", { id: invoice })).toMatchObject({ status: "paid" });
  });

  it("a webhook that was down gets the same event later, by its proposal's id, and only once", async () => {
    await chosen(t.id);
    broken.add("hooks.example");
    const e = await engine(t.id);
    const { proposal } = await e.propose();
    const ids = () => new Set(waits().map((s) => (JSON.parse(s.body) as { id: string }).id));
    expect(ids().size).toBe(1);
    expect((JSON.parse(waits()[0]!.body) as { data: Record<string, string> }).data.proposal_id).toBe(proposal.id);
    broken.clear(); sent.length = 0;
    const later = new Date(at.getTime() + 2 * 3_600_000);
    await retryWebhooks(c.env.sql, () => later, env().outbound);
    expect(waits()).toHaveLength(1);
    await retryWebhooks(c.env.sql, () => new Date(later.getTime() + 24 * 3_600_000), env().outbound);
    await e.host.sync();
    expect(waits()).toHaveLength(1);
    expect(ids().size).toBe(1);
  });

  it("a phone whose subscription is gone (410) is removed; the payment waits on", async () => {
    await chosen(t.id);
    const base = env();
    const e = await engine(t.id, { tell: () => env({ outbound: async (u, i) => { await base.outbound!(u, i); return new Response("", { status: u === PUSH ? 410 : 200 }); } }) });
    await e.propose();
    expect(of(PUSH)).toHaveLength(1);
    expect(await new TenantDb(c.env.sql, t.id).count("headless_push_subs", { removed_at: null })).toBe(0);
  });

  it("goes on aside where it can: the feed does not wait for a slow channel", async () => {
    await chosen(t.id);
    const later: Promise<unknown>[] = [];
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const base = env();
    const slow = env({ waitUntil: (p) => { later.push(p); }, outbound: async (u, i) => { await gate; return base.outbound!(u, i); } });
    const e = await engine(t.id, { tell: () => slow });
    await e.propose();
    expect(sent).toEqual([]);
    open();
    await Promise.all(later);
    expect(of(SLACK)).toHaveLength(1);
    expect(waits()).toHaveLength(1);
  });
});

describe("the engine behind the cloud's own routes", () => {
  it("filing a payment feeds and tells at once, whoever files it; twice asked is told once; a failed feed never unsays the filing", async () => {
    c.close();
    c = testCloud({ engine: true });
    c.clock.now = at;
    t = await c.tenant("northwind");
    await chosen(t.id);
    Object.assign(c.env, env({ sql: c.env.sql, headless: undefined }));
    const up = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", base64: (await pdfOf(EN)).toString("base64") } });
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    const id = (up.json.invoice as { id: string }).id;
    const engineOf = c.env.engine!(t.id);
    const out = await engineOf.propose(id);
    expect(out.ok, JSON.stringify(out)).toBe(true);
    expect([of(SLACK).length, of(DISCORD).length, waits().length]).toEqual([1, 1, 1]);
    await engineOf.sync();
    await engineOf.sync();
    expect([of(SLACK).length, of(DISCORD).length, waits().length]).toEqual([1, 1, 1]);
    expect(await fedWhenFiled(c.env.sql, t.id, { ok: true }, async () => { throw new Error("D1 is down"); })).toEqual({ ok: true });
  });
});

describe("who hears nothing", () => {
  it("a /try company and the guests' demo company, whatever they chose", async () => {
    for (const id of ["t_try_0123456789abcdef", "t_demo_company"]) {
      await c.env.sql.run(`INSERT OR IGNORE INTO tenants SELECT ${(await c.env.sql.all<{ name: string }>("SELECT name FROM pragma_table_info('tenants')", [])).map((x) => (x.name === "id" ? "?" : x.name === "slug" ? "'x' || slug" : x.name)).join(", ")} FROM tenants WHERE id = ?`, [id, t.id]);
      await chosen(id);
      const e = await engine(id);
      await e.propose();
      expect(sent, id).toEqual([]);
    }
  });

  it("the first fill of a company's books: history is not news, a payment that began to wait just now is", async () => {
    await chosen(t.id);
    const old = await engine(t.id, { feed: false });
    await old.propose();
    old.db.prepare("UPDATE ap_invoices SET updated_at = ?").run(new Date(at.getTime() - 3 * 3_600_000).toISOString());
    await feedCloud(old.db, old.target, at);
    expect(sent).toEqual([]);
    await chosen(other.id);
    const fresh = await engine(other.id, { feed: false });
    await fresh.propose();
    await feedCloud(fresh.db, fresh.target, at);
    expect(waits()).toHaveLength(1);
  });
});

/** An invoice's row changes in the cloud as a feed's batch would change it. */
async function moved(id: string, status: string, minute: number, o: { proposal?: string; tell?: TellEnv } = {}) {
  const tdb = new TenantDb(c.env.sql, t.id), when = new Date(at.getTime() + minute * 60_000), iso = when.toISOString();
  const row = JSON.parse((await tdb.one<{ body_json: string }>("invoices", { id }))!.body_json) as object;
  const batch = { invoices: [{ id, status, updated_at: iso, body: { ...row, status, ...(o.proposal ? { proposal_id: o.proposal } : {}) } }], ledger_entries: [] } as unknown as SyncBatch;
  await applyAndTell(o.tell ?? env(), tdb, batch, when, { firstFill: false, apply: async () => {
    const r = (await tdb.one<{ body_json: string; status: string; version: number }>("invoices", { id }))!;
    const body = { ...(JSON.parse(r.body_json) as object), status, updated_at: iso, paid_at: status === "paid" ? "2026-11-10" : null, ...(o.proposal ? { proposal_id: o.proposal } : {}) };
    const held = (JSON.parse(r.body_json) as { proposal_id?: string }).proposal_id;
    if (r.status !== status || (o.proposal && o.proposal !== held)) await tdb.apply([
      tdb.insert("object_history", { kind: "invoice", id, version: r.version, body_json: JSON.stringify({ ...(JSON.parse(r.body_json) as object), status: r.status }), body_sha256: "h", replaced_at: iso }),
      tdb.update("invoices", { id }, { status, updated_at: iso, version: r.version + 1, body_json: JSON.stringify(body) })]);
  } });
}
const told = () => [...of(SLACK).map((s) => (JSON.parse(s.body) as { text: string }).text.split(": ")[0]), ...of(HOOK).map((s) => { const b = JSON.parse(s.body) as { type: string; data: { paid_count?: string } }; return `${b.type} ${b.data.paid_count ?? ""}`.trim(); })];

describe("a payment that comes back", () => {
  it("paid, reopened and paid again are three messages, also on one day; the same again gives none", async () => {
    await chosen(t.id);
    const { invoice } = await (await engine(t.id)).propose();
    sent.length = 0;
    const story: [string, number][] = [["paid", 1], ["waiting_cfo", 2], ["paid", 3]];
    for (const [s, m] of story) await moved(invoice, s, m);
    expect(told()).toEqual(["[TEST MONEY] Payment paid", "[TEST MONEY] Payment reopened", "[TEST MONEY] Payment paid", "payment.paid 1", "payment.reopened 1", "payment.paid 2"]);
    // The signed proposal cannot be signed again: no person, phone or alert is asked to.
    expect([of(DISCORD).length, of(PUSH).length]).toEqual([0, 0]);
    await moved(invoice, "paid", 4);
    expect(told()).toHaveLength(6);
  });

  it("open again under a new proposal does wait for the CFO, and says so too", async () => {
    await chosen(t.id);
    const { invoice } = await (await engine(t.id)).propose();
    await moved(invoice, "paid", 1);
    sent.length = 0;
    await moved(invoice, "waiting_cfo", 2, { proposal: "P-0099" });
    expect(told().filter((x) => /reopened/.test(x!))).toHaveLength(2);
    expect(waits()).toHaveLength(1);
  });

  it("a crash before a reopening is told: the next feed tells it, once", async () => {
    await chosen(t.id);
    const { invoice } = await (await engine(t.id)).propose();
    await moved(invoice, "paid", 1);
    sent.length = 0;
    const dead = env({ sql: { ...c.env.sql, first: (q, p) => (/FROM tenants WHERE id = \? AND closed_at/.test(q) ? new Promise(() => undefined) : c.env.sql.first(q, p)) }, waitUntil: () => undefined });
    await moved(invoice, "waiting_cfo", 2, { tell: dead });
    expect(sent).toEqual([]);
    for (const m of [8, 14]) {
      const when = new Date(at.getTime() + m * 60_000);
      await applyAndTell(env(), new TenantDb(c.env.sql, t.id), { invoices: [], ledger_entries: [] } as unknown as SyncBatch, when, { firstFill: false, apply: async () => null });
      expect(told()).toEqual(["[TEST MONEY] Payment reopened", "payment.reopened 1"]);
    }
  });

  it("is said in both languages, and a kind without words never claims something that did not happen", () => {
    const e = { type: "payment.reopened", data: { invoice_id: "AP-1", amount: "10.00", currency: "EUR", link: `${ORIGIN}/#/invoices` } } as const;
    expect(eventMessage(e, "en", ORIGIN, true)).toMatchObject({ title: "[TEST MONEY] Payment reopened", button: { label: "Open Purser", url: `${ORIGIN}/#/invoices/AP-1` } });
    expect(eventMessage(e, "nl", ORIGIN, true).title).toBe("[TEST MONEY] Betaling heropend");
    for (const lang of ["en", "nl"] as const) expect(JSON.stringify(eventMessage({ type: "something.new", data: {} } as never, lang, ORIGIN, true))).not.toMatch(/closed|afgesloten|paid|betaald|year/i);
  });
});

describe("a place that is both the company's channel and a person's alert", () => {
  const both = async () => { await chosen(t.id); await addTarget(c.env.sql, t.id, { channel: "slack", target: SLACK }, "u_1", new Date(at.getTime() - 48 * 3_600_000), 0); };
  it("hears a waiting payment once, as the alert; as the channel when the alert was over its hour", async () => {
    await both();
    const { invoice } = await (await engine(t.id)).propose();
    expect(of(SLACK)).toHaveLength(1);
    expect(of(SLACK)[0]!.body).toMatch(/Bergtex/);
    const id = (await c.env.sql.first<{ id: string }>("SELECT id FROM alert_targets WHERE channel = 'slack'", []))!.id;
    for (let i = 0; i < ALERTS_PER_HOUR; i++) await withinRate(c.env.sql, `alerts:${t.id}:${id}`, new Date(at.getTime() + 60_000), { windowSec: 3600, max: ALERTS_PER_HOUR });
    await moved(invoice, "ready", 1);
    sent.length = 0;
    await moved(invoice, "waiting_cfo", 1.5, { proposal: "P-0077" });
    expect(of(SLACK)).toHaveLength(1);
    expect(of(SLACK)[0]!.body).not.toMatch(/Bergtex/);
  });
});

describe("a crash and the freeze", () => {
  it("a crash after the batch is stored, before anyone is told: the next feed tells it, once", async () => {
    await chosen(t.id);
    // The object dies right after the store: what goes on aside never runs.
    const e = await engine(t.id, { tell: () => (dead ? env({ sql: { ...c.env.sql, first: (q, p) => (/FROM tenants WHERE id = \? AND closed_at/.test(q) ? new Promise(() => undefined) : c.env.sql.first(q, p)) }, waitUntil: () => undefined }) : env()) });
    let dead = true;
    await e.propose();
    expect(sent).toEqual([]);
    dead = false;
    at = new Date(at.getTime() + 5 * 60_000);
    await e.target.apply({});
    expect([of(SLACK).length, of(DISCORD).length, waits().length, of(PUSH).length]).toEqual([1, 1, 1, 1]);
    at = new Date(at.getTime() + 5 * 60_000);
    await feedCloud(e.db, e.target, at, { all: true });
    expect([of(SLACK).length, of(DISCORD).length, waits().length, of(PUSH).length]).toEqual([1, 1, 1, 1]);
  });

  const crashed = () => env({ sql: { ...c.env.sql, first: (q, p) => (/FROM tenants WHERE id = \? AND closed_at/.test(q) ? new Promise(() => undefined) : c.env.sql.first(q, p)) }, waitUntil: () => undefined });
  const four = () => [of(SLACK).length, of(DISCORD).length, waits().length, of(PUSH).length];
  const later = (m: number) => new Date(at.getTime() + m * 60_000);

  it("the five-minute job tells it too, when no feed comes; other companies hear nothing", async () => {
    await chosen(t.id);
    await (await engine(t.id, { tell: crashed })).propose();
    expect(await tellOpenNotes(env(), later(1))).toEqual({ notes: 0 });
    expect(await tellOpenNotes(env(), later(5))).toEqual({ notes: 1 });
    expect(four()).toEqual([1, 1, 1, 1]);
    expect(await tellOpenNotes(env(), later(10))).toEqual({ notes: 0 });
    expect(four()).toEqual([1, 1, 1, 1]);
  });

  it("a note that throws each time is tried ten times and given up, and keeps no other waiting", async () => {
    await chosen(t.id);
    await (await engine(t.id, { tell: crashed })).propose();
    const bad = async () => c.env.sql.first<{ status: string; attempts: number }>("SELECT status, attempts FROM alert_deliveries WHERE id = 'ad_bad'");
    await c.env.sql.run("INSERT INTO invoices (tenant_id, id, status, updated_at, body_json, body_sha256) SELECT tenant_id, 'AP-BAD', 'waiting_cfo', updated_at, '{broken', body_sha256 FROM invoices WHERE tenant_id = ? LIMIT 1", [t.id]).catch(async () => {
      // The table has more columns that must be there: copy a row whole, then break it.
      const r = (await c.env.sql.first<Record<string, string | number | null>>("SELECT * FROM invoices WHERE tenant_id = ? LIMIT 1", [t.id]))!, row = { ...r, id: "AP-BAD", status: "waiting_cfo", body_json: "{broken" }, k = Object.keys(row);
      await c.env.sql.run(`INSERT INTO invoices (${k.join(", ")}) VALUES (${k.map(() => "?").join(", ")})`, Object.values(row));
    });
    await c.env.sql.run("INSERT INTO alert_deliveries (tenant_id, id, event_key, invoice_id, channel, target_id, target_mask, status, created_at, updated_at) VALUES (?, 'ad_bad', 'approval.needed|AP-BAD|P-1|2026-01-01T00:00:00Z', 'AP-BAD', 'event', 'event.note', 'n', 'sending', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')", [t.id]);
    expect(await tellOpenNotes(env(), later(5))).toEqual({ notes: 2 });
    expect(four()).toEqual([1, 1, 1, 1]);
    expect(await bad()).toEqual({ status: "sending", attempts: 1 });
    for (let i = 0; i < 12; i++) await tellOpenNotes(env(), later(10 + i));
    expect(await bad()).toEqual({ status: "failed", attempts: 10 });
  });

  it("is told when the payment changed meanwhile but still waits under the same proposal; not under another, nor twice", async () => {
    await chosen(t.id);
    const { invoice } = await (await engine(t.id, { tell: crashed })).propose();
    const set = (sql: string, v: string) => c.env.sql.run(`UPDATE invoices SET ${sql} WHERE tenant_id = ? AND id = ?`, [v, t.id, invoice]);
    // As a store does it: the version before is kept.
    const tdb = new TenantDb(c.env.sql, t.id), was = (await tdb.one<{ version: number; body_json: string }>("invoices", { id: invoice }))!;
    await tdb.apply([tdb.insert("object_history", { kind: "invoice", id: invoice, version: was.version, body_json: was.body_json, body_sha256: "h", replaced_at: later(3).toISOString() })]);
    await set("updated_at = ?", later(3).toISOString());
    await tellOpenNotes(env(), later(5));
    expect(four()).toEqual([1, 1, 1, 1]);
    // Everyone was reached, the note alone stayed open, and the payment changed again: still the same message.
    await c.env.sql.run("UPDATE alert_deliveries SET status = 'sending' WHERE target_id = 'event.note'", []);
    await set("updated_at = ?", later(6).toISOString());
    await tellOpenNotes(env(), later(10));
    expect(four()).toEqual([1, 1, 1, 1]);
    await c.env.sql.run("UPDATE alert_deliveries SET status = 'sending' WHERE target_id = 'event.note'", []);
    await set("body_json = json_set(body_json, '$.proposal_id', ?)", "P-0099");
    await tellOpenNotes(env(), later(15));
    expect(four()).toEqual([1, 1, 1, 1]);
  });

  it("two pushes that overlap, the older one stored last: told once, everywhere", async () => {
    await chosen(t.id);
    const { invoice } = await (await engine(t.id, { tell: () => env({ outbound: async () => new Response("{}") }) })).propose();
    await moved(invoice, "ready", 1);
    sent.length = 0;
    const tdb = new TenantDb(c.env.sql, t.id);
    const stale = new Map([[invoice, "ready"]]), at2 = later(2).toISOString(), body = JSON.parse((await tdb.one<{ body_json: string }>("invoices", { id: invoice }))!.body_json) as object;
    // The newer one stores the payment that waits and tells it.
    await moved(invoice, "waiting_cfo", 3, { proposal: "P-0077" });
    expect(four()).toEqual([1, 1, 1, 1]);
    // The older one looked before that, and its store finds a newer row: nothing changes.
    const older = { invoices: [{ id: invoice, status: "waiting_cfo", updated_at: at2, body: { ...body, status: "waiting_cfo", proposal_id: "P-0077", updated_at: at2 } }], ledger_entries: [] } as unknown as SyncBatch;
    await pushAndTell(env(), tdb, older, stale, 0, later(3), async () => undefined);
    await tellOpenNotes(env(), later(10));
    expect(four()).toEqual([1, 1, 1, 1]);
    // The other way round: the older is stored first and dies before it tells; the newer one looked before it, and tells.
    await moved(invoice, "ready", 11);
    sent.length = 0;
    await moved(invoice, "waiting_cfo", 12, { proposal: "P-0078", tell: crashed() });
    const row = (await tdb.one<{ version: number; body_json: string }>("invoices", { id: invoice }))!, at4 = later(13).toISOString();
    const newer = { ...(JSON.parse(row.body_json) as object), updated_at: at4 };
    await pushAndTell(env(), tdb, { invoices: [{ id: invoice, status: "waiting_cfo", updated_at: at4, body: newer }], ledger_entries: [] } as unknown as SyncBatch, stale, 0, later(13), () => tdb.apply([
      tdb.insert("object_history", { kind: "invoice", id: invoice, version: row.version, body_json: row.body_json, body_sha256: "h", replaced_at: at4 }),
      tdb.update("invoices", { id: invoice }, { updated_at: at4, version: row.version + 1, body_json: JSON.stringify(newer) })]));
    await tellOpenNotes(env(), later(20));
    expect(four()).toEqual([1, 1, 1, 1]);
  });

  it("taken back and asked again between two pushes: the new wait is told, once; the same wait again is not", async () => {
    await chosen(t.id);
    const { invoice } = await (await engine(t.id, { tell: () => env({ outbound: async () => new Response("{}") }) })).propose();
    await moved(invoice, "ready", 1);
    sent.length = 0;
    await moved(invoice, "waiting_cfo", 2, { proposal: "P-0077" });
    expect(four()).toEqual([1, 1, 1, 1]);
    await moved(invoice, "waiting_cfo", 3, { proposal: "P-0077" });
    expect(four()).toEqual([1, 1, 1, 1]);
    // The cloud sees a payment that waits both times; the proposal says it is another one.
    await moved(invoice, "waiting_cfo", 4, { proposal: "P-0078" });
    expect(four()).toEqual([2, 2, 2, 2]);
    // And when the push dies before it tells, the five-minute job does, once.
    await moved(invoice, "waiting_cfo", 5, { proposal: "P-0079", tell: crashed() });
    expect(four()).toEqual([2, 2, 2, 2]);
    await tellOpenNotes(env(), later(12));
    await tellOpenNotes(env(), later(18));
    expect(four()).toEqual([3, 3, 3, 3]);
  });

  it("the notes of a batch are one transaction, however many: all or none, and a refused batch closes every one", async () => {
    const tdb = new TenantDb(c.env.sql, t.id), n = 1200, iso = at.toISOString();
    const big = { invoices: Array.from({ length: n }, (_, i) => ({ id: `AP-${i}`, status: "waiting_cfo", updated_at: iso, body: { proposal_id: `P-${i}` } })), ledger_entries: [] } as unknown as SyncBatch;
    const count = async (status: string) => tdb.count("alert_deliveries", { target_id: "event.note", status });
    let writes = 0, open = 0;
    const counting = new TenantDb({ ...c.env.sql, batch: (s) => { writes += s.length; return c.env.sql.batch(s); }, run: () => { throw new Error("one at a time"); } }, t.id);
    const refused = async () => { open = await count("sending"); throw new Error("refused"); };
    await expect(pushAndTell(env(), counting, big, new Map(), 0, at, refused)).rejects.toThrow("refused");
    expect([open, await count("sending"), await count("failed")]).toEqual([n, 0, n]);
    expect(writes).toBe(6);
    // The same again counts again, from now; one part that fails takes the others with it, and the push goes on.
    await expect(pushAndTell(env(), counting, big, new Map(), 0, later(1), refused)).rejects.toThrow("refused");
    expect([open, await count("failed")]).toEqual([n, n]);
    const half = new TenantDb({ ...c.env.sql, batch: (s) => c.env.sql.batch(s.map((x, i) => (i === 1 ? { sql: "INSERT INTO no_such_table VALUES (1)", params: [] } : x))) }, t.id);
    expect(await pushAndTell(env(), half, big, new Map(), 0, later(2), async () => { open = await count("sending"); return "stored"; })).toBe("stored");
    expect(open).toBe(0);
    expect(sent).toEqual([]);
  });

  it("a webhook event that could not be written is offered again, once, and does not keep the others from being told", async () => {
    await chosen(t.id);
    const { invoice } = await (await engine(t.id)).propose();
    sent.length = 0;
    const broken = env({ sql: { ...c.env.sql, run: (q, p) => (/INSERT INTO webhook_outbox/.test(q) ? Promise.reject(new Error("D1 is down")) : c.env.sql.run(q, p)) } });
    await moved(invoice, "paid", 1, { tell: broken });
    expect(told()).toEqual(["[TEST MONEY] Payment paid"]);
    await tellOpenNotes(env(), later(5));
    await tellOpenNotes(env(), later(10));
    expect(told()).toEqual(["[TEST MONEY] Payment paid", "payment.paid 1"]);
  });

  it("the same for a payment that waits: the webhook's part is offered again, the people are not told twice", async () => {
    await chosen(t.id);
    const broken = env({ sql: { ...c.env.sql, run: (q, p) => (/INSERT INTO webhook_outbox/.test(q) ? Promise.reject(new Error("D1 is down")) : c.env.sql.run(q, p)) } });
    await (await engine(t.id, { tell: () => broken })).propose();
    expect(four()).toEqual([1, 1, 0, 1]);
    await tellOpenNotes(env(), later(5));
    await tellOpenNotes(env(), later(10));
    expect(four()).toEqual([1, 1, 1, 1]);
  });

  it("the books' closing is told after a crash or a freeze too, once", async () => {
    await chosen(t.id);
    const tdb = new TenantDb(c.env.sql, t.id);
    const close = (id: number, year: number, tell: TellEnv) => {
      const e = { entry_id: id, source_key: `close-year:${year}`, posting_date: `${year}-12-31`, doc_date: `${year}-12-31`, description: "Closing", prev_hash: "0".repeat(64), entry_hash: String(id).repeat(64).slice(0, 64) };
      return applyAndTell(tell, tdb, { invoices: [], ledger_entries: [e] } as unknown as SyncBatch, at, { firstFill: false, apply: async () => {
        await tdb.apply([tdb.insert("ledger_entries", { entry_id: id, posting_date: e.posting_date, doc_date: e.doc_date, description: e.description, entry_json: JSON.stringify(e), prev_hash: e.prev_hash, entry_hash: e.entry_hash })]);
      } });
    };
    await close(1, 2024, crashed());
    expect(sent).toEqual([]);
    await setFreeze(c.env.sql, { on: true, by: "operator", reason: "a test of the freeze", now: at });
    await close(2, 2025, env());
    expect(await tellOpenNotes(env(), later(5))).toEqual({ notes: 0 });
    expect(sent).toEqual([]);
    await setFreeze(c.env.sql, { on: false, by: "operator", reason: "a test of the freeze", now: at });
    await tellOpenNotes(env(), later(10));
    await tellOpenNotes(env(), later(15));
    expect(of(HOOK).map((s) => (JSON.parse(s.body) as { data: { year: string } }).data.year).sort()).toEqual(["2024", "2025"]);
    expect(of(SLACK)).toHaveLength(2);
  });

  it("a freeze stops new notices, not a webhook event that was queued before it", async () => {
    await chosen(t.id);
    broken.add("hooks.example");
    await (await engine(t.id)).propose();
    broken.clear(); sent.length = 0;
    await setFreeze(c.env.sql, { on: true, by: "operator", reason: "a test of the freeze", now: at });
    await retryWebhooks(c.env.sql, () => later(6), env().outbound);
    expect(waits()).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("a first fill that stopped half way is still the first fill when the next feed goes on: no burst", async () => {
    await chosen(t.id);
    const old = await engine(t.id, { feed: false });
    await old.propose();
    old.db.prepare("UPDATE ap_invoices SET updated_at = ?").run(new Date(at.getTime() - 3 * 3_600_000).toISOString());
    // The invoice's own batch is refused after the chains went in.
    const stops: FeedTarget = { state: () => old.target.state(), apply: async (b) => { const r = await old.target.apply({ ...b, invoices: [] }); if ((await syncState(new TenantDb(c.env.sql, t.id))).audit.seq > 0) throw new Error("the object died"); return r; }, done: () => old.target.done!() };
    await expect(feedCloud(old.db, stops, at)).rejects.toThrow("the object died");
    // Another instance of the object goes on with it.
    await feedCloud(old.db, cloudTarget(new TenantDb(c.env.sql, t.id), c.env.blobs, () => at, () => env()), at);
    expect(await new TenantDb(c.env.sql, t.id).count("invoices", { status: "waiting_cfo" })).toBe(1);
    expect(sent).toEqual([]);
    // It is over now: what happens next is news.
    const { id } = (await new TenantDb(c.env.sql, t.id).one<{ id: string }>("invoices", { status: "waiting_cfo" }))!;
    old.db.prepare("UPDATE ap_invoices SET status = 'paid', updated_at = ? WHERE id = ?").run(later(1).toISOString(), id);
    await feedCloud(old.db, old.target, later(1));
    expect(of(HOOK)).toHaveLength(1);
  });

  it("nothing leaves while the platform is frozen; it is told after", async () => {
    await chosen(t.id);
    const e = await engine(t.id);
    await setFreeze(c.env.sql, { on: true, by: "operator", reason: "a test of the freeze", now: at });
    await e.propose();
    expect(sent).toEqual([]);
    await setFreeze(c.env.sql, { on: false, by: "operator", reason: "a test of the freeze", now: at });
    at = new Date(at.getTime() + 5 * 60_000);
    await feedCloud(e.db, e.target, at, { all: true });
    expect([of(SLACK).length, waits().length]).toEqual([1, 1]);
  });

  it("a store that fails is the feed's own failure, and tells nobody", async () => {
    await chosen(t.id);
    const db = new TenantDb(c.env.sql, t.id);
    const batch = { invoices: [{ id: "AP-9", status: "waiting_cfo", updated_at: at.toISOString() }], ledger_entries: [] } as unknown as SyncBatch;
    await expect(applyAndTell(env(), db, batch, at, { firstFill: false, apply: async () => { throw new Error("D1 is down"); } })).rejects.toThrow("D1 is down");
    expect(sent).toEqual([]);
  });
});

describe("the settings a deployment needs", () => {
  it("phones are off unless all three VAPID settings are there; e-mail and WhatsApp off without their provider", () => {
    expect(vapidOf({})).toBeNull();
    expect(vapidOf({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "someone" })).toBeNull();
    expect(vapidOf({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "mailto:ops@example.com" })).toEqual({ publicKey: "a", privateKey: "b", subject: "mailto:ops@example.com" });
    const bare = tellEnvOf({ ORIGIN }, c.env.sql, async () => new Response("{}"));
    expect(bare.headless).toBeUndefined();
    expect(bare.alerts).toEqual({ testMoney: true });
  });
});
