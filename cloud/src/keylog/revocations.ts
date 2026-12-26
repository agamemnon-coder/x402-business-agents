// P07-023: a restore of a company's engine (point-in-time recovery of its Durable Object) must not bring back an
// approval key, or a post-quantum leg, that was revoked after that point. Every revocation the engine holds is mirrored
// into D1 (approval_key_revocations, by tenant id), outside the company's SQLite, and the engine revokes each one again
// when it opens. Independent of the key log: the mirror reads the engine's own rows (passkeys and pq_legs REVOKED),
// whatever revoked them (revokeKey, forgetPasskey, a replacement, a leg's own revocation, an erasure), so a key log
// that is off or does not verify never skips it.
//
//   after each action   revocationMirroring: any revoked key not in D1 yet is written. When that write fails the
//                       action answers an error (the key is revoked in the engine, but the restore safeguard is
//                       missing): fail closed, said, and recorded as a security event where D1 still takes one.
//   when the engine     reapplyKeptRevocations: the kept list read from D1 (a read that fails fails the open: no engine
//   opens               acts without it), each still-active key revoked again, every owner told; then the mirror
//                       catches up with what the engine holds.
//                       So are the notary keys and laptops an owner reported lost (../deviceLost.ts, P19-005): the
//                       ledger may be from before the report, or the report may not have reached it, and the notary guard
//                       reads the ledger's own copy (formal/PurserNotaryQuorum.tla, NotaryBug_restore_forgets). In the audit
//                       log, report by report; the owners were told at the report itself, not again here.
//   its company key     the revocations it held at its first refused open (../engine/heldAtOpen.ts) may be another
//   not accepted        company's: not written, and its owners not told of keys switched off, until the key is accepted.
//                       One a person makes in it is written, at the next open too when D1 refused it.
// Only ids, kinds and times: no key material.

import type { DB } from "../../../src/db/open.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { deviceLostRefusal, recordNotaryRevocations } from "../../../src/notary/guard.js";
import type { Revocation } from "../../../src/notary/lostReport.js";
import { endedLegRecoveries } from "../../../src/passkey/pqLegRecovery.js";
import { logEvent } from "../log.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { recordSecurityEvent } from "../securityLog.js";
import { heldAtOpen, writable, type HeldAtOpen, type OtherLedger } from "../engine/heldAtOpen.js";
import type { Sql } from "../store.js";

export const REVOCATIONS_TABLE = "CREATE TABLE IF NOT EXISTS approval_key_revocations (tenant_id TEXT NOT NULL, credential_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('passkey', 'pq_leg')), revoked_at TEXT NOT NULL, PRIMARY KEY (tenant_id, credential_id))";

export class RevocationMirrorError extends Error {}

export interface EngineRevocation { credential_id: string; kind: "passkey" | "pq_leg" }

