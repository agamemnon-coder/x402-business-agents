// The nightly backup of the Node host and its weekly drill (cloud/node-host/azure/backup*.ts, ../snapshot.ts), on a real host with the
// company's real engine and a payment that stands at the bank without an answer. The containers are a stand-in
// (test/support/fakeBlobs.ts), the bank too (test/support/nodeHostWorld.ts). For each refusal: nothing passes for a backup, or
// the drill says what is wrong. Test money only; no network.
import { BACKED_UP_DAYS } from "../src/azure/elsewhere.js";
import Database from "better-sqlite3";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_LATE_MS, DRILL_LATE_MS, startBackup, type Backup, type BackupOptions } from "../cloud/node-host/azure/backup.js";
import { backupDrillJob } from "../cloud/node-host/azure/backupDrill.js";
import { DrillRecord, recordName } from "../cloud/node-host/azure/backupRecord.js";
import { Manifest, MOST, SET } from "../cloud/node-host/azure/backupSet.js";
import { readBackupSettings } from "../cloud/node-host/azure/backupSettings.js";
import { backupStore } from "../cloud/node-host/azure/backupStore.js";
import { diskFiles } from "../cloud/node-host/files.js";
import { NodeHost, type NodeHostOptions } from "../cloud/node-host/host.js";
import type { LeaseStore } from "../cloud/node-host/lease.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { SettingsRefusedHere } from "../cloud/node-host/settings.js";
import type { CompanyStorage } from "../cloud/node-host/storage.js";
import { auditRowHash, GENESIS } from "../cloud/src/chains.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { sqliteSql } from "../cloud/src/node.js";
import { d1Sql, type R2Like } from "../cloud/src/store.js";
import { BACKUP, DRILLS, FakeBlobs, SETS, token } from "./support/fakeBlobs.js";
import { CO, envOf, KeptBank, seedCloud, signedAndWaiting } from "./support/nodeHostWorld.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: (await import("../cloud/node-host/pdfkit.js")).registerStdFonts }));

const real = () => performance.timeOrigin + performance.now(), leaseOptions = { clock: { wall: real, steady: () => performance.now() } };
const root = mkdtempSync(join(tmpdir(), "purser-backup-")), HOUR = 3_600_000, DAY = 24 * HOUR;
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const settings = readBackupSettings(BACKUP)!, DOC = "0".repeat(64);
let n = 0, asleep = 0, ms = 0;
const open: NodeHost[] = [], running: Backup[] = [], said: Record<string, unknown>[] = [];
const events = (e: string) => said.filter((l) => l.event === e);

interface World { dir: string; host: NodeHost; docs: R2Like; blobs: FakeBlobs }
async function start(o: Partial<NodeHostOptions> = {}, from = "standing"): Promise<World> {
  const dir = join(root, `case-${++n}`);
  cpSync(join(root, from), dir, { recursive: true });
  // A bank that takes the call and never says a word: the payment stays where it is.
  const bank = new KeptBank(join(dir, "bank.json"));
  bank.call = async () => { throw new Error("the line is dead"); };
  const host = await NodeHost.start({ dataDir: join(dir, "data"), lease: localLease(join(dir, "host.lease"), real), leaseOptions, env: envOf(bank), ...o });
  open.push(host);
  return { dir, host, docs: diskFiles(join(dir, "files")), blobs: new FakeBlobs() };
}
/** A backup of this host whose clock is only looked at when the test says so. */
async function backup(w: World, o: Partial<BackupOptions> = {}): Promise<Backup> {
  const b = await startBackup({ settings, token, sql: d1Sql(w.host.db), host: w.host, docs: w.docs, commit: "abc1234", fetch: w.blobs.fetch, everyMs: 1e9, lookMs: 5, againMs: 1, ...o });
  running.push(b);
  await b.tick();
  return b;
}
const storage = (h: NodeHost, id = CO): CompanyStorage => (h as unknown as { companies: Map<string, { storage: CompanyStorage }> }).companies.get(id)!.storage;
const sets = (b: FakeBlobs) => [...new Set(b.names(SETS).map((x) => x.split("/")[0]!))].sort();
const manifests = (b: FakeBlobs) => b.names(SETS).filter((x) => x.endsWith("/manifest.json"));
const manifest = (b: FakeBlobs, set = sets(b).at(-1)!): Manifest => Manifest.parse(JSON.parse(b.read(SETS, `${set}/manifest.json`).toString("utf8")));
/** One SQLite file of a set, opened. */
function within<T>(b: FakeBlobs, name: string, read: (db: Database.Database) => T): T {
  const db = new Database(Buffer.from(b.read(SETS, `${sets(b).at(-1)!}/${name}`)));
  try { return read(db); } finally { db.close(); }
}
const LEDGER = `ledgers/companies/${CO}.sqlite`, DOCUMENT = `files/objects/${CO}/docs/=${DOC}`;
const PAYOUT = "SELECT status, transfer_id FROM transfers", STANDS = [{ status: "SUBMITTING", transfer_id: null }];
const end = (db: { prepare(q: string): { get(): unknown } }) => db.prepare("SELECT seq, row_hash AS hash FROM audit_log ORDER BY seq DESC LIMIT 1").get();

