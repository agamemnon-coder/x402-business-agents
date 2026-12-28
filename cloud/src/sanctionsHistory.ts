// Which sanctions list was in force, kept (24 Dec 2026; docs/security/sanctions-screening.md "It renews itself"). A
// company's ledger writes the list's SHA-256 beside each screening (src/compliance/sanctions/gate.ts). A committed list is
// found by that hash in git; one Purser Cloud renewed itself (./sanctionsFetch.ts) is in no commit, and the next renewal
// removes it. So each renewal leaves two things here, in the same batch as the list itself:
//
//   sanctions_renewals          one row: the list's SHA-256, the EU's file (its SHA-256, its date), when it was fetched, how
//                               many entries and names, how many of the list before are gone, and the list's own first line.
//   sanctions_renewal_entries   the list's entries, zipped, in base64, once for every renewal with the same entries (the EU
//                               publishes a new file a few times a month; one takes about 0.6 MB).
//
// The first line and the unzipped entries are the exact text whose SHA-256 the row and the ledgers name. Append-only by
// trigger; dropped after eight years, past the seven a company keeps its books. No company's data: no tenant id.
import type { SanctionsSource } from "../../src/compliance/sanctions/schema.js";
import { sha256Hex } from "./crypto.js";
import { oncePerDb } from "./oncePerDb.js";
import { SANCTIONS_PART_CHARS } from "./sanctionsList.js";
import type { Sql, SqlValue } from "./store.js";

const KEEP_FROM = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 years')";
export const SANCTIONS_RENEWALS_TABLE = `CREATE TABLE IF NOT EXISTS sanctions_renewals (dataset_sha256 TEXT PRIMARY KEY, source_sha256 TEXT NOT NULL, generated_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL, entries INTEGER NOT NULL, names INTEGER NOT NULL, gone_entries INTEGER NOT NULL, gone_names INTEGER NOT NULL, head TEXT NOT NULL, entries_sha256 TEXT NOT NULL)`;
export const SANCTIONS_RENEWAL_ENTRIES_TABLE = "CREATE TABLE IF NOT EXISTS sanctions_renewal_entries (entries_sha256 TEXT NOT NULL, n INTEGER NOT NULL, piece TEXT NOT NULL, PRIMARY KEY (entries_sha256, n))";
export const renewalTables = oncePerDb([
  SANCTIONS_RENEWALS_TABLE, SANCTIONS_RENEWAL_ENTRIES_TABLE,
  "CREATE TRIGGER IF NOT EXISTS sanctions_renewals_no_update BEFORE UPDATE ON sanctions_renewals BEGIN SELECT RAISE(ABORT, 'sanctions_renewals is append-only'); END",
  `CREATE TRIGGER IF NOT EXISTS sanctions_renewals_keep BEFORE DELETE ON sanctions_renewals WHEN OLD.fetched_at >= ${KEEP_FROM} BEGIN SELECT RAISE(ABORT, 'sanctions_renewals is append-only for eight years'); END`,
  "CREATE TRIGGER IF NOT EXISTS sanctions_renewal_entries_no_update BEFORE UPDATE ON sanctions_renewal_entries BEGIN SELECT RAISE(ABORT, 'sanctions_renewal_entries is append-only'); END",
  "CREATE TRIGGER IF NOT EXISTS sanctions_renewal_entries_keep BEFORE DELETE ON sanctions_renewal_entries WHEN EXISTS (SELECT 1 FROM sanctions_renewals WHERE entries_sha256 = OLD.entries_sha256) BEGIN SELECT RAISE(ABORT, 'sanctions_renewal_entries is append-only while a renewal names it'); END",
]);

const zipped = async (text: string): Promise<string> =>
  Buffer.from(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()).toString("base64");

/** One renewal, to write down with its list: the statements for the list's own batch. */
export async function renewalStatements(sql: Sql, r: { text: string; sha256: string; source: SanctionsSource; names: number; gone: { entries: number; names: number } }): Promise<{ sql: string; params?: SqlValue[] }[]> {
  // The dataset's text is its first line (source, dates) and then one entry a line (src/compliance/sanctions/list.ts datasetText).
  const cut = r.text.indexOf("\n") + 1, head = r.text.slice(0, cut), entries = r.text.slice(cut), key = await sha256Hex(entries);
  const pieces: string[] = [];
  if (!(await sql.first("SELECT 1 AS x FROM sanctions_renewal_entries WHERE entries_sha256 = ?", [key]))) {
    const z = await zipped(entries);
    for (let i = 0; i < z.length; i += SANCTIONS_PART_CHARS) pieces.push(z.slice(i, i + SANCTIONS_PART_CHARS));
  }
  return [
    ...pieces.map((piece, n) => ({ sql: "INSERT OR IGNORE INTO sanctions_renewal_entries (entries_sha256, n, piece) VALUES (?, ?, ?)", params: [key, n, piece] })),
    // Only a list that is in force now: one that came too late to be stored was never screened against.
    {
      sql: `INSERT OR IGNORE INTO sanctions_renewals (dataset_sha256, source_sha256, generated_at, fetched_at, entries, names, gone_entries, gone_names, head, entries_sha256)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM sanctions_list WHERE id = 'current' AND sha256 = ?)`,
      params: [r.sha256, r.source.sha256, r.source.generated_at, r.source.fetched_at, r.source.entries, r.names, r.gone.entries, r.gone.names, head, key, r.sha256],
    },
    { sql: `DELETE FROM sanctions_renewals WHERE fetched_at < ${KEEP_FROM}` },
    { sql: "DELETE FROM sanctions_renewal_entries WHERE entries_sha256 NOT IN (SELECT entries_sha256 FROM sanctions_renewals)" },
  ];
}
