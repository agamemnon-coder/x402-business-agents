// Purser Cloud's stored logs swept for personal data and secrets (P15-010), on the daily cron (./worker.ts). Rows are
// redacted when written (../../src/lib/redact.ts, ../../src/lib/personalData.ts); this reads back the newest rows of
// every log table and reports each place that still holds a key, a whole account number or an e-mail address
// (../../src/security/sweepText.ts, the runner's test too). The report names table.column, the row and the kind, never
// the value, so it can go to the Worker's log. Tables meant to hold accounts (a company's payees) are not log tables
// and are not swept.

import { sweepText, type Finding } from "../../src/security/sweepText.js";
import type { Sql } from "./store.js";

/** Tables that hold logs, events or messages, as the runner's sweep names them (../../src/security/storeSweep.ts). */
const LOG_TABLE = /(?:^|_)(?:log|logs|events?|messages|audit|trace|journal|decisions)(?:_|$)/;
const NAME = /^[a-z][a-z0-9_]*$/;

/** The newest `perTable` rows (by rowid) of each log table. A table with more is named in `capped`. */
export async function sweepCloudLogs(sql: Sql, o: { perTable?: number } = {}): Promise<{ tables: string[]; rows: number; capped: string[]; findings: Finding[] }> {
  const perTable = o.perTable ?? 2000;
  const tables = (await sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"))
    .map((t) => t.name).filter((n) => NAME.test(n) && LOG_TABLE.test(n));
  const findings: Finding[] = [];
  const capped: string[] = [];
  let rows = 0;
  for (const t of tables) {
    const got = await sql.all<Record<string, unknown>>(`SELECT rowid AS __rowid, * FROM ${t} ORDER BY rowid DESC LIMIT ?`, [perTable + 1]);
    if (got.length > perTable) { capped.push(t); got.length = perTable; }
    for (const r of got.reverse()) {
      rows++;
      for (const [c, v] of Object.entries(r)) {
        if (c === "__rowid" || typeof v !== "string") continue;
        const kinds = sweepText(v);
        if (kinds.length) findings.push({ where: `${t}.${c}`, row: Number(r.__rowid), kinds });
      }
    }
  }
  return { tables, rows, capped, findings };
}
