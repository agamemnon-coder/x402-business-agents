// Each stored pilot request by e-mail to the owner (15 Dec 2026, the owner: "someone fills in the form and it gets sent
// to my Outlook email"): Cloudflare's send_email binding PILOT_EMAIL, the owner's address in the secret PILOT_EMAIL_TO,
// and since 24 Dec 2026 only the reference and the link to /inbox (worker/src/pilotMail.ts). A fake binding only: no network, no real address.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { CONFIRM_TRIES, PilotDesk, pilotChannelReport, pilotNotifier } from "../worker/src/pilotDesk.js";
import { PILOT_CONFIRM_REPLY_TO, PILOT_CONFIRM_TEXT, pilotConfirm, pilotMail, type SendEmailBinding } from "../worker/src/pilotMail.js";
import { inboxPage } from "../src/ops/inboxPage.js";
import { PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH } from "../src/business/pilotRequest.js";
import type { Notice } from "../src/ops/uptime.js";

const BASE = "https://kit11.example.workers.dev";
const OWNER = "owner@outlook.example";
type Sent = Parameters<SendEmailBinding["send"]>[0];
const binding = (fail?: { code: string }) => {
  const sent: Sent[] = [];
  const b: SendEmailBinding = { send: async (m) => { if (fail) throw Object.assign(new Error(`internal detail ${OWNER}`), fail); sent.push(m); return { messageId: "m-1" }; } };
  return { b, sent };
};
const NOTICE: Notice = { id: "pilot:PX-1", key: "pilot", kind: "info", at: "2026-12-15T09:00:00.000Z", subject: "Purser pilot request PX-1", text: "Name: Ada" };
const noFetch = async () => { throw new Error("no network in tests"); };

