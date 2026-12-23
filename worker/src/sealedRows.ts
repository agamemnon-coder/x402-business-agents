// Rows whose words sit in one sealed column (`sealed`, ./pilotSeal.ts): the Growth desk's and the company's records. While
// PILOT_SEAL_KEY is rotated the hourly sweep seals them again from the previous key to the one in force: each is opened,
// sealed, opened again and compared before it is replaced, and only while it is still the row that was read. One that
// fails stays as it was, stays counted and is named by its table only.
import type { Sql } from "./core.js";
import { SEALED_TEXT_HEAD, SEALED_TEXT_PREFIX, SealRefused, textKeyId, type PilotSealer, type SealPlace } from "./pilotSeal.js";

/** A table with a `sealed` column, and the row id each value is bound to, as SQL. */
export interface SealedTable { table: SealPlace["table"]; ref: string }

export async function resealRows(sql: Sql, sealer: PilotSealer, tables: readonly SealedTable[], limit: number, failed: (table: string, error: string) => void): Promise<{ rows: number; failed: number }> {
  const done = { rows: 0, failed: 0 }, { previous } = await sealer.ids();
  if (!sealer.on || !previous) return done;
  for (const { table, ref } of tables) {
    for (const r of sql.exec(`SELECT ${ref} AS ref, sealed FROM ${table} WHERE sealed LIKE ? ORDER BY random() LIMIT ?`, `${SEALED_TEXT_PREFIX}${previous}:%`, limit).toArray() as { ref: string; sealed: string }[]) {
      const place: SealPlace = { table, column: "sealed", ref: r.ref };
      try {
        const words = await sealer.openText(r.sealed, place), sealed = await sealer.sealText(words, place);
        if (words === null || sealed === null || (await sealer.openText(sealed, place)) !== words) throw new SealRefused("the row did not open to the same words");
        sql.exec(`UPDATE ${table} SET sealed = ? WHERE sealed = ?`, sealed, r.sealed);
        done.rows++;
      } catch (e) {
        done.failed++;
        failed(table, e instanceof SealRefused ? "SealRefused" : "Error");
      }
    }
  }
  return done;
}
/** How many rows only the previous key opens: above 0, that key must stay. */
export const countUnder = (sql: Sql, tables: readonly SealedTable[], key: string): number =>
  tables.reduce((n, { table }) => n + (sql.exec(`SELECT COUNT(*) AS n FROM ${table} WHERE sealed LIKE ?`, `${SEALED_TEXT_PREFIX}${key}:%`).toArray()[0] as { n: number }).n, 0);
/** How many rows neither key opens: sealed under one this Worker no longer has (PILOT_SEAL_KEY replaced without its previous one). */
export const countUnderMissing = (sql: Sql, tables: readonly SealedTable[], ids: { current: string | null; previous: string | null }): number => {
  const head = (id: string | null) => `${SEALED_TEXT_PREFIX}${id ?? ""}:`;
  return tables.reduce((n, { table }) => n + (sql.exec(`SELECT COUNT(*) AS n FROM ${table} WHERE sealed LIKE ? AND substr(sealed, 1, ?) NOT IN (?, ?)`, `${SEALED_TEXT_PREFIX}%`, SEALED_TEXT_HEAD, head(ids.current), head(ids.previous)).toArray()[0] as { n: number }).n, 0);
};

export const sealRow = async (sealer: PilotSealer, v: unknown, table: SealPlace["table"], ref: string): Promise<string> => (await sealer.sealText(JSON.stringify(v), { table, column: "sealed", ref }))!;
/** A sealed row's words; null when it does not open, was moved or was never sealed: then the row is as good as not there. */
export async function openRow<T>(sealer: PilotSealer, stored: string, table: SealPlace["table"], ref: string): Promise<T | null> {
  if (textKeyId(stored) === null) return null;
  try { return JSON.parse((await sealer.openText(stored, { table, column: "sealed", ref }))!) as T; } catch (e) {
    if (e instanceof SealRefused || e instanceof SyntaxError) return null;
    throw e;
  }
}
