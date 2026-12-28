// The record of a possible data leak: one line per thing that happened, only added to. Every line carries the hash of
// the one before it, a database trigger refuses a change or a delete, and what is on record stays when somebody would
// rather it did not (GDPR Art. 33(5): the supervisor reads this). No personal data in it: ids, numbers, times and the
// owner's own words, which ./desk.ts refuses when they hold an address, an account number, a phone number or a key.
// Also the notices the owner chose to show a company (breach_notices): that company's row, read through TenantDb only.
import { sha256Hex } from "../crypto.js";
import { oncePerDb } from "../oncePerDb.js";
import type { Sql } from "../store.js";
import type { TenantDb } from "../tenant.js";
import type { Event } from "../../../src/breach/cases.js";
import type { Shown } from "../../../src/breach/papers.js";

/** Word for word the statements of cloud/migrations/0099_breach_desk.sql (test/breach-desk.test.ts holds them equal). */
export const BREACH_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS breach_events (case_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), at TEXT NOT NULL, by_admin TEXT NOT NULL, kind TEXT NOT NULL, tenant_id TEXT, body_json TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (case_id, n))",
  "CREATE TRIGGER IF NOT EXISTS breach_events_no_update BEFORE UPDATE ON breach_events BEGIN SELECT RAISE(ABORT, 'breach_events is append-only'); END",
  "CREATE TRIGGER IF NOT EXISTS breach_events_no_delete BEFORE DELETE ON breach_events BEGIN SELECT RAISE(ABORT, 'breach_events is append-only'); END",
];
const table = oncePerDb(BREACH_SCHEMA);
const GENESIS = "0".repeat(64);

interface Row { case_id: string; n: number; at: string; by_admin: string; kind: string; tenant_id: string | null; body_json: string; prev_hash: string; hash: string }
const hashOf = (r: Omit<Row, "hash">) => sha256Hex(["purser/breach-event/v1", r.prev_hash, r.case_id, r.n, r.at, r.by_admin, r.kind, r.tenant_id ?? "", r.body_json].join("\n"));

type Body = Event extends infer E ? (E extends Event ? Omit<E, "n" | "at" | "by"> : never) : never;
/** An event before it has its number, time and author. */
export type NewEvent = Body;

const conflict = (e: unknown) => /UNIQUE|PRIMARY KEY|constraint/i.test(e instanceof Error ? e.message : String(e));

async function write(sql: Sql, id: string, by: string, now: Date, e: NewEvent, last: { n: number; hash: string }): Promise<Event> {
  const { kind, ...rest } = e;
  const row = { case_id: id, n: last.n + 1, at: now.toISOString(), by_admin: by, kind, tenant_id: "tenant" in rest && typeof rest.tenant === "string" ? rest.tenant : null, body_json: JSON.stringify(rest), prev_hash: last.hash };
  await sql.run("INSERT INTO breach_events (case_id, n, at, by_admin, kind, tenant_id, body_json, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [row.case_id, row.n, row.at, row.by_admin, row.kind, row.tenant_id, row.body_json, row.prev_hash, await hashOf(row)]);
  return { ...e, n: row.n, at: row.at, by } as Event;
}

/** Adds one line at the end; two at the same moment both land, one after the other. */
export async function append(sql: Sql, id: string, by: string, now: Date, e: NewEvent): Promise<Event> {
  await table(sql);
  for (let i = 0; ; i++) {
    const last = await sql.first<{ n: number; hash: string }>("SELECT n, hash FROM breach_events WHERE case_id = ? ORDER BY n DESC LIMIT 1", [id]);
    if (!last) throw new Error(`no case ${id}`);
    try { return await write(sql, id, by, now, e, last); } catch (x) { if (i >= 5 || !conflict(x)) throw x; }
  }
}

/** A new case with its first line: BR-YYYY-NNN, or DR-YYYY-NNN for practice, the next free number of the year. */
export async function openCase(sql: Sql, by: string, now: Date, e: Extract<NewEvent, { kind: "opened" }>): Promise<string> {
  await table(sql);
  const head = `${e.drill ? "DR" : "BR"}-${now.getUTCFullYear()}-`;
  for (let i = 0; ; i++) {
    const last = await sql.first<{ id: string | null }>("SELECT MAX(case_id) AS id FROM breach_events WHERE n = 1 AND case_id LIKE ?", [`${head}%`]);
    const id = head + String(Number(last?.id?.slice(head.length) ?? 0) + 1).padStart(3, "0");
    try { await write(sql, id, by, now, e, { n: 0, hash: GENESIS }); return id; } catch (x) { if (i >= 5 || !conflict(x)) throw x; }
  }
}

/** A case's lines in order, and whether every one is still as it was written. Null: no such case. */
export async function readCase(sql: Sql, id: string): Promise<{ events: Event[]; intact: boolean; head: string } | null> {
  await table(sql);
  const rows = await sql.all<Row>("SELECT case_id, n, at, by_admin, kind, tenant_id, body_json, prev_hash, hash FROM breach_events WHERE case_id = ? ORDER BY n", [id]);
  if (!rows.length) return null;
  let prev = GENESIS, intact = true;
  for (const [i, r] of rows.entries()) { if (r.n !== i + 1 || r.prev_hash !== prev || (await hashOf(r)) !== r.hash) intact = false; prev = r.hash; }
  return { events: rows.map((r) => ({ ...(JSON.parse(r.body_json) as object), kind: r.kind, n: r.n, at: r.at, by: r.by_admin }) as Event), intact, head: prev };
}

export async function caseIds(sql: Sql, limit = 50): Promise<string[]> {
  await table(sql);
  return (await sql.all<{ case_id: string }>("SELECT case_id FROM breach_events WHERE n = 1 ORDER BY at DESC, case_id DESC LIMIT ?", [limit])).map((r) => r.case_id);
}

/** The cases this company was put in, practice too, the newest first. */
export async function caseIdsOf(sql: Sql, tenantId: string): Promise<string[]> {
  await table(sql);
  return (await sql.all<{ case_id: string }>("SELECT DISTINCT case_id FROM breach_events WHERE tenant_id = ? AND kind = 'company' ORDER BY case_id DESC", [tenantId])).map((r) => r.case_id);
}

// ---- What a company is shown ------------------------------------------------------------------------------------------

export interface NoticeRow { case_id: string; version: number; at: string; body_json: string }

/** The notice as the owner showed it: a new version beside the older ones, never over them. */
export async function showNotice(db: TenantDb, body: Shown, now: Date): Promise<{ version: number; sha256: string }> {
  const old = await db.select<NoticeRow>("breach_notices", { case_id: body.case }, { order: ["version"], desc: true, limit: 1 });
  const version = (old[0]?.version ?? 0) + 1, text = JSON.stringify(body);
  await db.apply([db.insert("breach_notices", { case_id: body.case, version, at: now.toISOString(), body_json: text })]);
  return { version, sha256: await sha256Hex(text) };
}

/** The newest version of each notice this company was shown; nothing about any other company can be in it. */
export async function noticesOf(db: TenantDb): Promise<(Omit<NoticeRow, "body_json"> & { body: Shown })[]> {
  const rows = await db.select<NoticeRow>("breach_notices", {}, { order: ["at", "version"], desc: true, limit: 200 });
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.case_id) && seen.add(r.case_id)).map(({ body_json, ...r }) => ({ ...r, body: JSON.parse(body_json) as Shown }));
}
