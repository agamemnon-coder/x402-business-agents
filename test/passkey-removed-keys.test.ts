// A passkey removed takes the API keys of its person with it: whoever had the passkey could have made one, and a key
// outlives every session. The owner may name the ones to keep in the same call, with its fresh passkey check; the rest
// end, and every owner is told by name which stopped and which go on, so no import dies without a word.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant, eve: TestPerson, mails: { to: string; text: string; subject: string }[];
beforeEach(async () => {
  c = testCloud();
  t = await c.tenant("northwind");
  eve = await addPerson(c, "northwind", t.session, "owner", "Eve");
  mails = [];
  await c.env.sql.run("UPDATE users SET email = 'first@northwind.test' WHERE id = ?", [t.owner]);
  c.env.alerts = { email: { name: "test", send: async (m: { to: string; subject: string; text: string }) => { mails.push(m); return { ok: true }; } } } as never;
});
afterEach(() => c.close());

const make = async (name: string, scopes: string[], key = eve.session): Promise<{ id: string; api_key: string }> => {
  const r = await c.req("POST", "/v1/keys", { key, body: { name, scopes }, ...(key === eve.session ? { headers: await stepUpHeaders(c, eve.session, eve.passkey) } : {}) });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json as { id: string; api_key: string };
};
const remove = async (query = "") => c.req("DELETE", `/v1/users/${eve.id}/passkeys/${eve.passkey.credential_id}${query}`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });
const works = async (key: string) => (await c.req("GET", "/v1/me", { key })).status !== 401;