describe("the pilot request by e-mail", () => {
  it("mails the owner the reference and the inbox link only: no file, no name, no address, also with a PDF", async () => {
    const { b, sent } = binding();
    const notify = pilotNotifier({ PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER }, noFetch)!;
    const desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", now: () => new Date("2026-12-15T09:00:00Z"), log: () => {}, notify });
    const res = await desk.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": "198.51.100.7" }, body: JSON.stringify({ name: "Ada Jansen", email: "ada@northwind.example", phone: "+31 6 1234 5678", residence: "Utrecht", comments: "Please call me", invoice: { name: "march.pdf", data: Buffer.from("%PDF-1.7\nx\n%%EOF").toString("base64") } }) }));
    expect(res.status).toBe(201);
    const { reference } = (await res.json()) as { reference: string };
    // The whole message as the binding gets it: no replyTo and no attachments field either.
    expect(sent).toEqual([{ to: OWNER, from: { email: "pilot@purseragent.com", name: "Purser pilot desk" }, subject: `New pilot request ${reference}`, text: `Reference: ${reference}\nRead it: https://purseragent.com/inbox` }]);
    // Answered from the inbox: its Reply opens the owner's mail program with the address.
    const page = inboxPage();
    expect(page).toContain('reply.href = "mailto:" + encodeURIComponent(String(r.email || ""))');
    expect(page).toContain('rw("reply")');
  });

  it("tells ntfy, Telegram, WhatsApp and Discord the reference and the link only, and the e-mail too", async () => {
    const { b, sent } = binding(), calls: string[] = [];
    const env = { PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER, PILOT_NTFY_URL: "https://ntfy.example/t", PILOT_TELEGRAM_BOT_TOKEN: `12345:${"a".repeat(35)}`, PILOT_TELEGRAM_CHAT_ID: "12345", PILOT_WHATSAPP_PHONE: "+31600000000", PILOT_WHATSAPP_APIKEY: "abcd1234", PILOT_DISCORD_WEBHOOK_URL: `https://discord.com/api/webhooks/98765432/${"b".repeat(30)}` };
    const notify = pilotNotifier(env, async (url, init) => { calls.push(decodeURIComponent(`${url} ${JSON.stringify(init)}`)); return new Response("{}", { status: 200 }); })!;
    const desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", log: () => {}, notify });
    const res = await desk.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": "198.51.100.9" }, body: JSON.stringify({ name: "Ada Jansen", email: "ada@northwind.example", phone: "+31 6 1234 5678", residence: "Utrecht", comments: "Please call me", invoice: { name: "march.pdf", data: Buffer.from("%PDF-1.7\nx\n%%EOF").toString("base64") } }) }));
    const { reference } = (await res.json()) as { reference: string };
    expect(calls).toHaveLength(4);
    for (const c of calls) { expect(c).toContain(reference); expect(c).toContain("https://purseragent.com/inbox"); expect(c).not.toMatch(/Ada|northwind|1234 ?5678|Utrecht|call me|march/i); }
    expect(JSON.stringify(sent)).toContain(reference); expect(JSON.stringify(sent)).not.toMatch(/Ada|northwind|1234 ?5678|Utrecht|call me|march/i);
  });

  it("line breaks never reach the subject", async () => {
    const { b, sent } = binding();
    await pilotMail({ PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER }, 1000).send!({ ...NOTICE, subject: "a\r\nBcc: all@x.example" });
    expect(sent.at(-1)!.subject).toBe("a Bcc: all@x.example");
  });

  it("is off without PILOT_EMAIL_TO, and names a bad address or a missing binding without a value", () => {
    const { b } = binding();
    expect(pilotMail({ PILOT_EMAIL: b }, 1000)).toEqual({ send: null, problems: [] });
    expect(pilotMail({ PILOT_EMAIL: b, PILOT_EMAIL_TO: "Max <x@y.example>" }, 1000).problems).toEqual(["PILOT_EMAIL_TO is not an e-mail address"]);
    expect(pilotMail({ PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER, PILOT_EMAIL_FROM: "x\ny@z.example" }, 1000).problems).toEqual(["PILOT_EMAIL_FROM is not an e-mail address"]);
    expect(pilotMail({ PILOT_EMAIL_TO: OWNER }, 1000).problems).toEqual(["the send_email binding PILOT_EMAIL is missing"]);
    const report = pilotChannelReport({ PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER });
    expect(report).toEqual({ channels: ["email"], problems: [] });
    expect(JSON.stringify(pilotChannelReport({ PILOT_EMAIL_TO: "bad address" }))).not.toContain("bad address");
    expect(pilotNotifier({ PILOT_EMAIL_TO: OWNER }, noFetch)).toBeNull();
  });

  it("reports a refused send by Cloudflare's code only, never its message, and the visitor is answered all the same", async () => {
    const { b } = binding({ code: "E_RECIPIENT_NOT_ALLOWED" });
    const d = await pilotMail({ PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER }, 1000).send!(NOTICE);
    expect(d).toEqual({ channel: "email", ok: false, status: 0, error: "E_RECIPIENT_NOT_ALLOWED" });
    const slow: SendEmailBinding = { send: () => new Promise(() => {}) };
    expect(await pilotMail({ PILOT_EMAIL: slow, PILOT_EMAIL_TO: OWNER }, 20).send!(NOTICE)).toEqual({ channel: "email", ok: false, status: 0, error: "timeout" });
    const lines: Record<string, unknown>[] = [];
    const desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", log: (l) => lines.push(l), notify: pilotNotifier({ PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER }, noFetch)! });
    const res = await desk.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": "198.51.100.8" }, body: JSON.stringify({ name: "Ada Jansen", email: "ada@northwind.example" }) }));
    expect(res.status).toBe(201);
    expect(lines.at(-1)).toMatchObject({ notified: false, deliveries: [{ channel: "email", error: "E_RECIPIENT_NOT_ALLOWED" }] });
    expect(JSON.stringify(lines)).not.toContain(OWNER);
    expect(JSON.stringify(lines)).not.toContain("ada@northwind.example");
  });

  it("is bound in the Worker's config by name only: the owner's address is a secret, never in the repository", () => {
    const cfg = readFileSync("worker/wrangler.jsonc", "utf8");
    expect(cfg).toMatch(/"send_email":\s*\[\{\s*"name":\s*"PILOT_EMAIL"\s*\}\]/);
    expect(cfg).not.toMatch(/destination_address|outlook|hotmail/i);
  });
});

