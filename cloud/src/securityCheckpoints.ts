// Signed checkpoints over each company's security events (12 Dec 2026; docs/security/post-quantum.md): the events its
// owners read (security_events: sign-ins, keys, exports, recoveries, settings) are hash-chained in rowid order, and a
// checkpoint signs the chain's head with Ed25519 AND ML-DSA-65 (src/crypto/compositeSig.ts), naming the checkpoint
// before it. A row changed, removed or slipped in among those a checkpoint covers no longer hashes to its head; a
// checkpoint changed, or one with a signature stripped, is refused; a checkpoint cut out of the chain breaks the link of
// the one after it.
//
//   the chain       h_0 = 64 zeros; h_i = SHA-256(h_{i-1} ‖ JCS({id, at, kind, actor, detail_json})) of the company's
//                   events in rowid order. A checkpoint covers the first `events` of them and states h_events.
//   the statement   JCS of { schema, tenant_id, n, prev (the id of checkpoint n-1, or null), events, head, at,
//                   sig_scheme, signer (its composite public key) }; its id is SHA-256 of that, hex. Both signatures
//                   are over the statement's bytes, under the context purser.cloud-security-checkpoint/v1.
//   the key         the company's own security-checkpoint key (./pqSigning.ts), derived from PURSER_CLOUD_CHECKPOINT_KEY;
//                   the newest checkpoint must be signed by the key this cloud derives now (one a writer of D1 made
//                   with a key of its own is refused); older ones by the key each names, linked by `prev`.
//   periodic        the Worker's daily job (./worker.ts) checkpoints each company that has events since its last
//                   checkpoint, or none in a day.
//
// What it does not stop: a writer of D1 deleting the newest checkpoints together with the events after the one left
// (the chain then ends earlier, and verifies). The engine's audit anchors carry the same limit (./engine/checkpoints.ts).
// Without the secret no checkpoint is made, and GET /v1/pq says so.
//
// Every statement names the company (tenant_id = ?), but the daily job's list of companies to checkpoint, the
// platform's; each checkpoint it then makes names its company again.
import { createHash } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { COMPOSITE_SCHEME, publicOf, verifyComposite, type CompositeKey } from "../../src/crypto/compositeSig.js";
import { logEvent } from "./log.js";
import { cloudPqReady, companySigner } from "./pqSigning.js";
import type { Sql } from "./store.js";

export const SECURITY_CHECKPOINT_SCHEMA = "purser.security-events-checkpoint/v1";
/** A company with events gets a checkpoint at least this often from the daily job (more often when it has new events). */
export const SECURITY_CHECKPOINT_EVERY_MS = 24 * 3_600_000;
export const GENESIS = "0".repeat(64);
const TENANT = /^t_[A-Za-z0-9_-]{6,64}$/;

/** Also in cloud/migrations/0033_cloud_pq.sql and 0001_init.sql, for a database made before. */
export const SECURITY_CHECKPOINTS_TABLE = "CREATE TABLE IF NOT EXISTS security_checkpoints (tenant_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), id TEXT NOT NULL, at TEXT NOT NULL, events INTEGER NOT NULL CHECK (events >= 0), head TEXT NOT NULL, statement TEXT NOT NULL, sig_ed25519 TEXT NOT NULL, sig_ml_dsa_65 TEXT NOT NULL, key_id TEXT NOT NULL, PRIMARY KEY (tenant_id, n))";

export interface Statement {
  schema: typeof SECURITY_CHECKPOINT_SCHEMA; tenant_id: string; n: number; prev: string | null; events: number; head: string; at: string;
  sig_scheme: typeof COMPOSITE_SCHEME; signer: CompositeKey;
}
interface Row { n: number; id: string; at: string; events: number; head: string; statement: string; sig_ed25519: string; sig_ml_dsa_65: string; key_id: string }
interface EventRow { id: string; at: string; kind: string; actor: string; detail_json: string }

const enc = new TextEncoder();
const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
const statementBytes = (s: Statement) => enc.encode(jcs(s as unknown as Json));
const eventHash = (prev: string, e: EventRow) => sha256Hex(prev + jcs({ id: e.id, at: e.at, kind: e.kind, actor: e.actor, detail_json: e.detail_json }));

const ready = new WeakMap<Sql, Promise<void>>();
function table(sql: Sql): Promise<void> {
  let p = ready.get(sql);
  if (!p) { p = sql.run(SECURITY_CHECKPOINTS_TABLE).then(() => undefined).catch((e: unknown) => { ready.delete(sql); throw e; }); ready.set(sql, p); }
  return p;
}

