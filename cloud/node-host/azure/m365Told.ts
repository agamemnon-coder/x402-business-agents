// What Microsoft 365 did not bring or did not take, told to every owner (./m365Mail.ts, ./m365Files.ts): an invoice that does not come is
// one nobody in the company sees, and the count on the Connections page is only for who looks there. Once a day at most for each kind.
import { bump } from "../../src/auth.js";
import { logEvent } from "../../src/log.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../../src/ownerNotice.js";
import type { Sql } from "../../src/store.js";

/** What passes at Microsoft is waited for this many times more, once an hour: two weeks. */
export const HOURLY_TRIES = 14 * 24;

/** Of a mail or a file the owners were not told of yet: that it is late, or that it is given up. Empty again once they were, or once it came in. */
export const TO_TELL = "to_tell TEXT";
export type ToTell = "waits" | "given_up";
/** A server that made these tables before gets the column, once. */
export async function toTellColumn(sql: Sql, table: Told["table"]): Promise<void> {
  if (await sql.first("SELECT 1 AS x FROM pragma_table_info(?) WHERE name = 'to_tell'", [table])) return;
  // Two servers at once: the second finds it there.
  try { await sql.run(`ALTER TABLE ${table} ADD COLUMN ${TO_TELL}`); } catch (e) { if (!/duplicate column/i.test(e instanceof Error ? e.message : "")) throw e; }
}

/** Which rows a notice is about: `where` is the program's own words, `params` its values. */
export interface Told { table: "m365_mail" | "m365_files"; where: string; params: string[] }

/**
 * Tells of every row the owners were not told of, in this run or before: one more that is late after the notice of a day is in the next day's.
 * `words`: what is said of so many. Counts and nothing else. Never throws: the run goes on, and the log has it.
 */
export async function tellMissed(d: { sql: Sql; tell: OwnerNoticeEnv }, tenantId: string, kind: `m365.${string}`, of: Told, words: (n: Record<ToTell, number>) => { say: string; detail: Record<string, string> }, now: Date): Promise<void> {
  try {
    const n = { waits: 0, given_up: 0 }, where = `tenant_id = ? AND to_tell IS NOT NULL AND ${of.where}`, params = [tenantId, ...of.params];
    for (const r of await d.sql.all<{ to_tell: ToTell; n: number }>(`SELECT to_tell, COUNT(*) AS n FROM ${of.table} WHERE ${where} GROUP BY to_tell`, params)) n[r.to_tell] = r.n;
    if (!n.waits && !n.given_up) return;
    if ((await bump(d.sql, `${kind}:${tenantId}`, Math.floor(now.getTime() / 86_400_000) * 86_400, 1)) !== 1) return;
    const { say, detail } = words(n);
    const { recorded } = await tellEveryOwner(d.tell, tenantId, { kind, actor: "purser", hook: `security.${kind.replace(".", "_")}`, detail, say: `${say}\n\nThis notice approves nothing and carries no link.` }, now);
    if (recorded) await d.sql.run(`UPDATE ${of.table} SET to_tell = NULL WHERE ${where}`, params);
  } catch (e) { logEvent("error", "m365_untold", { tenant: tenantId, kind, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
}
