// The owner's own inbox for pilot requests (14 Dec 2026, the owner: "build our own platform to receive these requests on
// the website ... or connect WhatsApp"): /inbox reads GET /api/pilot-requests with the inbox key (PILOT_INBOX_KEY), and
// each stored request can also go to Telegram or WhatsApp. Fakes only: no network.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { INBOX_KEY_MIN, PilotDesk, pilotMessengers, pilotNotifier } from "../worker/src/pilotDesk.js";
import { PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH } from "../src/business/pilotRequest.js";
import { noticeRequest, type Notice } from "../src/ops/uptime.js";
import { inboxPage, INBOX_PATH } from "../src/ops/inboxPage.js";
import { INBOX_CSP, INBOX_PAGE } from "../src/servers/dashboard.js";

const BASE = "https://kit11.example.workers.dev";
const TOKEN = "relay-token-for-tests";
const INBOX = "i".repeat(INBOX_KEY_MIN) + "nbox-key";
const GOOD = { name: "Ada Jansen", email: "ada@northwind.example" };
const desk = (inboxKey?: string) => new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: TOKEN, ...(inboxKey !== undefined ? { inboxKey } : {}), now: () => new Date("2026-12-14T09:00:00Z") });
let n = 0;
const post = (d: PilotDesk) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": `198.51.100.${++n}` }, body: JSON.stringify(GOOD) }));
const read = (d: PilotDesk, key: string, ip = "192.0.2.10") => d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { "cf-connecting-ip": ip, authorization: `Bearer ${key}` } }));
const NOTICE: Notice = { id: "pilot:PX-1", key: "pilot", kind: "info", at: "2026-12-14T09:00:00.000Z", subject: "New pilot request PX-1", text: "Ada Jansen <ada@northwind.example>" };

describe("the owner's inbox key", () => {
  it("opens the requests, as the relay token does", async () => {
    const d = desk(INBOX);
    await post(d);
    const r = await read(d, INBOX);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { requests: { email: string }[] }).requests.map((x) => x.email)).toEqual([GOOD.email]);
    expect((await read(d, TOKEN)).status).toBe(200);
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
  it("is not indexed, reads only this origin, and builds every row with the DOM", () => {
    expect(INBOX_PATH).toBe("/inbox");
    expect(INBOX_PAGE).toBe(inboxPage());
    expect(INBOX_PAGE).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(INBOX_CSP).toContain("connect-src 'self'");
    expect(INBOX_CSP).toContain("default-src 'none'");
    expect(INBOX_PAGE).toContain('fetch("/api/pilot-requests"');
    expect(INBOX_PAGE).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write|localStorage/);
    // The key is a password field, kept in this tab only.
    expect(INBOX_PAGE).toContain('type="password" id="ib-key"');
    expect(INBOX_PAGE).toContain("sessionStorage");
  });
});
