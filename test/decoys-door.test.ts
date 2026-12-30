// Who gets a decoy and who gets the plain 404 (src/decoys/door.ts), the refusals first: a session or a key, a caller that
// says who it is, odd spellings of an address, a guess, a page maker that fails, the day's limits. Then what is counted and
// told, and the phrase that is known when it is used.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Decoys, decoysOf, FOR_ALL_A_DAY, PER_ADDRESS_A_DAY, TELL_EVERY, type Asked, type Book, type Given } from "../src/decoys/door.js";
import { linesOf, LINES_AN_HOUR } from "../src/decoys/hours.js";
import { PHRASE } from "../src/decoys/pages.js";
import { DOOR_PATHS } from "../src/decoys/paths.js";
import { AI_CRAWLERS } from "../src/lib/siteIndex.js";
import { USER_AGENT } from "../src/growth/readPage.js";

const SECRET = "a-secret-of-a-test-and-of-nothing-else", HOST = "https://site.test", NOW = new Date("2026-12-30T10:00:00Z");
const PROBE = { "user-agent": "python-requests/2.32.3", accept: "*/*" };
const req = (path: string, headers: Record<string, string> = PROBE, method = "GET") => new Request(`${HOST}${path}`, { method, headers });
const from = (n = 1, over: Partial<Asked> = {}): Asked => ({ ip: `198.51.${n >> 8}.${n & 255}`, countAs: `198.51.${n >> 8}.${n & 255}`, now: NOW, ...over });
const status = async (d: Decoys, r: Request, o = from()) => (await d.answer(r, o))?.status ?? 404;
/** A short page, so that a test of the limits makes no real ones. */
const quick = () => new Decoys(SECRET, async () => ({ type: "text/plain", body: "x" }));
/** A book as a host keeps it, for all instances. */
function book() {
  const told: Given[] = [], totals = new Map<string, number>();
  const add = (k: string, n: number) => { const v = (totals.get(k) ?? 0) + n; totals.set(k, v); return v; };
  const write: Book = async (g) => { told.push(g); return { address: add(g.counter, g.pages), all: add("all", g.pages) }; };
  return { told, write };
}
afterEach(() => { vi.restoreAllMocks(); });

