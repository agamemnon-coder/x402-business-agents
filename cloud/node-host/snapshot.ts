// Every file of this host as it stands at one moment (./host.ts snapshot), for a copy elsewhere (./azure/backup.ts). Only this
// process can read them: it has each one locked for itself (./ledgerFile.ts). So SQLite hands over each file's bytes here
// (serialize), all of them in one turn of this process: nothing else runs in between, and no file is of a later moment than another.
import type Database from "better-sqlite3";
import { GENESIS } from "../../src/audit/log.js";

/** The end of one audit log. `company`: whose. In the cloud's database there is one for each company it keeps books of. */
export interface LogEnd { file: string; company: string; seq: number; hash: string }
/** A file by its place in the data folder, as ./main.ts has it. */
export interface FileThen { name: string; bytes: Buffer }
export interface Snapshot { files: FileThen[]; logs: LogEnd[] }

export const LEDGERS = "ledgers", HOST_FILE = `${LEDGERS}/host.sqlite`, CLOUD_FILE = `${LEDGERS}/cloud.sqlite`;
export const companyFile = (id: string): string => `${LEDGERS}/companies/${id}.sqlite`;

export class SnapshotTooLarge extends Error {}

/** How many bytes the file has, as SQLite counts its pages. */
export const sizeOf = (db: Database.Database): number => Number(db.pragma("page_count", { simple: true })) * Number(db.pragma("page_size", { simple: true }));

/** The file's bytes. Not inside a transaction: SQLite would hand over what was not committed, and may yet be taken back. */
export function bytesOf(db: Database.Database, name: string): Buffer {
  if (db.inTransaction) throw new Error(`${name} is in a transaction, so it is not copied`);
  return db.serialize();
}

const has = (db: Database.Database, table: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;

/** The end of a company's own log; row 0 when it has none yet. */
export function ledgerEnd(db: Database.Database, company: string): LogEnd {
  const last = has(db, "audit_log") ? (db.prepare("SELECT seq, row_hash AS hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; hash: string } | undefined) : undefined;
  return { file: companyFile(company), company, seq: last?.seq ?? 0, hash: last?.hash ?? GENESIS };
}

/** The ends of the logs the cloud's database keeps, by company. */
export function cloudEnds(db: Database.Database): LogEnd[] {
  if (!has(db, "audit_rows")) return [];
  // SQLite takes the other columns from the row that has the largest seq.
  return (db.prepare("SELECT tenant_id AS company, MAX(seq) AS seq, row_hash AS hash FROM audit_rows GROUP BY tenant_id ORDER BY tenant_id").all() as Omit<LogEnd, "file">[]).map((r) => ({ file: CLOUD_FILE, ...r }));
}
