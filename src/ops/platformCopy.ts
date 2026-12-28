// The owner's own copy of Purser Cloud (24 Dec 2026; docs/ops/backup-and-restore.md, "Your own copy"): the database (D1)
// and every company's engine, from the exports the platform itself gives, sealed to the owner's key in a folder the owner
// chooses. No route of Purser's own is involved: wrangler and Cloudflare's cf run on the owner's machine, signed in as the
// owner. Each part is checked (integrity, rows, hash chains, whose engine it is), sealed with X-Wing and signed by the
// owner (./offsiteBackup.ts), and read back. A signed, sealed list says what the copy holds and what it lacks: a part
// that could not be taken is named there, and a copy with one is said to be incomplete, never passed over.
//
// Each engine is sealed to a key of that company alone (./copyKeys.ts): destroy that key (npm run copy:forget) and its
// engine opens in no copy any more. The database is one file for every company, sealed to the owner's key.
//
// What it does not do: put anything back. checkCopy opens every part in memory with the owner's key, counts it again and
// compares; it writes nothing to disk. So the words are "read back and checked", not "restored".
//
// The exports are readable while this runs: they stand in a private temporary folder, and each is deleted as soon as it
// is sealed, also after a failure. A run that was killed can leave that folder; the next one refuses until it is gone.
//
// Not run live: the calls of the platform below are written from Cloudflare's documentation and the source of cf 1.4.0,
// and tested against a stand-in (test/platform-copy.test.ts).

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { PublicKeys } from "../crypto/pqChannelAuth.js";
import type { RecipientPublic, RecipientSecret } from "../crypto/pqenc/envelope.js";
import { type CopyKeys, sealedTo } from "./copyKeys.js";
import { BackupRefused, checkSql, compareFacts, docSource, engineCopyName, engineSource, factsOf, fetchBackup, loadSql, makeBackup, openBackup, PIECES_TABLE, pushBackup, type BackupKind, type BackupSigner, type Destination, type Manifest } from "./offsiteBackup.js";

/** The databases a copy is taken of: each with the Worker whose engines go with it and its settings file. */
export const PLATFORMS: Readonly<Record<string, { worker: string; config: string }>> = {
  "purser-cloud": { worker: "purser-cloud", config: "cloud/wrangler.jsonc" },
  "purser-try": { worker: "purser-try", config: "cloud/wrangler.try.jsonc" },
};
const ENGINE_CLASS = "CompanyEngine";
/** The version of Cloudflare's cf whose export was read (its answer, its files, its limits): another one is refused. */
export const CF_VERSION = "1.4.0";
/** Cloudflare starts at most ten exports of engines in a minute for an account. */
export const EXPORT_PAUSE_MS = 6_500;
const BUSY_PAUSE_MS = 60_000, BUSY_TRIES = 3;
const TEMP_PREFIX = "purser-copy-";
const COMPANY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export type Tool = (tool: "wrangler" | "cf", args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

/** A package's own program file, run with this Node and no shell: the same on Windows, where .bin holds .cmd files. */
export function entryOf(dir: string, bin: string, version?: string): string {
  let pkg: { version: string; bin: string | Record<string, string> };
  try { pkg = z.object({ version: z.string(), bin: z.union([z.string(), z.record(z.string(), z.string())]) }).parse(JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))); } catch { throw new BackupRefused(`${bin} is not installed at ${dir}`); }
  if (version && pkg.version !== version) throw new BackupRefused(`${bin} at ${dir} is version ${pkg.version}; this command was written for ${version}: install that one`);
  const file = typeof pkg.bin === "string" ? pkg.bin : pkg.bin[bin];
  if (!file) throw new BackupRefused(`${bin} at ${dir} names no program`);
  return resolve(dir, file);
}

/** wrangler and cf on this machine (each signed in by itself). The owner's signing key is not handed to either. */
export function liveTool(root: string, cfDir: string): Tool {
  const wrangler = entryOf(resolve(root, "worker/node_modules/wrangler"), "wrangler"), cf = entryOf(resolve(cfDir), "cf", CF_VERSION);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("PURSER_")));
  return (tool, args) => new Promise((ok) => {
    execFile(process.execPath, [tool === "cf" ? cf : wrangler, ...args], { cwd: root, env, maxBuffer: 16 << 20, windowsHide: true },
      (e, stdout, stderr) => ok({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) }));
  });
}

