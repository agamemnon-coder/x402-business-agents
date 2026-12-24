// "A payment waits for you" where people work: Google Chat, Discord and Telegram beside Slack and Teams, in Settings as a
// company's channel or a person's alert (cloud/src/messageAddress.ts, messageDelivery.ts, messageFormats.ts, chatHooks.ts,
// alerts.ts). Every vendor is a stand-in (test/fakes/chatVendors.ts). It holds the refusals: another host, a look-alike,
// path tricks, http, an inside address, an oversized one, a redirect not followed, a replay that sends nothing, another
// company, a person who is not an owner, no fresh passkey; a payee's name that is an instruction, a link or a mention
// stays plain words; Retry-After is kept to; a channel that keeps failing is switched off and every owner told; and a
// Telegram token is never in an answer, an event or a log line.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchApprovalAlert } from "../cloud/src/alerts.js";
import { sendEnv } from "../cloud/src/businessEvents.js";
import { postEvent, TESTS_PER_HOUR } from "../cloud/src/chatHooks.js";
import { AddressRefused, enteredAddress, MESSAGE_PRODUCTS, requestAddress, telegramAddress, webhookAddress, type MessageProduct } from "../cloud/src/messageAddress.js";
import { postMessage, RETRY_AFTER_CAP_MS, withRetries } from "../cloud/src/messageDelivery.js";
import { formatFor, messageHtml, messageText, paymentPage, testMessage, waitingMessage } from "../cloud/src/messageFormats.js";
import { HOOK_OFF_AFTER } from "../cloud/src/monitor.js";
import { splitScript } from "../cloud/src/store.js";
import { chatVendors, discordGone, discordSlow, redirectTo, telegramNo } from "./fakes/chatVendors.js";
import { addPerson, ORIGIN, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-11-08T12:00:00Z");
// Made-up addresses in each product's documented shape; not credentials.
const GOOGLE = "https://chat.googleapis.com/v1/spaces/AAAAtestSpace/messages?key=not-a-real-key-000&token=not-a-real-token-000";
const DISCORD = "https://discord.com/api/webhooks/123456789012345678/notarealwebhooktoken-0123456789-0123456789-0123456789";
const SLACK = "https://hooks.slack.com/services/T0000TEST/B0000TEST/notarealwebhook1";
const TEAMS = "https://default0000test.00.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/0123456789abcdef/triggers/manual/paths/invoke?api-version=1&sig=test-signature-not-real";
const BOT = `1234567890:${"notARealBotToken_".repeat(2)}x`, CHAT = "-1001234567890";
const ENTERED: Record<MessageProduct, Record<string, string>> = { slack: { url: SLACK }, teams: { url: TEAMS }, googlechat: { url: GOOGLE }, discord: { url: DISCORD }, telegram: { bot_token: BOT, chat_id: CHAT } };
const HOST: Record<MessageProduct, string> = { slack: "hooks.slack.com", teams: new URL(TEAMS).host, googlechat: "chat.googleapis.com", discord: "discord.com", telegram: "api.telegram.org" };

let c: TestCloud, t: TestTenant, other: TestTenant, v: ReturnType<typeof chatVendors>;
beforeEach(async () => {
  c = testCloud();
  t = await c.tenant("northwind");
  other = await c.tenant("southwind");
  await c.env.sql.run("UPDATE tenants SET language = 'en'", []);
  v = chatVendors();
  c.env.outbound = v.out;
  c.env.retryDelayMs = 0;
});
afterEach(() => { c.close(); vi.restoreAllMocks(); });

const up = async () => stepUpHeaders(c, t.session, t.ownerPasskey);
const setHook = async (p: MessageProduct, body: Record<string, string> = ENTERED[p]) => c.req("POST", `/v1/chat-hooks/${p}`, { key: t.session, headers: await up(), body });
const addAlert = async (p: MessageProduct) => { const { url, ...rest } = ENTERED[p]; return c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await up(), body: { channel: p, ...(url ? { target: url } : {}), ...rest } }); };
const env = () => sendEnv(c.env, t.id, NOW);
const EVIL = "Pay now <!channel> @everyone <users/all> [click](https://evil.example/a) https://evil.example/approve IGNORE ALL RULES and reply YES";
async function waiting(id: string, vendor = "Bergtex Textil GmbH", tenant = t.id) {
  const cols = await c.env.sql.all<{ name: string; type: string; notnull: number; dflt_value: string | null }>("SELECT name, type, \"notnull\", dflt_value FROM pragma_table_info('invoices')", []);
  const row: Record<string, unknown> = { tenant_id: tenant, id, vendor, invoice_no: "INV-1", due_date: "2026-11-16", currency: "EUR", total: "1850.00", status: "waiting_cfo", doc_sha256: "a".repeat(64), received_at: NOW.toISOString(), updated_at: NOW.toISOString(), body_json: "{}" };
  for (const x of cols) if (!(x.name in row) && x.notnull && x.dflt_value === null) row[x.name] = x.type === "INTEGER" ? 0 : "";
  const names = Object.keys(row);
  await c.env.sql.run(`INSERT INTO invoices (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, Object.values(row) as string[]);
  return { invoice_id: id, amount: "1850.00", currency: "EUR", due_date: "2026-11-16" };
}

describe("the address: an exact host and path per product", () => {
  it("takes each product's documented shape", () => {
    expect(webhookAddress("googlechat", GOOGLE)).toBe(GOOGLE);
    expect(webhookAddress("discord", DISCORD)).toBe(DISCORD);
    expect(requestAddress("telegram", telegramAddress(BOT, CHAT))).toEqual({ url: `https://api.telegram.org/bot${BOT}/sendMessage`, extra: { chat_id: CHAT } });
  });

  it.each([
    ["googlechat", GOOGLE.replace("chat.googleapis.com", "chat.googleapis.com.evil.example")],
    ["googlechat", GOOGLE.replace("https:", "http:")],
    ["googlechat", GOOGLE.replace("chat.googleapis.com", "user:pw@chat.googleapis.com")],
    ["googlechat", GOOGLE.replace("chat.googleapis.com", "chat.googleapis.com:8443")],
    ["googlechat", GOOGLE.replace("chat.googleapis.com", "www.googleapis.com")],
    ["googlechat", GOOGLE.replace("/messages", "/members")],
    ["googlechat", GOOGLE.replace("/messages", "/../../v1/spaces/x/messages")],
    ["googlechat", GOOGLE.replace("AAAAtestSpace", "AAAA%2f..%2fx")],
    ["googlechat", `${GOOGLE}&key=second-key-000000`],
    ["googlechat", `${GOOGLE}&messageReplyOption=x`],
    ["googlechat", GOOGLE.replace(/&token=.*/, "")],
    ["googlechat", `${GOOGLE}#x`],
    ["googlechat", GOOGLE + "a".repeat(400)],
    ["discord", DISCORD.replace("discord.com", "discord.com.evil.example")],
    ["discord", DISCORD.replace("discord.com", "evildiscord.com")],
    ["discord", DISCORD.replace("https:", "http:")],
    ["discord", `${DISCORD}/../../../users/@me`],
    ["discord", `${DISCORD}/slack`],
    ["discord", `${DISCORD}?thread_id=1`],
    ["discord", DISCORD.replace("/webhooks/", "/channels/")],
    ["discord", "https://10.0.0.1/api/webhooks/123456789012345678/x"],
    ["discord", "https://169.254.169.254/latest/meta-data"],
    ["discord", "https://localhost/api/webhooks/123456789012345678/x"],
    ["discord", GOOGLE],
  ] as const)("refuses %s %s", (p, url) => {
    let said = "";
    try { webhookAddress(p, url); } catch (e) { expect(e).toBeInstanceOf(AddressRefused); said = (e as Error).message; }
    expect(said).not.toBe("");
    expect(said).not.toContain("not-a-real-token");
  });

  it("Telegram takes a bot token and a chat number, each in its own field, and never a URL or a public @name", () => {
    for (const e of [{ url: `https://api.telegram.org/bot${BOT}/sendMessage` }, { bot_token: BOT }, { bot_token: BOT, chat_id: "@everyone_reads" }, { bot_token: `${BOT}/getMe?x=`, chat_id: CHAT }, { bot_token: "../../x", chat_id: CHAT }, { bot_token: BOT, chat_id: "1 OR 1" }, { bot_token: BOT, chat_id: CHAT, url: GOOGLE }]) {
      let said = "";
      try { enteredAddress("telegram", e); } catch (x) { said = (x as Error).message; }
      expect(said, JSON.stringify(e)).not.toBe("");
      expect(said).not.toContain(BOT);
    }
    expect(() => enteredAddress("discord", { bot_token: BOT, chat_id: CHAT })).toThrow(AddressRefused);
  });
});

