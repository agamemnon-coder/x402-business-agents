// A company's storage on this host, as its engine (../src/engine/object.ts) expects a Durable Object's: ctx.storage over
// one SQLite file (./ledgerFile.ts), with the alarm kept in the same file.
//   - exec(sql, ...values), BLOBs as ArrayBuffer, errors in Cloudflare's words, transactions through transactionSync only
//     (src/db/doSql.ts, the engine's handle, builds on exactly that; test/support/doStorage.ts is the tests' own stand-in);
//   - a write is on the disk when exec or transactionSync returns: there is nothing for sync() to wait for;
//   - the lease is asked before every statement and once more before a commit (./lease.ts): a host that lost it writes nothing;
//   - after an error of the disk or the file itself nothing more is done on it until the host is started again.
// Tables whose name starts with _cf_ are the platform's own, which the engine's copies leave out (../src/engine/nightlyCopy.ts).
import type Database from "better-sqlite3";
import { scanSql, type DoCursor, type DoStorage } from "../../src/db/doSql.js";
import { cloudflareWords, FileLatch } from "./ledgerFile.js";

/** Transactions go through transactionSync, and no other file is reached. */
const REFUSED: ReadonlySet<string> = new Set(["BEGIN", "COMMIT", "END", "ROLLBACK", "SAVEPOINT", "RELEASE", "ATTACH", "DETACH", "VACUUM"]);
/** The settings the engine reads and sets. Any other is refused: those a payment's safety rests on are set once, at the open. */
const PRAGMAS: ReadonlySet<string> = new Set(["table_info", "table_xinfo", "table_list", "index_list", "index_info", "foreign_key_list", "foreign_key_check", "foreign_keys", "defer_foreign_keys", "secure_delete"]);
const LOOK = new RegExp(`\\b(?:${[...REFUSED].join("|")}|PRAGMA)\\b`, "i");
const COMMENT_OR_QUOTED = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]/g;

/** Each statement of the text on its own, its comments gone and what it quotes made one harmless word. */
function statementsOf(sql: string): string[] {
  const plain = sql.replace(COMMENT_OR_QUOTED, (m) => (/^[-/]/.test(m) ? " " : ` q_${m.slice(1, -1).replace(/\W/g, "_")} `));
  const all: string[] = [];
  let trigger = false;
  for (const piece of plain.split(";").map((x) => x.trim())) {
    // A trigger's own statements run when it fires; it is over at the END that stands alone.
    if (trigger) { trigger = !/^END$/i.test(piece); continue; }
    trigger = /^CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(piece);
    all.push(piece);
  }
  return all;
}

/** Whether some statement of it is not the engine's to run. EXPLAIN too: SQLite carries out some settings while it reads them. */
function notAllowed(sql: string): boolean {
  return LOOK.test(sql) && statementsOf(sql).some((s) => {
    const [, head = "", name = ""] = /^(?:EXPLAIN\s+(?:QUERY\s+PLAN\s+)?)?(\w+)(?:\s+(?:\w+\s*\.\s*)?(\w+))?/i.exec(s) ?? [];
    return REFUSED.has(head.toUpperCase()) || (head.toUpperCase() === "PRAGMA" && !PRAGMAS.has(name.toLowerCase()));
  });
}

const ALARM_TABLE = "CREATE TABLE IF NOT EXISTS _cf_node_alarm (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL)";

const out = (v: unknown): unknown => (Buffer.isBuffer(v) ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v);
const into = (v: unknown): unknown => (v instanceof ArrayBuffer ? Buffer.from(v) : v);

function cursor(columns: string[], rows: unknown[][]): DoCursor {
  const objects = () => rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]])));
  return { columnNames: columns, rowsRead: rows.length, rowsWritten: 0, toArray: objects, raw: () => rows[Symbol.iterator](), [Symbol.iterator]: () => objects()[Symbol.iterator]() };
}

export class CompanyStorage implements DoStorage {
  private depth = 0;
  /** SQLite ended the transaction by itself (a full disk): what follows in it would be written outside one. */
  private cut = false;
  private readonly latch: FileLatch;
  /** Told when the alarm changes, so the host sets its timer (./host.ts). */
  onAlarm: () => void = () => undefined;
  /** Goes up with every setAlarm and deleteAlarm: the host sees by it that the alarm was set again while it ran. */
  alarmSets = 0;
  /** A write was lost to a full disk: what the engine meant to keep may be missing, so its company is opened anew (./host.ts). */
  full = false;

  readonly sql = { exec: (query: string, ...bindings: unknown[]): DoCursor => this.guarded(() => this.exec(query, bindings)) };

  constructor(private readonly db: Database.Database, private readonly mayAct: () => void, name = "this company's ledger", failed?: (file: string) => void) {
    this.latch = new FileLatch(name, failed);
    this.guarded(() => db.exec(ALARM_TABLE));
  }

