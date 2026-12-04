// Secure time for the money path (4 Dec). Every window Purser enforces compares a moment with "now": a proposal's
// expiry, an approval's cancel window, a payee's cooling-off, a second-channel challenge. Before this, "now" was the
// machine's clock, and a clock set back by an hour revived an approval that had expired an hour ago. Now the execution
// guard reads two times:
//
//   expiry  = the later of the local clock and the verified lower bound   (for "has it expired?")
//   waiting = the earlier of the local clock and the verified upper bound (for "is the wait over?"), when a fresh
//             measurement in this process gives one; else the local clock
//
// so a clock set back cannot make an expired approval live again (the floor holds), and a clock set forward cannot end
// a cancel window or a cooling-off early (the ceiling holds). The bounds come from Roughtime (src/time/roughtime.ts,
// RFC 10049): a quorum of pinned servers, run by different operators, chained so that each answer was made after the one
// before it. The lower bound of every verified measurement is stored (secure_time_readings) and survives a restart:
// true time only moves forward, so an old floor is still a floor. The upper bound is only good at the moment it was
// measured; it is carried forward with this process's monotonic clock (performance.now, which a wall clock set back
// does not move) and is never read from the database.
//
// The CFO policy time.secure_required ("on"; off by default): with it, the guard refuses to begin anything unless this
// process holds a measurement younger than time.secure_max_age_seconds (default 600) that a quorum agreed on: no
// quorum, no payment (fail closed). Without it, the floor still applies whenever one was ever recorded.
//
// Audit timestamps: each verified measurement is an audit row (time.verified, hash-chained, with the proof bundle's
// SHA-256). Rows after it in the chain cannot honestly carry an earlier time; auditTimeAnomalies lists those that do.

import { createHash } from "node:crypto";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { bundleSha256, measure, proofBundleOf, verifyProofBundle, type ProofBundle, type RoughtimeServer, type RoughtimeTransport } from "./roughtime.js";
import { PINNED_ROUGHTIME_SERVERS } from "./roughtimeServers.js";
import { SECURE_TIME_MAX_AGE, SECURE_TIME_REQUIRED } from "../policy/paymentControlsRule.js";

export { SECURE_TIME_MAX_AGE, SECURE_TIME_REQUIRED };
/** How every refusal for want of a verified time begins (a wait, not a block: it clears with the next measurement). */
export const SECURE_TIME_REFUSED = "secure time";
const DEFAULT_MAX_AGE_SECONDS = 600;

export const SECURE_TIME_TABLES = `
CREATE TABLE IF NOT EXISTS secure_time_readings (
  bundle_sha256 TEXT PRIMARY KEY,
  lo_ms INTEGER NOT NULL,
  hi_ms INTEGER,
  agree_json TEXT NOT NULL,
  outvoted_json TEXT NOT NULL,
  bundle_json TEXT NOT NULL,
  local_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('measured', 'bundle'))
);`;
export function ensureSecureTimeTables(db: DB): void { db.exec(SECURE_TIME_TABLES); }

/** This process's freshest measurement per ledger, carried with the monotonic clock; never stored. */
interface Anchor { lo: number; hi: number | null; mono: number }
const anchors = new WeakMap<object, Anchor>();
const monotonicNow = (): number => performance.now();

const setting = (db: DB, key: string): string => {
  try { return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? ""; } catch { return ""; }
};

export function secureTimeRequired(db: DB): boolean { return setting(db, SECURE_TIME_REQUIRED) === "on"; }

/**
 * Ledgers whose host never measures the time (4 Dec review, B1): Purser Cloud's engine (src/engine/host.ts). Nothing there
 * calls refreshSecureTime (only the runner's relay does, src/cli/relay.ts), and a Durable Object's in-memory anchor would
 * not outlive its eviction anyway, so time.secure_required on would only stop every payment. Such a ledger refuses to
 * switch it on (src/executors/policyChange.ts checkChanges) and says why, instead of promising a check it cannot make.
 */
const unmeasured = new WeakMap<object, string>();
export const SECURE_TIME_UNAVAILABLE_IN_ENGINE = "Purser Cloud does not measure Roughtime yet, so secure time would stop every payment; it is available on a runner (npm run relay)";
export function markSecureTimeUnavailable(db: DB, why: string): void { unmeasured.set(db, why); }
/** Why this ledger's host cannot measure secure time, or null where it can. */
export function secureTimeUnavailable(db: DB): string | null { return unmeasured.get(db) ?? null; }
function maxAgeMs(db: DB): number {
  const v = setting(db, SECURE_TIME_MAX_AGE);
  return (/^\d{1,6}$/.test(v) && Number(v) > 0 ? Number(v) : DEFAULT_MAX_AGE_SECONDS) * 1000;
}

