// Push notifications for a supplier's agent (cloud/src/a2a/push.ts; A2A 1.0 4.3, 13.2). The refusals first: whose task, which
// address (also what its name resolves to, also where it redirects), an address that does not answer the challenge, how many.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Ajv2020 } from "ajv/dist/2020.js";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { publicAddress, PUSH_PER_KEY, PUSH_OFF_AFTER, pushMethods, runA2aPushes } from "../cloud/src/a2a/push.js";
import type { EngineApi, InvoiceView } from "../cloud/src/engine/api.js";
import { a2aNext } from "./support/a2aNext.js";
import { rpcOver, STOCKLINE, supplierKey, testInvoice, type RpcAsk } from "./support/a2aSupplier.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const TOKEN = "supplier-chosen-token-0123456789abcdef", URL_OK = "https://agent.stockline.test/purser";
interface Call { url: string; headers: Record<string, string>; body: string; redirect?: string }
let c: TestCloud, A: TestTenant, stock: string, harbour: string, ask: RpcAsk, task: string, task2: string;
const over = new Map<string, Partial<InvoiceView>>();
let calls: Call[] = [];
/** What each name resolves to, and what the receiver answers. */
let dns: Record<string, string[]> = {};
let answer: (x: Call) => Response | Promise<Response>;
const hmac = (m: string, key = TOKEN) => createHmac("sha256", key).update(m).digest("hex");
const receiver = (x: Call): Response => { const b = JSON.parse(x.body) as { type?: string; challenge?: string }; return b.type === "challenge" ? Response.json({ response: hmac(`challenge.${b.challenge}`) }) : new Response(null, { status: 204 }); };
const set = async (key: string, taskId: string, more: Record<string, unknown> = {}) => (await ask("1.0", key, "CreateTaskPushNotificationConfig", { taskId, url: URL_OK, token: TOKEN, ...more })).json;
const rows = async () => await c.env.sql.all<Record<string, unknown>>("SELECT * FROM a2a_push_configs WHERE tenant_id = ?", [A.id]);
/** The hosts the company allows, as if its owner had added these and no other (cloud/src/a2a/pushHosts.ts). */
const listed = async (...hosts: string[]) => { await c.env.sql.run("DELETE FROM a2a_push_hosts", []); for (const h of hosts) await c.env.sql.run("INSERT INTO a2a_push_hosts (tenant_id, host, added_by, added_at) VALUES (?, ?, 'u', ?)", [A.id, h, c.clock.now.toISOString()]); };
const run = () => runA2aPushes({ sql: c.env.sql, engine: c.env.engine, outbound: c.env.outbound }, c.clock.now);
const later = (min: number) => { c.clock.now = new Date(c.clock.now.getTime() + min * 60_000); };
const nudges = () => calls.filter((x) => !x.body.includes('"challenge"'));

beforeAll(async () => {
  c = testCloud({ engine: true });
  const real = c.env.engine!;
  c.env.engine = (t) => new Proxy(real(t), { get: (e, m) => async (...a: unknown[]) => {
    const out = await (e[m as keyof EngineApi] as (...x: unknown[]) => Promise<unknown>)(...a);
    const put = (v: InvoiceView | null) => (v ? { ...v, ...over.get(v.invoice_no) } : v);
    return m === "invoices" ? (out as InvoiceView[]).map(put) : m === "invoice" ? put(out as InvoiceView | null) : out;
  } });
  c.env.outbound = async (url, init) => {
    const u = new URL(url);
    if (u.hostname === "cloudflare-dns.com") {
      const type = u.searchParams.get("type") === "AAAA" ? 28 : 1, all = dns[u.searchParams.get("name")!];
      return Response.json({ Status: all ? 0 : 3, Answer: (all ?? []).filter((a) => a.includes(":") === (type === 28)).map((data) => ({ type, data })) });
    }
    const x: Call = { url, headers: Object.fromEntries(new Headers(init.headers).entries()), body: String(init.body), redirect: init.redirect };
    calls.push(x);
    return answer(x);
  };
  ask = rpcOver(a2aNext(c, { parts: { methods: pushMethods() } }));
  A = await c.tenant("a2a-push-a", { pilot: true });
  stock = await supplierKey(c, A, STOCKLINE.name);
  harbour = await supplierKey(c, A, "Harbour Freight BV");
  const file = async (no: string) => ((await ask("1.0", stock, "SendMessage", { message: { messageId: `p-${no}`, role: "ROLE_USER", parts: [{ data: { skill: "invoice_submit", invoice: testInvoice(no) } }] } })).json.result!.task as { id: string }).id;
  task = await file("PUSH-1"); task2 = await file("PUSH-2");
}, 120_000);
afterAll(() => c.close());
beforeEach(async () => {
  calls = []; over.clear(); answer = receiver;
  dns = { "agent.stockline.test": ["93.184.215.14", "2606:2800:21f:cb07::1"] };
  await listed("agent.stockline.test");
  await c.env.sql.run("DELETE FROM a2a_push_configs", []); await c.env.sql.run("DELETE FROM a2a_task_states", []);
  later(61);
});

