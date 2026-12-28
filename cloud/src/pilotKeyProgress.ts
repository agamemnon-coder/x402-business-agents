// How far each test company got, for the platform operator (23 Dec 2026, the owner: "create like 10 keys to enter and we
// can see the progress through an admin window, and what they did"). A pilot key is a sandbox company's start link; this
// is what the operator sees of it afterwards:
//
//   GET /v1/admin/progress                    each sandbox company: key used, invoices in, held, signed, paid, last seen
//   GET /v1/admin/progress/{id}               what was done there, newest first: a word from a fixed list and a time
//
// Steps, counts and times, and since 27 December 2026 what Claude cost for the company's invoices (Purser's own cost, never an
// amount of theirs). Never an invoice, a supplier, an amount, a person's name or what somebody typed: the
// words come from the fixed list below, not from the records, and an event that is not on it is left out. Read only,
// from rows the company's own records already hold (its audit trail, its security log, its sign-ins). A company that is
// not a sandbox is never listed and answers 404: the operator does not follow a company that works with its own bank.
import { ENOUGH_ID } from "./endReport.js";
import { keySwitches } from "./pilotReads.js";
import { HELD_STATUSES } from "./pilotFigures.js";
import type { Sql } from "./store.js";
import { DEMO_TENANT, isDemoTenant } from "./guest/guest.js";
import { TRY_PREFIX, isTryTenant } from "./try/start.js";

export interface KeyProgress {
  id: string; slug: string; name: string; made_at: string;
  /** Until when its key still works; null once it is used, stopped or run out. */
  key_until: string | null;
  /** When it was first opened with its key, or its first passkey was made: the key is used. */
  started_at: string | null;
  /** 1: a test company the operator may take back (./removeAccess.ts); 0: a pilot, which ends by its own closing. */
  removable: number;
  invoices: number; held: number; signed: number; paid: number;
  last_seen: string | null;
  /** When somebody there said they have seen enough (./endReport.ts); null while nobody did. */ enough_at: string | null;
  /** What Claude cost for its invoices, all time, in micro-USD at list price (./engine/spend.ts, the company's own scope). */
  claude_micros: number;
}

/** What the operator is told of a record, and nothing else of it. */
export const AUDIT_STEPS: Readonly<Record<string, string>> = {
  "proposal.created": "asked", "proposal.approved": "signed", "proposal.within_limit": "code_paid", "proposal.executed": "paid", "proposal.rejected": "refused",
};
export const SECURITY_STEPS: Readonly<Record<string, string>> = {
  "starter_key.opened": "key_used", "passkey.enrolled": "passkey", "sandbox.reset": "reset", "approval_key.enrolled": "sign_key", "key.created": "api_key",
};
export const STEP_WORDS = [...new Set([...Object.values(AUDIT_STEPS), ...Object.values(SECURITY_STEPS), "login", "made", "note", "enough"])] as readonly string[];

const inList = (xs: readonly string[]) => xs.map(() => "?").join(", ");
const MAX_COMPANIES = 200, MAX_STEPS = 60;

const mine = (id: string) => !isTryTenant(id) && !isDemoTenant(id);

export async function keyProgress(sql: Sql, now: Date): Promise<KeyProgress[]> {
  const held = [...HELD_STATUSES], iso = now.toISOString();
  // One statement; every count inside it names the one company it is for.
  const rows = await sql.all<KeyProgress>(
    `SELECT t.id, t.slug, t.name, t.created_at AS made_at,
      (SELECT COUNT(*) FROM company_modes m WHERE m.tenant_id = t.id AND m.sandbox = 1 AND m.pilot = 0) AS removable,
      (SELECT MAX(k.expires_at) FROM api_keys k WHERE k.tenant_id = t.id AND k.purpose = 'first-owner' AND k.revoked_at IS NULL AND k.expires_at > ?) AS key_until,
      (SELECT MIN(s.at) FROM security_events s WHERE s.tenant_id = t.id AND s.kind IN ('starter_key.opened', 'passkey.enrolled')) AS started_at,
      (SELECT f.at FROM pilot_feedback f WHERE f.tenant_id = t.id AND f.id = '${ENOUGH_ID}') AS enough_at,
      (SELECT COUNT(*) FROM invoices i WHERE i.tenant_id = t.id) AS invoices,
      (SELECT COUNT(*) FROM invoices i WHERE i.tenant_id = t.id AND i.status IN (${inList(held)})) AS held,
      (SELECT COUNT(DISTINCT a.subject) FROM audit_rows a WHERE a.tenant_id = t.id AND a.event = 'proposal.approved') AS signed,
      (SELECT COUNT(*) FROM invoices i WHERE i.tenant_id = t.id AND i.status = 'paid') AS paid,
      COALESCE((SELECT p.micros FROM try_spend p WHERE p.scope = 'co:' || t.id), 0) AS claude_micros,
      (SELECT MAX(x) FROM (SELECT MAX(e.created_at) AS x FROM sessions e WHERE e.tenant_id = t.id
        UNION ALL SELECT MAX(g.at) FROM sandbox_generated g WHERE g.tenant_id = t.id
        UNION ALL SELECT MAX(a.ts) FROM audit_rows a WHERE a.tenant_id = t.id AND a.event IN ('proposal.approved', 'proposal.rejected'))) AS last_seen
     FROM tenants t WHERE t.closed_at IS NULL AND EXISTS (SELECT 1 FROM company_modes m WHERE m.tenant_id = t.id AND m.sandbox = 1)
       AND substr(t.id, 1, ${TRY_PREFIX.length}) <> ? AND t.id <> ?
     ORDER BY t.created_at DESC, t.slug LIMIT ${MAX_COMPANIES}`, [iso, ...held, TRY_PREFIX, DEMO_TENANT]);
  return rows.map((r) => ({ ...r, key_until: r.started_at ? null : r.key_until }));
}