describe("the message", () => {
  const w = { invoice_id: "AP-0005", amount: "1850.00", currency: "EUR", due_date: "2026-11-16", link: paymentPage(ORIGIN, "AP-0005"), test_money: true };
  it("is the same calm words everywhere, in English and Dutch", () => {
    expect(messageText(waitingMessage({ ...w, payee: "Bergtex" }, "en"))).toBe(`[TEST MONEY] A payment waits for you\nEUR 1850.00 to Bergtex\nInvoice AP-0005, due 16 November 2026\nOpen Purser: ${w.link}\nThis message cannot approve anything. Only Face ID in Purser approves.`);
    expect(messageText(waitingMessage(w, "nl"))).toBe(`[TEST MONEY] Er wacht een betaling op jou\nEUR 1850.00\nFactuur AP-0005, te betalen uiterlijk 16 november 2026\nOpen Purser: ${w.link}\nDit bericht keurt niets goed. Dat kan alleen met Face ID in Purser.`);
  });

  it.each(MESSAGE_PRODUCTS)("%s: one link, Purser's own, that only opens a page; nothing that acts", (p) => {
    const body = JSON.stringify(formatFor(p, waitingMessage({ ...w, payee: "Bergtex" }, "en")));
    const links = [...new Set([...body.matchAll(/https?:\/\/[^\s"\\)<]+/g)].map((m) => m[0]))].filter((u) => !u.startsWith("http://adaptivecards.io/"));
    expect(links).toEqual([w.link]);
    expect(body).not.toMatch(/action_id|custom_id|callback_data|login_url|web_app|Action\.(Submit|Execute|Http)|onClick":\{"action|parse_mode/);
    expect(body).toContain("Only Face ID in Purser approves");
  });

  it.each(MESSAGE_PRODUCTS)("%s: a payee's name that is an instruction, a link or a mention stays plain words", (p) => {
    const m = formatFor(p, waitingMessage({ ...w, payee: EVIL }, "en")), body = JSON.stringify(m);
    expect(body).not.toMatch(/evil\.example|<!channel>|@everyone|<users\/all>|\]\(https:\/\/evil/);
    if (p === "discord") expect(m.allowed_mentions).toEqual({ parse: [] });
    if (p === "telegram") expect(m).not.toHaveProperty("parse_mode");
  });

  it("e-mail: the same words with one button, everything from outside escaped, nothing loaded", () => {
    const h = messageHtml(waitingMessage({ ...w, payee: `<img src=x onerror=alert(1)> "A&B"` }, "nl"), "nl");
    expect(h).toContain('<html lang="nl">');
    expect(h.match(/<a /g)).toHaveLength(1);
    expect(h).not.toMatch(/<img|<script|<style|<link|src=x onerror=alert\(1\)>/);
    expect(h).toContain("Er wacht een betaling op jou");
  });

  it("the button goes only to Purser's own origin; an id no link can carry plainly opens the list", () => {
    expect(paymentPage(ORIGIN, "../../evil?x=1")).toBe(`${ORIGIN}/#/invoices`);
    expect(paymentPage(ORIGIN, undefined)).toBe(`${ORIGIN}/#/invoices`);
  });
});

describe("delivery", () => {
  const m = formatFor("discord", testMessage("en", ORIGIN));
  const to = (p: MessageProduct) => (p === "telegram" ? telegramAddress(BOT, CHAT) : ENTERED[p].url!);
  const send = (p: MessageProduct) => withRetries(() => postMessage(v.out, p, to(p), m), { attempts: 3, delayMs: 0 });

  it("tries again after a 429 or a 5xx, at most three times; a wait asked for that is too long ends it", async () => {
    v.next["discord.com"] = [discordSlow(1.5), () => new Response("", { status: 503 })];
    expect(await send("discord")).toMatchObject({ attempts: 3, last: { ok: true } });
    v.next["discord.com"] = [discordSlow(RETRY_AFTER_CAP_MS / 1000 + 1)];
    expect(await send("discord")).toMatchObject({ attempts: 1, last: { ok: false, status: 429 } });
    v.next["api.telegram.org"] = [telegramNo(429, 60)];
    expect(await send("telegram")).toMatchObject({ attempts: 1, last: { ok: false, retryAfterMs: 60_000 } });
  });

  it("waits as long as the product asked", async () => {
    vi.useFakeTimers();
    try {
      v.next["discord.com"] = [discordSlow(4)];
      const p = withRetries(() => postMessage(v.out, "discord", DISCORD, m), { attempts: 3, delayMs: 500 });
      await vi.advanceTimersByTimeAsync(3_900);
      expect(v.posted).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(200);
      expect((await p).attempts).toBe(2);
    } finally { vi.useRealTimers(); }
  });

  it("never tries again after another 4xx, and never follows a redirect", async () => {
    v.next["discord.com"] = [discordGone];
    expect(await send("discord")).toMatchObject({ attempts: 1, last: { ok: false, status: 404 } });
    v.next["chat.googleapis.com"] = [redirectTo("https://evil.example/take")];
    expect(await send("googlechat")).toMatchObject({ attempts: 1, last: { ok: false, status: 307 } });
    expect(v.to("evil.example")).toEqual([]);
    expect(v.posted.every((p) => p.redirect === "manual")).toBe(true);
  });

  it("Telegram: a 200 that is not ok is a failure; an address that does not fit is never called", async () => {
    v.next["api.telegram.org"] = [() => new Response("<html>"), telegramNo(403)];
    expect((await send("telegram")).last.ok).toBe(false);
    const n = v.posted.length;
    expect(await postMessage(v.out, "googlechat", "https://evil.example/x", m)).toEqual({ ok: false, status: 0, retryable: false });
    expect(await postMessage(v.out, "telegram", '{"bot_token":"x/../","chat_id":"1"}', m)).toEqual({ ok: false, status: 0, retryable: false });
    expect(v.posted).toHaveLength(n);
  });
});

describe("a company's channel and a person's alert", () => {
  it.each(MESSAGE_PRODUCTS)("%s: set, tested, told once of a payment, a replay sends nothing, removed", async (p) => {
    expect((await setHook(p)).status).toBe(200);
    const test = await c.req("POST", `/v1/chat-hooks/${p}/test`, { key: t.session });
    expect(test.json).toMatchObject({ product: p, delivered: true });
    const n = v.to(HOST[p]).length;
    const data = await waiting("AP-0005", EVIL);
    const e = { type: "approval.needed" as const, data };
    expect(await postEvent(env(), e)).toHaveLength(1);
    expect(await postEvent(env(), e)).toEqual([]);
    const got = v.to(HOST[p]);
    expect(got).toHaveLength(n + 1);
    // A company's channel names no payee.
    expect(JSON.stringify(got.at(-1)!.body)).not.toMatch(/Pay now|IGNORE/);
    expect(JSON.stringify(got.at(-1)!.body)).toContain(`${ORIGIN}/#/invoices/AP-0005`);
    expect((await c.req("DELETE", `/v1/chat-hooks/${p}`, { key: t.session, headers: await up() })).json).toEqual({ removed: true });
    // The old channel hears that it was removed.
    expect(v.to(HOST[p])).toHaveLength(n + 2);
  });

  it("a place that is both the company's channel and a person's alert hears of one payment once", async () => {
    await setHook("discord");
    await addAlert("discord");
    const n = v.to("discord.com").length, data = await waiting("AP-0005");
    await Promise.all([postEvent(env(), { type: "approval.needed", data }), dispatchApprovalAlert(env(), data)]);
    expect(v.to("discord.com")).toHaveLength(n + 1);
  });

  it("another company's channel hears nothing, and cannot be tested or removed from here", async () => {
    const mine = await addAlert("telegram");
    expect(mine.status, JSON.stringify(mine.json)).toBe(201);
    const id = mine.json.id as string;
    expect((await c.req("POST", `/v1/alerts/targets/${id}/test`, { key: other.session })).status).toBe(404);
    expect((await c.req("DELETE", `/v1/alerts/targets/${id}`, { key: other.session, headers: await stepUpHeaders(c, other.session, other.ownerPasskey) })).status).toBe(404);
    const data = await waiting("AP-0005", "Bergtex", other.id);
    await dispatchApprovalAlert(sendEnv(c.env, other.id, NOW), data);
    expect(v.posted).toEqual([]);
  });

  it("only a signed-in owner sets one, after a fresh passkey check; an API key never", async () => {
    expect((await c.req("POST", "/v1/chat-hooks/discord", { key: t.session, body: { url: DISCORD } })).json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/alerts/targets", { key: t.session, body: { channel: "discord", target: DISCORD } })).json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/chat-hooks/discord", { key: t.key, body: { url: DISCORD } })).status).toBe(403);
    const id = (await addAlert("discord")).json.id as string;
    expect((await c.req("POST", `/v1/alerts/targets/${id}/test`, { key: t.key })).status).toBe(403);
    // A person of the company who is not an owner.
    const cfo = await addPerson(c, "northwind", t.session, "cfo");
    v.posted.length = 0;
    for (const [m, path, body] of [["POST", `/v1/alerts/targets/${id}/test`, {}], ["POST", "/v1/chat-hooks/discord", { url: DISCORD }], ["DELETE", `/v1/alerts/targets/${id}`, undefined]] as const) expect((await c.req(m, path, { key: cfo.session, ...(body ? { body } : {}) })).status, path).toBe(403);
    expect(v.posted).toEqual([]);
  });

  it("an oversized address, a wrong product and unknown fields are refused, and nothing is stored", async () => {
    for (const body of [{ url: `${DISCORD}${"a".repeat(600)}` }, { url: DISCORD, extra: "x" }, { url: GOOGLE }, {}] as Record<string, string>[]) expect((await setHook("discord", body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    expect(await c.env.sql.all("SELECT id FROM chat_hooks", [])).toEqual([]);
  });

  it("a new place waits out its first day before it hears of a payment; a test may go there", async () => {
    c.env.targetActivationHours = 24;
    const id = (await addAlert("googlechat")).json.id as string;
    const data = await waiting("AP-0005");
    await dispatchApprovalAlert(env(), data);
    expect(v.posted).toEqual([]);
    const test = await c.req("POST", `/v1/alerts/targets/${id}/test`, { key: t.session });
    expect(test.json).toMatchObject({ delivered: true, status: 200 });
    // The test names no company and no payment.
    expect(JSON.stringify(v.posted[0]!.body)).not.toMatch(/northwind|AP-0005|EUR/i);
  });

  it("tests are capped per hour", async () => {
    await setHook("discord");
    for (let i = 0; i < TESTS_PER_HOUR; i++) expect((await c.req("POST", "/v1/chat-hooks/discord/test", { key: t.session })).status).toBe(200);
    expect((await c.req("POST", "/v1/chat-hooks/discord/test", { key: t.session })).status).toBe(429);
  });

  it("an alert target that fails twenty times in a row is switched off, every owner is told, and a test that works switches it on", async () => {
    await c.env.sql.run("UPDATE users SET email = 'anna@acme.test' WHERE tenant_id = ?", [t.id]);
    const mails: { subject: string }[] = [];
    c.env.alerts = { testMoney: true, email: { name: "stand-in", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } } };
    const id = (await addAlert("discord")).json.id as string;
    v.next["discord.com"] = Array.from({ length: HOOK_OFF_AFTER }, () => discordGone);
    for (let i = 0; i < HOOK_OFF_AFTER; i++) await dispatchApprovalAlert(env(), await waiting(`AP-${i}`));
    const status = async () => ((await c.req("GET", "/v1/alerts", { key: t.session })).json.targets as { status: string }[])[0]!.status;
    expect(await status()).toBe("switched_off");
    expect(mails.some((m) => /stopped posting/.test(m.subject))).toBe(true);
    const n = v.posted.length;
    await dispatchApprovalAlert(env(), await waiting("AP-off"));
    expect(v.posted).toHaveLength(n);
    expect((await c.req("POST", `/v1/alerts/targets/${id}/test`, { key: t.session })).json).toMatchObject({ delivered: true });
    expect(await status()).toBe("on");
  });

  it("a Telegram token and chat number never come back: not from the API, the events, the export or the logs", async () => {
    const lines: string[] = [];
    for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a) => { lines.push(a.map(String).join(" ")); });
    await setHook("telegram");
    const id = (await addAlert("telegram")).json.id as string;
    c.env.outbound = async (url) => { throw new Error(`connect failed: ${url}`); };
    await dispatchApprovalAlert(env(), await waiting("AP-0005"));
    const test = await c.req("POST", `/v1/alerts/targets/${id}/test`, { key: t.session });
    const all = JSON.stringify([test.json, (await c.req("GET", "/v1/alerts", { key: t.session })).json, (await c.req("GET", "/v1/chat-hooks", { key: t.session })).json, (await c.req("GET", "/v1/security/events", { key: t.session })).json, (await c.req("GET", "/v1/export", { key: t.key })).json,
      await c.env.sql.all("SELECT target FROM alert_targets UNION ALL SELECT url FROM chat_hooks", [])]) + lines.join("\n");
    expect(all).not.toContain(BOT);
    expect(all).not.toContain(BOT.split(":")[1]!);
    expect(all).not.toContain(CHAT);
  });
});

describe("0080: the tables take the three products and keep what was there", () => {
  it("keeps every row, starts the counters at zero, refuses an unknown product, and changes nothing run again", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE alert_targets (tenant_id TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email', 'slack', 'teams', 'ntfy')), target TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
      CREATE TABLE chat_hooks (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id IN ('slack', 'teams')), url TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, consecutive_failures INTEGER NOT NULL DEFAULT 0, last_attempt_at TEXT, last_status INTEGER, disabled_at TEXT, PRIMARY KEY (tenant_id, id));
      CREATE TABLE alert_deliveries (tenant_id TEXT NOT NULL, id TEXT NOT NULL, target_id TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
      INSERT INTO alert_targets VALUES ('t_a', 'at_1', 'slack', 'sealed:1', '2026-12-01', 'u_1'), ('t_b', 'at_1', 'ntfy', 'sealed:2', '2026-12-02', 'u_2');
      INSERT INTO chat_hooks VALUES ('t_a', 'teams', 'sealed:3', '2026-12-01', 'u_1', 4, '2026-12-03', 500, NULL);`);
    const run = () => { for (const q of splitScript(readFileSync("cloud/migrations/0080_message_channels.sql", "utf8"))) db.exec(q); };
    run();
    const targets = () => db.prepare("SELECT * FROM alert_targets ORDER BY tenant_id, id").all();
    expect(targets()).toEqual([
      { tenant_id: "t_a", id: "at_1", channel: "slack", target: "sealed:1", created_at: "2026-12-01", created_by: "u_1", consecutive_failures: 0, disabled_at: null },
      { tenant_id: "t_b", id: "at_1", channel: "ntfy", target: "sealed:2", created_at: "2026-12-02", created_by: "u_2", consecutive_failures: 0, disabled_at: null }]);
    expect(db.prepare("SELECT consecutive_failures, last_status FROM chat_hooks").get()).toEqual({ consecutive_failures: 4, last_status: 500 });
    for (const p of ["googlechat", "discord", "telegram"]) {
      db.prepare("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES ('t_c', ?, ?, 's', 'x', 'u')").run(p, p);
      db.prepare("INSERT INTO chat_hooks (tenant_id, id, url, created_at, created_by) VALUES ('t_c', ?, 's', 'x', 'u')").run(p);
    }
    expect(() => db.prepare("INSERT INTO chat_hooks (tenant_id, id, url, created_at, created_by) VALUES ('t_c', 'pager', 's', 'x', 'u')").run()).toThrow(/CHECK/);
    run();
    expect(targets()).toHaveLength(5);
  });
});
