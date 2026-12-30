// The weekly drill of the backup (./backup.ts): a job of its own beside the server (infra/azure/services/backup-job.bicep), started by
// Azure's clock. It fetches the newest backup into an empty folder of its own container, looks whether everything is there and is
// what it was, writes down what came of it and in how many seconds, and is gone, the folder with it.
//   node backup-drill.mjs     0 when the backup passed, 1 when it did not or nothing could be written down, 2 when a setting is wrong
//
// It may read the backups and write its own records, and nothing else: it has no share, no key of the vault and no bank, so what is
// encrypted in the backup stays so for it. It starts no server and puts nothing back anywhere.
//
//   each file       there, of the size and with the SHA-256 of the manifest
//   each database   SQLite's own integrity check, and made by this server
//   the whole       a file for each company on the host's own list
//   each log        every row's hash follows from the one before, and the last is the one the manifest names
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { createWriteStream, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { tenantTag } from "../../../src/audit/ledgerTenant.js";
import { GENESIS, verifyAuditRowsFrom, type AuditRowStored } from "../../../src/audit/log.js";
import { logEvent } from "../../src/log.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";
import { CLOUD_FILE, companyFile, HOST_FILE, LEDGERS } from "../snapshot.js";
import { DrillRecord, recordName, type Why } from "./backupRecord.js";
import { Manifest, MANIFEST, MAX_MANIFEST, MOST, SET, shaOf, type Most } from "./backupSet.js";
import { readBackupSettings } from "./backupSettings.js";
import { backupStore, type BackupStore } from "./backupStore.js";
import type { Fetch } from "./fraudLabRecord.js";

/** One is made each night: the newest is older than this only when several were not. */
const TOO_OLD_MS = 3 * 86_400_000;
/** "PURS", which this host writes in each file it makes (../ledgerFile.ts). */
const APPLICATION_ID = 0x50555253, ROWS = 1_000;

/** The backup is not what it should be; anything else that is thrown says nothing about it. */
class NotGood extends Error { constructor(readonly why: Why, readonly file: string | null = null) { super(why); } }

export interface DrillOptions { sets: BackupStore; drills: BackupStore; now?: () => Date; /** Where its folder is made. */ under?: string; most?: Most }

/** The newest set with a manifest. */
async function newestSet(sets: BackupStore): Promise<{ manifest: Manifest | null; set: string; unfinished: number } | { set: null; unfinished: number }> {
  const all = (await sets.top()).map((n) => n.replace(/\/$/, "")).filter((n) => SET.test(n)).sort().reverse();
  let unfinished = 0;
  for (const set of all) {
    const text = await sets.text(`${set}/${MANIFEST}`, MAX_MANIFEST);
    if (text === null) { unfinished++; continue; }
    // One that is cut or is another's is no reason to be content with the night before.
    let manifest: Manifest | null = null;
    try { manifest = Manifest.parse(JSON.parse(text)); } catch { /* null says it */ }
    return { manifest: manifest?.set === set ? manifest : null, set, unfinished };
  }
  return { set: null, unfinished };
}

/** One file into the folder, held against its line in the manifest as it comes in. */
async function fetched(sets: BackupStore, set: string, f: Manifest["files"][number], to: string): Promise<void> {
  const r = await sets.get(`${set}/${f.name}`);
  if (!r) throw new NotGood("file_missing", f.name);
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  const sha = createHash("sha256");
  let n = 0;
  await pipeline((r.body ?? []) as AsyncIterable<Uint8Array>, async function* (parts: AsyncIterable<Uint8Array>) {
    for await (const part of parts) {
      n += part.byteLength;
      if (n > f.bytes) throw new NotGood("file_changed", f.name);
      sha.update(part);
      yield part;
    }
  }, createWriteStream(to, { flags: "wx", mode: 0o600 }));
  if (n !== f.bytes || sha.digest("hex") !== f.sha256) throw new NotGood("file_changed", f.name);
}

const has = (db: Database.Database, table: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;

/** Goes through one log from its first row; answers its end. */
function endOf(rowsAfter: (seq: number) => AuditRowStored[], tenant: string | null, file: string): { seq: number; hash: string } {
  let end = { seq: 0, hash: GENESIS };
  for (let rows = rowsAfter(0); rows.length; rows = rowsAfter(end.seq)) {
    let check: ReturnType<typeof verifyAuditRowsFrom>;
    // A row whose words are no JSON any more cannot even be hashed.
    try { check = verifyAuditRowsFrom(rows, { seq: end.seq, head: end.hash, tenant }); } catch { throw new NotGood("log_broken", file); }
    if (!check.ok) throw new NotGood("log_broken", file);
    end = { seq: check.rows, hash: check.head };
  }
  return end;
}

/** The databases of the set, each opened for reading alone. */
function checked(folder: string, m: Manifest): void {
  const open = (name: string): Database.Database => {
    let db: Database.Database | null = null;
    try {
      db = new Database(join(folder, name), { readonly: true, fileMustExist: true });
      if (db.pragma("integrity_check(1)", { simple: true }) !== "ok" || db.pragma("application_id", { simple: true }) !== APPLICATION_ID) throw new Error("it is damaged, or not this server's");
      return db;
    } catch { db?.close(); throw new NotGood("database_damaged", name); }
  };
  const within = <T>(name: string, read: (db: Database.Database) => T): T => { const db = open(name); try { return read(db); } finally { db.close(); } };
  const databases = m.files.map((f) => f.name).filter((n) => n.startsWith(`${LEDGERS}/`)), logs = new Map(m.logs.map((l) => [`${l.file} ${l.company}`, l]));
  const same = (file: string, company: string, end: { seq: number; hash: string }): void => {
    const said = logs.get(`${file} ${company}`);
    if (said?.seq !== end.seq || said.hash !== end.hash) throw new NotGood("log_end_differs", file);
    logs.delete(`${file} ${company}`);
  };

  for (const name of [HOST_FILE, CLOUD_FILE]) if (!databases.includes(name)) throw new NotGood("file_not_named", name);
  const companies = within(HOST_FILE, (db) => db.prepare("SELECT name FROM files WHERE name <> 'cloud' ORDER BY name").pluck().all() as string[]);
  for (const id of companies) if (!databases.includes(companyFile(id))) throw new NotGood("file_not_named", companyFile(id));
  for (const id of companies) {
    within(companyFile(id), (db) => { same(companyFile(id), id, has(db, "audit_log") ? endOf((seq) => db.prepare("SELECT * FROM audit_log WHERE seq > ? ORDER BY seq LIMIT ?").all(seq, ROWS) as AuditRowStored[], tenantTag(id), companyFile(id)) : { seq: 0, hash: GENESIS }); });
  }
  within(CLOUD_FILE, (db) => {
    if (!has(db, "audit_rows")) return;
    for (const id of db.prepare("SELECT DISTINCT tenant_id FROM audit_rows ORDER BY tenant_id").pluck().all() as string[]) {
      // Books that were restored under a new id name the old one, so whose rows they are is not asked (../../src/restore.ts verifyChains).
      same(CLOUD_FILE, id, endOf((seq) => db.prepare("SELECT seq, ts, actor, event, subject, payload_json, prev_hash, row_hash FROM audit_rows WHERE tenant_id = ? AND seq > ? ORDER BY seq LIMIT ?").all(id, seq, ROWS) as AuditRowStored[], null, CLOUD_FILE));
    }
  });
  // A log the manifest names and that is not there.
  const [left] = logs.values();
  if (left) throw new NotGood("log_end_differs", left.file);
}

/** One drill, and its record is written. Throws only when nothing could be written down. */
export async function drill(o: DrillOptions): Promise<DrillRecord> {
  const now = o.now ?? (() => new Date()), at = now(), begun = performance.now(), most = o.most ?? MOST, under = o.under ?? tmpdir();
  // The image has no such folder of its own.
  mkdirSync(under, { recursive: true });
  const folder = mkdtempSync(join(under, "purser-drill-"));
  let set: string | null = null, taken_at: string | null = null, files = 0, bytes = 0, unfinished = 0, why: Why | null = null, file: string | null = null;
  try {
    const newest = await newestSet(o.sets);
    ({ set, unfinished } = newest);
    if (newest.set === null) throw new NotGood("no_set");
    const m = newest.manifest;
    if (!m) throw new NotGood("manifest_unreadable", MANIFEST);
    taken_at = m.taken_at;
    if (m.byte_count > most.bytes || m.file_count > most.files) throw new NotGood("too_large");
    for (const f of m.files) { await fetched(o.sets, newest.set, f, join(folder, f.name)); files++; bytes += f.bytes; }
    checked(folder, m);
    // Last, so that a person who needs it knows that the old one is good.
    if (at.getTime() - Date.parse(m.taken_at) > TOO_OLD_MS) throw new NotGood("too_old");
  } catch (e) {
    if (e instanceof NotGood) ({ why, file } = e);
    else { why = "not_finished"; logEvent("error", "backup_drill_broke_off", { error: e }); }
  } finally { rmSync(folder, { recursive: true, force: true }); }
  const record = DrillRecord.parse({ v: 1, at: at.toISOString(), set, taken_at, files, bytes, seconds: Math.round((performance.now() - begun) / 100) / 10, passed: why === null, why, file, unfinished } satisfies DrillRecord);
  const text = Buffer.from(JSON.stringify(record));
  await o.drills.put(recordName(record.at), text, await shaOf(text));
  return record;
}

export async function backupDrillJob(env: Record<string, string | undefined>, o: { token?: TokenSource; fetch?: Fetch; now?: () => Date; under?: string; againMs?: number; say?: (s: string) => void } = {}): Promise<0 | 1 | 2> {
  const say = o.say ?? ((s: string) => { process.stderr.write(s); });
  try {
    const s = readBackupSettings(env);
    if (!s) throw new SettingsRefusedHere(["AZURE_BACKUP_SETS, AZURE_BACKUP_DRILLS and AZURE_BACKUP_IDENTITY are not set"]);
    const more = { token: o.token ?? managedIdentity({ resource: "https://storage.azure.com/", clientId: s.identity, env }), ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.againMs === undefined ? {} : { againMs: o.againMs }) };
    const r = await drill({ sets: backupStore({ url: s.sets, ...more }), drills: backupStore({ url: s.drills, ...more }), ...(o.now ? { now: o.now } : {}), ...(o.under ? { under: o.under } : {}) });
    logEvent(r.passed ? "info" : "error", "backup_drill", { ...r });
    return r.passed ? 0 : 1;
  } catch (e) {
    if (e instanceof SettingsRefusedHere) { say(`The drill does not start here:\n${e.problems.map((p) => `  - ${p}\n`).join("")}`); return 2; }
    logEvent("error", "backup_drill_not_recorded", { error: e });
    return 1;
  }
}

// Under the name infra/azure/setup/build.ts gives it, and only then: a test that loads this file starts nothing.
if (process.argv[1]?.endsWith("backup-drill.mjs")) process.exit(await backupDrillJob(process.env));