/** The drill, as its job runs it. Its folder has to be gone afterwards. */
async function drill(b: FakeBlobs, now = new Date(Date.now() + ++ms)): Promise<{ code: number; record: DrillRecord | null }> {
  const under = join(root, `drill-${++n}`), had = b.names(DRILLS);
  const code = await backupDrillJob(BACKUP, { token, fetch: b.fetch, now: () => now, under, againMs: 1 });
  expect(readdirSync(under)).toEqual([]);
  const [name] = b.names(DRILLS).filter((x) => !had.includes(x));
  return { code, record: name ? DrillRecord.parse(JSON.parse(b.read(DRILLS, name).toString("utf8"))) : null };
}
/** A good backup, once, for the drills: each test spoils a copy of its own. */
let whole: FakeBlobs, wholeSet: string;
const copyOf = (b: FakeBlobs): FakeBlobs => { const c = new FakeBlobs(); for (const [k, v] of b.files) c.files.set(k, v); return c; };
/** The set with some of it changed, and its manifest made to fit: as only somebody with more rights than the server could. */
function spoiled(change: (m: Manifest, file: (name: string, to: Buffer) => void, blobs: FakeBlobs) => void): FakeBlobs {
  const b = copyOf(whole), m = manifest(b);
  change(m, (name, to) => { b.change(SETS, `${wholeSet}/${name}`, to); const f = m.files.find((x) => x.name === name)!; f.bytes = to.byteLength; f.sha256 = sha(to); }, b);
  m.byte_count = m.files.reduce((k, f) => k + f.bytes, 0); m.file_count = m.files.length; m.log_count = m.logs.length;
  b.change(SETS, `${wholeSet}/manifest.json`, Buffer.from(JSON.stringify(m)));
  return b;
}
/** A database of the set after these statements. */
const after = (name: string, sql: string): Buffer => { const db = new Database(Buffer.from(whole.read(SETS, `${wholeSet}/${name}`))); try { db.exec(sql); return db.serialize(); } finally { db.close(); } };

const quiet = () => { for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: unknown) => { try { said.push(JSON.parse(String(l)) as Record<string, unknown>); } catch { /* not a line of ours */ } }); };
beforeAll(async () => {
  quiet();
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-22T09:00:00Z"));
  // One company up to a payment the CFO signed; then the bank takes the call and the line breaks: SUBMITTING, and nobody knows more.
  const dir = join(root, "standing"), later = (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)); };
  mkdirSync(dir);
  const bank = new KeptBank(join(dir, "bank.json"));
  const host = await NodeHost.start({ dataDir: join(dir, "data"), create: true, prepare: seedCloud, lease: localLease(join(dir, "host.lease"), real), leaseOptions, env: envOf(bank), alarmCheckMs: 10 });
  const { until } = await signedAndWaiting(engineStubs(host.namespace)(CO), later);
  bank.create = async () => { bank.call = async () => { throw new Error("the line is dead"); }; throw new Error("the line broke"); };
  vi.setSystemTime(new Date(Date.parse(until) + 1_000));
  await vi.waitFor(() => { expect(storage(host).sql.exec(PAYOUT).toArray()).toEqual(STANDS); }, { timeout: 60_000 });
  // The books of a company that sends its own, in the cloud's database: a chain of its own.
  let prev = GENESIS;
  for (let seq = 1; seq <= 3; seq++) {
    const r = { seq, ts: "2026-12-22T09:00:00.000Z", actor: "system", event: "made.up", subject: null, payload_json: `{"n":${seq}}`, prev_hash: prev, row_hash: "" };
    prev = r.row_hash = await auditRowHash(r);
    await d1Sql(host.db).run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", ["t_books00001", seq, r.ts, r.actor, r.event, r.subject, r.payload_json, r.prev_hash, r.row_hash]);
  }
  await host.stop();
  await diskFiles(join(dir, "files"), { create: true }).put(`${CO}/docs/${DOC}`, Buffer.from("a made-up document, sealed"));
  asleep = Date.now();
  const w = await start();
  await backup(w);
  whole = w.blobs;
  wholeSet = sets(whole)[0]!;
}, 180_000);
beforeEach(() => { said.length = 0; quiet(); vi.setSystemTime(new Date(asleep)); });
afterEach(async () => { vi.restoreAllMocks(); quiet(); for (const b of running.splice(0)) await b.stop(); for (const h of open.splice(0)) await h.stop(100).catch(() => undefined); });
afterAll(() => { vi.useRealTimers(); vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); });

