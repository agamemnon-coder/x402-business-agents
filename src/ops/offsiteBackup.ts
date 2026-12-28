// Off-site backups, sealed (5 Dec; controls B2 and B3): the runner's ledger and Purser Cloud's D1 database, each copied
// to a second location the owner chooses, sealed with X-Wing (ML-KEM-768 + X25519, src/crypto/pqenc/) to the owner's
// recipient key, so neither the machine that makes the backup nor the place that keeps it can read it. Only the owner's
// secret key opens one, and a restore drill (./backupDrill.ts) opens it into a scratch database and checks it.
//
// A backup is three files under one name at the destination:
//   <name>.data.pqenc       the database (the ledger's SQLite bytes, or D1's SQL export), sealed
//   <name>.manifest.pqenc   its facts, sealed: row counts per table, each hash chain's length and head, the plaintext's SHA-256
//   <name>.index.json       plain: the format, kind, time, the two sealed files' SHA-256 and the recipient's key id (no counts)
// The facts are sealed too: how many invoices or payments a company has is its business, and the index alone, which a
// destination can read, gives nothing away but sizes. A restore refuses a file whose hash is not the index's, an
// envelope for another purpose or tenant, a plaintext whose SHA-256 is not the manifest's, and a database whose rows or
// chains are not what the manifest says.
//
// Destinations: a directory (a second disk, a mounted remote) outside any git working tree, or an https base URL that
// takes PUT and GET (an S3-compatible bucket's presigned prefix, WebDAV, an R2 bucket of another account through a
// Worker), with an optional bearer token. Its URL and token are the owner's secrets (PURSER_BACKUP_DEST,
// PURSER_BACKUP_DEST_TOKEN), never in the repository. With no destination set a backup is refused: it never silently
// stays only where the original is. Everything pushed is read back and its hash compared before the push counts.

import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { verifyChains } from "../../cloud/src/restore.js";
import { verifyErasables } from "../audit/erasable.js";
import { signerFromSeed, type PublicKeys } from "../crypto/pqChannelAuth.js";
import { verifyAuditChain } from "../audit/log.js";
import type { RecipientPublic, RecipientSecret } from "../crypto/pqenc/envelope.js";
import { archivePolicyFrom, openArchive, type ArchivePolicy } from "../crypto/pqenc/archive.js";
import type { SuiteOptions } from "../crypto/pqenc/suites.js";
import { LEDGER_SEALED } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";
import { BackupRefused, D1Chains, filesOf, Index, Manifest, PURPOSE, sealBackup, tenantOf, verifyIndex, type BackupKind, type BackupSigner, type Facts, type SealedBackup } from "./copyFormat.js";
import { gitTreeOf } from "../cli/sealedFiles.js";

// What a copy is made of (the index, the manifest, the seal and the signature) is ./copyFormat.ts, shared with the engine.
export { BACKUP_FORMAT, BackupRefused, docSource, engineCopyName, engineSource, Index, Manifest, PIECES_TABLE } from "./copyFormat.js";
export type { BackupKind, BackupSigner, Facts, SealedBackup } from "./copyFormat.js";

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const CONTENT: Record<BackupKind, string> = { "runner-ledger": "application/vnd.sqlite3", d1: "application/sql", engine: "application/vnd.sqlite3", "engine-doc": "application/sql", "copy-list": "application/json", repository: "application/x-git-bundle" };

const isImage = (b: Uint8Array) => Buffer.from(b.subarray(0, 16)).toString("latin1") === "SQLite format 3\0";
/** A SQLite image in memory; a WAL-mode image is opened as rollback (bytes 18 and 19), as ledger-backup does. */
function openImage(bytes: Uint8Array): Database.Database {
  const copy = Buffer.from(bytes);
  if (copy.length >= 100 && copy.subarray(0, 16).toString("latin1") === "SQLite format 3\0" && copy[18] === 2 && copy[19] === 2) copy[18] = copy[19] = 1;
  try { return new Database(copy); } catch (e) { throw new BackupRefused(`not a SQLite database: ${(e as Error).message}`); }
}

function integrity(db: Database.Database): void {
  const rows = db.pragma("integrity_check") as { integrity_check: string }[];
  if (rows.length !== 1 || rows[0]!.integrity_check !== "ok") throw new BackupRefused(`the database fails its integrity check: ${rows.map((r) => r.integrity_check).slice(0, 3).join("; ")}`);
}

