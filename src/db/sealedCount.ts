// How much of one company's ledger is encrypted, counted from its rows (24 Dec 2026): the texts and full account numbers of
// ./sealedColumns.ts, the text of scans and the keys of the models' words (./ledgerSeal.ts), and the accounts' fingerprints
// of ./accountConvert.ts. For the page "What is encrypted" (cloud/src/
// encryptedView.ts). It reads only, and no text leaves it: a value is opened to see that it opens, and let go.
import { ACCOUNT_COLUMNS } from "./accountConvert.js";
import { isMarked } from "./accountMark.js";
import { auditKeyAad, LEDGER_SEALED, ledgerSealOf, openLedgerText, transcriptionAad } from "./ledgerSeal.js";
import type { DB } from "./open.js";
import { openColumn, SEALED_COLUMNS, type SealedColumn } from "./sealedColumns.js";

export interface SealedCount {
  /** Values stored encrypted. */
  sealed: number;
  /** Values that stand readable. */
  readable: number;
  /** Of the encrypted ones tried, those that did not open, and readable ones where only an encrypted one may stand. */
  does_not_open: number;
  /** How many of the encrypted ones were opened to see that they do: the newest of each kind. */
  tried: number;
}
export interface LedgerSealed {
  converted: boolean;
  texts: SealedCount;
  /** The text read from scans (ap_scan_readings.transcription): the engine encrypts older ones as it works. */
  scans: SealedCount;
  /** The keys of the models' words beside the audit chain (audit_blob_keys.key): one stored plain can never be rewritten. */
  record_keys: SealedCount;
  accounts: { keyed: number; plain: number };
}

/** `most`: how many values of one column are opened to try them. */
export function ledgerSealed(db: DB, most = 25): LedgerSealed {
  const converted = isMarked(db), texts: SealedCount = { sealed: 0, readable: 0, does_not_open: 0, tried: 0 };
  const n = (sql: string, ...a: unknown[]) => (db.prepare(sql).get(...a) as { n: number }).n;
  for (const [name, keys] of Object.entries(SEALED_COLUMNS) as [SealedColumn, readonly string[]][]) {
    const [table, column] = name.split(".") as [string, string];
    const sealed = n(`SELECT COUNT(*) AS n FROM ${table} WHERE substr(${column}, 1, ?) = ?`, LEDGER_SEALED.length, LEDGER_SEALED);
    // An empty text says nothing and waits for nothing.
    const plain = n(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} <> '' AND substr(${column}, 1, ?) <> ?`, LEDGER_SEALED.length, LEDGER_SEALED);
    texts.sealed += sealed;
    // In a converted ledger a readable value is refused by every reader (./sealedColumns.ts openColumn): it waits for nothing.
    if (converted) texts.does_not_open += plain; else texts.readable += plain;
    for (const r of db.prepare(`SELECT ${keys.join(", ")}, ${column} AS v FROM ${table} WHERE substr(${column}, 1, ?) = ? ORDER BY rowid DESC LIMIT ?`).all(LEDGER_SEALED.length, LEDGER_SEALED, most) as Record<string, string | number>[]) {
      texts.tried++;
      try { openColumn(db, name, keys.map((k) => r[k]!), String(r.v)); } catch { texts.does_not_open++; }
    }
  }
  const has = (table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  // One column whose values carry the mark themselves, whatever the ledger's conversion.
  const count = (table: string, column: string, key: string, aad: (k: string) => string, plainRefused: boolean): SealedCount => {
    const c: SealedCount = { sealed: 0, readable: 0, does_not_open: 0, tried: 0 };
    if (!has(table)) return c;
    c.sealed = n(`SELECT COUNT(*) AS n FROM ${table} WHERE substr(${column}, 1, ?) = ?`, LEDGER_SEALED.length, LEDGER_SEALED);
    c[plainRefused ? "does_not_open" : "readable"] = n(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} <> '' AND substr(${column}, 1, ?) <> ?`, LEDGER_SEALED.length, LEDGER_SEALED);
    for (const r of db.prepare(`SELECT ${key} AS k, ${column} AS v FROM ${table} WHERE substr(${column}, 1, ?) = ? ORDER BY rowid DESC LIMIT ?`).all(LEDGER_SEALED.length, LEDGER_SEALED, most) as { k: string; v: string }[]) {
      c.tried++;
      try { openLedgerText(db, r.v, aad(r.k)); } catch { c.does_not_open++; }
    }
    return c;
  };
  const scans = count("ap_scan_readings", "transcription", "doc_sha256", transcriptionAad, !!ledgerSealOf(db)?.plainRefused?.());
  const record_keys = count("audit_blob_keys", "key", "key_id", auditKeyAad, false);
  const accounts = { keyed: 0, plain: 0 };
  for (const [table, column] of ACCOUNT_COLUMNS) {
    // Made by the checks that use them, when first used (./accountConvert.ts).
    if (!has(table)) continue;
    accounts.keyed += n(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} LIKE 'k1.%'`);
    accounts.plain += n(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} IS NOT NULL AND ${column} NOT LIKE 'k1.%'`);
  }
  return { converted, texts, scans, record_keys, accounts };
}