const hasTable = (db: DB, name: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

/** Every approval key, security key and post-quantum leg the engine holds as revoked, and every wait for a lost one that ended. */
export function revokedInEngine(db: DB): EngineRevocation[] {
  const keys = hasTable(db, "passkeys") ? (db.prepare("SELECT credential_id FROM passkeys WHERE status = 'REVOKED' ORDER BY credential_id").all() as { credential_id: string }[]).map((r) => ({ credential_id: r.credential_id, kind: "passkey" as const })) : [];
  // A security key (22 Dec 2026) is a WebAuthn credential like a passkey, and is kept as one: the table's CHECK knows two
  // kinds, and only the id is read back (host.reapplyRevocations finds what it is).
  const second = hasTable(db, "security_keys") ? (db.prepare("SELECT credential_id FROM security_keys WHERE status = 'REVOKED' ORDER BY credential_id").all() as { credential_id: string }[]).map((r) => ({ credential_id: r.credential_id, kind: "passkey" as const })) : [];
  const legs = hasTable(db, "pq_legs") ? (db.prepare("SELECT credential_id FROM pq_legs WHERE status = 'REVOKED' ORDER BY credential_id").all() as { credential_id: string }[]).map((r) => ({ credential_id: r.credential_id, kind: "pq_leg" as const })) : [];
  // And a wait for a lost post-quantum key that was stopped or used (26 Dec 2026): an older copy would go on with it.
  const waits = endedLegRecoveries(db).map((id) => ({ credential_id: id, kind: "pq_leg" as const }));
  return [...keys, ...second, ...legs, ...waits];
}

/** The revocations kept in D1 for this company. Throws when D1 cannot be read. */
export async function revocationsKeptOutside(sql: Sql, tenantId: string): Promise<string[]> {
  await sql.exec(REVOCATIONS_TABLE);
  return (await sql.all<{ credential_id: string }>("SELECT credential_id FROM approval_key_revocations WHERE tenant_id = ? ORDER BY revoked_at, credential_id", [tenantId])).map((r) => r.credential_id);
}

/** The lost-laptop reports kept in D1 for this company; its table comes with the first report (../deviceLost.ts). Throws when D1 cannot be read. */
const reportedLost = (sql: Sql, tenantId: string): Promise<Omit<Revocation, "company">[]> =>
  sql.all<Omit<Revocation, "company">>("SELECT key_id, kind, device, revoked_at, report_sha256 FROM device_revocations WHERE tenant_id = ?", [tenantId])
    .catch((e: unknown) => { if (/no such table|does not exist/i.test(String((e as Error)?.message))) return []; throw e; });

/** Writes to D1 every revocation the engine holds that neither `known` nor `held` does; adds them to `known`. Throws when D1 refuses. */
export async function mirrorRevocations(a: { db: DB; sql: Sql; tenantId: string; known: Set<string>; held: HeldAtOpen | null; now: Date }): Promise<string[]> {
  const unknown = revokedInEngine(a.db).filter((r) => !a.known.has(r.credential_id)), may = await writable(a.held, unknown.map((r) => r.credential_id));
  const fresh = unknown.filter((r) => may.has(r.credential_id));
  if (!fresh.length) return [];
  await a.sql.exec(REVOCATIONS_TABLE);
  for (const r of fresh) {
    await a.sql.run("INSERT INTO approval_key_revocations (tenant_id, credential_id, kind, revoked_at) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id, credential_id) DO NOTHING", [a.tenantId, r.credential_id, r.kind, a.now.toISOString()]);
    a.known.add(r.credential_id);
  }
  return fresh.map((r) => r.credential_id);
}

type Reapplier = { reapplyRevocations(ids: readonly string[], why: string): Promise<{ revoked: string[]; voided: string[] }>; stoppedAtOpen?: { keys: string[]; voided: string[] }; stoppedAtOpenTold?(): void; notaryRevoke?(r: Omit<Revocation, "company">[]): Promise<unknown> };

/**
 * When the engine opens: the kept revocations applied again (a D1 read that fails rejects, and the open with it), every
 * owner told of what was revoked again or switched off as it opened, and the mirror brought up to what the engine holds. Answers what it did and the
 * set of ids now known to be kept in D1, and what is held back while the engine's key is not accepted (for revocationMirroring).
 */
export async function reapplyKeptRevocations(a: { db?: DB; sql: Sql; tenantId: string; host: Reapplier; notice?: Omit<OwnerNoticeEnv, "sql">; otherLedger: OtherLedger | null; now?: () => Date }): Promise<{ revoked: string[]; voided: string[]; known: Set<string>; held: HeldAtOpen | null }> {
  const now = a.now ?? (() => new Date());
  const ids = await revocationsKeptOutside(a.sql, a.tenantId);
  const known = new Set(ids);
  const lost = await reportedLost(a.sql, a.tenantId), db = a.db;
  // A laptop, or a key, this ledger did not hold as lost: recorded, and written to its audit log once, report by report.
  if (db) for (const sha of new Set(lost.map((r) => r.report_sha256))) {
    const of = lost.filter((r) => r.report_sha256 === sha);
    if (of.some((r) => !deviceLostRefusal(db, r.device)) || recordNotaryRevocations(db, of)) await a.host.notaryRevoke!(of);
  }
  const r = ids.length ? await a.host.reapplyRevocations(ids, "revoked before the company's engine was restored from an earlier copy") : { revoked: [], voided: [] };
  const held = a.db ? await heldAtOpen({ db: a.db, tenantId: a.tenantId, what: "keys", otherLedger: a.otherLedger, ids: revokedInEngine(a.db).map((k) => k.credential_id).filter((id) => !known.has(id)) }) : null;
  // A key an open switched off, also a later one, is the ledger's own: no person of this company revoked it.
  if (held) for (const id of a.host.stoppedAtOpen?.keys ?? []) if (!known.has(id)) held.ids.add(id);
  if (a.db) await mirrorRevocations({ db: a.db, sql: a.sql, tenantId: a.tenantId, known, held, now: now() });
  if (r.revoked.length) {
    const detail = { what: "keylog_revocation_reapplied", detail: `${r.revoked.length} approval key(s) revoked earlier were active again after a restore and were revoked again; ${r.voided.length} approval(s) they signed went back` };
    logEvent("warn", "keylog_revocation_reapplied", { tenant: a.tenantId, keys: r.revoked.length, voided: r.voided.length });
    try { await recordSecurityEvent(a.sql, { kind: "integrity.alarm", tenant: a.tenantId, actor: "purser", detail }, now(), alarmRules(undefined)); } catch (e) { logEvent("error", "keylog_alarm_not_recorded", { tenant: a.tenantId, error: (e as Error).message.slice(0, 200) }); }
    try { await tellEveryOwner({ sql: a.sql, ...(a.notice ?? {}) }, a.tenantId, { kind: "keylog.alarm", actor: "purser", detail: { kind: "revocation_reapplied", detail: detail.detail }, hook: "security.keylog_alarm" }, now()); } catch { /* telling never fails the open */ }
  }
  // Security keys from before keys were kept by person, switched off as the engine opened (src/engine/host.ts). The
  // engine keeps them as not told until the event every owner reads is written: an open that failed above, or a D1 that
  // refused the event, has the next open tell it.
  const old = a.host.stoppedAtOpen;
  if (old?.keys.length && !await a.otherLedger?.()) {
    logEvent("warn", "security_keys_stopped_at_open", { tenant: a.tenantId, keys: old.keys.length, voided: old.voided.length });
    const told = await tellEveryOwner({ sql: a.sql, ...(a.notice ?? {}) }, a.tenantId, { kind: "security_key.stopped", actor: "purser", hook: "security.security_key_stopped",
      detail: { keys: old.keys.map((k) => k.slice(0, 12)).join(" "), reason: "added before Purser kept keys by person; its person adds it again in Settings", voided: old.voided.join(" ") || null } }, now());
    if (told.recorded) a.host.stoppedAtOpenTold?.();
  }
  return { ...r, known, held };
}

/**
 * Every action of the engine, then the mirror: a revocation the action made is in D1 before the action answers. When
 * D1 will not take it, the action answers a RevocationMirrorError (the key is revoked in the engine; what is missing is
 * the restore safeguard), and a security event is recorded where D1 still takes one.
 */
export function revocationMirroring<T extends object>(api: T, o: { db: () => DB | null; sql: Sql; tenantId: string; known: () => Set<string> | null; held: () => HeldAtOpen | null; now?: () => Date }): T {
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(api)) {
    out[name] = typeof f !== "function" ? f : async (...args: unknown[]) => {
      let result: unknown, failure: { e: unknown } | null = null;
      try { result = await (f as (...x: unknown[]) => unknown)(...args); } catch (e) { failure = { e }; }
      const db = o.db(), known = o.known();
      if (db && known) {
        try { await mirrorRevocations({ db, sql: o.sql, tenantId: o.tenantId, known, held: o.held(), now: (o.now ?? (() => new Date()))() }); } catch (e) {
          const why = (e as Error).message.slice(0, 200);
          logEvent("error", "revocation_mirror_failed", { tenant: o.tenantId, error: why });
          try { await recordSecurityEvent(o.sql, { kind: "integrity.alarm", tenant: o.tenantId, actor: "purser", detail: { what: "revocation_mirror_missing", detail: why } }, new Date(), alarmRules(undefined)); } catch { /* D1 is what failed */ }
          throw new RevocationMirrorError(`an approval key was revoked in the engine, but its restore safeguard could not be written to D1 (${why}); the action is reported as failed until it is`);
        }
      }
      if (failure) throw failure.e;
      return result;
    };
  }
  return out as T;
}