/** The highest lower bound ever verified for this ledger (ms), or null. */
function storedFloor(db: DB): number | null {
  try {
    const r = db.prepare("SELECT MAX(lo_ms) AS lo FROM secure_time_readings").get() as { lo: number | null } | undefined;
    return typeof r?.lo === "number" ? r.lo : null;
  } catch { return null; }
}

export interface SecureTimes {
  /** For "has it expired?": never earlier than the verified floor. */
  expiry: Date;
  /** For "is the wait over?": never later than the verified ceiling while one is fresh. */
  waiting: Date;
  /** Whether a fresh measurement (younger than the policy's maximum age) backs these times. */
  fresh: boolean;
  floor: number | null;
  ceiling: number | null;
}

/** The two times the guard reads, from the local clock and what was verified (see the top of this file). */
export function secureTimes(db: DB, local: Date, o: { monotonic?: () => number } = {}): SecureTimes {
  const mono = (o.monotonic ?? monotonicNow)();
  const a = anchors.get(db);
  const age = a ? mono - a.mono : Number.POSITIVE_INFINITY;
  const carried = a && age >= 0 ? a.lo + age : null;
  const stored = storedFloor(db);
  const floor = [carried, stored].filter((x): x is number => x !== null).reduce<number | null>((m, x) => (m === null ? x : Math.max(m, x)), null);
  const fresh = !!a && age >= 0 && age <= maxAgeMs(db);
  const ceiling = fresh && a!.hi !== null ? a!.hi + age : null;
  const l = local.getTime();
  return {
    expiry: new Date(floor !== null ? Math.max(l, floor) : l),
    waiting: new Date(ceiling !== null ? Math.min(l, ceiling) : l),
    fresh, floor, ceiling,
  };
}

/** Why nothing may begin for want of a verified time (the policy requires one and none is fresh), or null. */
export function secureTimeRefusal(db: DB, o: { monotonic?: () => number } = {}): string | null {
  if (!secureTimeRequired(db)) return null;
  const t = secureTimes(db, new Date(0), o);
  if (t.fresh) return null;
  const never = secureTimeUnavailable(db);
  return `${SECURE_TIME_REFUSED}: the CFO's policy requires a time a quorum of Roughtime servers agreed on, and this process has none from the last ${Math.round(maxAgeMs(db) / 1000)} seconds; nothing begins until one is measured${never ? ` (${never}: the CFO can switch it off with the passkey)` : ""}`;
}

export type RefreshResult = { ok: true; lo: number; hi: number | null; bundle_sha256: string; outvoted: string[] } | { ok: false; reason: string; outvoted: string[] };

/**
 * Measures the time with the pinned servers (RFC 10049 8.2), and with a quorum records it: the proof bundle and its
 * floor in secure_time_readings, a time.verified audit row, and this process's anchor. Without a quorum it records
 * time.no_quorum and changes nothing. A causal-order break (a server lied) is recorded as time.malfeasance with the
 * RFC 8.4.1 report's hash.
 */
