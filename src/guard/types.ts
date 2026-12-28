// Sentinel Guard's shapes (docs/security/sentinel-guard.md): what it reads (events, parsed with zod: invariant 6), what
// its detectors find, the fixed list of what it may do, and its model setting. Types, schemas and constants only.
//
// The guard may only TIGHTEN. Its action list has no approve, pay, release, lift, resume or limit change; the global
// emergency stop is not an action at all, only a proposal a person confirms with the passkey.

import { z } from "zod";
import { ACTS } from "./behaviour.js";

/** The guard's severities: the same words as Sentinel's (src/sentinel/types.ts), without "info" (a detector that finds nothing yields nothing). */
export const GUARD_SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type GuardSeverity = (typeof GUARD_SEVERITIES)[number];
export const SEVERITY_RANK: Readonly<Record<GuardSeverity, number>> = { critical: 3, high: 2, medium: 1, low: 0 };
export const atLeast = (s: GuardSeverity, min: GuardSeverity): boolean => SEVERITY_RANK[s] >= SEVERITY_RANK[min];

/** What a detector can find: one kind per detector. */
export const FINDING_KINDS = [
  "signature-burst", // failed or refused signature / passkey attempts, per company and per credential
  "payment-refusals", // refused payments, by reason
  "new-payee", // a payee added, with a payment to it soon after
  "bank-details-change", // a payee's bank details changed (payee swap)
  "velocity-spike", // an agent stopped by its velocity limit, or proposing too fast
  "anomaly-score", // a payment held as an anomaly, or scored high
  "key-log-event", // the approval key log's alarm, or its signing key rotated
  "notary-trouble", // notaries that disagree, answer badly or are unavailable
  "witness-trouble", // a cosigning witness that did not take a key-log head (P20-015)
  "device-attestation-failed", // a Purser OS laptop's quote that failed its policy (P20-013)
  "device-boot-changed", // its measured boot is not the one the policy allows: changed or rolled back (P20-013)
  "witness-split-view", // a witness refused a head as not extending what it saw: one view for the guard, another for the world
  "code-transparency-mismatch", // a served script that is not the one in the transparency log
  "pq-verify-disagreement", // the two post-quantum verifiers disagreed, or a self-test failed
  "csprng-failure", // the OS CSPRNG failed its health check
  "api-abuse", // rate-limit hits, auth failures and access refusals on the API
  "webhook-signature-failure", // inbound webhooks whose HMAC did not check
  "sentinel-drift", // Purser Sentinel's drift alarms (src/sentinel/alarms.ts), and the guard's own canary
  "injection-campaign", // documents flagged for prompt injection, canary trips, suspected invoice fraud
  "account-takeover", // an owner recovery or an approval key added or removed, then a payee change or new payee within a day
  "alert-silencing", // an alert target or chat hook removed, then a payee change within a day: the owners muted first
  "tamper-alarm", // the audit chain's tamper alarm, or the engine's audit checkpoints started afresh
  "signed-terms-tamper", // a payment refused because its terms, approval or payee were changed after the CFO signed (21 Dec)
  "impossible-travel", // one approver's passkey used from two countries too far apart in time to travel (21 Dec)
  "off-hours-control-change", // who-can-do-what changed outside the company's working hours (21 Dec)
  "control-change", // who controls the money changed: a person, a safeguard or a rule; then a new payee, or a payment the old limit stopped (24 Dec)
  "bank-outage", // the bank did not answer: calm, and never counted as a refusal (24 Dec)
  "unusual-behaviour", // a person, key or agent acted far outside their own usual way (25 Dec, ./behaviour.ts)
  "agent-drift", // an agent drifts from its task: one tool after another refused, amounts that climb to the limit, payments outside its task (26 Dec)
  "agent-overreach", // an agent kept trying what it may not: refused cards, tools and calls, or a flood of requests (25 Dec)
  "connector-trouble", // a connected tool tried to give orders, or is not the one that was looked at (25 Dec)
  "reading-refused", // the model read documents otherwise than they say, again and again (25 Dec)
  "strange-money", // many payments from unknown senders into the company's wallet (25 Dec)
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** Ids the guard keeps: plain tokens, never free text (a supplier writes free text). */
export const IdToken = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:@#/-]{0,119}$/);
/** A passkey's or key's id. In base64url one in 32 begins with - or _: until 25 Dec a burst on such a key was not counted for the key. */
const CREDENTIAL = /^[A-Za-z0-9_-][A-Za-z0-9_.:@#/-]{0,119}$/;

/**
 * One event as the guard reads it: from the security log, a company's security events, its audit rows or a committed
 * record. Every field is checked; a field that is not a plain token is dropped to null by toGuardEvent, never kept.
 */
export const GuardEvent = z.strictObject({
  /** Where it was read, and its id there ("seclog:123", "audit:45", "se_abc"). Evidence ids are these. */
  id: IdToken,
  tenant: z.string().regex(/^t_[A-Za-z0-9_-]{1,64}$/),
  at: z.iso.datetime(),
  source: z.enum(["security_log", "security_event", "audit", "record", "canary"]),
  /** The event's kind as its source names it ("passkey.failure", "payee.changed", "pq.verify_disagreement"). */
  kind: z.string().regex(/^[a-z0-9_.:-]{1,80}$/),
  credential: z.string().regex(CREDENTIAL).nullable().default(null),
  proposal: IdToken.nullable().default(null),
  agent: IdToken.nullable().default(null),
  /** The payee as a key (lower case, letters, digits and dashes): never the supplier's own words. */
  payee: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/).nullable().default(null),
  /** A payee whose name has no Latin letter or digit, so it has no key and cannot be frozen: a fingerprint of the name, to tell two apart. */
  payee_unnamed: z.string().regex(/^[0-9a-f]{8}$/).optional(),
  /** A refusal's reason as a short code ("anomaly", "payee_changed", "bad_signature"). */
  reason: z.string().regex(/^[a-z0-9_.-]{1,60}$/).nullable().default(null),
  /** An anomaly score, 0 to 1, or a severity a record carries. */
  score: z.number().min(0).max(1).nullable().default(null),
  severity: z.enum(GUARD_SEVERITIES).nullable().default(null),
  /** Where a sign-in or passkey check came from: the country only (ISO 3166 alpha-2, Cloudflare's), never an address. */
  geo: z.string().regex(/^[A-Z]{2}$/).nullable().default(null),
  /** What a payment takes out, in euros; absent when its row does not say (24 Dec: proposal.created). */
  eur: z.number().min(0).optional(),
  /** The limit to pay alone before it went up, in euros (0: there was none); only on the change that raised it. */
  old_limit_eur: z.number().min(0).optional(),
  /** The tool a refused call asked for, by its name; how many tries a row stands for (./refusedTries.ts). */
  tool: z.string().regex(/^[a-z0-9_.-]{1,64}$/).optional(), tries: z.number().int().min(1).max(1_000_000).optional(),
  /** The document this is about (its SHA-256), only on what says something of a document. */
  doc: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** Whose act this is, and what kind of act: only of what ./behaviour.ts counts (a person's id, a key's, an agent's name). */
  who: IdToken.optional(),
  act: z.enum(ACTS).optional(),
  /** Marks a synthetic event the daily canary injected: counted, acted on never. */
  synthetic: z.boolean().default(false),
});
export type GuardEvent = z.infer<typeof GuardEvent>;
export type GuardEventIn = z.input<typeof GuardEvent>;

/** A payee name as a key (lower case letters, digits, dashes; at most 60): what the guard stores and matches, and what the runner's checks read (src/policy/guardHold.ts). */
export function payeeKey(name: string | null | undefined): string | null {
  const k = String(name ?? "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return k ? k : null;
}

/** A name without a key (no Latin letter or digit), as a short fingerprint (FNV-1a): never its words. Null when it has a key, or is empty. */
export function unnamedPayee(name: string): string | null {
  const n = name.normalize("NFKC").trim().toLowerCase();
  if (!n || payeeKey(n)) return null;
  let h = 0x811c9dc5;
  for (let i = 0; i < n.length; i++) h = Math.imul(h ^ n.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Keeps a field only when it is a plain token; anything else (free text, an injection) becomes null. */
const tok = (v: unknown, re: RegExp): string | null => (typeof v === "string" && re.test(v) ? v : null);

/** An amount in euros as the policy and the terms write it ("250.00"), or null. For a comparison here only, never for paying. */
const euros = (v: unknown): number | null => (typeof v === "number" && v >= 0 && Number.isFinite(v) ? v : typeof v === "string" && /^\d{1,12}(\.\d{1,2})?$/.test(v) ? Number(v) : null);

/** An event from loose input: every field checked, anything unreadable dropped; null when the event itself is unreadable. */
export function toGuardEvent(x: Record<string, unknown>): GuardEvent | null {
  const id = /^[A-Za-z0-9][A-Za-z0-9_.:@#/-]{0,119}$/;
  const unnamed = typeof x.payee === "string" ? unnamedPayee(x.payee) : null;
  const r = GuardEvent.safeParse({
    id: x.id, tenant: x.tenant, at: x.at, source: x.source, kind: x.kind,
    credential: tok(x.credential, CREDENTIAL), proposal: tok(x.proposal, id), agent: tok(x.agent, id),
    payee: typeof x.payee === "string" ? payeeKey(x.payee) : null, ...(unnamed ? { payee_unnamed: unnamed } : {}),
    reason: tok(typeof x.reason === "string" ? x.reason.toLowerCase() : null, /^[a-z0-9_.-]{1,60}$/),
    score: typeof x.score === "number" && x.score >= 0 && x.score <= 1 ? x.score : null,
    severity: tok(x.severity, /^(critical|high|medium|low)$/),
    geo: tok(x.geo, /^[A-Z]{2}$/), ...(euros(x.eur) === null ? {} : { eur: euros(x.eur) }), ...(euros(x.old_limit_eur) === null ? {} : { old_limit_eur: euros(x.old_limit_eur) }),
    ...(tok(x.tool, /^[a-z0-9_.-]{1,64}$/) ? { tool: x.tool } : {}), ...(typeof x.tries === "number" && Number.isInteger(x.tries) && x.tries >= 1 && x.tries <= 1_000_000 ? { tries: x.tries } : {}),
    ...(tok(x.doc, /^[0-9a-f]{64}$/) ? { doc: x.doc } : {}),
    ...(tok(x.who, id) && typeof x.act === "string" && (ACTS as readonly string[]).includes(x.act) ? { who: x.who, act: x.act } : {}),
    synthetic: x.synthetic === true,
  });
  return r.success ? r.data : null;
}

/** What a detector found: typed, one company's only, with the ids of the events behind it. */
export interface GuardFinding {
  /** Stable for the same kind, company, subject and window. */
  id: string;
  kind: FindingKind;
  tenant: string;
  severity: GuardSeverity;
  /** The newest event behind it. */
  at: string;
  /**
   * The newest event that makes the finding as severe as it is, when that is not simply the newest (an injection
   * campaign is critical only for its canary trip, not for the cheap flags beside it). What the alarm pause dedupes on
   * (src/policy/alarmPause.ts). Absent: `at`.
   */
  alarm_at?: string;
  /** Of a critical finding: the ids of every event that makes it critical, the newest 500. What an owner's "no" to a proposed stop answers. */
  alarm_ids?: string[];
  /** What it is about; each a plain token. */
  subject: { credential?: string; agent?: string; payee?: string; /** Every payee it names, when there may be more than one (24 Dec). */ payees?: string[]; reason?: string; proposals?: string[] };
  count: number;
  /** The ids of the events behind it, all of this company. */
  evidence: string[];
  /** Code's words: a template with counts and ids, never a supplier's or a model's text. */
  summary: string;
  /** The oldest event behind it: when it began. What the owners read of the ledger is counted from here (cloud/src/guard.ts). */
  since?: string;
  /** The payees of it that a payment was asked for: stopped before the others (./plan.ts). */
  paid?: string[];
  /** A payee behind it cannot be frozen (its name has no key): the owners are told in an alert of its own. */
  unfrozen?: true;
  /** Built from the daily canary's synthetic events only. */
  synthetic: boolean;
}

/** What the guard may do: tighten only. Nothing here approves, pays, releases, lifts, resumes or changes a limit. */
export const GUARD_ACTIONS = ["hold_payment", "pause_agent", "freeze_payee", "require_step_up", "alert_owners", "open_incident"] as const;
export type GuardAction = (typeof GUARD_ACTIONS)[number];
/** What the guard may only propose, for an owner to confirm with the passkey: never executed by the guard. */
export const GUARD_PROPOSALS = ["emergency_stop"] as const;
export type GuardProposalKind = (typeof GUARD_PROPOSALS)[number];

export interface PlannedAction {
  action: GuardAction;
  tenant: string;
  /** The proposal, agent or payee key it targets; the company for require_step_up, alert_owners and open_incident. */
  target: string;
  /** The detector finding that supports it: always one, of this company, of a matching kind and severity. */
  finding: string;
  why: string;
  /** The severity of that finding, and when it began: set by the pass for the adapter to keep. */
  severity?: GuardSeverity;
  since?: string;
  /** It stops no money that is asked for now (a supplier without a payment, an incident of a medium finding): at most half of the hour goes to these. */
  spare?: true;
  /** "detector": code's playbook; "triage": the model asked for it and a finding supports it. */
  from: "detector" | "triage";
}

export interface PlannedProposal {
  kind: GuardProposalKind; tenant: string; finding: string; why: string;
  /** The ids of the events it is made on: a "no" answers these, and no other alarm. */
  alarms: string[];
}

/**
 * The model the triage runs on: the strongest the repository evaluated, pinned, overridable by the owner through
 * GUARD_MODEL (runner environment, or the Worker's var). A model off the evaluated list is refused (src/claude/models.ts).
 */
export const GUARD_MODEL_DEFAULT = "claude-opus-5-5";
/** Tightening actions a company's guard may take in an hour; past it, only alerts. */
export const GUARD_ACTIONS_PER_HOUR = 10;
/** Triage calls per company per hour at most (each only when its findings changed). */
export const GUARD_TRIAGE_PER_HOUR = 4;
