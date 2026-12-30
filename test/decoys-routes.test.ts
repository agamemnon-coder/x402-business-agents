// The decoys on the three hosts (src/decoys/door.ts): the site (worker/src/index.ts), Purser Cloud and the hands-on demo
// (cloud/src/worker.ts), and the Node host, which runs that same Worker behind its static files. No decoy is, or stands in
// front of, an address of any of them; nothing in the code links to one or asks for one; every real answer is the same with
// the decoys on as with them off; and they are off unless somebody switches them on. Then what each host counts and tells.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { staticFiles } from "../cloud/node-host/assets.js";
import { readSettings } from "../cloud/node-host/settings.js";
import { ROUTES } from "../cloud/src/app.js";
import { tellDecoys } from "../cloud/src/decoyBook.js";
import { CONSOLE_PATHS } from "../cloud/src/console.js";
import { WORKER_FIRST } from "../cloud/src/edgeAssets.js";
import { decoysOf, type Settings } from "../src/decoys/door.js";
import { PHRASE } from "../src/decoys/pages.js";
import { DOOR_PATHS, placeOf } from "../src/decoys/paths.js";
import { UPTIME_TARGETS } from "../src/ops/uptime.js";
import { SITEMAP_URLS } from "../src/lib/siteIndex.js";
import { sqlOver } from "../src/relay/local.js";
import { testCloud, ORIGIN, type TestCloud, type TestTenant } from "./support/cloud.js";
import { publicFolder, SETTINGS } from "./support/nodeHttpHost.js";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));
// Loaded as test/relay-worker-entry.test.ts loads it, by a path the root type check does not follow.
interface Relayed { fetch(req: Request): Promise<Response>; securityShip(): Promise<unknown>; decoyGiven(g: unknown): Promise<unknown>; decoyPhrase(a: unknown): Promise<void> }
const ENTRY = "../worker/src/index.js", PAGES_GEN = "../worker/src/pages.gen.js";
const { default: site, RelayObject } = (await import(/* @vite-ignore */ ENTRY)) as { default: { fetch(req: Request, env: never, ctx?: never): Promise<Response> }; RelayObject: new (ctx: unknown, env: unknown) => Relayed };
const { PAGES } = (await import(/* @vite-ignore */ PAGES_GEN)) as { PAGES: Record<string, unknown> };

const SECRET = "a-secret-of-a-test-and-of-nothing-else", SITE = "https://purseragent.com";
const PROBE = { "user-agent": "python-requests/2.32.3", "cf-connecting-ip": "198.51.100.7" };
const ON = { PURSER_DECOY_KEY: SECRET };
const roomsIn = (body: string): string[] => [...body.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!);

/** The site with a real relay behind it, and its database. */
function siteOf(over: Record<string, unknown> = {}, now?: string) {
  const db = new Database(":memory:"), env: Record<string, unknown> = { RELAY_TOKEN: "t".repeat(64), ...over };
  const objects = new Map<string, Relayed>();
  env.RELAY = { idFromName: (n: string) => n, get: (n: string) => { let o = objects.get(n); if (!o) objects.set(n, o = new RelayObject({ storage: { sql: sqlOver(n === "relay" ? db : new Database(":memory:")) } }, env)); return o; } };
  const waits: Promise<unknown>[] = [], ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); } };
  if (now) vi.setSystemTime(new Date(now));
  return { db, relay: () => (env.RELAY as { get(n: string): Relayed }).get("relay"),
    ask: async (path: string, headers: Record<string, string> = PROBE, method = "GET") => { const r = await site.fetch(new Request(`${SITE}${path}`, { headers, method }), env as never, ctx as never); await Promise.all(waits.splice(0)); return r; } };
}

