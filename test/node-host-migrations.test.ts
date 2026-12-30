// An update of a server with a database of its own (cloud/node-host/migrations.ts; the Azure sandbox and Purser on one's own
// computer). cloud/migrations/0001_init.sql is the whole schema of the day and another one in each release; the numbered files
// bring an older database to the same. The first update there ever, on 30 Dec 2026, was refused for that, and here is that
// database: made by the schema of the version before it (test/fixtures), brought to today's. No network.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { fileD1 } from "../cloud/node-host/d1.js";
import { migrate } from "../cloud/node-host/migrations.js";

const HERE = "cloud/migrations", root = mkdtempSync(join(tmpdir(), "purser-migrations-"));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const fresh = () => { const db = new Database(":memory:"); db.pragma("foreign_keys = ON"); return { db, d1: fileD1(db, () => undefined) }; };
/** Every table with its columns, and every index and trigger, by name: a column that was added later stands last, so not in their order. */
const shape = (db: Database.Database) => Object.fromEntries((db.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_node\\_%' ESCAPE '\\' ORDER BY name").all() as { type: string; name: string }[])
  .map((x) => [x.name, x.type === "table" ? db.prepare(`SELECT name, type, "notnull" AS must, dflt_value AS otherwise, pk FROM pragma_table_info('${x.name}') ORDER BY name`).all() : x.type]));
/** The migrations as they were on that day: its whole schema, and the numbered files up to 0159, which never change. */
function asOnThatDay(): string {
  const at = join(root, "then");
  cpSync(HERE, at, { recursive: true });
  for (const f of readdirSync(at)) if (f > "0160") rmSync(join(at, f));
  writeFileSync(join(at, "0001_init.sql"), readFileSync("test/fixtures/cloud-schema-of-2026-12-30.sql"));
  return at;
}

describe("a database that an older version made", { timeout: 60_000 }, () => {
  it("is brought to today's tables by the numbered files alone, and keeps what is in it; a second start does nothing", async () => {
    const old = fresh(), today = fresh();
    const then = await migrate(old.d1, asOnThatDay());
    old.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_kept0001', 'kept', 'Kept B.V.', '2026-12-30')").run();
    const later = readdirSync(HERE).filter((f) => f > "0160" && f.endsWith(".sql")).sort();
    expect(then).not.toContain(later[0]);
    expect(await migrate(old.d1, HERE)).toEqual(later);
    await migrate(today.d1, HERE);
    expect(shape(old.db)).toEqual(shape(today.db));
    expect(old.db.prepare("SELECT slug FROM tenants").all()).toEqual([{ slug: "kept" }]);
    expect(await migrate(old.d1, HERE)).toEqual([]);
  });

  it("a numbered file that changed after it ran is still refused, and so is a list from a newer version", async () => {
    const old = fresh(), at = asOnThatDay();
    await migrate(old.d1, at);
    const was = shape(old.db), step = readdirSync(at).sort().at(-1)!;
    writeFileSync(join(at, step), "CREATE TABLE planted (x)");
    await expect(migrate(old.d1, at)).rejects.toThrow(`${step} was changed after it ran here`);
    rmSync(join(at, step));
    await expect(migrate(old.d1, at)).rejects.toThrow("made by a newer program");
    expect(shape(old.db)).toEqual(was);
  });
});