const CopyList = z.strictObject({
  format: z.literal("purser-platform-copy/v1"),
  database: z.string(), worker: z.string(), taken_at: z.string().datetime(),
  /** Every part: its kind and source, the name it is kept under, and the sealed file's SHA-256. */
  parts: z.array(z.strictObject({ kind: z.enum(["d1", "engine"]), source: z.string(), name: z.string(), data_sha256: z.string().regex(/^[0-9a-f]{64}$/), rows: z.number().int().min(0) })),
  /** What is not in the copy, each with the reason. Empty: everything asked for is there. */
  missing: z.array(z.strictObject({ what: z.string(), why: z.string() })),
  /** Companies on record that never had an engine: nothing is missing of them. */
  without_engine: z.number().int().min(0),
});
export type CopyList = z.infer<typeof CopyList>;

const last = (s: string) => s.trim().split("\n").slice(-2).join(" ").slice(0, 300);
const rowsIn = (m: Manifest) => Object.values(m.tables).reduce((a, b) => a + b, 0);

/** The export of a database: SQL text, which wrangler writes to `file`. */
async function exportDatabase(tool: Tool, database: string, file: string): Promise<Uint8Array> {
  const r = await tool("wrangler", ["d1", "export", database, "--remote", "--skip-confirmation", "--output", file, "-c", PLATFORMS[database]!.config]);
  if (r.code !== 0) throw new BackupRefused(`the export of the database failed (exit ${r.code}): ${last(r.stderr)}`);
  if (!existsSync(file)) throw new BackupRefused("the export of the database wrote no file");
  return new Uint8Array(readFileSync(file));
}

/** What cf prints when an export is done. incomplete: the platform could not say that every row is in it (the exit is 0 all the same). */
const Exported = z.object({ incomplete: z.boolean() }).passthrough();

/** One engine's SQLite file, or null when the platform holds no data for that name. */
async function exportEngine(tool: Tool, worker: string, tenantId: string, jurisdiction: "eu" | "none", file: string, wait: (ms: number) => Promise<void>): Promise<Uint8Array | null> {
  for (let n = 1; ; n++) {
    const r = await tool("cf", ["durable-objects", "export", "--worker", worker, "--class", ENGINE_CLASS, "--name", tenantId, "--jurisdiction", jurisdiction, "--output", file]);
    if (r.code !== 0) {
      const said = `${r.stderr}\n${r.stdout}`;
      if (/has no stored data/i.test(said)) return null;
      if (n < BUSY_TRIES && /\b429\b|too many/i.test(said)) { await wait(BUSY_PAUSE_MS); continue; }
      throw new BackupRefused(`its export failed (exit ${r.code}): ${last(r.stderr)}`);
    }
    const at = r.stdout.indexOf("{");
    let done: z.infer<typeof Exported>;
    try { done = Exported.parse(JSON.parse(r.stdout.slice(at < 0 ? 0 : at))); } catch { throw new BackupRefused("its export did not say whether it is complete: refused"); }
    if (done.incomplete) throw new BackupRefused("the platform marked its export incomplete: refused");
    if (!existsSync(file)) throw new BackupRefused("its export wrote no file");
    return new Uint8Array(readFileSync(file));
  }
}

interface Company { id: string; jurisdiction: "eu" | "none"; engine: boolean; seq: number; hash: string | null }

/** The companies on record in the export, and where each one's engine is (cloud/src/engine/placement.ts). */
function companiesOf(sql: Uint8Array): Company[] {
  const db = loadSql(new TextDecoder().decode(sql));
  try {
    const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    if (!has("tenants")) throw new BackupRefused("not a Purser Cloud database: no tenants table");
    const ids = (t: string, where = "") => (has(t) ? (db.prepare(`SELECT tenant_id AS id FROM ${t} ${where}`).all() as { id: string }[]).map((r) => r.id) : []);
    const eu = new Set(ids("engine_placements", "WHERE jurisdiction = 'eu'")), known = new Set([...ids("engine_companies"), ...ids("engine_key_prints")]);
    const all = new Set([...(db.prepare("SELECT id FROM tenants").all() as { id: string }[]).map((r) => r.id), ...known]);
    const head = db.prepare("SELECT seq, row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1");
    return [...all].sort().map((id) => {
      if (!COMPANY.test(id)) throw new BackupRefused("a company's id in the database is not one: refused");
      const h = head.get(id) as { seq: number; row_hash: string } | undefined;
      return { id, jurisdiction: eu.has(id) ? "eu" as const : "none" as const, engine: known.has(id), seq: h?.seq ?? 0, hash: h?.row_hash ?? null };
    });
  } finally { db.close(); }
}

