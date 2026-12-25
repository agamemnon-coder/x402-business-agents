// npm run copy:take and npm run copy:check (src/ops/platformCopy.ts, src/cli/platformCopy.ts): the owner's own copy of
// Purser Cloud. NOT RUN LIVE: Cloudflare's two programs are a stand-in here that answers as their documentation and the
// source of cf 1.4.0 say (a JSON line with "incomplete", exit 0 also when it is true; one SQLite file per engine; D1 as
// SQL). Refusals first: an export marked incomplete, a changed byte, a wrong key, another company's file, a folder in a
// repository. And after every run, also a failed one: nothing readable on disk, and no key in what it prints.
import Database from "better-sqlite3";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { sealText } from "../src/audit/seal.js";
import { run } from "../src/cli/platformCopy.js";
import { generateRecipient, publicKeyFile, secretKeyFile } from "../src/crypto/pqenc/keys.js";
import { useLedgerSeal } from "../src/db/ledgerSeal.js";
import { openDb } from "../src/db/open.js";
import { backupSigner, loadSql, sqlDump } from "../src/ops/offsiteBackup.js";
import { bucketsIn, CF_VERSION, entryOf, type Tool } from "../src/ops/platformCopy.js";

const base = mkdtempSync(join(tmpdir(), "platform-copy-test-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const NOW = new Date("2026-12-24T09:00:00Z");
const owner = generateRecipient(), other = generateRecipient(), seed = "09".repeat(32), sign = backupSigner(new Uint8Array(32).fill(9));
const SECRET_TEXT = "Bergtex Textil GmbH";

/** One company's engine as its object keeps it: the ledger, and the row that says whose it is. */
function engine(tenant: string, rows = 3): Uint8Array {
  const db = openDb(":memory:");
  for (let i = 0; i < rows; i++) audit(db, "system", "reconcile.done", null, { n: String(i), who: SECRET_TEXT }, NOW);
  db.exec("CREATE TABLE do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
  db.prepare("INSERT INTO do_state (key, value) VALUES ('tenant', ?)").run(tenant);
  const b = new Uint8Array(db.serialize());
  db.close();
  return b;
}

/** The database of three companies: two with an engine (one of them in the EU), one that never had one. */
function database(): string {
  const db = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  db.exec("CREATE TABLE IF NOT EXISTS engine_placements (tenant_id TEXT PRIMARY KEY, jurisdiction TEXT NOT NULL, at TEXT NOT NULL)");
  for (const t of ["t_a", "t_b", "t_none"]) db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-12-01')").run(t, t.replace("_", "-"), `${SECRET_TEXT} ${t}`);
  db.exec("INSERT INTO engine_companies (tenant_id, first_at) VALUES ('t_a', '2026-12-01'), ('t_b', '2026-12-01'); INSERT INTO engine_placements VALUES ('t_a', 'eu', '2026-12-01')");
  // A table that numbers its own rows: D1's export then ends with two statements about sqlite_sequence.
  db.exec("INSERT INTO security_log (at, kind, ip, detail_json) VALUES ('2026-12-01', 'x', '', '{}')");
  const sql = sqlDump(db);
  db.close();
  return sql;
}

interface Platform { sql: string; engines: Record<string, Uint8Array>; incomplete: Set<string>; busy: number; calls: string[][]; waits: number[] }
const platform = (over: Partial<Platform> = {}): Platform => ({ sql: SQL, engines: { t_a: engine("t_a"), t_b: engine("t_b") }, incomplete: new Set(), busy: 0, calls: [], waits: [], ...over });
const SQL = database();

/** Cloudflare's two programs, as a stand-in. */
const standIn = (p: Platform): Tool => async (tool, args) => {
  p.calls.push([tool, ...args]);
  const val = (n: string) => args[args.indexOf(n) + 1]!, no = (stderr: string) => ({ code: 1, stdout: "", stderr });
  if (tool === "wrangler") { if (!p.sql) return no("Authentication error [code: 10000]"); writeFileSync(val("--output"), p.sql); return { code: 0, stdout: "Done", stderr: "" }; }
  if (p.busy-- > 0) return no("Too many Durable Object exports are running (HTTP 503)");
  const name = val("--name"), bytes = p.engines[name];
  if (!bytes) return no(`Durable Object "${name}" has no stored data`);
  writeFileSync(val("--output"), bytes);
  // Files SQLite may leave beside it.
  writeFileSync(`${val("--output")}-wal`, SECRET_TEXT);
  return { code: 0, stdout: `${JSON.stringify({ file: val("--output"), incomplete: p.incomplete.has(name), bookmark: null }, null, 2)}\n`, stderr: "" };
};

let n = 0, dir = "", temp = "", folder = "";
beforeEach(() => {
  dir = join(base, `r${n++}`); temp = join(dir, "tmp"); folder = join(dir, "copy");
  mkdirSync(temp, { recursive: true });
  writeFileSync(join(dir, "owner.pub"), publicKeyFile(owner));
  for (const [f, k] of [["owner.key", owner], ["other.key", other]] as const) writeFileSync(join(dir, f), secretKeyFile(k), { mode: 0o600 });
  writeFileSync(join(dir, "signing.key"), seed, { mode: 0o600 });
  writeFileSync(join(dir, "signing.pub.json"), JSON.stringify({ ed25519: sign.ed25519, ml_dsa_65: sign.ml_dsa_65 }));
});
async function cli(args: string[], p?: Platform) {
  const lines: string[] = [];
  const code = await run(args, (l) => lines.push(l), (l) => lines.push(l), {}, { ...(p ? { tool: standIn(p) } : {}), wait: async (ms) => { p?.waits.push(ms); }, now: () => NOW, tempRoot: temp });
  const said = lines.join("\n");
  // In no run: a key, or anything readable left on disk.
  const secret = readFileSync(join(dir, "owner.key"), "utf8").split("\n").filter((l) => /[A-Za-z0-9_-]{40,}/.test(l));
  expect(secret.length).toBeGreaterThan(0);
  for (const k of [seed, ...secret]) expect(said).not.toContain(k);
  expect(said).not.toContain(SECRET_TEXT);
  expect(readdirSync(temp)).toEqual([]);
  if (existsSync(folder)) for (const f of readdirSync(folder)) expect(readFileSync(join(folder, f)).includes(SECRET_TEXT), f).toBe(false);
  return { code, said };
}
const take = (p: Platform, more: string[] = []) => cli(["take", "--to", join(dir, "owner.pub"), "--out", folder, "--signing-key", join(dir, "signing.key"), ...more], p);
const check = (key = "owner.key") => cli(["check", "--from", folder, "--key", join(dir, key), "--signer-pub", join(dir, "signing.pub.json")]);

describe("refused", () => {
  it("an engine whose export the platform marks incomplete (exit 0) is not sealed as if whole: named as missing, in the copy and at every check", async () => {
    const r = await take(platform({ incomplete: new Set(["t_b"]) }));
    expect(r.code).toBe(1);
    expect(r.said).toMatch(/NOT COMPLETE\. Missing: the engine of t_b \(the platform marked its export incomplete: refused\)/);
    expect(readdirSync(folder).filter((f) => f.startsWith("engine-") && f.endsWith(".index.json"))).toHaveLength(1);
    const c = await check();
    expect(c.code).toBe(1);
    expect(c.said).toMatch(/NOT COMPLETE\. Missing: the engine of t_b/);
  }, 60_000);

  it("another company's file under this company's name, a file that is no engine, and one whose audit log was changed", async () => {
    const bent = new Database(Buffer.from(engine("t_b")));
    bent.exec("DROP TRIGGER audit_log_no_update; UPDATE audit_log SET payload_json = '{\"n\":\"9\"}' WHERE seq = 2");
    for (const [bytes, why] of [[engine("t_a"), /another company's engine/], [new Uint8Array(new Database(":memory:").exec("CREATE TABLE x (a)").serialize()), /does not say whose it is/], [new Uint8Array(bent.serialize()), /audit chain breaks at row 2/]] as const) {
      const r = await take(platform({ engines: { t_a: engine("t_a"), t_b: bytes } }));
      expect(r.code).toBe(1);
      expect(r.said).toMatch(why);
      rmSync(folder, { recursive: true });
    }
  }, 60_000);

  it("an engine the database knows and the platform does not have, or one older than the database says", async () => {
    const r = await take(platform({ engines: { t_a: engine("t_a") } }));
    expect(r.code).toBe(1);
    expect(r.said).toMatch(/Missing: the engine of t_b \(the platform holds no data under its name/);
    rmSync(folder, { recursive: true });
    const full = new Database(Buffer.from(engine("t_a", 3)));
    const rows = full.prepare("SELECT seq, ts, actor, event, subject, payload_json, prev_hash, row_hash FROM audit_log ORDER BY seq").all() as Record<string, string | number | null>[];
    const db = loadSql(SQL);
    for (const x of rows) db.prepare("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES ('t_a', @seq, @ts, @actor, @event, @subject, @payload_json, @prev_hash, @row_hash)").run(x);
    const behind = await take(platform({ sql: sqlDump(db), engines: { t_a: engine("t_a", 1), t_b: engine("t_b") } }));
    expect(behind.code).toBe(1);
    expect(behind.said).toMatch(/the newest records of t_a \(its engine's export has 1 audit rows and the database 3: take the copy again\)/);
  }, 60_000);

  it("a changed byte, another key, a part of another moment, a part that is gone", async () => {
    expect((await take(platform())).code).toBe(0);
    expect((await check("other.key")).said).toMatch(/refused: .*another key/);
    const files = readdirSync(folder), d1 = files.find((f) => f.startsWith("d1-") && f.endsWith(".data.pqenc"))!, eng = files.find((f) => f.startsWith("engine-") && f.endsWith(".data.pqenc"))!;
    for (const f of [d1, eng]) {
      const good = readFileSync(join(folder, f)), bad = Buffer.from(good);
      bad[bad.length - 9]! ^= 1;
      writeFileSync(join(folder, f), bad);
      const r = await check();
      expect(r.code).toBe(1);
      expect(r.said).toMatch(/refused: (the database|the engine of t_[ab]): the sealed database's SHA-256 is not the index's/);
      writeFileSync(join(folder, f), good);
    }
    const kept = readFileSync(join(folder, eng));
    rmSync(join(folder, eng));
    expect((await check()).said).toMatch(/a file is missing/);
    writeFileSync(join(folder, eng), kept);
    expect((await check()).code).toBe(0);
  }, 90_000);

  it("a folder in a repository, an unknown database, a signing key that is missing, options lost on the way: nothing is asked of the platform", async () => {
    const p = platform();
    expect((await cli(["take", "--to", join(dir, "owner.pub"), "--out", "docs", "--signing-key", join(dir, "signing.key")], p)).said).toMatch(/inside a git working tree/);
    expect((await take(p, ["--database", "purser-drill"])).said).toMatch(/--database is one of purser-cloud, purser-try/);
    const none = await cli(["take", "--to", join(dir, "owner.pub"), "--out", folder], p);
    expect(none).toMatchObject({ code: 2 });
    // PowerShell's npm drops "--", and npm then keeps the options for itself: the values arrive alone.
    const lost = await cli(["take", join(dir, "owner.pub"), folder], p);
    expect(lost.code).toBe(2);
    expect(lost.said).toMatch(/npm\.cmd/);
    expect(p.calls).toEqual([]);
  });

  it("no database: nothing is kept; and the readable files of a run that was killed stop the next one until they are gone", async () => {
    const r = await take(platform({ sql: "" }));
    expect(r).toMatchObject({ code: 1 });
    expect(r.said).toMatch(/the export of the database failed \(exit 1\): Authentication error/);
    expect(existsSync(folder)).toBe(false);
    mkdirSync(join(temp, "purser-copy-old"));
    const lines: string[] = [], p = platform();
    expect(await run(["take", "--to", join(dir, "owner.pub"), "--out", folder, "--signing-key", join(dir, "signing.key")], (l) => lines.push(l), (l) => lines.push(l), {}, { tool: standIn(p), tempRoot: temp })).toBe(1);
    expect(lines.join("\n")).toMatch(/left readable files[\s\S]*purser-copy-old/);
    expect(p.calls).toEqual([]);
  }, 60_000);

  it("another version of cf than the one whose export was read, or none", () => {
    const at = join(dir, "cf");
    expect(() => entryOf(at, "cf", CF_VERSION)).toThrow(/not installed/);
    mkdirSync(at);
    writeFileSync(join(at, "package.json"), JSON.stringify({ version: "1.1.0", bin: { cf: "./bin/cf" } }));
    expect(() => entryOf(at, "cf", CF_VERSION)).toThrow(/version 1\.1\.0; this command was written for 1\.4\.0/);
    writeFileSync(join(at, "package.json"), JSON.stringify({ version: CF_VERSION, bin: { cf: "./bin/cf" } }));
    expect(entryOf(at, "cf", CF_VERSION)).toBe(join(at, "bin", "cf"));
  });
});

describe("the copy", () => {
  it("takes the database and every engine, each where it lives, seals them, and opens and counts them again", async () => {
    const p = platform();
    const r = await take(p);
    expect(r.said).toMatch(/The database purser-cloud and 2 engines; 1 company has never had one\.\nComplete/);
    expect(r.code).toBe(0);
    expect(p.calls[0]!.slice(0, 5)).toEqual(["wrangler", "d1", "export", "purser-cloud", "--remote"]);
    expect(p.calls.slice(1).map((c) => [c[0], c[1], c[2], ...["--worker", "--class", "--name", "--jurisdiction"].map((f) => c[c.indexOf(f) + 1])])).toEqual([
      ["cf", "durable-objects", "export", "purser-cloud", "CompanyEngine", "t_a", "eu"],
      ["cf", "durable-objects", "export", "purser-cloud", "CompanyEngine", "t_b", "none"],
      ["cf", "durable-objects", "export", "purser-cloud", "CompanyEngine", "t_none", "none"]]);
    // No company's id in a file's name; and at most ten exports in a minute.
    expect(readdirSync(folder).join(" ")).not.toMatch(/t[_-]a|t[_-]b/);
    expect(p.waits).toEqual([6_500, 6_500]);
    const c = await check();
    expect(c.code).toBe(0);
    expect(c.said).toMatch(/engine of t_a: opened, \d+ rows, the same as when it was sealed/);
    expect(c.said).toMatch(/read back and checked; nothing was written to disk/);
    expect(c.said).not.toMatch(/restored/);
  }, 60_000);

  it("the platform busy: waits and asks again, a few times", async () => {
    const p = platform({ busy: 2 });
    expect((await take(p)).code).toBe(0);
    expect(p.waits.filter((ms) => ms === 60_000)).toHaveLength(2);
    rmSync(folder, { recursive: true });
    const r = await take(platform({ busy: 3 }));
    expect(r.code).toBe(1);
    expect(r.said).toMatch(/Missing: the engine of t_a \(its export failed \(exit 1\): Too many/);
  }, 60_000);

  it("texts whose keys the engine keeps encrypted are held against the audit log's hash and counted, not opened", async () => {
    const db = openDb(":memory:");
    useLedgerSeal(db, { on: () => true, seal: (plain) => Buffer.from(plain).toString("base64"), open: (s) => Buffer.from(s, "base64").toString() });
    audit(db, "system", "note", null, { why: { ...sealText(db, SECRET_TEXT, "note:1", NOW) } }, NOW);
    db.exec("CREATE TABLE do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID; INSERT INTO do_state VALUES ('tenant', 't_a')");
    const whole = new Uint8Array(db.serialize());
    expect((await take(platform({ engines: { t_a: whole, t_b: engine("t_b") } }))).code).toBe(0);
    rmSync(folder, { recursive: true });
    // The same text changed: its hash is not the one on the chain.
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_blobs'").all() as { name: string }[]) db.exec(`DROP TRIGGER ${t.name}`);
    db.exec("UPDATE audit_blobs SET sealed = 'AAAA' || substr(sealed, 5)");
    const r = await take(platform({ engines: { t_a: new Uint8Array(db.serialize()), t_b: engine("t_b") } }));
    expect(r.said).toMatch(/the engine of t_a \(1 sealed text\(s\) beside the chain are tampered or missing\)/);
  }, 60_000);

  it("a bucket in the settings is named as missing; today there is none", () => {
    for (const f of ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"]) expect(bucketsIn(readFileSync(f, "utf8"))).toEqual([]);
    expect(bucketsIn('{\n  // "bucket_name": "old"\n  "r2_buckets": [{ "binding": "DOCS", "bucket_name": "purser-docs" }]\n}')).toEqual(["purser-docs"]);
  });
});
