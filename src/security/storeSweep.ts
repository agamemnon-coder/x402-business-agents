// What is already stored, swept for personal data and secrets (P15-010). Redaction happens when a row or a line is
// written (src/lib/redact.ts, src/lib/personalData.ts accountsMaskedJson); this reads back what is at rest (the log
// tables of a database, the log and backup files of a directory) and reports every place that still holds a key, a
// whole account number or an e-mail address. It says where (table.column and row, or file and line) and which kind,
// never the value: the report can be shared and logged.

import type Database from "better-sqlite3";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { accountsMasked } from "../lib/personalData.js";
import { withoutSecretForms } from "../lib/secretForms.js";

export type Kind = "secret" | "account" | "address";
export interface Finding { where: string; row: number; kinds: Kind[] }

/** Tables that hold logs, events or messages: written once, read by people and other systems. */
const LOG_TABLE = /(?:^|_)(?:log|logs|events?|messages|audit|trace|journal|decisions)(?:_|$)/;
/** A bearer token; not a WWW-Authenticate challenge's parameter (Bearer resource_metadata="…"). */
const BEARER = /\bBearer\s+(?!\[)[A-Za-z0-9._~+/-]{16,}=*(?![="\\\w])/i;
/** Files read as text; anything else (an image, a database, a compressed archive) is skipped. */
const TEXT_FILE = /\.(?:log|jsonl|ndjson|json|txt|csv|md)$/i;
const MAX_FILE = 64 * 1024 * 1024;
/** An e-mail address as a log writes one: no spaces round the @, a domain that ends in letters (so neither
 *  "CPU @ 2.10GHz" nor "lighthouse@13.6.0" is one). */
const ADDRESS = /(?<![\w.%+-])[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/;

/** Which kinds of personal data or secret the text holds. A masked account (…4300), a [redacted] key, a hash or an id
 *  is none. */
export function sweepText(text: string): Kind[] {
  const out: Kind[] = [];
  if (withoutSecretForms(text) !== text || BEARER.test(text)) out.push("secret");
  if (accountsMasked(text) !== text) out.push("account");
  if (ADDRESS.test(text)) out.push("address");
  return out;
}

/** Every text column of every log table in the database, row by row. */
export function sweepDatabase(db: Database.Database): { tables: string[]; rows: number; findings: Finding[] } {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
    .map((t) => t.name).filter((n) => LOG_TABLE.test(n));
  const findings: Finding[] = [];
  let rows = 0;
  for (const t of tables) {
    const cols = (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(t) as { name: string }[]).map((c) => c.name);
    const q = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
    for (const r of db.prepare(`SELECT rowid AS __rowid, ${q} FROM "${t.replace(/"/g, '""')}"`).iterate() as Iterable<Record<string, unknown>>) {
      rows++;
      for (const c of cols) {
        const v = r[c];
        if (typeof v !== "string") continue;
        const kinds = sweepText(v);
        if (kinds.length) findings.push({ where: `${t}.${c}`, row: Number(r.__rowid), kinds });
      }
    }
  }
  return { tables, rows, findings };
}

/** Every text file under the directory, line by line. One too large to read is named in tooLarge, not skipped silently. */
export function sweepDirectory(dir: string): { files: number; tooLarge: string[]; findings: Finding[] } {
  const findings: Finding[] = [];
  const tooLarge: string[] = [];
  let files = 0;
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) { walk(p); continue; }
      if (!st.isFile() || !TEXT_FILE.test(name)) continue;
      if (st.size > MAX_FILE) { tooLarge.push(relative(dir, p)); continue; }
      files++;
      readFileSync(p, "utf8").split("\n").forEach((line, i) => {
        const kinds = sweepText(line);
        if (kinds.length) findings.push({ where: relative(dir, p), row: i + 1, kinds });
      });
    }
  };
  walk(dir);
  return { files, tooLarge, findings };
}