/** An answer without what is new each time: its ids, its nonces, its times. */
const plain = async (r: Response) => ({ status: r.status, headers: [...r.headers].filter(([k]) => !["x-request-id", "content-security-policy"].includes(k)), body: (await r.text()).replace(/"request_id":"[^"]*"|nonce="[^"]*"|nonce-[A-Za-z0-9+/=_-]+|"(?:challenge|challenge_id|at|as_of|time|now)":"[^"]*"/g, "") });

let c: TestCloud, A: TestTenant;
beforeEach(async () => {
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation(() => undefined);
  for (const k of Object.keys(PAGES)) delete PAGES[k];
  Object.assign(PAGES, { dashboard: "<p>dashboard</p>", images: {}, home: "<p>home</p>", proof: "<p>proof</p>", notFound: "<p>no such page</p>", csp: { dashboard: "default-src 'none'", home: "default-src 'none'", proof: "default-src 'none'", notFound: "default-src 'none'" } });
  c = testCloud(); A = await c.tenant("alpha");
});
afterEach(() => { c.close(); vi.useRealTimers(); vi.restoreAllMocks(); });
const cloudOn = () => { c.env.decoys = decoysOf(ON)!; };
const cloud = (path: string, headers: Record<string, string> = PROBE, method = "GET") => c.fetch(`${ORIGIN}${path}`, { headers, method });

const pub = mkdtempSync(join(tmpdir(), "purser-decoys-"));
afterAll(() => { rmSync(pub, { recursive: true, force: true }); });

describe("no decoy is an address of a host", () => {
  it("with the decoys off, as they are unless switched on, each is the plain 404 of the site, of Purser Cloud and of the demo", async () => {
    const s = siteOf();
    for (const p of DOOR_PATHS) {
      // The site takes a slash off the end of an address, with a 301 to the same path, and there is nothing there either. An
      // address below /api/ that is none gets the relay's 401, as every one does without the viewer's key.
      const r = await s.ask(p), bare = p.replace(/\/$/, "");
      if (p.startsWith("/api/")) expect([p, await plain(r)]).toEqual([p, await plain(await s.ask("/api/none"))]);
      else expect([p, r.status, r.headers.get("location")]).toEqual(p === bare ? [p, 404, null] : [p, 301, bare]);
      expect(p === bare || DOOR_PATHS.includes(bare)).toBe(true);
      expect([p, (await cloud(p)).status]).toEqual([p, 404]);
    }
    c.env.noSamples = true;
    for (const p of DOOR_PATHS) expect([p, (await cloud(p)).status]).toEqual([p, 404]);
    c.close(); c = testCloud({ tryIt: { claude: false } });
    for (const p of DOOR_PATHS) expect([p, (await cloud(p)).status]).toEqual([p, 404]);
  });

  it("the Node host has no file at one, and takes the two settings and no other", async () => {
    const files = staticFiles(publicFolder(pub));
    for (const p of DOOR_PATHS) expect([p, await files.first(new Request(`${ORIGIN}${p}`)), (await files.fetch(new Request(`${ORIGIN}${p}`))).status]).toEqual([p, null, 404]);
    expect(readSettings(SETTINGS).worker).not.toHaveProperty("PURSER_DECOY_KEY");
    expect(decoysOf(readSettings({ ...SETTINGS, ...ON }).worker as Settings)).not.toBeNull();
    expect(decoysOf(readSettings({ ...SETTINGS, ...ON, PURSER_DECOYS_STOP: "1" }).worker as Settings)).toBeNull();
    expect(() => readSettings({ ...SETTINGS, PURSER_DECOY: SECRET })).toThrow(/PURSER_DECOY is no setting/);
  });

  it("no route of the API, no page, no well-known address, no probe of ours is one", () => {
    const real = [...ROUTES.map((r) => r.path.replace(/\{[^}]+\}/g, "bay-copy-1abc")), ...Object.keys(CONSOLE_PATHS), ...WORKER_FIRST.map((p) => p.replaceAll("*", "x")), ...SITEMAP_URLS.map((u) => new URL(u).pathname), ...UPTIME_TARGETS.map((t) => new URL(t.url).pathname),
      "/", "/health", "/health/live", "/robots.txt", "/sitemap.xml", "/llms.txt", "/inbox", "/tools/admin-key", "/try", "/status.json", "/favicon.ico", "/admin", "/admin/passkey", ...["security.txt", "change-password", "assetlinks.json", "apple-app-site-association", "openid-configuration", "agent-card.json", "mcp.json", "webauthn", "acme-challenge/x"].map((n) => `/.well-known/${n}`)];
    expect(real.length).toBeGreaterThan(400);
    for (const p of real) for (const q of [p, p.endsWith("/") ? p.slice(0, -1) : `${p}/`]) expect([q, placeOf(q)]).toEqual([q, null]);
    for (const p of DOOR_PATHS) expect(p).not.toMatch(/^\/(?:v1|\.well-known|mcp|oauth|hooks|-)(?:\/|$)/);
  });

  it("no code, page or check of ours names one", () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.name === "node_modules" ? [] : e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]);
    // A file on the runner's own disk that is looked at for keys, and the words of the firewall's rule: neither asks a site.
    const known = new Set(["src/ops/startGate.ts /.env", "src/ops/cloudSettings.ts /.env"]), named = new Set<string>();
    let seen = 0;
    for (const f of ["src", "cloud/src", "cloud/node-host", "cloud/scripts", "cloud/public", "worker/src", "scripts", ".github", "infra", "appliance", "ops", "examples"].flatMap(files)) {
      if (f.startsWith("src/decoys/") || !/\.(?:ts|tsx|js|mjs|py|sh|ya?ml|json|jsonc|html|bicep|conf|service)$/.test(f)) continue;
      for (const m of readFileSync(f, "utf8").matchAll(/(?<=["'`\s(=]|https?:\/\/[a-z0-9.-]{1,80}|\.(?:com|dev|site)|\})\/[A-Za-z0-9_.\-/]+/g)) { seen++; if (placeOf(m[0])) named.add(`${f} ${m[0]}`); }
    }
    expect(seen).toBeGreaterThan(20_000);
    expect([...named].filter((n) => !known.has(n))).toEqual([]);
  });
});

describe("with the decoys on, no real answer changes", () => {
  it("every GET route of the API, asked by nobody, by a key and by a session; and the console's pages", async () => {
    const paths = [...new Set([...ROUTES.filter((r) => r.method === "GET").map((r) => r.path.replace(/\{[^}]+\}/g, "x1")), ...Object.keys(CONSOLE_PATHS), "/", "/ask", "/admin/passkey", "/cfo-stop", "/favicon.svg", "/.well-known/security.txt", "/no-such-page", "/v1/.env", "/v1/nothing"])];
    const ask = async () => { const out: unknown[] = []; for (const p of paths) for (const h of [{}, { authorization: `Bearer ${A.key}` }, { authorization: `Bearer ${A.session}` }] as Record<string, string>[]) out.push([p, await plain(await cloud(p, { "user-agent": "python-requests/2.32.3", ...h }))]); return out; };
    // Twice without: the first sets off the refusals' own alarm, which /v1/health shows, and a read that lists the reads
    // before it tells itself apart by differing there already; of those only the status is compared.
    const first = await ask(), off = await ask();
    cloudOn();
    const on = await ask();
    expect(on.length).toBeGreaterThan(300);
    const grows = new Set(off.flatMap((x, n) => JSON.stringify(x) === JSON.stringify(first[n]) ? [] : [(x as [string])[0]]));
    expect(grows.size).toBeLessThan(12);
    const same = (x: unknown) => { const [p, a] = x as [string, Awaited<ReturnType<typeof plain>>]; return [p, grows.has(p) ? a.status : a]; };
    for (const [n, a] of on.entries()) expect(same(a)).toEqual(same(off[n]));
  }, 120_000);

  it("the site's pages, its machine addresses and what the relay answers", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-30T10:00:00Z") });
    const paths = ["/", "/home", "/proof", "/health", "/health/live", "/robots.txt", "/sitemap.xml", "/.well-known/security.txt", "/.well-known/api-catalog", "/auth.md", "/openapi.json", "/api/snapshot", "/api/approvals", "/api/security", "/api/none", "/api/internal2", "/favicon.svg", "/no-such-page", "/proof.md", "/status.json"];
    const off = siteOf(), on = siteOf(ON);
    for (const p of paths) expect([p, await plain(await on.ask(p))]).toEqual([p, await plain(await off.ask(p))]);
  });

  it("whoever signs in, says who they are or posts gets the 404 at a decoy too, word for word", async () => {
    const s = siteOf(), t = siteOf(ON);
    for (const h of [{ authorization: `Bearer ${A.key}` }, { authorization: `Bearer ${A.session}` }, { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" }, { "user-agent": "purser-status-check/1 (+/status)" }] as Record<string, string>[]) {
      delete c.env.decoys;
      const was = [await plain(await cloud("/.env", { ...PROBE, ...h })), await plain(await s.ask("/backup.sql", { ...PROBE, ...h })), await plain(await s.ask("/api/internal", { ...PROBE, ...h }))];
      cloudOn();
      expect([await plain(await cloud("/.env", { ...PROBE, ...h })), await plain(await t.ask("/backup.sql", { ...PROBE, ...h })), await plain(await t.ask("/api/internal", { ...PROBE, ...h }))]).toEqual(was);
      expect(was.slice(0, 2).map((r) => r.status)).toEqual([404, 404]);
    }
    expect((await cloud("/.env", PROBE, "POST")).status).toBe(405);
    expect((await t.ask("/backup.sql", PROBE, "POST")).status).toBe(404);
  });

  it("a maze that fails is the plain 404, on both", async () => {
    const broken = decoysOf(ON)!;
    vi.spyOn(broken as unknown as { make: () => Promise<never> }, "make").mockRejectedValue(new Error("broken"));
    c.env.decoys = broken;
    expect((await cloud("/.env")).status).toBe(404);
    expect(await (await siteOf(ON).ask("/.env")).text()).toContain("no such page");
  });
});

describe("Purser Cloud", () => {
  it("gives the page with its own headers, follows with a room, and tells the hour once it is over: the network, the path, the count, no alarm", async () => {
    cloudOn();
    const r = await cloud("/backup/");
    expect([r.status, r.headers.get("x-robots-tag"), r.headers.get("cache-control"), r.headers.get("x-frame-options"), !!r.headers.get("x-request-id")]).toEqual([200, "noindex, nofollow", "no-store", "DENY", true]);
    const rooms = roomsIn(await r.text()).slice(0, 24);
    for (const p of rooms) expect([p, (await cloud(p)).status]).toEqual([p, 200]);
    const log = () => c.env.sql.all<{ kind: string; ip: string; detail_json: string }>("SELECT kind, ip, detail_json FROM security_log WHERE kind IN ('decoy.followed', 'alarm.raised')");
    expect(await tellDecoys(c.env.sql, c.clock.now)).toEqual({ rows: 0, pages: 0 });
    const later = new Date(c.clock.now.getTime() + 3_600_000);
    expect(await tellDecoys(c.env.sql, later)).toEqual({ rows: 1, pages: 21 });
    expect(await tellDecoys(c.env.sql, later)).toEqual({ rows: 0, pages: 0 });
    expect((await log()).map((x) => ({ ...x, detail_json: JSON.parse(x.detail_json) as unknown }))).toEqual([{ kind: "decoy.followed", ip: "198.51.100.0/24", detail_json: { hour: "2026-11-08T12:00:00.000Z", path: "/backup/", pages: 21 } }]);
    const [counters] = [await c.env.sql.all<{ bucket: string }>("SELECT bucket FROM rate_hits WHERE bucket LIKE 'decoy%'")];
    expect(JSON.stringify(counters)).not.toContain("198.51.100.7");
  });

  it("a phrase from a page, tried at the API: refused as any unknown key and noted as one, one row for its network beside it, and no alarm or push for what anybody can set off", async () => {
    const pushed: string[] = [];
    c.env.outbound = async (url: string) => { pushed.push(url); return new Response("{}"); };
    c.env.operatorNtfy = { url: "https://ntfy.example.com/owner" };
    cloudOn();
    const [phrase, name] = PHRASE.exec(await (await cloud("/.env")).text())!;
    delete c.env.decoys;
    const before = await cloud("/v1/me", { ...PROBE, authorization: `Bearer ${phrase}` });
    cloudOn();
    const r = await cloud("/v1/me", { ...PROBE, authorization: `Bearer ${phrase}` });
    expect([r.status, ((await r.json()) as { error: string }).error]).toEqual([before.status, ((await before.json()) as { error: string }).error]);
    await cloud("/v1/admin/companies", { ...PROBE, authorization: `Bearer ${phrase}` });
    await cloud("/", { ...PROBE, authorization: `Basic ${btoa(`bay-count-02:${phrase}`)}` });
    const rows = await c.env.sql.all<{ detail_json: string; ip: string }>("SELECT detail_json, ip FROM security_log WHERE kind = 'decoy.tried'");
    expect(rows.map((x) => JSON.parse(x.detail_json) as unknown)).toEqual([{ phrase_id: name }]);
    // What the request was besides is noted as it always is: a phrase sent along hides no wrong key.
    expect(await c.env.sql.all("SELECT 1 FROM security_log WHERE kind = 'auth.failure' AND route = 'GET /v1/me'")).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain(phrase);
    expect(pushed).toEqual([]);
    expect(await c.env.sql.all("SELECT 1 FROM security_log WHERE kind IN ('alarm.raised', 'honeytoken.used')")).toEqual([]);
  });

  it("tried from ever more networks it is a hundred rows a day and still no alarm: the health page stays as it was", async () => {
    cloudOn();
    const [phrase] = PHRASE.exec(await (await cloud("/.env")).text())!;
    // At an address that refuses nobody, so that nothing but the phrase could be an alarm.
    for (let i = 0; i < 130; i++) await cloud("/", { ...PROBE, "cf-connecting-ip": `203.0.${i}.7`, authorization: `Bearer ${phrase}` });
    expect(await c.env.sql.all("SELECT 1 FROM security_log WHERE kind = 'decoy.tried'")).toHaveLength(100);
    expect(await c.env.sql.all("SELECT 1 FROM security_log WHERE kind IN ('alarm.raised', 'log.suppressed')")).toEqual([]);
  });

  it("a made-up phrase of the same shape is an ordinary wrong key", async () => {
    cloudOn();
    await cloud("/v1/me", { ...PROBE, authorization: "Bearer amber-fern-moss-4821+cedar-loam-wren" });
    expect(await c.env.sql.all("SELECT 1 FROM security_log WHERE kind = 'decoy.tried'")).toEqual([]);
  });
});

describe("the site", () => {
  it("gives the page before the relay is asked, and its relay tells each hour that is over, once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const s = siteOf(ON, "2026-12-30T10:00:00Z");
    const r = await s.ask("/api/internal");
    expect([r.status, r.headers.get("x-robots-tag"), r.headers.get("cache-control"), r.headers.get("content-type")]).toEqual([200, "noindex, nofollow", "no-store", "application/json; charset=utf-8"]);
    for (let i = 0; i < 10; i++) await s.ask("/old");
    const log = () => s.db.prepare("SELECT kind, ip, detail_json FROM sec_log").all() as { kind: string; ip: string; detail_json: string }[];
    await s.relay().securityShip();
    expect(log()).toEqual([]);
    vi.setSystemTime(new Date("2026-12-30T11:00:01Z"));
    await s.relay().securityShip(); await s.relay().securityShip();
    expect(log().map((x) => ({ ...x, detail_json: JSON.parse(x.detail_json) as unknown }))).toEqual([{ kind: "decoy.followed", ip: "198.51.100.0/24", detail_json: { hour: "2026-12-30T10:00:00.000Z", path: "/api/internal", pages: 11 } }]);
    expect(JSON.stringify(s.db.prepare("SELECT * FROM sec_counts").all())).not.toContain("198.51.100.7");
  });

  it("a phrase tried anywhere on it: one row for a network in an hour, no alarm and no message; the answer is what it was", async () => {
    const sent = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"));
    const s = siteOf({ ...ON, UPTIME_NTFY_URL: "https://ntfy.example.com/owner" }), off = siteOf();
    const [phrase, name] = PHRASE.exec(await (await s.ask("/config.old")).text())!;
    const h = { ...PROBE, authorization: `Bearer ${phrase}` };
    expect((await s.ask("/api/security", h)).status).toBe((await off.ask("/api/security", h)).status);
    await s.ask("/", h);
    await s.ask("/old", h);
    const rows = s.db.prepare("SELECT kind, detail_json FROM sec_log WHERE kind IN ('decoy.tried', 'honeytoken.used', 'alarm.raised')").all() as { kind: string; detail_json: string }[];
    expect(rows.map((r) => [r.kind, JSON.parse(r.detail_json) as unknown])).toEqual([["decoy.tried", { phrase_id: name }]]);
    expect(sent.mock.calls).toEqual([]);
    expect(JSON.stringify(rows)).not.toContain(phrase);
  });

  it("the stop wins at once", async () => {
    expect((await siteOf({ ...ON, PURSER_DECOYS_STOP: "1" }).ask("/backup.sql")).status).toBe(404);
  });
});