describe("who gets the plain 404", () => {
  it("everybody, unless a secret of 32 characters or more is set; and everybody again once the stop is set", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const s of [{}, { PURSER_DECOY_KEY: "" }, { PURSER_DECOY_KEY: "on" }, { PURSER_DECOY_KEY: "x".repeat(31) }, { PURSER_DECOY_KEY: SECRET, PURSER_DECOYS_STOP: "1" }, { PURSER_DECOY_KEY: SECRET, PURSER_DECOYS_STOP: "off" }]) expect(decoysOf(s)).toBeNull();
    expect(decoysOf({ PURSER_DECOY_KEY: SECRET, PURSER_DECOYS_STOP: "" })).toBeInstanceOf(Decoys);
  });

  it("whoever brings a key, a session or a login, right or wrong", async () => {
    const d = new Decoys(SECRET);
    for (const h of [{ authorization: "Bearer pcs.x.y" }, { authorization: "Basic YTpi" }, { "x-api-key": "k" }, { cookie: "__Host-kit11_session=abc" }, { cookie: "__cf_bm=1; purser_inbox=2" }, { dpop: "x" }, { "cf-access-jwt-assertion": "x" }, { "x-purser-admin-step-up": "x" }] as Record<string, string>[]) expect([h, await status(d, req("/.env", { ...PROBE, ...h }))]).toEqual([h, 404]);
    // Cloudflare's own cookie comes back from any program that keeps cookies: it signs nobody in.
    expect(await status(d, req("/.env", { ...PROBE, cookie: "__cf_bm=abc.def; _cfuvid=1" }))).toBe(200);
  });

  it("whoever says who they are: crawlers, assistants, monitors, and Purser's own checks", async () => {
    const d = new Decoys(SECRET), own = ["purser-status-check/1 (+/status)", "purser-uptime-probe", "purser-smoke-judge", "purser-linkcheck/1.0", "purser-sentinel", "purser-watch", "PurserCloud-Webhook/1", USER_AGENT];
    const others = ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Mozilla/5.0 (compatible; bingbot/2.0)", "Mozilla/5.0 (compatible; YandexBot/3.0)", "DuckDuckBot/1.1", "Slackbot-LinkExpanding 1.0", "UptimeRobot/2.0; http://www.uptimerobot.com/", "CensysInspect/1.1; +https://about.censys.io/", "research@university.example", "Expanse, a company, searches; contact scaninfo@example.com"];
    for (const ua of [...AI_CRAWLERS, ...AI_CRAWLERS.map((n) => `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ${n}/1.0)`), ...own, ...others]) expect([ua, await status(d, req("/.env", { "user-agent": ua }))]).toEqual([ua, 404]);
    expect(await status(d, req("/.env", { ...PROBE, "signature-agent": '"https://agent.example"' }))).toBe(404);
    expect(await status(d, req("/.env", { ...PROBE, from: "someone@example.org" }))).toBe(404);
    // Who says nothing, or says only what library or browser it is.
    for (const ua of ["curl/8.9.1", "Go-http-client/1.1", "node", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"]) expect([ua, await status(d, req("/.env", { "user-agent": ua }))]).toEqual([ua, 200]);
    expect(await status(d, req("/.env", {}))).toBe(200);
  });

  it("any other method, and any other spelling of an address", async () => {
    const d = new Decoys(SECRET);
    for (const m of ["POST", "PUT", "DELETE", "OPTIONS", "PATCH"]) expect(await status(d, req("/.env", PROBE, m))).toBe(404);
    for (const p of ["/%2eenv", "/.ENV", "//.env", "/.env/", "/.env%00", "/.env%20", "/.env;a", "/x/%2e%2e%2f.env", "/%252eenv", "/backup%2f", "/backup//", "/Backup/", "/backup/..%2f..%2fetc%2fpasswd", "/backup/%2e%2e%5c", "/%C0%AE.env", "/backup/%E0%A4%A", "/backup/\u202e1abc.txt", "/v1/.env", "/v1/admin/export", "/v1/backup/", "/.well-known/backup/", "/.well-known/security.txt", "/", "/robots.txt", "/health"]) expect([p, await status(d, req(p))]).toEqual([p, 404]);
    // The part after "?" is no part of the address: the same page.
    expect(await (await d.answer(req("/.env?a=1"), from()))!.text()).toBe(await (await d.answer(req("/.env"), from()))!.text());
  });

  it("a guess: an address below a door that no page has named", async () => {
    const d = new Decoys(SECRET);
    for (const p of ["/backup/x", "/backup/users.sql", "/backup/bay-copy-1abc.txt", "/backup/bay-copy-1abc/", "/old/index.html", "/api/internal/users", "/admin/export/1", "/logs/access.log", `/backup/${"bay-copy-1abc/".repeat(4)}`, `/backup/${"a-".repeat(300)}1abc.txt`]) expect([p, await status(d, req(p))]).toEqual([p, 404]);
    const body = await (await d.answer(req("/backup/"), from()))!.text(), room = /href="([^"]+\.txt)"/.exec(body)![1]!;
    expect(await status(d, req(room))).toBe(200);
    expect(await status(d, req(room.replace(".txt", ".log")))).toBe(404);
    expect(await status(d, req(room.replace(/^\/[a-z]+(?:\/(?:export|internal))?\//, "/v1/")))).toBe(404);
  });

  it("everybody while a page cannot be made, or is too large; nothing of the reason is told", async () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await new Decoys(SECRET, async () => { throw new Error("broken"); }).answer(req("/.env"), from())).toBeNull();
    expect(JSON.parse(said.mock.calls[0]![0] as string)).toEqual({ level: "warn", event: "decoy_failed", error: "broken" });
    expect(await new Decoys(SECRET, async () => ({ type: "text/plain", body: "x".repeat(24 * 1024 + 1) })).answer(req("/.env"), from())).toBeNull();
    expect(await new Decoys(SECRET, async () => ({ type: "text/plain", body: "x".repeat(24 * 1024) })).answer(req("/.env"), from())).not.toBeNull();
  });
});

describe("the page", () => {
  it("is not indexed, not kept, runs nothing and asks nobody anything; HEAD has the same headers and no body", async () => {
    const d = new Decoys(SECRET);
    for (const p of DOOR_PATHS) {
      const r = (await d.answer(req(p), from()))!, h = (await d.answer(req(p, PROBE, "HEAD"), from()))!;
      expect([p, r.status, r.headers.get("x-robots-tag"), r.headers.get("cache-control"), r.headers.get("location"), r.headers.get("set-cookie"), r.headers.get("refresh")]).toEqual([p, 200, "noindex, nofollow", "no-store", null, null, null]);
      expect(r.headers.get("content-security-policy")).toMatch(/^default-src 'none';/);
      expect([...h.headers]).toEqual([...r.headers]);
      expect((await r.text()).length).toBeGreaterThan(5_000);
      expect(await h.text()).toBe("");
    }
  });

  it("is a door for each of the doors, and the same on another instance", async () => {
    const [a, b] = [new Decoys(SECRET), new Decoys(SECRET)];
    for (const p of DOOR_PATHS) expect(await (await a.answer(req(p), from()))!.text()).toBe(await (await b.answer(req(p), from()))!.text());
  });
});

