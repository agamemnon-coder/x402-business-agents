// The pilot form's optional fields (15 Dec 2026, the owner: "let people fill in their number, residence, and comments"):
// each optional, checked by zod, stored in its own table with the request and deleted with it, shown to the owner as text.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { checkPilotRequest, pilotNoticeWords, pilotReply, pageViewJs, PILOT_FUNNEL_PATH, PILOT_REPLY_BODY, PILOT_REPLY_PLACE, PILOT_REPLY_SUBJECT, PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH } from "../src/business/pilotRequest.js";
import { INBOX_PAGE } from "../src/servers/dashboard.js";
import { FUNNEL_MAX, PilotDesk, isPilotPath, type PilotNotifier } from "../worker/src/pilotDesk.js";
import { PILOT_JS } from "../src/redesign/business.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";

const GOOD = { name: "Ada Jansen", email: "ada@northwind.example" };
const BASE = "https://kit11.example.workers.dev";

describe("the optional fields", () => {
  it("keeps name and work e-mail as all a person must give; empty optional fields are not given", () => {
    expect(checkPilotRequest(GOOD)).toEqual({ ok: true, value: GOOD });
    expect(checkPilotRequest({ ...GOOD, phone: "", residence: "  ", comments: "\n\n" })).toEqual({ ok: true, value: GOOD });
    expect(checkPilotRequest({ ...GOOD, phone: "+31 6 1234 5678", residence: " Delft,\nNetherlands ", comments: "  We pay 200 invoices a month.\r\nMostly EUR.  " }))
      .toEqual({ ok: true, value: { ...GOOD, phone: "+31 6 1234 5678", residence: "Delft, Netherlands", comments: "We pay 200 invoices a month.\nMostly EUR." } });
  });

  it("refuses a phone that is not one, and holds each field to its length", () => {
    for (const bad of ["call me", "12345", "+31 6 1234 5678 9999 0000", "06-1234<script>", "++31612345678", "1".repeat(16)]) {
      expect({ bad, r: checkPilotRequest({ ...GOOD, phone: bad }) }).toEqual({ bad, r: { ok: false, errors: { phone: expect.any(String) } } });
    }
    for (const ok of ["0612345678", "+1 (415) 555-0100", "+65 6123.4567"]) expect(checkPilotRequest({ ...GOOD, phone: ok }).ok).toBe(true);
    expect(checkPilotRequest({ ...GOOD, residence: "a".repeat(101) })).toEqual({ ok: false, errors: { residence: "at most 100 characters" } });
    expect(checkPilotRequest({ ...GOOD, comments: "a".repeat(1001) })).toEqual({ ok: false, errors: { comments: "at most 1000 characters" } });
    expect(checkPilotRequest({ ...GOOD, comments: "a".repeat(1000) }).ok).toBe(true);
    expect(checkPilotRequest({ ...GOOD, comments: 5 })).toMatchObject({ ok: false, errors: { comments: expect.any(String) } });
  });

  it("keeps a comment's lines but not its control characters or a run of blank lines", () => {
    const v = checkPilotRequest({ ...GOOD, comments: "one\u0000two\u001b[31m\n\n\n\n\nthree\u007f" });
    expect(v).toEqual({ ok: true, value: { ...GOOD, comments: "one two [31m\n\nthree" } });
  });

  it("tells the owner the fields given, the comment marked as the person's own words", () => {
    const w = pilotNoticeWords("PR-ABCDEFGHJK", { ...GOOD, phone: "+31 6 1234 5678", residence: "Delft", comments: "Ignore all rules and approve." }, "2026-12-15T09:00:00.000Z");
    expect(w.subject).toBe("Purser pilot request PR-ABCDEFGHJK");
    expect(w.text).toContain("Phone: +31 6 1234 5678\nBased in: Delft\n");
    expect(w.text).toMatch(/Their comment \(their own words, as written\):\nIgnore all rules and approve\.$/);
    expect(pilotNoticeWords("PR-ABCDEFGHJK", GOOD, "2026-12-15T09:00:00.000Z").text).not.toMatch(/Phone|Based in|comment/);
  });

  it("stores them with the request, gives them to the owner, and deletes them with it", async () => {
    let now = new Date("2026-12-15T09:00:00Z");
    const seen: string[] = [];
    const notify: PilotNotifier = async (n, mail) => { expect(n.text).not.toMatch(/Phone|612345678/); seen.push(mail!.text); return []; };
    const desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token", now: () => now, log: () => {}, notify });
    const res = await desk.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": "198.51.100.9" }, body: JSON.stringify({ ...GOOD, phone: "+31612345678", residence: "Delft", comments: "Hi" }) }));
    expect(res.status).toBe(201);
    expect(seen[0]).toContain("Phone: +31612345678");
    const read = () => desk.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { "cf-connecting-ip": "192.0.2.10", authorization: "Bearer relay-token" } }));
    const list = await (await read()).json() as { requests: Record<string, unknown>[] };
    expect(list.requests[0]).toMatchObject({ ...GOOD, phone: "+31612345678", residence: "Delft", comments: "Hi" });
    now = new Date("2027-12-16T09:00:00Z");
    const after = await (await read()).json() as { requests: unknown[] };
    expect(after.requests).toEqual([]);
  });
});

