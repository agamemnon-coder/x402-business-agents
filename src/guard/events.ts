// Rows as Sentinel Guard events: the runner's (and the engine's synced) audit rows, Purser Cloud's security log and a
// company's security events. Only typed fields are taken: ids, kinds, codes, a score. A payload's free text (an
// invoice's words, a memo, a reason sentence) is never carried, so it can never reach a detector's summary or the model.
// Every event passes toGuardEvent (zod; invariant 6); one that does not parse is dropped.

import { payeeKey, toGuardEvent, unnamedPayee, type GuardEvent } from "./types.js";

const str = (v: unknown) => (typeof v === "string" ? v : null);
function obj(json: string | null | undefined): Record<string, unknown> {
  try { const j = JSON.parse(json ?? "{}") as unknown; return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : {}; } catch { return {}; }
}
const iso = (t: string) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

export interface AuditRowIn { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }

/**
 * An audit row as events (the runner's audit_log, or the engine's rows synced to Purser Cloud's audit_rows): one, or one
 * for each supplier a payment or a batch names (`audit:<seq>:<n>`, src/policy/proposalParties.ts), so a batch cannot hide
 * the one supplier whose bank details changed. The guard's own rows are skipped.
 */
export function auditRowEvents(tenant: string, r: AuditRowIn): GuardEvent[] {
  if (r.actor === "purser-guard") return [];
  const p = obj(r.payload_json);
  const subjectIsProposal = typeof r.subject === "string" && /^P-[\w-]{1,80}$/.test(r.subject);
  const named = [str(p.vendor) ?? str(p.payee), ...(Array.isArray(p.payees) ? p.payees.map(str) : [])].filter((n): n is string => n !== null);
  // The same supplier in two spellings of one key is one event; a name without a key keeps its own (./types.ts unnamedPayee).
  const payees = [...new Map(named.map((n) => [payeeKey(n) ?? unnamedPayee(n) ?? "", n])).values()];
  return (payees.length ? payees : [null]).flatMap((payee, i) => toGuardEvent({
    id: payees.length > 1 ? `audit:${r.seq}:${i + 1}` : `audit:${r.seq}`, tenant, at: iso(r.ts), source: "audit", kind: r.event.toLowerCase(),
    credential: str(p.credential_id) ?? str(p.credential), proposal: str(p.proposal_id) ?? (subjectIsProposal ? r.subject : null),
    agent: str(p.agent) ?? (r.event.startsWith("velocity.") ? r.subject : null), payee,
    // A blocked payment's check (src/policy/blocked.ts blockedCheck: terms_changed, unsigned, ...) is its reason code.
    reason: str(p.code) ?? str(p.reason_code) ?? str(p.check), score: typeof p.score === "number" ? p.score : null, severity: str(p.severity),
  }) ?? []);
}

export interface SecurityLogRowIn { seq: number; at: string; kind: string; detail_json: string }

/** A row of Purser Cloud's security log, of this company. A canary trip is its own kind. */
export function securityLogEvent(tenant: string, r: SecurityLogRowIn): GuardEvent | null {
  const d = obj(r.detail_json);
  const kind = r.kind === "tamper.alarm" && d.what === "canary_tripped" ? "canary.tripped" : r.kind;
  return toGuardEvent({
    id: `seclog:${r.seq}`, tenant, at: iso(r.at), source: "security_log", kind,
    credential: str(d.credential_id) ?? str(d.credential) ?? str(d.key_id), proposal: str(d.proposal) ?? str(d.proposal_id),
    agent: str(d.agent), reason: str(d.code), geo: str(d.country),
  });
}

export interface SecurityEventRowIn { id: string; at: string; kind: string; detail_json: string }

/** A row of a company's security events (key log alarms, approval-key changes, refusals told to the owners). */
export function securityEventEvent(tenant: string, r: SecurityEventRowIn): GuardEvent | null {
  if (r.kind.startsWith("guard.")) return null;
  const d = obj(r.detail_json);
  return toGuardEvent({
    id: r.id, tenant, at: iso(r.at), source: "security_event", kind: r.kind.toLowerCase(),
    credential: str(d.credential) ?? str(d.credential_id), proposal: str(d.proposal) ?? str(d.proposal_id), agent: str(d.agent),
    payee: str(d.vendor) ?? str(d.payee), reason: str(d.code), severity: str(d.severity),
  });
}
