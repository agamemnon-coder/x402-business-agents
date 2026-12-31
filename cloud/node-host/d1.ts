// The cloud's own database (D1 in the Worker) over a file on this host (./ledgerFile.ts): the D1Like of
// ../src/store.ts, as far as the cloud's code uses it. A batch is one transaction, all or nothing. An error is worded as
// D1 words it, since the code reads the text (../src/tenant.ts: a failed constraint, by its table and column or its name;
// "no such table"; "duplicate column"). As every storage here, it asks the lease before each statement (./lease.ts), and
// after an error of the disk or the file, or a transaction that was left open, it answers nothing more: no company is known to be open then, so nothing is paid.
import type Database from "better-sqlite3";
import type { D1Like, SqlValue } from "../src/store.js";
import { cloudflareWords, FileLatch } from "./ledgerFile.js";

interface D1Result { results: unknown[]; success: true; meta: { changes: number; last_row_id: number } }

/** D1 takes true and false as 1 and 0, and refuses undefined. */
function value(v: unknown): unknown {
  if (v === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
  return typeof v === "boolean" ? Number(v) : v;
}

/** `whole`: hands on the file itself, for a copy of it (./snapshot.ts), as guarded as every statement. */
export function fileD1(db: Database.Database, mayAct: () => void, failed?: (file: string) => void): D1Like & { whole<T>(read: (db: Database.Database) => T): T } {
  const latch = new FileLatch("the cloud's database", failed);
  const guarded = <T>(act: () => T): T => {
    latch.check();
    mayAct();
    try {
      const done = act();
      if (db.inTransaction) throw new Error("this left a transaction open; D1 has none that outlives its call");
      return done;
    } catch (e) {
      latch.see(e);
      // Whatever was written after it would look done, and be gone when the file is closed.
      if (db.inTransaction) latch.shutFor("a transaction was left open in it, and a restart has to look at it first", e);
      const said = cloudflareWords(e);
      throw said === e ? e : new Error(`D1_ERROR: ${(said as Error).message}`, { cause: e });
    }
  };

  class Statement {
    constructor(private readonly text: string, private readonly params: unknown[] = []) {}
    bind(...v: SqlValue[]): Statement { return new Statement(this.text, v.map(value)); }
    async all<T>(): Promise<{ results: T[] }> { return guarded(() => this.now()) as { results: T[] }; }
    async run(): Promise<D1Result> { return guarded(() => this.now()); }
    async first<T>(): Promise<T | null> { return (guarded(() => this.now()).results[0] as T | undefined) ?? null; }
    /** Runs it, in whatever transaction stands. */
    now(): D1Result {
      const st = db.prepare(this.text);
      if (!st.reader) {
        const r = st.run(...this.params);
        return { results: [], success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
      }
      const before = total(), results = st.all(...this.params);
      // A write that returns rows (RETURNING) counts what it changed, as in D1; a read changed nothing.
      const { c, r } = db.prepare("SELECT changes() AS c, last_insert_rowid() AS r").get() as { c: number; r: number };
      return { results, success: true, meta: { changes: total() === before ? 0 : c, last_row_id: r } };
    }
  }
  const total = () => (db.prepare("SELECT total_changes() AS t").get() as { t: number }).t;

  return {
    prepare: (sql) => new Statement(sql),
    batch: async (statements) => guarded(() => db.transaction(() => {
      const done = (statements as unknown[]).map((s) => {
        if (!(s instanceof Statement)) throw new Error("not a statement of this database");
        return s.now();
      });
      // Asked once more before the commit: a throw here takes the whole batch back.
      mayAct();
      return done;
    }).immediate()),
    exec: async (sql) => { guarded(() => { db.exec(sql); }); return {}; },
    whole: (read) => guarded(() => read(db)),
  };
}
