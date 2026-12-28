// Rows as Sentinel Guard events: the runner's (and the engine's synced) audit rows, Purser Cloud's security log and a
// company's security events. Only typed fields are taken: ids, kinds, codes, a score. A payload's free text (an
// invoice's words, a memo, a reason sentence) is never carried, so it can never reach a detector's summary or the model.
// Every event passes toGuardEvent (zod; invariant 6); one that does not parse is dropped.

import { loosens } from "../policy/loosens.js";
import { actOfAudit, actOfLog } from "./behaviour.js";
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
  const p = obj(r.payload_json), act = actOfAudit(r.event), who = act && whoOf(r, p), arrived = ofInvoice(r.event, p);
  const subjectIsProposal = typeof r.subject === "string" && /^P-[\w-]{1,80}$/.test(r.subject);
  const named = [str(p.vendor) ?? str(p.payee), ...(Array.isArray(p.payees) ? p.payees.map(str) : [])].filter((n): n is string => n !== null);
  // The same supplier in two spellings of one key is one event; a name without a key keeps its own (./types.ts unnamedPayee).
  const payees = [...new Map(named.map((n) => [payeeKey(n) ?? unnamedPayee(n) ?? "", n])).values()];
  return (payees.length ? payees : [null]).flatMap((payee, i) => toGuardEvent({
    id: payees.length > 1 ? `audit:${r.seq}:${i + 1}` : `audit:${r.seq}`, tenant, at: iso(r.ts), source: "audit", kind: arrived ?? r.event.toLowerCase(),
    credential: str(p.credential_id) ?? str(p.credential), proposal: str(p.proposal_id) ?? (subjectIsProposal ? r.subject : null),
    // A tool refused inside Purser names its agent as the subject only (src/policy/principals.ts toolRefusal).
    agent: str(p.agent) ?? (r.event.startsWith("velocity.") || r.event === "principal.tool_refused" ? r.subject : r.event === "ask.received" && r.actor.startsWith("ext:") ? r.actor : null), payee,
    eur: p.eur, ...(/refused$/.test(r.event) ? { tool: typeof p.tool === "string" ? p.tool.toLowerCase() : null } : {}), ...(r.event === "agent.refused_try" ? { tries: p.tries } : {}), ...(r.event === "policy.changed" ? raised(p) : {}),
    // A blocked payment's check (src/policy/blocked.ts blockedCheck: terms_changed, unsigned, ...) is its reason code.
    ...(arrived || r.event === "document.injection_flagged" ? { doc: p.document_sha256 ?? p.doc_sha256 } : {}),
    reason: arrived ? AT_INTAKE : r.event === "policy.changed" ? ruleReason(p) : str(p.code) ?? str(p.reason_code) ?? str(p.check), score: typeof p.score === "number" ? p.score : null, severity: str(p.severity),
    ...(who ? { who, act: act === "pay" && p.kind === "policy_change" ? "rules" : act } : {}),
  }) ?? []);
}

/** The reason of such an arrival's event, so that one document is counted once (./detectors.ts injection). */
export const AT_INTAKE = "at_intake";
/**
 * What code found in an invoice when it came in stands as codes in the row of its arrival (src/ap/inbox.ts), so a false
 * account, hidden text or orders in a field that was read were no event of their own and no rule saw them (25 Dec). Orders
 * in the document's text already have a row of the screen's. Such an arrival is that event here; a practice invoice Purser made itself is not.
 */
function ofInvoice(event: string, p: Record<string, unknown>): string | null {
  if (event !== "ap.received" || p.practice === true || p.read_again === true || !Array.isArray(p.findings)) return null;
  const codes = p.findings.map((f: unknown) => (f && typeof f === "object" ? (f as { code?: unknown }).code : null));
  return codes.includes("instructions_in_document") || codes.includes("hidden_text") ? "document.injection_flagged" : codes.includes("possible_fraud") ? "invoice.fraud_suspected" : null;
}

