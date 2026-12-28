// The owner's own inbox for pilot requests (14 Dec 2026, the owner: "build our own platform to receive these requests on
// the website ... or connect WhatsApp"): /inbox reads GET /api/pilot-requests with the inbox key (PILOT_INBOX_KEY), and
// each stored request can also go to Telegram or WhatsApp. Fakes only: no network.
import { CSV_QUOTED_JS } from "../src/lib/csv.js";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { INBOX_KEY_MIN, PilotDesk, TEST_MAX, pilotChannelReport, pilotMessengers, pilotNotifier, type PilotNotifier } from "../worker/src/pilotDesk.js";
import { PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_TEST_NOTICE_PATH } from "../src/business/pilotRequest.js";
import { noticeRequest, type Notice } from "../src/ops/uptime.js";
import { inboxPage, INBOX_PATH, REQUEST_WORDS } from "../src/ops/inboxPage.js";
import { INBOX_CSP, INBOX_PAGE } from "../src/servers/dashboard.js";
import { GROWTH_JS } from "../src/ops/inboxGrowth.js";

const BASE = "https://kit11.example.workers.dev";
const TOKEN = "relay-token-for-tests";
const INBOX = "i".repeat(INBOX_KEY_MIN) + "nbox-key";
const GOOD = { name: "Ada Jansen", email: "ada@northwind.example" };
const desk = (inboxKey?: string, more: { notify?: PilotNotifier; log?: (l: Record<string, unknown>) => void } = {}) => new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: TOKEN, ...(inboxKey !== undefined ? { inboxKey } : {}), now: () => new Date("2026-12-14T09:00:00Z"), log: () => {}, ...more });
let n = 0;
const post = (d: PilotDesk) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": `198.51.100.${++n}` }, body: JSON.stringify(GOOD) }));
const read = (d: PilotDesk, key: string, ip = "192.0.2.10") => d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { "cf-connecting-ip": ip, authorization: `Bearer ${key}` } }));
const mark = (d: PilotDesk, key: string, body: unknown, ip = "192.0.2.11", type = "application/json") => d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { method: "POST", headers: { "cf-connecting-ip": ip, authorization: `Bearer ${key}`, "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const testNotice = (d: PilotDesk, key: string, ip = "192.0.2.12") => d.fetch(new Request(`${BASE}${PILOT_TEST_NOTICE_PATH}`, { method: "POST", headers: { "cf-connecting-ip": ip, authorization: `Bearer ${key}` } }));
type Listed = { requests: { reference: string; email: string; status: string; status_at?: string }[]; counts: Record<string, number>; channels: string[] };
const NOTICE: Notice = { id: "pilot:PX-1", key: "pilot", kind: "info", at: "2026-12-14T09:00:00.000Z", subject: "New pilot request PX-1", text: "Ada Jansen <ada@northwind.example>" };

describe("the owner's inbox key", () => {
  it("opens the requests; the relay token no longer does once there is one, and does without", async () => {
    const d = desk(INBOX);
    await post(d);
    const r = await read(d, INBOX);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { requests: { email: string }[] }).requests.map((x) => x.email)).toEqual([GOOD.email]);
    expect((await read(d, TOKEN)).status).toBe(401);
    expect((await read(desk(), TOKEN)).status).toBe(200);
  });

  it("refuses a wrong key, no key, and an inbox key shorter than the minimum (it opens nothing)", async () => {
    const d = desk(INBOX);
    await post(d);
    expect((await read(d, INBOX + "x")).status).toBe(401);
    expect((await read(d, "")).status).toBe(401);
    const short = "s".repeat(INBOX_KEY_MIN - 1);
    expect((await read(desk(short), short)).status).toBe(401);
    // Unset: only the relay token reads.
    expect((await read(desk(), INBOX)).status).toBe(401);
  });

  it("ignores whitespace around the stored key (a secret piped from PowerShell ends in \\r\\n), never inside it", async () => {
    const d = desk(`${INBOX}\r\n`);
    await post(d);
    expect((await read(d, INBOX)).status).toBe(200);
    // Only around it: the same key with a space inside does not open (a header's own ends are trimmed by HTTP anyway).
    expect((await read(d, `${INBOX.slice(0, 10)} ${INBOX.slice(10)}`, "192.0.2.20")).status).toBe(401);
    // Padding does not make a short key long enough.
    const short = "s".repeat(INBOX_KEY_MIN - 1);
    expect((await read(desk(`  ${short}  \n`), short, "192.0.2.21")).status).toBe(401);
  });
});