describe("the day's limits", () => {
  it(`one address gets ${PER_ADDRESS_A_DAY} pages a day, another still gets its own, and the next day it starts again`, async () => {
    const d = quick();
    let n = 0;
    for (let i = 0; i < PER_ADDRESS_A_DAY + 50; i++) if ((await status(d, req("/.env"))) === 200) n++;
    expect(n).toBe(PER_ADDRESS_A_DAY);
    expect(await status(d, req("/.env"), from(2))).toBe(200);
    expect(await status(d, req("/.env"), from(1, { now: new Date("2026-12-31T00:00:01Z") }))).toBe(200);
  });

  it(`everybody together gets ${FOR_ALL_A_DAY}`, async () => {
    const d = quick();
    let n = 0;
    for (let i = 0; i < FOR_ALL_A_DAY + 500; i++) if ((await status(d, req("/.env"), from(1 + (i % 3_000)))) === 200) n++;
    expect(n).toBe(FOR_ALL_A_DAY);
  });

  it(`holds over several instances through the host's book, within ${TELL_EVERY} pages of each`, async () => {
    const b = book(), instances = Array.from({ length: 5 }, quick);
    let n = 0;
    for (let i = 0; i < PER_ADDRESS_A_DAY * 5; i++) if ((await status(instances[i % 5]!, req("/.env"), from(1, { book: b.write }))) === 200) n++;
    expect(n).toBeGreaterThanOrEqual(PER_ADDRESS_A_DAY);
    expect(n).toBeLessThanOrEqual(PER_ADDRESS_A_DAY + 5 * TELL_EVERY);
  });

  it("holds for each instance alone when the book fails, and the page is still given", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const d = quick(), broken: Book = async () => { throw new Error("no database"); };
    let n = 0;
    for (let i = 0; i < PER_ADDRESS_A_DAY + 50; i++) if ((await status(d, req("/.env"), from(1, { book: broken }))) === 200) n++;
    expect(n).toBe(PER_ADDRESS_A_DAY);
  });

  it("does not wait for the book where the host can finish it after the answer", async () => {
    const later: Promise<unknown>[] = [];
    const r = await quick().answer(req("/.env"), from(1, { book: () => new Promise(() => undefined), later: (p) => { later.push(p); } }));
    expect([r?.status, later.length]).toEqual([200, 1]);
  });
});

describe("what is told", () => {
  it("the network, never the address; the first path; every page; the first at once and then each ten", async () => {
    const b = book(), d = quick();
    for (let i = 0; i < 31; i++) await d.answer(req(i ? "/old/" : "/.env"), from(7, { book: b.write }));
    expect(b.told.map((g) => g.pages)).toEqual([1, 10, 10, 10]);
    expect(new Set(b.told.map((g) => `${g.network} ${g.path}`))).toEqual(new Set(["198.51.0.0 /.env"]));
    expect(JSON.stringify(b.told)).not.toContain("198.51.0.7");
    await d.answer(req("/old/"), from(7, { book: b.write, now: new Date(NOW.getTime() + 3_600_000) }));
    expect(b.told.at(-1)).toMatchObject({ path: "/old/", pages: 1 });
  });

  it("as one line for a network in an hour, the busiest first, and the rest of a busy hour in one more", () => {
    const at = NOW.getTime() / 1000;
    expect(linesOf([{ counter: "198.51.100.0 /.env", startSec: at, pages: 3 }, { counter: "198.51.100.0 /old", startSec: at, pages: 40 }, { counter: "2001:db8:1:: /backup", startSec: at, pages: 9 }])).toEqual([
      { network: "198.51.100.0", pages: 43, detail: { hour: "2026-12-30T10:00:00.000Z", path: "/old", pages: 43 } },
      { network: "2001:db8:1::", pages: 9, detail: { hour: "2026-12-30T10:00:00.000Z", path: "/backup", pages: 9 } }]);
    const many = linesOf(Array.from({ length: 100 }, (_, i) => ({ counter: `198.51.${i}.0 /.env`, startSec: at, pages: 1 + i })));
    expect(many).toHaveLength(LINES_AN_HOUR + 1);
    expect(many.at(-1)).toEqual({ network: "unknown", pages: 76 * 77 / 2, detail: { hour: "2026-12-30T10:00:00.000Z", networks: 76, pages: 76 * 77 / 2 } });
  });
});

describe("a phrase from a page", () => {
  it("is known in each header a key goes in, in a Basic login and in the address, and nothing else is", async () => {
    const d = new Decoys(SECRET), [whole, first] = PHRASE.exec(await (await d.answer(req("/config.old"), from()))!.text())!;
    for (const h of [{ authorization: `Bearer ${whole}` }, { authorization: whole! }, { "x-api-key": whole! }, { authorization: `Basic ${btoa(`bay-count-02:${whole}`)}` }] as Record<string, string>[]) expect(await d.phraseIn(req("/v1/me", h))).toBe(first);
    expect(await d.phraseIn(req(`/v1/me?key=${encodeURIComponent(whole!)}`))).toBe(first);
    for (const h of [{}, { authorization: "Bearer pck_kAAAAAAAAAAAA_x" }, { authorization: "Basic !!" }, { authorization: `Bearer ${first}+amber-amber-amber` }, { authorization: `Bearer ${"a".repeat(5_000)}` }] as Record<string, string>[]) expect(await d.phraseIn(req("/v1/me", h))).toBeNull();
  });
});
