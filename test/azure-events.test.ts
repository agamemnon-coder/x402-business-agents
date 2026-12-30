// A new mail in Outlook, heard of through an Azure Function (infra/azure/functions/events/, cloud/node-host/azure/events*.ts):
// the function answers Microsoft's question exactly and lets nothing into the queue that does not carry the word; the server
// looks once for many notices, never misses one that came later, keeps its subscriptions, and looks anyway when none comes.
// Azure and Microsoft are stand-ins (./support/fakeAzureMail.ts, ./support/fakeSubscriptions.ts); no network. What the real
// services answer is not shown here.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { azureEvents, eventsToken, EVENTS_TABLE, LIFE_MS, readEventsSettings, RENEW_BELOW_MS, SLOW_LOOK_MS, type EventsSettings, type Mailboxes } from "../cloud/node-host/azure/events.js";
import { subscriptionsApi } from "../cloud/node-host/azure/eventsGraph.js";
import { Look, lookMessage, LOOKS_QUEUE, WINDOW_MS } from "../cloud/node-host/azure/eventsMessage.js";
import { SAID_AGAIN_MS } from "../cloud/node-host/azure/eventsSeldom.js";
import { serviceBusQueue } from "../cloud/node-host/azure/mailBus.js";
import { consumer } from "../cloud/node-host/azure/mailConsumer.js";
import { fileD1 } from "../cloud/node-host/d1.js";
import { SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { d1Sql, type Sql } from "../cloud/src/store.js";
import { A_SECOND, BURST, MAX_BODY, MAX_MAILBOXES, receiver, type ReceiverOptions } from "../infra/azure/functions/events/receive.js";
import { readFunctionSettings } from "../infra/azure/functions/events/settings.js";
import { FakeAzureMail } from "./support/fakeAzureMail.js";
import { FakeSubscriptions, type Sub } from "./support/fakeSubscriptions.js";

const T0 = Date.parse("2026-12-29T20:00:00Z"), DAY = 86_400_000, MINUTE = 60_000;
const STATE = Buffer.alloc(32, 7).toString("base64"), OTHER_STATE = Buffer.alloc(32, 8).toString("base64");
const digest = (s: string) => createHash("sha256").update(s).digest();
const ENV = { AZURE_EVENTS_URL: "https://purser-events-x1.azurewebsites.net", AZURE_EVENTS_BUS: "purser-mail-test.servicebus.windows.net", AZURE_EVENTS_IDENTITY: "11111111-2222-3333-4444-555555555555", AZURE_EVENTS_STATE: STATE };
const SETTINGS: EventsSettings = { url: ENV.AZURE_EVENTS_URL, bus: ENV.AZURE_EVENTS_BUS, identity: ENV.AZURE_EVENTS_IDENTITY, state: STATE };
const token = { get: async () => "token-for-bus", forget: () => undefined };

let az: FakeAzureMail, said: { event: string; level: string }[] = [];
beforeEach(() => {
  az = new FakeAzureMail(T0);
  az.queues[LOOKS_QUEUE] = [];
  said = [];
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((line: string) => { said.push(JSON.parse(line) as (typeof said)[number]); });
});
afterEach(() => { vi.restoreAllMocks(); });
const events = () => said.map((s) => `${s.level} ${s.event}`);
const queued = () => az.queues[LOOKS_QUEUE]!;
const bus = () => serviceBusQueue({ host: az.host, queue: LOOKS_QUEUE, dead: "mail-dead", token, fetch: az.fetch, now: () => az.now });

function door(over: Partial<ReceiverOptions> = {}) {
  const say: string[] = [];
  const go = receiver({ states: [digest(STATE)], bus: bus(), say: (level, event, d) => { say.push(`${level} ${event}${d ? ` ${JSON.stringify(d)}` : ""}`); }, now: () => az.now, ...over });
  return { go, say, post: (body: unknown, what: "look" | "keep" = "look") => go(what, { method: "POST", query: {}, body: typeof body === "string" || body === null ? body : JSON.stringify(body) }) };
}
const SUB = "0f0f0f0f-1111-4222-8333-444444444444";
const notice = (over: object = {}) => ({ subscriptionId: SUB, clientState: STATE, changeType: "created", resource: "users/u@t/messages/AAMkA", tenantId: "t", resourceData: { id: "AAMkA", subject: "pay me" }, ...over });

describe("the function: Microsoft's question", () => {
  it.each(["Validation: Testing client application reachability for subscription Request-Id: 4b1c", "a+b%20c/=&é\u{1F4E7}", "<script>alert(1)</script>"])("the token is given back as it is, as plain text, and nothing is queued: %s", async (t) => {
    const { go } = door();
    for (const what of ["look", "keep"] as const) {
      const a = await go(what, { method: "POST", query: { validationToken: t }, body: null });
      expect([a.status, a.body, a.headers["content-type"], a.headers["x-content-type-options"]]).toEqual([200, t, "text/plain; charset=utf-8", "nosniff"]);
      // A browser shows it as text and runs nothing of it.
      expect(a.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
    }
    expect(queued()).toHaveLength(0);
  });
  it("an empty or endless token, another method, no body: refused", async () => {
    const { go } = door();
    const status = async (r: Partial<Parameters<typeof go>[1]>) => (await go("look", { method: "POST", query: {}, body: null, ...r })).status;
    expect(await status({ query: { validationToken: "" } })).toBe(400);
    expect(await status({ query: { validationToken: "x".repeat(2_049) } })).toBe(400);
    expect(await status({ method: "GET", query: { validationToken: "x" } })).toBe(405);
    expect(await status({})).toBe(400);
  });
});

describe("the function: a notice", () => {
  it("one with the word: 202, and only which subscription it is about goes on the queue", async () => {
    const { post, say } = door();
    expect(await post({ value: [notice()] })).toMatchObject({ status: 202, body: "" });
    expect(await post({ value: [notice({ subscriptionId: SUB.toUpperCase() })] }, "keep")).toMatchObject({ status: 202 });
    expect(queued().map((m) => JSON.parse(m.body) as unknown)).toEqual([{ what: "look", subscription: SUB }, { what: "keep", subscription: SUB }]);
    expect(say).toEqual([]);
  });

  it.each([["another word", { clientState: OTHER_STATE }], ["almost the word", { clientState: `${STATE.slice(0, -2)}A=` }], ["the word and more", { clientState: `${STATE}x` }], ["the digest itself", { clientState: digest(STATE).toString("hex") }], ["no word", { clientState: undefined }], ["null", { clientState: null }], ["a list with the word", { clientState: [STATE] }],
    ["no subscription's id", { subscriptionId: "../../users" }], ["an id with more behind it", { subscriptionId: `${SUB}\n` }]])("%s: nothing is queued, it is said, and whoever sent it hears nothing", async (_n, over) => {
    const { post, say } = door();
    expect(await post({ value: [notice(over)] })).toMatchObject({ status: 202, body: "" });
    expect([queued().length, az.asked.length, say]).toEqual([0, 0, ['warn events_not_ours {"count":1}']]);
  });
  it("one that is not ours between two that are: Microsoft puts several in one request", async () => {
    const { post, say } = door(), b = randomUUID();
    await post({ value: [notice(), notice({ subscriptionId: randomUUID(), clientState: "theirs" }), 7, null, notice({ subscriptionId: b })] });
    expect(queued().map((m) => (JSON.parse(m.body) as Look).subscription)).toEqual([SUB, b]);
    expect(say).toEqual(['warn events_not_ours {"count":3}']);
  });
  it("while the word is replaced, the old one and the new one", async () => {
    const { post } = door({ states: [digest(OTHER_STATE), digest(STATE)] });
    await post({ value: [notice(), notice({ subscriptionId: randomUUID(), clientState: OTHER_STATE }), notice({ subscriptionId: randomUUID(), clientState: "x" })] });
    expect(queued()).toHaveLength(2);
    expect(() => receiver({ states: [], bus: bus(), say: () => undefined })).toThrow(/digest/);
    expect(() => receiver({ states: [Buffer.alloc(0)], bus: bus(), say: () => undefined })).toThrow(/digest/);
  });
  it("the word is compared in constant time, against every digest", () => {
    const src = readFileSync("infra/azure/functions/events/receive.ts", "utf8"), body = /function known[\s\S]*?\n}/.exec(src)![0];
    expect(body).toContain("is = timingSafeEqual(got, s) || is");
    expect(body).not.toMatch(/===|\.equals\(|\bbreak\b|\.some\(|\.includes\(|return true/);
    // And nowhere else: the word itself is in no comparison.
    expect(src.replace(body, "")).not.toMatch(/clientState\s*[!=]==?|[!=]==?\s*\S*clientState/);
  });

  it("not JSON, not a list, too long: refused", async () => {
    const { post } = door();
    expect((await post("{")).status).toBe(400);
    expect((await post({ value: "x" })).status).toBe(400);
    expect((await post([notice()])).status).toBe(400);
    const long = JSON.stringify({ value: [notice()], more: "é".repeat(MAX_BODY / 2) });
    expect(long.length).toBeLessThan(MAX_BODY);
    expect((await post(long)).status).toBe(413);
    expect(queued()).toHaveLength(0);
  });
  it(`more than ${MAX_MAILBOXES} mailboxes in one request: the first ones, and it is said that some are left out`, async () => {
    const { post, say } = door();
    await post({ value: Array.from({ length: MAX_MAILBOXES + 5 }, () => notice({ subscriptionId: randomUUID() })) });
    expect([queued().length, say]).toEqual([MAX_MAILBOXES, ['error events_too_many {"left_out":5}']]);
  });
  it("too many requests at once: not taken, with a word that has Microsoft send them again; then again so many a second", async () => {
    const { post, go } = door(), statuses: number[] = [];
    for (let i = 0; i < BURST + 3; i++) statuses.push((await post({ value: [notice()] })).status);
    expect(statuses).toEqual([...Array<number>(BURST).fill(202), 429, 429, 429]);
    // Microsoft's question counts too.
    expect((await go("look", { method: "POST", query: { validationToken: "t" }, body: null })).status).toBe(429);
    az.now += 1_000;
    const then = await Promise.all(Array.from({ length: A_SECOND + 1 }, () => post({ value: [notice()] })));
    expect(then.filter((a) => a.status === 202)).toHaveLength(A_SECOND);
    expect(then.at(-1)!.headers["retry-after"]).toBe("10");
    // A clock that is set back gives nothing away and locks nobody out.
    az.now -= DAY;
    expect((await post({ value: [notice()] })).status).toBe(429);
    az.now += 1_000;
    expect((await post({ value: [notice()] })).status).toBe(202);
  });
  it("strangers cannot fill the log: what they do is said once a minute, with how often", async () => {
    const { post, say } = door();
    for (let i = 0; i < 50; i++) await post({ value: [notice({ clientState: "x" }), notice({ clientState: "y" })] });
    for (let i = 0; i < BURST; i++) await post(null);
    expect(say).toEqual(['warn events_not_ours {"count":2}', 'warn events_too_often {"count":1}']);
    az.now += SAID_AGAIN_MS;
    await post({ value: [notice({ clientState: "x" })] });
    expect(say.slice(2)).toEqual(['warn events_not_ours {"count":99}']);
  });

  it("the queue does not take it, or says nothing: never a yes, so Microsoft sends it again", async () => {
    const { post, say } = door();
    az.next.push({ method: "POST", at: /mailbox-looks/, then: { status: 403 } });
    expect((await post({ value: [notice()] })).status).toBe(503);
    const slow = door({ bus: { send: () => new Promise(() => undefined) }, withinMs: 20 });
    expect((await slow.post({ value: [notice()] })).status).toBe(503);
    expect([say[0], slow.say[0]]).toEqual([expect.stringMatching(/^error events_not_queued .*403/), expect.stringContaining("too long")]);
    // One of two: the whole is sent again, and the one that was there is no second message.
    const b = randomUUID();
    az.next.push({ method: "POST", at: /mailbox-looks/, then: { status: 403 } });
    expect((await post({ value: [notice(), notice({ subscriptionId: b })] })).status).toBe(503);
    expect((await post({ value: [notice(), notice({ subscriptionId: b })] })).status).toBe(202);
    expect(queued()).toHaveLength(2);
    expect(JSON.stringify([say, slow.say])).not.toContain(STATE);
  });

  it("its settings: nothing missing, nothing wrong, and no value in what it says", () => {
    const good = { AZURE_EVENTS_BUS: ENV.AZURE_EVENTS_BUS, AZURE_EVENTS_IDENTITY: ENV.AZURE_EVENTS_IDENTITY, AZURE_EVENTS_STATE_SHA256: digest(STATE).toString("hex") };
    expect(readFunctionSettings(good).states).toEqual([digest(STATE)]);
    expect(readFunctionSettings({ ...good, AZURE_EVENTS_STATE_SHA256: `${"a".repeat(64)},${"b".repeat(64)}` }).states).toHaveLength(2);
    expect(() => readFunctionSettings({})).toThrow(/AZURE_EVENTS_BUS is not set.*AZURE_EVENTS_IDENTITY is not set.*AZURE_EVENTS_STATE_SHA256 is not set/);
    // The word itself put where its digest belongs is refused, and not repeated.
    for (const wrong of [STATE, "", "a".repeat(63), `${"a".repeat(64)},`]) expect(() => readFunctionSettings({ ...good, AZURE_EVENTS_STATE_SHA256: wrong })).toThrow(/^(?!.*BwcH).*AZURE_EVENTS_STATE_SHA256 is not/);
    expect(() => readFunctionSettings({ ...good, AZURE_EVENTS_BUS: "example.com" })).toThrow(/AZURE_EVENTS_BUS/);
  });
});

describe("one look for many notices, and none missed", () => {
  it("in one window one message, given out only when the window is over; in the next window another", async () => {
    const { post } = door();
    for (const ms of [0, 10_000, WINDOW_MS - 1]) { az.now = T0 + ms; await post({ value: [notice(), notice()] }); }
    expect(queued()).toHaveLength(1);
    // Taken now it would be a look that began before a later notice of the same window, whose own message is dropped.
    expect(await bus().receive(0)).toBeNull();
    az.now = T0 + WINDOW_MS;
    await post({ value: [notice()] });
    expect(queued()).toHaveLength(2);
    for (let ms = 0; ms < WINDOW_MS; ms += 997) expect(lookMessage({ what: "look", subscription: SUB }, T0 + ms).at).toBeGreaterThanOrEqual(T0 + WINDOW_MS + 5_000);
  });
  it("two instances whose clocks differ by some seconds", () => {
    const l = { what: "look", subscription: SUB } as const, behind = lookMessage(l, T0 + WINDOW_MS - 1), ahead = lookMessage(l, T0 + 4_999);
    expect(behind.id).toBe(ahead.id);
    expect(ahead.at - (T0 + WINDOW_MS - 1)).toBeGreaterThan(4_999);
  });
  it("the queue's own rules make it so: duplicates within ten minutes, and the names agree", () => {
    const bicep = readFileSync("infra/azure/services/events.bicep", "utf8");
    expect(bicep).toContain(`name: '${LOOKS_QUEUE}'`);
    expect(bicep).toMatch(/requiresDuplicateDetection: true\s+duplicateDetectionHistoryTimeWindow: 'PT10M'/);
    expect(WINDOW_MS * 4).toBeLessThan(600_000);
  });
});

describe("the outer door, as the template has it", () => {
  // Without the comments: what is only said there holds nothing back.
  const bicep = readFileSync("infra/azure/services/events.bicep", "utf8").replace(/(^|\s)\/\/.*$/gm, "$1"), md = readFileSync("infra/azure/services/events.md", "utf8");
  /** Every value a name is given. More than one, or none, and the comparison fails. */
  const given = (name: string) => [...bicep.matchAll(new RegExp(`(?<![\\w.])${name}: (.+)`, "g"))].map((m) => m[1]!.trim());
  const resource = (name: string) => new RegExp(`^resource ${name} [\\s\\S]*?\\n}`, "m").exec(bicep)![0];

  it("only the addresses Microsoft sends notices from reach the function, and everybody else is refused", () => {
    expect(given("ipSecurityRestrictionsDefaultAction")).toEqual(["'Deny'"]);
    // learn.microsoft.com, additional addresses for Microsoft 365, row 23 (public cloud), read 29 Dec 2026.
    expect(/^param from array = (.+)$/m.exec(bicep)![1]).toBe("['20.20.32.0/19', '20.190.128.0/18', '20.231.128.0/19', '40.126.0.0/18']");
    expect(bicep).toMatch(/\bipSecurityRestrictions: \[\s+for \(range, i\) in from: \{ name: 'graph-\$\{i\}', priority: 100 \+ i, action: 'Allow', ipAddress: range \}\s+\]/);
    // That is the only rule that lets anybody in.
    expect(bicep.match(/'Allow'/g)).toHaveLength(1);
    expect(given("httpsOnly")).toEqual(["true"]);
  });
  it("a flood is held: one instance on demand, one at most besides it, and no request longer than the code takes", () => {
    expect(given("maximumInstanceCount")).toEqual(["1"]);
    expect(bicep).toMatch(/@minValue\(0\)\s+@maxValue\(1\)\s+param alwaysReady int = 0\n/);
    expect(bicep).toContain(`{ name: 'FUNCTIONS_REQUEST_BODY_SIZE_LIMIT', value: '${MAX_BODY}' }`);
    expect(bicep.match(/FUNCTIONS_REQUEST_BODY_SIZE_LIMIT/g)).toHaveLength(1);
    // The one that is always there does not count for the maximum, and the page says so where it recommends it.
    expect(md).toContain("With `alwaysReady: 1` there can be two");
  });
  it("no key and no password opens the storage account or the place the package is put", () => {
    expect([given("allowSharedKeyAccess"), given("allowBlobPublicAccess"), given("publicAccess")]).toEqual([["false"], ["false"], ["'None' } }"]]);
    for (const [r, name] of [["noScmPassword", "scm"], ["noFtpPassword", "ftp"]]) expect(bicep).toMatch(new RegExp(`resource ${r} 'basicPublishingCredentialsPolicies' = \\{\\s*name: '${name}',?\\s+properties: \\{ allow: false \\}`));
  });
  it("the function's identity may send to this one queue and use its own storage account, and nothing else", () => {
    const roles = [...bicep.matchAll(/^resource (\w+) 'Microsoft\.Authorization\/roleAssignments@/gm)].map((m) => m[1]!);
    const what = roles.map((r) => { const b = resource(r); return [/principalId: (\w+)\./.exec(b)![1], /roleDefinitions', role\.(\w+)\)/.exec(b)![1], /scope: (\w+)/.exec(b)![1]].join(" "); });
    expect(what.sort()).toEqual(["identity ownBlobs store", "identity send looks", "server receive looks", "server send looks"]);
    // learn.microsoft.com, Azure's built-in roles, read 29 Dec 2026.
    expect(given("ownBlobs")).toEqual(["'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'"]);
    expect(given("send")).toEqual(["'69a216fc-b8fb-44d8-bc22-1f3c2cd27a39'"]);
  });
  it("nothing Microsoft says not to set on this plan (Flex Consumption's deprecated site properties)", () => {
    for (const p of ["ftpsState", "alwaysOn", "linuxFxVersion", "functionAppScaleLimit", "vnetRouteAllEnabled", "use32BitWorkerProcess", "FUNCTIONS_WORKER_RUNTIME", "FUNCTIONS_EXTENSION_VERSION", "WEBSITE_RUN_FROM_PACKAGE"]) expect(bicep.toLowerCase(), p).not.toContain(p.toLowerCase());
  });
});

// ---- The server.

interface Box { folderId: string; token: string }
function world(over: { settings?: EventsSettings } = {}) {
  const db = new Database(":memory:"), sql: Sql = d1Sql(fileD1(db, () => undefined));
  const boxes = new Map<string, Box>(), looked: string[] = [], rounds: number[] = [], d = door();
  const ms = new FakeSubscriptions(() => az.now, d.go);
  const connect = (t: string, folderId = "AAMkFolder=") => { boxes.set(t, { folderId, token: `tok-${t}` }); ms.tokens.set(`tok-${t}`, t); };
  const mailboxes: Mailboxes = {
    list: async () => [...boxes].map(([tenantId, b]) => ({ tenantId, folderId: b.folderId })),
    token: async (t, o) => { const b = boxes.get(t); if (!b) return null; if (o?.anew) { b.token = `new-${t}`; ms.tokens.set(b.token, t); } return b.token; },
    look: async (t) => { looked.push(t); },
    round: async () => { rounds.push(az.now); },
  };
  const make = (settings = over.settings ?? SETTINGS) => azureEvents({ settings, token, sql, mailboxes, now: () => az.now, fetch: (u, i) => (u.startsWith("https://graph.microsoft.com/") ? ms.fetch(u, i) : az.fetch(u, i)) });
  const it_ = make();
  const c = consumer({ bus: bus(), read: (x) => Look.safeParse(x).data ?? null, handle: it_.heard, steady: () => az.now });
  const rows = () => sql.all<{ tenant_id: string; subscription_id: string; folder_id: string; expires_at: number }>("SELECT * FROM azure_mailbox_subscriptions ORDER BY tenant_id");
  return { it: it_, make, ms, d, boxes, looked, rounds, connect, mailboxes, c, rows, sql, ready: () => sql.run(EVENTS_TABLE), /** Past the window, everything that waits. */ drain: async () => { az.now += WINDOW_MS + 6_000; while (await c.one()); } };
}
const calls = (ms: FakeSubscriptions) => ms.calls.map((c) => c.method);

describe("the server's settings", () => {
  it("none: off. All: as given", () => {
    expect(readEventsSettings({ PATH: "/bin", AZURE_EVENTS_URL: "  " })).toBeNull();
    expect(readEventsSettings(ENV)).toEqual(SETTINGS);
  });
  it("some, or one it does not know: refused, with every name and no value", () => {
    for (const gone of Object.keys(ENV)) expect(() => readEventsSettings({ ...ENV, [gone]: "" }), gone).toThrow(new RegExp(`${gone} is not set`));
    expect(() => readEventsSettings({ ...ENV, AZURE_EVENTS_STATES: "x" })).toThrow(/AZURE_EVENTS_STATES is no setting/);
    const wrong = { AZURE_EVENTS_URL: "https://evil.example", AZURE_EVENTS_BUS: "evil.example", AZURE_EVENTS_IDENTITY: "not-a-guid", AZURE_EVENTS_STATE: "short-secret-word" };
    try { readEventsSettings(wrong); expect.unreachable(); } catch (e) {
      expect(e).toBeInstanceOf(SettingsRefusedHere);
      expect((e as SettingsRefusedHere).problems).toHaveLength(4);
      for (const v of Object.values(wrong)) expect((e as Error).message).not.toContain(v);
    }
    for (const url of ["http://a.azurewebsites.net", "https://a.azurewebsites.net/x", "https://a.azurewebsites.net.evil.example", "https://u@a.azurewebsites.net", "https://a.azurewebsites.net?x"]) expect(() => readEventsSettings({ ...ENV, AZURE_EVENTS_URL: url }), url).toThrow(/AZURE_EVENTS_URL is not/);
    expect(readEventsSettings({ ...ENV, AZURE_EVENTS_URL: "https://purser-events-h4c5.swedencentral-01.azurewebsites.net" })).not.toBeNull();
    expect(() => eventsToken(SETTINGS, {})).toThrow(/no managed identity/);
  });
});

describe("the subscriptions", () => {
  it("one for each connected mailbox, for its folder alone, for three days, with the word; then that mailbox is looked at once", async () => {
    const w = world(); await w.ready(); w.connect("t_a"); w.connect("t_b", "AAMkOther=");
    await w.it.tick();
    expect(w.ms.calls.map((c) => [c.method, c.token, c.redirect, c.body])).toEqual([["t_a", "AAMkFolder="], ["t_b", "AAMkOther="]].map(([t, f]) => ["POST", `tok-${t}`, "error", {
      changeType: "created", resource: `/me/mailFolders('${f}')/messages`, notificationUrl: `${SETTINGS.url}/m365/mail`, lifecycleNotificationUrl: `${SETTINGS.url}/m365/lifecycle`, clientState: STATE, expirationDateTime: new Date(T0 + LIFE_MS).toISOString() }]));
    expect(w.looked).toEqual(["t_a", "t_b"]);
    // Nothing to do: Microsoft is asked nothing.
    for (let i = 0; i < 10; i++) { az.now += MINUTE; await w.it.tick(); }
    expect(w.ms.calls).toHaveLength(2);
    expect(events()).toEqual(["info events_subscribed", "info events_subscribed"]);
  });
  it("renewed long before it runs out, for as long as it is wanted", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    let shortest = Infinity;
    for (let i = 0; i < 24 * 12; i++) { await w.it.tick(); shortest = Math.min(shortest, w.ms.of("t_a")[0]!.until - az.now); az.now += 60 * MINUTE; }
    expect(shortest).toBeGreaterThan(RENEW_BELOW_MS - 60 * MINUTE);
    expect([calls(w.ms).filter((m) => m === "POST").length, calls(w.ms).filter((m) => m === "PATCH").length]).toEqual([1, 11]);
  });
  it("Microsoft away for a day and a half: still renewed in time; for good: said, and it is made anew when Microsoft is back", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    await w.it.tick();
    const away = (ms: number) => { const until = az.now + ms; const { fetch } = w.ms; Object.assign(w.ms, { fetch: async (u: string, i: RequestInit) => (az.now < until ? Promise.reject(new TypeError("no answer")) : fetch(u, i)) }); };
    az.now += DAY; away(1.5 * DAY);
    for (let i = 0; i < 40; i++) { await w.it.tick(); az.now += 60 * MINUTE; }
    expect(w.ms.of("t_a")).toHaveLength(1);
    expect(calls(w.ms)).toEqual(["POST", "PATCH"]);
    away(5 * DAY);
    for (let i = 0; i < 24 * 5 + 2; i++) { await w.it.tick(); az.now += 60 * MINUTE; }
    expect([w.ms.of("t_a").length, (await w.rows())[0]!.subscription_id]).toEqual([1, w.ms.of("t_a")[0]!.id]);
    expect(events()).toContain("error events_not_subscribed");
    // And all that time every mailbox was looked at.
    expect(w.rounds.length).toBeGreaterThan(24 * 6);
  });
  it("gone at Microsoft: made anew, and the mailbox is looked at for what came in between", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    await w.it.tick();
    w.ms.subs.clear();
    az.now += DAY + MINUTE;
    await w.it.tick();
    expect(calls(w.ms)).toEqual(["POST", "PATCH", "POST"]);
    expect(w.looked).toEqual(["t_a", "t_a"]);
    expect((await w.rows())[0]!.subscription_id).toBe(w.ms.of("t_a")[0]!.id);
  });
  it("one that ran out while the server was off: made anew, and not asked to be renewed", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    await w.it.tick();
    az.now += LIFE_MS;
    await w.it.tick();
    expect([calls(w.ms), w.ms.of("t_a").length]).toEqual([["POST", "POST"], 1]);
  });
  it("another folder, another address or another word: the old one is taken away and a new one made", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    await w.it.tick();
    w.boxes.get("t_a")!.folderId = "AAMkNew=";
    await w.it.tick();
    expect(w.ms.of("t_a").map((s) => s.resource)).toEqual(["/me/mailFolders('AAMkNew=')/messages"]);
    const word = w.make({ ...SETTINGS, state: OTHER_STATE });
    w.ms.door = door({ states: [digest(OTHER_STATE)] }).go;
    await word.tick();
    expect(w.ms.of("t_a").map((s) => s.clientState)).toEqual([OTHER_STATE]);
    expect(calls(w.ms)).toEqual(["POST", "DELETE", "POST", "DELETE", "POST"]);
  });
  it("the old one is gone at Microsoft already: that is as wanted, and no warning. One that could not be taken away: said", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    await w.it.tick();
    w.ms.subs.clear();
    w.boxes.get("t_a")!.folderId = "AAMkNew=";
    await w.it.tick();
    expect([calls(w.ms), w.ms.of("t_a").length, events()]).toEqual([["POST", "DELETE", "POST"], 1, ["info events_subscribed", "info events_subscribed"]]);
    w.ms.next.push({ method: "DELETE", status: 500 });
    w.boxes.get("t_a")!.folderId = "AAMkThird=";
    await w.it.tick();
    expect(events().slice(2)).toEqual(["warn events_subscription_left", "info events_subscribed"]);
    // The new one is made all the same, and it is the one that is known here.
    expect((await w.rows()).map((r) => r.folder_id)).toEqual(["AAMkThird="]);
  });
  it("the company stops: taken away when Microsoft can be told, and either way nothing is heard for it any more", async () => {
    const w = world(); await w.ready(); w.connect("t_a"); w.connect("t_b");
    await w.it.tick();
    const [a, b] = [w.ms.of("t_a")[0]!, w.ms.of("t_b")[0]!];
    w.looked.length = 0;
    // The connection is gone, and its token with it: Microsoft still sends, for three days at most.
    w.boxes.delete("t_a");
    await w.ms.mail(a);
    await w.drain();
    expect([w.looked, events().at(-1)]).toEqual([[], "info events_nobodys"]);
    // Only the folder is not chosen any more: the token is there.
    const list = w.mailboxes.list;
    w.mailboxes.list = async () => (await list()).filter((x) => x.tenantId !== "t_b");
    await w.it.tick();
    expect([w.ms.of("t_a").length, w.ms.of("t_b").length, await w.rows()]).toEqual([1, 0, []]);
    await w.ms.mail(a); await w.ms.mail(b);
    await w.drain();
    expect(w.looked).toEqual([]);
  });
  it("a no is not asked again within the hour, and not longer than Microsoft says; another company goes on", async () => {
    const w = world(); await w.ready(); w.connect("t_a"); w.connect("t_b");
    w.ms.next.push({ method: "POST", status: 403 });
    await w.it.tick();
    expect([w.ms.of("t_a").length, w.ms.of("t_b").length, w.looked]).toEqual([0, 1, ["t_b"]]);
    az.now += 59 * MINUTE; await w.it.tick();
    expect(w.ms.calls).toHaveLength(2);
    az.now += 2 * MINUTE; w.ms.next.push({ method: "POST", status: 429, headers: { "retry-after": "1200" } });
    await w.it.tick();
    az.now += 19 * MINUTE; await w.it.tick();
    expect(w.ms.calls).toHaveLength(3);
    az.now += 2 * MINUTE; await w.it.tick();
    expect(w.ms.of("t_a")).toHaveLength(1);
    // Stopped and connected again: asked at once.
    w.connect("t_c"); w.ms.next.push({ method: "POST", status: 403 }); await w.it.tick();
    w.boxes.delete("t_c"); await w.it.tick();
    w.connect("t_c"); await w.it.tick();
    expect(w.ms.of("t_c")).toHaveLength(1);
  });
  it("one that could not be written down is taken away again, not left to pile up", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    await w.sql.run("CREATE TRIGGER no BEFORE INSERT ON azure_mailbox_subscriptions BEGIN SELECT RAISE(ABORT, 'no room'); END");
    await w.it.tick();
    expect([calls(w.ms), w.ms.of("t_a"), await w.rows(), w.looked]).toEqual([["POST", "DELETE"], [], [], []]);
  });
  it("the clock and a message at the same moment: one is made, not two", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    await w.it.tick();
    const s = w.ms.of("t_a")[0]!;
    w.ms.subs.clear();
    az.now += DAY + MINUTE;
    await w.ms.life(s, "subscriptionRemoved");
    az.now += WINDOW_MS + 6_000;
    await Promise.all([w.c.one(), w.it.tick()]);
    expect([w.ms.of("t_a").length, calls(w.ms).filter((m) => m === "POST").length]).toEqual([1, 2]);
  });
  it("a token that is not taken: once more with a new one, and then no more", async () => {
    const w = world(); await w.ready(); w.connect("t_a");
    w.ms.tokens.clear();
    await w.it.tick();
    expect(w.ms.calls.map((c) => c.token)).toEqual(["tok-t_a", "new-t_a"]);
    expect(w.ms.of("t_a")).toHaveLength(1);
    const x = world(); await x.ready(); x.connect("t_a");
    x.ms.next.push({ method: "POST", status: 401 }, { method: "POST", status: 401 });
    await x.it.tick();
    expect([x.ms.calls.length, await x.rows()]).toEqual([2, []]);
    expect(events()).toContain("error events_not_subscribed");
    az.now += MINUTE; await x.it.tick();
    expect(x.ms.calls).toHaveLength(2);
  });
  it("an answer that is not one: no subscription is taken for made, and none for renewed", async () => {
    const good = { id: SUB, expirationDateTime: new Date(T0 + DAY).toISOString() };
    for (const body of [{}, { ...good, id: "x" }, { ...good, expirationDateTime: "soon" }, { ...good, expirationDateTime: new Date(T0 - 1).toISOString() }, "text", { ...good, more: "x".repeat(64 * 1024) }]) {
      const w = world(); await w.ready(); w.connect("t_a");
      w.ms.next.push({ method: "POST", status: 201, body });
      await w.it.tick();
      expect([await w.rows(), w.looked], JSON.stringify(body).slice(0, 200)).toEqual([[], []]);
    }
    // It answers for another subscription.
    const api = (body: unknown) => subscriptionsApi({ now: () => T0, fetch: async () => new Response(JSON.stringify(body)) });
    await expect(api({ ...good, id: randomUUID() }).renew("t", SUB, T0 + LIFE_MS)).rejects.toThrow(/unexpected_answer/);
    // A later end than was asked for is not believed.
    expect(await api({ ...good, expirationDateTime: "2099-01-01T00:00:00Z" }).renew("t", SUB, T0 + LIFE_MS)).toEqual({ id: SUB, until: T0 + LIFE_MS });
    await expect(api(good).renew("t", "../me/messages", T0)).rejects.toThrow(/bad_id/);
    await expect(api(good).make("t", { folderId: "x')/messages?$filter=('", mail: "", lifecycle: "", state: "", until: T0 })).rejects.toThrow(/bad_folder/);
  });
});

describe("the server hears", () => {
  let w: ReturnType<typeof world>, a: Sub;
  beforeEach(async () => { w = world(); await w.ready(); w.connect("t_a"); w.connect("t_b"); await w.it.tick(); a = w.ms.of("t_a")[0]!; w.looked.length = 0; w.ms.calls.length = 0; });

  it("many mails at once: that company's mailbox is looked at once, and no other", async () => {
    for (let i = 0; i < 5; i++) await w.ms.mail(a, a);
    await w.drain();
    expect([w.looked, queued().length, w.ms.calls.length]).toEqual([["t_a"], 0, 0]);
  });
  it("a mail right after the look: looked at again", async () => {
    await w.ms.mail(a); await w.drain();
    await w.ms.mail(a); await w.drain();
    expect(w.looked).toEqual(["t_a", "t_a"]);
  });
  it.each(["reauthorizationRequired", "missed"])("'%s': renewed, whatever it says, and looked at", async (event) => {
    az.now += 60 * MINUTE;
    await w.ms.life(a, event); await w.drain();
    expect([calls(w.ms), w.looked]).toEqual([["PATCH"], ["t_a"]]);
    expect((await w.rows())[0]!.expires_at).toBe(az.now + LIFE_MS);
  });
  it("'subscriptionRemoved': made anew, and looked at", async () => {
    w.ms.subs.delete(a.id);
    await w.ms.life(a, "subscriptionRemoved"); await w.drain();
    expect([calls(w.ms), w.looked, w.ms.of("t_a").length]).toEqual([["PATCH", "POST"], ["t_a"], 1]);
  });
  it("a message for no subscription of ours, or that is none: nothing is asked of Microsoft, and nothing looked at", async () => {
    az.put(LOOKS_QUEUE, JSON.stringify({ what: "keep", subscription: randomUUID() }), {});
    az.put(LOOKS_QUEUE, JSON.stringify({ what: "look", subscription: a.id, tenant: "t_b" }), {});
    az.put(LOOKS_QUEUE, JSON.stringify({ what: "pay", subscription: a.id }), {});
    while (await w.c.one());
    expect([w.looked, w.ms.calls.length, az.waiting("mail-dead"), queued().length]).toEqual([[], 0, 2, 0]);
  });
  it("many for nobody, from whoever has the word: all are taken off, and it is said once a minute, with how often", async () => {
    const counts = () => vi.mocked(console.log).mock.calls.map(([l]) => JSON.parse(l as string) as { event: string; count?: number }).filter((l) => l.event === "events_nobodys").map((l) => l.count);
    const some = async (n: number) => { for (let i = 0; i < n; i++) az.put(LOOKS_QUEUE, JSON.stringify({ what: "look", subscription: randomUUID() }), {}); while (await w.c.one()); };
    await some(30);
    expect([counts(), queued().length]).toEqual([[1], 0]);
    az.now += SAID_AGAIN_MS;
    await some(1);
    expect([counts(), w.looked, w.ms.calls.length]).toEqual([[1, 30], [], 0]);
  });
  it("somebody with the word and a subscription's id: four looks a minute at most, and none at another company", async () => {
    az.now = Math.ceil(az.now / MINUTE) * MINUTE;
    // Every second for a minute, to both addresses.
    for (let s = 0; s < 60; s++) { await w.ms.mail(a); await w.ms.life(a, "missed"); az.now += 1_000; }
    await w.drain();
    expect([w.looked, calls(w.ms)]).toEqual([["t_a", "t_a", "t_a", "t_a"], ["PATCH", "PATCH"]]);
  });
  it("the look fails: the message comes again", async () => {
    const { look } = w.mailboxes;
    w.mailboxes.look = async () => { throw new Error("the disk"); };
    await w.ms.mail(a); await w.drain();
    expect([w.looked, queued().length]).toEqual([[], 1]);
    w.mailboxes.look = look;
    await w.drain();
    expect([w.looked, queued().length]).toEqual([["t_a"], 0]);
  });
  it("no notice ever comes: every mailbox is still looked at every quarter of an hour, also when the subscriptions cannot be kept", async () => {
    w.rounds.length = 0;
    w.mailboxes.list = async () => { throw new Error("no list"); };
    for (let i = 0; i < 60; i++) { az.now += MINUTE; await w.it.tick(); }
    expect(w.rounds).toHaveLength(60 * MINUTE / SLOW_LOOK_MS);
    // A round that failed is no round.
    const { round } = w.mailboxes;
    w.mailboxes.round = async () => { throw new Error("no"); };
    az.now += SLOW_LOOK_MS; await w.it.tick();
    w.mailboxes.round = round;
    az.now += MINUTE; await w.it.tick();
    expect(w.rounds).toHaveLength(5);
    // Nor is one of tomorrow, seen by a clock that was set back.
    az.now -= DAY; await w.it.tick();
    expect(w.rounds).toHaveLength(6);
  });
  it("started and stopped: its table, its clock and its queue; the word is in no log", async () => {
    const x = world(); x.connect("t_a");
    const run = await x.it.start();
    await vi.waitFor(() => { expect(x.looked).toEqual(["t_a"]); });
    await x.ms.mail(x.ms.of("t_a")[0]!);
    az.now += WINDOW_MS + 6_000;
    await vi.waitFor(() => { expect(x.looked).toEqual(["t_a", "t_a"]); });
    await run.stop();
    const n = az.asked.length;
    await new Promise((ok) => { setTimeout(ok, 30); });
    expect(az.asked).toHaveLength(n);
    expect(events()).toContain("info events_on");
    expect(JSON.stringify(said)).not.toContain(STATE);
  });
  it("stopped while it makes one of its subscriptions: no other is made, no mailbox is looked at, and no round begins", async () => {
    const x = world(); for (const t of ["t_a", "t_b", "t_c"]) x.connect(t);
    let run: { stop(): Promise<void> } | null = null, over: Promise<void> | null = null;
    const door = x.ms.door;
    x.ms.door = async (what, r) => { await new Promise((ok) => { setImmediate(ok); }); over ??= run!.stop(); return door(what, r); };
    run = await x.it.start();
    await vi.waitFor(() => { expect(over).not.toBeNull(); });
    await over;
    expect([x.ms.calls.length, x.looked, x.rounds]).toEqual([1, [], []]);
  });
});

describe("the function as it is deployed", () => {
  it("one file that runs without a package, behind two addresses that take only POST", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-events-")), out = join(dir, "fn"), env = { ...process.env };
    // The identity's own address in the container.
    const identity = createServer((_q, r) => { r.end(JSON.stringify({ access_token: "token-for-bus", expires_on: 9_999_999_999 })); });
    await new Promise<void>((ok) => { identity.listen(0, "127.0.0.1", ok); });
    try {
      execFileSync("npx", ["tsx", "infra/azure/functions/events/build.ts", out], { stdio: "pipe" });
      const host = JSON.parse(readFileSync(join(out, "host.json"), "utf8")) as { extensions: { http: { routePrefix: string } } };
      expect([host.extensions.http.routePrefix, existsSync(join(out, "node_modules"))]).toEqual(["", false]);
      const file = join(out, "events.cjs"), code = readFileSync(file, "utf8");
      expect([...code.matchAll(/\brequire\("([^"]+)"\)/g)].map((m) => m[1]).filter((m) => !m!.startsWith("node:"))).toEqual([]);
      const require = createRequire(import.meta.url);
      delete process.env.AZURE_EVENTS_BUS;
      expect(() => require(file) as unknown).toThrow(/does not start/);
      Object.assign(process.env, { AZURE_EVENTS_BUS: az.host, AZURE_EVENTS_IDENTITY: ENV.AZURE_EVENTS_IDENTITY, AZURE_EVENTS_STATE_SHA256: digest(STATE).toString("hex"), IDENTITY_ENDPOINT: `http://127.0.0.1:${(identity.address() as AddressInfo).port}/msi/token`, IDENTITY_HEADER: "h" });
      const fns = require(file) as Record<string, (c: unknown, r: unknown) => Promise<{ status: number; body: string }>>;
      vi.stubGlobal("fetch", az.fetch);
      const lines: string[] = [], context = { log: { warn: (l: string) => lines.push(l), error: (l: string) => lines.push(l) } };
      for (const [name, route, what] of [["mail", "m365/mail", "look"], ["lifecycle", "m365/lifecycle", "keep"]] as const) {
        const f = JSON.parse(readFileSync(join(out, name, "function.json"), "utf8")) as { scriptFile: string; entryPoint: string; bindings: Record<string, unknown>[] };
        expect(join(out, name, f.scriptFile)).toBe(file);
        expect(f.bindings[0]).toMatchObject({ type: "httpTrigger", methods: ["post"], route, authLevel: "anonymous" });
        const fn = fns[f.entryPoint]!;
        expect(await fn(context, { method: "POST", query: { validationToken: "a b" } })).toMatchObject({ status: 200, body: "a b" });
        expect(await fn(context, { method: "POST", query: {}, rawBody: JSON.stringify({ value: [notice()] }) })).toMatchObject({ status: 202 });
        expect(await fn(context, { method: "POST", query: {}, rawBody: Buffer.from("x") })).toMatchObject({ status: 400 });
        expect(JSON.parse(queued().at(-1)!.body)).toEqual({ what, subscription: SUB });
      }
      expect(lines).toEqual([]);
      await fns.mail!(context, { method: "POST", query: {}, rawBody: JSON.stringify({ value: [notice({ clientState: "x" })] }) });
      expect(lines).toEqual(['{"level":"warn","event":"events_not_ours","count":1}']);
    } finally { vi.unstubAllGlobals(); for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k]; Object.assign(process.env, env); identity.close(); rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);
});
