// Sealed off-site backups, their restore, D1 point-in-time restore and the restart plan's checks (src/ops/offsiteBackup.ts,
// src/cli/offsiteBackup.ts, cloud/scripts/d1TimeTravel.ts, src/ops/restartCheck.ts; controls B2 and B3). Refusals first:
// no second location, a destination in the repository or not https, a backup that does not open as itself, a database
// whose chain breaks, a restore over a file, a production D1 restored without its name repeated. Then the round trips.
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { bookmarkOf, checkPoint, drill, PayoutsStillOn, restore, TimeTravelRefused, PAYMENT_TABLES, type Exec } from "../cloud/scripts/d1TimeTravel.js";
import { KEY_PRINTS_TABLE } from "../cloud/src/engine/companyKeyKept.js";
import { FILED_TABLE } from "../cloud/src/engine/filedPayouts.js";
import { SELF_PAY_KEPT_TABLE } from "../cloud/src/engine/selfPayKept.js";
import { SELF_PAY_RUNS_TABLE } from "../cloud/src/selfPayRun.js";
import { STOPS_TABLE } from "../cloud/src/engine/stopsKept.js";
import { REVOCATIONS_TABLE } from "../cloud/src/keylog/revocations.js";
import { SPEND_TABLE } from "../cloud/src/pilot.js";
import { audit } from "../src/audit/log.js";
import { run as cli } from "../src/cli/offsiteBackup.js";
import { generateRecipient, publicKeyFile, secretKeyFile } from "../src/crypto/pqenc/keys.js";
import { openDb } from "../src/db/open.js";
import { backupSigner, BackupRefused, checkSql, unquoted, compareFacts, destinationFrom, dirDestination, fetchBackup, httpDestination, loadSql, makeBackup, openBackup, pushBackup, restoreInto, sqlDump } from "../src/ops/offsiteBackup.js";
import { restartCheck } from "../src/ops/restartCheck.js";

