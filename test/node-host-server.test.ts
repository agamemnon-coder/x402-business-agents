// The parts of Purser Cloud's Node server (cloud/node-host/), each on its own: what a client can and cannot make it
// believe, the settings it will not start without, the static files, the documents' files, the migrations, the clock of
// the crons and where it may call out to. The whole of it, in a process of its own: test/node-host-http.test.ts.
import dns from "node:dns";
import Database from "better-sqlite3";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { BlockList, connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { staticFiles } from "../cloud/node-host/assets.js";
import { DAILY_CRON, startCrons, type Daily } from "../cloud/node-host/crons.js";
import { fileD1 } from "../cloud/node-host/d1.js";
import { clientAddress, edgeLimit } from "../cloud/node-host/edge.js";
import { diskFiles } from "../cloud/node-host/files.js";
import { migrate } from "../cloud/node-host/migrations.js";
import { connector, PRIVATE } from "../cloud/node-host/outbound.js";
import { HttpHost, type Handler } from "../cloud/node-host/server.js";
import { keepOnly, readSettings, SECRETS, SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { EDGE_ASSETS, WORKER_FIRST } from "../cloud/src/edgeAssets.js";
import { GUARD_CRON } from "../cloud/src/guard.js";
import { RP_HOSTS } from "../cloud/src/hostOrigin.js";
import { r2Blobs } from "../cloud/src/store.js";
import { publicFolder, SETTINGS } from "./support/nodeHttpHost.js";
import { cloudWranglerConfig } from "./support/wranglerConfig.js";

const root = mkdtempSync(join(tmpdir(), "purser-node-server-"));
let n = 0;
const folder = () => { const d = join(root, `case-${++n}`); mkdirSync(d); return d; };
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const ORIGIN = "https://sandbox.example.test";
const list = (...ranges: [string, number][]) => { const b = new BlockList(); for (const [ip, bits] of ranges) b.addSubnet(ip, bits, ip.includes(":") ? "ipv6" : "ipv4"); return b; };
const PROXY = list(["127.0.0.0", 8], ["10.0.0.0", 8], ["fd00::", 8]);

describe("who is calling", () => {
  it("without a trusted proxy it is the other end of the connection, whatever x-forwarded-for says", () => {
    expect(clientAddress("203.0.113.9", "198.51.100.1", null)).toBe("203.0.113.9");
    expect(clientAddress("::ffff:203.0.113.9", undefined, null)).toBe("203.0.113.9");
    // One that is not on the list is not believed either.
    expect(clientAddress("203.0.113.9", "198.51.100.1", PROXY)).toBe("203.0.113.9");
  });
  it("behind a trusted proxy it is the last address that is not a proxy's; what the client wrote before it counts for nothing", () => {
    expect(clientAddress("10.0.0.4", "198.51.100.1", PROXY)).toBe("198.51.100.1");
    expect(clientAddress("10.0.0.4", "1.1.1.1, 8.8.8.8, 198.51.100.1", PROXY)).toBe("198.51.100.1");
    expect(clientAddress("::ffff:10.0.0.4", "1.1.1.1,198.51.100.1:55012, 10.0.0.9", PROXY)).toBe("198.51.100.1");
    expect(clientAddress("fd00::4", "[2001:DB8::7]:443", PROXY)).toBe("2001:db8::7");
  });
  it("is nobody, not a guess, where the proxy names no address", () => {
    for (const said of [undefined, "", "unknown", "1.1.1.1, unknown", "1.1.1.1,", "10.0.0.5", "fe80::1%eth0", "1.1.1.1 2.2.2.2"]) expect(clientAddress("10.0.0.4", said, PROXY), String(said)).toBeNull();
    expect(clientAddress(undefined, "1.1.1.1", PROXY)).toBeNull();
  });
});

const hosts: HttpHost[] = [];
afterEach(async () => { for (const h of hosts.splice(0)) await h.quiet(50); });
async function up(handler: Handler | null, o: { trusted?: BlockList | null; maxBody?: number; maxAtOnce?: number; maxPerClient?: number; stallMs?: number } = {}): Promise<{ port: number; http: HttpHost }> {
  const http = new HttpHost({ port: 0, address: "127.0.0.1", origin: ORIGIN, trusted: null, ...o });
  hosts.push(http);
  if (handler) http.serve(handler, async () => undefined);
  return { port: await http.listen(), http };
}
/** The bytes as they are, on a connection of its own; answers all that came back. */
const raw = (port: number, text: string): Promise<string> => new Promise((ok) => {
  let got = "";
  const c = connect(port, "127.0.0.1", () => c.write(text));
  c.on("data", (b) => { got += b.toString(); });
  c.on("close", () => { ok(got); });
  c.on("error", () => { ok(got); });
});

describe("what reaches the Worker", () => {
  const SPOOFED = ["CF-Connecting-IP: 6.6.6.6", "Cf-Connecting-Ip: 6.6.6.7", "CF-IPCountry: NL", "CF-Ray: 1234567890abcdef-AMS", "CF-Visitor: {\"scheme\":\"http\"}", "Cf-Access-Jwt-Assertion: a.b.c",
    "X-Forwarded-For: 6.6.6.6", "X-Forwarded-Host: evil.test", "X-Forwarded-Proto: http", "Forwarded: for=6.6.6.6;host=evil.test", "X-Real-IP: 6.6.6.6", "True-Client-IP: 6.6.6.6", "X-Client-IP: 6.6.6.6",
    "X-Original-URL: /v1/admin/companies", "X-Rewrite-URL: /v1/admin/companies", "X-MS-Client-Principal: e30=", "X-HTTP-Method-Override: DELETE", "X-Envoy-External-Address: 6.6.6.6"];

  it("a spoofed address, country, scheme, login and Host change nothing: the same request as without them", async () => {
    const seen: [string, Record<string, string>][] = [];
    const { port } = await up(async (r) => { seen.push([`${r.method} ${r.url}`, Object.fromEntries(r.headers)]); return new Response("ok"); });
    const ask = (host: string, more: string[]) => raw(port, [`GET /v1/health?a=1 HTTP/1.1`, `Host: ${host}`, "Accept: */*", ...more, "Connection: close", "", ""].join("\r\n"));
    await ask("sandbox.example.test", []);
    await ask("evil.test", SPOOFED);
    expect(seen[0]).toEqual([`GET ${ORIGIN}/v1/health?a=1`, { accept: "*/*", "cf-connecting-ip": "127.0.0.1" }]);
    expect(seen[1]).toEqual(seen[0]);
  });

  it("the address and the host come from ORIGIN: an absolute address, two slashes, an @ or dots lead to no other place", async () => {
    const seen: string[] = [];
    const { port } = await up(async (r) => { seen.push(r.url); return new Response("ok"); });
    const status = async (target: string) => (await raw(port, `GET ${target} HTTP/1.1\r\nHost: evil.test\r\nConnection: close\r\n\r\n`)).split(" ")[1];
    expect(await Promise.all(["http://evil.test/v1/health", "https://sandbox.example.test/", "*", "evil.test/x", "@evil.test/"].map(status))).toEqual(["400", "400", "400", "400", "400"]);
    expect(seen).toEqual([]);
    for (const t of ["//evil.test/x", "/\\evil.test/x", "/@evil.test/", "/../../v1/health"]) await status(t);
    expect(seen).toEqual([`${ORIGIN}//evil.test/x`, `${ORIGIN}//evil.test/x`, `${ORIGIN}/@evil.test/`, `${ORIGIN}/v1/health`]);
  });

  it("behind the trusted proxy the client's address is the one the proxy wrote; the client's own claim before it is not", async () => {
    const seen: (string | null)[] = [];
    const { port } = await up(async (r) => { seen.push(r.headers.get("cf-connecting-ip")); return new Response("ok"); }, { trusted: PROXY });
    const ask = (forwarded: string[]) => raw(port, ["GET / HTTP/1.1", "Host: x", "CF-Connecting-IP: 6.6.6.6", ...forwarded.map((f) => `X-Forwarded-For: ${f}`), "Connection: close", "", ""].join("\r\n"));
    await ask(["6.6.6.6, 198.51.100.1"]);
    await ask(["6.6.6.6", "198.51.100.1"]);
    await ask([]);
    expect(seen).toEqual(["198.51.100.1", "198.51.100.1", null]);
  });

  it("two requests in one, by two lengths or a length and chunks, are refused before the Worker", async () => {
    const seen: string[] = [];
    const { port } = await up(async (r) => { seen.push(r.url); return new Response("ok"); });
    for (const lengths of ["Content-Length: 4\r\nContent-Length: 40", "Content-Length: 4\r\nTransfer-Encoding: chunked"]) expect(await raw(port, `POST / HTTP/1.1\r\nHost: x\r\n${lengths}\r\n\r\n0\r\n\r\nGET /v1/admin HTTP/1.1\r\nHost: x\r\n\r\n`)).toMatch(/^HTTP\/1\.1 400 /);
    expect(seen).toEqual([]);
  });
});

describe("bodies", () => {
  it("one announced as too large is refused without the Worker; one that grows past the limit is cut off there, with 413", async () => {
    let asked = 0, read = 0;
    const { port } = await up(async (r) => { asked++; for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) read += c.byteLength; return new Response("ok"); }, { maxBody: 100_000 });
    expect(await raw(port, "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 100001\r\n\r\n")).toMatch(/^HTTP\/1\.1 413 /);
    expect(asked).toBe(0);
    const chunk = `${(10_000).toString(16)}\r\n${"x".repeat(10_000)}\r\n`;
    expect(await raw(port, `POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n${chunk.repeat(30)}0\r\n\r\n`)).toMatch(/^HTTP\/1\.1 413 /);
    expect(asked).toBe(1);
    expect(read).toBeLessThanOrEqual(100_000);
  });

  it("goes in as it arrives and out as it is made: neither side is held whole in memory", async () => {
    let pulled = 0;
    const PART = 64 * 1024, PARTS = 1_600;
    const { port } = await up(async (r) => (r.method === "POST"
      ? new Response((await (r.body as ReadableStream<Uint8Array>).getReader().read()).value!.slice(0, 5))
      : new Response(new ReadableStream({ pull(c) { if (pulled++ < PARTS) c.enqueue(new Uint8Array(PART)); else c.close(); } }))));
    // Answered on the first part, while the rest was never sent.
    const first = await new Promise<string>((ok) => {
      const q = request({ port, host: "127.0.0.1", method: "POST", headers: { "transfer-encoding": "chunked" } }, (r) => { r.on("data", (b: Buffer) => { ok(b.toString()); q.destroy(); }); });
      q.on("error", () => undefined);
      q.write("hello, and more later");
    });
    expect(first).toBe("hello");
    // 100 MB that the client does not read: only what the sockets hold was made.
    await new Promise<void>((ok) => { const q = request({ port, host: "127.0.0.1" }, (r) => { r.pause(); setTimeout(() => { q.destroy(); ok(); }, 300); }); q.on("error", () => undefined); q.end(); });
    expect(pulled).toBeLessThan(PARTS / 4);
  });

  it("two cookies stay two, an error inside says nothing of itself, and HEAD has no body", async () => {
    const { port } = await up(async (r) => {
      if (r.url.endsWith("/bad")) throw new Error("a secret detail");
      return new Response("body", { headers: [["set-cookie", "a=1"], ["set-cookie", "b=2"]] });
    });
    const get = (path: string, method = "GET") => raw(port, `${method} ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect((await get("/")).match(/set-cookie: \w=\d/gi)).toHaveLength(2);
    expect((await get("/", "HEAD")).split("\r\n\r\n")[1]).toBe("");
    const bad = await get("/bad");
    vi.restoreAllMocks();
    expect(bad).toMatch(/^HTTP\/1\.1 500 /);
    expect(bad).not.toContain("secret detail");
  });
});

describe("the health checks", () => {
  const get = async (port: number, path: string) => { const r = await raw(port, `GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`); return `${r.split(" ")[1]} ${r.split("\r\n\r\n")[1]}`; };
  it("say alive and not ready while it waits, and every other path is told to come back", async () => {
    const { port, http } = await up(null);
    expect([await get(port, "/-/live"), await get(port, "/-/ready")]).toEqual(["200 {\"state\":\"waiting\"}", "503 {\"state\":\"waiting\"}"]);
    expect(await get(port, "/v1/health")).toMatch(/^503 .*not_ready/);
    let lost = false;
    http.serve(async () => new Response("served"), async () => { if (lost) throw new Error("no lease"); });
    expect([await get(port, "/-/ready"), await get(port, "/")]).toEqual(["200 {\"state\":\"ready\"}", expect.stringMatching(/^200 /)]);
    lost = true;
    expect(await get(port, "/-/ready")).toMatch(/^503 /);
    lost = false;
    http.failed();
    expect([await get(port, "/-/live"), await get(port, "/-/ready")]).toEqual(["503 {\"state\":\"failed\"}", "503 {\"state\":\"failed\"}"]);
  });
  it("more requests at once than it takes: the next one is told so, and is not queued", async () => {
    let go = () => undefined as void;
    const held = new Promise<void>((ok) => { go = ok; });
    const { port } = await up(async () => { await held; return new Response("ok"); }, { maxAtOnce: 2 });
    const two = [get(port, "/"), get(port, "/")];
    await pause(100);
    expect(await get(port, "/")).toMatch(/^503 .*busy/);
    go();
    expect((await Promise.all(two)).map((r) => r.slice(0, 3))).toEqual(["200", "200"]);
  });
  /** Connections that ask `per` times each in one go and read nothing. */
  const greedy = (port: number, connections: number, per: number, path = "/big") => Array.from({ length: connections }, () => {
    const c = connect(port, "127.0.0.1");
    c.on("error", () => undefined); c.pause();
    c.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`.repeat(per));
    return c;
  });
  /** More than the machine's own buffers for a connection take in, so the client has to read. */
  const BIG = new Uint8Array(12_000_000);
  const page: Handler = async (r) => (r.url.endsWith("/big") ? new Response(BIG) : new Response("ok"));

  it("requests in line on a connection that closes are let go with it: the next one is served, and a stop does not wait for them", async () => {
    const { port, http } = await up(page, { maxAtOnce: 40, maxPerClient: 1_000 });
    for (let round = 0; round < 3; round++) { const held = greedy(port, 2, 20); await pause(150); for (const c of held) c.destroy(); await pause(100); }
    expect((await get(port, "/")).slice(0, 3)).toBe("200");
    const from = performance.now();
    await http.quiet(5_000);
    expect(performance.now() - from).toBeLessThan(1_000);
  });

  it("a client that does not read its answer is let go of after a while, with all it asked; one that reads slowly gets it whole", async () => {
    const { port } = await up(page, { maxAtOnce: 6, maxPerClient: 1_000, stallMs: 400 });
    const held = greedy(port, 3, 20), closed = held.map((c) => new Promise((ok) => { c.on("close", ok); }));
    await pause(100);
    expect(await get(port, "/")).toMatch(/^503 .*busy/);
    // A little at a time, for longer than a client that reads nothing is given.
    const slow = new Promise<number>((ok) => { const from = performance.now(); let n = 0; void (async () => {
      await pause(600);
      const q = request({ port, host: "127.0.0.1", path: "/big" }, (r) => { void (async () => { for await (const b of r) { n += (b as Buffer).length; await pause(4); } ok(n > 0 && performance.now() - from > 800 ? n : -1); })(); });
      q.end();
    })(); });
    await pause(1_000);
    expect((await get(port, "/")).slice(0, 3)).toBe("200");
    expect(await slow).toBe(BIG.byteLength);
    for (const c of held) c.resume();
    await Promise.all(closed);
  });

  it("an answer that takes long to make is not cut for it, nor the one in line behind it", async () => {
    const { port } = await up(async (r) => {
      if (r.url.endsWith("/later")) return new Response(new ReadableStream({ async start(c) { c.enqueue(new Uint8Array([49])); await pause(700); c.enqueue(new Uint8Array([50])); c.close(); } }));
      return page(r);
    }, { stallMs: 200 });
    const said = await raw(port, "GET /later HTTP/1.1\r\nHost: x\r\n\r\nGET /big HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
    expect(said.match(/HTTP\/1\.1 200/g)).toHaveLength(2);
    expect(said.length).toBeGreaterThan(BIG.byteLength);
  });

  it("one client has a part of the places, not all: it is told so, and another one is served", async () => {
    let go = () => undefined as void;
    const held = new Promise<void>((ok) => { go = ok; });
    const { port } = await up(async (r) => { if (r.url.endsWith("/wait")) await held; return new Response("ok"); }, { maxAtOnce: 100, maxPerClient: 4, trusted: PROXY });
    const from = (client: string, path: string) => raw(port, `GET ${path} HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: ${client}\r\nConnection: close\r\n\r\n`);
    const four = Array.from({ length: 4 }, (_, i) => from(`2001:db8:1:2::${i}`, "/wait"));
    await pause(100);
    // One /64 is one client, as everywhere in the cloud (cloud/src/netKey.ts).
    expect(await from("2001:db8:1:2::ffff", "/")).toMatch(/^HTTP\/1\.1 503 [\s\S]*busy/);
    expect(await from("2001:db8:1:3::1", "/")).toMatch(/^HTTP\/1\.1 200 /);
    go();
    for (const r of await Promise.all(four)) expect(r).toMatch(/^HTTP\/1\.1 200 /);
    expect(await from("2001:db8:1:2::ffff", "/")).toMatch(/^HTTP\/1\.1 200 /);
  });

  it("health checks and refusals in line behind an answer nobody reads take no place: another client is served", async () => {
    const { port } = await up(page, { maxAtOnce: 40, maxPerClient: 4, trusted: PROXY });
    const from = (client: string) => `Host: x\r\nX-Forwarded-For: ${client}\r\n`;
    for (const behind of ["/-/live", "/"]) {
      const c = connect(port, "127.0.0.1");
      c.on("error", () => undefined); c.pause();
      c.write(`GET /big HTTP/1.1\r\n${from("192.0.2.1")}\r\n`.repeat(4) + `GET ${behind} HTTP/1.1\r\n${from("192.0.2.1")}\r\n`.repeat(60));
      await pause(150);
      expect([behind, (await raw(port, `GET / HTTP/1.1\r\n${from("192.0.2.2")}Connection: close\r\n\r\n`)).split(" ")[1]]).toEqual([behind, "200"]);
      c.destroy();
      await pause(50);
    }
  });

  it("the count per address lets the limit through and no more, until its time is over, and remembers no more than it may", async () => {
    let t = 0;
    const e = edgeLimit({ limit: 2, periodMs: 100, keep: 2, now: () => t });
    const ask = async (key: string) => (await e.limit({ key })).success;
    expect([await ask("a"), await ask("a"), await ask("a"), await ask("b")]).toEqual([true, true, false, true]);
    t = 100;
    expect(await ask("a")).toBe(true);
    await ask("c"); await ask("d");
    expect([await ask("a"), await ask("a"), await ask("a")]).toEqual([true, true, false]);
  });
});

describe("the settings", () => {
  const refused = (env: Record<string, string | undefined>): string[] => { try { readSettings(env); return []; } catch (e) { if (!(e instanceof SettingsRefusedHere)) throw e; return e.problems; } };
  it("are enough as the tests have them, and hold what no environment changes", () => {
    const s = readSettings(SETTINGS);
    expect(s.worker).toMatchObject({ ENGINE_MODE: "test_money", DEPLOYMENT: "production", PURSER_PLAIN_FILES_REFUSED: "1", PURSER_DEK_CLASSICAL_REFUSED: "1" });
    expect(s).toMatchObject({ inEu: true, origin: SETTINGS.ORIGIN });
  });

  it.each(Object.keys(SECRETS))("without %s nothing starts, and the refusal names it alone", (name) => {
    for (const v of [undefined, "", "   "]) expect(refused({ ...SETTINGS, [name]: v })).toEqual([expect.stringMatching(new RegExp(`^${name} is not set`))]);
    const weak = "correct horse battery staple, forty-three characters";
    const said = refused({ ...SETTINGS, [name]: weak });
    expect(said).toEqual([expect.stringMatching(new RegExp(`^${name} is not 32 bytes`))]);
    expect(said.join()).not.toContain(weak);
  });

  it("two secrets that are the same are refused, by name and not by value", () => {
    const said = refused({ ...SETTINGS, PURSER_CLOUD_CHECKPOINT_PQ_KEY: SETTINGS.PURSER_CLOUD_CHECKPOINT_KEY });
    expect(said).toEqual(["PURSER_CLOUD_CHECKPOINT_PQ_KEY is the same as PURSER_CLOUD_CHECKPOINT_KEY: each is made on its own"]);
  });

  it("a live address of Purser's as ORIGIN or RP_ID is refused, however it is written", () => {
    for (const h of [...RP_HOSTS, "app.purseragent.com", "APP.purseragent.com", "app.purseragent.com.", "purseragent.com", "kit11.site", "new.purseragent.com"]) {
      const o = new URL(`https://${h}`);
      expect(refused({ ...SETTINGS, ORIGIN: o.origin, RP_ID: o.hostname }), h).toEqual([expect.stringMatching(/^ORIGIN is one of Purser's live/), expect.stringMatching(/^RP_ID is one of Purser's live/)]);
      expect(refused({ ...SETTINGS, RP_ID: h }), h).toEqual([expect.stringMatching(/^RP_ID is one of Purser's live/)]);
    }
    expect(refused({ ...SETTINGS, ORIGIN: "https://notpurseragent.com", RP_ID: "notpurseragent.com" })).toEqual([]);
    // What cloud/wrangler.jsonc and the try-it deployment have.
    for (const f of ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"]) { const { ORIGIN: o, RP_ID: r } = cloudWranglerConfig(f).vars; expect(refused({ ...SETTINGS, ORIGIN: o, RP_ID: r })).toHaveLength(2); }
  });

  it("an ORIGIN that is not a plain https address, or not RP_ID's, is refused; a local one may be http", () => {
    for (const o of ["http://sandbox.example.test", "https://sandbox.example.test/", "https://sandbox.example.test/x", "https://u:p@sandbox.example.test", "sandbox.example.test", "ftp://x"]) expect(refused({ ...SETTINGS, ORIGIN: o, RP_ID: "sandbox.example.test" }), o).toEqual(["ORIGIN is not a plain https address without a path"]);
    expect(refused({ ...SETTINGS, RP_ID: "test" })).toEqual(["RP_ID is not the host name in ORIGIN"]);
    expect(refused({ ...SETTINGS, ORIGIN: "http://localhost:8080", RP_ID: "localhost" })).toEqual([]);
  });

  it("a key of a bank, the gateway, the pilot inbox, a model or the emergency door is no setting here: refused by name", () => {
    const names = ["AIRWALLEX_API_KEY", "AIRWALLEX_OAUTH_CLIENT_ID", "AWX_GATEWAY", "PILOT_INBOX", "KIT11_ANTHROPIC_API_KEY", "METAL_API_KEY", "T0_API_KEY", "PURSER_OAUTH_CONNECT", "ENGINE_TEST_DEFAULTS", "ALERTS_LIVE_MONEY", "ADMIN_ACCESS_AUD", "ADMIN_TOKEN_SHA256", "PURSER_ENROLMENT_SEALKEY"];
    for (const name of names) expect(refused({ ...SETTINGS, [name]: "a value" })).toEqual([`${name} is no setting of this server`]);
    expect(refused({ ...SETTINGS, ENGINE_MODE: "live" })).toEqual(["ENGINE_MODE is fixed here and cannot be set to something else"]);
    expect(refused({ ...SETTINGS, DEPLOYMENT: "try" })).toEqual(["DEPLOYMENT is fixed here and cannot be set to something else"]);
  });

  it("an https ORIGIN without a trusted proxy is refused: something ends TLS in front, and every visitor would count as that one", () => {
    expect(refused({ ...SETTINGS, PURSER_TRUSTED_PROXIES: undefined })).toEqual([expect.stringMatching(/^PURSER_TRUSTED_PROXIES is not set/)]);
    expect(refused({ ...SETTINGS, PURSER_TRUSTED_PROXIES: undefined, ORIGIN: "http://localhost:8080", RP_ID: "localhost" })).toEqual([]);
    // The first start serves nobody.
    expect(() => readSettings({ ...SETTINGS, PURSER_TRUSTED_PROXIES: undefined }, { serves: false })).not.toThrow();
  });

  it("trusted proxies are addresses and ranges, never everybody", () => {
    expect(readSettings({ ...SETTINGS, PURSER_TRUSTED_PROXIES: "10.0.0.0/8, 127.0.0.1, fd00::/8" }).trusted?.check("10.1.2.3")).toBe(true);
    for (const v of ["everyone", "0.0.0.0/0", "::/0", "10.0.0.0/33", "10.0.0.0/8/8", "10.0.0/8", "proxy.internal"]) expect(refused({ ...SETTINGS, PURSER_TRUSTED_PROXIES: v }), v).toEqual([expect.stringMatching(/^PURSER_TRUSTED_PROXIES/)]);
  });

  it("a machine that is not said to be in the EU starts only where companies are not placed there", () => {
    expect(refused({ ...SETTINGS, PURSER_HOST_IN_EU: undefined })).toEqual([expect.stringMatching(/^PURSER_HOST_IN_EU is not yes/)]);
    expect(refused({ ...SETTINGS, PURSER_HOST_IN_EU: "no", ENGINE_JURISDICTION: "global" })).toEqual([]);
  });

  it("afterwards the process's environment holds nothing else: no code that reads it finds another key", () => {
    const env: Record<string, string | undefined> = { ...SETTINGS, PATH: "/bin", GITHUB_TOKEN: "x", AZURE_CLIENT_SECRET: "x", HTTPS_PROXY: "x", KUBERNETES_PORT: "x" };
    keepOnly(env, readSettings(env));
    expect(Object.keys(env).sort()).toEqual(["PATH", ...Object.keys(SECRETS), "ORIGIN", "RP_ID", "ENGINE_MODE", "DEPLOYMENT", "PURSER_PLAIN_FILES_REFUSED", "PURSER_DEK_CLASSICAL_REFUSED"].sort());
  });
});

/** One request, and what Cloudflare answers to it: test/cloud-node-host-assets-workerd.test.ts holds this list to Cloudflare's own runtime. */
describe("the static files", () => {
  const dir = publicFolder(join(root, "public"));
  writeFileSync(join(root, "outside.txt"), "outside");
  symlinkSync(join(root, "outside.txt"), join(dir, "link.txt"));
  const files = staticFiles(dir);
  const first = async (path: string, method = "GET", headers: Record<string, string> = {}) => files.first(new Request(ORIGIN + path, { method, headers }));

  it("each icon and logo is answered here, with its bytes, its type and the headers of cloud/public/_headers", async () => {
    for (const [path, a] of Object.entries(EDGE_ASSETS)) {
      const r = (await first(path))!;
      expect([path, r.status, Buffer.from(await r.arrayBuffer()).equals(Buffer.from(a.bytes()))]).toEqual([path, 200, true]);
      if (!path.endsWith(".ico")) expect(r.headers.get("content-type")).toBe(a.type);
      expect(Object.fromEntries(r.headers)).toMatchObject({ "x-content-type-options": "nosniff", "cache-control": "public, max-age=86400", "x-frame-options": "DENY", "content-security-policy": expect.stringContaining("default-src 'none'") as string });
    }
  });

  it("every path on the Worker's own list goes to the Worker, and so does every path without a file", async () => {
    for (const p of WORKER_FIRST) expect([p, await first(p.replaceAll("*", "x/y"))]).toEqual([p, null]);
    for (const p of ["/none", "/_headers", "/assets", "/assets/", "/favicon.svg/", "/FAVICON.svg", "/link.txt", "/%", "/assets/%00", "/favicon.svg%00"]) expect([p, await first(p)]).toEqual([p, null]);
    // The same list as Cloudflare is given.
    expect((cloudWranglerConfig() as unknown as { assets: { run_worker_first: string[] } }).assets.run_worker_first).toEqual([...WORKER_FIRST]);
  });

  it("no path leads out of the folder", async () => {
    for (const p of ["/../outside.txt", "/..%2foutside.txt", "/%2e%2e/outside.txt", "/%2e%2e%2foutside.txt", "/assets/..%2f..%2foutside.txt", "/..%5coutside.txt", "/..\\outside.txt", "//../outside.txt", `/${encodeURIComponent(join(root, "outside.txt"))}`, "/assets/%2e%2e%2f%2e%2e%2foutside.txt", "/link.txt"]) {
      expect([p, await first(p)]).toEqual([p, null]);
      expect([p, (await files.fetch(new Request(ORIGIN + p))).status]).toEqual([p, 404]);
    }
  });

  it("only GET and HEAD, an unchanged file is not sent again, and another spelling is sent to the plain one", async () => {
    const got = (await first("/favicon.svg"))!, etag = got.headers.get("etag")!;
    expect((await first("/favicon.svg", "POST"))!.status).toBe(405);
    const head = (await first("/favicon.svg", "HEAD"))!;
    expect([head.status, await head.text(), head.headers.get("etag")]).toEqual([200, "", etag]);
    for (const t of [etag, `W/${etag}`]) expect((await first("/favicon.svg", "GET", { "if-none-match": t }))!.status).toBe(304);
    for (const p of ["//favicon.svg", "/favicon%2Esvg"]) { const r = (await first(`${p}?a=1`))!; expect([r.status, r.headers.get("location")]).toEqual([307, "/favicon.svg?a=1"]); }
    expect((await first("/%2e%2e/favicon.svg"))!.status).toBe(200);
  });

  it("the Worker's binding gives it also the files that are never served", async () => {
    expect((await files.fetch(new Request(`${ORIGIN}/assets/sanctions-list.json`))).status).toBe(200);
    expect(await first("/assets/sanctions-list.json")).toBeNull();
    // Spelled another way it is still not handed out: it leads to the path the Worker answers.
    expect((await first("/assets/%73anctions-list.json"))!.headers.get("location")).toBe("/assets/sanctions-list.json");
  });

  it("a folder that is not whole, or a header rule it does not know, stops the start", () => {
    const less = join(folder(), "public");
    cpSync(dir, less, { recursive: true });
    writeFileSync(join(less, "_headers"), "/*\n  X-A: b\n/assets/*\n  X-C: d\n");
    expect(() => staticFiles(less)).toThrow("a line this server does not know");
    rmSync(join(less, "assets/pdfjs.mjs"));
    expect(() => staticFiles(less)).toThrow("not whole (/assets/pdfjs.mjs)");
  });
});

describe("the documents' files", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  it("behave as the cloud expects of R2: put, get, has, list, delete, and a replacement only of what was read", async () => {
    const b = r2Blobs(diskFiles(folder(), { create: true })), sha = "7ab7dd9c0c4c5c3a";
    await b.put("t_one/docs/a", bytes("first"), { kind: "document" });
    await b.put("t_one/docs/a/deeper", bytes("a key below another"));
    await b.put("t_two/docs/a", bytes("other company"));
    expect(new TextDecoder().decode((await b.get("t_one/docs/a"))!)).toBe("first");
    expect([await b.has!("t_one/docs/a"), await b.has!("t_one/docs"), await b.get("t_one/none")]).toEqual([true, false, null]);
    expect(await b.list("t_one/")).toEqual(["t_one/docs/a", "t_one/docs/a/deeper"]);
    expect(await b.list("t_one/docs/a/d")).toEqual(["t_one/docs/a/deeper"]);
    expect(await b.list("t_")).toHaveLength(3);
    const { createHash } = await import("node:crypto"), was = createHash("sha256").update("first").digest("hex");
    await b.put("t_one/copy", bytes("second"));
    expect(await b.swap!("t_one/copy", "t_one/docs/a", sha)).toBe(false);
    expect(await b.swap!("t_one/copy", "t_one/docs/a", was)).toBe(true);
    expect(new TextDecoder().decode((await b.get("t_one/docs/a"))!)).toBe("second");
    await b.delete("t_one/docs/a"); await b.delete("t_one/docs/a");
    expect(await b.list("t_one/")).toEqual(["t_one/copy", "t_one/docs/a/deeper"]);
  });

  it("of two writes that ask for the same version one is written", async () => {
    const d = diskFiles(folder(), { create: true });
    await d.put("k", bytes("0"));
    const { etag } = (await d.get("k"))!;
    const said = await Promise.all(["1", "2", "3"].map((v) => d.put("k", bytes(v), { onlyIf: { etagMatches: etag! } })));
    expect(said.filter((x) => x !== null)).toHaveLength(1);
    expect(new TextDecoder().decode(await (await d.get("k"))!.arrayBuffer())).toBe("1");
  });

  it("a key that is a way out of the folder is refused, and nothing is written", async () => {
    const at = folder(), d = diskFiles(join(at, "files"), { create: true });
    for (const k of ["../x", "a/../../x", "a/..", "/etc/x", "a//b", "", ".", "a\\b", "a\0b", "a b", "=a", "x".repeat(300)]) {
      await expect(d.put(k, bytes("x")), JSON.stringify(k)).rejects.toThrow("not a key of this store");
      await expect(d.get(k), JSON.stringify(k)).rejects.toThrow("not a key of this store");
    }
    expect(readdirSync(at)).toEqual(["files"]);
    expect((await d.list({ prefix: "" })).objects).toEqual([]);
  });

  it("a folder that is gone is refused, not made anew", () => {
    const at = folder();
    expect(() => diskFiles(at)).toThrow("the documents' folder is gone, and it was here before");
    expect(readdirSync(at)).toEqual([]);
  });

  it("what a process that died left half written is cleared at the next start, and was never a file", async () => {
    const at = folder(), d = diskFiles(at, { create: true });
    await d.put("whole", bytes("x"));
    writeFileSync(join(at, "unfinished", "half"), "ha");
    const again = diskFiles(at);
    expect(readdirSync(join(at, "unfinished"))).toEqual([]);
    expect((await again.list({ prefix: "" })).objects).toEqual([{ key: "whole" }]);
  });
});

describe("the migrations", () => {
  const cloud = () => { const db = new Database(":memory:"); db.pragma("foreign_keys = ON"); return { db, d1: fileD1(db, () => undefined) }; };
  const dir = (files: Record<string, string>) => { const d = folder(); for (const [f, sql] of Object.entries(files)) writeFileSync(join(d, f), sql); return d; };
  const tables = (db: Database.Database) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);

  it("the cloud's own all run once, in order, with a line each; a second start runs none", async () => {
    const { db, d1 } = cloud(), all = readdirSync("cloud/migrations").filter((f) => f.endsWith(".sql")).sort();
    expect(await migrate(d1, "cloud/migrations")).toEqual(all);
    expect((db.prepare("SELECT name FROM _node_migrations ORDER BY name").all() as { name: string }[]).map((r) => r.name)).toEqual(all);
    expect(await migrate(d1, "cloud/migrations")).toEqual([]);
  });

  it("one that fails halfway leaves nothing of itself, keeps the ones before it, and is run again whole once it is right", async () => {
    const { db, d1 } = cloud(), d = dir({ "0001_a.sql": "CREATE TABLE a (x);", "0002_b.sql": "CREATE TABLE b (x);\nINSERT INTO b VALUES (1);\nINSERT INTO none VALUES (1);", "0003_c.sql": "CREATE TABLE c (x);" });
    await expect(migrate(d1, d)).rejects.toThrow("the migration 0002_b.sql failed, and nothing of it was written");
    expect(db.inTransaction).toBe(false);
    expect(tables(db)).toEqual(["_node_migrations", "a"]);
    writeFileSync(join(d, "0002_b.sql"), "CREATE TABLE b (x);");
    expect(await migrate(d1, d)).toEqual(["0002_b.sql", "0003_c.sql"]);
  });

  it("a trigger with semicolons of its own runs whole, and a later file with a lower number runs too", async () => {
    const { db, d1 } = cloud(), d = dir({ "0002_a.sql": "CREATE TABLE a (x);\nCREATE TRIGGER t BEFORE DELETE ON a BEGIN SELECT 1; SELECT RAISE(ABORT, 'kept'); END; -- the end; or not\n/* ; */ INSERT INTO a VALUES ('a; b')" });
    await migrate(d1, d);
    expect(db.prepare("SELECT x FROM a").all()).toEqual([{ x: "a; b" }]);
    expect(() => db.exec("DELETE FROM a")).toThrow("kept");
    writeFileSync(join(d, "0001_z.sql"), "CREATE TABLE z (x)");
    expect(await migrate(d1, d)).toEqual(["0001_z.sql"]);
  });

  it("a file changed after it ran, a line without its file, tables without a list, and no files at all: refused, nothing changed", async () => {
    const { db, d1 } = cloud(), d = dir({ "0001_a.sql": "CREATE TABLE a (x);", "0002_b.sql": "CREATE TABLE b (x);" });
    await migrate(d1, d);
    writeFileSync(join(d, "0001_a.sql"), "CREATE TABLE a (x, y);");
    writeFileSync(join(d, "0003_c.sql"), "CREATE TABLE c (x);");
    await expect(migrate(d1, d)).rejects.toThrow("0001_a.sql was changed after it ran here");
    rmSync(join(d, "0001_a.sql"));
    await expect(migrate(d1, d)).rejects.toThrow("made by a newer program: it has run 0001_a.sql");
    expect(tables(db)).toEqual(["_node_migrations", "a", "b"]);
    const old = cloud();
    old.db.exec("CREATE TABLE tenants (id)");
    await expect(migrate(old.d1, "cloud/migrations")).rejects.toThrow("no list of the migrations");
    await expect(migrate(cloud().d1, folder())).rejects.toThrow("no migrations were found");
  });
});

describe("the two crons", () => {
  const at = (s: string) => Date.parse(`2026-12-${s}Z`);
  function clock(from: string, kept: string | Daily | null = null) {
    const ran: string[] = [], o = { t: at(from), day: typeof kept === "string" ? { day: kept, starts: 1, done: true } : kept, hold: null as Promise<void> | null };
    const crons = startCrons({ now: () => o.t, everyMs: 3_600_000, kept: async () => o.day, keep: async (d) => { o.day = d; }, run: async (c) => { ran.push(`${new Date(o.t).toISOString().slice(8, 16)} ${c}`); await o.hold; } });
    return { ran, o, to: async (s: string) => { o.t = at(s); await crons.tick(); await pause(0); }, stop: () => crons.stop() };
  }
  it("are the ones the Worker is deployed with", () => {
    expect((cloudWranglerConfig() as unknown as { triggers: { crons: string[] } }).triggers.crons).toEqual([DAILY_CRON, GUARD_CRON]);
  });
  it("the guard at every five minutes, the daily run at 03:17 once, and none on a first start", async () => {
    const c = clock("29T03:00:10");
    await pause(0);
    for (let m = 1; m <= 25; m++) await c.to(`29T03:${String(m).padStart(2, "0")}:10`);
    c.stop();
    expect(c.ran).toEqual(["29T03:05 " + GUARD_CRON, "29T03:10 " + GUARD_CRON, "29T03:15 " + GUARD_CRON, "29T03:17 " + DAILY_CRON, "29T03:20 " + GUARD_CRON, "29T03:25 " + GUARD_CRON]);
  });
  it("a host that was down at 03:17 runs that day's when it is back, once", async () => {
    const c = clock("29T09:00:00", "2026-12-28");
    await pause(5);
    await c.to("29T09:01:00");
    c.stop();
    expect(c.ran).toEqual(["29T09:00 " + DAILY_CRON]);
    expect(c.o.day).toEqual({ day: "2026-12-29", starts: 1, done: true });
  });
  it("a stop is given the runs under way to wait for, and starts none after it", async () => {
    const c = clock("29T12:00:00", "2026-12-29");
    await pause(0);
    let end = () => undefined as void, over = false;
    c.o.hold = new Promise<void>((ok) => { end = ok; });
    await c.to("29T12:05:00");
    const stopped = c.stop().then(() => { over = true; });
    await pause(20);
    expect(over).toBe(false);
    end();
    await stopped;
    c.o.hold = null;
    await c.to("30T03:20:00");
    expect(c.ran.map((r) => r.slice(3, 8))).toEqual(["12:05"]);
  });

  it("a daily run that was cut off is started again by the next host that day, three times at most; one that failed again after an hour", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cut: Daily = { day: "2026-12-29", starts: 1, done: false };
    const c = clock("29T03:19:00", cut);
    await pause(5);
    expect([c.ran, c.o.day]).toEqual([["29T03:19 " + DAILY_CRON], { ...cut, starts: 2, done: true }]);
    await c.stop();
    const often = clock("29T03:19:00", { ...cut, starts: 3 });
    await pause(5);
    expect(often.ran).toEqual([]);
    await often.to("30T03:18:00");
    expect(often.ran).toContain("30T03:18 " + DAILY_CRON);
    await often.stop();
    const bad = clock("29T03:16:00", "2026-12-28");
    await pause(0);
    bad.o.hold = Promise.reject(new Error("it failed")); bad.o.hold.catch(() => undefined);
    await bad.to("29T03:17:00"); await pause(5); await bad.to("29T03:18:00");
    expect(bad.o.day).toEqual({ ...cut });
    bad.o.hold = null;
    await bad.to("29T04:18:00"); await pause(5);
    expect(bad.ran.filter((r) => r.endsWith(DAILY_CRON)).map((r) => r.slice(3, 8))).toEqual(["03:17", "04:18"]);
    expect(bad.o.day).toEqual({ ...cut, starts: 2, done: true });
    await bad.stop(); vi.restoreAllMocks();
  });

  it("a run that is still going keeps its next turn; one that fails keeps nothing else from running", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined);
    const c = clock("29T12:00:00", "2026-12-29");
    await pause(0);
    let fail = () => undefined as void;
    c.o.hold = new Promise<void>((_ok, no) => { fail = () => { no(new Error("it failed")); }; });
    await c.to("29T12:05:00"); await c.to("29T12:10:00");
    fail(); c.o.hold = null;
    await pause(5);
    await c.to("29T12:15:00");
    c.stop(); vi.restoreAllMocks();
    expect(c.ran.map((r) => r.slice(3, 8))).toEqual(["12:05", "12:15"]);
  });
});

describe("where it may call out to", () => {
  it("never this machine, a private network or the metadata service, by address or by a name that leads there; also over TLS", async () => {
    let reached = 0;
    const server = createServer((_q, r) => { reached++; r.end("inside"); });
    server.on("connection", () => { reached++; });
    await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
    const { port } = server.address() as AddressInfo;
    const open = (list: BlockList, hostname: string, protocol: string) => new Promise<string>((ok) => { connector(list, 2_000)({ hostname, port: String(port), protocol }, (e, s) => { s?.destroy(); ok(e ? String((e as { code?: string }).code ?? e.message) : "open"); }); });
    for (const protocol of ["http:", "https:"]) for (const h of ["127.0.0.1", "localhost", "[::1]", "[::ffff:127.0.0.1]"]) expect([protocol, h, await open(PRIVATE, h, protocol)]).toEqual([protocol, h, "ERR_IP_BLOCKED"]);
    expect(reached).toBe(0);
    for (const ip of ["169.254.169.254", "168.63.129.16", "10.1.2.3", "172.20.0.1", "192.168.1.1", "100.100.0.1", "0.0.0.0", "fd00::1", "fe80::1", "::1"]) expect([ip, PRIVATE.check(ip, ip.includes(":") ? "ipv6" : "ipv4")]).toEqual([ip, true]);
    for (const ip of ["1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700::1111"]) expect([ip, PRIVATE.check(ip, ip.includes(":") ? "ipv6" : "ipv4")]).toEqual([ip, false]);
    expect(await open(new BlockList(), "localhost", "http:")).toBe("open");
    server.close();
  });

  it("Node's own fetch goes through that, on a redirect too, and still checks a certificate and its name", async () => {
    const at = folder();
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(at, "key"), "-out", join(at, "cert")], { stdio: "ignore" });
    // A process of its own: it changes where every fetch of the process goes.
    writeFileSync(join(at, "ask.mts"), `
      import { createServer } from "node:https"; import { readFileSync } from "node:fs"; import { BlockList } from "node:net";
      import { onlyPublicAddresses, PRIVATE } from ${JSON.stringify(resolve("cloud/node-host/outbound.ts"))};
      const s = createServer({ key: readFileSync(${JSON.stringify(join(at, "key"))}), cert: readFileSync(${JSON.stringify(join(at, "cert"))}) }, (q, r) => { if (q.url === "/away") { r.writeHead(302, { location: "https://[::1]:" + s.address().port + "/" }); r.end(); } else r.end("inside"); });
      s.listen(0, "127.0.0.1", async () => {
        const ask = (u) => fetch(u.replace("PORT", s.address().port)).then((r) => r.text(), (e) => String(e.cause?.code ?? e));
        const v6 = new BlockList(); v6.addAddress("::1", "ipv6");
        await onlyPublicAddresses(v6, null);
        const said = [await ask("https://localhost:PORT/"), await ask("https://localhost:PORT/away"), await ask("https://127.0.0.1:PORT/")];
        await onlyPublicAddresses(PRIVATE);
        console.log(JSON.stringify([...said, await ask("https://localhost:PORT/"), await ask("http://127.0.0.1:PORT/")]));
        process.exit(0);
      });`);
    // localhost with the addresses the test names, in that order: a machine may know one or two, and a stranger chooses his own.
    writeFileSync(join(at, "names.cjs"), `const dns = require("node:dns"), real = dns.lookup, all = process.env.ORDER.split(",").map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
      dns.lookup = (h, o, cb) => h !== "localhost" ? real.call(dns, h, o, cb) : void process.nextTick(() => o.all ? cb(null, all) : cb(null, all[0].address, all[0].family));`);
    const ask = (env: Record<string, string>, order = "127.0.0.1") => JSON.parse(execFileSync(process.execPath, ["--require", join(at, "names.cjs"), "--import", "tsx", join(at, "ask.mts")], { env: { PATH: process.env.PATH!, ORDER: order, ...env }, encoding: "utf8" })) as string[];
    expect(ask({ NODE_EXTRA_CA_CERTS: join(at, "cert") })).toEqual(["inside", "ERR_IP_BLOCKED", "ERR_TLS_CERT_ALTNAME_INVALID", "ERR_IP_BLOCKED", "ERR_IP_BLOCKED"]);
    expect(ask({})[0]).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
    // The first address is refused by the rule, or nobody answers there: the second is asked, and the process lives.
    for (const order of ["::1,127.0.0.1", "127.0.0.2,127.0.0.1", "127.0.0.1,::1"]) expect([order, ask({ NODE_EXTRA_CA_CERTS: join(at, "cert") }, order)]).toEqual([order, ["inside", "ERR_IP_BLOCKED", "ERR_TLS_CERT_ALTNAME_INVALID", "ERR_IP_BLOCKED", "ERR_IP_BLOCKED"]]);
  }, 60_000);

  it("a name whose first address is dead and whose second is on the list reaches nobody", async () => {
    let reached = 0;
    const server = createServer((_q, r) => { r.end("inside"); }).on("connection", () => { reached++; });
    await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
    const { port } = server.address() as AddressInfo, list = new BlockList();
    list.addAddress("127.0.0.1");
    const all = [{ address: "127.0.0.2", family: 4 }, { address: "127.0.0.1", family: 4 }];
    const names = vi.spyOn(dns, "lookup").mockImplementation(((_h: string, _o: object, cb: (e: null, a: typeof all) => void) => { process.nextTick(cb, null, all); }) as never);
    for (const protocol of ["http:", "https:"]) expect(await new Promise((ok) => { connector(list, 2_000)({ hostname: "two.example", port: String(port), protocol }, (e, s) => { s?.destroy(); ok(e ? "refused" : "open"); }); })).toBe("refused");
    expect(names).toHaveBeenCalledTimes(2);
    expect(reached).toBe(0);
    names.mockRestore();
    server.close();
  });

  it("a Node whose fetch does not take that rule starts nothing: it is tried on this machine's own address first", () => {
    const program = `
      import { onlyPublicAddresses } from "./cloud/node-host/outbound.ts";
      await (await fetch("data:,")).arrayBuffer();
      const at = Symbol.for("undici.globalDispatcher.1"), Real = globalThis[at].constructor;
      // As a Node would be that has an Agent and does not ask it, or asks it only for plain http.
      const make = (o) => process.env.HOW === "never" ? {} : { connect: (to, done) => (to.protocol === "http:" ? o.connect(to, done) : done(Object.assign(new Error("tried"), { code: "WENT_OUT" }), null)) };
      class Agent extends Real { constructor(o) { super(make(o)); } }
      globalThis[at] = new Agent({});
      await onlyPublicAddresses().then(() => console.log("STARTS"), (e) => console.log(e.message));`;
    const said = (HOW: string) => execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program], { env: { PATH: process.env.PATH!, HOW }, encoding: "utf8" });
    for (const how of ["never", "http only"]) expect([how, said(how)]).toEqual([how, expect.stringContaining("does not keep this server's calls away from this machine") as string]);
  }, 30_000);
});

it("the Worker's code does not import the server, and the server is not in its bundle's folder", () => {
  expect(existsSync("cloud/node-host/main.ts")).toBe(true);
  for (const f of ["cloud/src/entry.ts", "cloud/src/worker.ts"]) expect(readFileSync(f, "utf8")).not.toContain("node-host");
});