/** The R2 buckets a settings file binds (its comments left out). Today none: documents are in the database. */
export const bucketsIn = (jsonc: string): string[] => [...jsonc.replace(/^\s*\/\/.*$/gm, "").matchAll(/"bucket_name"\s*:\s*"([^"]+)"/g)].map((m) => m[1]!);

export interface TakeOptions {
  database: string; root: string; dest: Destination; recipient: RecipientPublic; signer: BackupSigner; tool: Tool; companyKeys: CopyKeys;
  now?: () => Date; wait?: (ms: number) => Promise<void>; tempRoot?: string; say?: (line: string) => void;
}

/** Folders of readable exports that a killed run left behind. */
export const leftBehind = (tempRoot: string): string[] => readdirSync(tempRoot).filter((f) => f.startsWith(TEMP_PREFIX)).map((f) => join(tempRoot, f));

/** Takes the copy. Throws when nothing useful was made; a part that is missing is in the list it returns. */
export async function takeCopy(o: TakeOptions): Promise<{ list: CopyList; name: string }> {
  const platform = PLATFORMS[o.database];
  if (!platform) throw new BackupRefused(`--database is one of ${Object.keys(PLATFORMS).join(", ")}`);
  const now = o.now ?? (() => new Date()), wait = o.wait ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))), say = o.say ?? (() => undefined);
  const tempRoot = o.tempRoot ?? tmpdir(), old = leftBehind(tempRoot);
  if (old.length) throw new BackupRefused(`an earlier run was stopped and left readable files, or another one is running now. When none is running, delete ${old.join(" and ")} and start again`);
  const dir = mkdtempSync(join(tempRoot, TEMP_PREFIX));
  // Taken down on the way out, whatever happened, also when a person stops it with Ctrl C.
  const clean = () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const stopped = () => { clean(); process.exit(130); };
  process.once("SIGINT", stopped); process.once("SIGTERM", stopped);
  const list: CopyList = { format: "purser-platform-copy/v1", database: o.database, worker: platform.worker, taken_at: now().toISOString(), parts: [], missing: [], without_engine: 0 };
  const keep = async (kind: "d1" | "engine", source: string, plaintext: Uint8Array) => {
    const { backup, manifest } = await makeBackup(kind, source, plaintext, kind === "engine" ? o.companyKeys.sealTo(source) : o.recipient, o.signer, now());
    await pushBackup(o.dest, backup);
    list.parts.push({ kind, source, name: backup.name, data_sha256: backup.index.data_sha256, rows: rowsIn(manifest) });
    return manifest;
  };
  try {
    const sqlFile = join(dir, "database.sql");
    const sql = await exportDatabase(o.tool, o.database, sqlFile);
    rmSync(sqlFile, { force: true, maxRetries: 10, retryDelay: 200 });
    const companies = companiesOf(sql);
    const d1 = await keep("d1", o.database, sql);
    say(`database ${o.database}: ${rowsIn(d1)} rows, read back and checked`);
    // The database first, then the engines: an engine is then at least as new as what the database says of it.
    let started = 0;
    for (const c of companies) {
      const file = join(dir, "engine.sqlite");
      try {
        if (started++) await wait(EXPORT_PAUSE_MS);
        const bytes = await exportEngine(o.tool, platform.worker, c.id, c.jurisdiction, file, wait);
        if (!bytes) {
          if (c.engine) list.missing.push({ what: `the engine of ${c.id}`, why: "the platform holds no data under its name, and the database says it had an engine" }); else list.without_engine++;
          continue;
        }
        const m = await keep("engine", engineSource(platform.worker, c.id), bytes);
        const rows = (m.chains as { audit_log: { rows: number } }).audit_log.rows;
        if (rows < c.seq) list.missing.push({ what: `the newest records of ${c.id}`, why: `its engine's export has ${rows} audit rows and the database ${c.seq}: take the copy again` });
        say(`engine of ${c.id}: ${rowsIn(m)} rows, read back and checked`);
      } catch (e) {
        if (!(e instanceof BackupRefused)) throw e;
        list.missing.push({ what: `the engine of ${c.id}`, why: e.message });
      } finally {
        for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    }
    for (const b of bucketsIn(readFileSync(resolve(o.root, platform.config), "utf8"))) list.missing.push({ what: `the files in the bucket ${b}`, why: "this command does not copy a bucket yet" });
    const { backup } = await makeBackup("copy-list", o.database, new TextEncoder().encode(JSON.stringify(list)), o.recipient, o.signer, now());
    await pushBackup(o.dest, backup);
    return { list, name: backup.name };
  } finally {
    process.removeListener("SIGINT", stopped); process.removeListener("SIGTERM", stopped);
    try { clean(); } catch { say(`READABLE FILES ARE STILL AT ${dir}: delete that folder now`); }
  }
}