const rowsOf = async (sql: Sql, tenantId: string) =>
  sql.all<Row>("SELECT n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id FROM security_checkpoints WHERE tenant_id = ? ORDER BY n", [tenantId]);
const latestOf = async (sql: Sql, tenantId: string) =>
  sql.first<Row>("SELECT n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id FROM security_checkpoints WHERE tenant_id = ? ORDER BY n DESC LIMIT 1", [tenantId]);

/** The company's events after the first `skip`, in rowid order (at most `limit`). */
const eventsAfter = (sql: Sql, tenantId: string, skip: number, limit: number) =>
  sql.all<EventRow>("SELECT id, at, kind, actor, detail_json FROM security_events WHERE tenant_id = ? ORDER BY rowid LIMIT ? OFFSET ?", [tenantId, limit, skip]);

/** The chain's head after `from` (events, head) over the company's events that follow it, read in pages. */
async function extend(sql: Sql, tenantId: string, from: { events: number; head: string }, upTo?: number): Promise<{ events: number; head: string }> {
  let { events, head } = from;
  for (;;) {
    const want = upTo === undefined ? 500 : Math.min(500, upTo - events);
    if (want <= 0) break;
    const page = await eventsAfter(sql, tenantId, events, want);
    for (const e of page) head = eventHash(head, e);
    events += page.length;
    if (page.length < want) break;
  }
  return { events, head };
}

export type MakeOutcome = { made: true; n: number; id: string; events: number } | { made: false; reason: "no_key" | "not_due" | "raced" };

/**
 * A checkpoint of the company's events now, chained to its last. `force`: even with no new event and the last one
 * younger than a day (a run by hand). Refused without the signing secret (no_key: nothing is signed weaker).
 */
export async function makeSecurityCheckpoint(sql: Sql, tenantId: string, now: Date, o: { force?: boolean } = {}): Promise<MakeOutcome> {
  if (!TENANT.test(tenantId)) throw new Error("not a company id");
  const signer = companySigner(tenantId, "securityCheckpoint");
  if (!signer) return { made: false, reason: "no_key" };
  await table(sql);
  const last = await latestOf(sql, tenantId);
  const next = await extend(sql, tenantId, last ? { events: last.events, head: last.head } : { events: 0, head: GENESIS });
  const fresh = next.events > (last?.events ?? 0);
  const old = !last || now.getTime() - Date.parse(last.at) >= SECURITY_CHECKPOINT_EVERY_MS;
  if (!o.force && !fresh && !(old && next.events > 0)) return { made: false, reason: "not_due" };
  const st: Statement = {
    schema: SECURITY_CHECKPOINT_SCHEMA, tenant_id: tenantId, n: (last?.n ?? 0) + 1, prev: last?.id ?? null, events: next.events, head: next.head, at: now.toISOString(),
    sig_scheme: COMPOSITE_SCHEME, signer: publicOf(signer),
  };
  const bytes = statementBytes(st);
  const id = createHash("sha256").update(bytes).digest("hex");
  const sig = signer.sign("securityCheckpoint", bytes);
  // n is the primary key with the company: two makers at once, one wins and the other changes nothing.
  const r = await sql.run("INSERT INTO security_checkpoints (tenant_id, n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, n) DO NOTHING",
    [tenantId, st.n, id, st.at, st.events, st.head, new TextDecoder().decode(bytes), sig.ed25519, sig.ml_dsa_65, signer.key_id]);
  if (r.changes !== 1) return { made: false, reason: "raced" };
  return { made: true, n: st.n, id, events: st.events };
}

export interface CheckpointVerdict {
  ok: boolean;
  /** none: no checkpoint yet; no_key: this cloud cannot say which key is its own (the secret is unset). */
  state: "ok" | "none" | "no_key" | "refused";
  checkpoints: number;
  latest: { n: number; at: string; events: number; key_id: string; sig_scheme: string } | null;
  /** Events written after the newest checkpoint: not yet covered by a signature. */
  uncovered: number;
  /** The first refusal: which checkpoint and why (a code and words). */
  problem?: { n: number; code: string; why: string };
}

/**
 * The company's checkpoints and events, from the first: each statement parses, names this company, links to the one
 * before, states the head its events hash to, and carries both signatures, verifying with the key it names; the newest
 * is signed by this cloud's own key for the company. Never throws on what the rows hold.
 */