describe("the confirmation to the visitor", () => {
  const post = (d: PilotDesk, body: Record<string, unknown>, ip: string) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": ip }, body: JSON.stringify(body) }));
  const mk = (b: SendEmailBinding, lines: Record<string, unknown>[] = []) => new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", now: () => new Date("2026-12-15T12:00:00Z"), log: (l) => lines.push(l), confirm: pilotConfirm({ PILOT_EMAIL: b }, 1000) });

  it("sends one fixed e-mail to the address given, with the reference and nothing the visitor typed", async () => {
    const { b, sent } = binding();
    const res = await post(mk(b), { name: "Eve <a href=https://evil.example>win</a>", email: "ada@northwind.example", comments: "Visit https://evil.example now" }, "198.51.100.71");
    expect(res.status).toBe(201);
    const ref = ((await res.json()) as { reference: string }).reference;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({ to: "ada@northwind.example", from: { email: "pilot@purseragent.com", name: "Purser" }, subject: `Your Purser pilot request ${ref}`, text: PILOT_CONFIRM_TEXT.split("{ref}").join(ref).split("{days}").join("3"), replyTo: PILOT_CONFIRM_REPLY_TO, html: expect.stringContaining(ref) as unknown, attachments: [expect.objectContaining({ type: "image/png", disposition: "inline", contentId: "purser-pilot-seal" })] });
    expect(JSON.stringify(sent[0])).not.toMatch(/Eve|evil|Visit/);
  });

  it("puts the name on the pass only when it was ticked and is a name", async () => {
    const { b, sent } = binding(), html = () => (sent.at(-1) as { html: string }).html;
    await post(mk(b), { name: "Ada Lovelace", email: "ada@northwind.example" }, "198.51.100.81"); expect(html()).not.toContain("Lovelace");
    await post(mk(b), { name: "Ada Lovelace", email: "ada@northwind.example", pass_name: true }, "198.51.100.82"); expect(html()).toContain("Ada Lovelace");
    await post(mk(b), { name: "Win now at evil.example", email: "ada@northwind.example", pass_name: true }, "198.51.100.83"); expect(html()).not.toContain("evil");
    expect(sent).toHaveLength(3);
  });

  it("lets the words go alone when the mail with its picture is refused, once, and never after a lost answer or a refused address", async () => {
    const tries = async (fail: unknown) => {
      const sent: Record<string, unknown>[] = [];
      const send = pilotConfirm({ PILOT_EMAIL: { send: async (m: Record<string, unknown>) => { sent.push(m); if ("html" in m) throw fail; return {}; } } }, 1000)!;
      return { sent, r: await send("ada@northwind.example", "PR-ABCDEFGHJK", 3, { name: "Ada", show: false }) };
    };
    for (const fail of [new TypeError("attachments"), Object.assign(new Error("x"), { code: "E_VALIDATION_ERROR" }), Object.assign(new Error("x"), { code: "E_CONTENT_TOO_LARGE" })]) {
      const { sent, r } = await tries(fail); expect(r.ok).toBe(true); expect(sent).toHaveLength(2); expect(sent[1]).not.toHaveProperty("html"); expect(sent[1]).not.toHaveProperty("attachments");
    }
    for (const fail of [new Error("lost"), Object.assign(new Error("x"), { code: "timeout" }), Object.assign(new Error("x"), { code: "E_RECIPIENT_SUPPRESSED" }), Object.assign(new Error("x"), { code: "E_RATE_LIMIT_EXCEEDED" })]) {
      const { sent, r } = await tries(fail); expect(r.ok).toBe(false); expect(sent).toHaveLength(1);
    }
  });

  it("sends none for a bot's honeypot, none for a repeat, and the visitor's answer stays Received when it fails", async () => {
    const { b, sent } = binding();
    const d = mk(b);
    expect((await post(d, { name: "Bot", email: "victim@northwind.example", website: "x" }, "198.51.100.72")).status).toBe(201);
    expect(sent).toHaveLength(0);
    const body = { name: "Ada", email: "ada@northwind.example", idempotency_key: "k".repeat(20) };
    await post(d, body, "198.51.100.73");
    await post(d, body, "198.51.100.74");
    expect(sent).toHaveLength(1);
    const lines: Record<string, unknown>[] = [];
    const failing = mk(binding({ code: "E_RECIPIENT_NOT_ALLOWED" }).b, lines);
    expect((await post(failing, { name: "Ada", email: "ada@northwind.example" }, "198.51.100.75")).status).toBe(201);
    expect(lines.find((l) => l.event === "pilot_request_confirmed")).toMatchObject({ sent: false, error: "E_RECIPIENT_NOT_ALLOWED" });
    expect(JSON.stringify(lines)).not.toContain("ada@northwind.example");
  });

  it("tells the person and the owner whether it went, and the owner sends it again to that address only, a few times", async () => {
    let fail = true; const sent: { to: string }[] = [], KEY = "k".repeat(40);
    const b = { send: async (m: { to: string }) => { if (fail) throw Object.assign(new Error("x"), { code: "E_RECIPIENT_NOT_ALLOWED" }); sent.push(m); return {}; } } as unknown as SendEmailBinding;
    const d = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", inboxKey: KEY, now: () => new Date("2026-12-15T12:00:00Z"), log: () => undefined, confirm: pilotConfirm({ PILOT_EMAIL: b }, 1000) });
    const own = (method: string, body?: object, key = KEY) => d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "cf-connecting-ip": "198.51.100.90" }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    const got = await (await post(d, { name: "Ada", email: "ada@northwind.example" }, "198.51.100.76")).json() as { reference: string; message: string; confirmation_sent: boolean };
    expect(got.confirmation_sent).toBe(false); expect(got.message).toContain("did not go out");
    const row = async () => ((await (await own("GET")).json()) as { requests: { confirmation?: { sent: boolean; error?: string } }[] }).requests[0]!.confirmation;
    expect(await row()).toMatchObject({ sent: false, error: "E_RECIPIENT_NOT_ALLOWED" });
    expect((await own("POST", { reference: got.reference, confirm: true }, "wrong")).status).toBe(401);
    expect((await own("POST", { reference: got.reference, confirm: true, to: "thief@example.com" })).status).toBe(400);
    expect((await own("POST", { reference: "PR-ZZZZZZZZZZ", confirm: true })).status).toBe(404);
    fail = false;
    const again = await own("POST", { reference: got.reference, confirm: true });
    expect(await again.json()).toMatchObject({ confirmation: { sent: true } }); expect(sent.map((m) => m.to)).toEqual(["ada@northwind.example"]); expect(await row()).toMatchObject({ sent: true });
    let last = 200; for (let i = 0; i < 6 && last === 200; i++) last = (await own("POST", { reference: got.reference, confirm: true })).status;
    expect(last).toBe(429); expect(sent.length).toBeLessThanOrEqual(CONFIRM_TRIES);
  });

  it("a bot in the hidden field gets the answer a stored request gets, word for word but its reference; a mail nobody answered for is not called unsent", async () => {
    const plain = (x: object) => JSON.stringify(x).replace(/PR-[A-Z0-9]{10}/g, "PR");
    const d = mk(binding().b), bot = await (await post(d, { name: "Bot", email: "v@northwind.example", website: "x" }, "198.51.100.77")).json() as object, real = await (await post(d, { name: "Ada", email: "ada@northwind.example" }, "198.51.100.78")).json() as object;
    expect(plain(bot)).toBe(plain(real));
    const slow = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", now: () => new Date("2026-12-15T12:00:00Z"), log: () => undefined, confirm: async () => ({ channel: "email", ok: false, status: 0, error: "timeout" }) });
    const r = await (await post(slow, { name: "Ada", email: "ada@northwind.example" }, "198.51.100.79")).json() as { confirmation_sent: unknown; message: string };
    expect(r.confirmation_sent).toBeNull(); expect(r.message).toContain("could not see in time"); expect(r.message).not.toContain("did not go out");
  });

  it("refuses an address or reference of the wrong shape, and is off without the binding", async () => {
    const { b, sent } = binding();
    const send = pilotConfirm({ PILOT_EMAIL: b }, 1000)!;
    expect((await send("a@b.example\r\nBcc: x@y.example", "PR-ABCDEFGHJK", 3)).ok).toBe(false);
    expect((await send("ada@northwind.example", "PR-<script>", 3)).ok).toBe(false);
    expect(sent).toHaveLength(0);
    expect(pilotConfirm({}, 1000)).toBeNull();
  });
});

describe("the register of third parties", () => {
  it("says what the notice to the owner carries: a reference and a link, not the request", () => {
    for (const f of ["third-parties.json", "third-parties.md", "dora-register-of-information.md"]) {
      const text = readFileSync(`docs/compliance/${f}`, "utf8");
      expect(text, f).not.toMatch(/E-mails Purser's owner each stored pilot request/);
      expect(text, f).toMatch(/that a pilot request came in: its reference and a link, nothing of the person/);
    }
  });
});
