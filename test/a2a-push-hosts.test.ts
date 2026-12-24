// The hosts a supplier's agent may be nudged at: a list the company keeps (cloud/src/a2a/pushHosts.ts). The refusals first: who
// may change it, with what proof, and which names. Purser calls no other host for a supplier.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PUSH_HOST_BODIES, pushHostRoutes, PUSH_HOSTS_MAX } from "../cloud/src/a2a/pushHosts.js";
import { STEP_UP_HEADER } from "../cloud/src/stepUp.js";
import { a2aNext, nextKit, type NextCtx } from "./support/a2aNext.js";
import { STOCKLINE, supplierKey } from "./support/a2aSupplier.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const PATH = "/v1/a2a/push-hosts";
let c: TestCloud, A: TestTenant, B: TestTenant, go: ReturnType<typeof a2aNext>, up: Record<string, string>, upB: Record<string, string>;
const call = async (method: string, key: string, body?: unknown, headers: Record<string, string> = {}, path = PATH) => {
  const r = await go(`https://cloud.test${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, json: await r.json() as { code?: string; host?: string; items?: { host: string; added_by: string }[] } };
};
const hosts = async (t: TestTenant) => (await call("GET", t.session)).json.items!.map((x) => x.host);
beforeAll(async () => {
  c = testCloud({ engine: true });
  go = a2aNext(c, { extra: pushHostRoutes<NextCtx>(nextKit) });
  A = await c.tenant("a2a-hosts-a", { pilot: true }); B = await c.tenant("a2a-hosts-b", { pilot: true });
  up = await stepUpHeaders(c, A.session, A.ownerPasskey); upB = await stepUpHeaders(c, B.session, B.ownerPasskey);
}, 120_000);
afterAll(() => c.close());

describe("the list of push hosts", { timeout: 60_000 }, () => {
  it("is not changed by a key, a supplier's agent, a CFO, or an owner without a fresh passkey check of this session", async () => {
    const supplier = await supplierKey(c, A, STOCKLINE.name), cfo = (await addPerson(c, "a2a-hosts-a", A.session, "cfo")).session;
    for (const [key, headers] of [[A.key, up], [supplier, up], [cfo, up], [A.session, {}], [A.session, upB], [A.session, { [STEP_UP_HEADER]: "pcu.x.y" }]] as [string, Record<string, string>][]) {
      expect((await call("POST", key, { host: "agent.stockline.test" }, headers)).status).toBe(403);
      expect((await call("DELETE", key, undefined, headers, `${PATH}/agent.stockline.test`)).status).toBe(403);
    }
    expect(await hosts(A)).toEqual([]);
  });
  it("takes one exact public host name: no address, no local name, no pattern, no path or port, not Purser's own", async () => {
    for (const host of ["", "localhost", "127.0.0.1", "[::1]", "2130706433", "10-0-0-1.nip.io", "purser.internal", "*.stockline.test", "https://agent.stockline.test", "agent.stockline.test/x", "agent.stockline.test:443", "u@agent.stockline.test", "agent.stockline.test.", "\uff41gent.stockline.test", "agent.stockline.test\u202e", new URL(c.env.origin).hostname, `x.${new URL(c.env.origin).hostname}`, "a".repeat(300) + ".test", 7, null])
      expect((await call("POST", A.session, { host }, up)).status, String(host)).toBe(400);
    expect((await call("POST", A.session, { host: "agent.stockline.test", all: true }, up)).status).toBe(400);
    expect(await hosts(A)).toEqual([]);
  });
  it("is one company's: added by its owner, on its security record, seen and removed by it alone", async () => {
    for (const host of ["Agent.Stockline.test", "agent.stockline.test"]) expect(await call("POST", A.session, { host }, up)).toMatchObject({ status: 200, json: { host: "agent.stockline.test" } });
    expect(await hosts(A)).toEqual(["agent.stockline.test"]);
    expect(await hosts(B)).toEqual([]);
    expect((await call("DELETE", B.session, undefined, upB, `${PATH}/agent.stockline.test`)).status).toBe(404);
    expect(await hosts(A)).toEqual(["agent.stockline.test"]);
    expect((await call("DELETE", A.session, undefined, up, `${PATH}/agent.stockline.test`)).status).toBe(200);
    expect(await hosts(A)).toEqual([]);
    const said = (await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? AND kind LIKE 'a2a.push_host%' ORDER BY at, kind", [A.id])).map((x) => x.kind).sort();
    expect(said).toEqual(["a2a.push_host_added", "a2a.push_host_removed"]);
  });
  it("does not change when its security record cannot be written", async () => {
    await call("POST", A.session, { host: "kept.stockline.test" }, up);
    await c.env.sql.run("CREATE TRIGGER no_record BEFORE INSERT ON security_events WHEN NEW.kind LIKE 'a2a.push_host%' BEGIN SELECT RAISE(ABORT, 'full'); END", []);
    try {
      await expect(call("POST", A.session, { host: "new.stockline.test" }, up)).rejects.toThrow();
      await expect(call("DELETE", A.session, undefined, up, `${PATH}/kept.stockline.test`)).rejects.toThrow();
    } finally { await c.env.sql.run("DROP TRIGGER no_record", []); }
    expect(await hosts(A)).toEqual(["kept.stockline.test"]);
  });
  it("takes no name longer than the router reads back from a path, so what is added can be removed", async () => {
    const long = (n: number) => `${"a".repeat(50)}.${"b".repeat(n - 51 - 5)}.test`;
    expect((await call("POST", A.session, { host: long(121) }, up)).status).toBe(400);
    expect((await call("POST", A.session, { host: long(119) }, up)).status).toBe(200);
    expect((await call("DELETE", A.session, undefined, up, `${PATH}/${long(119)}`)).status).toBe(200);
  });
  it("taken off twice at once: on the security record once", async () => {
    await call("POST", A.session, { host: "twice.stockline.test" }, up);
    // Both have seen it on the list before either takes it off.
    const sql = c.env.sql, all = sql.all.bind(sql);
    let seen = 0, both = (): void => undefined;
    const met = new Promise<void>((r) => { both = r; });
    sql.all = (async (q: string, p: never) => { const rows = await all(q, p); if (/FROM a2a_push_hosts/.test(q)) { if (++seen === 2) both(); await met; } return rows; }) as typeof sql.all;
    try { await Promise.all([1, 2].map(() => call("DELETE", A.session, undefined, up, `${PATH}/twice.stockline.test`))); } finally { sql.all = all; }
    expect(seen).toBe(2);
    const rows = (await c.env.sql.all<{ d: string }>("SELECT detail_json AS d FROM security_events WHERE tenant_id = ? AND kind = 'a2a.push_host_removed'", [A.id])).filter((r) => r.d.includes("twice.stockline.test"));
    expect(rows).toHaveLength(1);
  });
  it("is not shown to a supplier's agent, and holds no more than its cap, also of many at once", async () => {
    expect((await call("GET", await supplierKey(c, B, STOCKLINE.name))).status).toBe(403);
    const all = await Promise.all(Array.from({ length: PUSH_HOSTS_MAX + 5 }, (_, i) => call("POST", B.session, { host: `h${i}.stockline.test` }, upB)));
    expect(all.filter((x) => x.status === 200).length).toBe(PUSH_HOSTS_MAX);
    expect((await hosts(B)).length).toBe(PUSH_HOSTS_MAX);
  });
  it("says for the OpenAPI document what each route that takes a body takes", () => {
    const writes = pushHostRoutes<NextCtx>(nextKit).filter((r) => r.method === "POST").map((r) => `${r.method} ${r.path}`);
    expect(Object.keys(PUSH_HOST_BODIES)).toEqual(writes);
  });
});