describe("Telegram and WhatsApp for each stored request", () => {
  it("reads both from their secrets, and names what is malformed without its value", () => {
    const env = { PILOT_TELEGRAM_BOT_TOKEN: "123456789:" + "A".repeat(35), PILOT_TELEGRAM_CHAT_ID: "987654321", PILOT_WHATSAPP_PHONE: "+31 6 1234 5678", PILOT_WHATSAPP_APIKEY: "123456" };
    const { list, problems } = pilotMessengers(env);
    expect(problems).toEqual([]);
    expect(list.map((c) => c.kind)).toEqual(["telegram", "whatsapp"]);
    expect(list[1]!.url).toBe("https://api.callmebot.com/whatsapp.php?phone=%2B31612345678");
    const bad = pilotMessengers({ PILOT_TELEGRAM_BOT_TOKEN: "nope", PILOT_TELEGRAM_CHAT_ID: "1", PILOT_WHATSAPP_PHONE: "12", PILOT_WHATSAPP_APIKEY: "k" });
    expect(bad.list).toEqual([]);
    expect(bad.problems).toEqual(["PILOT_TELEGRAM_BOT_TOKEN is not a bot token", "PILOT_WHATSAPP_PHONE is not a phone number"]);
    expect(bad.problems.join(" ")).not.toMatch(/nope|\b12\b/);
    // Only half set: nothing is sent there.
    expect(pilotMessengers({ PILOT_TELEGRAM_BOT_TOKEN: "123456789:" + "A".repeat(35) }).list).toEqual([]);
    // With a messenger alone, the owner is told.
    expect(pilotNotifier(env, async () => new Response("ok"))).not.toBeNull();
    expect(pilotNotifier({}, async () => new Response("ok"))).toBeNull();
  });

  it("sends Telegram the chat id and the words, and WhatsApp the words and its key in the query", () => {
    const { list } = pilotMessengers({ PILOT_TELEGRAM_BOT_TOKEN: "123456789:" + "A".repeat(35), PILOT_TELEGRAM_CHAT_ID: "987654321", PILOT_WHATSAPP_PHONE: "+31612345678", PILOT_WHATSAPP_APIKEY: "123456" });
    const tg = noticeRequest(NOTICE, list[0]!);
    expect(tg.url).toBe(`https://api.telegram.org/bot123456789:${"A".repeat(35)}/sendMessage`);
    expect(tg.init.method).toBe("POST");
    expect(JSON.parse(String(tg.init.body))).toEqual({ chat_id: "987654321", text: `${NOTICE.subject}\n${NOTICE.text}`, disable_web_page_preview: true });
    const wa = noticeRequest(NOTICE, list[1]!);
    expect(wa.init.method).toBe("GET");
    const u = new URL(wa.url);
    expect([u.origin + u.pathname, u.searchParams.get("phone"), u.searchParams.get("apikey"), u.searchParams.get("text")]).toEqual(["https://api.callmebot.com/whatsapp.php", "+31612345678", "123456", `*${NOTICE.subject}*\n${NOTICE.text}`]);
  });
});