export async function refreshSecureTime(db: DB, deps: { transport: RoughtimeTransport; servers?: readonly RoughtimeServer[]; monotonic?: () => number; random?: (n: number) => Uint8Array; seed?: Uint8Array; quorum?: number; toleranceSeconds?: number; now?: Date }): Promise<RefreshResult> {
  ensureSecureTimeTables(db);
  const now = deps.now ?? new Date();
  const monotonic = deps.monotonic ?? monotonicNow;
  const m = await measure([...(deps.servers ?? PINNED_ROUGHTIME_SERVERS)], deps.transport, { monotonic, ...(deps.random ? { random: deps.random } : {}), ...(deps.seed ? { seed: deps.seed } : {}), ...(deps.quorum !== undefined ? { quorum: deps.quorum } : {}), ...(deps.toleranceSeconds !== undefined ? { toleranceSeconds: deps.toleranceSeconds } : {}) });
  if (m.verdict.malfeasance) {
    audit(db, "system", "time.malfeasance", null, { outvoted: m.verdict.outvoted, report_sha256: createHash("sha256").update(JSON.stringify(m.verdict.malfeasance)).digest("hex"), responses: m.verdict.malfeasance.responses.length }, now);
  }
  if (!m.verdict.ok || m.verdict.lo === null) {
    audit(db, "system", "time.no_quorum", null, { reason: m.verdict.reason ?? "no quorum", agree: m.verdict.agree, outvoted: m.verdict.outvoted }, now);
    return { ok: false, reason: m.verdict.reason ?? "no quorum", outvoted: m.verdict.outvoted };
  }
  const bundle = proofBundleOf(m, { ...(deps.quorum !== undefined ? { quorum: deps.quorum } : {}), ...(deps.toleranceSeconds !== undefined ? { toleranceSeconds: deps.toleranceSeconds } : {}) });
  const sha = bundleSha256(bundle);
  const lo = Math.floor(m.verdict.lo);
  const hi = m.verdict.hi === null ? null : Math.ceil(m.verdict.hi);
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO secure_time_readings (bundle_sha256, lo_ms, hi_ms, agree_json, outvoted_json, bundle_json, local_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, 'measured')")
      .run(sha, lo, hi, JSON.stringify(m.verdict.agree), JSON.stringify(m.verdict.outvoted), JSON.stringify(bundle), now.toISOString());
    audit(db, "system", "time.verified", sha, { lo: new Date(lo).toISOString(), hi: hi === null ? null : new Date(hi).toISOString(), agree: m.verdict.agree, outvoted: m.verdict.outvoted, local: now.toISOString(), local_skew_ms: now.getTime() - lo }, now);
  }).immediate();
  anchors.set(db, { lo, hi, mono: m.endMono });
  return { ok: true, lo, hi, bundle_sha256: sha, outvoted: m.verdict.outvoted };
}

/**
 * A proof bundle measured elsewhere (the runner for an engine, a notary), verified again here against the pinned keys
 * before its floor is stored. It gives a floor only: its ceiling was good at a moment this process cannot place.
 */
export function recordProofBundle(db: DB, bundle: ProofBundle, now = new Date(), pinned: readonly RoughtimeServer[] = PINNED_ROUGHTIME_SERVERS): { lo: number; bundle_sha256: string } {
  ensureSecureTimeTables(db);
  const v = verifyProofBundle(bundle, [...pinned]);
  const sha = bundleSha256(bundle);
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO secure_time_readings (bundle_sha256, lo_ms, hi_ms, agree_json, outvoted_json, bundle_json, local_at, source) VALUES (?, ?, NULL, ?, ?, ?, ?, 'bundle')")
      .run(sha, Math.floor(v.lo), JSON.stringify(v.agree), JSON.stringify(bundle.verdict.outvoted), JSON.stringify(bundle), now.toISOString());
    audit(db, "system", "time.verified", sha, { lo: new Date(Math.floor(v.lo)).toISOString(), hi: null, agree: v.agree, outvoted: bundle.verdict.outvoted, local: now.toISOString(), source: "bundle" }, now);
  }).immediate();
  return { lo: Math.floor(v.lo), bundle_sha256: sha };
}

/**
 * Audit rows stamped earlier than a verified floor recorded before them in the chain (beyond `toleranceMs`): a clock set
 * back after a measurement. Detection only; the chain itself is checked by src/audit/intact.ts.
 */
export function auditTimeAnomalies(db: DB, toleranceMs = 0): { seq: number; event: string; ts: string; floor: string }[] {
  const rows = db.prepare("SELECT seq, event, ts, payload_json FROM audit_log ORDER BY seq").all() as { seq: number; event: string; ts: string; payload_json: string }[];
  let floor: number | null = null;
  const out: { seq: number; event: string; ts: string; floor: string }[] = [];
  for (const r of rows) {
    const t = Date.parse(r.ts);
    if (floor !== null && Number.isFinite(t) && t + toleranceMs < floor) out.push({ seq: r.seq, event: r.event, ts: r.ts, floor: new Date(floor).toISOString() });
    if (r.event === "time.verified") {
      try {
        const lo = Date.parse(String((JSON.parse(r.payload_json) as { lo?: unknown }).lo));
        if (Number.isFinite(lo)) floor = floor === null ? lo : Math.max(floor, lo);
      } catch { /* an unreadable row sets no floor */ }
    }
  }
  return out;
}

/** Tests: forgets this process's anchor for a ledger (a restart). */
export function forgetSecureTimeAnchor(db: DB): void { anchors.delete(db); }