describe("an address is not taken", { timeout: 60_000 }, () => {
  it("for another supplier's task, or one that does not exist: not found, and nothing is called", async () => {
    for (const id of [task, `tsk_${"0".repeat(32)}`]) expect((await set(harbour, id)).error?.code).toBe(-32001);
    expect(calls).toEqual([]);
    expect(await rows()).toEqual([]);
  });
  it("when it is not https to a public name, and nothing is called", async () => {
    for (const url of ["http://agent.stockline.test/", "https://127.0.0.1/", "https://[::1]/", "https://2130706433/", "https://localhost/", "https://purser.internal/", "https://10-0-0-1.nip.io/", "https://u:p@agent.stockline.test/", "https://agent.stockline.test:8443/", "file:///etc/passwd", "https://metadata.google.internal/", "https://cloud.test/v1/a2a"]) {
      dns[new URL(url).hostname] = ["93.184.215.14"];
      expect((await set(stock, task, { url })).error?.code, url).toBe(-32602);
      later(61);
    }
    expect(calls).toEqual([]);
  });
  it("when it does not read one way only: a direction or control character, a space, a backslash, a name before the host", async () => {
    for (const url of [`${URL_OK}/\u202e`, `${URL_OK}/\u0000`, `${URL_OK} `, "https://agent.stockline.test\\@127.0.0.1/", "https://@agent.stockline.test/", "https:agent.stockline.test", "https://\uff41gent.stockline.test/"]) expect((await set(stock, task, { url })).error?.code, JSON.stringify(url)).toBe(-32602);
    expect(calls).toEqual([]);
  });
  it("when the company did not add its host: not one like it, not one below it, not one another company added; not even its name is looked up", async () => {
    const refused = (await (async () => { dns = {}; return set(stock, task); })()).error;
    let asked = 0;
    const out = c.env.outbound!;
    c.env.outbound = async (u, i) => { asked++; return out(u, i); };
    try {
      dns = Object.fromEntries(["agent.stockline.test", "x.agent.stockline.test", "stockline.test", "agent-stockline.test"].map((h) => [h, ["93.184.215.14"]]));
      for (const url of ["https://x.agent.stockline.test/purser", "https://stockline.test/", "https://agent-stockline.test/"]) { expect((await set(stock, task, { url })).error, url).toEqual(refused); }
      await listed();
      await c.env.sql.run("INSERT INTO a2a_push_hosts (tenant_id, host, added_by, added_at) VALUES ('t_other', 'agent.stockline.test', 'u', ?)", [c.clock.now.toISOString()]);
      expect((await set(stock, task)).error).toEqual(refused);
    } finally { c.env.outbound = out; }
    expect(asked).toBe(0);
    expect(refused!.message).toMatch(/company/);
    expect(await rows()).toEqual([]);
    await listed("agent.stockline.test");
    expect((await set(stock, task, { url: "https://Agent.Stockline.test/purser" })).error).toBeUndefined();
  });
  it("with no way to find out which hosts the company allows: a guess counts and is answered like any other address that is not taken", async () => {
    dns["agent.stockline.test"] = ["10.0.0.7"];
    const tries = async (url: string) => { later(61); const said: unknown[] = []; for (let i = 0; i < 12; i++) said.push((await set(stock, task, { url })).error); return said; };
    expect(await tries("https://guess.stockline.test/")).toEqual(await tries(URL_OK));
  });
  it("when its name resolves to a private address, also to one among public ones, or to none", async () => {
    for (const ips of [["10.0.0.7"], ["93.184.215.14", "192.168.1.1"], ["169.254.169.254"], ["::1"], ["fd00::1"], ["::ffff:10.0.0.1"], ["93.184.215.14", "64:ff9b::a00:1"], [], undefined]) {
      if (ips) dns["agent.stockline.test"] = ips; else delete dns["agent.stockline.test"];
      expect((await set(stock, task)).error?.code, String(ips)).toBe(-32602);
      later(61);
    }
    expect(calls).toEqual([]);
  });
  it("when it does not answer the challenge: another answer, the challenge sent back, a redirect, an error, too much; one same refusal", async () => {
    const said = new Set<string>();
    for (const a of [() => new Response("ok"), (x: Call) => new Response(x.body), (x: Call) => Response.json({ response: (JSON.parse(x.body) as { challenge: string }).challenge }), () => new Response(null, { status: 302, headers: { location: "https://10.0.0.1/" } }), () => { throw new Error("connect ECONNREFUSED 10.0.0.1:443"); }, () => new Response("x".repeat(200_000)),
      (x: Call) => { const r = receiver(x); return new Response(r.body, { status: 500 }); }]) {
      answer = a;
      said.add(JSON.stringify({ ...(await set(stock, task)).error }));
      later(61);
    }
    dns["agent.stockline.test"] = ["10.0.0.7"];
    said.add(JSON.stringify((await set(stock, task)).error));
    expect(said.size).toBe(1);
    expect(calls.every((x) => x.redirect === "manual" && x.url === URL_OK)).toBe(true);
    expect(await rows()).toEqual([]);
  });
  it("without a token to sign with, with a weak one, a line break in a credential, or another scheme than Bearer", async () => {
    for (const more of [{ token: undefined }, { token: "short" }, { token: `${TOKEN}\r\nX-Evil: 1` }, { authentication: { scheme: "Bearer", credentials: "a\r\nX-Evil: 1" } }, { authentication: { scheme: "Basic", credentials: "dTpw" } }, { authentication: { scheme: "Bearer" } }, { id: "../x" }]) {
      expect((await set(stock, task, more)).error?.code, JSON.stringify(more)).toBe(-32602);
    }
    expect(calls).toEqual([]);
  });
  it("more often than ten times an hour a key, whatever the answer: Purser is not a way to knock on doors", async () => {
    answer = () => new Response("no");
    for (let i = 0; i < 10; i++) await set(stock, task);
    expect(calls.length).toBe(10);
    expect((await set(stock, task)).error).toMatchObject({ code: -32600 });
    expect(calls.length).toBe(10);
  });
  it(`past ${PUSH_PER_KEY} live ones a key`, async () => {
    for (let i = 0; i < PUSH_PER_KEY; i++) { if (i % 10 === 0) later(61); expect((await set(stock, task, { id: `n-${i}` })).error).toBeUndefined(); }
    later(61);
    expect((await set(stock, task, { id: "one-more" })).error?.code).toBe(-32602);
    expect((await set(stock, task, { id: "n-1" })).error).toBeUndefined();
    expect((await rows()).length).toBe(PUSH_PER_KEY);
  });
});

