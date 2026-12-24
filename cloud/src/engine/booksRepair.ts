// The way back for a company whose books in the read model were written by somebody else (24 Dec 2026): a sync key had
// pushed an invoice over the engine's own, or a row onto the end of its chain, after which the engine's feed was refused
// for good. Only the platform asks for it: a named admin with a fresh passkey step-up and a reason
// (POST /v1/admin/tenants/{id}/books/repair). No sync key, no owner and no agent reaches it. It moves no money and
// touches nothing in the engine: the ledger is the truth here, and the read model is brought back to it.
//
// What it never does:
//   - throw a row away. A row it takes out is copied to books_set_aside in the same transaction, and a version it
//     replaces goes to object_history, as with any new version;
//   - take out a row the engine wrote. The chains are cut only after the last row both hold (the same hash), and a
//     supplier, invoice, payment or transaction only when the engine neither has it nor ever sent it (cloud_feed_sent);
//   - touch a runner's books. Without one shared chain row, or the engine's own mark, it is refused;
//   - run on an engine that is itself behind: its audit log broken, older than its last signed checkpoint, or without
//     the row it stood at when it last fed the books (./feedMark.ts HEADS_TABLE), as after a restore. Where no such row
//     was ever noted (books hit before 24 Dec 2026) it says "unknown", and the admin must state that the engine was not
//     restored; the owners are told that too;
//   - run twice. It takes the plan's own hash, over exactly the rows it takes out or replaces: once done there is
//     nothing left. More than PER_REPAIR rows go in parts, each with a plan and a hash of its own.
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { auditChainRefusal } from "../../../src/audit/intact.js";
import { checkpointHealth } from "../../../src/audit/checkpointer.js";
import { batchesFor } from "../../../src/cloudsync/client.js";
import type { DB } from "../../../src/db/open.js";
import { randomToken, sha256Hex } from "../crypto.js";
import type { Sql, SqlValue } from "../store.js";
import { SyncBatch, syncState } from "../sync.js";
import { WriteConflict, type Stmt, type TenantDb } from "../tenant.js";
import { holdsHead } from "../../../src/engine/feed.js";
import { engineWritesBooks, FED_TABLE, feedHead } from "./feedMark.js";

/** Every row a repair took out, as it stood, with the repair it belongs to; and each repair, by whom and why. */
export const SET_ASIDE_TABLE = "CREATE TABLE IF NOT EXISTS books_set_aside (tenant_id TEXT NOT NULL, repair_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, row_json TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, repair_id, kind, id))";
export const REPAIRS_TABLE = "CREATE TABLE IF NOT EXISTS books_repairs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, at TEXT NOT NULL, by_admin TEXT NOT NULL, reason TEXT NOT NULL, plan_sha256 TEXT NOT NULL, taken_out INTEGER NOT NULL, put_right INTEGER NOT NULL)";

/** The suppliers, invoices, payments and transactions one repair takes out or puts right: a few statements each, in one transaction. */
export const PER_REPAIR = 200;

type Kind = "vendors" | "invoices" | "payments" | "transactions";
const KINDS: readonly Kind[] = ["vendors", "invoices", "payments", "transactions"];
/** The columns the pages read beside the body, per table. */
const COLS: Record<Kind, readonly string[]> = {
  vendors: ["name", "status"],
  invoices: ["vendor", "invoice_no", "due_date", "currency", "total", "status", "doc_sha256", "received_at"],
  payments: ["status"],
  transactions: ["at", "rail", "direction", "currency", "moved", "reconciliation"],
};
/** What the repair also sets, and the daily look does not call wrong: it can lag behind without anybody's doing. */
const ALSO: Record<Kind, readonly string[]> = { vendors: ["updated_at"], invoices: ["updated_at"], payments: ["updated_at", "invoice_id"], transactions: ["sort_key"] };
type Stored = Record<string, string | number | null> & { id: string; version: number; body_sha256: string };
type Own = { cols: Record<string, SqlValue>; body_json: string; body_sha256: string };

