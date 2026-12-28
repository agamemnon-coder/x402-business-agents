// What was ended on a company's own runner, kept outside its machine (checklist P07-023; src/ops/endedKept.ts,
// src/cloudsync/ended.ts): a stolen or burnt computer and an old backup bring back no removed passkey, revoked agent or
// payment that was taken back. The runner sends its list with the sync and reads it back when it starts on a machine that
// has none. Only ever added to, by tenant and by ledger; a line that differs from the one kept is refused, never written.
import { z } from "zod";
import { ENDED_KINDS, endedRefusal, type EndedLine } from "../../src/lib/endedLine.js";
import type { Sql } from "./store.js";

export const RUNNER_ENDED_TABLE = "CREATE TABLE IF NOT EXISTS runner_ended (tenant_id TEXT NOT NULL, ledger TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), kind TEXT NOT NULL, ref TEXT NOT NULL, at TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY (tenant_id, ledger, n))";
const SHA = z.string().regex(/^[0-9a-f]{64}$/);
export const RunnerEnded = z.object({
  ledger: SHA,
  lines: z.array(z.object({ n: z.number().int().min(1), kind: z.enum(ENDED_KINDS), ref: z.string().min(1).max(400), at: z.string().max(40), prev: SHA, hash: SHA }).strict()).min(1).max(1000),
}).strict();
export type RunnerEnded = z.infer<typeof RunnerEnded>;

const COLUMNS = "n, kind, ref, at, prev, hash";
const headOf = async (sql: Sql, tenantId: string, ledger: string): Promise<{ n: number; hash: string }> =>
  await sql.first<{ n: number; hash: string }>("SELECT n, hash FROM runner_ended WHERE tenant_id = ? AND ledger = ? ORDER BY n DESC LIMIT 1", [tenantId, ledger]) ?? { n: 0, hash: ledger };

/** Adds the lines this list does not have yet; the last line kept, or why nothing was written. */
export async function keepRunnerEnded(sql: Sql, tenantId: string, b: RunnerEnded, now: Date): Promise<{ n: number; hash: string } | { error: string }> {
  await sql.exec(RUNNER_ENDED_TABLE);
  const head = await headOf(sql, tenantId, b.ledger), first = b.lines[0]!.n;
  const had = await sql.all<EndedLine>(`SELECT ${COLUMNS} FROM runner_ended WHERE tenant_id = ? AND ledger = ? AND n >= ? AND n < ?`, [tenantId, b.ledger, first, first + b.lines.length]);
  const kept = new Map(had.map((l) => [l.n, l.hash]));
  if (b.lines.some((l) => l.n <= head.n && kept.get(l.n) !== l.hash)) return { error: "this list says something else than the one kept here: nothing was written" };
  const fresh = b.lines.filter((l) => l.n > head.n), no = await endedRefusal(b.ledger, fresh, head);
  if (no) return { error: `${no}: nothing was written` };
  // Two runners at once: the second one's first line is there already, and its whole batch is refused.
  if (fresh.length) await sql.batch(fresh.map((l) => ({ sql: `INSERT INTO runner_ended (tenant_id, ledger, ${COLUMNS}, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, params: [tenantId, b.ledger, l.n, l.kind, l.ref, l.at, l.prev, l.hash, now.toISOString()] })));
  const last = fresh.at(-1);
  return last ? { n: last.n, hash: last.hash } : head;
}

/** The lines after number `after`, and the last one kept. */
export async function runnerEnded(sql: Sql, tenantId: string, ledger: string, after: number): Promise<{ items: EndedLine[]; n: number; hash: string }> {
  await sql.exec(RUNNER_ENDED_TABLE);
  return { items: await sql.all<EndedLine>(`SELECT ${COLUMNS} FROM runner_ended WHERE tenant_id = ? AND ledger = ? AND n > ? ORDER BY n LIMIT 1000`, [tenantId, ledger, after]), ...await headOf(sql, tenantId, ledger) };
}
