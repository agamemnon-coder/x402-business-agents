// The cloud's migrations (cloud/migrations), run on this host's database before any engine, alarm or request
// (./host.ts `prepare`), with a list in the database of what has run. On Cloudflare wrangler does this before a deploy.
//   - each file is one transaction together with its line on the list: it has run whole, or not at all, also after a crash;
//   - one that fails refuses the start, and so does a list that does not fit these files: a file changed after it ran, a line
//     whose file is not here (an older program on a newer database), or tables without a list. None of that is guessed at.
//   - the first file is no step but the whole schema of the day, for a new database (scripts/cloud-schema.ts): it is
//     another one in each release. Where it ran, what came after it is in the numbered files, so it is neither compared nor run
//     again. That those bring an older database to the same tables is held by test/node-host-migrations.test.ts.
// A file with a number below one that has run is run too, as wrangler does: numbers are given when work starts, not when it lands.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { scanSql } from "../../src/db/doSql.js";
import type { D1Like } from "../src/store.js";

const LIST = "_node_migrations";
/** The whole schema of the day. Every other file is a step that never changes after it ran. */
const WHOLE = "0001_init.sql";
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/** A file's statements. One ends at the first semicolon after which a new one would begin: not in a text, a comment or a trigger's body. */
function statementsOf(sql: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (let at = sql.indexOf(";"); at >= 0; at = sql.indexOf(";", at + 1)) {
    const one = sql.slice(from, at + 1);
    if (scanSql(`${one} SELECT`).statements === scanSql(one).statements) continue;
    if (scanSql(one).statements) out.push(one);
    from = at + 1;
  }
  const rest = sql.slice(from);
  return scanSql(rest).statements ? [...out, rest] : out;
}

/** Runs what has not run yet; answers the names. Throws, with nothing of the failed file written. */
export async function migrate(db: D1Like, dir: string): Promise<string[]> {
  const files = readdirSync(dir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort()
    .map((name) => { const sql = readFileSync(join(dir, name), "utf8"); return { name, sql, sha256: createHash("sha256").update(sql).digest("hex") }; });
  if (!files.length) throw new Error("no migrations were found beside the program; the database was not touched");
  const all = async <T>(sql: string) => (await db.prepare(sql).bind().all<T>()).results;
  const tables = await all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'");
  if (tables.length && !tables.some((t) => t.name === LIST)) throw new Error("the cloud's database has tables and no list of the migrations that made them; nothing was changed");
  await db.exec(`CREATE TABLE IF NOT EXISTS ${LIST} (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL) WITHOUT ROWID`);
  const ran = new Map((await all<{ name: string; sha256: string }>(`SELECT name, sha256 FROM ${LIST}`)).map((r) => [r.name, r.sha256]));
  for (const [name, sha256] of ran) {
    const f = files.find((x) => x.name === name);
    if (!f) throw new Error(`the database was made by a newer program: it has run ${name}, which is not here; nothing was changed`);
    if (f.sha256 !== sha256 && name !== WHOLE) throw new Error(`the migration ${name} was changed after it ran here; nothing was changed`);
  }
  const done: string[] = [];
  for (const f of files.filter((x) => !ran.has(x.name))) {
    try {
      await db.batch([...statementsOf(f.sql).map((q) => db.prepare(q)), db.prepare(`INSERT INTO ${LIST} (name, sha256, applied_at) VALUES (?, ?, ?)`).bind(f.name, f.sha256, new Date().toISOString())]);
    } catch (e) {
      throw new Error(`the migration ${f.name} failed, and nothing of it was written: ${words(e)}`, { cause: e });
    }
    done.push(f.name);
  }
  return done;
}
