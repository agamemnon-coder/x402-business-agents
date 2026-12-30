// The parts of the Node host (cloud/node-host/) on their own: the lease, the way a ledger file is opened, a company's
// storage as the engine's object expects it, the cloud's database as the cloud's code expects D1, and the host's alarms
// and refusals with a stand-in engine behind the real object (cloud/src/engine/object.ts). The real engine, a killed
// process and the bank: test/node-host-money.test.ts. No network.
import Database from "better-sqlite3";
import { spawn } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileD1 } from "../cloud/node-host/d1.js";
import { NodeHost, type NodeHostOptions } from "../cloud/node-host/host.js";
import { LeaseKeeper, type LeaseStore } from "../cloud/node-host/lease.js";
import { openLedgerFile } from "../cloud/node-host/ledgerFile.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { CompanyStorage } from "../cloud/node-host/storage.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { d1Sql } from "../cloud/src/store.js";
import { TenantDb, WriteConflict } from "../cloud/src/tenant.js";
import { doDb, SqliteError } from "../src/db/doSql.js";
import { failingStatement } from "./support/failingStatement.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
const engine = vi.hoisted(() => ({ broken: "", opened: [] as string[], retried: [] as string[], until: "", gate: null as Promise<void> | null, seen: [] as unknown[], storage: null as unknown }));
vi.mock("../cloud/src/engine/hostWorker.js", () => ({
  openHost: async (ctx: { storage: unknown }, _env: unknown, tenantId: string) => {
    engine.opened.push(tenantId);
    engine.storage = ctx.storage;
    return { api: {
      status: async () => { if (engine.broken) throw new Error(engine.broken); await engine.gate; return { for: tenantId }; },
      upload: async (doc: { bytes: Uint8Array }) => { engine.seen.push(doc); doc.bytes[0] = 0; return doc; },
      approve: async () => ({ status: "approved", message: "ok", settled: null, cooldown_until: engine.until }),
      retry: async (id: string) => { engine.retried.push(id); return { status: "retried", message: id, settled: null }; },
    } };
  },
}));

const root = mkdtempSync(join(tmpdir(), "purser-node-parts-"));
let n = 0;
const folder = () => { const dir = join(root, String(++n)); mkdirSync(dir); return dir; };
afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const yes = () => undefined;
const A = "t_alphaalpha01", B = "t_bravobravo02";