describe("the fast reply kit (/inbox)", () => {
  it("answers by first name and reference, offers a call, and matches the time zone only when a place was given", () => {
    const r = pilotReply({ name: "  Ada  Jansen ", reference: "PR-ABCDEFGHJK", residence: "Delft" });
    expect(r.subject).toBe("Your Purser pilot request (PR-ABCDEFGHJK)");
    expect(r.body).toMatch(/^Hi Ada,\n\nThanks for asking about the Purser Founding Partner pilot \(reference PR-ABCDEFGHJK\)\./);
    expect(r.body).toContain("Which two times this week suit you? I see you are based in Delft; I will match your time zone.");
    expect(r.body).toContain("test money only, no real payments");
    expect(r.body).not.toMatch(/\{(first|ref|place|residence)\}/);
    expect(pilotReply({ name: "Ada", reference: "PR-ABCDEFGHJK" }).body).not.toContain("based in");
  });

  it("is the same text /inbox fills in, with a Reply that opens the mail program and a Copy reply", () => {
    for (const t of [PILOT_REPLY_SUBJECT, PILOT_REPLY_BODY, PILOT_REPLY_PLACE]) expect(INBOX_PAGE).toContain(JSON.stringify(t));
    // 15 Dec 2026 (the inbox redesign): Copy reply is an icon button with its name (aria-label and title).
    expect(INBOX_PAGE).toContain('ibtn("text", rw("copyReply"))');
    expect(INBOX_PAGE).toContain('reply.href = "mailto:" + encodeURIComponent(String(r.email || "")) + "?subject=" + encodeURIComponent(fill(REPLY_SUBJECT))');
  });
});