export async function verifySecurityCheckpoints(sql: Sql, tenantId: string): Promise<CheckpointVerdict> {
  if (!TENANT.test(tenantId)) throw new Error("not a company id");
  await table(sql);
  const rows = await rowsOf(sql, tenantId);
  const total = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ?", [tenantId]))?.n ?? 0;
  const own = companySigner(tenantId, "securityCheckpoint");
  if (!rows.length) return { ok: !!own, state: own ? "none" : "no_key", checkpoints: 0, latest: null, uncovered: total };
  const refuse = (r: Row, code: string, why: string, latest: CheckpointVerdict["latest"]): CheckpointVerdict =>
    ({ ok: false, state: "refused", checkpoints: rows.length, latest, uncovered: Math.max(0, total - (latest?.events ?? 0)), problem: { n: r.n, code, why } });
  let prev: { id: string | null; events: number; head: string; n: number } = { id: null, events: 0, head: GENESIS, n: 0 };
  let latest: CheckpointVerdict["latest"] = null;
  for (const r of rows) {
    let st: Statement;
    try { st = JSON.parse(r.statement) as Statement; } catch { return refuse(r, "unreadable", `checkpoint ${r.n} is not JSON`, latest); }
    if (!st || typeof st !== "object" || st.schema !== SECURITY_CHECKPOINT_SCHEMA) return refuse(r, "unreadable", `checkpoint ${r.n} is not a ${SECURITY_CHECKPOINT_SCHEMA} statement`, latest);
    if (st.sig_scheme !== COMPOSITE_SCHEME) return refuse(r, "scheme", `checkpoint ${r.n} names ${JSON.stringify(st.sig_scheme ?? null).slice(0, 40)}, not ${COMPOSITE_SCHEME}: refused (no downgrade)`, latest);
    const bytes = statementBytes(st);
    const id = createHash("sha256").update(bytes).digest("hex");
    if (st.tenant_id !== tenantId || st.n !== r.n || id !== r.id || st.events !== r.events || st.head !== r.head || st.at !== r.at) return refuse(r, "changed", `checkpoint ${r.n}'s row does not match its signed statement (another company's, or changed)`, latest);
    if (st.n !== prev.n + 1 || st.prev !== prev.id) return refuse(r, "chain", `checkpoint ${r.n} does not link to checkpoint ${prev.n} (one was removed, replaced or slipped in)`, latest);
    const c = verifyComposite("securityCheckpoint", bytes, st.signer, { ed25519: r.sig_ed25519, ml_dsa_65: r.sig_ml_dsa_65 });
    if (!c.ok) return refuse(r, c.code, `checkpoint ${r.n}: ${c.why}`, latest);
    if (!Number.isSafeInteger(st.events) || st.events < prev.events) return refuse(r, "events", `checkpoint ${r.n} covers fewer events than the one before`, latest);
    const h = await extend(sql, tenantId, { events: prev.events, head: prev.head }, st.events);
    if (h.events !== st.events) return refuse(r, "events_missing", `checkpoint ${r.n} covers ${st.events} events, but only ${h.events} are stored: events were deleted`, latest);
    if (h.head !== st.head) return refuse(r, "events_changed", `the events checkpoint ${r.n} covers no longer hash to its signed head: one was changed, removed or slipped in`, latest);
    latest = { n: st.n, at: st.at, events: st.events, key_id: st.signer.key_id, sig_scheme: st.sig_scheme };
    prev = { id, events: st.events, head: st.head, n: st.n };
  }
  const last = rows[rows.length - 1]!;
  const lastSt = JSON.parse(last.statement) as Statement;
  if (!own) return { ok: false, state: "no_key", checkpoints: rows.length, latest, uncovered: Math.max(0, total - prev.events) };
  if (lastSt.signer.ed25519 !== own.ed25519 || lastSt.signer.ml_dsa_65 !== own.ml_dsa_65) return refuse(last, "not_own_key", `the newest checkpoint is signed by key ${lastSt.signer.key_id}, not by this cloud's key for the company (${own.key_id})`, latest);
  return { ok: true, state: "ok", checkpoints: rows.length, latest, uncovered: Math.max(0, total - prev.events) };
}

/** The daily job: a checkpoint for every company with events since its last one, or none in a day. Never throws. */
export async function runSecurityCheckpoints(sql: Sql, now: Date): Promise<{ made: number; failed: number }> {
  const out = { made: 0, failed: 0 };
  if (!cloudPqReady()) return out;
  await table(sql);
  const companies = await sql.all<{ tenant_id: string }>("SELECT DISTINCT tenant_id FROM security_events");
  for (const { tenant_id } of companies) {
    try { if ((await makeSecurityCheckpoint(sql, tenant_id, now)).made) out.made++; } catch (e) {
      out.failed++;
      logEvent("warn", "security_checkpoint_failed", { tenant: tenant_id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
  }
  return out;
}
