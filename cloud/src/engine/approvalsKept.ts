// A signed payment that was taken back, kept outside the company's engine (P07-023, 25 Dec 2026): a restore of the
// engine (point-in-time recovery of its Durable Object) must not make a payment run again that a person cancelled in the
// cancel window, or whose approval stopped counting, after that point: the older copy still holds it as approved. As a
// revoked approval key is (../keylog/revocations.ts), each is written to D1 (approvals_ended, by tenant id) after the
// action that ended it, and read when the engine opens: such a payment, approved or still waiting in the older copy,
// goes back (src/policy/sendBack.ts) before the engine acts, and needs a new proposal and a new signature.
//
// By the SHA-256 of its terms, never by its number: a restored engine numbers new proposals from where it was, and
// a new payment under an old number is another payment. Reading fails the open. Writing does not undo the end: one D1
// refuses is logged and recorded as a security event, and is written after the next action or at the next open. Not
// written while the company key is not accepted (./companyKeyKept.ts): that ledger may be another company's.
import type { DB } from "../../../src/db/open.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { sendBack } from "../../../src/policy/sendBack.js";
import { logEvent } from "../log.js";
import { recordSecurityEvent } from "../securityLog.js";
import type { Sql } from "../store.js";
import type { OtherLedger } from "./heldAtOpen.js";

export const ENDED_TABLE = "CREATE TABLE IF NOT EXISTS approvals_ended (tenant_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, ended_at TEXT NOT NULL, PRIMARY KEY (tenant_id, terms_sha256))";

export interface EndedKnown { set: Set<string>; otherLedger: OtherLedger | null }

/** Every proposal this ledger holds that a person approved and that ended without being carried out, by its terms hash. */
const endedHere = (db: DB): string[] => (db.prepare(`SELECT DISTINCT p.terms_sha256 AS h FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id AND a.decision = 'APPROVED'
  WHERE p.status IN ('REJECTED', 'EXPIRED', 'SUPERSEDED', 'NEEDS_REAPPROVAL') ORDER BY h`).all() as { h: string }[]).map((r) => r.h);

async function mirror(db: DB, sql: Sql, tenantId: string, known: EndedKnown, now: Date): Promise<void> {
  const fresh = endedHere(db).filter((h) => !known.set.has(h));
  if (!fresh.length || await known.otherLedger?.()) return;
  await sql.exec(ENDED_TABLE);
  for (const h of fresh) {
    await sql.run("INSERT INTO approvals_ended (tenant_id, terms_sha256, ended_at) VALUES (?, ?, ?) ON CONFLICT(tenant_id, terms_sha256) DO NOTHING", [tenantId, h, now.toISOString()]);
    known.set.add(h);
  }
}

async function notWritten(sql: Sql, tenantId: string, e: unknown, now: Date): Promise<void> {
  const why = (e as Error).message.slice(0, 200);
  logEvent("error", "approval_end_mirror_failed", { tenant: tenantId, error: why });
  try { await recordSecurityEvent(sql, { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: "approval_end_mirror_missing", detail: why } }, now, alarmRules(undefined)); } catch { /* D1 is what failed */ }
}

/** When the engine opens: what was taken back outside is taken back inside. A D1 that cannot be read rejects, and the open with it. */
export async function reapplyKeptEnds(a: { db: DB; sql: Sql; tenantId: string; otherLedger: OtherLedger | null; now?: () => Date }): Promise<{ sentBack: string[]; known: EndedKnown }> {
  const now = (a.now ?? (() => new Date()))();
  await a.sql.exec(ENDED_TABLE);
  const kept = (await a.sql.all<{ terms_sha256: string }>("SELECT terms_sha256 FROM approvals_ended WHERE tenant_id = ?", [a.tenantId])).map((r) => r.terms_sha256);
  const known: EndedKnown = { set: new Set(kept), otherLedger: a.otherLedger };
  const waiting = (a.db.prepare("SELECT proposal_id, terms_sha256 FROM proposals WHERE status IN ('PENDING_APPROVAL', 'APPROVED', 'FAILED')").all() as { proposal_id: string; terms_sha256: string }[]).filter((p) => known.set.has(p.terms_sha256));
  const sentBack = waiting.length ? sendBack(a.db, waiting.map((p) => p.proposal_id), { error: "taken back before the engine was restored from an earlier copy: it needs a new proposal and a new signature" }, now) : [];
  if (sentBack.length) {
    logEvent("warn", "approvals_ended_again", { tenant: a.tenantId, proposals: sentBack.length });
    try { await recordSecurityEvent(a.sql, { kind: "integrity.alarm", tenant: a.tenantId, actor: "purser", detail: { what: "approvals_ended_again", detail: `after a restore, ${sentBack.length} signed payment(s) taken back earlier went back again` } }, now, alarmRules(undefined)); } catch { /* they are back */ }
  }
  try { await mirror(a.db, a.sql, a.tenantId, known, now); } catch (e) { await notWritten(a.sql, a.tenantId, e, now); }
  return { sentBack, known };
}

/** Every action of the engine, then the mirror: an approval the action ended is in D1 before it answers. */
export function endMirroring<T extends object>(api: T, o: { sql: Sql; tenantId: string; at: () => { db: DB; ended: EndedKnown } | null; now?: () => Date }): T {
  const now = o.now ?? (() => new Date());
  return Object.fromEntries(Object.entries(api).map(([name, f]) => [name, typeof f !== "function" ? f : async (...args: unknown[]) => {
    try { return await (f as (...x: unknown[]) => unknown)(...args); } finally {
      const e = o.at();
      if (e && name !== "wipe") try { await mirror(e.db, o.sql, o.tenantId, e.ended, now()); } catch (x) { await notWritten(o.sql, o.tenantId, x, now()); }
    }
  }])) as T;
}