describe("a config", { timeout: 60_000 }, () => {
  it("is given back without its token or credentials, which are sealed at rest; another supplier cannot read or delete it", async () => {
    const r = await set(stock, task, { id: "mine", authentication: { scheme: "Bearer", credentials: "receiver-credential-1" } });
    expect(r.result).toEqual({ taskId: task, id: "mine", url: URL_OK });
    expect(JSON.stringify(await rows())).not.toMatch(/supplier-chosen|receiver-credential/);
    expect((await ask("1.0", stock, "GetTaskPushNotificationConfig", { taskId: task, id: "mine" })).json.result).toEqual({ taskId: task, id: "mine", url: URL_OK });
    expect((await ask("1.0", stock, "ListTaskPushNotificationConfigs", { taskId: task })).json.result).toMatchObject({ configs: [{ id: "mine" }] });
    for (const m of ["GetTaskPushNotificationConfig", "DeleteTaskPushNotificationConfig"]) expect((await ask("1.0", harbour, m, { taskId: task, id: "mine" })).json.error?.code).toBe(-32001);
    expect((await ask("1.0", harbour, "ListTaskPushNotificationConfigs", { taskId: task })).json.error?.code).toBe(-32001);
    expect((await rows()).length).toBe(1);
    for (let i = 0; i < 2; i++) expect((await ask("1.0", stock, "DeleteTaskPushNotificationConfig", { taskId: task, id: "mine" })).json.error).toBeUndefined();
    expect(await rows()).toEqual([]);
    expect((await ask("1.0", stock, "GetTaskPushNotificationConfig", { taskId: task, id: "mine" })).json.error?.code).toBe(-32001);
  });
});

