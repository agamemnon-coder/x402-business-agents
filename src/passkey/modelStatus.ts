// Which authenticator models the FIDO Metadata Service reports revoked or compromised, as the last verified BLOB said
// (P08-007, 25 Dec 2026). refreshMds (./pqSecurityKeyLeg.ts) keeps the list; whatever asks a key to approve reads it:
//
//   - a new approval by a key of such a model is refused (src/passkey/process.ts), it vouches for no other key
//     (src/engine/host.ts) and no key of it is enrolled (src/policy/deviceBound.ts);
//   - the execution guard refuses a signature made after the model was stopped (src/policy/signedApproval.ts); what was
//     signed before stands: the owner signed it with a key nobody doubted then;
//   - rejecting stays possible: it only ever stops a payment.
//
// The model is the AAGUID the key named at enrolment. With attestation "none" that is the key's own word, so it is only
// ever used to refuse, never to trust. Nothing is refused because the list is old or was never fetched: an unknown
// model and an unreachable service change nothing (./mdsFeed.ts tells the owner when the list is late).
//
// Who has the list: the ledger of the runner (npm run relay, ./mdsFeed.ts), one it was given by hand (npm run
// mds:refresh), and every company's engine in Purser Cloud, which takes it from the Cloud's own daily reading
// (cloud/src/keyModels.ts, cloud/src/engine/keyModelsLoad.ts; since 26 Dec 2026).

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { Alert } from "../ops/publicHealth.js";
import type { BadModel } from "./mds.js";
import { ZERO_AAGUID } from "./mdsWhere.js";
import { MODEL_STOPPED } from "../lib/modelStoppedWords.js";

export interface StoppedModel { aaguid: string; status: string; description: string | null; mds_no: number; since: string }

