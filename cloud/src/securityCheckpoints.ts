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
//   the key         the company's own security-checkpoint key (./pqSigning.ts), derived from PURSER_CLOUD_CHECKPOINT_KEY
//                   (and, during its rotation, from PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS). The newest checkpoint must
//                   verify under one of those (a chain a writer of D1 signed with a key of its own is refused). Each
//                   older one verifies under the key it names and is bound to the newest by the `prev` hashes the
//                   newest's own signature covers: no key of this cloud ever signs after a checkpoint it did not
//                   verify (below), so an older key in the chain is one this cloud used before a rotation.
//   hand-over       since the ML-DSA half can have a secret of its own (26 Dec, ./pqSigning.ts): the next run after it is
//                   set makes one checkpoint more, signed by the key the chain is under, whose `rotate_to` names the new
//                   key. From the first such checkpoint on, a chain is only ever under the key it was last handed to:
//                   any other key's checkpoint is refused (not_handed_over), the one before included.
//   no laundering   before it extends the chain, the job verifies the whole of it; a chain or event that does not
//                   verify is never signed over: the run is refused, logged (security_checkpoint_refused), a tamper
//                   alarm in the platform's log and a security event of the company. A first checkpoint is made only
//                   when the company has none and never had one (no security.checkpoint_signed event).
//   outside the DB  each checkpoint made is also a security event of the company (security.checkpoint_signed: its n
//                   and id), which ./evidenceSink.ts forwards to the company's evidence sink and signed webhook: a copy
//                   of every signed head outside Purser's database. Checkpoints deleted while those events remain are
//                   refused (checkpoint_missing); and with no checkpoint left while one was recorded, nothing is "ok".
//   periodic        the Worker's daily job (./worker.ts) checkpoints each company that has events since its last
//                   checkpoint, or none in a day.
//
// What Purser Cloud alone does not stop: a writer of D1 who deletes the newest checkpoints together with every event
// after the one left (their security.checkpoint_signed records included): the chain then ends earlier, and verifies;
// or who deletes all of a company's checkpoints and security events: it starts afresh. Only the copies outside (the
// evidence sink, the webhook's receiver) show either; the engine's audit anchors carry the same limit
// (./engine/checkpoints.ts). Without the secret no checkpoint is made, and GET /v1/pq says so.
//
// Every statement names the company (tenant_id = ?), but the daily job's list of companies to checkpoint, the
// platform's; each checkpoint it then makes names its company again.
import { createHash } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { oncePerDb } from "./oncePerDb.js";
import { COMPOSITE_SCHEME, isCompositeKey, publicOf, verifyComposite, type CompositeKey, type CompositeSigner } from "../../src/crypto/compositeSig.js";
import { logEvent } from "./log.js";
import { cloudPqReady, companySigner, companyVerifyKeys, pqApart, signerBefore } from "./pqSigning.js";
import { recordFinding } from "./securityLog.js";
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
  /** The key this chain is under from the next checkpoint on. */
  rotate_to?: CompositeKey;
}
interface Row { n: number; id: string; at: string; events: number; head: string; statement: string; sig_ed25519: string; sig_ml_dsa_65: string; key_id: string }
interface EventRow { id: string; at: string; kind: string; actor: string; detail_json: string }

const enc = new TextEncoder();
const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
const statementBytes = (s: Statement) => enc.encode(jcs(s as unknown as Json));
const eventHash = (prev: string, e: EventRow) => sha256Hex(prev + jcs({ id: e.id, at: e.at, kind: e.kind, actor: e.actor, detail_json: e.detail_json }));

const table = oncePerDb([SECURITY_CHECKPOINTS_TABLE]);

const rowsOf = async (sql: Sql, tenantId: string) =>
  sql.all<Row>("SELECT n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id FROM security_checkpoints WHERE tenant_id = ? ORDER BY n", [tenantId]);
const latestOf = async (sql: Sql, tenantId: string) =>
  sql.first<Row>("SELECT n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id FROM security_checkpoints WHERE tenant_id = ? ORDER BY n DESC LIMIT 1", [tenantId]);

/** The company's events after the first `skip`, in rowid order (at most `limit`). */
const eventsAfter = (sql: Sql, tenantId: string, skip: number, limit: number) =>
  sql.all<EventRow>("SELECT id, at, kind, actor, detail_json FROM security_events WHERE tenant_id = ? ORDER BY rowid LIMIT ? OFFSET ?", [tenantId, limit, skip]);