describe("one backup", { timeout: 60_000 }, () => {
  it("has every file of one moment, a payment that stands at SUBMITTING with them, and its manifest last; the drill passes it and only reads", async () => {
    const m = manifest(whole), written = whole.asked.filter((a) => a.startsWith("PUT "));
    expect(m.files.map((f) => f.name)).toEqual(["ledgers/host.sqlite", "ledgers/cloud.sqlite", LEDGER, DOCUMENT]);
    expect(written.at(-1)).toBe(`PUT backups/${wholeSet}/manifest.json`);
    expect(written).toHaveLength(5);
    for (const f of m.files) { const b = whole.read(SETS, `${wholeSet}/${f.name}`); expect([f.name, b.byteLength, sha(b)]).toEqual([f.name, f.bytes, f.sha256]); }
    expect([m.set, m.commit, m.deleted_meanwhile, SET.test(wholeSet)]).toEqual([wholeSet, "abc1234", 0, true]);
    expect(within(whole, LEDGER, (db) => db.prepare(PAYOUT).all())).toEqual(STANDS);
    // The end of each log, as the copy itself has it.
    expect(m.logs).toEqual([{ file: "ledgers/cloud.sqlite", company: "t_books00001", seq: 3, hash: within(whole, "ledgers/cloud.sqlite", (db) => db.prepare("SELECT row_hash FROM audit_rows WHERE seq = 3 AND tenant_id = 't_books00001'").pluck().get()) }, { file: "ledgers/cloud.sqlite", company: CO, ...(within(whole, LEDGER, end) as object) }, { file: LEDGER, company: CO, ...(within(whole, LEDGER, end) as object) }]);

    const b = copyOf(whole), { code, record } = await drill(b);
    expect([code, record]).toEqual([0, { v: 1, at: record!.at, set: wholeSet, taken_at: m.taken_at, files: 4, bytes: m.byte_count, seconds: expect.any(Number) as number, passed: true, why: null, file: null, unfinished: 0 }]);
    expect(b.asked.filter((a) => !a.startsWith("GET backups"))).toEqual([`PUT backup-drills/${recordName(record!.at)}`]);
  });

  it("laid in an empty folder as it is, it is a data folder that a host opens, with the payment where it stood", async () => {
    const at = join(root, "laid"), m = manifest(whole);
    for (const f of m.files) { mkdirSync(dirname(join(at, f.name)), { recursive: true }); writeFileSync(join(at, f.name), whole.read(SETS, `${wholeSet}/${f.name}`)); }
    const bank = new KeptBank(join(root, "laid-bank.json"));
    bank.call = async () => { throw new Error("the line is dead"); };
    const host = await NodeHost.start({ dataDir: join(at, "ledgers"), lease: localLease(join(root, "laid.lease"), real), leaseOptions, env: envOf(bank) });
    open.push(host);
    expect(storage(host).sql.exec(PAYOUT).toArray()).toEqual(STANDS);
    expect(Buffer.from(await (await diskFiles(join(at, "files")).get(`${CO}/docs/${DOC}`))!.arrayBuffer()).toString()).toBe("a made-up document, sealed");
  });

  it("what is written while it goes out is not in it: the set stays of its one moment", async () => {
    const w = await start(), was = storage(w.host).sql.exec("SELECT seq, row_hash AS hash FROM audit_log ORDER BY seq DESC LIMIT 1").toArray()[0];
    let wrote = false;
    w.blobs.before = async (method) => {
      if (method !== "PUT" || wrote) return;
      wrote = true;
      storage(w.host).sql.exec("CREATE TABLE later (x)");
      storage(w.host).sql.exec("UPDATE transfers SET status = 'PAID'");
      await d1Sql(w.host.db).run("DELETE FROM audit_rows");
    };
    await backup(w);
    expect(wrote).toBe(true);
    expect(within(w.blobs, LEDGER, (db) => [db.prepare(PAYOUT).all(), db.prepare("SELECT name FROM sqlite_master WHERE name = 'later'").all(), end(db)])).toEqual([STANDS, [], was]);
    expect(manifest(w.blobs).logs.map((l) => l.seq)).toEqual([3, (was as { seq: number }).seq, (was as { seq: number }).seq]);
    expect((await drill(w.blobs)).record).toMatchObject({ passed: true });
  });

  it("a document that is deleted while it is made is counted, and does not end it", async () => {
    const w = await start(), docs: Pick<R2Like, "get" | "list"> = { get: (k) => (k.endsWith("gone") ? Promise.resolve(null) : w.docs.get(k)), list: async (q) => { const l = await w.docs.list(q); return { ...l, objects: [...l.objects, { key: `${CO}/docs/gone` }] }; } };
    await backup(w, { docs });
    expect(manifest(w.blobs)).toMatchObject({ file_count: 4, deleted_meanwhile: 1 });
  });
});

