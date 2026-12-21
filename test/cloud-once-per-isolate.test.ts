// What an isolate keeps between requests (21 December 2026, production: app.purseragent.com answered 500 to about one
// request in six). A Worker's promise belongs to the request that made it: when that request ends first (its visitor
// left during the 15 seconds a cold start took), the promise never settles, and every later request of the isolate that
// waited on it failed. So nothing pending is shared: what is kept is that a set-up is done, or a value.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { oncePerDb } from "../cloud/src/oncePerDb.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { d1Sql, splitScript, type D1Like, type Sql } from "../cloud/src/store.js";

const never = new Promise<never>(() => {});
const soon = <T>(p: Promise<T>) => Promise.race([p, new Promise<"stuck">((r) => setTimeout(() => r("stuck"), 200))]);

/** A D1 binding that counts its round trips; `hang` leaves the calls made while it is on unanswered. */
function fakeD1() {
  const s = { trips: 0, statements: [] as string[], hang: false, fail: false };
  const answer = async <T>(v: T, sqls: string[]): Promise<T> => {
    s.trips++;
    if (s.hang) return never;
    if (s.fail) throw new Error("D1_ERROR: no such luck");
    s.statements.push(...sqls);
    return v;
  };
  const stmt = (sql: string) => {
    const me = { sql, bind: () => me, all: () => answer({ results: [] }, [sql]), first: () => answer(null, [sql]), run: () => answer({ meta: { changes: 0 } }, [sql]) };
    return me;
  };
  const db = { prepare: stmt, batch: (all: { sql: string }[]) => answer([], all.map((x) => x.sql)), exec: (sql: string) => answer(undefined, [sql]) };
  return { s, db: db as unknown as D1Like };
}

describe("the schema on a cold start", () => {
  it("goes to the database in one round trip, every statement in order", async () => {
    const { s, db } = fakeD1();
    await ensureSchema(d1Sql(db));
    expect(s.trips).toBe(1);
    expect(s.statements).toEqual(splitScript(SCHEMA));
    await ensureSchema(d1Sql(db));
    expect(s.trips).toBe(1);
  });

  it("a visitor who leaves during it does not take the next visitors down", async () => {
    const { s, db } = fakeD1();
    s.hang = true;
    void ensureSchema(d1Sql(db));
    s.hang = false;
    expect(await soon(ensureSchema(d1Sql(db)))).toBeUndefined();
    expect(s.statements).toHaveLength(splitScript(SCHEMA).length);
  });
});

describe("oncePerDb", () => {
  const sqlOf = (db: D1Like): Sql => d1Sql(db);

  it("runs its statements in one round trip, once per database", async () => {
    const a = fakeD1(), b = fakeD1();
    const table = oncePerDb(["CREATE TABLE IF NOT EXISTS x (a)", "CREATE INDEX IF NOT EXISTS y ON x (a)"]);
    await table(sqlOf(a.db)); await table(sqlOf(a.db)); await table(sqlOf(b.db));
    expect([a.s.trips, b.s.trips]).toEqual([1, 1]);
    expect(a.s.statements).toHaveLength(2);
  });

  it("a failure is thrown and not remembered", async () => {
    const { s, db } = fakeD1();
    const table = oncePerDb(["CREATE TABLE IF NOT EXISTS x (a)"]);
    s.fail = true;
    await expect(table(sqlOf(db))).rejects.toThrow("no such luck");
    s.fail = false;
    await table(sqlOf(db));
    expect(s.statements).toHaveLength(1);
  });
});

// Node keeps no request to end, so a runner may share a promise (engine/node.ts).
const RUNS_IN_NODE = new Set(["engine/node.ts"]);
describe("the cloud's source", () => {
  it("keeps no promise in a module between requests", () => {
    const files = (readdirSync("cloud/src", { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !RUNS_IN_NODE.has(f));
    expect(files.length).toBeGreaterThan(100);
    const kept = files.flatMap((f) => readFileSync(`cloud/src/${f}`, "utf8").split("\n")
      .filter((l) => /^(?:export )?(?:const|let) \w+(?:\s*:[^=]*Promise<|\s*=\s*new (?:Weak)?Map<.*Promise<)/.test(l) && !/=>/.test(l.split(/[^=]=[^=>]/)[0] ?? ""))
      .map((l) => `${f}: ${l.trim().slice(0, 100)}`));
    expect(kept).toEqual([]);
  });
});
