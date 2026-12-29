// A company's ledger with nothing in it but its audit log, for the tests of the log's copy outside the server.
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit } from "../../src/audit/log.js";
import { useLedgerTenant } from "../../src/audit/ledgerTenant.js";
import { openDb, type DB } from "../../src/db/open.js";

export class AuditLedgers {
  private readonly dir = mkdtempSync(join(tmpdir(), "purser-audit-copy-"));
  private readonly open: DB[] = [];
  private n = 0;

  /** A ledger of `company` with so many rows, or the one in the file `from`. */
  make(company: string, rows: number, from?: string): DB {
    const path = join(this.dir, `${++this.n}.sqlite`);
    if (from) copyFileSync(from, path);
    const db = openDb(path);
    this.open.push(db);
    useLedgerTenant(db, company);
    this.write(db, rows);
    return db;
  }
  write(db: DB, rows: number): void { for (let i = 0; i < rows; i++) audit(db, "system", "test.row", `S-${i}`, { said: `a made-up row, ${Math.random()}` }); }
  /** The ledger as it is now, in a file of its own: what a backup is. */
  copyOf(db: DB): string {
    const path = join(this.dir, `${++this.n}.backup`);
    db.exec(`VACUUM INTO '${path}'`);
    return path;
  }
  end(): void { for (const db of this.open) db.close(); rmSync(this.dir, { recursive: true, force: true }); }
}

export const newest = (db: DB): { seq: number; hash: string } => db.prepare("SELECT seq, row_hash AS hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; hash: string };