export interface KeyStep { at: string; what: string; n: number }

/** The last things done at one sandbox company, newest first, the same thing within five minutes as one line; null for any other company. */
/** What Claude cost across the pilots today and in all, beside the most it may (./pilotReads.ts pilotSwitches), in millionths of a dollar; each: the most one company of a pilot key can cost. */
export interface ClaudeBudget { today: number; today_cap: number; all: number; all_cap: number; each_cap: number }
export async function claudeBudget(sql: Sql, now: Date, platform: Record<string, unknown>): Promise<ClaudeBudget> {
  const sw = keySwitches(platform), day = now.toISOString().slice(0, 10);
  const at = async (scope: string) => (await sql.first<{ micros: number }>("SELECT micros FROM try_spend WHERE scope = ?", [scope]))?.micros ?? 0;
  return { today: await at(`day:pilot:${day}`), today_cap: Number(sw.cap_day_micros_pilot), all: await at("all"), all_cap: Number(sw.cap_all_micros), each_cap: Number(sw.cap_company_micros) };
}

export async function keySteps(sql: Sql, tenantId: string): Promise<KeyStep[] | null> {
  if (!mine(tenantId) || !(await sql.first("SELECT 1 AS x FROM tenants t WHERE t.id = ? AND t.closed_at IS NULL AND EXISTS (SELECT 1 FROM company_modes m WHERE m.tenant_id = t.id AND m.sandbox = 1)", [tenantId]))) return null;
  const audit = Object.keys(AUDIT_STEPS), sec = Object.keys(SECURITY_STEPS);
  const [a, s, l, g, f] = await Promise.all([
    sql.all<{ at: string; k: string }>(`SELECT ts AS at, event AS k FROM audit_rows WHERE tenant_id = ? AND event IN (${inList(audit)}) ORDER BY seq DESC LIMIT 200`, [tenantId, ...audit]),
    sql.all<{ at: string; k: string }>(`SELECT at, kind AS k FROM security_events WHERE tenant_id = ? AND kind IN (${inList(sec)}) ORDER BY at DESC LIMIT 100`, [tenantId, ...sec]),
    sql.all<{ at: string }>("SELECT created_at AS at FROM sessions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100", [tenantId]),
    sql.all<{ at: string }>("SELECT at FROM sandbox_generated WHERE tenant_id = ? ORDER BY at DESC LIMIT 200", [tenantId]),
    sql.all<{ id: string; at: string }>("SELECT id, at FROM pilot_feedback WHERE tenant_id = ? ORDER BY at DESC LIMIT 50", [tenantId]),
  ]);
  const all: { at: string; what: string }[] = [
    ...a.map((r) => ({ at: r.at, what: AUDIT_STEPS[r.k]! })), ...s.map((r) => ({ at: r.at, what: SECURITY_STEPS[r.k]! })),
    ...l.map((r) => ({ at: r.at, what: "login" })), ...g.map((r) => ({ at: r.at, what: "made" })), ...f.map((r) => ({ at: r.at, what: r.id === ENOUGH_ID ? "enough" : "note" })),
  ].sort((x, y) => y.at.localeCompare(x.at));
  const out: KeyStep[] = [];
  for (const r of all) {
    const last = out.at(-1);
    if (last && last.what === r.what && Date.parse(last.at) - Date.parse(r.at) < 5 * 60_000) last.n++;
    else if (out.length < MAX_STEPS) out.push({ ...r, n: 1 });
    else break;
  }
  return out;
}