function counts(db: Database.Database): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all() as { name: string }[]) {
    out[name] = (db.prepare(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`).get() as { n: number }).n;
  }
  return out;
}

/**
 * The runner's ledger: integrity, every table's rows, the audit chain whole from its genesis, the sealed texts beside it.
 * `sealedKeys`: an engine keeps the keys of those texts encrypted (src/db/ledgerSeal.ts), and no key for that is here: such
 * a text is held against the hash the chain carries and counted as sealed, not opened. Any other fault still refuses.
 */
export function ledgerFacts(db: Database.Database, sealedKeys = false): Facts {
  integrity(db);
  const chain = verifyAuditChain(db as unknown as DB);
  if (!chain.ok) throw new BackupRefused(`the audit chain breaks at row ${chain.seq}: ${chain.reason}`);
  const er = verifyErasables(db as unknown as DB);
  const keyOf = db.prepare("SELECT k.key FROM audit_blobs b JOIN audit_blob_keys k ON k.key_id = b.key_id WHERE b.sha256 = ?");
  const sealed = sealedKeys ? er.problems.filter((p) => p.status === "tampered" && p.why?.startsWith("its key does not open") && (keyOf.get(p.ref) as { key: string } | undefined)?.key.startsWith(LEDGER_SEALED)).length : 0;
  if (er.problems.length > sealed) throw new BackupRefused(`${er.problems.length - sealed} sealed text(s) beside the chain are tampered or missing`);
  return { tables: counts(db), chains: { audit_log: { rows: chain.rows, head: chain.head }, erasables: { intact: er.intact, erased: er.erased, ...(sealedKeys ? { sealed } : {}) } } };
}

/** One company's engine (its object's SQLite file, as Cloudflare exports it): a ledger, and pinned to that company. */
export function engineFacts(db: Database.Database, source: string): Facts {
  let pinned: string | undefined;
  try { pinned = (db.prepare("SELECT value FROM do_state WHERE key = 'tenant'").get() as { value: string } | undefined)?.value; } catch { /* no such table */ }
  if (!pinned) throw new BackupRefused("not a company's engine: the file does not say whose it is");
  if (source.slice(source.indexOf(".") + 1) !== pinned) throw new BackupRefused("this is another company's engine, not the one asked for: refused");
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'").get()) throw new BackupRefused("the engine's file holds no ledger");
  return ledgerFacts(db, true);
}

/** The facts of a backup's plaintext, read in memory; nothing is written to disk. */
export async function factsOf(kind: BackupKind, source: string, plaintext: Uint8Array): Promise<Facts> {
  if (kind === "copy-list") return { tables: {}, chains: {} };
  // Its branches and tags are in the copy itself, and git checks them when it is opened (./repoCopy.ts).
  if (kind === "repository") return { tables: {}, chains: {} };
  // An engine's own nightly copy is SQL text (cloud/src/engine/nightlyCopy.ts); the platform's export of one is a SQLite file.
  const text = kind === "d1" || kind === "engine-doc" || (kind === "engine" && !isImage(plaintext));
  const db = text ? loadSql(new TextDecoder().decode(plaintext), ":memory:", { ownNames: kind === "engine" }) : openImage(plaintext);
  try { return kind === "d1" ? await d1Facts(db) : kind === "engine-doc" ? { tables: counts(db), chains: {} } : kind === "engine" ? engineFacts(db, source) : ledgerFacts(db); } finally { db.close(); }
}

/** Purser Cloud's D1: integrity, every table's rows, and per company both hash chains (cloud/src/restore.ts verifyChains). */
export async function d1Facts(db: Database.Database): Promise<Facts> {
  integrity(db);
  const tables = counts(db);
  const chains: z.infer<typeof D1Chains> = {};
  if (tables.audit_rows === undefined || tables.ledger_entries === undefined) throw new BackupRefused("not a Purser Cloud database: no audit_rows or ledger_entries table");
  const tenants = db.prepare("SELECT tenant_id AS t FROM audit_rows UNION SELECT tenant_id FROM ledger_entries ORDER BY t").all() as { t: string }[];
  for (const { t } of tenants) {
    const audit_rows = db.prepare("SELECT seq, ts, actor, event, subject, payload_json, prev_hash, row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq").all(t) as { row_hash: string }[];
    const ledger_entries = db.prepare("SELECT entry_id, entry_json, prev_hash, entry_hash FROM ledger_entries WHERE tenant_id = ? ORDER BY entry_id").all(t) as { entry_hash: string }[];
    const bad = await verifyChains({ audit_rows, ledger_entries });
    if (bad) throw new BackupRefused(`company ${t}: ${bad}`);
    chains[t] = { audit_rows: audit_rows.length, audit_head: audit_rows.at(-1)?.row_hash ?? null, ledger_entries: ledger_entries.length, ledger_head: ledger_entries.at(-1)?.entry_hash ?? null };
  }
  return { tables, chains };
}

/**
 * The SQL split into statements, honouring quotes ('…', "…", `…`, […]) and comments (-- and /* *\/), with a trigger's
 * BEGIN … END kept whole; each statement's comments are dropped. Unterminated quotes or comments are refused.
 */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let cur = "", i = 0, depth = 0;
  const word = (w: string) => sql.slice(i, i + w.length).toUpperCase() === w && !/\w/.test(sql[i - 1] ?? " ") && !/\w/.test(sql[i + w.length] ?? " ");
  while (i < sql.length) {
    const c = sql[i]!;
    if (c === "-" && sql[i + 1] === "-") { const e = sql.indexOf("\n", i); i = e < 0 ? sql.length : e + 1; cur += " "; continue; }
    if (c === "/" && sql[i + 1] === "*") { const e = sql.indexOf("*/", i + 2); if (e < 0) throw new BackupRefused("the SQL holds an unterminated comment"); i = e + 2; cur += " "; continue; }
    if (c === "'" || c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      let j = i + 1;
      for (;;) {
        const e = sql.indexOf(close, j);
        if (e < 0) throw new BackupRefused("the SQL holds an unterminated quote");
        if (close !== "]" && sql[e + 1] === close) { j = e + 2; continue; }
        j = e + 1; break;
      }
      cur += sql.slice(i, j); i = j; continue;
    }
    if (word("BEGIN") && /^\s*CREATE\s+(TEMP\w*\s+)?TRIGGER\b/i.test(cur)) depth++;
    if (word("END") && depth > 0) depth--;
    if (c === ";" && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ""; i++; continue; }
    cur += c; i++;
  }
  if (depth > 0) throw new BackupRefused("the SQL holds a trigger without its END");
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|\[[^\]]+\]|\`[^\`]+\`|[A-Za-z_][A-Za-z0-9_]*)`;
/** The only statements a D1 export holds and a scratch load runs: schema and rows of unqualified (main) tables. */
const ALLOWED: readonly RegExp[] = [
  /^PRAGMA\s+defer_foreign_keys\s*=\s*(TRUE|FALSE|ON|OFF|0|1)$/i,
  // D1 writes these two itself, where a table counts its own rows (AUTOINCREMENT) and where the database has statistics.
  /^DELETE\s+FROM\s+sqlite_sequence$/i,
  /^ANALYZE\s+sqlite_schema$/i,
  new RegExp(String.raw`^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?${IDENT}\s*\(`, "i"),
  new RegExp(String.raw`^CREATE\s+(UNIQUE\s+)?INDEX\s+(IF\s+NOT\s+EXISTS\s+)?${IDENT}\s+ON\s+${IDENT}\s*\(`, "i"),
  new RegExp(String.raw`^CREATE\s+TRIGGER\s+(IF\s+NOT\s+EXISTS\s+)?${IDENT}\s+(BEFORE|AFTER|INSTEAD\s+OF)\s+(INSERT|UPDATE|DELETE)\b[\s\S]*\bON\s+${IDENT}\s+[\s\S]*\bBEGIN\b[\s\S]*\bEND$`, "i"),
  new RegExp(String.raw`^INSERT\s+INTO\s+${IDENT}\s*(\([^()]*\)\s*)?VALUES\s*\(`, "i"),
];
/** Words no allowed statement needs, anywhere outside a quoted value: each reaches outside the database or the rows. */
const OUTSIDE_WORDS = /\b(ATTACH|DETACH|VACUUM|PRAGMA|load_extension|readfile|writefile|fts3_tokenizer)\b/i;
/**
 * The statement with every quoted span ('…', "…", `…`, […]) and comment blanked, walked exactly as splitSql walks
 * (re-review, 5 Dec: a lone quote inside "t'" desynchronised a simpler pattern and hid an ATTACH from the check).
 */
export function unquoted(stmt: string): string {
  let out = "", i = 0;
  while (i < stmt.length) {
    const c = stmt[i]!;
    if (c === "-" && stmt[i + 1] === "-") { const e = stmt.indexOf("\n", i); i = e < 0 ? stmt.length : e + 1; out += " "; continue; }
    if (c === "/" && stmt[i + 1] === "*") { const e = stmt.indexOf("*/", i + 2); if (e < 0) throw new BackupRefused("the SQL holds an unterminated comment"); i = e + 2; out += " "; continue; }
    if (c === "'" || c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      let j = i + 1;
      for (;;) {
        const e = stmt.indexOf(close, j);
        if (e < 0) throw new BackupRefused("the SQL holds an unterminated quote");
        if (close !== "]" && stmt[e + 1] === close) { j = e + 2; continue; }
        j = e + 1; break;
      }
      out += c === "'" ? "''" : '""'; i = j; continue;
    }
    out += c; i++;
  }
  return out;
}

/** The tables a trigger names after FROM, a comma, JOIN, INTO or UPDATE, and the short names it gives them; never a schema's. */
function namesIn(bare: string): Set<string> {
  const out = new Set<string>();
  for (const m of bare.matchAll(/(?:\b(?:FROM|JOIN|INTO|UPDATE)\s|,)\s*(\w+)(?!\s*\.)(?:\s+(?:AS\s+)?(\w+))?/gi)) for (const n of [m[1], m[2]]) if (n) out.add(n.toLowerCase());
  for (const n of ["main", "temp"]) out.delete(n);
  return out;
}

/**
 * Each statement checked against the allowlist before any runs. Refused: anything else, wherever it is. ownNames: a trigger
 * may name a column by its own table, or by the short name it gave that table (the ledger's own triggers do; D1's do not).
 */
export function checkSql(sql: string, o: { ownNames?: boolean } = {}): string[] {
  const stmts = splitSql(sql);
  for (const [n, st] of stmts.entries()) {
    const bare = unquoted(st);
    if (!ALLOWED.some((r) => r.test(st))) throw new BackupRefused(`statement ${n + 1} is not one a D1 export holds (CREATE TABLE, INDEX or TRIGGER, INSERT INTO a main table): refused`);
    if (OUTSIDE_WORDS.test(n === 0 && /^PRAGMA\s+defer_foreign_keys/i.test(st) ? "" : bare)) throw new BackupRefused(`statement ${n + 1} names ATTACH, VACUUM, a PRAGMA or a file function: refused`);
    if (/^CREATE\s+TRIGGER/i.test(st) && new RegExp(String.raw`${IDENT}\s*\.\s*${IDENT}`).test(bare.replace(/\b(NEW|OLD)\s*\.\s*\w+/gi, "").replace(/\b(\w+)\s*\.\s*\w+/g, (m, of: string) => (o.ownNames && namesIn(bare).has(of.toLowerCase()) ? "" : m)))) throw new BackupRefused(`statement ${n + 1}: a trigger naming another schema's table: refused`);
  }
  return stmts;
}

/** D1's SQL export loaded into a database (in memory, or a scratch file), statement by statement, each allowed first. */
export function loadSql(sql: string, path = ":memory:", o: { ownNames?: boolean } = {}): Database.Database {
  const stmts = checkSql(sql, o);
  const db = new Database(path);
  // One statement per prepare (re-review, 5 Dec): SQLite's own parser refuses a chunk that holds more than one, so a
  // statement the splitter got wrong can never carry another one past the allowlist. Never db.exec.
  try { for (const st of stmts) db.prepare(st).run(); } catch (e) { db.close(); throw new BackupRefused(`the SQL does not load: ${(e as Error).message}`); }
  return db;
}

// ── The owner's backup-signing key (Ed25519 + ML-DSA-65, the hybrid signer of src/crypto/pqChannelAuth.ts) ──

/** The owner's signer from its 32-byte seed. */
export const backupSigner = (seed: Uint8Array): BackupSigner => signerFromSeed(seed);
/** The pinned public key: JSON {"ed25519": …, "ml_dsa_65": …} (base64url), from PURSER_BACKUP_SIGNER_PUB or a file. */
export function parseSignerPub(text: string): PublicKeys {
  try { return z.strictObject({ ed25519: z.string().regex(/^[A-Za-z0-9_-]{43}$/), ml_dsa_65: z.string().regex(/^[A-Za-z0-9_-]{2000,2800}$/) }).parse(JSON.parse(text)); } catch { throw new BackupRefused("the pinned backup-signing public key is not {ed25519, ml_dsa_65} in base64url"); }
}
/** A database as SQL text in the shape of `wrangler d1 export` (schema, then the rows as INSERTs), for the drill's test data. */
export function sqlDump(db: Database.Database): string {
  const L = ["PRAGMA defer_foreign_keys=TRUE;"];
  const objs = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, rowid").all() as { type: string; name: string; sql: string }[];
  const lit = (v: unknown) => (v === null ? "NULL" : typeof v === "number" || typeof v === "bigint" ? String(v) : Buffer.isBuffer(v) ? `X'${v.toString("hex")}'` : `'${String(v).replace(/'/g, "''")}'`);
  for (const o of objs.filter((x) => x.type === "table")) {
    L.push(`${o.sql};`);
    for (const r of db.prepare(`SELECT * FROM "${o.name.replace(/"/g, '""')}"`).raw().all() as unknown[][]) L.push(`INSERT INTO "${o.name.replace(/"/g, '""')}" VALUES(${r.map(lit).join(",")});`);
  }
  // As D1 does for the tables that number their own rows.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get()) {
    L.push("DELETE FROM sqlite_sequence;");
    for (const r of db.prepare("SELECT name, seq FROM sqlite_sequence").raw().all() as unknown[][]) L.push(`INSERT INTO "sqlite_sequence" ("name","seq") VALUES(${r.map(lit).join(",")});`);
  }
  for (const o of objs.filter((x) => x.type !== "table")) L.push(`${o.sql};`);
  return `${L.join("\n")}\n`;
}

/**
 * How a backup is sealed and opened: the archive policy (src/crypto/pqenc/archive.ts, PURSER_ARCHIVE_SECOND_FAMILY by
 * default: a second KEM family beside X-Wing, refused as a downgrade when missing) and the suites a drill allows.
 */
export interface ArchiveOptions { archive?: ArchivePolicy; suites?: SuiteOptions }

/** Checks the database, then seals it and its facts to the recipient. Refuses a database that does not check. */
export async function makeBackup(kind: BackupKind, source: string, plaintext: Uint8Array, recipient: RecipientPublic, signer: BackupSigner, now = new Date(), o: ArchiveOptions = {}): Promise<{ backup: SealedBackup; manifest: Manifest }> {
  const policy = o.archive ?? archivePolicyFrom();
  return sealBackup({ kind, source, plaintext, contentType: CONTENT[kind], facts: await factsOf(kind, source, plaintext) }, recipient, signer, now, policy, o.suites);
}

/** Opens a backup's three files: each hash the index's, each envelope this backup's, the plaintext the manifest's. */
export function openBackup(files: { index: Uint8Array; data: Uint8Array; manifest: Uint8Array }, secret: RecipientSecret, expect: { kind: BackupKind; source: string; signer: PublicKeys }, o: ArchiveOptions = {}): { plaintext: Uint8Array; manifest: Manifest; index: Index } {
  const policy = o.archive ?? archivePolicyFrom();
  let index: Index;
  try { index = Index.parse(JSON.parse(new TextDecoder().decode(files.index))); } catch { throw new BackupRefused("the index is not a signed backup index: refused"); }
  // The owner's signature first: a backup anyone could make (the recipient key is public) is never opened.
  verifyIndex(index, expect.signer);
  if (index.kind !== expect.kind) throw new BackupRefused(`the index is of a ${index.kind} backup, not ${expect.kind}`);
  if (sha256(files.data) !== index.data_sha256) throw new BackupRefused("the sealed database's SHA-256 is not the index's: changed or another backup's");
  if (sha256(files.manifest) !== index.manifest_sha256) throw new BackupRefused("the sealed manifest's SHA-256 is not the index's: changed or another backup's");
  if (index.recipient_kid !== secret.kid) throw new BackupRefused("sealed to another key: this secret key does not open it");
  const tenant = tenantOf(expect.kind, expect.source);
  let manifest: Manifest;
  let plaintext: Uint8Array;
  try {
    manifest = Manifest.parse(JSON.parse(new TextDecoder().decode(openArchive(files.manifest, secret, { tenant, purpose: "backup-manifest" }, policy, o.suites).plaintext)));
    plaintext = openArchive(files.data, secret, { tenant, purpose: PURPOSE[expect.kind] }, policy, o.suites).plaintext;
  } catch (e) {
    if (e instanceof z.ZodError) throw new BackupRefused("the manifest opened but is not a backup manifest");
    throw new BackupRefused(`the envelope does not open as this backup: ${(e as Error).message}`);
  }
  if (manifest.kind !== expect.kind || manifest.source !== expect.source) throw new BackupRefused(`the manifest is of ${manifest.kind} ${manifest.source}`);
  if (sha256(plaintext) !== manifest.plaintext_sha256 || plaintext.length !== manifest.plaintext_bytes) throw new BackupRefused("the database's SHA-256 is not the manifest's");
  return { plaintext, manifest, index };
}

/** Each manifest fact found again in the restored database, or the first difference. */
export function compareFacts(manifest: Manifest, got: Facts): string | null {
  for (const [t, n] of Object.entries(manifest.tables)) if (got.tables[t] !== n) return `table ${t}: ${got.tables[t] ?? "missing"} rows restored, the manifest says ${n}`;
  for (const t of Object.keys(got.tables)) if (!(t in manifest.tables)) return `table ${t} is not in the manifest`;
  if (JSON.stringify(got.chains) !== JSON.stringify(manifest.chains)) return "the hash chains' lengths or heads differ from the manifest's";
  return null;
}

// ── Destinations ──

export interface Destination {
  describe: string;
  put(file: string, bytes: Uint8Array): Promise<void>;
  get(file: string): Promise<Uint8Array | null>;
  list(): Promise<string[]>;
  /** Tries to change a small object of its own the way a thief with this same token would; how it stood (lockOf below). */
  attack(file: string, first: Uint8Array, other: Uint8Array): Promise<{ replaced: boolean; deleted: boolean; firstStillThere: boolean }>;
}

const FILE = /^[a-z0-9][a-z0-9.-]{0,160}$/;
const checkFile = (f: string) => { if (!FILE.test(f)) throw new BackupRefused(`not a backup file name: ${f}`); return f; };

/** A directory outside any git working tree (a second disk, a mounted remote). */
export function dirDestination(dir: string): Destination {
  const root = resolve(dir);
  const tree = gitTreeOf(root);
  if (tree) throw new BackupRefused(`the destination ${root} is inside a git working tree (${tree}): a backup is kept outside any repository`);
  return {
    describe: `directory ${root}`,
    put: async (f, b) => { mkdirSync(root, { recursive: true }); const p = join(root, checkFile(f)); if (existsSync(p)) throw new BackupRefused(`${f} exists at the destination: never overwritten`); writeFileSync(p, b, { flag: "wx", mode: 0o600 }); },
    get: async (f) => { const p = join(root, checkFile(f)); return existsSync(p) ? new Uint8Array(readFileSync(p)) : null; },
    list: async () => (existsSync(root) ? readdirSync(root).filter((f) => FILE.test(f)).sort() : []),
    attack: async (f, first, other) => {
      const p = join(root, checkFile(f)), tried = (g: () => void) => { try { g(); return true; } catch { return false; } };
      mkdirSync(root, { recursive: true });
      writeFileSync(p, first, { flag: "wx", mode: 0o400 });
      const replaced = tried(() => { chmodSync(p, 0o600); writeFileSync(p, other); }), stands = () => existsSync(p) && sha256(readFileSync(p)) === sha256(first);
      const kept = stands(), deleted = tried(() => { rmSync(p); });
      return { replaced, deleted, firstStillThere: kept && stands() };
    },
  };
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** An https base that takes PUT and GET of `<base>/<file>`; listing is by the caller's own index, so list() is empty. */
export function httpDestination(base: string, token: string | null, fetchFn: Fetch, retain: Retention | null = null): Destination {
  let u: URL;
  try { u = new URL(base); } catch { throw new BackupRefused("PURSER_BACKUP_DEST is not a URL"); }
  if (u.protocol !== "https:") throw new BackupRefused("PURSER_BACKUP_DEST is not https");
  if (u.username || u.password) throw new BackupRefused("PURSER_BACKUP_DEST carries a user name or password: use PURSER_BACKUP_DEST_TOKEN");
  const at = (f: string) => { const x = new URL(u.toString()); x.pathname = `${x.pathname.replace(/\/$/, "")}/${checkFile(f)}`; return x.toString(); };
  const auth: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  /** S3's object lock: nobody, the bucket's owner included, replaces or deletes this version before that day. It asks for a checksum of the body with it. */
  const lock = (b: Uint8Array, days = retain?.days): Record<string, string> => (retain && days ? {
    "x-amz-object-lock-mode": "COMPLIANCE", "x-amz-object-lock-retain-until-date": new Date(retain.now().getTime() + days * 86_400_000).toISOString(),
    "x-amz-checksum-sha256": createHash("sha256").update(b).digest("base64"),
  } : {});
  return {
    describe: `https destination ${u.host}`,
    put: async (f, b) => { const r = await fetchFn(at(f), { method: "PUT", headers: { ...auth, "content-type": "application/octet-stream", "if-none-match": "*", ...lock(b) }, body: new Blob([new Uint8Array(b)]) }); if (!r.ok) throw new BackupRefused(`the destination refused ${f}: HTTP ${r.status}`); },
    get: async (f) => { const r = await fetchFn(at(f), { method: "GET", headers: auth }); if (r.status === 404) return null; if (!r.ok) throw new BackupRefused(`the destination did not give ${f}: HTTP ${r.status}`); return new Uint8Array(await r.arrayBuffer()); },
    list: async () => [],
    attack: async (f, first, other) => {
      const send = (method: string, query: string, b?: Uint8Array) => fetchFn(`${at(f)}${query}`, { method, headers: { ...auth, ...(b ? { "content-type": "application/octet-stream" } : {}), ...(b === first ? { "if-none-match": "*", ...lock(first, 1) } : {}) }, ...(b ? { body: new Blob([new Uint8Array(b)]) } : {}) });
      const put = await send("PUT", "", first);
      if (!put.ok) throw new BackupRefused(`the destination refused the small test object: HTTP ${put.status}`);
      // A bucket with versions keeps the first one under its own number: that is the one that must survive.
      const v = put.headers.get("x-amz-version-id"), query = v && /^[A-Za-z0-9._-]{1,200}$/.test(v) ? `?versionId=${v}` : "";
      const stands = async () => { const r = await send("GET", query); return r.ok && sha256(new Uint8Array(await r.arrayBuffer())) === sha256(first); };
      const replaced = (await send("PUT", "", other)).ok, kept = await stands(), deleted = (await send("DELETE", query)).ok;
      return { replaced, deleted, firstStillThere: kept && await stands() };
    },
  };
}

/** How long the destination is asked to keep every copy as it is (PURSER_BACKUP_LOCK_DAYS), for a bucket with S3's object lock. */
export interface Retention { days: number; now: () => Date }
export function retentionFrom(env: Record<string, string | undefined>, now: () => Date = () => new Date()): Retention | null {
  const v = env.PURSER_BACKUP_LOCK_DAYS?.trim();
  if (!v) return null;
  if (!/^\d{1,4}$/.test(v) || Number(v) < 1 || Number(v) > 3650) throw new BackupRefused("PURSER_BACKUP_LOCK_DAYS is a whole number of days, 1 to 3650");
  return { days: Number(v), now };
}

export interface LockState { locked: boolean; words: string }
/**
 * Whether the copies at this destination can be replaced or deleted by whoever holds its token (P15-024): tried, never
 * taken from what the destination says of itself. Locked is only a destination where the first bytes are still there, byte
 * for byte, after both. The small object stays behind where it is locked.
 */
export async function lockOf(dest: Destination, name: string): Promise<LockState> {
  const enc = new TextEncoder(), file = `${name}.lock-test`;
  let r: Awaited<ReturnType<Destination["attack"]>>;
  try { r = await dest.attack(file, enc.encode(`first ${name}\n`), enc.encode(`other ${name}\n`)); } catch (e) { return { locked: false, words: `whether ${dest.describe} is locked could not be tried: ${(e as Error).message}` }; }
  if (r.firstStillThere) return { locked: true, words: `${dest.describe} is locked: a test object could not be ${r.replaced ? "lost by a new version" : "replaced"} nor deleted with the same token` };
  return { locked: false, words: `${dest.describe} is NOT locked: with the same token a test object was ${r.replaced ? "replaced" : r.deleted ? "deleted" : "changed, although the destination said no"}; whoever takes this machine can take the copies too` };
}

/** The destination the owner set: --dest dir:<path> or https://…, else PURSER_BACKUP_DEST. None: refused (fails closed). */
export function destinationFrom(flag: string | undefined, env: Record<string, string | undefined>, fetchFn: Fetch): Destination {
  const v = (flag ?? env.PURSER_BACKUP_DEST ?? "").trim();
  if (!v) throw new BackupRefused("no second location: set PURSER_BACKUP_DEST (an https base URL, a secret) or pass --dest dir:<path>; a backup that stays only where the original is protects nothing");
  if (v.startsWith("dir:")) return dirDestination(v.slice(4));
  return httpDestination(v, env.PURSER_BACKUP_DEST_TOKEN?.trim() || null, fetchFn, retentionFrom(env));
}

/** Pushes a backup and reads every file back: the push counts only when the destination gives back the same bytes. */
export async function pushBackup(dest: Destination, b: SealedBackup): Promise<void> {
  const f = filesOf(b.name);
  const index = new TextEncoder().encode(`${JSON.stringify(b.index, null, 2)}\n`);
  for (const [file, bytes] of [[f.data, b.data], [f.manifest, b.manifest], [f.index, index]] as const) {
    await dest.put(file, bytes);
    const back = await dest.get(file);
    if (!back || sha256(back) !== sha256(bytes)) throw new BackupRefused(`${file} read back from ${dest.describe} is not what was sent`);
  }
}

/** Fetches a backup's three files from the destination. */
export async function fetchBackup(dest: Destination, name: string): Promise<{ index: Uint8Array; data: Uint8Array; manifest: Uint8Array }> {
  const f = filesOf(name);
  const [index, data, manifest] = await Promise.all([dest.get(f.index), dest.get(f.data), dest.get(f.manifest)]);
  if (!index || !data || !manifest) throw new BackupRefused(`${name}: a file is missing at ${dest.describe}`);
  return { index, data, manifest };
}

/** A restore into a scratch database, checked against the manifest. Returns the facts found. */
export async function restoreInto(kind: "runner-ledger" | "d1", plaintext: Uint8Array, manifest: Manifest, scratchPath: string): Promise<Facts> {
  const sidecars = [`${scratchPath}-wal`, `${scratchPath}-shm`, `${scratchPath}-journal`];
  for (const f of [scratchPath, ...sidecars]) if (existsSync(f)) throw new BackupRefused(`${f} exists: a restore never writes over a database or its files`);
  // A refused restore leaves nothing behind: the scratch file and its -wal and -shm are deleted.
  // Only what this restore made: none of these existed when it started (checked above).
  const scrap = () => { for (const f of [scratchPath, ...sidecars]) rmSync(f, { force: true }); };
  if (kind === "d1") { try { checkSql(new TextDecoder().decode(plaintext)); } catch (e) { scrap(); throw e; } }
  let db: Database.Database | undefined;
  try {
    if (kind === "runner-ledger") { writeFileSync(scratchPath, plaintext, { flag: "wx", mode: 0o600 }); db = new Database(scratchPath); }
    else db = loadSql(new TextDecoder().decode(plaintext), scratchPath);
    const facts = kind === "runner-ledger" ? ledgerFacts(db) : await d1Facts(db);
    const diff = compareFacts(manifest, facts);
    if (diff) throw new BackupRefused(`the restored database is not the backup's: ${diff}`);
    db.close(); db = undefined;
    return facts;
  } catch (e) {
    try { db?.close(); } catch { /* closed */ }
    scrap();
    throw e;
  }
}