/** The chain's head after `from` (events, head) over the company's events that follow it, read in pages. */
async function extend(sql: Sql, tenantId: string, from: { events: number; head: string }, upTo?: number): Promise<{ events: number; head: string; others: number }> {
  let { events, head } = from;
  let others = 0;
  for (;;) {
    const want = upTo === undefined ? 500 : Math.min(500, upTo - events);
    if (want <= 0) break;
    const page = await eventsAfter(sql, tenantId, events, want);
    for (const e of page) { head = eventHash(head, e); if (e.kind !== CHECKPOINT_EVENT) others++; }
    events += page.length;
    if (page.length < want) break;
  }
  return { events, head, others };
}

/** The security event each checkpoint made is recorded as (forwarded outside: ./evidenceSink.ts). */
export const CHECKPOINT_EVENT = "security.checkpoint_signed";
export type MakeOutcome = { made: true; n: number; id: string; events: number } | { made: false; reason: "no_key" | "not_due" | "raced" | "refused"; problem?: { n: number; code: string; why: string } };

/** The refusal of a run: an error line, a tamper alarm in the platform's log, a security event of the company (once a day). Never throws. */
async function refuseRun(sql: Sql, tenantId: string, problem: { n: number; code: string; why: string }, now: Date): Promise<void> {
  logEvent("error", "security_checkpoint_refused", { tenant: tenantId, n: problem.n, code: problem.code });
  await recordFinding(sql, { tenant: tenantId, what: "security_checkpoint_refused", key: { n: problem.n, code: problem.code }, event: { kind: "tamper.alarm", tenant: tenantId, actor: "purser", detail: { what: "security_checkpoint_refused", n: problem.n, code: problem.code } } }, now);
  try {
    await sql.run("INSERT OR IGNORE INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)", [tenantId, `se_cp_refused_${now.toISOString().slice(0, 10)}`.replace(/[^A-Za-z0-9_]/g, "x"), now.toISOString(), "security.checkpoint_refused", "purser",
      JSON.stringify({ n: problem.n, code: problem.code, what: "the company's security events or their signed checkpoints were changed: no checkpoint is signed over them until this is looked into" })]);
  } catch { /* the error line and the alarm stand */ }
}

/**
 * A checkpoint of the company's events now, chained to its last. `force`: even with no new event and the last one
 * younger than a day (a run by hand). Refused without the signing secret (no_key: nothing is signed weaker).
 */
export async function makeSecurityCheckpoint(sql: Sql, tenantId: string, now: Date, o: { force?: boolean } = {}): Promise<MakeOutcome> {
  if (!TENANT.test(tenantId)) throw new Error("not a company id");
  const signer = companySigner(tenantId, "securityCheckpoint");
  if (!signer) return { made: false, reason: "no_key" };
  await table(sql);
  // Never signed over what does not verify (no laundering): the chain as it stands first.
  const v = await verifySecurityCheckpoints(sql, tenantId);
  if (v.state !== "ok" && v.state !== "none") {
    const problem = v.problem ?? { n: 0, code: v.state, why: "the chain does not verify" };
    await refuseRun(sql, tenantId, problem, now);
    return { made: false, reason: "refused", problem };
  }
  const last = await latestOf(sql, tenantId);
  // The checkpoint built on must be the one just verified: a row written between the check and this read (a forged n+1)
  // is never signed over; the next run verifies again.
  const checked = v.latest;
  // The id is the statement's SHA-256, checked by the verification: matching it pins the whole statement (head, prev, signer).
  if ((last?.n ?? null) !== (checked?.n ?? null) || (last && checked && (last.id !== checked.id || last.head !== checked.head))) {
    return { made: false, reason: "raced" };
  }
  // The chain is under another of this cloud's keys: that one hands it over first (a chain never handed over goes on as before).
  const under = v.under && v.under.key_id !== signer.key_id && (pqApart() || v.handed) ? signerBefore(tenantId, "securityCheckpoint", v.under.key_id) : null;
  const next = await extend(sql, tenantId, checked ? { events: checked.events, head: checked.head } : { events: 0, head: GENESIS });
  if (under) {
    const over = await write(sql, tenantId, last, next, under, now, signer);
    if (!over.made) return over;
    const then = await makeSecurityCheckpoint(sql, tenantId, now, o);
    return then.made || then.reason === "refused" ? then : over;
  }
  // New events other than the record of the last checkpoint itself (which the next one covers, whenever it comes).
  const fresh = next.others > 0;
  const old = !last || now.getTime() - Date.parse(last.at) >= SECURITY_CHECKPOINT_EVERY_MS;
  if (!o.force && !fresh && !(old && next.events > 0)) return { made: false, reason: "not_due" };
  return write(sql, tenantId, last, next, signer, now);
}