const dir = mkdtempSync(join(tmpdir(), "offsite-backup-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const owner = generateRecipient();
const other = generateRecipient();
const signer = backupSigner(new Uint8Array(32).fill(7));
const SIGN_ENV = { PURSER_BACKUP_SIGNING_KEY: "07".repeat(32), PURSER_BACKUP_SIGNER_PUB: JSON.stringify({ ed25519: signer.ed25519, ml_dsa_65: signer.ml_dsa_65 }) };
const NOW = new Date("2026-12-05T09:00:00Z");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function ledgerBytes(rows = 4): Uint8Array {
  const db = openDb(":memory:");
  for (let i = 0; i < rows; i++) audit(db, "system", "reconcile.done", null, { n: String(i) }, NOW);
  const b = new Uint8Array(db.serialize());
  db.close();
  return b;
}

describe("refused", () => {
  it("no second location, or one in the repository, not https, or with a password in it", () => {
    expect(() => destinationFrom(undefined, {}, fetch)).toThrow(/no second location/);
    expect(() => dirDestination(join(process.cwd(), "docs"))).toThrow(/inside a git working tree/);
    expect(() => destinationFrom("http://backups.example.test/x", {}, fetch)).toThrow(/not https/);
    expect(() => httpDestination("https://u:p@backups.example.test/x", null, fetch)).toThrow(/user name or password/);
  });

  it("a ledger whose audit chain breaks is not backed up as if whole", async () => {
    const db = openDb(":memory:");
    audit(db, "system", "reconcile.done", null, { n: "1" }, NOW);
    audit(db, "system", "reconcile.done", null, { n: "2" }, NOW);
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET payload_json = ? WHERE seq = 1").run(JSON.stringify({ n: "9" }));
    const bytes = new Uint8Array(db.serialize());
    db.close();
    await expect(makeBackup("runner-ledger", "runner", bytes, owner, signer, NOW)).rejects.toThrow(/audit chain breaks at row 1/);
  });

  it("SQL that reaches outside the database, or is not a Purser Cloud database", async () => {
    expect(() => loadSql("ATTACH DATABASE '/tmp/x' AS x;")).toThrow(BackupRefused);
    expect(() => loadSql("CREATE TABLE t (a);\nVACUUM INTO '/tmp/y';")).toThrow(BackupRefused);
    await expect(makeBackup("d1", "purser-drill", new TextEncoder().encode("CREATE TABLE t (a);"), owner, signer, NOW)).rejects.toThrow(/not a Purser Cloud database/);
  });

  it("the two statements D1 writes itself about a table that numbers its own rows load; the same words about another table do not", () => {
    // The shape of wrangler's export (its own dumpSql): this database has such tables, so without them no backup of it was made.
    const db = loadSql('PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, a TEXT);\nINSERT INTO "t" ("id","a") VALUES(1,replace(\'x\\ny\',\'\\n\',char(10)));\nANALYZE sqlite_schema;\nDELETE FROM sqlite_sequence;\nINSERT INTO "sqlite_sequence" ("name","seq") VALUES(\'t\',7);\n');
    expect(db.prepare("SELECT a, (SELECT seq FROM sqlite_sequence) AS seq FROM t").get()).toEqual({ a: "x\ny", seq: 7 });
    for (const bad of ["DELETE FROM t;", "DELETE FROM sqlite_sequence WHERE 1;", "ANALYZE t;"]) expect(() => loadSql(`CREATE TABLE t (a);\n${bad}`)).toThrow(/not one a D1 export holds/);
  });

  it("a backup that does not open as itself: a changed byte (even re-indexed), another key, kind or source", async () => {
    const { backup: b } = await makeBackup("runner-ledger", "runner", ledgerBytes(), owner, signer, NOW);
    const index = new TextEncoder().encode(JSON.stringify(b.index));
    const files = { index, data: b.data, manifest: b.manifest };
    const flipped = new Uint8Array(b.data); flipped[flipped.length - 3]! ^= 1;
    expect(() => openBackup({ ...files, data: flipped }, owner, { kind: "runner-ledger", source: "runner", signer })).toThrow(/SHA-256 is not the index's/);
    // The index rewritten to match the changed bytes: the envelope's own authentication refuses it.
    const reindexed = new TextEncoder().encode(JSON.stringify({ ...b.index, data_sha256: sha(flipped) }));
    expect(() => openBackup({ index: reindexed, data: flipped, manifest: b.manifest }, owner, { kind: "runner-ledger", source: "runner", signer })).toThrow(/signature does not verify/);
    expect(() => openBackup(files, other, { kind: "runner-ledger", source: "runner", signer })).toThrow(/another key/);
    expect(() => openBackup(files, owner, { kind: "d1", source: "runner", signer })).toThrow(/runner-ledger backup, not d1/);
    // The kid of the other key in the index: then the envelope itself refuses.
    const otherKid = new TextEncoder().encode(JSON.stringify({ ...b.index, recipient_kid: other.kid }));
    expect(() => openBackup({ ...files, index: otherKid }, other, { kind: "runner-ledger", source: "runner", signer })).toThrow(/signature does not verify/);
  });

  it("restored rows or chains that are not the manifest's, and a restore over a file that exists", async () => {
    const { backup: b, manifest } = await makeBackup("runner-ledger", "runner", ledgerBytes(3), owner, signer, NOW);
    const facts = { tables: { ...manifest.tables, audit_log: 2 }, chains: manifest.chains };
    expect(compareFacts(manifest, facts)).toMatch(/table audit_log: 2 rows restored, the manifest says 3/);
    expect(compareFacts(manifest, { ...manifest, tables: { ...manifest.tables, extra: 0 } })).toMatch(/not in the manifest/);
    const taken = join(dir, "taken.sqlite");
    writeFileSync(taken, "x");
    const { plaintext } = openBackup({ index: new TextEncoder().encode(JSON.stringify(b.index)), data: b.data, manifest: b.manifest }, owner, { kind: "runner-ledger", source: "runner", signer });
    await expect(restoreInto("runner-ledger", plaintext, manifest, taken)).rejects.toThrow(/never writes over/);
  });

  it("a destination that gives back other bytes: the push does not count", async () => {
    const store = new Map<string, Uint8Array>();
    const lying = httpDestination("https://backups.example.test/purser", "tk", async (url, init) => {
      if (init.method === "PUT") { store.set(url, new Uint8Array(await (init.body as Blob).arrayBuffer())); return new Response(null, { status: 201 }); }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });
    const { backup: b } = await makeBackup("runner-ledger", "runner", ledgerBytes(), owner, signer, NOW);
    await expect(pushBackup(lying, b)).rejects.toThrow(/read back .* is not what was sent/);
  });
});

describe("refused: SQL that reaches outside, an unsigned or forged backup (money-path review, 5 Dec)", () => {
  const BASE = "CREATE TABLE t (a TEXT);\nINSERT INTO t VALUES('x');";
  it("an ATTACH on the same line as an INSERT, after a comment, in a block comment's shadow, or any other statement", () => {
    for (const sql of [
      `${BASE} INSERT INTO t VALUES('y');ATTACH DATABASE '/srv/purser/ledger.sqlite' AS live; DELETE FROM live.supplier_payouts;`,
      `${BASE}\n-- a comment\nATTACH DATABASE '/tmp/x' AS live;`,
      `${BASE}\n/* a comment */ ATTACH DATABASE '/tmp/x' AS live;`,
      `${BASE} -- trailing\n;attach database '/tmp/x' as live;`,
      `${BASE}\nDELETE FROM t;`,
      `${BASE}\nINSERT INTO main.t VALUES('z');`,
      `${BASE}\nINSERT INTO t SELECT readfile('/etc/passwd');`,
      `${BASE}\nVACUUM INTO '/tmp/copy.sqlite';`,
      `${BASE}\nPRAGMA writable_schema = ON;`,
      `${BASE}\nCREATE TRIGGER x AFTER INSERT ON t BEGIN DELETE FROM live.t; END;`,
      `${BASE}\nCREATE VIEW v AS SELECT 1;`,
    ]) expect(() => checkSql(sql), sql).toThrow(BackupRefused);
    // The quote, not the statement: words inside a value are data.
    expect(checkSql(`${BASE}\nINSERT INTO t VALUES('ATTACH DATABASE x; -- not a statement');`)).toHaveLength(3);
    expect(() => loadSql(`${BASE} INSERT INTO t VALUES('y');ATTACH DATABASE '${join(dir, "victim.sqlite")}' AS live;`)).toThrow(BackupRefused);
    expect(existsSync(join(dir, "victim.sqlite"))).toBe(false);
  });

  it("a forged backup, self-consistent and sealed to the owner's public key but unsigned or signed by another key; the scratch file deleted on any refusal", async () => {
    const forger = backupSigner(new Uint8Array(32).fill(9));
    const { backup: f } = await makeBackup("runner-ledger", "runner", ledgerBytes(), owner, forger, NOW);
    const files = { index: new TextEncoder().encode(JSON.stringify(f.index)), data: f.data, manifest: f.manifest };
    expect(() => openBackup(files, owner, { kind: "runner-ledger", source: "runner", signer })).toThrow(/another key than the pinned/);
    const { signature: _drop, ...unsigned } = f.index;
    expect(() => openBackup({ ...files, index: new TextEncoder().encode(JSON.stringify(unsigned)) }, owner, { kind: "runner-ledger", source: "runner", signer })).toThrow(/not a signed backup index/);
    const stolenSig = { ...f.index, signature: { ...f.index.signature, signer: (await makeBackup("runner-ledger", "runner", ledgerBytes(), owner, signer, NOW)).backup.index.signature.signer } };
    expect(() => openBackup({ ...files, index: new TextEncoder().encode(JSON.stringify(stolenSig)) }, owner, { kind: "runner-ledger", source: "runner", signer })).toThrow(/signature does not verify/);
    // A restore whose rows are not the manifest's leaves no scratch file behind.
    const { backup: b, manifest } = await makeBackup("runner-ledger", "runner", ledgerBytes(3), owner, signer, NOW);
    const { plaintext } = openBackup({ index: new TextEncoder().encode(JSON.stringify(b.index)), data: b.data, manifest: b.manifest }, owner, { kind: "runner-ledger", source: "runner", signer });
    const scratch = join(dir, "refused.sqlite");
    await expect(restoreInto("runner-ledger", plaintext, { ...manifest, tables: { ...manifest.tables, audit_log: 99 } }, scratch)).rejects.toThrow(/not the backup's/);
    expect(existsSync(scratch)).toBe(false);
    await expect(restoreInto("d1", new TextEncoder().encode("CREATE TABLE t (a);ATTACH DATABASE 'x' AS y;"), manifest, join(dir, "refused-d1.sqlite"))).rejects.toThrow(BackupRefused);
    expect(existsSync(join(dir, "refused-d1.sqlite"))).toBe(false);
  });
});

describe("round trips", () => {
  it("an https destination: PUT with the token and If-None-Match, GET back; the runner's ledger restored and checked", async () => {
    const store = new Map<string, Uint8Array>();
    const seen: { method: string; auth: string | null; inm: string | null }[] = [];
    const dest = httpDestination("https://backups.example.test/purser/", "tk_dest", async (url, init) => {
      const h = new Headers(init.headers);
      seen.push({ method: String(init.method), auth: h.get("authorization"), inm: h.get("if-none-match") });
      if (init.method === "PUT") { store.set(url, new Uint8Array(await (init.body as Blob).arrayBuffer())); return new Response(null, { status: 201 }); }
      const b = store.get(url);
      return b ? new Response(new Uint8Array(b), { status: 200 }) : new Response("no", { status: 404 });
    });
    const { backup: b, manifest } = await makeBackup("runner-ledger", "runner", ledgerBytes(5), owner, signer, NOW);
    await pushBackup(dest, b);
    expect([...store.keys()].every((k) => k.startsWith("https://backups.example.test/purser/runner-ledger-runner-"))).toBe(true);
    expect(seen.filter((s) => s.method === "PUT").every((s) => s.auth === "Bearer tk_dest" && s.inm === "*")).toBe(true);
    const { plaintext } = openBackup(await fetchBackup(dest, b.name), owner, { kind: "runner-ledger", source: "runner", signer });
    const facts = await restoreInto("runner-ledger", plaintext, manifest, join(dir, "restored-ledger.sqlite"));
    expect(facts.tables.audit_log).toBe(5);
    // The index, which the destination can read, names no table or count.
    const index = new TextDecoder().decode(store.get([...store.keys()].find((k) => k.endsWith(".index.json"))!)!);
    expect(index).not.toMatch(/audit_log|tables|chains/);
  });

  it("the CLI: refuses without a second location (1), then backs up and restores a ledger through a directory (0)", async () => {
    const out: string[] = [], err: string[] = [];
    const keys = join(dir, "keys");
    (await import("node:fs")).mkdirSync(keys, { recursive: true, mode: 0o700 });
    writeFileSync(join(keys, "owner.pub"), publicKeyFile(owner));
    writeFileSync(join(keys, "owner.key"), secretKeyFile(owner), { mode: 0o600 });
    const ledger = join(dir, "cli-ledger.sqlite");
    const db = openDb(ledger); audit(db, "system", "reconcile.done", null, { n: "1" }, NOW); db.close();
    expect(await cli([], out.push.bind(out), err.push.bind(err), {})).toBe(2);
    expect(await cli(["ledger", "--to", join(keys, "owner.pub"), "--db", ledger], out.push.bind(out), err.push.bind(err), SIGN_ENV)).toBe(1);
    expect(err.at(-1)).toContain("no second location");
    const dest = `dir:${join(dir, "offsite")}`;
    expect(await cli(["ledger", "--to", join(keys, "owner.pub"), "--db", ledger, "--dest", dest], out.push.bind(out), err.push.bind(err), SIGN_ENV)).toBe(0);
    const name = out.at(-1)!.split(/\s+/)[0]!;
    expect(await cli(["restore", "--kind", "ledger", "--name", name, "--key", join(keys, "owner.key"), "--scratch", join(dir, "cli-restored.sqlite"), "--dest", dest], out.push.bind(out), err.push.bind(err), SIGN_ENV)).toBe(0);
    expect(out.at(-1)).toContain("every hash chain as the manifest says");
  });

  it("a D1 export: two companies' chains survive the dump, the seal and the restore", async () => {
    const db = new Database(":memory:");
    db.exec(readFileSync("cloud/migrations/0001_init.sql", "utf8"));
    const { runBackupDrill } = await import("../src/ops/backupDrill.js");
    expect(sqlDump(db)).toMatch(/^PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE/);
    db.close();
    const res = await runBackupDrill();
    expect(res.steps.filter((s) => !s.pass)).toEqual([]);
    expect(res.steps.map((s) => s.id)).toEqual(expect.arrayContaining(["d1.restored", "ledger.restored", "ledger.restart_check", "refuse.broken_chain"]));
  });
});

describe("the restart plan's checks (B2)", () => {
  it("not ready when the chain breaks; ready and naming the last step and the interrupted steps otherwise", () => {
    const db = openDb(":memory:");
    audit(db, "system", "reconcile.done", null, { n: "1" }, NOW);
    db.prepare("INSERT INTO money_steps (action_id, n, step, key, status, detail_json, updated_at) VALUES ('a1', 1, 'payout', 'k1', 'STARTED', NULL, ?)").run(NOW.toISOString());
    const ok = restartCheck(db, NOW);
    expect(ok).toMatchObject({ ready: true, last_step: { seq: 1, event: "reconcile.done" }, interrupted: [{ action_id: "a1", step: "payout", key: "k1" }] });
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET event = 'x' WHERE seq = 1").run();
    const bad = restartCheck(db, NOW);
    expect(bad.ready).toBe(false);
    expect(bad.problems[0]).toMatch(/audit chain breaks at row 1/);
  });
});

/** wrangler d1 export, as the fakes below do it: the named table's rows as SQL. */
const KEY_ROWS: Record<string, string> = {
  tenant_deks: `INSERT INTO "tenant_deks" ("tenant_id","id","purpose","version","wrapped","kek_id","state","created_at","retired_at","lost_at") VALUES('t_a','dek00002','documents',2,'w1.new.it''s','k1k1k1k1','active','2026-12-04',NULL,NULL);\nINSERT INTO "tenant_deks" ("tenant_id","id","purpose","version","wrapped","kek_id","state","created_at","retired_at","lost_at") VALUES('t_a','dek00001','documents',1,'w1.old.x','k1k1k1k1','retired','2026-12-01','2026-12-04',NULL);`,
  sealed_files: `INSERT INTO "sealed_files" ("tenant_id","blob_key","fid","wrapped","bytes","live","sealed_at") VALUES('t_a','t/t_a/docs/x','f1','v4.dek00002.a.b',5,1,'2026-12-04');`,
  engine_file_keys: `INSERT INTO "engine_file_keys" ("tenant_id","id","wrapped","created_at") VALUES('t_a','main','v4.dek00002.c.d','2026-12-01');`,
};
const exported = (args: readonly string[], rows = KEY_ROWS) => { if (args[1] === "export") writeFileSync(args[args.indexOf("--output") + 1]!, `PRAGMA defer_foreign_keys=TRUE;\n${rows[args[args.indexOf("--table") + 1]!]!}\n`); };
const isTables = (args: readonly string[]) => args.some((a) => a.includes("sqlite_master"));
const TABLES = JSON.stringify([{ results: Object.keys(KEY_ROWS).map((name) => ({ name })) }]);
const isGap = (args: readonly string[]) => args.some((a) => a.includes("AS made"));
const NO_ROWS = '[{"results":[]}]';
let keysN = 0;
const keysFile = () => join(dir, `keys-${keysN++}.sql`);

/** wrangler over a real SQLite database: execute, export, and a Time Travel with one restore point. A file runs whole or not at all. */
function wranglerOn(first: Database.Database) {
  let db = first, point = first.serialize(), drilled = false;
  const ok = (stdout = "[]") => ({ code: 0, stdout, stderr: "" });
  const exec: Exec = async (a) => {
    const val = (n: string) => a[a.indexOf(n) + 1]!;
    try {
      if (a[2] === "info") { if (a[3] === "purser-drill" && !drilled) { drilled = true; point = db.serialize(); } return ok(JSON.stringify({ bookmark: "00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683" })); }
      if (a[2] === "restore") { db = new Database(Buffer.from(point)); return ok("{}"); }
      if (a[1] === "export") {
        const t = val("--table"), rows = db.prepare(`SELECT * FROM "${t}"`).all() as Record<string, string | number | null>[];
        const lit = (v: string | number | null) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v.replaceAll("'", "''")}'`);
        writeFileSync(val("--output"), ["PRAGMA defer_foreign_keys=TRUE;", ...rows.map((x) => `INSERT INTO "${t}" (${Object.keys(x).map((k) => `"${k}"`).join(",")}) VALUES(${Object.values(x).map(lit).join(",")});`)].join("\n"));
        return ok();
      }
      if (a.includes("--file")) { const q = readFileSync(val("--file"), "utf8"); db.transaction(() => db.exec(q))(); return ok(); }
      const q = val("--command");
      // Several reads in one command, as wrangler answers them: one result each.
      if (/^\s*SELECT/.test(q)) return ok(JSON.stringify(q.split(/; (?=SELECT '[a-z_]+' AS kind)/).map((one) => ({ results: db.prepare(one).all() }))));
      db.exec(q);
      return ok();
    } catch (e) { return { code: 1, stdout: "", stderr: (e as Error).message }; }
  };
  return { exec, db: () => db, snapshot: () => { point = db.serialize(); } };
}

describe("D1 point-in-time restore (Time Travel)", () => {
  const BM = "00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683";
  const switches = (awx_act: string, awx_act_try = "off") => JSON.stringify([{ results: [{ key: "awx_act", value: awx_act }, { key: "awx_act_try", value: awx_act_try }] }]);
  const fakeExec = (log: string[][], sw = switches("off")): Exec => async (args) => { log.push([...args]); exported(args); return { code: 0, stdout: isTables(args) ? TABLES : isGap(args) ? NO_ROWS : args[2] === "info" ? JSON.stringify({ bookmark: BM }) : args.some((a) => a.includes("try_switches")) ? sw : args.some((a) => a.startsWith("SELECT")) ? '[{"results":[{"n":1}]}]' : "{}", stderr: "" }; };

  it("refuses a time in the future, outside the window, both or neither of a time and a bookmark, a malformed bookmark", () => {
    expect(() => checkPoint({ timestamp: "2026-12-06T00:00:00Z" }, NOW)).toThrow(/future/);
    expect(() => checkPoint({ timestamp: "2026-11-01T00:00:00Z" }, NOW)).toThrow(/30-day/);
    expect(() => checkPoint({ timestamp: "2026-11-20T00:00:00Z" }, NOW, 7)).toThrow(/7-day/);
    expect(() => checkPoint({}, NOW)).toThrow(/exactly one/);
    expect(() => checkPoint({ timestamp: "2026-12-05T08:00:00Z", bookmark: BM }, NOW)).toThrow(/exactly one/);
    expect(() => checkPoint({ bookmark: "x; rm -rf" }, NOW)).toThrow(/not a D1 bookmark/);
    expect(() => checkPoint({ timestamp: "2026-12-05T08:30:00Z" }, NOW, Number("seven"))).toThrow(/whole number/);
    expect(() => checkPoint({ timestamp: "2026-12-05T08:30:00Z" }, NOW, 365)).toThrow(/whole number/);
    expect(checkPoint({ timestamp: "2026-12-05T08:30:00Z" }, NOW)).toEqual({ flag: "--timestamp", value: "2026-12-05T08:30:00.000Z" });
  });

  it("refuses a production database without its name repeated, before wrangler runs", async () => {
    const log: string[][] = [];
    for (const db of ["purser-cloud", "purser-try"]) {
      await expect(restore(fakeExec(log), { database: db, timestamp: "2026-12-05T08:30:00Z", now: NOW })).rejects.toThrow(TimeTravelRefused);
      await expect(restore(fakeExec(log), { database: db, timestamp: "2026-12-05T08:30:00Z", confirm: "purser-drill", now: NOW })).rejects.toThrow(/--confirm/);
    }
    expect(log).toEqual([]);
    await expect(drill(fakeExec(log), "purser-cloud")).rejects.toThrow(/scratch database only/);
    // Payouts on, or switches that cannot be read: refused before any Time Travel call (money-path review, 5 Dec).
    for (const sw of [switches("on"), switches("off", "on"), "not json"]) {
      const l: string[][] = [];
      await expect(restore(fakeExec(l, sw), { database: "purser-try", timestamp: "2026-12-05T08:30:00Z", confirm: "purser-try", keysFile: keysFile(), now: NOW })).rejects.toThrow(/payouts are on|could not be read/);
      expect(l.filter((a) => a[1] === "time-travel")).toEqual([]);
    }
    await expect(restore(fakeExec(log), { database: "Bad Name", bookmark: BM, now: NOW })).rejects.toThrow(/--database/);
    expect(log).toEqual([]);
  });

  it("the keys to the companies' files do not go back with the database: copied before, put back after, those of now winning", async () => {
    const log: string[][] = [], file = keysFile();
    const r = await restore(fakeExec(log), { database: "purser-try", timestamp: "2026-12-05T08:30:00Z", confirm: "purser-try", keysFile: file, now: NOW });
    expect(r.keys).toEqual({ file, put_back: true, missing: [], left: [] });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // On a database as it stood before: the first data key still active, the second, the file's and the engine's not there or older.
    const old = new Database(":memory:");
    old.exec(readFileSync("cloud/migrations/0001_init.sql", "utf8"));
    old.exec("INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at) VALUES ('t_a', 'dek00001', 'documents', 1, 'w1.older.x', 'k0k0k0k0', 'active', '2026-12-01'), ('t_a', 'dek0gone', 'fields', 1, 'w1.f.x', 'k1k1k1k1', 'active', '2026-12-01'); INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES ('t_a', 'main', 'v4.dek00001.c.d', '2026-12-01');");
    old.exec(readFileSync(file, "utf8"));
    expect(old.prepare("SELECT id, wrapped, state FROM tenant_deks ORDER BY id").all()).toEqual([
      { id: "dek00001", wrapped: "w1.old.x", state: "retired" }, { id: "dek00002", wrapped: "w1.new.it's", state: "active" }, { id: "dek0gone", wrapped: "w1.f.x", state: "retired" }]);
    expect(old.prepare("SELECT wrapped FROM engine_file_keys").all()).toEqual([{ wrapped: "v4.dek00002.c.d" }]);
    expect(old.prepare("SELECT live FROM sealed_files").all()).toEqual([{ live: 1 }]);
  });

  const PROD = { database: "purser-try", timestamp: "2026-12-05T08:30:00Z", confirm: "purser-try", now: NOW };
  const schema = () => { const db = new Database(":memory:"); db.exec(readFileSync("cloud/migrations/0001_init.sql", "utf8")); return db; };
  const DEK = "INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at) VALUES";

  it("a data key, a file's key and an engine's key made between the restore and the put-back are never deleted: kept beside, or named", async () => {
    const w = wranglerOn(schema());
    w.snapshot(); // the restore point: no key at all
    w.db().exec(`${DEK} ('t_a', 'dek_now1', 'documents', 1, 'w1.now.x', 'k1k1k1k1', 'active', '2026-12-05T08:40:00Z'); INSERT INTO sealed_files (tenant_id, blob_key, fid, wrapped, bytes, live, sealed_at) VALUES ('t_a', 't/t_a/docs/x', 'f_now', 'v4.dek_now1.a.b', 5, 1, '2026-12-05T08:41:00Z'); INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES ('t_a', 'main', 'v4.dek_now1.c.d', '2026-12-05T08:42:00Z')`);
    const r = await restore(async (a) => {
      const out = await w.exec(a);
      if (a[2] === "restore") w.db().exec(`${DEK} ('t_a', 'dek_gap1', 'documents', 1, 'w1.gap.x', 'k1k1k1k1', 'active', '2026-12-05T09:00:01Z'); INSERT INTO sealed_files (tenant_id, blob_key, fid, wrapped, bytes, live, sealed_at) VALUES ('t_a', 't/t_a/docs/x', 'f_gap', 'v4.dek_gap1.a.b', 5, 1, '2026-12-05T09:00:02Z'); INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES ('t_a', 'main', 'v4.dek_gap1.c.d', '2026-12-05T09:00:03Z'), ('t_b', 'main', 'v4.dek_b.c.d', '2026-12-05T09:00:03Z')`);
      return out;
    }, { ...PROD, keysFile: keysFile() });
    expect(w.db().prepare("SELECT id, version, wrapped, state FROM tenant_deks ORDER BY id").all()).toEqual([
      { id: "dek_gap1", version: 1, wrapped: "w1.gap.x", state: "retired" }, { id: "dek_now1", version: 1, wrapped: "w1.now.x", state: "active" }]);
    expect(w.db().prepare("SELECT fid FROM sealed_files ORDER BY fid").all()).toEqual([{ fid: "f_gap" }, { fid: "f_now" }]);
    // One engine has one key: the one made in the gap stands, and a person is told whose.
    expect(w.db().prepare("SELECT wrapped FROM engine_file_keys WHERE tenant_id = 't_a'").all()).toEqual([{ wrapped: "v4.dek_gap1.c.d" }]);
    expect(r.keys).toMatchObject({ put_back: true, left: ["engine_file_keys t_a"] });
    expect(r.after[0]).toMatch(/engine_file_keys t_a/);
  });

  it("what the database keeps of payments does not go back with it: the bills paid, the stops, the revoked keys and the key fingerprints of now are put back", async () => {
    const w = wranglerOn(schema());
    w.db().exec(`${SPEND_TABLE}; INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES ('t_a:r-old', 't_a', '2026-12-04', 'transfer', 'EUR', 100, '2026-12-04')`);
    w.snapshot(); // the restore point: before the file, the stop, the revocation and the fingerprint, and before three of the tables
    w.db().exec(`${FILED_TABLE}; ${STOPS_TABLE}; ${REVOCATIONS_TABLE}; ${KEY_PRINTS_TABLE}; ${SELF_PAY_RUNS_TABLE}; ${SELF_PAY_KEPT_TABLE};
      INSERT INTO self_pay_runs (tenant_id, invoice_id, doc_sha256, at, day, cents, outcome, why, proposal_id) VALUES ('t_a', 'AP-0002', '${"d".repeat(64)}', '2026-12-05T08:44:00Z', '2026-12-05', 12100, 'paid', NULL, 'P-0009');
      INSERT INTO self_pay_kept (tenant_id, mark, at) VALUES ('t_a', '', '2026-12-05T08:45:00Z');
      INSERT INTO filed_payouts (tenant_id, request_id, terms_sha256, bill_id, filed_at, made_at) VALUES ('t_a', 'r-1', '${"a".repeat(64)}', 'AP-0001', '2026-12-05T08:40:00Z', '2026-12-05T08:40:01Z');
      INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES ('t_a:r-2', 't_a', '2026-12-05', 'transfer', 'EUR', 200, '2026-12-05');
      INSERT INTO payment_stops (tenant_id, stop_id, stopped_at, stopped_by_id, lifted_at) VALUES ('t_a', 's-1', '2026-12-05T08:41:00Z', 'u-1', NULL);
      INSERT INTO approval_key_revocations (tenant_id, credential_id, kind, revoked_at) VALUES ('t_a', 'cred-1', 'passkey', '2026-12-05T08:42:00Z');
      INSERT INTO approvals_ended (tenant_id, terms_sha256, ended_at) VALUES ('t_a', '${"c".repeat(64)}', '2026-12-05T08:42:30Z');
      INSERT INTO engine_key_prints (tenant_id, print, kept_at) VALUES ('t_a', '${"b".repeat(64)}', '2026-12-05T08:43:00Z');`);
    const all = () => PAYMENT_TABLES.map((t) => w.db().prepare(`SELECT * FROM ${t} ORDER BY rowid`).all());
    const before = all(), file = keysFile();
    const r = await restore(w.exec, { ...PROD, keysFile: file });
    expect(all()).toEqual(before);
    expect(before.map((x) => x.length)).toEqual([1, 2, 1, 1, 1, 1, 1, 1]);
    expect(r.payments).toEqual({ file: `${file}.payments`, tables: [...PAYMENT_TABLES], put_back: true });
    expect(statSync(`${file}.payments`).mode & 0o777).toBe(0o600);
    // A put-back that fails is said first, with the command and what must wait for it; the companies' keys are still put back.
    const x = wranglerOn(schema());
    x.db().exec(FILED_TABLE);
    x.snapshot();
    const no = await restore(async (a) => (a.some((v) => v.endsWith(".payments")) ? { code: 1, stdout: "", stderr: "D1 is away" } : x.exec(a)), { ...PROD, keysFile: keysFile() });
    expect(no).toMatchObject({ payments: { put_back: false }, keys: { put_back: true } });
    expect(no.after[0]).toMatch(/PAYMENTS IS NOT PUT BACK[\s\S]*D1 is away[\s\S]*no company pay[\s\S]*--file/);
  });

  it("nobody removed since the restore point gets back in, and every session ends; a run that fails is said first, with the command (P07-023)", async () => {
    const people = (db: Database.Database) => db.exec(`INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_a', 'a', 'A', 'x');
      INSERT INTO users (tenant_id, id, display_name, role, created_at, session_gen) VALUES ('t_a', 'u_o', 'O', 'owner', 'x', 3), ('t_a', 'u_c', 'C', 'cfo', 'x', 1), ('t_a', 'u_x', 'X', 'viewer', 'x', 0);
      INSERT INTO credentials (tenant_id, credential_id, user_id, x, y, created_at) VALUES ('t_a', 'pk-o', 'u_o', 'x', 'y', 'x'), ('t_a', 'pk-old', 'u_c', 'x', 'y', 'x'), ('t_a', 'pk-x', 'u_x', 'x', 'y', 'x');
      INSERT INTO api_keys (id, tenant_id, name, scopes, secret_sha256, created_by, created_at) VALUES ('k1', 't_a', 'n', 'read', 's', 'u_o', 'x'), ('k2', 't_a', 'n', 'read', 's', 'u_o', 'x');
      INSERT INTO sessions (id, tenant_id, user_id, created_at, expires_at, user_agent, ip) VALUES ('s1', 't_a', 'u_o', 'x', 'x', '', '')`);
    const since = `UPDATE users SET erased_at = 'x' WHERE id = 'u_x'; DELETE FROM credentials WHERE credential_id IN ('pk-old', 'pk-x'); UPDATE api_keys SET revoked_at = 'x' WHERE id = 'k1'; UPDATE users SET session_gen = 7 WHERE id = 'u_o'`;
    const w = wranglerOn(schema());
    people(w.db()); w.snapshot(); w.db().exec(since);
    const file = keysFile(), r = await restore(w.exec, { ...PROD, keysFile: file });
    expect(r.access).toMatchObject({ file: `${file}.access`, ended_again: true });
    const get = (q: string) => w.db().prepare(q).all();
    expect(get("SELECT credential_id, x FROM credentials ORDER BY credential_id")).toEqual([{ credential_id: "ENDED_pk-old", x: "" }, { credential_id: "pk-o", x: "x" }]);
    expect(get("SELECT id FROM api_keys WHERE revoked_at IS NULL")).toEqual([{ id: "k2" }]);
    expect(get("SELECT user_id, deactivated_by FROM people_access")).toEqual([{ user_id: "u_x", deactivated_by: "restore" }]);
    expect(get("SELECT session_gen FROM users WHERE id = 'u_o'")).toEqual([{ session_gen: 8 }]);
    expect(get("SELECT id FROM sessions WHERE ended_at IS NULL")).toEqual([]);
    // Ids and roles, never a key's hash or a public key.
    expect(readFileSync(`${file}.access`, "utf8")).not.toMatch(/secret_sha256|display_name/);
    expect(statSync(`${file}.access`).mode & 0o777).toBe(0o600);
    const x = wranglerOn(schema());
    people(x.db()); x.snapshot(); x.db().exec(since);
    const no = await restore(async (a) => (a.some((v) => v.endsWith(".access")) ? { code: 1, stdout: "", stderr: "D1 is away" } : x.exec(a)), { ...PROD, keysFile: keysFile() });
    expect(no.access!.ended_again).toBe(false);
    expect(no.after[0]).toMatch(/MAY HAVE ACCESS AGAIN[\s\S]*D1 is away[\s\S]*platform freeze[\s\S]*--file/);
    // Who has access cannot be read: no restore at all.
    const y = wranglerOn(schema()), log: string[][] = [];
    y.snapshot();
    await expect(restore(async (a) => { log.push([...a]); return a.some((v) => v.includes("AS kind")) ? { code: 0, stdout: "{}", stderr: "" } : y.exec(a); }, { ...PROD, keysFile: keysFile() })).rejects.toThrow(/who has access now could not be read/);
    expect(log.filter((a) => a[2] === "restore")).toEqual([]);
  });

  it("where the table still has one version once (from before migration 0045), the put-back stops whole and names the data key in its way", async () => {
    const db = new Database(":memory:");
    db.exec(readFileSync("cloud/migrations/0024_tenant_deks.sql", "utf8"));
    db.exec("CREATE TABLE try_switches (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const w = wranglerOn(db);
    w.snapshot();
    w.db().exec(`${DEK} ('t_a', 'dek_now1', 'fields', 1, 'w1.now.x', 'k1k1k1k1', 'active', '2026-12-05T08:40:00Z')`);
    const r = await restore(async (a) => { const out = await w.exec(a); if (a[2] === "restore") w.db().exec(`${DEK} ('t_a', 'dek_gap1', 'fields', 1, 'w1.gap.x', 'k1k1k1k1', 'active', '2026-12-05T09:00:01Z')`); return out; }, { ...PROD, keysFile: keysFile() });
    expect(r.keys).toMatchObject({ put_back: false, missing: ["sealed_files", "engine_file_keys"], left: ["tenant_deks t_a dek_gap1"] });
    expect(r.after[0]).toMatch(/NOT PUT BACK[\s\S]*UNIQUE[\s\S]*dek_gap1/);
    expect(w.db().prepare("SELECT id, state FROM tenant_deks").all()).toEqual([{ id: "dek_gap1", state: "active" }]);
  });

  it("a database without the three tables, or halfway through the migration, is still restored; a question it does not answer stops", async () => {
    const bare = new Database(":memory:");
    bare.exec("CREATE TABLE try_switches (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const w = wranglerOn(bare);
    w.snapshot();
    const r = await restore(w.exec, { ...PROD, keysFile: keysFile() });
    expect(r.keys).toMatchObject({ put_back: true, missing: ["tenant_deks", "sealed_files", "engine_file_keys"], left: [] });
    // Halfway: the old table dropped, the new one not renamed yet. Its rows are the data keys.
    const half = wranglerOn(schema());
    half.snapshot();
    half.db().exec(`${DEK} ('t_a', 'dek_now1', 'documents', 1, 'w1.now.x', 'k1k1k1k1', 'active', '2026-12-05T08:40:00Z'); ALTER TABLE tenant_deks RENAME TO tenant_deks_0045; DROP TABLE sealed_files;`);
    expect((await restore(half.exec, { ...PROD, keysFile: keysFile() })).keys).toMatchObject({ put_back: true, missing: ["sealed_files"] });
    expect(half.db().prepare("SELECT id FROM tenant_deks").all()).toEqual([{ id: "dek_now1" }]);
    for (const answer of [{ code: 1, stdout: "", stderr: "away" }, { code: 0, stdout: "{}", stderr: "" }]) {
      const x = wranglerOn(schema()), log: string[][] = [];
      x.snapshot();
      await expect(restore(async (a) => { log.push([...a]); return isTables(a) ? answer : x.exec(a); }, { ...PROD, keysFile: keysFile() })).rejects.toThrow(TimeTravelRefused);
      expect(log.filter((a) => a[2] === "restore")).toEqual([]);
    }
  });

  it("no restore where those keys could not be copied, or have nowhere to go; a put-back that fails is said, with the command", async () => {
    const at = { database: "purser-try", timestamp: "2026-12-05T08:30:00Z", confirm: "purser-try", now: NOW };
    const refusing = async (exec: (log: string[][]) => Exec, keys: string | undefined, why: RegExp) => {
      const log: string[][] = [];
      await expect(restore(exec(log), { ...at, keysFile: keys })).rejects.toThrow(why);
      expect(log.filter((a) => a[2] === "restore")).toEqual([]);
    };
    await refusing(fakeExec, undefined, /--keys-file/);
    await refusing(fakeExec, resolve("keys.sql"), /outside any repository/);
    // Any checkout, not only the one it runs from (a worktree's main checkout).
    const checkout = join(dir, "main-checkout");
    mkdirSync(join(checkout, ".git"), { recursive: true });
    await refusing(fakeExec, join(checkout, "keys.sql"), /outside any repository/);
    const there = keysFile();
    writeFileSync(there, "mine");
    await refusing(fakeExec, there, /exists/);
    expect(readFileSync(there, "utf8")).toBe("mine");
    const inner = fakeExec([]);
    await refusing((log) => async (a) => { log.push([...a]); return a[1] === "export" ? { code: 1, stdout: "", stderr: "no" } : inner(a); }, keysFile(), /failed/);
    await refusing((log) => async (a) => { log.push([...a]); const r = await inner(a); exported(a, { ...KEY_ROWS, sealed_files: "DROP TABLE tenants;" }); return r; }, keysFile(), /not read/);
    const r = await restore(async (a) => (a.includes("--file") ? { code: 1, stdout: "", stderr: "no such table" } : inner(a)), { ...at, keysFile: keysFile() });
    expect(r.keys!.put_back).toBe(false);
    expect(r.after[0]).toMatch(/NOT PUT BACK[\s\S]*migrations[\s\S]*--file/);
    expect(r.after.join("\n")).toMatch(/closing, purge and personal erasure[\s\S]*own KMS key/);
  });

  it("names, by id, the people erased and the companies closed since the restore point: read before, for the restore takes that record back too", async () => {
    const w = wranglerOn(schema());
    w.snapshot();
    w.db().exec("INSERT INTO tenants (id, slug, name, created_at, closed_at) VALUES ('t_old', 'old', 'Old', '2026-11-01', '2026-12-01T00:00:00Z'), ('t_shut', 'shut', 'Shut', '2026-11-01', '2026-12-05T08:45:00Z'), ('t_gone', 'gone', '[purged]', '2026-09-01', '2026-11-04T00:00:00Z')");
    w.db().exec("INSERT INTO erasures (id, tenant_id, subject, done_by, done_at, detail) VALUES ('e1', 't_a', 'u_before', 'u_x', '2026-12-04T08:00:00Z', '{}'), ('e2', 't_a', 'u_gone', 'u_x', '2026-12-05T08:50:00Z', '{}')");
    const r = await restore(w.exec, { ...PROD, keysFile: keysFile() });
    expect(r.repeat).toEqual({ since: "2026-12-05T08:30:00.000Z", erased: [{ company: "t_a", person: "u_gone", at: "2026-12-05T08:50:00Z" }], closed: [{ company: "t_shut", at: "2026-12-05T08:45:00Z" }], purged: ["t_gone"] });
    expect(r.after.join("\n")).toMatch(/do each again after the restore[\s\S]*u_gone[\s\S]*t_shut[\s\S]*PURGED[\s\S]*t_gone/);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM erasures").get()).toEqual({ n: 0 }); // why it is read before
    // Only the purged list fails: the two lists in hand are still told.
    const y = wranglerOn(schema());
    y.snapshot();
    y.db().exec("INSERT INTO erasures (id, tenant_id, subject, done_by, done_at, detail) VALUES ('e2', 't_a', 'u_gone', 'u_x', '2026-12-05T08:50:00Z', '{}')");
    const part = await restore(async (a) => (a.some((q) => q.includes("[purged]")) ? { code: 1, stdout: "", stderr: "no" } : y.exec(a)), { ...PROD, keysFile: keysFile() });
    expect(part.repeat).toMatchObject({ erased: [{ person: "u_gone" }], purged: null });
    expect(part.after.join("\n")).toMatch(/u_gone[\s\S]*PURGED companies could not be read/);
    // It cannot be read: the restore goes on, and says so rather than that there is none.
    const x = wranglerOn(schema());
    x.snapshot();
    x.db().exec("DROP TABLE erasures");
    const blind = await restore(x.exec, { ...PROD, keysFile: keysFile() });
    expect(blind.repeat).toBeNull();
    expect(blind.after.join("\n")).toMatch(/could not be read before the restore/);
  });

  it("shows the undo command and whom to erase again before the restore runs: a restore that fails half way loses neither", async () => {
    const w = wranglerOn(schema()), told: string[] = [];
    w.snapshot();
    w.db().exec("INSERT INTO erasures (id, tenant_id, subject, done_by, done_at, detail) VALUES ('e2', 't_a', 'u_gone', 'u_x', '2026-12-05T08:50:00Z', '{}')");
    const half = async (a: readonly string[]) => (a[1] === "time-travel" && a[2] === "restore" ? { code: 1, stdout: "", stderr: "connection lost" } : w.exec(a));
    await expect(restore(half, { ...PROD, keysFile: keysFile(), say: (l) => { told.push(l); } })).rejects.toThrow(/restore/);
    expect(told.join("\n")).toMatch(/UNDO: npm run cloud:time-travel -- restore --database purser-\w+ --bookmark [0-9a-f-]+[\s\S]*u_gone/);
  });

  it("reads the undo bookmark first, then restores; the drill writes a marker, restores and finds it gone", async () => {
    const log: string[][] = [];
    const r = await restore(fakeExec(log), { database: "purser-try", timestamp: "2026-12-05T08:30:00Z", confirm: "purser-try", keysFile: keysFile(), now: NOW });
    expect(r.undo_bookmark).toBe(BM);
    // Then both payout switches written off and read back (re-review, 5 Dec).
    // The keys to the companies' files copied before, put back after (22 Dec). Who has access, asked before and after (25 Dec).
    expect(log.map((a) => a.slice(0, 3).join(" "))).toEqual(["d1 execute purser-try", "d1 time-travel info", "d1 execute purser-try", "d1 export purser-try", "d1 export purser-try", "d1 export purser-try", "d1 execute purser-try", "d1 execute purser-try", "d1 time-travel restore", "d1 execute purser-try", "d1 execute purser-try", "d1 execute purser-try", "d1 execute purser-try", "d1 execute purser-try"]);
    expect(log.at(-2)).toContain("--file");
    expect(r.after.join(" ")).toMatch(/platform freeze[\s\S]*Deploy the Worker again[\s\S]*request id[\s\S]*revocation[\s\S]*nonces/);
    expect(log[8]).toEqual(["d1", "time-travel", "restore", "purser-try", "--timestamp", "2026-12-05T08:30:00.000Z", "--json", "-c", "cloud/wrangler.try.jsonc"]);
    const w = wranglerOn(new Database(":memory:"));
    const d = await drill(w.exec, "purser-drill", () => NOW);
    expect(d).toMatchObject({ database: "purser-drill", bookmark_before: BM, marker_seen_after_write: true, marker_gone_after_restore: true, key_row_put_back: true, pass: true });
    // And a put-back that does nothing is a drill that fails.
    const lazy = wranglerOn(new Database(":memory:"));
    expect(await drill(async (a) => (a.includes("--file") ? { code: 0, stdout: "[]", stderr: "" } : lazy.exec(a)), "purser-drill", () => NOW)).toMatchObject({ key_row_put_back: false, pass: false });
    expect(bookmarkOf(`Current bookmark is ${BM}`)).toBe(BM);
    expect(() => bookmarkOf("nothing here")).toThrow(/no bookmark/);
  });
});

describe("the record", () => {
  it("docs/evidence/backup-drill.json: every step passed, on test data, with what it did not cover", () => {
    const r = JSON.parse(readFileSync("docs/evidence/backup-drill.json", "utf8")) as { format: string; pass: boolean; steps: { id: string; pass: boolean }[]; not_in_this_drill: string[] };
    expect(r.format).toBe("purser-backup-drill/v1");
    expect(r.pass).toBe(true);
    expect(r.steps.length).toBeGreaterThanOrEqual(15);
    expect(r.steps.every((s) => s.pass)).toBe(true);
    expect(r.not_in_this_drill.join(" ")).toContain("D1 Time Travel");
    expect(readFileSync("docs/evidence/backup-drill.md", "utf8")).toContain(`**PASS: ${r.steps.length} of ${r.steps.length} steps passed.**`);
  });
});

describe("re-review, 5 Dec: the splitter cannot be desynchronised, the switches come back off, nothing of another's deleted", () => {
  const REVIEW = `CREATE TRIGGER x AFTER INSERT ON "t'" BEGIN INSERT INTO t(begin) VALUES(1); END; ATTACH DATABASE char(47) AS l; DELETE FROM l.supplier_payouts; CREATE TRIGGER y AFTER INSERT ON t BEGIN SELECT CASE WHEN 1 THEN 'x' END; END`;

  it("refuses the reviewer's input, and nothing reaches the file system", () => {
    expect(() => checkSql(REVIEW)).toThrow(BackupRefused);
    expect(() => loadSql(`CREATE TABLE "t'" (a);CREATE TABLE t (begin);${REVIEW}`, join(dir, "review.sqlite"))).toThrow(BackupRefused);
    rmSync(join(dir, "review.sqlite"), { force: true });
    // Quotes are blanked exactly as the splitter reads them: a lone ' inside "t'" hides nothing after it.
    expect(unquoted(`ON "t'" BEGIN; ATTACH DATABASE 'x' AS l`)).toContain("ATTACH DATABASE");
  });

  it("runs one statement per prepare: a chunk the splitter took for one statement but that is not, is refused", () => {
    // CASE … END closes the splitter's trigger early; the allowed-looking chunk is an incomplete trigger: refused, not run.
    expect(() => loadSql("CREATE TABLE t (a);CREATE TRIGGER z AFTER INSERT ON t BEGIN SELECT CASE WHEN 1 THEN 1 END; END;")).toThrow(BackupRefused);
  });

  it("refuses a restore whose -wal, -shm or -journal already exists, and leaves that file alone", async () => {
    const { backup: b, manifest } = await makeBackup("runner-ledger", "runner", ledgerBytes(2), owner, signer, NOW);
    const { plaintext } = openBackup({ index: new TextEncoder().encode(JSON.stringify(b.index)), data: b.data, manifest: b.manifest }, owner, { kind: "runner-ledger", source: "runner", signer });
    for (const side of ["-wal", "-shm", "-journal"]) {
      const scratch = join(dir, `side${side}.sqlite`);
      writeFileSync(`${scratch}${side}`, "someone else's");
      await expect(restoreInto("runner-ledger", plaintext, manifest, scratch)).rejects.toThrow(/exists/);
      expect(readFileSync(`${scratch}${side}`, "utf8")).toBe("someone else's");
      expect(existsSync(scratch)).toBe(false);
    }
  });

  it("D1: the restore brings back a switch that was on: written off and read back; still on, the script fails loudly", async () => {
    const BM = "00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683";
    const sw = (v: string) => JSON.stringify([{ results: [{ key: "awx_act", value: v }, { key: "awx_act_try", value: "off" }] }]);
    const run = (after: string, keysToo = true) => {
      const log: string[][] = [];
      let restored = false;
      const exec: Exec = async (args) => {
        log.push([...args]);
        exported(args);
        if (args[2] === "restore") restored = true;
        if (args[2] === "info") return { code: 0, stdout: JSON.stringify({ bookmark: BM }), stderr: "" };
        if (isTables(args) || isGap(args)) return { code: 0, stdout: isTables(args) ? TABLES : NO_ROWS, stderr: "" };
        if (args.includes("--file") && !keysToo) return { code: 1, stdout: "", stderr: "D1 is away" };
        if (args.some((a) => a.startsWith("SELECT key, value FROM try_switches"))) return { code: 0, stdout: sw(restored ? after : "off"), stderr: "" };
        return { code: 0, stdout: "[]", stderr: "" };
      };
      return { log, p: restore(exec, { database: "purser-try", timestamp: "2026-12-05T08:30:00Z", confirm: "purser-try", keysFile: keysFile(), now: NOW }) };
    };
    const bad = run("on");
    await expect(bad.p).rejects.toThrow(PayoutsStillOn);
    await expect(bad.p).rejects.toThrow(/NOT CONFIRMED OFF/);
    // The order: read the switches, the undo bookmark, the restore, then write off and read back.
    expect(bad.log.map((a) => (a[1] === "execute" ? (a.find((x) => x.startsWith("INSERT")) ? "write-off" : a.includes("--file") ? "keys" : isTables(a) ? "tables" : isGap(a) ? "gap" : "read") : a[2]))).toEqual(["read", "info", "tables", "purser-try", "purser-try", "purser-try", "tables", "read", "read", "read", "restore", "write-off", "read", "tables", "keys", "gap"]);
    await expect(bad.p).rejects.toThrow(new RegExp(`keys to the companies' files were put back[\\s\\S]*UNDO[\\s\\S]*${BM}`));
    // Both failing together: the operator hears of both, with the command that puts the keys back and the bookmark that undoes it all.
    const both = await run("on", false).p.then(() => null, (e: unknown) => e as Error);
    expect(both).toBeInstanceOf(PayoutsStillOn);
    expect(both!.message).toMatch(/NOT CONFIRMED OFF[\s\S]*NOT PUT BACK[\s\S]*D1 is away[\s\S]*wrangler d1 execute purser-try --remote --file [\s\S]*UNDO/);
    expect(both!.message).toContain(BM);
    const good = run("off");
    await expect(good.p).resolves.toMatchObject({ database: "purser-try" });
  });
});