export interface CheckOptions { dest: Destination; secret: RecipientSecret; signer: PublicKeys; companyKeys: CopyKeys; name?: string; say?: (line: string) => void }

/** Opens every part of a copy with the owner's key, in memory, and compares it with what was sealed. Throws at the first that is not. */
export async function checkCopy(o: CheckOptions): Promise<{ list: CopyList; name: string; forgotten: number }> {
  const lists = (await o.dest.list()).filter((f) => /^copy-list-.*\.index\.json$/.test(f)).map((f) => f.slice(0, -".index.json".length));
  // The newest by the time in its name: the names of two databases' lists differ before it.
  const when = (n: string) => /(\d{4}-\d{2}-\d{2}t[\d-]+z)$/.exec(n)?.[1] ?? "";
  const name = o.name ?? lists.sort((a, b) => (when(a) < when(b) ? -1 : 1)).at(-1);
  if (!name) throw new BackupRefused(`no copy at ${o.dest.describe}`);
  const database = Object.keys(PLATFORMS).find((d) => name.startsWith(`copy-list-${d}-`));
  if (!database) throw new BackupRefused(`${name} is not the name of a copy's list`);
  const part = async (kind: BackupKind, source: string, n: string, secret = o.secret, files?: Awaited<ReturnType<typeof fetchBackup>>) => {
    const got = openBackup(files ?? await fetchBackup(o.dest, n), secret, { kind, source, signer: o.signer });
    const diff = compareFacts(got.manifest, await factsOf(kind, source, got.plaintext));
    if (diff) throw new BackupRefused(`${n} is not what was sealed: ${diff}`);
    return got;
  };
  let list: CopyList;
  const opened = await part("copy-list", database, name);
  try { list = CopyList.parse(JSON.parse(new TextDecoder().decode(opened.plaintext))); } catch { throw new BackupRefused("the copy's list opened but is not one"); }
  if (list.database !== database) throw new BackupRefused("the copy's list is of another database");
  let forgotten = 0;
  if (!list.parts.some((p) => p.kind === "d1")) throw new BackupRefused("the copy's list names no database");
  for (const p of list.parts) {
    let got: Awaited<ReturnType<typeof part>>;
    const id = p.source.slice(p.source.indexOf(".") + 1);
    try {
      const key = p.kind === "engine" ? o.companyKeys.open(p.source, o.secret, o.signer) : null, files = await fetchBackup(o.dest, p.name);
      // From a copy made before 25 December 2026: sealed to the owner's key, whatever became of the company's own.
      const older = sealedTo(files.index) === o.secret.kid;
      if (key && "destroyed" in key && !older) { forgotten++; o.say?.(`engine of ${id}: does not open any more; its key was destroyed on ${key.destroyed.destroyed_at.slice(0, 10)}`); continue; }
      got = await part(p.kind, p.source, p.name, key && !older && "secret" in key ? key.secret : o.secret, files);
      if (key && "destroyed" in key) o.say?.(`engine of ${id}: still opens with your own key, and the company was erased: this copy is from before companies had keys of their own; delete it`);
    } catch (e) { if (e instanceof BackupRefused) throw new BackupRefused(`${p.kind === "d1" ? "the database" : `the engine of ${p.source.slice(p.source.indexOf(".") + 1)}`}: ${e.message}`); throw e; }
    if (got.index.data_sha256 !== p.data_sha256 || rowsIn(got.manifest) !== p.rows) throw new BackupRefused(`${p.name} is not the one this copy was made with`);
    o.say?.(`${p.kind === "d1" ? `database ${p.source}` : `engine of ${p.source.slice(p.source.indexOf(".") + 1)}`}: opened, ${p.rows} rows, the same as when it was sealed`);
  }
  return { list, name, forgotten };
}