describe("a nudge", { timeout: 60_000 }, () => {
  it("goes out once when the task changes for its supplier, says which task and nothing of how it stands, and is signed", async () => {
    await set(stock, task, { authentication: { scheme: "Bearer", credentials: "receiver-credential-1" } });
    over.set("PUSH-1", { status: "blocked" });
    await run();
    expect(nudges(), "held is not a change its supplier may see").toEqual([]);
    over.set("PUSH-1", { status: "paid" }).set("PUSH-2", { status: "paid" });
    later(5); await run(); later(5); await run();
    expect(nudges().length).toBe(1);
    const x = nudges()[0]!;
    expect(x).toMatchObject({ url: URL_OK, redirect: "manual", headers: { "content-type": "application/a2a+json", authorization: "Bearer receiver-credential-1" } });
    expect(JSON.parse(x.body)).toEqual({ statusUpdate: { taskId: task, contextId: `ctx_${task.slice(4)}`, status: { state: "TASK_STATE_UNSPECIFIED" } } });
    expect(JSON.stringify(x)).not.toMatch(/paid|PUSH-1|supplier-chosen|\d+\.\d\d/i);
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(x.headers["x-purser-signature"]!)!;
    expect(v1).toBe(hmac(`${t}.${x.body}`));
    // Fits the specification's own schema of what is pushed (4.3.3).
    const ajv = new Ajv2020({ strict: false, formats: { "date-time": true } });
    ajv.addSchema(JSON.parse(readFileSync("test/fixtures/a2a/a2a-1.0.schema.json", "utf8")) as object, "a2a");
    const fits = ajv.compile({ $ref: "a2a#/$defs/StreamResponse" });
    expect(fits(JSON.parse(x.body)), JSON.stringify(fits.errors)).toBe(true);
    // Paid is the end of the task: its config is gone (3.1.7).
    expect(await rows()).toEqual([]);
  });
  it("stops within its time, also inside one company with many slow receivers", async () => {
    for (let i = 0; i < 10; i++) await set(stock, task, { id: `slow-${i}` });
    over.set("PUSH-1", { status: "paid" });
    const t0 = Date.now(), clock = vi.spyOn(Date, "now");
    let spent = 0;
    clock.mockImplementation(() => t0 + spent);
    answer = () => { spent += 10_000; return new Response("late", { status: 500 }); };
    calls = [];
    try { await run(); } finally { clock.mockRestore(); }
    expect(nudges().length).toBeGreaterThan(0);
    expect(nudges().length).toBeLessThan(10);
  });
  it("of a company whose engine does not answer waits its turn again, and does not stay in front of the others", async () => {
    await set(stock, task);
    const due = async () => String((await rows())[0]!.next_at), before = await due();
    const broken = (): never => { throw new Error("no engine"); };
    await runA2aPushes({ sql: c.env.sql, engine: broken, outbound: c.env.outbound }, c.clock.now);
    expect(await due() > before && await due() > c.clock.now.toISOString()).toBe(true);
    over.set("PUSH-1", { status: "paid" });
    later(30); await run();
    expect(nudges().length).toBe(1);
  });
  it("for a config set in 0.3 is 0.3's own shape", async () => {
    expect((await ask(null, stock, "tasks/pushNotificationConfig/set", { taskId: task2, pushNotificationConfig: { url: URL_OK, token: TOKEN } })).json.result).toMatchObject({ taskId: task2, pushNotificationConfig: { url: URL_OK } });
    over.set("PUSH-2", { status: "rejected" });
    later(5); await run();
    expect(JSON.parse(nudges()[0]!.body)).toEqual({ kind: "task", id: task2, contextId: `ctx_${task2.slice(4)}`, status: { state: "unknown" } });
  });
  it("that fails is tried again, each time later, and the address is off after failures in a row; a redirect is a failure", async () => {
    await set(stock, task);
    over.set("PUSH-1", { status: "paid" });
    answer = () => new Response(null, { status: 307, headers: { location: "https://10.0.0.1/" } });
    const at: number[] = [];
    for (let i = 0; i < 2000 && (await rows())[0]!.state === "live"; i++) { later(5); const n = calls.length; await run(); if (calls.length > n) at.push(c.clock.now.getTime()); }
    expect(at.length).toBe(PUSH_OFF_AFTER);
    const gaps = at.slice(1).map((x, i) => x - at[i]!);
    expect(gaps.every((g, i) => i === 0 || g >= gaps[i - 1]!)).toBe(true);
    expect(gaps.at(-1)!).toBeGreaterThan(gaps[0]! * 4);
    expect(new Set(calls.map((x) => x.url))).toEqual(new Set([URL_OK]));
    expect((await rows())[0]).toMatchObject({ state: "off", failures: PUSH_OFF_AFTER });
    expect((await ask("1.0", stock, "ListTaskPushNotificationConfigs", { taskId: task })).json.result).toMatchObject({ configs: [] });
  });
  it("is not sent to a host the company has since taken off its list: the config is off at once", async () => {
    await set(stock, task);
    over.set("PUSH-1", { status: "paid" });
    await listed();
    calls = [];
    later(5); await run();
    expect(calls).toEqual([]);
    expect((await rows())[0]).toMatchObject({ state: "off" });
  });
  it("is not sent to a name that has since come to resolve to a private address, nor with a key that was revoked", async () => {
    await set(stock, task);
    over.set("PUSH-1", { status: "paid" });
    dns["agent.stockline.test"] = ["10.0.0.7"];
    later(5); await run();
    expect(nudges()).toEqual([]);
    dns["agent.stockline.test"] = ["93.184.215.14"];
    const keyId = String((await rows())[0]!.key_id);
    await c.env.sql.run("UPDATE api_keys SET revoked_at = ? WHERE id = ?", [c.clock.now.toISOString(), keyId]);
    later(600); await run();
    expect(nudges()).toEqual([]);
    expect((await rows())[0]).toMatchObject({ state: "off" });
    await c.env.sql.run("UPDATE api_keys SET revoked_at = NULL WHERE id = ?", [keyId]);
  });
});

describe("a public address", () => {
  it("is not a private, local, shared, mapped, translated or documentation one, nor something that does not read", () => {
    for (const a of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.0.1", "192.0.0.8", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "255.255.255.255", "010.0.0.1", "1.2.3", "", "x", "::", "::1", "::ffff:8.8.8.8", "fe80::1", "fc00::1", "ff02::1", "64:ff9b::808:808", "2001:db8::1", "2002:a00:1::", "2001:0:1::1", "3fff::1", "2606:::1", "2606::1::2", "fe80::1%eth0"]) expect(publicAddress(a), a).toBe(false);
    for (const a of ["8.8.8.8", "93.184.215.14", "172.32.0.1", "2606:4700:4700::1111", "2a00:1450:400e:80c::200e"]) expect(publicAddress(a), a).toBe(true);
  });
});
