// Migration 0045 (cloud/migrations/0045_sealed_files.sql) on a database with data: every company's data keys come through
// it as they were and still open what they sealed, its rules still hold (one active key per company and purpose, known
// purposes only), and the files' tables are there. And the Worker on a database that has not run it yet: the file tables
// make themselves on first use. Made-up keys.
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { openField, sealField, useFieldKey } from "../cloud/src/sealedFields.js";
import { fileSealTables } from "../cloud/src/sealedFiles.js";
import { d1Sql, type D1Like } from "../cloud/src/store.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";

type V = string | number | null;
function d1(db: Database.Database): D1Like {
  const stmt = (sql: string, params: V[] = []) => ({
    sql, params, bind: (...v: V[]) => stmt(sql, v),
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
    run: async () => ({ meta: { changes: db.prepare(sql).run(...params).changes } }),
  });
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; },
    exec: async (sql: string) => { db.exec(sql); return {}; },
  } as unknown as D1Like;
}
const FILES = readdirSync("cloud/migrations").sort();
const read = (f: string) => readFileSync(`cloud/migrations/${f}`, "utf8");
const MINE = "0045_sealed_files.sql";
/** The table as migration 0024 made it, which a deployed database has. */
const BEFORE = read("0024_tenant_deks.sql");

afterEach(() => { useFieldKey(undefined); useTenantKeys(null); });

function deployed(): Database.Database {
  const db = new Database(":memory:");
  for (const f of FILES.filter((x) => x < MINE)) db.exec(read(f));
  for (const t of ["sealed_files", "file_seal_state", "engine_file_keys", "tenant_deks"]) db.exec(`DROP TABLE IF EXISTS ${t}`);
  db.exec(BEFORE);
  return db;
}

describe("migration 0045", () => {
  it("keeps every data key as it was, on a database with data; what they sealed still opens", async () => {
    const db = deployed();
    useFieldKey(Buffer.alloc(32, 5).toString("base64"));
    useTenantKeys(d1Sql(d1(db)));
    const sealed = await sealField("webhooks", "t_northwind01", "main", "whsec-made-up");
    db.prepare("INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at, retired_at) SELECT tenant_id, 'retired1', purpose, 9, wrapped, kek_id, 'retired', created_at, '2026-12-01' FROM tenant_deks").run();
    expect(() => db.prepare("UPDATE tenant_deks SET purpose = 'documents' WHERE id = 'retired1'").run()).toThrow(/CHECK/);
    const all = () => db.prepare("SELECT * FROM tenant_deks ORDER BY id").all();
    const was = all();
    expect(was).toHaveLength(2);
    db.exec(read(MINE));
    expect(all()).toEqual(was.map((r) => ({ ...(r as object), lost_at: null })));
    expect(await openField("webhooks", "t_northwind01", "main", sealed)).toBe("whsec-made-up");
    db.prepare("UPDATE tenant_deks SET purpose = 'documents' WHERE id = 'retired1'").run();
    expect(() => db.prepare("UPDATE tenant_deks SET purpose = 'other' WHERE id = 'retired1'").run()).toThrow(/CHECK/);
    expect(() => db.prepare("UPDATE tenant_deks SET purpose = 'fields', state = 'active' WHERE id = 'retired1'").run()).toThrow(/UNIQUE/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'tenant_deks_0045%'").all()).toEqual([]);
    for (const t of ["sealed_files", "file_seal_state", "engine_file_keys"]) expect(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get(), t).toEqual({ n: 0 });
  });

  it("the tables it makes are the ones the Worker makes on first use", async () => {
    const shape = (db: Database.Database) => ["sealed_files", "file_seal_state", "engine_file_keys"].map((t) => db.prepare(`PRAGMA table_info(${t})`).all());
    const a = deployed(), b = deployed();
    a.exec(read(MINE));
    await fileSealTables(d1Sql(d1(b)));
    expect(shape(b)).toEqual(shape(a));
  });
});