export interface NightlyOptions { dest: Destination; secret: RecipientSecret; signer: PublicKeys; database: string; now?: Date }
/** An engine as its newest nightly copy holds it, in memory: checked, with its documents. Close `db` after use. */
export interface NightlyEngine { name: string; taken_at: string; age_hours: number; rows: number; pieces: number; db: ReturnType<typeof loadSql> }

/**
 * The newest copy one company's engine made of itself (cloud/src/engine/nightlyCopy.ts), opened with the owner's key and
 * held to what was sealed, as checkCopy does; then the documents it names, each opened and counted the same way and put
 * beside it. In memory: nothing is written to disk. Throws at the first thing that is not as it was, a missing document included.
 */
export async function openNightly(o: NightlyOptions, company: string): Promise<NightlyEngine> {
  const platform = PLATFORMS[o.database];
  if (!platform) throw new BackupRefused(`--database is one of ${Object.keys(PLATFORMS).join(", ")}`);
  if (!COMPANY.test(company)) throw new BackupRefused("not a company's id");
  const source = engineSource(platform.worker, company), names = (await o.dest.list()).filter((f) => f.endsWith(".index.json")).map((f) => f.slice(0, -".index.json".length)).sort();
  const newest = async (kind: "engine" | "engine-doc", of: string) => {
    const name = names.filter((n) => n.startsWith(engineCopyName(of, kind))).at(-1);
    if (!name) return null;
    const got = openBackup(await fetchBackup(o.dest, name), o.secret, { kind, source: of, signer: o.signer }), diff = compareFacts(got.manifest, await factsOf(kind, of, got.plaintext));
    if (diff) throw new BackupRefused(`${name} is not what was sealed: ${diff}`);
    return { name, ...got };
  };
  const ledger = await newest("engine", source);
  if (!ledger) throw new BackupRefused(`no nightly copy of ${company} at ${o.dest.describe}`);
  const db = loadSql(new TextDecoder().decode(ledger.plaintext), ":memory:", { ownNames: true });
  try {
    const pieces = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(PIECES_TABLE) ? (db.prepare(`SELECT name FROM ${PIECES_TABLE} ORDER BY name`).all() as { name: string }[]).map((r) => r.name) : null;
    if (!pieces) throw new BackupRefused(`${ledger.name} does not say which documents belong to it`);
    for (const p of pieces) {
      const doc = await newest("engine-doc", docSource(source, p));
      if (!doc) throw new BackupRefused(`a document of ${company} is not in the copies (${p.slice(0, 14)}...)`);
      const [table, ...rows] = checkSql(new TextDecoder().decode(doc.plaintext));
      if (!table || !/^CREATE TABLE (IF NOT EXISTS )?do_(doc_chunks|sealed_docs) /.test(table) || rows.length !== 1 || !/^INSERT INTO "do_(doc_chunks|sealed_docs)" VALUES\(/.test(rows[0]!)) throw new BackupRefused(`${doc.name} is not a document's piece`);
      db.prepare(table.replace(/^CREATE TABLE (IF NOT EXISTS )?/, "CREATE TABLE IF NOT EXISTS ")).run();
      db.prepare(rows[0]!).run();
    }
    db.prepare(`DROP TABLE ${PIECES_TABLE}`).run();
    return { name: ledger.name, taken_at: ledger.manifest.created_at, age_hours: Math.round(((o.now ?? new Date()).getTime() - Date.parse(ledger.manifest.created_at)) / 360_000) / 10, rows: rowsIn(ledger.manifest), pieces: pieces.length, db };
  } catch (e) { db.close(); throw e; }
}

/** For a person: the copy in one or two sentences. */
export function inWords(r: { list: CopyList; name: string }, did: string): string[] {
  const { list } = r, engines = list.parts.filter((p) => p.kind === "engine").length;
  return [
    `${r.name}: ${did}, of ${list.taken_at}. The database ${list.database} and ${engines} ${engines === 1 ? "engine" : "engines"}; ${list.without_engine} ${list.without_engine === 1 ? "company has" : "companies have"} never had one.`,
    ...(list.missing.length ? [`NOT COMPLETE. Missing: ${list.missing.map((m) => `${m.what} (${m.why})`).join("; ")}`] : ["Complete: nothing that was asked for is missing."]),
  ];
}
