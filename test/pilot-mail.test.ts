// Each stored pilot request by e-mail to the owner (15 Dec 2026, the owner: "someone fills in the form and it gets sent
// to my Outlook email"): Cloudflare's send_email binding PILOT_EMAIL, the owner's address in the secret PILOT_EMAIL_TO,
// and since 24 Dec 2026 only the reference and the link to /inbox (worker/src/pilotMail.ts). A fake binding only: no network, no real address.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { CONFIRM_TRIES, PilotDesk, pilotChannelReport, pilotNotifier } from "../worker/src/pilotDesk.js";
import { PILOT_AGAIN_TEXT, PILOT_CONFIRM_ASK, PILOT_CONFIRM_REPLY_TO, PILOT_CONFIRM_TEXT, pilotConfirm, pilotMail, type SendEmailBinding } from "../worker/src/pilotMail.js";
import { inboxPage } from "../src/ops/inboxPage.js";
import { PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH } from "../src/business/pilotRequest.js";
import { mailDomainCheck } from "../worker/src/mailDomain.js";
import { makeChallenge, POW_MIN_BITS, powKey, solvePow } from "../worker/src/pilotPow.js";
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
/** The one link in a mail that confirms the address. */
const linkIn = (m: { text: string }): string => /https:\/\/purseragent\.com\/api\/pilot-confirm\?r=PR-[A-Z0-9]{10}&t=[0-9a-f]{64}/.exec(m.text)![0];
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
    expect(sent).toEqual([{ to: OWNER, from: { email: "pilot@purseragent.com", name: "Purser pilot desk" }, subject: `New pilot request ${reference}`, text: `Reference: ${reference}\nRead it: https://app.purseragent.com/#/platform?tab=asks` }]);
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
    for (const c of calls) { expect(c).toContain(reference); expect(c).toContain("https://app.purseragent.com/#/platform?tab=asks"); expect(c).not.toMatch(/Ada|northwind|1234 ?5678|Utrecht|call me|march/i); }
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
    expect(sent[0]).toEqual({ to: "ada@northwind.example", from: { email: "pilot@purseragent.com", name: "Purser" }, subject: `Your Purser pilot request ${ref}`, text: PILOT_CONFIRM_ASK.split("{ref}").join(ref).split("{days}").join("3").split("{keep}").join("14").replace("{link}", linkIn(sent[0]!)), replyTo: PILOT_CONFIRM_REPLY_TO, html: expect.stringContaining(ref) as unknown, attachments: [expect.objectContaining({ type: "image/png", disposition: "inline", contentId: "purser-pilot-seal" })] });
    expect(JSON.stringify(sent[0])).not.toMatch(/Eve|evil|Visit/);
  });

  it("asks for no press where there is nothing to confirm, and mails no link that is not the site's own", async () => {
    const { b, sent } = binding(), send = pilotConfirm({ PILOT_EMAIL: b }, 1000)!;
    await send("ada@northwind.example", "PR-ABCDEFGHJK", 3); expect(sent[0]!.text).toBe(PILOT_CONFIRM_TEXT.split("{ref}").join("PR-ABCDEFGHJK").split("{days}").join("3"));
    for (const link of ["https://evil.example/x", "https://purseragent.com.evil.example/x", "javascript:alert(1)", "https://purseragent.com/x\nBcc: a"]) expect((await send("ada@northwind.example", "PR-ABCDEFGHJK", 3, undefined, { link })).ok, link).toBe(false);
    expect(sent).toHaveLength(1);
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

  it("sends none for a repeat, and the visitor's answer stays Received when it fails", async () => {
    const { b, sent } = binding();
    const d = mk(b);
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

  // 28 Dec 2026 (the owner: "emails should be real and if used then its used already, else someone can spam us").
  describe("an address counts once its owner pressed the button", () => {
    const world = (o: Partial<ConstructorParameters<typeof PilotDesk>[1]> = {}) => {
      const { b, sent } = binding(), clock = { now: new Date("2026-12-15T12:00:00Z") }, notes: Record<string, unknown>[] = [];
      const d = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", now: () => clock.now, log: (l) => notes.push(l), notify: pilotNotifier({ PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER }, noFetch)!, confirm: pilotConfirm({ PILOT_EMAIL: b }, 1000)!, ...o });
      const rows = async () => ((await (await d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { authorization: "Bearer t" } }))).json()) as { requests: { reference: string; email: string; name: string; comments?: string; unconfirmed?: boolean }[] }).requests;
      const at = (q: string, method = "GET") => d.fetch(new Request(`${BASE}/api/pilot-confirm${method === "GET" ? q : ""}`, method === "GET" ? {} : { method, headers: { "content-type": "application/x-www-form-urlencoded" }, body: q.slice(1) }));
      return { d, sent, clock, notes, rows, at, told: () => sent.filter((m) => m.to === OWNER).length, ada: (x: object = {}, ip = "198.51.100.90") => post(d, { name: "Ada Jansen", email: "ada@northwind.example", ...x }, ip) };
    };
    it("nobody is told and it is not counted as new until then; opening the link alone, as a mail scanner does, confirms nothing", async () => {
      const w = world(), said = await (await w.ada()).json() as { confirm_address: boolean; message: string };
      expect(said.confirm_address).toBe(true); expect(said.message).toContain("Press it to confirm"); expect(w.told()).toBe(0); expect(await w.rows()).toMatchObject([{ unconfirmed: true }]);
      const q = new URL(linkIn(w.sent[0]!)).search, page = await w.at(q), html = await page.text();
      expect(page.status).toBe(200); expect(html).toContain('<form method="post" action="/api/pilot-confirm">'); expect(html).not.toMatch(/<script|northwind/); expect(html).toContain("Name: Ada Jansen"); expect(page.headers.get("content-security-policy")).toContain("form-action 'self'"); expect(page.headers.get("referrer-policy")).toBe("no-referrer");
      expect(w.told()).toBe(0); expect((await w.rows())[0]!.unconfirmed).toBe(true);
      expect(await (await w.at(q, "POST")).text()).toContain("Confirmed"); expect(w.told()).toBe(1); expect((await w.rows())[0]).not.toHaveProperty("unconfirmed");
      expect(await (await w.at(q, "POST")).text()).toContain("Confirmed"); expect(w.told(), "told once").toBe(1);
    });
    it("a made-up link, one of another request, and one with another address in it open nothing; and not for ever from one address", async () => {
      const w = world(); await w.ada(); await post(w.d, { name: "Bo", email: "bo@bakery.example" }, "198.51.100.91");
      const [a, b] = w.sent.map((m) => new URL(linkIn(m)).searchParams), bad = [`?r=${a!.get("r")}&t=${b!.get("t")}`, `?r=${a!.get("r")}&t=${"0".repeat(64)}`, `?r=PR-ABCDEFGHJK&t=${a!.get("t")}`, "?r=&t=", `?r=${a!.get("r")}`];
      for (const q of bad) for (const m of ["GET", "POST"]) expect((await w.at(q, m)).status, `${m} ${q}`).toBe(404);
      expect(w.told()).toBe(0); expect((await w.rows()).every((r) => r.unconfirmed)).toBe(true);
      let last = 0; for (let i = 0; i < 40; i++) last = (await w.at(bad[1]!, "POST")).status; expect(last).toBe(429);
    });
    // What the page says about an address, whoever typed it: the same for one that asked before, for one that got its mails of
    // today, for the owner's own and for a new one. Only the mailbox knows the difference.
    const shape = async (r: Response) => { const b = await r.json() as Record<string, unknown>; return [r.status, JSON.stringify(b).replaceAll(String(b.reference), "REF")]; };
    it("one request for each address: the second is not stored, its owner gets a mail that says so, and the answer tells a stranger nothing", async () => {
      const w = world(), one = await w.ada(), first = await one.clone().json() as { reference: string }, said1 = await shape(one); await w.at(new URL(linkIn(w.sent[0]!)).search, "POST"); w.clock.now = new Date(w.clock.now.getTime() + 11 * 60_000);
      const again = await w.ada({ name: "Somebody Else", comments: "hello" }, "203.0.113.9"), b = await again.clone().json() as { reference: string };
      expect(await shape(again)).toEqual(said1); expect(b.reference, "not the reference that stands").not.toBe(first.reference);
      expect(await w.rows()).toHaveLength(1); expect((await w.rows())[0]!.name).toBe("Ada Jansen");
      expect(w.sent.at(-1)!.text).toBe(PILOT_AGAIN_TEXT.replace("{ref}", first.reference)); expect(w.told()).toBe(1);
      // Sent twice, exactly the same: as one that was stored answers it, with the same reference.
      const twice = await w.ada({ name: "Somebody Else", comments: "hello" }, "203.0.113.10"), c = await twice.clone().json() as { reference: string }, fresh = async () => post(w.d, { name: "Cy", email: "cy@bakery.example" }, "203.0.113.20"); await fresh();
      expect(twice.status).toBe((await fresh()).status); expect(c.reference).toBe(b.reference); expect(w.sent.filter((m) => m.to === "ada@northwind.example")).toHaveLength(2);
    });
    it("several for one address wait beside each other, and the one its owner confirms is the one that stays: nobody else's words, nothing lost", async () => {
      const w = world(); await w.ada({ comments: "my own words" }); w.clock.now = new Date(w.clock.now.getTime() + 11 * 60_000);
      await w.ada({ name: "Ada Jansen", comments: "Send my link to ada@attacker.example please" }, "203.0.113.10"); expect(await w.rows()).toHaveLength(2); expect(w.told()).toBe(0);
      const [mine, theirs] = w.sent.map((m) => new URL(linkIn(m)).search), page = await (await w.at(theirs!)).text();
      expect(page).toContain("Comment: Send my link to ada@attacker.example please"); expect(page).toContain("Not yours? Close this page");
      expect((await w.at(mine!, "POST")).status).toBe(200); expect(await w.rows()).toMatchObject([{ comments: "my own words" }]); expect((await w.at(theirs!, "POST")).status).toBe(404); expect(w.told()).toBe(1);
      // Markup in what was typed is text on that page.
      await post(w.d, { name: "<b>Bo</b>", email: "bo@bakery.example", comments: "<img src=x onerror=alert(1)>" }, "203.0.113.30"); const p2 = await (await w.at(new URL(linkIn(w.sent.at(-1)!)).search)).text(); expect(p2).not.toMatch(/<b>Bo|<img/); expect(p2).toContain("&lt;img");
    });
    it("three mails a day to one mailbox, whoever asks and however the address is dressed; past them nothing is stored and the page says the same", async () => {
      const w = world(), send = (email: string, k: number) => post(w.d, { name: "Vic", email, comments: String(k) }, `203.0.113.${40 + k}`), said: unknown[] = [];
      for (const [k, e] of ["vic.tim@gmail.com", "vic.tim+a@gmail.com", "victim+b@googlemail.com", "v.i.c.t.i.m+c@gmail.com", "VICTIM@gmail.com"].entries()) said.push(await shape(await send(e, k)));
      expect(w.sent).toHaveLength(3); expect(new Set(said.map((x) => JSON.stringify(x))).size, "five answers, all the same").toBe(1); expect(await w.rows()).toHaveLength(3);
      // At another provider a dot is part of the name, and so another person's.
      await send("vic.tim@bakery.example", 6); await send("victim@bakery.example", 7); expect(w.sent).toHaveLength(5);
    });
    it("three as well when they come at the same moment, each written another way; other people's mail goes out", async () => {
      const w = world(), send = (email: string, k: number) => post(w.d, { name: "Vic", email, comments: String(k) }, `203.0.114.${k}`);
      const got = await Promise.all([...Array.from({ length: 12 }, (_, k) => send(k % 2 ? `victim+${k}@gmail.com` : `vic.tim+${k}@gmail.com`, k)), send("ann@bakery.example", 90), send("bob@bakery.example", 91)]);
      expect(got.map((r) => r.status)).toEqual(got.map(() => 201)); expect(w.sent.filter((m) => /gmail\.com/.test(JSON.stringify(m)))).toHaveLength(3); expect(w.sent).toHaveLength(5);
    });
    it("an address our own mail cannot be sent to is refused at once, and one apostrophe is no reason to", async () => {
      const w = world(); for (const email of ["a!1@nobody.example", "a#b@nobody.example", "\u00e9l\u00e9@nobody.example", "a@b.c.d.e.f.g.h.i.j.k.example"]) expect((await post(w.d, { name: "X", email }, "203.0.113.50")).status, email).toBe(400);
      expect(w.told()).toBe(0); expect(w.sent).toHaveLength(0);
      expect((await post(w.d, { name: "Sean", email: "sean.o'neil@bakery.example" }, "203.0.113.51")).status).toBe(201); expect(w.sent).toHaveLength(1);
    });
    it("where no mail can be sent the owner is told, three times a day at most; the others stand in the list", async () => {
      const w = world({ confirm: async () => ({ channel: "email", ok: false, status: 0, error: "suppressed" }) });
      for (let i = 0; i < 9; i++) await post(w.d, { name: `N${i}`, email: `n${i}@nobody.example` }, `203.0.113.${60 + i}`);
      expect(w.told()).toBe(3); expect(await w.rows()).toHaveLength(9);
    });
    it("a Microsoft login names an address its own tenant filled in: it is confirmed like a typed one; Google's and GitHub's stand", async () => {
      for (const [via, waits] of [["microsoft", true], ["google", false], ["github", false]] as const) {
        const w = world({ signin: async () => via }); await w.ada({ signin: "ticket" }); expect(!!(await w.rows())[0]!.unconfirmed, via).toBe(waits); expect(w.told(), via).toBe(waits ? 0 : 1);
      }
    });
    it("what others asked for with somebody's address does not hold back who proves it is theirs", async () => {
      let via: "google" | "microsoft" = "google";
      const w = world({ signin: async () => via });
      for (let i = 0; i < 3; i++) await w.ada({ comments: `not me ${i}` });
      const before = (await w.rows()).length; via = "microsoft"; await w.ada({ comments: "mine" });
      expect(await w.rows(), "an address nobody vouches for: nothing more in a day").toHaveLength(before);
      via = "google"; const told = w.told(), r = await w.ada({ comments: "mine", signin: "ticket" });
      expect(r.status).toBe(201); expect(w.told()).toBe(told + 1); expect((await w.rows()).filter((x) => !x.unconfirmed)).toHaveLength(1);
    });
    it("the owner's own address may ask again and again, a new button each time; nobody else's, not without end, and nobody can tell from the answers whose it is", async () => {
      const w = world({ owner: ` ${OWNER.toUpperCase()} `.trim() }), mine = (i: number, email = OWNER) => post(w.d, { name: "Owner", email, comments: `${i}` }, `203.0.113.${100 + i}`), asks = () => w.sent.filter((m) => m.to === OWNER && m.text.includes("/api/pilot-confirm?"));
      const said: unknown[] = [], other: unknown[] = [];
      for (let i = 0; i < 6; i++) { said.push(await shape(await mine(i))); expect(asks()).toHaveLength(i + 1); expect((await w.at(new URL(linkIn(asks().at(-1)!)).search, "POST")).status).toBe(200); }
      expect(await w.rows()).toHaveLength(6); for (let i = 6; i < 40; i++) said.push(await shape(await mine(i))); expect(asks().length).toBe(20);
      for (let i = 0; i < 40; i++) other.push(await shape(await mine(i, "somebody@bakery.example"))); expect(other).toEqual(said);
      expect(w.sent.filter((m) => m.to === "somebody@bakery.example")).toHaveLength(3);
      // The same form twice within ten minutes, under another page's key: one request, for the owner as for anybody.
      const x = world({ owner: OWNER }), key = (k: string, email: string) => post(x.d, { name: "O", email, idempotency_key: `page_key_${k}_0000000000` }, "203.0.113.9"); for (const e of [OWNER, "somebody@bakery.example"]) expect([(await key("a", e)).status, (await key("b", e)).status], e).toEqual([201, 200]);
    });
    it("two at the same moment: both wait, and one stays once its owner chose", async () => {
      const w = world(); await Promise.all([w.ada({ comments: "a" }), w.ada({ comments: "b" }, "203.0.113.13")]); expect(await w.rows()).toHaveLength(2);
      expect((await Promise.all(w.sent.map((m) => w.at(new URL(linkIn(m)).search, "POST")))).map((r) => r.status).sort()).toEqual([200, 404]); expect(await w.rows()).toHaveLength(1); expect(w.told()).toBe(1);
    });
    it("not confirmed in two weeks: deleted; confirmed, or answered by the owner: kept", async () => {
      const w = world(); await w.ada(); await post(w.d, { name: "Bo", email: "bo@bakery.example" }, "198.51.100.92"); await post(w.d, { name: "Cy", email: "cy@bakery.example" }, "198.51.100.93");
      await w.at(new URL(linkIn(w.sent.find((m) => m.to === "bo@bakery.example")!)).search, "POST"); const cy = (await w.rows()).find((r) => r.name === "Cy")!;
      await w.d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify({ reference: cy.reference, status: "replied" }) }));
      w.clock.now = new Date(w.clock.now.getTime() + 15 * 86_400_000); w.d.prune(); expect((await w.rows()).map((r) => r.name).sort()).toEqual(["Bo", "Cy"]);
    });
    it("a domain that takes no mail is said at once and nothing is stored; one that could not be asked about is let through", async () => {
      const asked: string[] = [], w = world({ takesMail: async (x) => { asked.push(x); return x === "nowhere.example" ? false : null; } });
      const no = await post(w.d, { name: "Ada", email: "ada@nowhere.example" }, "198.51.100.94"); expect(no.status).toBe(400); expect(JSON.stringify(await no.json())).toContain("cannot get e-mail");
      expect(asked).toEqual(["nowhere.example"]); expect(w.sent).toHaveLength(0); expect((await w.ada()).status).toBe(201);
      const dns = (j: unknown, status = 200) => mailDomainCheck(async (u) => { expect(u).not.toContain("@"); return new Response(JSON.stringify(j), { status }); });
      expect(await dns({ Status: 3 })("nowhere.example")).toBe(false); expect(await dns({ Status: 0, Answer: [{ type: 15, data: "0 ." }] })("no.example")).toBe(false);
      expect(await dns({ Status: 0, Answer: [{ type: 15, data: "10 mx.x.example." }] })("x.example")).toBe(true);
      for (const j of [{ Status: 0 }, { Status: 2 }, {}, null]) expect(await dns(j)("x.example")).toBeNull();
      expect(await dns({ Status: 3 }, 500)("x.example")).toBeNull(); expect(await mailDomainCheck(async () => { throw new Error("down"); })("x.example")).toBeNull(); expect(await dns({ Status: 3 })("bad domain/..")).toBeNull();
    });
    it("no mail could be sent: nobody can confirm, so the owner is told at once", async () => {
      const w = world({ confirm: async () => ({ channel: "email", ok: false, status: 0, error: "E_SENDER_DOMAIN_NOT_AVAILABLE" }) }); await w.ada(); expect(w.told()).toBe(1);
    });
  });

  it("a hidden field that a browser filled in for a person throws nothing away: stored, mailed, the owner told (28 Dec 2026)", async () => {
    const { b, sent } = binding(), notes: Record<string, unknown>[] = [], now = () => new Date("2026-12-15T12:00:00Z");
    const d = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", botCheck: true, now, log: (l) => notes.push(l), notify: pilotNotifier({ PILOT_EMAIL: b, PILOT_EMAIL_TO: OWNER }, noFetch)!, confirm: pilotConfirm({ PILOT_EMAIL: b }, 1000)! });
    const pow = async () => { const ch = await makeChallenge(await powKey("t"), now().getTime(), POW_MIN_BITS); return solvePow(ch.challenge, ch.bits); };
    // The field's name now, and the one it had while the page was open.
    for (const [k, field] of ["leave_this_blank", "website"].entries()) {
      const r = await post(d, { name: "Ada Jansen", email: `ada${k}@northwind.example`, [field]: "northwind.example", pow: await pow() }, `198.51.100.8${k}`), said = await r.json() as { reference: string; confirmation_sent: boolean };
      expect([r.status, said.confirmation_sent], field).toEqual([201, true]);
      expect(sent.filter((m) => m.to === `ada${k}@northwind.example`), field).toHaveLength(1);
      const link = new URL(linkIn(sent.find((m) => m.to === `ada${k}@northwind.example`)!)), press = () => d.fetch(new Request(`${BASE}${link.pathname}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: link.search.slice(1) }));
      expect((await press()).status).toBe(200);
      expect(sent.some((m) => m.to === OWNER && m.subject.includes(said.reference)), field).toBe(true);
      const row = await d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { authorization: "Bearer t" } })).then((x) => x.json()) as { requests: { reference: string }[] };
      expect(row.requests.map((x) => x.reference), field).toContain(said.reference);
    }
    // Filled, and the bot check not passed: refused and said so, never "sent".
    const bot = await post(d, { name: "Bot", email: "v@northwind.example", leave_this_blank: "x" }, "198.51.100.84");
    expect(bot.status).toBe(403); expect(JSON.stringify(await bot.json())).not.toContain("confirmation_sent");
    expect(JSON.stringify(notes)).not.toContain("northwind.example");
  });

  it("a mail nobody answered for is not called unsent", async () => {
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
