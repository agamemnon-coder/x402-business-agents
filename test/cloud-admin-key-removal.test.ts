// Which ADMIN_KEYS may remove an admin key for good (cloud/src/adminKeys.ts observeAdminKeys; review of the merged
// round, P17-034). A removal is inferred from what a configuration no longer lists, and a removal never comes back, so
// a configuration that is only out of date must not remove: an isolate still on the old secret during a rotation, a
// rollback, an entry skipped as malformed, or ADMIN_KEYS empty or unset. Only a complete configuration carrying the
// highest serial seen ("serial:<n>") removes. And a bearer that matches no listed key costs no database statement.
// Breaks if any of those kills a key the newest configuration lists, or if a junk bearer reaches D1. Stand-ins only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { newAdminKey, observeAdminKeys, parseAdminKeys, platformAdmin } from "../cloud/src/adminKeys.js";
import { sqliteSql } from "../cloud/src/node.js";
import type { Sql } from "../cloud/src/store.js";

const NOW = new Date("2026-12-01T12:00:00Z");
const ROUTE = "GET /v1/admin/companies";
const open: (Sql & { close(): void })[] = [];
afterEach(() => { for (const s of open.splice(0)) s.close(); });

/** A fresh database, and a way to ask with a configuration as one isolate sees it (fresh: no cache of another's). */
async function setup() {
  const sql = sqliteSql(":memory:");
  open.push(sql);
  const [a, b, c] = await Promise.all(["max-q4", "lea-q4", "ops-q1"].map((id) => newAdminKey({ id, scopes: ["read"], days: 30, now: NOW })));
  const ask = (adminKeys: string | undefined, key: string, adminTokenSha256 = "") => platformAdmin({ adminKeys, adminTokenSha256, sql }, `Bearer ${key}`, ROUTE, NOW);
  const observe = (adminKeys: string | undefined, adminTokenSha256 = "") => observeAdminKeys(sql, { adminKeys, adminTokenSha256 }, NOW, true);
  const removedIds = async () => (await sql.all<{ id: string }>("SELECT id FROM admin_keys_seen WHERE removed_at IS NOT NULL ORDER BY id")).map((r) => r.id);
  return { sql, a: a!, b: b!, c: c!, ask, observe, removedIds };
}