/**
 * Whose act an audit row is, for the baselines (./behaviour.ts): the agent it names, an outside agent, or the passkey that
 * signed. Never the role a person's click runs as ("treasury"): that is nobody. In Purser Cloud a person's own acts come
 * from the security log, under their id, so its adapter leaves the passkeys out.
 */
function whoOf(r: AuditRowIn, p: Record<string, unknown>): string | null {
  const key = r.actor === "human" && p.passkey && typeof p.passkey === "object" ? str((p.passkey as Record<string, unknown>).credential_id) : null;
  return str(p.agent) ?? (r.actor.startsWith("ext:") ? r.actor : key ? `passkey:${key}`.slice(0, 120) : null);
}

/** The limit to pay alone, when this change raised it: what it was (0 when there was none). */
function raised(p: Record<string, unknown>): { old_limit_eur?: number } {
  const num = (v: unknown) => (typeof v === "string" && /^\d{1,12}(\.\d{1,2})?$/.test(v) ? Number(v) : null);
  const from = num(p.from) ?? 0, to = num(p.to);
  return p.key === "ap.alone_eur" && to !== null && to > from ? { old_limit_eur: from } : {};
}
/** The reason on a changed rule that only got tighter: no change of who controls the money (./detectors.ts controlChange). */
export const TIGHTENED = "tightened";
/** TIGHTENED when the policy's own reading (src/policy/loosens.ts) says this setting did not loosen; pulling a stop is that too. One that does not say what changed counts as loosening. */
const ruleReason = (p: Record<string, unknown>): string | null =>
  (p.method === "tightened_at_once" || (typeof p.key === "string" && typeof p.from === "string" && typeof p.to === "string" && !loosens({ key: p.key, from: p.from, to: p.to })) ? TIGHTENED : null);

export interface SecurityLogRowIn { seq: number; at: string; kind: string; detail_json: string; route?: string | null; status?: number | null; actor?: string | null }

/** The integrity alarms about Purser's own record: the audit log's anchors and checkpoints, the key log, the revocations. */
const OF_THE_RECORD = /^(audit|keylog|revocation)_[a-z_]{1,50}$/;

/**
 * A row of Purser Cloud's security log, of this company. A canary trip is its own kind, a person added (one of the many
 * access changes) too, and an integrity alarm carries what it is about; one its writer calls expected is no event.
 */
export function securityLogEvent(tenant: string, r: SecurityLogRowIn): GuardEvent | null {
  const d = obj(r.detail_json);
  if (r.kind === "integrity.alarm" && typeof d.alarm === "string" && d.alarm.startsWith("no:")) return null;
  const kind = r.kind === "tamper.alarm" && d.what === "canary_tripped" ? "canary.tripped"
    : r.kind === "integrity.alarm" && OF_THE_RECORD.test(String(d.what)) ? "integrity.record_alarm"
      : r.kind === "access.change" && r.route === "POST /v1/users" && r.status !== 202 ? "person.added" : r.kind;
  // A person or a key of the company; the platform's own admin and a stranger are nobody here.
  const who = r.actor && /^(u_[A-Za-z0-9_-]{1,80}|k[A-Za-z0-9]{12})$/.test(r.actor) ? r.actor : null, act = who && actOfLog(r.kind, r.route ?? null, who.startsWith("k"));
  return toGuardEvent({
    id: `seclog:${r.seq}`, tenant, at: iso(r.at), source: "security_log", kind,
    credential: str(d.credential_id) ?? str(d.credential) ?? str(d.key_id), proposal: str(d.proposal) ?? str(d.proposal_id),
    agent: str(d.agent), reason: kind === "integrity.record_alarm" ? str(d.reason) : str(d.code), geo: str(d.country), ...(act ? { who, act } : {}),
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
    payee: str(d.vendor) ?? str(d.payee), reason: r.kind === "policy.signed" ? (d.less_strict === "no" ? TIGHTENED : null) : str(d.code) ?? (r.kind === "audit.checkpoint_reset" ? str(d.reason) : null), severity: str(d.severity),
  });
}