describe("/inbox", () => {
  it("shows the people before the counts, the notices and the tools (23 Dec 2026)", () => {
    const at = ["ib-search", "ib-list", "ib-n-new", "ib-test", "ib-csv"].map((id) => INBOX_PAGE.indexOf(`id="${id}"`));
    expect(at.every((n) => n > 0)).toBe(true);
    expect(at).toEqual([...at].sort((x, y) => x - y));
  });

  it("says as whom you are signed in and what is missing when Cloudflare let you in and the inbox did not (23 Dec 2026)", () => {
    expect(INBOX_PAGE).toContain('api("/cdn-cgi/access/get-identity")');
    expect(INBOX_PAGE).toMatch(/keyIn\.focus\(\); door\(\); return;/);
    expect(INBOX_PAGE).toContain("Put that address on PILOT_OWNER_EMAILS");
    expect(INBOX_PAGE).toContain("Zet dat adres in PILOT_OWNER_EMAILS");
  });

  it("never paints a main button in the card's colour: Open and Reply were dark on dark, white on white (23 Dec 2026)", () => {
    const plain = [...inboxPage().matchAll(/([^{}]*\.btn:not\([^{}]*)\{[^{}]*background:/g)].map((m) => m[1]!);
    expect(plain.length).toBeGreaterThan(0);
    for (const selector of plain) expect(selector).toMatch(/\.btn:not\([^)]*\.primary[^)]*\)/);
  });

  it("is not indexed, reads only this origin, and builds every row with the DOM", () => {
    expect(INBOX_PATH).toBe("/inbox");
    expect(INBOX_PAGE).toBe(inboxPage());
    expect(INBOX_PAGE).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(INBOX_CSP).toContain("connect-src 'self'");
    expect(INBOX_CSP).toContain("default-src 'none'");
    expect(INBOX_PAGE).toContain('api("/api/pilot-requests")');
    expect(INBOX_PAGE).toContain('api("/api/pilot-requests/test", { method: "POST" })');
    expect(INBOX_PAGE).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(|new Function/);
    // The key is a password field, kept in this tab only: sessionStorage, never localStorage (which keeps only the time
    // of the last look, the alerts switch and the language).
    expect(INBOX_PAGE).toContain('type="password" id="ib-key"');
    expect(INBOX_PAGE).toContain("sessionStorage.setItem(KEY, key)");
    expect(INBOX_PAGE).not.toMatch(/localStorage\.setItem\(KEY/);
    expect([...INBOX_PAGE.matchAll(/localStorage\.setItem\((\w+)/g)].map((m) => m[1])).toEqual(expect.arrayContaining(["SEEN", "ALERTS"]));
    expect(new Set([...INBOX_PAGE.matchAll(/localStorage\.setItem\((\w+)/g)].map((m) => m[1]))).toEqual(new Set(["SEEN", "ALERTS", "LANG"]));
  });

  it("has the Growth tab: buttons to copy and to say it was sent, never one that sends, and Copy only on a draft the Worker calls ready", () => {
    expect(INBOX_PAGE).toContain('"/api/growth"');
    expect(GROWTH_JS).toContain('s.seal_key_missing ? "Set PILOT_SEAL_KEY first. Leads are stored only sealed."');
    expect(INBOX_PAGE).toContain("I sent this");
    expect(INBOX_PAGE).toMatch(/copy = d\.ready \? gwB\("Copy"/);
    const buttons = [...INBOX_PAGE.matchAll(/gwB\("([^"]+)"/g)].map((m) => m[1]!);
    expect(buttons.length).toBeGreaterThan(10);
    expect(buttons.filter((b) => /^(send|post|e-?mail|publish)\b/i.test(b))).toEqual([]);
    expect(GROWTH_JS).not.toMatch(/mailto:|linkedin\.com/i);
  });

  it("has the owner's tools: status tabs, search, CSV with the formula guard, the test notice and desktop alerts", () => {
    for (const id of ["ib-t-inbox", "ib-t-done", "ib-t-spam", "ib-t-all", "ib-search", "ib-csv", "ib-test", "ib-alerts", "ib-seen", "ib-lock", "ib-refresh"]) expect(INBOX_PAGE).toContain(`id="${id}"`);
    // Each cell goes through the one guard every export uses (test/csv-cells.test.ts).
    expect(INBOX_PAGE).toContain(CSV_QUOTED_JS);
    expect(INBOX_PAGE).toContain("r.received_at].map(csvQuoted)");
    expect(INBOX_PAGE).toContain("Notification.requestPermission()");
    // It looks again only while the tab is visible.
    expect(INBOX_PAGE).toContain('document.visibilityState === "visible"');
  });
});

describe("the owner's status for each request", () => {
  it("is new until marked; replied, done and spam stick, with the counts; reopen sets it back", async () => {
    const d = desk(INBOX);
    await post(d);
    const first = (await (await read(d, INBOX)).json()) as Listed;
    const ref = first.requests[0]!.reference;
    expect(first.requests[0]!.status).toBe("new");
    expect(first.counts).toEqual({ new: 1, replied: 0, done: 0, spam: 0 });
    for (const status of ["replied", "done", "spam", "new"] as const) {
      const r = await mark(d, INBOX, { reference: ref, status });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ reference: ref, status, status_at: "2026-12-14T09:00:00.000Z" });
      const listed = (await (await read(d, INBOX)).json()) as Listed;
      expect([listed.requests[0]!.status, listed.counts[status]]).toEqual([status, 1]);
    }
    // The relay token marks too.
    expect((await mark(d, INBOX, { reference: ref, status: "done" })).status).toBe(200);
  });

  it("refuses a wrong key (and counts it), a status it does not know, another field, a reference not stored and a body that is not JSON", async () => {
    const d = desk(INBOX);
    await post(d);
    const ref = ((await (await read(d, INBOX)).json()) as Listed).requests[0]!.reference;
    expect((await mark(d, INBOX + "x", { reference: ref, status: "done" })).status).toBe(401);
    expect((await mark(d, "", { reference: ref, status: "done" })).status).toBe(401);
    expect((await mark(d, INBOX, { reference: ref, status: "paid" })).status).toBe(400);
    expect((await mark(d, INBOX, { reference: ref, status: "done", email: "x@y.example" })).status).toBe(400);
    expect((await mark(d, INBOX, { reference: "PR-NOTSTORED", status: "done" })).status).toBe(404);
    expect((await mark(d, INBOX, { reference: "<script>", status: "done" })).status).toBe(400);
    expect((await mark(d, INBOX, "{", "192.0.2.11")).status).toBe(400);
    expect((await mark(d, INBOX, { reference: ref, status: "done" }, "192.0.2.11", "text/plain")).status).toBe(415);
    // Nothing above changed it.
    expect(((await (await read(d, INBOX)).json()) as Listed).requests[0]!.status).toBe("new");
  });

  it("logs the reference and the status only, never the person", async () => {
    const lines: Record<string, unknown>[] = [];
    const d = desk(INBOX, { log: (l) => lines.push(l) });
    await post(d);
    const ref = ((await (await read(d, INBOX)).json()) as Listed).requests[0]!.reference;
    await mark(d, INBOX, { reference: ref, status: "replied" });
    const line = lines.find((l) => l.event === "pilot_request_status")!;
    expect(line).toEqual({ level: "info", event: "pilot_request_status", reference: ref, status: "replied" });
    expect(JSON.stringify(lines)).not.toContain(GOOD.email);
  });
});

describe("the test notice from /inbox", () => {
  it("sends one notice with no person's data to every channel, and says what each answered", async () => {
    const sent: Notice[] = [];
    const d = desk(INBOX, { notify: async (n) => { sent.push(n); return [{ channel: "telegram", ok: true, status: 200, error: null }, { channel: "whatsapp", ok: false, status: 0, error: "no answer within 10 s" }]; } });
    await post(d);
    sent.length = 0;
    const r = await testNotice(d, INBOX);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ sent: true, deliveries: [{ channel: "telegram", ok: true }, { channel: "whatsapp", ok: false, error: "no answer within 10 s" }] });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("Purser pilot inbox: test notice");
    expect(JSON.stringify(sent)).not.toMatch(/Ada|northwind/);
  });

  it("is refused without the owner's key, says so when no channel is set, and stops after TEST_MAX in the window", async () => {
    let calls = 0;
    const d = desk(INBOX, { notify: async () => { calls++; return [{ channel: "ntfy", ok: true, status: 200, error: null }]; } });
    expect((await testNotice(d, "wrong")).status).toBe(401);
    expect(calls).toBe(0);
    for (let i = 0; i < TEST_MAX; i++) expect((await testNotice(d, INBOX)).status).toBe(200);
    expect((await testNotice(d, INBOX)).status).toBe(429);
    expect(calls).toBe(TEST_MAX);
    const none = await testNotice(desk(INBOX), INBOX);
    expect(await none.json()).toMatchObject({ sent: false, deliveries: [], reason: "no channel set" });
    // GET is not a test notice.
    expect((await desk(INBOX).fetch(new Request(`${BASE}${PILOT_TEST_NOTICE_PATH}`, { headers: { authorization: `Bearer ${INBOX}` } }))).status).toBe(405);
  });
});

describe("Discord for each stored request", () => {
  const HOOK = `https://discord.com/api/webhooks/123456789012345678/${"a".repeat(68)}`;
  it("takes a Discord webhook URL only, names any other without its value, and posts the words with no mentions", () => {
    expect(pilotMessengers({ PILOT_DISCORD_WEBHOOK_URL: HOOK }).list).toEqual([{ kind: "discord", url: HOOK, token: null }]);
    for (const bad of ["https://evil.example/api/webhooks/1234567/" + "a".repeat(40), "http://discord.com/api/webhooks/123456789/" + "a".repeat(40), HOOK + "?wait=true", "https://discord.com.evil.example/api/webhooks/123456789/" + "a".repeat(40), "https://discordapp.com/api/webhooks/123456789/" + "a".repeat(40)]) {
      const r = pilotMessengers({ PILOT_DISCORD_WEBHOOK_URL: bad });
      expect(r.list).toEqual([]);
      expect(r.problems).toEqual(["PILOT_DISCORD_WEBHOOK_URL is not a Discord webhook URL"]);
    }
    const req = noticeRequest(NOTICE, { kind: "discord", url: HOOK, token: null });
    expect(req.url).toBe(HOOK);
    expect(JSON.parse(String(req.init.body))).toEqual({ content: `**${NOTICE.subject}**\n${NOTICE.text}`, allowed_mentions: { parse: [] } });
  });

  it("is listed with the other channels for /inbox, by name only", () => {
    const report = pilotChannelReport({ PILOT_DISCORD_WEBHOOK_URL: HOOK, PILOT_TELEGRAM_BOT_TOKEN: "nope", PILOT_TELEGRAM_CHAT_ID: "1" });
    expect(report).toEqual({ channels: ["discord"], problems: ["PILOT_TELEGRAM_BOT_TOKEN is not a bot token"] });
    expect(pilotChannelReport({})).toEqual({ channels: [], problems: [] });
    expect(JSON.stringify(report)).not.toContain("a".repeat(68));
  });
});

describe("the inbox in the portal's look, in English and Dutch (23 Dec 2026)", () => {
  const page = inboxPage();
  it("has every fixed word of the requests in both languages, and the page knows each one it asks for", () => {
    for (const [k, pair] of Object.entries(REQUEST_WORDS)) {
      expect(pair, k).toHaveLength(2);
      for (const t of pair) expect(t.trim(), k).not.toBe("");
      const names = (t: string) => (t.match(/\{\w+\}/g) ?? []).sort();
      expect(names(pair[1]), k).toEqual(names(pair[0]));
    }
    const asked = [...page.matchAll(/data-w="(\w+)"/g), ...page.matchAll(/\brw\("(\w+)"[,)]/g)].map((m) => m[1]!);
    expect(asked.length).toBeGreaterThan(30);
    for (const k of asked) expect(Object.keys(REQUEST_WORDS), k).toContain(k);
  });
  it("gives each part of the menu an icon, a word and a count, and keeps the count apart from the word", () => {
    for (const id of ["today", "req", "co", "growth"]) expect(page).toMatch(new RegExp(`<button type="button" id="ib-d-${id}" aria-pressed="(?:true|false)"><svg[\\s\\S]*?</svg><span class="ib-w">[^<]+</span><span class="ib-n" id="ib-c-${id}" hidden></span></button>`));
    expect(page).toContain('.querySelector(".ib-w").textContent');
  });
  it("carries none of the old blues and no pills of its own", () => {
    const own = page.slice(page.indexOf("/* 23 Dec 2026 (the owner: \"upgrade it to our theme\")"), page.indexOf("</style>", page.indexOf("upgrade it to our theme")));
    expect(own.length).toBeGreaterThan(5000);
    expect(own).not.toMatch(/#6ea0ff|#8ea2ff|#1f3fd6|#a8c6ff|gradient\(|999px/i);
  });
});