describe("admin key removal: only the newest complete configuration removes", () => {
  it("REFUSES to let an older configuration observed after a rotation remove the key it added", async () => {
    const t = await setup();
    // Serial 1 lists A; the rotation adds B (serial 2), and a new isolate sees it.
    await t.observe(`serial:1 ${t.a.entry}`);
    await t.observe(`serial:2 ${t.a.entry} ${t.b.entry}`);
    // An isolate still on the old secret (serial 1) runs its first admin request, or the daily job, afterwards.
    await t.observe(`serial:1 ${t.a.entry}`);
    expect(await t.removedIds()).toEqual([]);
    expect((await t.ask(`serial:2 ${t.a.entry} ${t.b.entry}`, t.b.key)).ok).toBe(true);
    // Serial 3 drops A: A is removed for good; the old serial 2 coming back (a rollback) neither revives A nor removes B.
    await t.observe(`serial:3 ${t.b.entry}`);
    await t.observe(`serial:2 ${t.a.entry} ${t.b.entry}`);
    expect(await t.removedIds()).toEqual(["max-q4"]);
    expect(await t.ask(`serial:2 ${t.a.entry} ${t.b.entry}`, t.a.key)).toMatchObject({ ok: false, status: 401, why: expect.stringMatching(/was removed from ADMIN_KEYS on 2026-12-01 and does not come back/) });
    expect((await t.ask(`serial:3 ${t.b.entry}`, t.b.key)).ok).toBe(true);
  });

  it("REFUSES a removed key also where another request marked it first, at the same moment", async () => {
    const t = await setup();
    await t.observe(`serial:1 ${t.a.entry} ${t.b.entry}`);
    // Two requests see serial 2 at once: only one of them writes the removal, both must know of it.
    const both = await Promise.all([t.observe(`serial:2 ${t.b.entry}`), t.observe(`serial:2 ${t.b.entry}`)]);
    expect(both.map((r) => r.size)).toEqual([1, 1]);
    expect(await t.ask(`serial:2 ${t.b.entry}`, t.a.key)).toMatchObject({ ok: false, status: 401 });
  });

  it("REFUSES a removed key that is still listed, also after a slower request that read the database before the removal", async () => {
    const t = await setup(), config = `serial:1 ${t.a.entry} ${t.b.entry}`;
    await t.observe(config);
    // The slow request reads which keys were removed (none yet), and its answer is held back.
    let read!: () => void, release!: () => void;
    const hasRead = new Promise<void>((r) => { read = r; }), held = new Promise<void>((r) => { release = r; });
    const all = t.sql.all.bind(t.sql);
    const spy = vi.spyOn(t.sql, "all").mockImplementationOnce((async (q: string, p?: never) => { const rows = await all(q, p); read(); await held; return rows; }) as never);
    const slow = t.observe(config);
    await hasRead;
    // Meanwhile another isolate, with serial 2, removes A; this isolate still lists it, and a second request sees the removal.
    await t.sql.run("UPDATE admin_keys_seen SET removed_at = ? WHERE sha256 = ?", [NOW.toISOString(), t.a.entry.match(/[0-9a-f]{64}/)![0]]);
    expect((await t.observe(config)).size).toBe(1);
    release();
    expect((await slow).size, "the slow request knows it too").toBe(1);
    expect(spy).toHaveBeenCalled();
    expect(await t.ask(config, t.a.key)).toMatchObject({ ok: false, status: 401, why: expect.stringMatching(/was removed from ADMIN_KEYS/) as string });
    expect((await t.ask(config, t.b.key)).ok).toBe(true);
  });

  it("REFUSES to remove a key whose entry was skipped as malformed (a typo in the secret)", async () => {
    const t = await setup();
    await t.observe(`serial:1 ${t.a.entry} ${t.b.entry}`);
    // Serial 2 adds C, and A's entry is typo'd (a scope that does not exist): A is not "gone", it is unreadable.
    const typo = t.a.entry.replace(":read:", ":raed:");
    await t.observe(`serial:2 ${typo} ${t.b.entry} ${t.c.entry}`);
    expect(parseAdminKeys(`serial:2 ${typo}`).skipped).toEqual([2]);
    expect(await t.removedIds()).toEqual([]);
    // Fixed in serial 3, A works again: nothing was taken from it.
    expect((await t.ask(`serial:3 ${t.a.entry} ${t.b.entry} ${t.c.entry}`, t.a.key)).ok).toBe(true);
  });

  it("REFUSES to remove anything on an empty or unset ADMIN_KEYS, the legacy token included", async () => {
    const t = await setup();
    const legacy = "d".repeat(64);
    await t.observe(`serial:1 ${t.a.entry}`, legacy);
    await t.observe("");
    await t.observe(undefined);
    await t.observe("   \n ,");
    expect(await t.removedIds()).toEqual([]);
    expect((await t.ask(`serial:1 ${t.a.entry}`, t.a.key, legacy)).ok).toBe(true);
  });

  it("REFUSES to remove on a configuration with no serial, or a serial seen before with other keys", async () => {
    const t = await setup();
    await t.observe(`${t.a.entry} ${t.b.entry}`);
    // Not removing is logged as an error, so production sees that a key taken out is not refused yet.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await t.observe(t.b.entry);
      expect(errors.mock.calls.map((c) => JSON.parse(String(c[0])) as { level: string; event: string; why: string })).toEqual(
        expect.arrayContaining([expect.objectContaining({ level: "error", event: "admin_keys_removal_not_inferred", why: "ADMIN_KEYS has no serial:<n> entry" })]));
    } finally { errors.mockRestore(); }
    expect(await t.removedIds()).toEqual([]);
    await t.observe(`serial:5 ${t.a.entry} ${t.b.entry}`);
    // serial 5 again, listing other keys (the operator forgot to raise it): removes nothing.
    await t.observe(`serial:5 ${t.b.entry}`);
    expect(await t.removedIds()).toEqual([]);
    // Two serials in one value is a malformed entry: removes nothing either.
    await t.observe(`serial:6 serial:7 ${t.b.entry}`);
    expect(await t.removedIds()).toEqual([]);
  });

  it("removes, for good, what the newest complete configuration no longer lists (the legacy token too)", async () => {
    const t = await setup();
    const legacy = "e".repeat(64);
    await t.observe(`serial:1 ${t.a.entry} ${t.b.entry}`, legacy);
    await t.observe(`serial:2 ${t.b.entry}`);
    expect((await t.removedIds()).sort()).toEqual(["legacy", "max-q4"]);
    expect((await t.ask(`serial:1 ${t.a.entry} ${t.b.entry}`, t.a.key, legacy)).ok).toBe(false);
  });
});

describe("admin key check: the database only for a token that matches", () => {
  /** A Sql that counts every statement. */
  function counting(inner: Sql): Sql & { n: number } {
    const c = { n: 0 } as Sql & { n: number };
    for (const k of ["all", "first", "run", "batch", "exec"] as const) (c as unknown as Record<string, unknown>)[k] = (...args: unknown[]) => { c.n++; return (inner[k] as (...a: unknown[]) => unknown)(...args); };
    return c;
  }

  it("REFUSES a junk bearer, an unknown id and a wrong secret without one database statement", async () => {
    const t = await setup();
    const sql = counting(t.sql);
    const cfg = { adminKeys: `serial:1 ${t.a.entry}`, adminTokenSha256: "f".repeat(64), sql };
    for (const bearer of ["Bearer junk", `Bearer pak_nobody-q4_${"A".repeat(43)}`, `Bearer ${t.a.key.slice(0, -1)}${t.a.key.endsWith("A") ? "B" : "A"}`, "Basic abc", null]) {
      const d = await platformAdmin(cfg, bearer, ROUTE, NOW);
      expect(d.ok, String(bearer)).toBe(false);
    }
    expect(sql.n).toBe(0);
    // A matching key does read it (the removal check), once per configuration value in this isolate.
    expect((await platformAdmin(cfg, `Bearer ${t.a.key}`, ROUTE, NOW)).ok).toBe(true);
    const after = sql.n;
    expect(after).toBeGreaterThan(0);
    expect((await platformAdmin(cfg, `Bearer ${t.a.key}`, ROUTE, NOW)).ok).toBe(true);
    expect(sql.n).toBe(after);
  });
});
