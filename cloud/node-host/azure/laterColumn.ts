// A column that came after its table (./m365Told.ts, ./teamsTies.ts, ./teamsRoom.ts): a server that made the table before gets it once, and what is in
// the table stays. CREATE TABLE IF NOT EXISTS alone leaves the older table as it was, and the first question about the new column fails.
import type { Sql } from "../../src/store.js";

/** `table`, `name` and `as` are the program's own words. `as`: its type, with a default where it may not be null. */
export async function laterColumn(sql: Sql, table: string, name: string, as: string): Promise<void> {
  if (await sql.first("SELECT 1 AS x FROM pragma_table_info(?) WHERE name = ?", [table, name])) return;
  // Two servers at once: the second finds it there.
  try { await sql.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${as}`); } catch (e) { if (!/duplicate column/i.test(e instanceof Error ? e.message : "")) throw e; }
}