export interface Wrong { kind: Kind; id: string; why: "foreign" | "differs" | "stamp" }
interface Comparison { wrong: Wrong[]; stored: Map<string, Stored>; own: Map<string, Own>; lagging: Wrong[] }
const has = (db: DB, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
const at = (kind: Kind, id: string) => `${kind}\n${id}`;

/** Every versioned row of the read model beside the engine's own: which ones the engine did not write, or not like that. */
export async function compareBooks(ledger: DB, tenant: TenantDb, now: Date): Promise<Comparison> {
  // No document is read and no chain row is made: only the versioned rows are asked for.
  const docs = has(ledger, "ap_documents") ? (ledger.prepare("SELECT sha256 FROM ap_documents").all() as { sha256: string }[]).map((d) => d.sha256) : [];
  const far = Number.MAX_SAFE_INTEGER, own = new Map<string, Own>(), stored = new Map<string, Stored>();
  for (const raw of batchesFor(ledger, { audit: { seq: far, hash: null }, ledger: { entry_id: far, hash: null }, documents: docs }, { now })) {
    const b = SyncBatch.parse(raw);
    for (const kind of KINDS) for (const r of b[kind] as ({ id: string; body: Record<string, unknown> } & Record<string, unknown>)[]) {
      const body_json = jcs(r.body as Json), cols: Record<string, SqlValue> = {};
      for (const c of [...COLS[kind], ...ALSO[kind]]) cols[c] = c === "sort_key" ? `${String(r.at)}|${r.id}` : typeof r[c] === "boolean" ? Number(r[c]) : (r[c] as SqlValue) ?? null;
      own.set(at(kind, r.id), { cols, body_json, body_sha256: await sha256Hex(body_json) });
    }
  }
  const sentBefore = has(ledger, "cloud_feed_sent") ? new Set((ledger.prepare("SELECT kind, id FROM cloud_feed_sent").all() as { kind: Kind; id: string }[]).map((r) => at(r.kind, r.id))) : new Set<string>();
  const wrong: Wrong[] = [], lagging: Wrong[] = [];
  for (const kind of KINDS) for (const s of await tenant.select<Stored>(kind, {}, { order: ["id"] })) {
    const key = at(kind, s.id), mine = own.get(key);
    stored.set(key, s);
    if (!mine) { if (!sentBefore.has(key)) wrong.push({ kind, id: s.id, why: "foreign" }); continue; }
    const stamp = s.updated_at, newest = String(mine.cols.updated_at ?? "") > now.toISOString() ? String(mine.cols.updated_at) : now.toISOString();
    if (s.body_sha256 !== mine.body_sha256 || COLS[kind].some((c) => s[c] !== mine.cols[c])) wrong.push({ kind, id: s.id, why: "differs" });
    // A stamp later than now keeps every version the engine sends from landing (../sync.ts versioned).
    else if (typeof stamp === "string" && stamp > newest) wrong.push({ kind, id: s.id, why: "stamp" });
    else if (ALSO[kind].some((c) => c !== "updated_at" && s[c] !== mine.cols[c])) lagging.push({ kind, id: s.id, why: "differs" });
  }
  return { wrong, stored, own, lagging };
}

/** The last row both chains hold: a hash chain that agrees at n agrees at every row before it. */
async function shared(own: (n: number) => string | null, cloud: (n: number) => Promise<string | null>, head: number): Promise<number> {
  let lo = 0, hi = head;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2), h = own(mid);
    if (h !== null && h === await cloud(mid)) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export interface BooksPlan {
  /** Rows of the chains the engine did not write: how many, and the last row that is its own. */
  audit_rows: { taken_out: number; kept_to: number }; ledger_entries: { taken_out: number; kept_to: number };
  /** Rows the engine never wrote (set aside), and rows of its own put back to what it holds (the first 50 of each). */
  foreign: { count: number; first: string[] }; put_right: { count: number; first: string[] };
  /** Documents there that the engine does not hold. Only counted: nothing of the books points at them and the repair leaves them. */
  other_documents: number;
  /** "known": the ledger holds the row it stood at when it last fed these books. "unknown": none was ever noted, so the admin must say it was not restored. */
  engine_head: "known" | "unknown";
  /** What the repair is asked with; null when there is nothing to repair. */
  plan_sha256: string | null;
}
export type RepairRefusal = { ok: false; code: "nothing_to_repair" | "runner_books" | "engine_behind" | "no_key_pushed" | "plan_changed" | "origin_unknown"; reason: string };
export type BooksRepaired = { ok: true; repair_id: string; plan: BooksPlan; taken_out: number; put_right: number; /** Rows left for a next repair, with a plan of its own. */ left: number };

const REFUSED: Record<RepairRefusal["code"], string> = {
  nothing_to_repair: "every supplier, invoice, payment, transaction and chain row in the read model is as the engine wrote it: there is nothing to repair",
  runner_books: "these books share no row with the engine's own ledger: a runner may have written them, and nothing is taken out of a runner's books",
  engine_behind: "the engine's own ledger may be the older one (its audit log, its last signed checkpoint or the row it last fed from does not agree with it, as after a restore): nothing is taken out of the read model",
  no_key_pushed: "no sync key ever pushed to this company, so the rows the engine does not hold were not pushed by one: nothing is taken out",
  origin_unknown: "it was never noted how far this engine had come when it last fed these books, so an engine restored to an older copy would look the same: look that up first, then send engine_not_restored: true",
  plan_changed: "the books are not what this plan was made for: read GET /v1/admin/tenants/{id}/books again",
};
const no = (code: RepairRefusal["code"]): RepairRefusal => ({ ok: false, code, reason: REFUSED[code] });

interface Found { plan: BooksPlan; heads: { audit: string; ledger: string }; cmp: Comparison; fix: Wrong[]; out: Wrong[] }

async function look(ledger: DB, tenant: TenantDb, sql: Sql, now: Date): Promise<Found | RepairRefusal> {
  const state = await syncState(tenant), id = tenant.tenantId;
  const one = (q: string, n: number) => (ledger.prepare(q).get(n) as { h: string } | undefined)?.h ?? null;
  const audit = await shared((n) => one("SELECT row_hash AS h FROM audit_log WHERE seq = ?", n), async (n) => (await tenant.one<{ row_hash: string }>("audit_rows", { seq: n }))?.row_hash ?? null, state.audit.seq);
  const entries = await shared((n) => one("SELECT entry_hash AS h FROM ledger_entries WHERE entry_id = ?", n), async (n) => (await tenant.one<{ entry_hash: string }>("ledger_entries", { entry_id: n }))?.entry_hash ?? null, state.ledger.entry_id);
  if (audit === 0 && !(await engineWritesBooks(sql, id))) return no("runner_books");
  if (auditChainRefusal(ledger) !== null || ["broken", "mismatch"].includes(checkpointHealth(ledger, now).state)) return no("engine_behind");
  const stood = await feedHead(sql, id);
  if (stood && !holdsHead(ledger, stood)) return no("engine_behind");
  const cmp = await compareBooks(ledger, tenant, now), tail = { audit: state.audit.seq - audit, ledger: state.ledger.entry_id - entries };
  const out = cmp.wrong.filter((w) => w.why === "foreign"), fix = [...cmp.wrong.filter((w) => w.why !== "foreign"), ...cmp.lagging];
  if ((tail.audit || tail.ledger || out.length) && !(await sql.first("SELECT 1 AS x FROM push_log WHERE tenant_id = ? AND id LIKE 'p\\_%' ESCAPE '\\' LIMIT 1", [id]))) return no("no_key_pushed");
  // Over the rows it takes out or replaces for being somebody else's, as they stand: the plan of one state fits no other.
  const nothing = !tail.audit && !tail.ledger && !cmp.wrong.length;
  const mark = (w: Wrong) => { const s = cmp.stored.get(at(w.kind, w.id))!; return `${w.kind} ${w.id} ${s.version} ${s.body_sha256}`; };
  const plan_sha256 = nothing ? null : await sha256Hex(jcs({ tenant: id, audit: [audit, state.audit.seq, state.audit.hash], ledger: [entries, state.ledger.entry_id, state.ledger.hash], out: out.map(mark), fix: fix.map(mark) } as unknown as Json));
  const held = new Set(has(ledger, "ap_documents") ? (ledger.prepare("SELECT sha256 FROM ap_documents").all() as { sha256: string }[]).map((d) => d.sha256) : []);
  const other_documents = (await sql.all<{ sha256: string }>("SELECT sha256 FROM documents WHERE tenant_id = ?", [id])).filter((d) => !held.has(d.sha256)).length;
  const list = (xs: Wrong[]) => ({ count: xs.length, first: xs.slice(0, 50).map((w) => `${w.kind} ${w.id}`) });
  return { cmp, fix, out, heads: { audit: state.audit.hash ?? "", ledger: state.ledger.hash ?? "" },
    plan: { audit_rows: { taken_out: tail.audit, kept_to: audit }, ledger_entries: { taken_out: tail.ledger, kept_to: entries }, foreign: list(out), put_right: list(fix), other_documents, engine_head: stood ? "known" : "unknown", plan_sha256 } };
}

/** What a repair would do now, or why none is done. Reads only. */
export async function planBooksRepair(ledger: DB, tenant: TenantDb, sql: Sql, now: Date): Promise<{ ok: true; plan: BooksPlan } | RepairRefusal> {
  const f = await look(ledger, tenant, sql, now);
  return "plan" in f ? { ok: true, plan: f.plan } : f;
}

/** Repairs the read model as the plan of that hash says, in one transaction; the caller feeds it again after. */
export async function repairBooks(ledger: DB, tenant: TenantDb, sql: Sql, a: { by: string; reason: string; plan_sha256: string; engine_not_restored?: boolean | undefined }, now: Date): Promise<BooksRepaired | RepairRefusal> {
  for (const t of [FED_TABLE, SET_ASIDE_TABLE, REPAIRS_TABLE]) await sql.run(t);
  const f = await look(ledger, tenant, sql, now);
  if (!("plan" in f)) return f;
  if (f.plan.plan_sha256 === null) return no("nothing_to_repair");
  if (f.plan.plan_sha256 !== a.plan_sha256) return no("plan_changed");
  if (f.plan.engine_head === "unknown" && !a.engine_not_restored) return no("origin_unknown");
  const all = [...f.out, ...f.fix], part = all.slice(0, PER_REPAIR), gone = part.filter((w) => w.why === "foreign").length;
  const id = tenant.tenantId, iso = now.toISOString(), repair_id = `br_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
  const { audit_rows: { kept_to: seq }, ledger_entries: { kept_to: entry } } = f.plan;
  const columns: Record<string, readonly string[]> = {
    audit_rows: ["seq", "ts", "actor", "event", "subject", "payload_json", "prev_hash", "row_hash"], ledger_entries: ["entry_id", "posting_date", "doc_date", "description", "entry_json", "prev_hash", "entry_hash"],
    ...Object.fromEntries(KINDS.map((k) => [k, ["id", ...new Set([...COLS[k], ...ALSO[k]]), "version", "body_json", "body_sha256"]])),
  };
  // A ledger entry's lines are in its own entry_json, so they are not set aside apart.
  const aside = (table: string, key: string, where: string, value: SqlValue): Stmt[] => [
    { sql: `INSERT INTO books_set_aside (tenant_id, repair_id, kind, id, row_json, at) SELECT tenant_id, ?, '${table}', CAST(${key} AS TEXT), json_object(${columns[table]!.map((c) => `'${c}', ${c}`).join(", ")}), ? FROM ${table} WHERE tenant_id = ? AND ${where}`, params: [repair_id, iso, id, value] },
    { sql: `DELETE FROM ${table} WHERE tenant_id = ? AND ${where}`, params: [id, value] },
  ];
  // A guard row: its NOT NULL column is empty, and the whole transaction fails, when the condition no longer holds.
  const guard = (cond: string, params: SqlValue[]): Stmt => ({ sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'books-repair' WHERE ${cond}), ?)`, params: [id, `r_${iso}_${randomToken(6)}`, ...params, iso] });
  const head = (table: string, col: string, hash: string) => `COALESCE((SELECT ${hash} FROM ${table} WHERE tenant_id = ? ORDER BY ${col} DESC LIMIT 1), '') = ?`;
  const stmts: Stmt[] = [
    guard(`${head("audit_rows", "seq", "row_hash")} AND ${head("ledger_entries", "entry_id", "entry_hash")}`, [id, f.heads.audit, id, f.heads.ledger]),
    // The books are the engine's from here on: a sync key's push that is still on its way writes nothing.
    { sql: "INSERT INTO engine_feeds (tenant_id, first_at) VALUES (?, ?) ON CONFLICT (tenant_id) DO NOTHING", params: [id, iso] },
    ...aside("audit_rows", "seq", "seq > ?", seq), { sql: "DELETE FROM ledger_lines WHERE tenant_id = ? AND entry_id > ?", params: [id, entry] }, ...aside("ledger_entries", "entry_id", "entry_id > ?", entry),
  ];
  for (const w of part) {
    const s = f.cmp.stored.get(at(w.kind, w.id))!;
    stmts.push(guard(`EXISTS (SELECT 1 FROM ${w.kind} WHERE tenant_id = ? AND id = ? AND version = ? AND body_sha256 = ?)`, [id, w.id, s.version, s.body_sha256]));
    if (w.why === "foreign") { stmts.push(...aside(w.kind, "id", "id = ?", w.id)); continue; }
    const mine = f.cmp.own.get(at(w.kind, w.id))!;
    // As ../sync.ts versioned does: the version it replaces stays in the history.
    stmts.push(tenant.insert("object_history", { kind: w.kind.slice(0, -1), id: w.id, version: s.version, body_json: s.body_json!, body_sha256: s.body_sha256, replaced_at: iso }),
      tenant.update(w.kind, { id: w.id }, { ...mine.cols, version: s.version + 1, body_json: mine.body_json, body_sha256: mine.body_sha256 }));
  }
  const taken = f.plan.audit_rows.taken_out + f.plan.ledger_entries.taken_out + gone, put_right = part.length - gone;
  stmts.push({ sql: "INSERT INTO books_repairs (id, tenant_id, at, by_admin, reason, plan_sha256, taken_out, put_right) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", params: [repair_id, id, iso, a.by, a.reason, a.plan_sha256, taken, put_right] });
  try { await tenant.apply(stmts); } catch (e) { if (e instanceof WriteConflict) return no("plan_changed"); throw e; }
  return { ok: true, repair_id, plan: f.plan, taken_out: taken, put_right, left: all.length - part.length };
}