  /** The outermost is a transaction, one inside it a savepoint: a throw takes back its own part, and is thrown on. */
  transactionSync<T>(closure: () => T): T {
    const outer = this.depth === 0, name = `do_tx_${this.depth}`;
    if (outer) this.cut = false;
    this.guarded(() => this.db.exec(outer ? "BEGIN IMMEDIATE" : `SAVEPOINT ${name}`));
    this.depth++;
    try {
      const result = closure();
      this.guarded(() => this.db.exec(outer ? "COMMIT" : `RELEASE ${name}`));
      return result;
    } catch (e) {
      // The caller's own error goes on as it is, its code too.
      this.takeBack(outer ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
      throw e;
    } finally { this.depth--; }
  }

  private takeBack(rollback: string): void {
    if (!this.db.inTransaction) { this.cut = true; return; }
    try { this.db.exec(rollback); } catch (e) { this.latch.shutFor("a transaction could not be taken back, and a restart has to look at it first", e); }
  }

  /** Everything the company's engine kept, gone from the file too. The file stays: a company's file that is gone is refused. */
  async deleteAll(): Promise<void> {
    this.guarded(() => {
      const { db } = this;
      // Off, or dropping a table would check, and delete, the rows that point at it.
      db.pragma("foreign_keys = OFF");
      try {
        db.transaction(() => {
          const kept = db.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND type IN ('trigger', 'view', 'table') ORDER BY CASE type WHEN 'trigger' THEN 0 WHEN 'view' THEN 1 ELSE 2 END").all() as { type: string; name: string }[];
          for (const o of kept) db.exec(`DROP ${o.type} IF EXISTS "${o.name.replaceAll('"', '""')}"`);
          db.exec(ALARM_TABLE);
        }).immediate();
        db.exec("VACUUM");
      } finally { db.pragma("foreign_keys = ON"); }
    });
    this.alarmChanged();
  }

  async sync(): Promise<void> { this.mayGoOn(); }

  async setAlarm(at: number): Promise<void> {
    if (!Number.isFinite(at)) throw new TypeError("an alarm needs a time");
    this.guarded(() => this.db.prepare("INSERT INTO _cf_node_alarm (id, at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at").run(Math.floor(at)));
    this.alarmChanged();
  }

  async deleteAlarm(): Promise<void> {
    this.guarded(() => this.db.prepare("DELETE FROM _cf_node_alarm").run());
    this.alarmChanged();
  }

  /** When the alarm is due (ms since the epoch); null: none is set. */
  alarmAt(): number | null {
    return this.guarded(() => (this.db.prepare("SELECT at FROM _cf_node_alarm WHERE id = 1").get() as { at: number } | undefined)?.at ?? null);
  }

  /** Hands on the file itself, for a copy of it (./snapshot.ts), as guarded as every statement. */
  whole<T>(read: (db: Database.Database) => T): T { return this.guarded(() => read(this.db)); }

  /** false once it was closed, or its file failed. */
  get open(): boolean { return !this.latch.shut; }

  /** Nothing more is read or written from here on; the file's lock is free once it returns. */
  close(why: string): void {
    this.latch.shutFor(why);
    // Not from inside a transaction of its own: that one ends first, by itself.
    if (this.depth > 0) setImmediate(() => { this.db.close(); });
    else this.db.close();
  }

  private exec(query: string, bindings: unknown[]): DoCursor {
    const { slots, statements } = scanSql(query);
    if (notAllowed(query)) throw new Error("not authorized: SQLITE_AUTH");
    // SqlStorage runs several statements in one exec; better-sqlite3 prepares one at a time.
    if (statements > 1 && bindings.length === 0) { this.db.exec(query); return cursor([], []); }
    if (bindings.length !== slots.length || bindings.includes(undefined)) throw new Error("Wrong number of parameter bindings for SQL query.");
    // SqlStorage binds by position whatever a parameter is called; better-sqlite3 wants a named one by name.
    const positional: unknown[] = [], named: Record<string, unknown> = {};
    slots.forEach((slot, i) => { if (slot === null) positional.push(into(bindings[i])); else named[slot] = into(bindings[i]); });
    const args = Object.keys(named).length ? [...positional, named] : positional;
    const st = this.db.prepare(query);
    if (!st.reader) { st.run(...args); return cursor([], []); }
    const columns = st.columns().map((c) => c.name);
    return cursor(columns, (st.raw().all(...args) as unknown[][]).map((r) => r.map(out)));
  }

  private mayGoOn(): void {
    this.latch.check();
    if (this.cut && this.depth > 0) throw new Error("the transaction was ended by the database; nothing of it was written");
    this.mayAct();
  }

  private guarded<T>(act: () => T): T {
    this.mayGoOn();
    try { return act(); } catch (e) {
      if (this.depth > 0 && !this.db.inTransaction) this.cut = true;
      this.latch.see(e);
      if ((e as { code?: unknown } | null)?.code === "SQLITE_FULL") this.full = true;
      // A wipe's own rollback that failed: nothing may be written into what it left open.
      if (this.depth === 0 && this.db.inTransaction) this.latch.shutFor("a transaction was left open in it, and a restart has to look at it first", e);
      throw cloudflareWords(e);
    }
  }

  private alarmChanged(): void {
    this.alarmSets++;
    this.onAlarm();
  }
}