/** Signs and stores the next checkpoint. `to`: it hands the chain over to that key. */
async function write(sql: Sql, tenantId: string, last: Row | null, next: { events: number; head: string }, signer: CompositeSigner, now: Date, to?: CompositeKey): Promise<MakeOutcome> {
  const st: Statement = {
    schema: SECURITY_CHECKPOINT_SCHEMA, tenant_id: tenantId, n: (last?.n ?? 0) + 1, prev: last?.id ?? null, events: next.events, head: next.head, at: now.toISOString(),
    sig_scheme: COMPOSITE_SCHEME, signer: publicOf(signer), ...(to ? { rotate_to: publicOf(to) } : {}),
  };
  const bytes = statementBytes(st);
  const id = createHash("sha256").update(bytes).digest("hex");
  const sig = signer.sign("securityCheckpoint", bytes);
  // n is the primary key with the company: two makers at once, one wins and the other changes nothing.
  const r = await sql.run("INSERT INTO security_checkpoints (tenant_id, n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, n) DO NOTHING",
    [tenantId, st.n, id, st.at, st.events, st.head, new TextDecoder().decode(bytes), sig.ed25519, sig.ml_dsa_65, signer.key_id]);
  if (r.changes !== 1) return { made: false, reason: "raced" };
  // A copy outside the database: the evidence sink and the signed webhook get it as a security event.
  await sql.run("INSERT OR IGNORE INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)",
    [tenantId, `se_cp_${st.n}_${id.slice(0, 16)}`, st.at, CHECKPOINT_EVENT, "purser", JSON.stringify({ n: st.n, id, events: st.events, head: st.head, key_id: signer.key_id, ...(to ? { rotate_to: to.key_id } : {}) })]);
  return { made: true, n: st.n, id, events: st.events };
}