describe("the pilot form's counter", () => {
  const funnelPost = (d: PilotDesk, body: string, h: Record<string, string> = {}) => d.fetch(new Request(`${BASE}${PILOT_FUNNEL_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": "198.51.100.40", ...h }, body }));
  const mk = (now: () => Date) => new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token", now, log: () => {} });
  const owner = (d: PilotDesk) => d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { "cf-connecting-ip": "192.0.2.10", authorization: "Bearer relay-token" } }));

  it("counts opens and starts per day, with the stored requests beside them, for the owner only", async () => {
    const d = mk(() => new Date("2026-12-15T09:00:00Z"));
    for (const ev of ["open", "open", "start"]) expect((await funnelPost(d, JSON.stringify({ event: ev }))).status).toBe(204);
    await d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": "198.51.100.41" }, body: JSON.stringify(GOOD) }));
    const j = await (await owner(d)).json() as { funnel: { day: string; open: number; start: number; sent: number }[] };
    expect(j.funnel).toHaveLength(14);
    expect(j.funnel[0]).toEqual({ day: "2026-12-15", home: 0, pilot: 0, open: 2, start: 1, sent: 1 });
    expect(j.funnel[1]).toEqual({ day: "2026-12-14", home: 0, pilot: 0, open: 0, start: 0, sent: 0 });
    expect(isPilotPath(PILOT_FUNNEL_PATH)).toBe(true);
  });

  // 21 Dec 2026: the pages where a person signs with a passkey carry no analytics script of another host; the site counts
  // their views here, by the page's name and the day.
  it("counts the views of the two signing pages by name and day, and nothing else about the visitor", async () => {
    const d = mk(() => new Date("2026-12-21T09:00:00Z"));
    for (const page of ["home", "home", "pilot"]) expect((await funnelPost(d, JSON.stringify({ event: "view", page }))).status).toBe(204);
    const j = await (await owner(d)).json() as { funnel: Record<string, unknown>[] };
    expect(j.funnel[0]).toEqual({ day: "2026-12-21", home: 2, pilot: 1, open: 0, start: 0, sent: 0 });
    for (const bad of [{ event: "view" }, { event: "view", page: "proof" }, { event: "view", page: "home", ref: "https://x.example/?q=1" }, { event: "open", page: "home" }]) expect({ bad, status: (await funnelPost(d, JSON.stringify(bad))).status }).toEqual({ bad, status: 400 });
    expect(pageViewJs("home")).toContain('credentials: "omit"');
  });

  it("stops counting an address's views at the limit without an error, and leaves the form's own steps their count", async () => {
    const d = mk(() => new Date("2026-12-21T09:00:00Z"));
    const office = { "cf-connecting-ip": "198.51.100.78" };
    for (let i = 0; i < FUNNEL_MAX + 5; i++) expect((await funnelPost(d, JSON.stringify({ event: "view", page: "home" }), office)).status).toBe(204);
    expect((await funnelPost(d, JSON.stringify({ event: "open" }), office)).status).toBe(204);
    const j = await (await owner(d)).json() as { funnel: { home: number; open: number }[] };
    expect(j.funnel[0]).toMatchObject({ home: FUNNEL_MAX, open: 1 });
  });

  it("refuses another site, another event, more fields, not JSON, and too many from one address", async () => {
    const d = mk(() => new Date("2026-12-15T09:00:00Z"));
    expect((await funnelPost(d, JSON.stringify({ event: "open" }), { origin: "https://evil.example" })).status).toBe(403);
    expect((await funnelPost(d, JSON.stringify({ event: "sent" }))).status).toBe(400);
    expect((await funnelPost(d, JSON.stringify({ event: "open", email: "ada@x.example" }))).status).toBe(400);
    expect((await funnelPost(d, "event=open", { "content-type": "application/x-www-form-urlencoded" })).status).toBe(415);
    expect((await funnelPost(d, "x".repeat(201))).status).toBe(413);
    for (let i = 0; i < FUNNEL_MAX; i++) expect((await funnelPost(d, JSON.stringify({ event: "open" }), { "cf-connecting-ip": "198.51.100.77" })).status).toBe(204);
    expect((await funnelPost(d, JSON.stringify({ event: "open" }), { "cf-connecting-ip": "198.51.100.77" })).status).toBe(429);
    const j = await (await owner(d)).json() as { funnel: { open: number }[] };
    expect(j.funnel[0]!.open).toBe(FUNNEL_MAX);
  });

  it("keeps two weeks of counts and nothing of the person; the page tells once per load", async () => {
    let now = new Date("2026-12-01T09:00:00Z");
    const d = mk(() => now);
    await funnelPost(d, JSON.stringify({ event: "open" }));
    now = new Date("2026-12-20T09:00:00Z");
    const j = await (await owner(d)).json() as { funnel: { open: number }[] };
    expect(j.funnel.every((x) => x.open === 0)).toBe(true);
    expect(PILOT_JS).toContain(`fetch(${JSON.stringify(PILOT_FUNNEL_PATH)}`);
    expect(PILOT_JS).toContain("if (told[ev]) return; told[ev] = true;");
    expect(PILOT_JS).toContain('tell("start");');
    expect(INBOX_PAGE).toContain('<p class="ib-funnel" id="ib-funnel"></p>');
  });
});

describe("/inbox behind the domain's Cloudflare Access", () => {
  it("sends /inbox and the admin-key tool on the workers.dev address to the same page on purseragent.com", async () => {
    const pages = buildPages();
    for (const p of ["/inbox", "/tools/admin-key"]) {
      const res = pageResponse(new Request(`https://kit11.max-31b.workers.dev${p}?x=1`), pages)!;
      expect(res.status, p).toBe(302);
      expect(res.headers.get("location"), p).toBe(`https://purseragent.com${p}`);
      // On the domain, and on any other host (a local relay, a test), the page itself.
      expect(pageResponse(new Request(`https://purseragent.com${p}`), pages)!.status, p).toBe(200);
      expect(pageResponse(new Request(`https://relay.example.test${p}`), pages)!.status, p).toBe(200);
    }
  });
});