describe("what is no backup", { timeout: 60_000 }, () => {
  /** Not made: said, with nothing in the container that has a manifest. */
  const none = (w: World, why: RegExp, puts?: number) => {
    expect(manifests(w.blobs)).toEqual([]);
    expect(events("backup_made")).toEqual([]);
    expect(events("backup_not_made")).toHaveLength(1);
    expect(String(events("backup_not_made")[0]!.error)).toMatch(why);
    if (puts !== undefined) expect(w.blobs.asked.filter((a) => a.startsWith("PUT")).length).toBe(puts);
  };
  /** A lease that another host takes when the test says so. */
  const losing = (dir: string) => { let ours = true; const kept = localLease(join(dir, `x${++n}.lease`), real); const lease: LeaseStore = { ...kept, renew: async (t, ms) => ours && kept.renew(t, ms) }; return { lease, lose: () => { ours = false; } }; };

  it("the lease is lost before the upload: nothing goes out", async () => {
    const { lease, lose } = losing(root), lost: string[] = [], w = await start({ lease, onLost: (why) => { lost.push(why); } });
    lose();
    await startBackup({ settings, token, sql: sqliteSql(), host: w.host, docs: w.docs, fetch: w.blobs.fetch, everyMs: 1e9 }).then(async (b) => { await b.tick(); running.push(b); });
    none(w, /does not hold the lease/, 0);
    expect(lost).toEqual(["another host has it"]);
  });

  it("the lease is lost while it goes out: the files are there, and no manifest", async () => {
    const { lease, lose } = losing(root), w = await start({ lease, onLost: () => undefined });
    w.blobs.before = (method, place) => { if (method === "PUT" && place.endsWith(DOCUMENT)) lose(); };
    const b = await startBackup({ settings, token, sql: sqliteSql(), host: w.host, docs: w.docs, fetch: w.blobs.fetch, everyMs: 1e9 });
    running.push(b);
    await b.tick();
    none(w, /does not hold the lease/, 4);
    expect((await drill(w.blobs)).record).toMatchObject({ passed: false, why: "no_set", unfinished: 1 });
  });

  it("a ledger that is in a transaction, and the cloud's database in one, are not copied, and nor is anything else", async () => {
    const w = await start();
    // SQLite itself would hand over what may yet be taken back.
    expect(() => storage(w.host).transactionSync(() => { storage(w.host).sql.exec("UPDATE transfers SET status = 'PAID'"); return w.host.snapshot(MOST.databases); })).toThrow(/the ledger of t_nodehostco01 is in a transaction/);
    expect(storage(w.host).sql.exec(PAYOUT).toArray()).toEqual(STANDS);
    expect(storage(w.host).open).toBe(true);
    const { cloud } = w.host as unknown as { cloud: Database.Database };
    cloud.exec("BEGIN");
    await startBackup({ settings, token, sql: sqliteSql(), host: w.host, docs: w.docs, fetch: w.blobs.fetch, everyMs: 1e9 }).then(async (b) => { await b.tick(); running.push(b); });
    none(w, /the cloud's database is in a transaction|transaction open/, 0);
  });

  it("a file that fails, and one that is not open: the others are not sent without it", async () => {
    const w = await start(), failed: string[] = [], { serialize } = Database.prototype;
    vi.spyOn(Database.prototype, "serialize").mockImplementation(function (this: Database.Database, ...a) { if (this.name.endsWith(`${CO}.sqlite`)) throw Object.assign(new Error("disk I/O error"), { code: "SQLITE_IOERR_READ" }); return serialize.apply(this, a); });
    const b = await backup(w);
    none(w, /disk I\/O error/, 0);
    // The file is not trusted any more, as after every error of the disk, and that is said in the host's own words.
    failed.push(...events("node_host_file_failed").map((l) => String(l.file)));
    expect(failed).toEqual([`the ledger of ${CO}`]);
    said.length = 0;
    vi.setSystemTime(new Date(Date.now() + HOUR + 1_000));
    await b.tick();
    none(w, /the ledger of t_nodehostco01 is not open here/, 0);
  });

  it("over what one may be: the databases before one of them is read, the whole while it goes out; and it is not tried again that night", async () => {
    const w = await start(), read = vi.spyOn(Database.prototype, "serialize");
    const b = await backup(w, { most: { ...MOST, databases: 100_000 } });
    none(w, /the databases are \d+ bytes together, and 100000 is the most/, 0);
    expect(read).not.toHaveBeenCalled();
    expect(events("backup_not_made")[0]).toMatchObject({ try: 1, again: false });
    vi.setSystemTime(new Date(Date.now() + 2 * HOUR));
    await b.tick();
    expect(events("backup_not_made")).toHaveLength(1);
    for (const [most, why] of [[{ ...MOST, bytes: manifest(whole).byte_count - 1 }, /over \d+ bytes/], [{ ...MOST, files: 3 }, /over 3 files/]] as const) {
      said.length = 0;
      const x = await start();
      await backup(x, { most });
      none(x, why);
    }
  });

  it("something stands under a name already: nothing is written over, unless it is this very file whose answer was lost", async () => {
    const b = new FakeBlobs(), store = backupStore({ url: SETS, token, fetch: b.fetch, againMs: 1 }), one = Buffer.from("one"), two = Buffer.from("two");
    // The server's own refusal, so where somebody took the container's rule away too.
    b.rule = false;
    await store.put("a/x", one, sha(one));
    await expect(store.put("a/x", two, sha(two))).rejects.toThrow("nothing is written over");
    await expect(store.put("a/x", one, sha(one))).rejects.toThrow("nothing is written over");
    let lose = 1;
    b.before = (m) => (m === "PUT" && lose-- > 0 ? "lost" : undefined);
    await store.put("a/y", two, sha(two));
    expect(b.asked.slice(-3)).toEqual(["PUT backups/a/y", "PUT backups/a/y", "HEAD backups/a/y"]);
    // The answer lost, and then somebody else's file there.
    b.before = (m, place) => { if (m === "PUT" && place.endsWith("z") && !b.files.has(place)) { b.change(SETS, "a/z", one); throw new TypeError("fetch failed"); } };
    await expect(store.put("a/z", two, sha(two))).rejects.toThrow("something else stands under that name");
    expect([b.read(SETS, "a/x"), b.read(SETS, "a/y"), b.read(SETS, "a/z")].map(String)).toEqual(["one", "two", "one"]);
    // Not known is thrown, never taken for "not there".
    for (const [status, code] of [[503, "ServerBusy"], [403, "AuthorizationFailure"], [404, "ContainerNotFound"]] as const) { b.before = () => [status, code]; await expect(store.get("a/x"), code).rejects.toThrow(`${status} ${code}`); await expect(store.top(), code).rejects.toThrow(String(status)); }
  });
});

describe("it holds up nothing", { timeout: 60_000 }, () => {
  it("while an engine is at work nothing is copied; it looks again, and gives up for an hour when there is never a moment", async () => {
    const w = await start(), engine = (w.host as unknown as { running: Set<Promise<unknown>> }).running, work = new Promise(() => undefined);
    engine.add(work);
    expect(w.host.snapshot(MOST.databases)).toBeNull();
    const b = await backup(w, { looks: 40 });
    expect(String(events("backup_not_made")[0]!.error)).toContain("engine was at work each time");
    expect(w.blobs.asked.filter((a) => a.startsWith("PUT"))).toEqual([]);
    vi.setSystemTime(new Date(Date.now() + HOUR + 1_000));
    setTimeout(() => { engine.delete(work); }, 30);
    await b.tick();
    expect(events("backup_made")).toHaveLength(1);
  });

  it("a request is answered and a company writes while the store does not answer", async () => {
    const w = await start();
    let on!: () => void;
    const answer = new Promise<void>((ok) => { on = ok; });
    w.blobs.before = async (m) => { if (m === "PUT") await answer; };
    const b = await startBackup({ settings, token, sql: d1Sql(w.host.db), host: w.host, docs: w.docs, fetch: w.blobs.fetch, everyMs: 1e9 });
    running.push(b);
    await vi.waitFor(() => { expect(w.blobs.asked.some((a) => a.startsWith("PUT"))).toBe(true); });
    expect(await engineStubs(w.host.namespace)(CO).status()).toBeTruthy();
    storage(w.host).sql.exec("CREATE TABLE meanwhile (x)");
    on();
    await b.tick();
    expect(events("backup_made")).toHaveLength(1);
  });

  it("a stop breaks it off at once, without a manifest and without a fault; the next start makes it", async () => {
    const w = await start(), sql = sqliteSql(), o = { settings, token, sql, host: w.host, docs: w.docs, fetch: w.blobs.fetch, everyMs: 1e9 };
    w.blobs.before = async (m) => { if (m === "PUT") await new Promise(() => undefined); };
    for (let i = 0; i < 4; i++) {
      const b = await startBackup(o), puts = w.blobs.asked.length;
      await vi.waitFor(() => { expect(w.blobs.asked.length).toBeGreaterThan(puts); });
      const t = performance.now();
      await b.stop();
      expect(performance.now() - t).toBeLessThan(500);
    }
    expect([manifests(w.blobs), events("backup_not_made"), events("backup_clock_failed")]).toEqual([[], [], []]);
    w.blobs.before = () => undefined;
    const b = await startBackup(o);
    running.push(b);
    await b.tick();
    expect(events("backup_made")).toHaveLength(1);
  });
});

describe("its clock", { timeout: 60_000 }, () => {
  const at = (s: string) => { vi.setSystemTime(new Date(s)); };
  it("the first at once, then each night at 02:37 UTC and once; one it was down for when it is back", async () => {
    const w = await start();
    at("2026-12-23T12:00:00Z");
    const b = await backup(w), made = () => events("backup_made").length;
    expect(made()).toBe(1);
    for (const [t, n] of [["2026-12-23T23:00:00Z", 1], ["2026-12-24T02:36:00Z", 1], ["2026-12-24T02:37:30Z", 2], ["2026-12-24T03:40:00Z", 2]] as const) { at(t); await b.tick(); expect([t, made()]).toEqual([t, n]); }
    await b.stop();
    at("2026-12-26T14:00:00Z");
    await (await backup(w)).tick();
    expect(made()).toBe(3);
    // A clock that was set back makes none for a day it has.
    at("2026-12-20T14:00:00Z");
    await (await backup(w)).tick();
    expect(made()).toBe(3);
    expect(new Set(sets(w.blobs)).size).toBe(3);
  });

  it("three tries a night, an hour apart, each under a name of its own; the next night again", async () => {
    const w = await start();
    at("2026-12-24T03:00:00Z");
    w.blobs.before = (m, place) => (m === "PUT" && place.endsWith("cloud.sqlite") ? [403, "AuthorizationFailure"] : undefined);
    const b = await backup(w), tries = () => events("backup_not_made").map((l) => [l.try, l.again]);
    at("2026-12-24T03:30:00Z"); await b.tick();
    expect(tries()).toEqual([[1, true]]);
    for (const t of ["04:01", "05:02", "06:03", "09:00"]) { at(`2026-12-24T${t}:00Z`); await b.tick(); }
    expect(tries()).toEqual([[1, true], [2, true], [3, false]]);
    expect(sets(w.blobs)).toHaveLength(3);
    w.blobs.before = () => undefined;
    at("2026-12-25T02:38:00Z"); await b.tick();
    expect(manifests(w.blobs)).toHaveLength(1);
  });
});

describe("the line for whoever runs the sandbox", { timeout: 60_000 }, () => {
  it("says that the backup is nearly as large as one may be, while there still is one", async () => {
    const w = await start();
    await backup(w, { most: { ...MOST, files: 5 } });
    expect(manifests(w.blobs)).toHaveLength(1);
    expect(events("backup_nearly_full").map((l) => [l.level, l.percent, l.files])).toEqual([["error", 80, 4]]);
    said.length = 0;
    await backup(await start());
    expect(events("backup_nearly_full")).toEqual([]);
  });
  const ERRORS = ["backup_late", "backup_drill_late", "backup_drill_failed", "backup_drill_unread"];
  const wrong = () => said.filter((l) => ERRORS.includes(String(l.event))).map((l) => l.event);
  it("the last backup and the last drill with their seconds, once an hour; an error while one is late, failed or cannot be read", async () => {
    const w = await start(), t0 = Date.now(), b = await backup(w), line = () => events("backup_state").at(-1);
    expect(line()).toMatchObject({ level: "info", last_backup: manifest(w.blobs).taken_at, set: sets(w.blobs)[0], files: 4, seconds: expect.any(Number) as number, last_drill: null, drill_passed: null });
    const { record } = await drill(w.blobs);
    await b.tick();
    expect(events("backup_state")).toHaveLength(1);
    vi.setSystemTime(new Date(t0 + HOUR + 5_000)); await b.tick();
    expect(line()).toMatchObject({ last_drill: record!.at, drill_seconds: record!.seconds, drill_passed: true, drill_why: null });
    expect(wrong()).toEqual([]);

    // The store takes nothing any more: late once a day and the night's three tries are over, and again each hour.
    w.blobs.before = (m) => (m === "PUT" ? [403, "AuthorizationFailure"] : undefined);
    vi.setSystemTime(new Date(t0 + BACKUP_LATE_MS - HOUR)); await b.tick();
    expect(wrong()).toEqual([]);
    for (const h of [0.1, 1.2]) { vi.setSystemTime(new Date(t0 + BACKUP_LATE_MS + h * HOUR)); await b.tick(); }
    expect(wrong()).toEqual(["backup_late", "backup_late"]);
    w.blobs.before = () => undefined;

    said.length = 0;
    vi.setSystemTime(new Date(t0 + DRILL_LATE_MS + 2 * HOUR)); await b.tick();
    expect(wrong()).toEqual(["backup_drill_late"]);
    said.length = 0;
    const m = `${sets(w.blobs).at(-1)!}/${LEDGER}`;
    w.blobs.change(SETS, m, null);
    expect(await drill(w.blobs)).toMatchObject({ code: 1, record: { why: "file_missing" } });
    vi.setSystemTime(new Date(Date.now() + HOUR + 5_000)); await b.tick();
    expect(wrong()).toEqual(["backup_drill_failed"]);
    expect(events("backup_drill_failed")[0]).toMatchObject({ level: "error", why: "file_missing", file: LEDGER });
    said.length = 0;
    w.blobs.before = (_, place) => (place.startsWith("backup-drills") ? [403, "AuthorizationFailure"] : undefined);
    vi.setSystemTime(new Date(Date.now() + HOUR + 5_000)); await b.tick();
    expect(wrong()).toEqual(["backup_drill_unread"]);
    expect(line()).toMatchObject({ last_drill: "not known" });
  });

  it("before the first drill there is time for one; without any it is late too", async () => {
    const w = await start(), t0 = Date.now(), b = await backup(w);
    vi.setSystemTime(new Date(t0 + DRILL_LATE_MS - HOUR)); await b.tick();
    expect(wrong()).toEqual([]);
    vi.setSystemTime(new Date(t0 + DRILL_LATE_MS + HOUR)); await b.tick();
    expect(wrong()).toEqual(["backup_drill_late"]);
  });
});

describe("the drill finds", { timeout: 60_000 }, () => {
  const is = async (b: FakeBlobs, why: string, file: string | null, now?: Date) => { const r = await drill(b, now); expect([r.code, r.record]).toEqual([1, expect.objectContaining({ passed: false, why, file })]); return r.record!; };
  const place = (name: string) => `${wholeSet}/${name}`;

  it("a file that is missing, and one byte that changed, in a database and in a document", async () => {
    for (const name of [LEDGER, DOCUMENT, "ledgers/host.sqlite"]) {
      const b = copyOf(whole);
      b.change(SETS, place(name), null);
      await is(b, "file_missing", name);
      const was = Buffer.from(whole.read(SETS, place(name))), at = was.byteLength >> 1;
      was[at] = was[at]! ^ 1;
      b.change(SETS, place(name), was);
      await is(b, "file_changed", name);
      for (const other of [Buffer.concat([was, Buffer.from("x")]), was.subarray(1), Buffer.alloc(0)]) { b.change(SETS, place(name), Buffer.from(other)); await is(b, "file_changed", name); }
    }
  });

  it("no manifest: it is no backup, and the one before it is tried; none at all is no backup either", async () => {
    const b = copyOf(whole), newer = "2027-01-01T02-37-00-000Z-00000000";
    b.change(SETS, `${newer}/${LEDGER}`, Buffer.from("x"));
    expect((await drill(b)).record).toMatchObject({ passed: true, set: wholeSet, unfinished: 1 });
    b.change(SETS, place("manifest.json"), null);
    expect(await is(b, "no_set", null)).toMatchObject({ set: null, unfinished: 2, files: 0 });
    await is(new FakeBlobs(), "no_set", null);
  });

  it("a manifest that is cut, in the middle or by whole lines, is another's, or leads out of the folder: no older one is taken in its place", async () => {
    const older = "2026-12-01T02-37-00-000Z-00000000", text = whole.read(SETS, place("manifest.json")), m = manifest(whole);
    const forms: [string, Buffer][] = [["half", text.subarray(0, text.byteLength >> 1)], ["empty", Buffer.alloc(0)], ["a file less", Buffer.from(JSON.stringify({ ...m, files: m.files.slice(0, -1) }))], ["a log less", Buffer.from(JSON.stringify({ ...m, logs: [] }))], ["another's", Buffer.from(JSON.stringify({ ...m, set: older }))]];
    for (const name of ["ledgers/../../etc/passwd", "/etc/passwd", "files/objects/=..", "ledgers//x", "elsewhere/x"]) forms.push([name, Buffer.from(JSON.stringify({ ...m, files: [...m.files.slice(0, -1), { ...m.files.at(-1)!, name }] }))]);
    for (const [what, to] of forms) {
      const b = copyOf(whole);
      for (const [k, v] of whole.files) b.files.set(k.replace(wholeSet, older), v);
      b.change(SETS, place("manifest.json"), to);
      expect(await is(b, "manifest_unreadable", "manifest.json"), what).toMatchObject({ set: wholeSet, files: 0 });
    }
  });

  it("a log whose end is not the one written, whose rows were changed, and one that was left out", async () => {
    await is(spoiled((m) => { m.logs.at(-1)!.hash = "a".repeat(64); }), "log_end_differs", LEDGER);
    await is(spoiled((m) => { m.logs.at(-1)!.seq -= 1; }), "log_end_differs", LEDGER);
    await is(spoiled((m) => { m.logs.shift(); }), "log_end_differs", "ledgers/cloud.sqlite");
    await is(spoiled((m) => { m.logs.push({ ...m.logs.at(-1)!, company: "t_another0001" }); }), "log_end_differs", LEDGER);
    // An older ledger under a newer manifest: its last row is gone, and what is left holds together.
    const less = "DROP TRIGGER audit_log_no_delete; DELETE FROM audit_log WHERE seq = (SELECT MAX(seq) FROM audit_log)";
    await is(spoiled((_, file) => { file(LEDGER, after(LEDGER, less)); }), "log_end_differs", LEDGER);
    await is(spoiled((_, file) => { file(LEDGER, after(LEDGER, "DROP TRIGGER audit_log_no_update; UPDATE audit_log SET actor = 'cli' WHERE seq = 2")); }), "log_broken", LEDGER);
    await is(spoiled((_, file) => { file(LEDGER, after(LEDGER, "DROP TRIGGER audit_log_no_update; UPDATE audit_log SET payload_json = '{' WHERE seq = 2")); }), "log_broken", LEDGER);
    await is(spoiled((_, file) => { file("ledgers/cloud.sqlite", after("ledgers/cloud.sqlite", "UPDATE audit_rows SET event = 'other' WHERE seq = 1")); }), "log_broken", "ledgers/cloud.sqlite");
  });

  it("a database that is damaged or not this server's, and a company of the host's list without a file", async () => {
    const torn = Buffer.from(whole.read(SETS, place(LEDGER)));
    torn.fill(0xff, 4096 * 3, 4096 * 6);
    await is(spoiled((_, file) => { file(LEDGER, torn); }), "database_damaged", LEDGER);
    await is(spoiled((_, file) => { file(LEDGER, Buffer.from("no database at all")); }), "database_damaged", LEDGER);
    await is(spoiled((_, file) => { file(LEDGER, after(LEDGER, "PRAGMA application_id = 7")); }), "database_damaged", LEDGER);
    await is(spoiled((m) => { m.files.splice(2, 1); m.logs.pop(); }), "file_not_named", LEDGER);
    await is(spoiled((m) => { m.files.shift(); }), "file_not_named", "ledgers/host.sqlite");
  });

  it("one that is good and too old, and one larger than it has room for; it says which", async () => {
    const m = manifest(whole);
    expect(await is(copyOf(whole), "too_old", null, new Date(Date.parse(m.taken_at) + 3 * DAY + 1_000))).toMatchObject({ files: 4, bytes: m.byte_count });
    const b = copyOf(whole), big = { ...m, files: [...m.files.slice(0, -1), { ...m.files.at(-1)!, bytes: MOST.bytes }] };
    b.change(SETS, place("manifest.json"), Buffer.from(JSON.stringify({ ...big, byte_count: big.files.reduce((k, f) => k + f.bytes, 0) })));
    expect(await is(b, "too_large", null)).toMatchObject({ files: 0 });
  });

  it("the store away: said as not finished; and when nothing can be written down, that is an error of its own", async () => {
    const b = copyOf(whole);
    b.before = (m, p) => (m === "GET" && p.endsWith(DOCUMENT) ? [503, "ServerBusy"] : undefined);
    expect(await is(b, "not_finished", null)).toMatchObject({ files: 3 });
    b.before = () => [503, "ServerBusy"];
    said.length = 0;
    expect(await drill(b)).toEqual({ code: 1, record: null });
    expect(events("backup_drill_not_recorded")).toHaveLength(1);
    // A second one at the same moment does not write over the first.
    b.before = () => undefined;
    const now = new Date();
    expect((await drill(b, now)).code).toBe(0);
    expect((await drill(b, now)).code).toBe(1);
  });

  it("a container with more than one page of backups: the newest is on the last", async () => {
    const b = copyOf(whole);
    for (let i = 10; i < 17; i++) b.change(SETS, `2026-11-${i}T02-37-00-000Z-00000000/${LEDGER}`, Buffer.from("x"));
    b.page = 3;
    expect((await drill(b)).record).toMatchObject({ passed: true, set: wholeSet, unfinished: 0 });
  });
});

describe("its settings", () => {
  const problems = (env: Record<string, string>): string[] => { try { readBackupSettings(env); return []; } catch (e) { if (!(e instanceof SettingsRefusedHere)) throw e; return e.problems; } };
  it("none: off; all three: on; half, misspelled, or the two containers the same: refused by name, never by value", () => {
    expect(readBackupSettings({})).toBeNull();
    expect(settings).toEqual({ sets: SETS, drills: DRILLS, identity: BACKUP.AZURE_BACKUP_IDENTITY });
    for (const name of Object.keys(BACKUP)) expect(problems({ ...BACKUP, [name]: "" })).toEqual([expect.stringContaining(`${name} is not set`) as string]);
    expect(problems({ ...BACKUP, AZURE_BACKUP_SETS: "http://hunter2.example/backups" })).toEqual([expect.stringMatching(/^AZURE_BACKUP_SETS is not a container/) as string]);
    expect(problems({ ...BACKUP, AZURE_BACKUP_KEEP: "hunter2" })).toEqual(["AZURE_BACKUP_KEEP is no setting of the backup"]);
    expect(problems({ ...BACKUP, AZURE_BACKUP_DRILLS: SETS })).toEqual(["AZURE_BACKUP_DRILLS is the container of the backups themselves"]);
  });

  it("the drill's job has no off: without them, and with half, it ends in 2 and asks nobody", async () => {
    const b = new FakeBlobs();
    let words = "";
    for (const env of [{}, { ...BACKUP, AZURE_BACKUP_IDENTITY: "" }]) expect(await backupDrillJob(env, { token, fetch: b.fetch, say: (s) => { words += s; } })).toBe(2);
    expect(words).toMatch(/are not set[\s\S]*AZURE_BACKUP_IDENTITY is not set/);
    expect(b.asked).toEqual([]);
  });

  it("its program is in the setup image under the name the job starts, and answers there", () => {
    const out = join(root, "setup"), run = (...a: string[]) => spawnSync(process.execPath, a, { encoding: "utf8", env: { PATH: process.env.PATH! } });
    expect(run("--import", "tsx", "infra/azure/setup/build.ts", out)).toMatchObject({ status: 0 });
    // The one compiled module lies beside it in the image.
    symlinkSync(resolve("node_modules"), join(out, "node_modules"));
    const [, program] = /args: \['([a-z-]+\.mjs)'\]/.exec(readFileSync("infra/azure/services/backup-job.bicep", "utf8"))!;
    expect(run(join(out, program!))).toMatchObject({ status: 2, stderr: expect.stringContaining("The drill does not start here") as string });
  }, 60_000);

  it("the job reads the backups and writes its records, and has nothing else: no key, no share, no other right", () => {
    const t = readFileSync("infra/azure/services/backup.bicep", "utf8"), job = readFileSync("infra/azure/services/backup-job.bicep", "utf8");
    const rights = [...t.matchAll(/scope: ([\w:]+)\n\s+properties: \{\n\s+principalId: (\w+)\.[\s\S]*?role\.(\w+)\)/g)].map((m) => [m[2], m[3], m[1]!.split("::").at(-1)]);
    expect(rights).toEqual([["server", "writeBlobs", "backups"], ["server", "readBlobs", "drills"], ["driller", "readBlobs", "backups"], ["driller", "writeBlobs", "drills"], ["driller", "pullImages", "registry"]]);
    expect(job).not.toMatch(/secret(?:s|Ref):|volume(?:s|Mounts):|KeyVault/i);
    expect(job.match(/name: 'AZURE_\w+'/g)).toEqual(Object.keys(BACKUP).map((k) => `name: '${k}'`));
    expect(t.match(/immutabilityPeriodSinceCreationInDays: keepDays, allowProtectedAppendWrites: false/g)).toHaveLength(2);
    expect(t).toMatch(/param keepDays int = 14\n/);
    // Your data says how long what was erased is still in one: no setting makes that longer.
    const n = (x: string, re: RegExp) => Number(re.exec(x)?.[1]), gone = n(t, /^var goneAfterDays = (\d+)$/m), back = n(readFileSync("infra/azure/foundation.bicep", "utf8"), /\n\s+deleteRetentionPolicy: \{ enabled: true, days: (\d+) \}/);
    expect(t).not.toMatch(/param goneAfterDays/);
    expect(n(t, /@maxValue\((\d+)\)\nparam keepDays/)).toBeLessThan(gone);
    expect(gone + back).toBeLessThanOrEqual(BACKED_UP_DAYS);
    // What it fetches has room: half a processor comes with 2 GiB of disk.
    expect([/cpu: json\('([\d.]+)'\)/.exec(job)![1], MOST.bytes <= 1024 ** 3]).toEqual(["0.5", true]);
  });
});