export interface CheckpointVerdict {
  /** True only for a chain that verifies and covers something (or a company with no events and none recorded). */
  ok: boolean;
  /** none: no checkpoint yet (never one made); no_key: this cloud cannot say which key is its own (the secret is unset). */
  state: "ok" | "none" | "no_key" | "refused";
  checkpoints: number;
  latest: { n: number; id: string; head: string; at: string; events: number; key_id: string; sig_scheme: string } | null;
  /** The key the chain is under now, and whether it was ever handed over by a checkpoint. */
  under?: CompositeKey;
  handed?: boolean;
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
  const own = companyVerifyKeys(tenantId, "securityCheckpoint");
  const isOwn = (k: CompositeKey) => own.some((o) => o.ed25519 === k.ed25519 && o.ml_dsa_65 === k.ml_dsa_65);
  // Every checkpoint ever made is recorded as a security event (and forwarded outside): each must still be stored.
  const recorded = new Map<number, string>();
  for (const e of await sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = ?", [tenantId, CHECKPOINT_EVENT])) {
    try { const d = JSON.parse(e.detail_json) as { n?: unknown; id?: unknown }; if (typeof d.n === "number" && Number.isSafeInteger(d.n) && typeof d.id === "string" && /^[0-9a-f]{64}$/.test(d.id)) recorded.set(d.n, d.id); } catch { /* not one */ }
  }
  const refuse = (r: Pick<Row, "n">, code: string, why: string, latest: CheckpointVerdict["latest"]): CheckpointVerdict =>
    ({ ok: false, state: "refused", checkpoints: rows.length, latest, uncovered: Math.max(0, total - (latest?.events ?? 0)), problem: { n: r.n, code, why } });
  if (!rows.length) {
    if (recorded.size) return refuse({ n: Math.max(...recorded.keys()) }, "checkpoint_missing", `checkpoint ${Math.max(...recorded.keys())} was made (its security event says so), but no checkpoint is stored: they were deleted`, null);
    // No checkpoint yet: "ok" only when there is nothing to cover; events with none signed are not protected.
    return { ok: own.length > 0 && total === 0, state: own.length ? "none" : "no_key", checkpoints: 0, latest: null, uncovered: total };
  }
  let prev: { id: string | null; events: number; head: string; n: number } = { id: null, events: 0, head: GENESIS, n: 0 };
  let latest: CheckpointVerdict["latest"] = null, under: CompositeKey | null = null;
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
    if (under && (under.ed25519 !== st.signer.ed25519 || under.ml_dsa_65 !== st.signer.ml_dsa_65)) return refuse(r, "not_handed_over", `checkpoint ${r.n} is signed by key ${st.signer.key_id}, but the chain was handed over to ${under.key_id}`, latest);
    if (st.rotate_to !== undefined && !isCompositeKey(st.rotate_to)) return refuse(r, "unreadable", `checkpoint ${r.n} hands over to what is no key`, latest);
    under = st.rotate_to ?? under;
    if (!Number.isSafeInteger(st.events) || st.events < prev.events) return refuse(r, "events", `checkpoint ${r.n} covers fewer events than the one before`, latest);
    const h = await extend(sql, tenantId, { events: prev.events, head: prev.head }, st.events);
    if (h.events !== st.events) return refuse(r, "events_missing", `checkpoint ${r.n} covers ${st.events} events, but only ${h.events} are stored: events were deleted`, latest);
    if (h.head !== st.head) return refuse(r, "events_changed", `the events checkpoint ${r.n} covers no longer hash to its signed head: one was changed, removed or slipped in`, latest);
    latest = { n: st.n, id, head: st.head, at: st.at, events: st.events, key_id: st.signer.key_id, sig_scheme: st.sig_scheme };
    prev = { id, events: st.events, head: st.head, n: st.n };
  }
  const last = rows[rows.length - 1]!;
  const lastSt = JSON.parse(last.statement) as Statement;
  for (const [n, id] of recorded) {
    const r = rows.find((x) => x.n === n);
    if (!r || r.id !== id) return refuse({ n }, "checkpoint_missing", `checkpoint ${n} was made with id ${id.slice(0, 16)} (its security event says so), but ${r ? "another is stored in its place" : "it is no longer stored"}`, latest);
  }
  if (!own.length) return { ok: false, state: "no_key", checkpoints: rows.length, latest, uncovered: Math.max(0, total - prev.events) };
  const stands = under ?? lastSt.signer;
  if (!isOwn(stands)) return refuse(last, "not_own_key", `the newest checkpoint ${under ? "is under" : "is signed by"} key ${stands.key_id}, not by this cloud's key for the company (${own.map((k) => k.key_id).join(" or ")})`, latest);
  return { ok: true, state: "ok", checkpoints: rows.length, latest, under: stands, handed: under !== null, uncovered: Math.max(0, total - prev.events) };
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

// GET /v1/pq reads the verdict on every page view: kept for a few minutes per company while neither its newest
// checkpoint nor its count of events changed (a full check walks every event).
const VERDICT_KEEP_MS = 5 * 60_000;
const verdicts = new Map<string, { key: string; at: number; v: CheckpointVerdict }>();

/** verifySecurityCheckpoints, reused for up to five minutes while the company's newest checkpoint and event count stay as they were. */
export async function securityCheckpointVerdict(sql: Sql, tenantId: string, now: Date): Promise<CheckpointVerdict> {
  if (!TENANT.test(tenantId)) throw new Error("not a company id");
  await table(sql);
  const last = await latestOf(sql, tenantId);
  const total = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ?", [tenantId]))?.n ?? 0;
  const key = `${last?.n ?? 0}|${last?.id ?? ""}|${last?.sig_ml_dsa_65.length ?? 0}|${total}|${companyVerifyKeys(tenantId, "securityCheckpoint").map((k) => k.key_id).join(",")}`;
  const hit = verdicts.get(tenantId);
  if (hit && hit.key === key && now.getTime() - hit.at < VERDICT_KEEP_MS) return hit.v;
  const v = await verifySecurityCheckpoints(sql, tenantId);
  verdicts.set(tenantId, { key, at: now.getTime(), v });
  while (verdicts.size > 512) verdicts.delete(verdicts.keys().next().value!);
  return v;
}