const hasTable = (db: DB, name: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
const has = (db: DB): boolean => hasTable(db, "mds_stopped_models");

export function ensureStoppedModels(db: DB): void {
  db.exec("CREATE TABLE IF NOT EXISTS mds_stopped_models (aaguid TEXT PRIMARY KEY, status TEXT NOT NULL, description TEXT, mds_no INTEGER NOT NULL, since TEXT NOT NULL)");
}

export function stoppedModels(db: DB): StoppedModel[] {
  return has(db) ? (db.prepare("SELECT * FROM mds_stopped_models ORDER BY aaguid").all() as StoppedModel[]) : [];
}

/**
 * Why a key of this model does not count, or null. `signedAt`: when it signed (the execution guard asks about a stored
 * signature); without it, a signature made now.
 */
export function stoppedModelRefusal(db: DB, aaguid: string | null | undefined, signedAt?: string): string | null {
  if (!aaguid || !has(db)) return null;
  const r = db.prepare("SELECT * FROM mds_stopped_models WHERE aaguid = ?").get(aaguid.toLowerCase()) as StoppedModel | undefined;
  if (!r || (signedAt !== undefined && Date.parse(signedAt) < Date.parse(r.since))) return null;
  return `${MODEL_STOPPED.en} (${r.description ?? r.aaguid}: ${r.status}, FIDO Metadata Service no ${r.mds_no})`;
}

/** Of a key in a list: the model that stopped it, in the FIDO Alliance's words. */
export interface ModelStopped { model: string; status: string }
export interface StoppedKey { label: string; credential_id: string; aaguid: string; status: string; description: string | null }
/** The company's keys in use whose model is stopped: approval passkeys and second keys, by label and id prefix. */
export function stoppedKeys(db: DB): StoppedKey[] {
  if (!stoppedModels(db).length) return [];
  return ["passkeys", "security_keys"].flatMap((t) => (hasTable(db, t)
    ? db.prepare(`SELECT k.label, k.credential_id, m.aaguid, m.status, m.description FROM ${t} k JOIN mds_stopped_models m ON m.aaguid = lower(k.aaguid) WHERE k.status = 'ACTIVE' ORDER BY k.enrolled_at`).all() as StoppedKey[]
    : []));
}

/** One list as it was read and verified: its number, when the next is due, the models it reports unsafe. */
export interface ModelList { no: number; nextUpdate: string; models: readonly BadModel[] }
/** Who still has to be told (mds_feed.untold): the keys that stopped, in words for the runner's notice and by id for the Cloud's. */
export interface Untold { no: number; names: string[]; ids?: string[] }

/**
 * Keeps the list's models, inside the caller's transaction: one it no longer reports counts again, one it reports
 * already keeps the time it was stopped. The keys in use that stopped now are audited (mds.status_changed) and stand as
 * not told yet, in the same write: a crash before the notice goes out loses nothing. `legs`: the attested post-quantum
 * keys the same list revoked (./pqSecurityKeyLeg.ts). Whether the list may replace the last one is the caller's check.
 */
export function keepList(db: DB, l: ModelList & { legs?: readonly string[] }, now: Date): { stopped: string[]; keys: StoppedKey[] } {
  const at = now.toISOString(), legs = l.legs ?? [];
  ensureStoppedModels(db);
  const had = new Set(stoppedModels(db).map((m) => m.aaguid)), bad = new Set(l.models.map((m) => m.aaguid));
  for (const a of had) if (!bad.has(a)) db.prepare("DELETE FROM mds_stopped_models WHERE aaguid = ?").run(a);
  for (const m of l.models) {
    db.prepare("INSERT INTO mds_stopped_models (aaguid, status, description, mds_no, since) VALUES (?, ?, ?, ?, ?) ON CONFLICT (aaguid) DO UPDATE SET status = excluded.status, description = excluded.description, mds_no = excluded.mds_no")
      .run(m.aaguid, m.status, m.description, l.no, at);
  }
  const stopped = [...bad].filter((a) => !had.has(a)).sort();
  // The list was read well now, by the schedule or by hand: it is not late (feedLate).
  ensureFeed(db);
  db.prepare(`INSERT INTO mds_feed (id, first_try, last_try, last_ok, failures, next_update) VALUES (1, @at, @at, @at, 0, @next)
    ON CONFLICT (id) DO UPDATE SET last_try = @at, last_ok = @at, failures = 0, error = NULL, next_update = @next, told_late = NULL`).run({ at, next: l.nextUpdate });
  const keys = stoppedKeys(db).filter((k) => stopped.includes(k.aaguid));
  if (legs.length || keys.length) {
    const before = untold(db);
    const names = [...(before?.names ?? []), ...keys.map((k) => `${k.label} (key ${k.credential_id.slice(0, 8)}, ${k.status})`), ...legs.map((c) => `a post-quantum security key (${c.slice(0, 8)})`)];
    const next: Untold = { no: l.no, names, ids: [...new Set([...(before?.ids ?? []), ...keys.map((k) => k.credential_id)])] };
    db.prepare("UPDATE mds_feed SET untold = ?, told_try = NULL WHERE id = 1").run(JSON.stringify(next));
    audit(db, "system", "mds.status_changed", null, { mds_no: l.no, legs_revoked: legs.length, credential_ids: legs.map((c) => c.slice(0, 16)), keys_stopped: keys.map((k) => k.credential_id.slice(0, 16)) }, now);
  }
  return { stopped, keys };
}

// --- the feed's own state (./mdsFeed.ts writes it) ---------------------------------------------------------------------

/** This long without a good answer: the owner is told, and /health says so. */
export const LATE_DAYS = 14;
const DAY = 86_400_000;

export interface FeedState { first_try: string; last_try: string; last_ok: string | null; failures: number; error: string | null; next_update: string | null; told_late: string | null;
  /** Keys stopped that the owner has not been told of yet (JSON {no, names}), and when that was last tried. */
  untold: string | null; told_try: string | null }
export function ensureFeed(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS mds_feed (id INTEGER PRIMARY KEY CHECK (id = 1), first_try TEXT NOT NULL, last_try TEXT NOT NULL,
    last_ok TEXT, failures INTEGER NOT NULL, error TEXT, next_update TEXT, told_late TEXT, untold TEXT, told_try TEXT)`);
}
export const feedState = (db: DB): FeedState | null => (hasTable(db, "mds_feed") ? (db.prepare("SELECT * FROM mds_feed WHERE id = 1").get() as FeedState | undefined) ?? null : null);

/** The keys that stopped of which nobody was told yet, or null. */
export const untold = (db: DB): Untold | null => JSON.parse(feedState(db)?.untold ?? "null") as Untold | null;

/** Whether a key in use names its model: only then does the metadata say anything about this company. */
export function namesAModel(db: DB): boolean {
  return [["passkeys", "aaguid"], ["security_keys", "aaguid"], ["pq_legs", "aaguid"]].some(([t, c]) => hasTable(db, t!)
    && db.prepare(`SELECT 1 FROM ${t} WHERE status = 'ACTIVE' AND ${c} IS NOT NULL AND ${c} <> '' AND ${c} <> ? LIMIT 1`).get(ZERO_AAGUID) !== undefined);
}

/** Whether the feed has failed for longer than LATE_DAYS. */
export const feedLate = (s: FeedState, now: Date): boolean => s.failures > 0 && now.getTime() - Date.parse(s.last_ok ?? s.first_try) > LATE_DAYS * DAY;

/** /health's lines: a key in use whose model is stopped, and a feed that is late (a warning: no key stops for it). */
export function feedAlerts(db: DB, now: Date): Alert[] {
  const out: Alert[] = [];
  const keys = stoppedKeys(db);
  if (keys.length) out.push({ code: "approval_key_model_stopped", severity: "warning", since: null, words: `${keys.length} approval key(s) are of a model the FIDO Alliance reports unsafe and approve nothing new (${keys.slice(0, 5).map((k) => `${k.label}, ${k.credential_id.slice(0, 8)}: ${k.status}`).join("; ")}); approve with another key or add a new one.` });
  const s = feedState(db);
  if (s && namesAModel(db) && feedLate(s, now)) out.push({ code: "mds_feed_late", severity: "warning", since: s.last_ok, words: `The FIDO Alliance's list of unsafe security keys has not been renewed for over ${LATE_DAYS} days (${s.error ?? "no reason recorded"}); every key keeps working. Try npm run mds:refresh.` });
  return out;
}