describe("the lease", () => {
  const clock = () => { const t = { wall: 1_000_000, steady: 5_000 }; return { t, wall: () => t.wall, steady: () => t.steady, pass: (ms: number) => { t.wall += ms; t.steady += ms; } }; };

  it("is one host's: a second is refused until it was given back, or its time is over", async () => {
    const c = clock(), file = join(folder(), "l");
    const one = await LeaseKeeper.take(localLease(file, c.wall), { clock: c });
    await expect(LeaseKeeper.take(localLease(file, c.wall), { clock: c })).rejects.toThrow("another host holds the lease");
    await one.release();
    expect(() => { one.check(); }).toThrow("this host does not hold the lease on the ledgers any more (it was given back)");
    const two = await LeaseKeeper.take(localLease(file, c.wall), { clock: c });
    c.pass(59_000);
    await expect(LeaseKeeper.take(localLease(file, c.wall), { clock: c })).rejects.toThrow("another host holds the lease");
    c.pass(1_000);
    const three = await LeaseKeeper.take(localLease(file, c.wall), { clock: c });
    // The one before it cannot renew what is not its own any more, and giving it back takes nothing from the new one.
    await expect(two.confirm()).rejects.toThrow("does not hold the lease");
    await two.release();
    await three.confirm();
    await three.release();
  });

  it("is over by the host's own clocks before the store lets another in, whichever clock moved", async () => {
    for (const which of ["wall", "steady"] as const) {
      const c = clock();
      const k = await LeaseKeeper.take(localLease(join(folder(), "l"), c.wall), { clock: c });
      const told: string[] = [];
      k.onLost((why) => { told.push(why); });
      c.t[which] += 53_000;
      k.check();
      c.t[which] += 1_000;
      expect(() => { k.check(); }, which).toThrow("it was not renewed in time");
      expect(() => { k.check(); }, which).toThrow("it was not renewed in time");
      expect(told).toEqual(["it was not renewed in time"]);
    }
  });

  it("a store that does not answer: no call to a bank is let through, and the lease runs out by itself", async () => {
    const c = clock();
    const down: LeaseStore = { acquire: async () => "token", renew: async () => { throw new Error("the store is away"); }, release: async () => undefined };
    const k = await LeaseKeeper.take(down, { clock: c });
    await expect(k.confirm()).rejects.toThrow("the store is away");
    k.check();
    c.pass(54_000);
    await expect(k.confirm()).rejects.toThrow("not renewed in time");
  });

  it("is renewed while the host runs, and an answer that comes after it was lost does not bring it back", async () => {
    let renewed = 0;
    const store: LeaseStore = { acquire: async () => "token", renew: async () => { renewed++; return renewed < 3; }, release: async () => undefined };
    const k = await LeaseKeeper.take(store, { ttlMs: 400 });
    const lost = new Promise<string>((ok) => { k.onLost(ok); });
    expect(await lost).toBe("another host has it");
    expect(renewed).toBe(3);
    await expect(k.confirm()).rejects.toThrow("another host has it");
    expect(renewed).toBe(3);
  });

  it("asked for by six processes at the same moment, it is one's", { timeout: 60_000 }, async () => {
    const file = join(folder(), "l"), at = String(Date.now() + 4_000);
    const said = await Promise.all(Array.from({ length: 6 }, () => new Promise<string>((ok) => {
      const p = spawn(process.execPath, ["--import", "tsx", "test/support/nodeLeaseChild.ts", file, at], { stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      p.stdout.on("data", (b: Buffer) => { out += b.toString(); });
      p.on("exit", () => { ok(out); });
    })));
    expect(said.sort()).toEqual(["REFUSED", "REFUSED", "REFUSED", "REFUSED", "REFUSED", "TOOK"]);
  });
});

describe("the lease on a full disk", () => {
  it("is renewed, given back and taken again in the room it has already: nothing new is written for it", async () => {
    const file = join(folder(), "l"), store = localLease(file), room = () => ["", "-journal"].map((x) => { const s = statSync(file + x); return [s.ino, s.size, s.blocks]; });
    const token = await store.acquire(60_000);
    const had = room();
    for (let i = 0; i < 20; i++) expect(await store.renew(token!, 60_000)).toBe(true);
    await store.release(token!);
    expect(await localLease(file).acquire(60_000)).not.toBeNull();
    expect(room()).toEqual(had);
  });
});

describe("a ledger file", () => {
  it.runIf(process.platform === "linux")("keeps what SQLite sets aside in memory: a container has no folder it could write that to", () => {
    const db = openLedgerFile(join(folder(), "a.sqlite"), { name: "a", known: false });
    db.exec("CREATE TABLE t (k INTEGER, b BLOB); WITH n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000) INSERT INTO t SELECT i, randomblob(4000) FROM n");
    const aside = () => readdirSync("/proc/self/fd").map((f) => { try { return readlinkSync(`/proc/self/fd/${f}`); } catch { return ""; } }).filter((f) => f.endsWith("(deleted)"));
    const before = aside();
    let seen: string[] | null = null;
    // A sort of 40 MB, more than SQLite sorts in its cache.
    for (const _row of db.prepare("SELECT k, b FROM t ORDER BY b").iterate()) seen ??= aside();
    expect(seen).toEqual(before);
    db.close();
  });

  it("is opened with a rollback journal, synced to the disk, and locked until it is closed", () => {
    const file = join(folder(), "a.sqlite");
    const db = openLedgerFile(file, { name: "a", known: false });
    const is = (p: string) => db.pragma(p, { simple: true });
    expect([is("journal_mode"), is("synchronous"), is("locking_mode"), is("foreign_keys"), is("secure_delete")]).toEqual(["delete", 3, "exclusive", 1, 1]);
    // Before anything was written or read through it.
    expect(() => openLedgerFile(file, { name: "a", known: true })).toThrow("a is not opened: another process holds it; nothing is paid from it");
    const reader = new Database(file, { readonly: true, timeout: 0 });
    expect(() => reader.prepare("SELECT * FROM sqlite_master").all()).toThrow(/locked/);
    reader.close();
    db.close();
    openLedgerFile(file, { name: "a", known: true }).close();
  });

  it("that this host did not make, that has two names, or that is a link or a folder, is refused", () => {
    const dir = folder(), file = join(dir, "a.sqlite");
    new Database(file).exec("CREATE TABLE t (a)").close();
    expect(() => openLedgerFile(file, { name: "a", known: false })).toThrow("it is not a file of this host");
    const own = join(dir, "own.sqlite");
    openLedgerFile(own, { name: "own", known: false }).close();
    symlinkSync(own, join(dir, "link.sqlite"));
    expect(() => openLedgerFile(join(dir, "link.sqlite"), { name: "a", known: false })).toThrow("it is not a plain file");
    expect(() => openLedgerFile(dir, { name: "a", known: false })).toThrow("it is not a plain file");
    linkSync(own, join(dir, "second.sqlite"));
    expect(() => openLedgerFile(own, { name: "a", known: true })).toThrow("hard links");
  });

  it("whose index does not agree with its rows is refused: a payout's own row could be missed", () => {
    const file = join(folder(), "a.sqlite");
    const db = openLedgerFile(file, { name: "a", known: false });
    db.exec("CREATE TABLE p (id TEXT, amount INTEGER); CREATE UNIQUE INDEX one ON p (id); INSERT INTO p VALUES ('r1', 1), ('r2', 2)");
    db.close();
    // As damage would leave it: the index says another id than the row does.
    const raw = readFileSync(file), at = raw.lastIndexOf("r1");
    raw.write("r0", at);
    rmSync(file);
    const harmed = join(root, `harmed-${n}.sqlite`);
    writeFileSync(harmed, raw);
    expect(() => openLedgerFile(harmed, { name: "a", known: true })).toThrow(/it is damaged/);
  });
});

describe("a company's storage", () => {
  const storage = (mayAct: () => void = yes) => {
    const file = join(folder(), "a.sqlite"), db = openLedgerFile(file, { name: "a", known: false });
    return { file, db, s: new CompanyStorage(db, mayAct) };
  };

  it("answers as SqlStorage does: positions, bytes, errors in its words, and no transaction or other file by hand", () => {
    const { s } = storage();
    s.sql.exec("CREATE TABLE t (a UNIQUE, b)");
    s.sql.exec("INSERT INTO t (a, b) VALUES (@x, ?)", 1, new Uint8Array([1, 2]).buffer);
    expect(new Uint8Array(s.sql.exec("SELECT b FROM t").toArray()[0]!.b as ArrayBuffer)).toEqual(new Uint8Array([1, 2]));
    expect(() => s.sql.exec("INSERT INTO t (a) VALUES (1)")).toThrow("UNIQUE constraint failed: t.a: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)");
    expect(() => s.sql.exec("INSERT INTO t (a) VALUES (?)")).toThrow("Wrong number of parameter bindings");
    expect(() => s.sql.exec("INSERT INTO t (a) VALUES (?)", undefined)).toThrow("Wrong number of parameter bindings");
    // The engine's own handle on it says them in better-sqlite3's words again.
    expect(() => doDb(s).prepare("INSERT INTO t (a) VALUES (1)").run()).toThrow(expect.objectContaining({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: t.a" }) as Error);
  });

  it("refuses a transaction, another file or a safety setting by hand, wherever in the text it stands", () => {
    const { s, db } = storage();
    s.sql.exec("CREATE TABLE t (a)");
    const off = "PRAGMA synchronous = OFF", body = "CREATE TRIGGER x AFTER INSERT ON t BEGIN SELECT CASE WHEN 1 THEN 2 END; SELECT 1; END";
    for (const q of [
      "BEGIN", "-- a note\nCOMMIT", "SAVEPOINT x", "ATTACH 'other.sqlite' AS o", "VACUUM INTO 'copy.sqlite'",
      off, "PRAGMA journal_mode = WAL", "PRAGMA main.locking_mode = NORMAL", "PRAGMA synchronous(OFF)", 'PRAGMA "synchronous" = OFF', "PRAGMA main . [synchronous] = OFF", "PRAGMA schema_version = 1", "PRAGMA journal_mode",
      `/* a note */ ${off}`, `-- a note\n${off}`, `/**/PRAGMA/**/synchronous/**/=/**/OFF`, `SELECT 1; ${off}`, `SELECT ';'; ${off}`, `SELECT 1 /* ; */; -- ;\n${off};`, `EXPLAIN ${off}`, `\uFEFF${off}`,
      "SELECT 1; COMMIT", "SELECT 1;; COMMIT; BEGIN", `${body}; COMMIT`, `${body} /* ; */ ; ${off}`, "CREATE TRIGGER begin AFTER INSERT ON t BEGIN SELECT 1; END; COMMIT",
    ]) expect(() => s.sql.exec(q), q).toThrow("not authorized");
    expect([db.pragma("synchronous", { simple: true }), db.pragma("locking_mode", { simple: true }), db.pragma("journal_mode", { simple: true })]).toEqual([3, "exclusive", "delete"]);
    // What only looks like one passes: a trigger's body, a word in quotes or in a note, a CASE, and the settings the engine asks.
    s.sql.exec(`${body}; INSERT INTO t VALUES ('x; COMMIT; PRAGMA synchronous = OFF') -- COMMIT`);
    for (const q of ["SELECT 'BEGIN' AS \"COMMIT\"", "SELECT CASE WHEN 1 THEN 2 END AS n", "PRAGMA table_info(t)", "PRAGMA foreign_key_check", "PRAGMA defer_foreign_keys = TRUE"]) s.sql.exec(q);
    expect(s.sql.exec("SELECT count(*) AS n FROM t").toArray()).toEqual([{ n: 1 }]);
  });

  it("an error the caller throws in a transaction comes out as it is, its code too", () => {
    const { s } = storage();
    s.sql.exec("CREATE TABLE t (a UNIQUE)");
    const own = new SqliteError("UNIQUE constraint failed: t.a", "SQLITE_CONSTRAINT_UNIQUE");
    const thrown = (act: () => unknown): unknown => { try { act(); } catch (e) { return e; } return null; };
    expect(thrown(() => s.transactionSync(() => { throw own; }))).toBe(own);
    expect(thrown(() => s.transactionSync(() => s.transactionSync(() => { throw own; })))).toBe(own);
    // As the engine meets it: through its own handle, from a statement inside its own transaction.
    const db = doDb(s);
    const twice = db.transaction(() => { for (let i = 0; i < 2; i++) db.prepare("INSERT INTO t VALUES (1)").run(); });
    expect(thrown(() => twice())).toMatchObject({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: t.a" });
    expect(s.sql.exec("SELECT * FROM t").toArray()).toEqual([]);
  });

  it("after one error of the disk nothing more is read or written, though the disk answers again", async () => {
    const { s, file } = storage();
    s.sql.exec("CREATE TABLE t (a)");
    const bad = failingStatement("a.sqlite", /INSERT INTO t/, "SQLITE_IOERR_FSYNC");
    expect(() => s.sql.exec("INSERT INTO t VALUES (1)")).toThrow("disk I/O error: SQLITE_IOERR (extended: SQLITE_IOERR_FSYNC)");
    expect(bad.failed()).toBe(1);
    const closed = "this company's ledger is closed (its file failed, and a restart has to look at it first); nothing was done";
    expect(() => s.sql.exec("INSERT INTO t VALUES (2)")).toThrow(closed);
    expect(() => s.sql.exec("SELECT 1")).toThrow(closed);
    expect(() => s.transactionSync(() => 1)).toThrow(closed);
    await expect(s.setAlarm(1)).rejects.toThrow(closed);
    expect(s.open).toBe(false);
    s.close("done");
    openLedgerFile(file, { name: "a", known: true }).close();
  });

  it("a rollback that fails closes the file: what was not taken back is never committed", () => {
    const { s, db } = storage();
    s.sql.exec("CREATE TABLE t (a)");
    const exec = db.exec.bind(db);
    vi.spyOn(db, "exec").mockImplementation((q: string) => { if (q === "ROLLBACK") throw Object.assign(new Error("no"), { code: "SQLITE_ERROR" }); return exec(q); });
    expect(() => s.transactionSync(() => { s.sql.exec("INSERT INTO t VALUES (1)"); throw new Error("mine"); })).toThrow("mine");
    expect(() => s.sql.exec("INSERT INTO t VALUES (2)")).toThrow("a transaction could not be taken back");
  });

  it("a transaction is all or nothing, one inside it takes back its own part, and a full disk ends all of it", () => {
    const { s, db } = storage();
    s.sql.exec("CREATE TABLE t (a, big)");
    const add = (a: number) => { s.sql.exec("INSERT INTO t (a) VALUES (?)", a); };
    const all = () => s.sql.exec("SELECT a FROM t").toArray().map((r) => r.a);
    s.transactionSync(() => { add(1); expect(() => s.transactionSync(() => { add(2); throw new Error("no"); })).toThrow("no"); add(3); });
    expect(() => s.transactionSync(() => { add(4); throw new Error("all of it"); })).toThrow("all of it");
    expect(all()).toEqual([1, 3]);
    // SQLite ends the transaction itself here. The error is caught, as code in between might: what follows must not be written alone.
    db.pragma(`max_page_count = ${Number(db.pragma("page_count", { simple: true })) + 2}`);
    expect(() => s.transactionSync(() => {
      add(5);
      try { s.sql.exec("INSERT INTO t (a, big) VALUES (6, zeroblob(1000000))"); } catch { /* swallowed */ }
      add(7);
    })).toThrow(/full|ended by the database/);
    expect(all()).toEqual([1, 3]);
    add(8);
    expect(all()).toEqual([1, 3, 8]);
  });

  it("writes nothing once the lease is lost, also what a transaction under way had written", () => {
    let held = true;
    const { s } = storage(() => { if (!held) throw new Error("lost"); });
    s.sql.exec("CREATE TABLE t (a)");
    expect(() => s.transactionSync(() => { s.sql.exec("INSERT INTO t VALUES (1)"); held = false; })).toThrow("lost");
    expect(() => s.sql.exec("INSERT INTO t VALUES (2)")).toThrow("lost");
    held = true;
    expect(s.sql.exec("SELECT * FROM t").toArray()).toEqual([]);
  });

  it("a wipe leaves nothing of the company in the file, and the file stays this host's", async () => {
    const { s, db, file } = storage();
    s.sql.exec("CREATE TABLE p (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT); CREATE TABLE c (p INTEGER REFERENCES p (id)); CREATE VIEW v AS SELECT * FROM p; CREATE TRIGGER keep BEFORE DELETE ON p BEGIN SELECT RAISE(ABORT, 'append only'); END");
    s.sql.exec("INSERT INTO p (name) VALUES ('Zeeland Verpakkingen')");
    s.sql.exec("INSERT INTO c VALUES (1)");
    await s.setAlarm(5);
    await s.deleteAll();
    expect(s.alarmAt()).toBeNull();
    expect(s.sql.exec("SELECT name FROM sqlite_master WHERE name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").toArray()).toEqual([]);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    s.close("done");
    for (const f of readdirSync(join(file, ".."))) expect(readFileSync(join(file, "..", f)).includes("Zeeland"), f).toBe(false);
    openLedgerFile(file, { name: "a", known: true }).close();
    expect(() => s.sql.exec("SELECT 1")).toThrow("this company's ledger is closed (done); nothing was done");
  });
});

describe("the cloud's database over a file", () => {
  const cloud = () => {
    const db = openLedgerFile(join(folder(), "cloud.sqlite"), { name: "the cloud's database", known: false });
    for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
    const d1 = fileD1(db, yes);
    return { db, d1, sql: d1Sql(d1) };
  };

  it("a batch is all or nothing, and one the lease was lost in is nothing", async () => {
    const { db, d1 } = cloud();
    await d1.exec("CREATE TABLE t (a UNIQUE)");
    await d1.batch([d1.prepare("INSERT INTO t VALUES (?)").bind(1), d1.prepare("INSERT INTO t VALUES (?)").bind(2)]);
    await expect(d1.batch([d1.prepare("INSERT INTO t VALUES (?)").bind(3), d1.prepare("INSERT INTO t VALUES (?)").bind(1)])).rejects.toThrow("D1_ERROR: UNIQUE constraint failed: t.a: SQLITE_CONSTRAINT");
    await expect(d1.batch([d1.prepare("INSERT INTO t VALUES (?)").bind(4), {} as never])).rejects.toThrow("not a statement of this database");
    let asked = 0;
    const losing = fileD1(db, () => { if (++asked === 2) throw new Error("lost"); });
    await expect(losing.batch([losing.prepare("INSERT INTO t VALUES (?)").bind(5)])).rejects.toThrow("lost");
    expect((await d1.prepare("SELECT a FROM t ORDER BY a").all<{ a: number }>()).results).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it("counts what a write changed, also one that returns rows; a read changed nothing; undefined is refused", async () => {
    const { d1 } = cloud();
    await d1.exec("CREATE TABLE t (a, b)");
    const changes = async (q: string, ...v: number[]) => (await d1.prepare(q).bind(...v).run()).meta.changes;
    expect(await changes("INSERT INTO t VALUES (?, 1), (?, 1)", 1, 2)).toBe(2);
    expect(await changes("UPDATE t SET b = 2 WHERE a = ?", 9)).toBe(0);
    expect(await changes("UPDATE t SET b = 2 RETURNING a")).toBe(2);
    expect(await changes("UPDATE t SET b = 3 WHERE a = ? RETURNING a", 9)).toBe(0);
    expect(await changes("SELECT * FROM t")).toBe(0);
    expect(await d1.prepare("SELECT a FROM t WHERE a = 9").first()).toBeNull();
    expect(() => d1.prepare("SELECT ?").bind(undefined as never)).toThrow("D1_TYPE_ERROR");
    await expect(d1.prepare("SELECT * FROM nowhere").all()).rejects.toThrow(/no such table: nowhere/);
    await expect(d1.prepare("ALTER TABLE t ADD COLUMN a").run()).rejects.toThrow(/duplicate column/);
  });

  it("after one error of the disk it answers nothing more, though the disk answers again", async () => {
    const { d1 } = cloud();
    const bad = failingStatement("cloud.sqlite", /FROM tenants/, "SQLITE_IOERR_READ");
    await expect(d1.prepare("SELECT id FROM tenants").all()).rejects.toThrow("D1_ERROR: disk I/O error: SQLITE_IOERR");
    expect(bad.failed()).toBe(1);
    const closed = "the cloud's database is closed (its file failed, and a restart has to look at it first); nothing was done";
    await expect(d1.prepare("SELECT id FROM tenants").all()).rejects.toThrow(closed);
    await expect(d1.batch([d1.prepare("SELECT 1")])).rejects.toThrow(closed);
    await expect(d1.exec("SELECT 1")).rejects.toThrow(closed);
  });

  it("a transaction left open in it closes it: nothing is said to be written that is gone at the close", async () => {
    const closed = "a transaction was left open in it, and a restart has to look at it first";
    // A script that stops halfway, or never ends what it began.
    for (const script of ["BEGIN; INSERT INTO t VALUES (1); INSERT INTO nowhere VALUES (1); COMMIT", "BEGIN; INSERT INTO t VALUES (1)"]) {
      const { d1 } = cloud();
      await d1.exec("CREATE TABLE t (a)");
      await d1.exec("BEGIN; INSERT INTO t VALUES (0); COMMIT");
      await expect(d1.exec(script), script).rejects.toThrow(/no such table: nowhere|left a transaction open/);
      await expect(d1.prepare("INSERT INTO t VALUES (2)").run(), script).rejects.toThrow(closed);
    }
    // A batch whose rollback fails, with a code that says nothing of the file.
    const { db, d1 } = cloud();
    await d1.exec("CREATE TABLE t (a UNIQUE)");
    const statement = Object.getPrototypeOf(db.prepare("SELECT 1")) as Database.Statement, run = statement.run;
    vi.spyOn(statement, "run").mockImplementation(function (this: Database.Statement, ...a: unknown[]) {
      if (this.source === "ROLLBACK") throw Object.assign(new Error("cannot rollback"), { code: "SQLITE_ERROR" });
      return run.apply(this, a);
    });
    await expect(d1.batch([d1.prepare("INSERT INTO t VALUES (1)"), d1.prepare("INSERT INTO t VALUES (1)")])).rejects.toThrow("cannot rollback");
    await expect(d1.prepare("INSERT INTO t VALUES (2)").run()).rejects.toThrow(closed);
  });

  it("the texts cloud/src/tenant.ts reads mean the same: a lost race, a spend over the day's or the month's cap, one replayed, one revoked", async () => {
    const { sql } = cloud();
    const at = "2026-12-22T09:00:00.000Z", hex = (c: string) => c.repeat(64);
    await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, 'a', 'A', 'en', ?)", [A, at]);
    const t = new TenantDb(sql, A);
    const row = t.insert("agent_passports", { passport_id: "ap-1", sha256: hex("a"), agent_id: "agent", body_json: "{}", company_sig_json: "{}", cfo_sig_json: "{}", issued_at: at, issued_by: "u_owner", revoked_at: null, revoked_by: null });
    await t.apply([row]);
    await expect(t.apply([row])).rejects.toThrow(WriteConflict);
    expect(await t.count("agent_passports")).toBe(1);

    const spend = async (o: { nonce: string; day?: string }) => (await t.reserveAgentSpend({ passport_sha256: hex("a"), day: "2026-12-22", month: "2026-12", amount_cents: 60, per_day_cents: 100, per_month_cents: 150, at, ...o })).result;
    expect(await spend({ nonce: "n1" })).toBe("reserved");
    expect(await spend({ nonce: "n1" })).toBe("replayed");
    expect(await spend({ nonce: "n2" })).toBe("over_day");
    expect(await spend({ nonce: "n3", day: "2026-12-23" })).toBe("reserved");
    expect(await spend({ nonce: "n4", day: "2026-12-24" })).toBe("over_month");
    await sql.run("UPDATE agent_passports SET revoked_at = ? WHERE tenant_id = ?", [at, A]);
    expect(await spend({ nonce: "n5", day: "2026-12-24" })).toBe("revoked");
    // What was refused left nothing behind: each was one batch.
    expect(await t.count("agent_spend_nonces")).toBe(2);
    expect(await t.count("agent_spend_days")).toBe(2);
  });
});

describe("the host", () => {
  const hosts: NodeHost[] = [];
  beforeEach(() => { engine.opened = []; engine.retried = []; engine.until = ""; engine.gate = null; engine.broken = ""; });
  afterEach(async () => { for (const h of hosts.splice(0)) await h.stop(50); });
  /** The cloud's database is left without its tables but these: each company is open, no freeze stands. */
  const prepare: NodeHostOptions["prepare"] = async (db) => {
    await db.exec("CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT, language TEXT, closed_at TEXT); CREATE TABLE IF NOT EXISTS try_companies (tenant_id TEXT, expires_at TEXT, wiped_at TEXT)");
    for (const id of [A, B]) await db.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES (?, 'Co')").bind(id).run();
  };
  /** The first start on a folder makes it; every later one says nothing of it, as a deployment does. */
  const begun = new Set<string>();
  async function start(dir: string, o: Partial<NodeHostOptions> = {}): Promise<NodeHost> {
    const create = !begun.has(dir);
    begun.add(dir);
    const h = await NodeHost.start({ ...(create ? { create } : {}), dataDir: join(dir, "data"), lease: localLease(join(dir, "lease")), env: { RP_ID: "x", ORIGIN: "https://x" }, prepare, alarmCheckMs: 10, ...o });
    hosts.push(h);
    return h;
  }
  const direct = (h: NodeHost, name: string, tenantId: string, method = "status") => h.namespace.get(h.namespace.idFromName(name)).call(tenantId, method as keyof EngineApi, []);

  it("one object per company, one file per object; a call for another company's engine is refused, on the first call too", async () => {
    const dir = folder(), h = await start(dir);
    expect(await direct(h, A, B)).toEqual({ ok: false, error: "this engine is another company's" });
    expect(readdirSync(join(dir, "data", "companies"))).toEqual([]);
    const api = engineStubs(h.namespace);
    expect(await Promise.all([api(A).status(), api(A).status(), api(B).status()])).toEqual([{ for: A }, { for: A }, { for: B }]);
    expect(engine.opened).toEqual([A, B]);
    expect(await direct(h, A, B)).toEqual({ ok: false, error: "this engine is another company's" });
    expect(readdirSync(join(dir, "data", "companies")).filter((f) => !f.endsWith("-journal")).sort()).toEqual([`${A}.sqlite`, `${B}.sqlite`]);
  });

  it("a company's id cannot name a file outside its folder, nor another file in it", async () => {
    const dir = folder(), h = await start(dir);
    for (const id of ["../host", "../../escaped", "t_../../../x", "t_alpha/../../x", "/tmp/t_alphaalpha", "t_alpha.sqlite", "t_alphaalpha01\0", "t_alphaalpha01\n", "cloud", "host", "", "t_", "__proto__", `t_${"a".repeat(65)}`]) {
      expect(await direct(h, id, id), JSON.stringify(id)).toMatchObject({ ok: false, error: "not a company's id; nothing was opened" });
    }
    expect(readdirSync(join(dir, "data", "companies"))).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(["data", "lease", "lease-journal"]);
    expect(engine.opened).toEqual([]);
  });

  it("what crosses to an engine and back is a copy", async () => {
    const h = await start(folder());
    const bytes = new Uint8Array([7, 7]);
    const back = await engineStubs(h.namespace)(A).upload({ bytes, filename: "x.pdf" }) as unknown as { bytes: Uint8Array };
    expect(bytes).toEqual(new Uint8Array([7, 7]));
    expect(back.bytes).not.toBe((engine.seen.at(-1) as { bytes: Uint8Array }).bytes);
  });

  it("a company placed in the EU is served only where the host says it is in the EU", async () => {
    const eu = async () => "eu" as const;
    await expect(engineStubs((await start(folder())).namespace, eu)(A).status()).rejects.toThrow("this company's engine lives in the EU");
    expect(await engineStubs((await start(folder(), { inEu: true })).namespace, eu)(A).status()).toEqual({ for: A });
  });

  it("an alarm set before a stop rings once after the restart; one that is due later waits", async () => {
    const dir = folder(), h = await start(dir);
    engine.until = new Date(Date.now() + 400).toISOString();
    await direct(h, A, A, "status");
    await engineStubs(h.namespace)(A).approve({ proposal_id: "P-1" } as never);
    await h.stop();
    expect(engine.retried).toEqual([]);
    const again = await start(dir);
    expect(engine.retried).toEqual([]);
    await vi.waitFor(() => { expect(engine.retried).toEqual(["P-1"]); }, { timeout: 3_000 });
    await new Promise((ok) => setTimeout(ok, 150));
    expect(engine.retried).toEqual(["P-1"]);
    await again.stop();
  });

  /** The object's alarm with the test's own in its place; the row in the company's file, and how often it rang. */
  async function ringing(h: NodeHost, act: (s: CompanyStorage, n: number) => Promise<void>): Promise<{ s: CompanyStorage; rung(): number }> {
    await direct(h, A, A);
    const s = engine.storage as CompanyStorage;
    const { CompanyEngine } = await import("../cloud/src/engine/object.js");
    let rung = 0;
    vi.spyOn(CompanyEngine.prototype, "alarm").mockImplementation(async () => { await act(s, ++rung); });
    return { s, rung: () => rung };
  }
  const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  const soon = { interval: 5, timeout: 4_000 };

  it("an alarm that fails is rung again, not at once over and over, and its row stays until it was answered", async () => {
    const { s, rung } = await ringing(await start(folder()), async (_s, n) => { if (n === 1) throw new Error("not now"); });
    await s.setAlarm(Date.now() - 1);
    await vi.waitFor(() => { expect(rung()).toBe(1); }, soon);
    await pause(300);
    expect(rung()).toBe(1);
    expect(s.alarmAt()).not.toBeNull();
    await vi.waitFor(() => { expect(rung()).toBe(2); }, soon);
    await vi.waitFor(() => { expect(s.alarmAt()).toBeNull(); }, soon);
  });

  it("a file that was full and then failed stays shut: it is not opened anew without a restart", { timeout: 15_000 }, async () => {
    const failed: string[] = [], h = await start(folder(), { onFileFailed: (f) => { failed.push(f); } });
    const { s } = await ringing(h, async () => undefined);
    const full = failingStatement(`${A}.sqlite`, /INSERT INTO _cf_node_alarm/, "SQLITE_FULL");
    await expect(s.setAlarm(1e13)).rejects.toThrow("full");
    await direct(h, A, A);
    expect(full.failed()).toBe(1);
    vi.restoreAllMocks();
    const broken = failingStatement(`${A}.sqlite`, /INSERT INTO _cf_node_alarm/, "SQLITE_IOERR_FSYNC");
    await expect(s.setAlarm(1e13)).rejects.toThrow("disk I/O error");
    expect(broken.failed()).toBe(1);
    const opened = engine.opened.length;
    await pause(3_000);
    expect([failed, engine.opened.length, engine.storage === s]).toEqual([[`the ledger of ${A}`], opened, true]);
    await expect(s.setAlarm(1)).rejects.toThrow("its file failed, and a restart has to look at it first");
  });

  it("a call that finds the disk full while its alarm is being answered is not lost: the company is opened anew by itself", { timeout: 15_000 }, async () => {
    const h = await start(folder()), { s, rung } = await ringing(h, async () => undefined);
    await s.setAlarm(Date.now() - 1);
    // Between the last look for a full disk and the end of the ring, a call's write is lost and the call ends.
    const drop = s.deleteAlarm.bind(s);
    let once = true;
    vi.spyOn(s, "deleteAlarm").mockImplementation(async () => { await drop(); if (once) { once = false; s.full = true; } });
    await s.setAlarm(Date.now() - 1);
    await vi.waitFor(() => { expect(rung()).toBeGreaterThan(0); expect(once).toBe(false); }, soon);
    await vi.waitFor(() => { expect(s.open).toBe(false); }, soon);
    // Opened anew by the host: the call after it finds a storage that is open.
    expect(await direct(h, A, A)).toMatchObject({ ok: true });
  });

  it("a company that was opened anew after a full disk and is refused then: the host says that a file failed", { timeout: 15_000 }, async () => {
    const dir = folder(), failed: string[] = [], h = await start(dir, { onFileFailed: (f) => { failed.push(f); } });
    const { s } = await ringing(h, async () => undefined);
    failingStatement(`${A}.sqlite`, /INSERT INTO _cf_node_alarm/, "SQLITE_FULL");
    await expect(s.setAlarm(1e13)).rejects.toThrow("full");
    // Its file is gone by the time it is opened again.
    const close = s.close.bind(s);
    vi.spyOn(s, "close").mockImplementation((why: string) => { close(why); rmSync(join(dir, "data", "companies", `${A}.sqlite`)); });
    await direct(h, A, A);
    await vi.waitFor(() => { expect(failed).toEqual([`the ledger of ${A}`]); }, soon);
  });

  it("is rung again also while nothing can be written: a full disk does not end a company's alarms", { timeout: 15_000 }, async () => {
    // Its second ring still finds the disk full: neither the failure nor the answer could be written down.
    const { s, rung } = await ringing(await start(folder()), async (_s, n) => { if (n === 1) throw new Error("not now"); });
    await s.setAlarm(Date.now() - 1);
    // After the lost write the company is opened anew, on a storage of its own.
    const now = () => (engine.storage as CompanyStorage).alarmAt();
    const full = failingStatement(`${A}.sqlite`, /(?:INSERT INTO|DELETE FROM) _cf_node_alarm/, "SQLITE_FULL", Infinity);
    await vi.waitFor(() => { expect(rung()).toBe(2); }, soon);
    await vi.waitFor(() => { expect(full.failed()).toBeGreaterThan(0); }, soon);
    full.heal();
    await vi.waitFor(() => { expect(rung()).toBe(3); }, { interval: 5, timeout: 6_000 });
    expect(s.open).toBe(false);
    await vi.waitFor(() => { expect(now()).toBeNull(); }, soon);
  });

  it("an alarm the object sets while it is rung stands, and rings at its own time", async () => {
    let next = 0;
    const { s, rung } = await ringing(await start(folder()), async (st, n) => { if (n === 1) { next = Date.now() + 400; await st.setAlarm(next); await pause(20); } });
    await s.setAlarm(Date.now() - 1);
    await vi.waitFor(() => { expect(rung()).toBe(1); }, soon);
    await pause(100);
    expect(s.alarmAt()).toBe(next);
    expect(rung()).toBe(1);
    await vi.waitFor(() => { expect(rung()).toBe(2); }, soon);
    expect(Date.now()).toBeGreaterThanOrEqual(next);
  });

  it("a company whose file was held at the start, opened by a later call, has its alarm then", async () => {
    const dir = folder(), h = await start(dir);
    engine.until = new Date(Date.now() + 100).toISOString();
    await engineStubs(h.namespace)(A).approve({ proposal_id: "P-1" } as never);
    await h.stop();
    const other = new Database(join(dir, "data", "companies", `${A}.sqlite`));
    other.exec("BEGIN IMMEDIATE");
    const again = await start(dir);
    await pause(200);
    expect(await direct(again, A, A)).toMatchObject({ ok: false, error: expect.stringContaining("another process holds it") as string });
    other.close();
    expect(engine.retried).toEqual([]);
    expect(await direct(again, A, A)).toMatchObject({ ok: true });
    await vi.waitFor(() => { expect(engine.retried).toEqual(["P-1"]); }, soon);
  });

  it("a file another process held at the start is tried again by itself, later each time; one that a person has to judge is not", { timeout: 20_000 }, async () => {
    const dir = folder(), h = await start(dir), file = (id: string) => join(dir, "data", "companies", `${id}.sqlite`);
    const HELD = "t_heldheld01", harmed = { t_damaged001: "it is damaged", t_isgone0001: "it is gone", t_isempty001: "it is empty", t_another001: "it is another company's" };
    const ids = [HELD, ...Object.keys(harmed)];
    engine.until = new Date(Date.now() + 100).toISOString();
    for (const id of ids) {
      await h.db.prepare("INSERT INTO tenants (id, name) VALUES (?, 'Co')").bind(id).run();
      await engineStubs(h.namespace)(id).approve({ proposal_id: `P-${id}` } as never);
    }
    await h.stop();
    const good = new Map(ids.map((id) => [id, readFileSync(file(id))]));
    writeFileSync(file("t_damaged001"), "not a ledger ".repeat(1_000));
    rmSync(file("t_isgone0001"));
    writeFileSync(file("t_isempty001"), "");
    writeFileSync(file("t_another001"), good.get(HELD)!);
    const other = new Database(file(HELD));
    other.exec("BEGIN IMMEDIATE");
    const said = vi.spyOn(console, "error");
    const refusals = (id: string) => said.mock.calls.map((c) => JSON.parse(String(c[0])) as { event: string; company?: string; error: string; again_ms: number | null }).filter((l) => l.event === "node_host_ledger_refused" && l.company === id);
    engine.opened = [];
    const again = await start(dir);
    // The others are put right at once, so that only not being tried again keeps them shut.
    for (const id of Object.keys(harmed)) writeFileSync(file(id), good.get(id)!);
    await vi.waitFor(() => { expect(refusals(HELD).map((l) => l.again_ms)).toEqual([2_000, 4_000]); }, { interval: 20, timeout: 5_000 });
    expect(engine.retried).toEqual([]);
    other.close();
    // Nobody calls.
    await vi.waitFor(() => { expect(engine.retried).toEqual([`P-${HELD}`]); }, { interval: 20, timeout: 7_000 });
    expect(engine.opened).toEqual([HELD]);
    for (const [id, why] of Object.entries(harmed)) expect(refusals(id), id).toEqual([expect.objectContaining({ again_ms: null, error: expect.stringContaining(why) as string })]);
    // A person put it right and asks for it: the call opens it.
    expect(await direct(again, "t_damaged001", "t_damaged001")).toMatchObject({ ok: true });
  });

  it("the ledgers are read through one after the other with the lease renewed between them: together they cannot use it up", async () => {
    const dir = folder(), h = await start(dir), ids = ["t_company01", "t_company02", "t_company03", "t_company04"];
    for (const id of ids) { await h.db.prepare("INSERT INTO tenants (id, name) VALUES (?, 'Co')").bind(id).run(); await direct(h, id, id); }
    await h.stop();
    // Each reading takes twenty seconds of a lease of sixty.
    let ahead = 0;
    const wall = () => Date.now() + ahead, clock = { wall, steady: () => performance.now() + ahead };
    const pragma = Database.prototype.pragma;
    let read = 0;
    vi.spyOn(Database.prototype, "pragma").mockImplementation(function (this: Database.Database, ...a: Parameters<typeof pragma>) {
      if (a[0].startsWith("integrity_check")) { ahead += 20_000; read++; }
      return pragma.apply(this, a) as unknown;
    });
    const again = await start(dir, { lease: localLease(join(dir, "lease"), wall), leaseOptions: { clock }, onLost: () => undefined });
    expect(read).toBe(6);
    for (const id of ids) expect(await direct(again, id, id)).toEqual({ ok: true, value: { for: id } });
  });

  it("a stop takes in nothing more, waits for what is under way, then gives the lease back", async () => {
    const dir = folder(), h = await start(dir);
    let go = () => undefined as void;
    engine.gate = new Promise<void>((ok) => { go = ok; });
    const under = direct(h, A, A);
    await new Promise((ok) => setTimeout(ok, 20));
    const stopped = h.stop();
    expect(await direct(h, A, A)).toEqual({ ok: false, error: "this host is stopping; nothing was done" });
    await expect(start(dir)).rejects.toThrow("another host holds the lease");
    go();
    expect(await under).toEqual({ ok: true, value: { for: A } });
    await stopped;
    expect(await direct(h, A, A)).toEqual({ ok: false, error: "this host has stopped; nothing was done" });
    await start(dir);
  });

  it("a look at a company that fails every time does not hold up its alarm; one of a test company past its time is no fault", { timeout: 15_000 }, async () => {
    const dir = folder(), h = await start(dir), GONE = "t_try_00000000000000aa";
    await h.db.batch([h.db.prepare("INSERT INTO tenants (id, name) VALUES (?, 'Co')").bind(GONE), h.db.prepare("INSERT INTO try_companies VALUES (?, '2026-01-01T00:00:00.000Z', NULL)").bind(GONE)]);
    await direct(h, GONE, GONE);
    engine.until = new Date(Date.now() + 200).toISOString();
    await engineStubs(h.namespace)(A).approve({ proposal_id: "P-1" } as never);
    await h.stop();
    engine.broken = "the status cannot be read";
    const said = vi.spyOn(console, "error");
    const faults = (id: string) => said.mock.calls.map((c) => JSON.parse(String(c[0])) as { event: string; company?: string; error: string }).filter((l) => l.event === "node_host_alarm_failed" && l.company === id).map((l) => l.error);
    await start(dir);
    await vi.waitFor(() => { expect(engine.retried).toEqual(["P-1"]); }, soon);
    await vi.waitFor(() => { expect(faults(A).length).toBeGreaterThan(1); }, soon);
    expect(new Set(faults(A))).toEqual(new Set(["the status cannot be read"]));
    expect(faults(GONE)).toEqual([]);
  });

  it("a folder that is empty, not there, or has lost its list is never taken for a first start; a first start says so, once", async () => {
    const dir = folder(), data = join(dir, "data");
    const plain = (more: Partial<NodeHostOptions> = {}) => { begun.add(dir); return start(dir, more); };
    // Not there, and as an unmounted disk leaves it: empty. Nothing is made in it.
    await expect(plain()).rejects.toThrow("the data folder is not opened: it is empty, or its disk is not mounted");
    expect(existsSync(data)).toBe(false);
    mkdirSync(data);
    await expect(plain()).rejects.toThrow("it is empty, or its disk is not mounted");
    expect(readdirSync(data)).toEqual([]);
    const h = await plain({ create: true });
    await direct(h, A, A);
    await h.stop();
    await expect(plain({ create: true })).rejects.toThrow("it was to be made new, and it holds host.sqlite, cloud.sqlite, companies already");
    // Only the cloud's database left: it knows the companies, and nothing here knows what they paid.
    rmSync(join(data, "host.sqlite")); rmSync(join(data, "companies"), { recursive: true });
    await expect(plain()).rejects.toThrow("it holds cloud.sqlite and not the host's own list, so a part of it was lost");
    await expect(plain({ create: true })).rejects.toThrow("it holds cloud.sqlite already");
    expect(readdirSync(data).filter((f) => !f.endsWith("-journal"))).toEqual(["cloud.sqlite"]);
  });

  it("a start that fails at the list leaves the cloud's database free too", async () => {
    const dir = folder();
    await (await start(dir)).stop();
    const bad = failingStatement("host.sqlite", /INSERT INTO files/, "SQLITE_FULL");
    await expect(start(dir)).rejects.toThrow("database or disk is full");
    expect(bad.failed()).toBe(1);
    expect(await direct(await start(dir), A, A)).toEqual({ ok: true, value: { for: A } });
  });

  it("does not start on a folder part of which was lost, and leaves neither a lock nor a lease behind", async () => {
    const dir = folder(), data = join(dir, "data");
    const h = await start(dir);
    await direct(h, A, A);
    await h.stop();
    const list = readFileSync(join(data, "host.sqlite")), cloud = readFileSync(join(data, "cloud.sqlite"));
    rmSync(join(data, "cloud.sqlite"));
    await expect(start(dir)).rejects.toThrow("the cloud's database is not opened: it is gone, and it was here before");
    writeFileSync(join(data, "cloud.sqlite"), cloud);
    rmSync(join(data, "host.sqlite"));
    await expect(start(dir)).rejects.toThrow("the data folder is not opened: it holds cloud.sqlite, companies and not the host's own list, so a part of it was lost");
    writeFileSync(join(data, "host.sqlite"), list);
    await expect(start(dir, { prepare: async () => { throw new Error("a migration failed"); } })).rejects.toThrow("a migration failed");
    expect(await direct(await start(dir), A, A)).toEqual({ ok: true, value: { for: A } });
  });
});