describe("a passkey removed", () => {
  it("ends the person's keys, names them to every owner, and leaves everyone else's", async () => {
    const runner = await make("Office import", ["sync"]), child = await make("Read copy", ["read"]);
    const other = await make("Mine", ["read"], t.session);
    const r = await remove();
    expect([r.status, r.json.keys_kept, (r.json.keys_ended as { id: string }[]).map((k) => k.id).sort()]).toEqual([200, [], [runner.id, child.id].sort()]);
    expect([await works(runner.api_key), await works(child.api_key), await works(other.api_key)]).toEqual([false, false, true]);
    const told = mails.filter((m) => m.to === "first@northwind.test" && /API keys stopped/.test(m.subject));
    expect(told).toHaveLength(1);
    expect(told[0]!.text).toMatch(/Office import \(sync, /);
    expect(told[0]!.text).toMatch(/import from your own computer/);
    expect(told[0]!.text).not.toContain(runner.api_key);
  });

  it("keeps only the keys the owner names, and says which go on", async () => {
    const runner = await make("Office import", ["sync"]), planted = await make("Planted", ["read"]);
    const r = await remove(`?keep_keys=${runner.id}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect([await works(runner.api_key), await works(planted.api_key)]).toEqual([true, false]);
    expect(mails.find((m) => /API keys stopped/.test(m.subject))!.text).toMatch(/stopped: Planted[^\n]*\ngo on: Office import/);
  });

  it("refuses to keep another person's key, an unknown one or an ended one: the passkey and every key stay as they were", async () => {
    const runner = await make("Office import", ["sync"]), mine = await make("Mine", ["read"], t.session);
    for (const k of [mine.id, "k_nothere", `${runner.id},${mine.id}`]) {
      const r = await remove(`?keep_keys=${k}`);
      expect([r.status, r.json.code]).toEqual([409, "keep_keys_unknown"]);
    }
    expect(await works(runner.api_key)).toBe(true);
    expect(await c.env.sql.all("SELECT credential_id FROM credentials WHERE user_id = ?", [eve.id])).toHaveLength(1);
  });

  it("refuses to keep a key whose maker key ends: it would die without a word", async () => {
    const parent = await make("Parent", ["read"]), child = await make("Child", ["read"]);
    await c.env.sql.run("UPDATE api_keys SET parent_key = ? WHERE id = ?", [parent.id, child.id]);
    expect((await remove(`?keep_keys=${child.id}`)).json.code).toBe("keep_keys_parent");
    expect((await remove(`?keep_keys=${child.id},${parent.id}`)).status).toBe(200);
    expect(await works(child.api_key)).toBe(true);
  });

  it("names a key that ends through another person's, and does not keep one below it", async () => {
    // A raised key carries the owner who confirmed it, so the chain runs Eve, the other owner, Eve.
    const k1 = await make("Agent", ["read"]), k2 = await make("Raised", ["read"], t.session), k3 = await make("Below", ["read"]);
    await c.env.sql.run("UPDATE api_keys SET parent_key = ? WHERE id = ?", [k1.id, k2.id]);
    await c.env.sql.run("UPDATE api_keys SET parent_key = ? WHERE id = ?", [k2.id, k3.id]);
    expect((await remove(`?keep_keys=${k3.id}`)).json.code).toBe("keep_keys_parent");
    const r = await remove();
    expect((r.json.keys_ended as { id: string }[]).map((k) => k.id).sort()).toEqual([k1.id, k2.id, k3.id].sort());
    expect(await works(k2.api_key)).toBe(false);
    expect(mails.find((m) => /API keys stopped/.test(m.subject))!.text).toMatch(/Raised \(read, /);
  });

  it("goes through however many keys were made, within what D1 takes: no statement over 100 values, no query per key", async () => {
    const root = await make("Root", ["read"]);
    await c.env.sql.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
      INSERT INTO api_keys (tenant_id, id, name, scopes, secret_sha256, created_by, created_by_user, parent_key, created_at, expires_at)
      SELECT tenant_id, 'kmany' || i, 'Many', 'read', 'x' || i, created_by, created_by_user, ?, created_at, expires_at FROM api_keys, n WHERE id = ?`, [root.id, root.id]);
    const sql = c.env.sql, counted = { n: 0, most: 0 };
    c.env.sql = new Proxy(sql, { get: (o, m) => { const f = Reflect.get(o, m) as unknown; return typeof f !== "function" ? f : (...a: unknown[]) => {
      const lists = m === "batch" ? (a[0] as { params: unknown[] }[]).map((x) => x.params ?? []) : [Array.isArray(a[1]) ? a[1] : []];
      counted.n += lists.length; counted.most = Math.max(counted.most, ...lists.map((x) => x.length));
      return (f as (...x: unknown[]) => unknown).apply(o, a);
    }; } });
    const headers = await stepUpHeaders(c, t.session, t.ownerPasskey);
    counted.n = 0;
    const r = await c.req("DELETE", `/v1/users/${eve.id}/passkeys/${eve.passkey.credential_id}`, { key: t.session, headers });
    expect([r.status, (r.json.keys_ended as unknown[]).length]).toEqual([200, 401]);
    expect(counted.most).toBeLessThanOrEqual(100);
    expect(counted.n).toBeLessThan(100);
    // Revoking one key takes the same wide chain.
    counted.most = 0;
    await sql.run("UPDATE api_keys SET revoked_at = NULL WHERE created_by_user = ?", [eve.id]);
    expect(((await c.req("DELETE", `/v1/keys/${root.id}`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) })).json.also_revoked as unknown[]).length).toBe(400);
    expect(counted.most).toBeLessThanOrEqual(100);
    c.env.sql = sql;
  });

  it("is no key's to do: an API key neither removes a passkey nor keeps itself", async () => {
    const runner = await make("Office import", ["admin"]);
    const r = await c.req("DELETE", `/v1/users/${eve.id}/passkeys/${eve.passkey.credential_id}?keep_keys=${runner.id}`, { key: runner.api_key });
    expect(r.status).toBe(403);
  });

  it("leaves a recovery the platform issued for the person, and tells of no keys where there were none", async () => {
    const iso = c.clock.now.toISOString();
    await c.env.sql.run("INSERT INTO api_keys (id, tenant_id, name, scopes, secret_sha256, created_by, created_by_user, purpose, created_at, expires_at) VALUES ('k_recover0', ?, 'recovery', 'admin', 'x', 'platform', ?, 'recovery', ?, '2099-01-01')", [t.id, eve.id, iso]);
    const r = await remove();
    expect([r.status, r.json.keys_ended]).toEqual([200, []]);
    expect(await c.env.sql.first("SELECT revoked_at FROM api_keys WHERE id = 'k_recover0'")).toEqual({ revoked_at: null });
    expect(mails.some((m) => /API keys stopped/.test(m.subject))).toBe(false);
  });
});
