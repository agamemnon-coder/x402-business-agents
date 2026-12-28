// Sentinel Guard's detectors: deterministic, fast, no model, no clock but the one handed in. Each reads one company's
// events (already parsed: ./types.ts GuardEvent) and yields typed findings: kind, company, severity and the ids of the
// events behind it. runDetectors splits the events by company first, so a finding never mixes two companies' evidence.
//
// The thresholds are here and only here; they change in a reviewed pull request.

import { unusual, type ActIn, type Baselines } from "./behaviour.js";
import { AT_INTAKE, TIGHTENED } from "./events.js";
import { atLeast, type FindingKind, type GuardEvent, type GuardFinding, type GuardSeverity } from "./types.js";

/** The event kinds each detector reads (as each source names them). */
export const SIGNALS = {
  signature: ["passkey.failure", "passkey.refused", "admin.auth_failure"],
  // P20-016: reconciliation mismatches, a ledger behind the bank, and a bank that says something else count as refusals.
  refusal: ["reconcile.difference", "transfer.ledger_behind", "airwallex.disagrees", "transfer.refused", "proposal.rejected", "execution.blocked", "transfer.held_before_create", "proposal.failed", "transfer.payee_unconfirmed", "payment.structuring_held", "approval.refused_cooling_off"],
  // The bank did not answer: nothing was refused, and it passes by itself (24 Dec; before, it counted as a refusal).
  bankOutage: ["airwallex.unavailable"],
  newPayee: ["payee.add_requested", "payee.added", "payee.adopted"],
  bankChange: ["payee.change_requested", "payee.changed", "ap.account_changed", "bank_details_changed"],
  payment: ["proposal.created"],
  velocity: ["velocity.tripped", "velocity.burst"],
  anomaly: ["payment.anomaly_held", "anomaly.scored"],
  keylog: ["keylog.alarm", "keylog.key_rotated", "approval_key.replaced", "approval_key.added"],
  notary: ["notary.bad_answer", "notary.partner_bad_answer", "notary.unavailable", "notary.disagreement"],
  // P20-015: the key log's cosigning witnesses (cloud/src/keylog/witness.ts, recorded by cloud/src/keylog/setup.ts).
  witness: ["witness.unavailable"],
  witnessSplit: ["witness.disagreement"],
  // P20-013: the laptop's attestation feed (src/notary/deviceFeed.ts, audited by src/engine/host.ts).
  attestation: ["notary.device_attestation_failed"],
  bootChange: ["notary.device_boot_changed"],
  transparency: ["transparency.mismatch", "code_transparency.refused"],
  pq: ["pq.verify_disagreement", "pq.self_test_failed"],
  csprng: ["csprng.health_failed"],
  api: ["rate.limited", "auth.failure", "access.denied"],
  // The runner checks the bank's webhooks itself and names it otherwise (25 Dec: before, a forged one there was no event).
  webhook: ["webhook.signature_failure", "airwallex.webhook_refused"],
  drift: ["sentinel.drift_alarm"],
  injection: ["document.injection_flagged", "invoice.fraud_suspected", "canary.tripped", "canary_tripped"],
  // 11 Dec: who controls the account, who hears about it, and whether the record holds (cloud/src/ownerNotice.ts names them).
  takeover: ["recovery.completed", "approval_key.added", "approval_key.removed", "approval_key.revoke_pending"],
  silencing: ["alert.target_removed", "chat_hook.removed"],
  tamper: ["tamper.alarm"],
  // The record's own alarms (24 Dec: integrity.record_alarm is what ./events.ts calls the integrity alarms about it).
  record: ["audit.checkpoint_reset", "integrity.record_alarm"],
  // 24 Dec: who controls the money changed, in three groups, each a finding of its own.
  controlPeople: ["person.added", "person.role_changed", "person.reactivated", "person.contact_corrected"],
  controlSafeguards: ["security.step_up_off", "security.session_longer", "security.mail_days_fewer", "security.ip_allowlist_cleared", "security.passkey_aaguids_cleared", "evidence_sink.removed"],
  controlPolicy: ["policy.signed", "policy.changed"],
  // 25 Dec, for the attacks the red team's records name that no rule saw (docs/security/guard-redteam.json).
  overreach: ["card.charge_declined", "card.purchase_refused", "card.raise_refused", "card.loosening_refused", "mcp_firewall.refused", "principal.tool_refused", "principal.identity_refused"],
  // 26 Dec: tries of an agent whose access was taken back (./refusedTries.ts), and payments refused as outside its task.
  refusedTry: ["agent.refused_try"],
  outsideTask: ["task_mandate.refused", "task_token.refused"],
  asks: ["ask.received"],
  connector: ["mcp_firewall.tool_poisoned", "mcp_firewall.tool_changed", "mcp_firewall.server_changed"],
  reading: ["claude.rejected"],
  strangeMoney: ["quarantine.held"],
  // 21 Dec: refusals that mean the signed terms were changed after the signature (invariant 2), the approval behind them
  // has no signature, or the ledger under them no longer verifies; and the submit seal at the create (src/policy/submitSeal.ts).
  tamperedTerms: ["execution.refused_unsigned", "execution.refused_ledger_tampered"],
  tamperedChecks: ["terms_changed", "unsigned", "ledger_tampered", "submit_seal"],
  // A passkey that verified: a sign-in, a step-up, an approval (cloud/src/securityAudit.ts passkey.success, with its country).
  passkeyUse: ["passkey.success"],
  // Who can do what, and who hears about it (cloud/src/securityAudit.ts and the runner's audit names).
  control: ["passkey.enrolled", "passkey.removed", "key.created", "key.revoked", "approval_key.added", "approval_key.removed", "person.added", "person.role_changed", "person.reactivated", "person.contact_corrected", "alert.target_removed", "chat_hook.removed", "security.step_up_off", "security.ip_allowlist_cleared", "security.passkey_aaguids_cleared", "evidence_sink.removed", "policy.signed"],
} as const;

const MIN = 60_000;
/** Bursts are counted in this window, ending at `now`. */
export const BURST_WINDOW_MS = 15 * MIN;
/** "Soon after": a payment to a payee within this long of a new payee or a changed bank account. */
export const FOLLOW_MS = 24 * 60 * MIN;

/** The thresholds: at or above each, the severity; the highest met applies. */
export const THRESHOLDS = {
  signaturePerCredential: [[3, "medium"], [5, "high"], [20, "critical"]],
  signaturePerTenant: [[5, "medium"], [10, "high"], [25, "critical"]],
  refusalsPerReason: [[3, "medium"], [10, "high"]],
  proposalsPerAgentHour: [[20, "medium"], [50, "high"]],
  notary: [[1, "medium"], [3, "high"]],
  witness: [[1, "medium"], [3, "high"]],
  attestation: [[1, "medium"], [3, "high"]],
  api: [[50, "medium"], [200, "high"], [1000, "critical"]],
  webhook: [[1, "low"], [10, "medium"], [50, "high"]],
  injection: [[1, "medium"], [3, "high"]],
  tamperedTerms: [[1, "high"], [3, "critical"]],
  offHours: [[1, "medium"], [3, "high"]],
  bankOutage: [[1, "low"], [3, "medium"]],
  /** Tries after its access was taken back: one is a script somebody forgot, ten in an hour are not. */
  refusedTries: [[1, "medium"], [10, "high"]],
  /** Tries under keys nobody knows: every address on the internet gets some. */
  unknownTries: [[100, "medium"]],
  /** Different tools refused one agent within an hour. */
  toolsRefused: [[4, "medium"], [7, "high"]],
  /** Payments refused as outside its task within a day. */
  outsideTask: [[2, "medium"], [6, "high"]],
  overreach: [[1, "low"], [3, "medium"], [10, "high"]],
  asksPerAgentHour: [[5, "medium"], [20, "high"]],
  connector: [[1, "medium"]],
  reading: [[1, "low"], [3, "medium"]],
  strangeMoney: [[1, "low"], [10, "medium"]],
} as const satisfies Record<string, readonly (readonly [number, GuardSeverity])[]>;

function level(n: number, t: readonly (readonly [number, GuardSeverity])[]): GuardSeverity | null {
  let out: GuardSeverity | null = null;
  for (const [at, s] of t) if (n >= at) out = s;
  return out;
}

const has = (list: readonly string[], kind: string) => list.includes(kind);
const newest = (es: readonly GuardEvent[]) => es.reduce((a, e) => (e.at > a ? e.at : a), es[0]!.at);
const oldest = (es: readonly GuardEvent[]) => es.reduce((a, e) => (e.at < a ? e.at : a), es[0]!.at);
const uniq = <T>(xs: (T | null | undefined)[]): T[] => [...new Set(xs.filter((x): x is T => x !== null && x !== undefined))];

/** The events that make a finding critical, by id: the newest 500, always the same ones for the same events. */
const alarmIds = (es: readonly GuardEvent[]): string[] => [...es].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1)).slice(0, 500).map((e) => e.id);

function finding(kind: FindingKind, tenant: string, key: string, severity: GuardSeverity, es: readonly GuardEvent[], subject: GuardFinding["subject"], summary: string): GuardFinding {
  const proposals = uniq(es.map((e) => e.proposal));
  return {
    id: `${kind}:${tenant}:${key}`, kind, tenant, severity, at: newest(es),
    subject: { ...subject, ...(proposals.length && !subject.proposals ? { proposals: proposals.slice(0, 20) } : {}) },
    count: es.length, evidence: es.map((e) => e.id).slice(0, 50), summary, since: oldest(es), synthetic: es.every((e) => e.synthetic),
    ...(severity === "critical" ? { alarm_ids: alarmIds(es) } : {}),
  };
}

function groupBy<T>(xs: readonly T[], key: (x: T) => string | null): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); if (k === null) continue; m.set(k, [...(m.get(k) ?? []), x]); }
  return m;
}

type Detector = (tenant: string, es: readonly GuardEvent[], now: Date, startedAt?: string | null) => GuardFinding[];

/**
 * A company's first week: its first approval keys, suppliers and payments are what starting looks like, so a finding made
 * of those alone is medium: told, nothing stopped (24 Dec). A changed bank account, a recovery, a key replaced or taken
 * away, and every other finding stay as they are. After the week, or with no start known, nothing is different.
 */
export const FIRST_WEEK_MS = 7 * 24 * 60 * MIN;
const within = (es: readonly GuardEvent[], startedAt: string | null | undefined, ms: number): boolean => !!startedAt && Date.parse(newest(es)) - Date.parse(startedAt) < ms;
const calmly = (s: GuardSeverity, starting: boolean): GuardSeverity => (starting && atLeast(s, "high") ? "medium" : s);

const signatureBurst: Detector = (tenant, all, now) => {
  const es = all.filter((e) => has(SIGNALS.signature, e.kind) && Date.parse(e.at) > now.getTime() - BURST_WINDOW_MS);
  const out: GuardFinding[] = [];
  for (const [cred, xs] of groupBy(es, (e) => e.credential)) {
    const s = level(xs.length, THRESHOLDS.signaturePerCredential);
    if (s) out.push(finding("signature-burst", tenant, `credential:${cred}`, s, xs, { credential: cred }, `${xs.length} failed or refused signature attempts with credential ${cred} in 15 minutes`));
  }
  const s = level(es.length, THRESHOLDS.signaturePerTenant);
  if (s) out.push(finding("signature-burst", tenant, "tenant", s, es, {}, `${es.length} failed or refused signature attempts across the company in 15 minutes`));
  return out;
};

const paymentRefusals: Detector = (tenant, all) => {
  const out: GuardFinding[] = [];
  for (const [reason, xs] of groupBy(all.filter((e) => has(SIGNALS.refusal, e.kind)), (e) => e.reason ?? e.kind)) {
    const s = level(xs.length, THRESHOLDS.refusalsPerReason);
    if (s) out.push(finding("payment-refusals", tenant, `reason:${reason}`, s, xs, { reason }, `${xs.length} payments refused for ${reason}`));
  }
  return out;
};

/** The payee an event names: its key, or for a name without one (no Latin letter: ./types.ts unnamedPayee) its fingerprint. */
const who = (e: GuardEvent): string | null => e.payee ?? (e.payee_unnamed ? `?${e.payee_unnamed}` : null);
const nameless = (payee: string) => payee.startsWith("?");
/** The payee in code's words. One without a key is not frozen (nothing could match it later), so the owner is told. */
const inWords = (payee: string) => (nameless(payee) ? "(a name without a Latin letter: the guard could not freeze it, so check it and stop its payments yourself)" : payee);
const subjectOf = (payee: string): GuardFinding["subject"] => (nameless(payee) ? {} : { payee });
/** Marks a finding that would freeze a payee and cannot. */
const orUnfrozen = (f: GuardFinding, payees: readonly string[]): GuardFinding => (payees.some(nameless) && atLeast(f.severity, "high") ? { ...f, unfrozen: true } : f);

/** How many payments these events are: a batch of twenty suppliers is twenty events and one payment. */
const payments = (es: readonly GuardEvent[]): number => new Set(es.map((e) => e.proposal ?? e.id)).size;

/** Payments (proposals) to a payee within FOLLOW_MS after the event that made it new or changed it. */
const paymentsAfter = (all: readonly GuardEvent[], payee: string, since: string) =>
  all.filter((e) => has(SIGNALS.payment, e.kind) && who(e) === payee && e.at >= since && Date.parse(e.at) - Date.parse(since) <= FOLLOW_MS);

/** With the payees a payment was asked for, in the finding: they are stopped first (./plan.ts). */
const withPaid = (f: GuardFinding, pays: readonly GuardEvent[]): GuardFinding => { const paid = uniq(pays.map((p) => p.payee)); return paid.length ? { ...f, paid } : f; };

/** Minutes from the last change before the first of these payments to that payment. */
function followed(f: GuardFinding, changes: readonly GuardEvent[], pays: readonly GuardEvent[]): GuardFinding {
  if (!pays.length) return f;
  const first = oldest(pays), before = changes.filter((e) => e.at <= first);
  if (!before.length) return f;
  const min = Math.round((Date.parse(first) - Date.parse(newest(before))) / MIN);
  // In the summary, which is what a row keeps (cloud/src/guardFacts.ts reads it back).
  return { ...f, summary: `${f.summary}, the first after ${min} min` };
}

const newPayee: Detector = (tenant, all, _now, startedAt) => {
  const out: GuardFinding[] = [];
  for (const [payee, xs] of groupBy(all.filter((e) => has(SIGNALS.newPayee, e.kind)), who)) {
    const first = xs.reduce((a, e) => (e.at < a ? e.at : a), xs[0]!.at);
    const pays = paymentsAfter(all, payee, first);
    const changed = all.some((e) => has(SIGNALS.bankChange, e.kind) && who(e) === payee);
    const s: GuardSeverity = pays.length && changed ? "critical" : pays.length ? calmly("high", within([...xs, ...pays], startedAt, FIRST_WEEK_MS)) : "low";
    out.push(withPaid(orUnfrozen(followed(finding("new-payee", tenant, `payee:${payee}`, s, [...xs, ...pays], { ...subjectOf(payee), proposals: uniq(pays.map((p) => p.proposal)) },
      `payee ${inWords(payee)} added${pays.length ? `, ${payments(pays)} payment(s) to it within a day` : ""}${changed ? ", and its bank details changed" : ""}`), xs, pays), [payee]), pays));
  }
  return out;
};

const bankDetailsChange: Detector = (tenant, all) => {
  const out: GuardFinding[] = [];
  for (const [payee, xs] of groupBy(all.filter((e) => has(SIGNALS.bankChange, e.kind)), who)) {
    const first = xs.reduce((a, e) => (e.at < a ? e.at : a), xs[0]!.at);
    const pays = paymentsAfter(all, payee, first);
    const s: GuardSeverity = pays.length ? (xs.length > 1 ? "critical" : "high") : "medium";
    out.push(withPaid(orUnfrozen(followed(finding("bank-details-change", tenant, `payee:${payee}`, s, [...xs, ...pays], { ...subjectOf(payee), proposals: uniq(pays.map((p) => p.proposal)) },
      `bank details of payee ${inWords(payee)} changed ${xs.length} time(s)${pays.length ? `, then ${payments(pays)} payment(s) to it within a day` : ""}`), xs, pays), [payee]), pays));
  }
  return out;
};

const velocitySpike: Detector = (tenant, all, now) => {
  const out: GuardFinding[] = [];
  for (const [agent, xs] of groupBy(all.filter((e) => has(SIGNALS.velocity, e.kind)), (e) => e.agent ?? "unknown")) {
    out.push(finding("velocity-spike", tenant, `agent:${agent}`, "high", xs, agent === "unknown" ? {} : { agent }, `agent ${agent} stopped by its velocity limit ${xs.length} time(s)`));
  }
  const hour = all.filter((e) => has(SIGNALS.payment, e.kind) && e.agent && Date.parse(e.at) > now.getTime() - 60 * MIN);
  for (const [agent, xs] of groupBy(hour, (e) => e.agent)) {
    const n = payments(xs), s = level(n, THRESHOLDS.proposalsPerAgentHour);
    if (s && !out.some((f) => f.subject.agent === agent)) out.push(finding("velocity-spike", tenant, `rate:${agent}`, s, xs, { agent }, `agent ${agent} proposed ${n} payments in an hour`));
  }
  return out;
};

const anomalyScore: Detector = (tenant, all) => {
  const xs = all.filter((e) => has(SIGNALS.anomaly, e.kind) && (e.kind === "payment.anomaly_held" || (e.score ?? 0) >= 0.7));
  return [...groupBy(xs, (e) => e.proposal ?? e.id)].map(([key, ys]) => {
    const top = Math.max(...ys.map((e) => e.score ?? (e.kind === "payment.anomaly_held" ? 0.8 : 0)));
    const agent = ys.find((e) => e.agent)?.agent;
    return finding("anomaly-score", tenant, `proposal:${key}`, top >= 0.9 ? "critical" : "high", ys, agent ? { agent } : {}, `payment ${key} scored ${top.toFixed(2)} as an anomaly`);
  });
};

const keyLog: Detector = (tenant, all, _now, startedAt) => {
  const alarms = all.filter((e) => e.kind === "keylog.alarm");
  const rotations = all.filter((e) => has(SIGNALS.keylog, e.kind) && e.kind !== "keylog.alarm");
  const out: GuardFinding[] = [];
  if (alarms.length) out.push(finding("key-log-event", tenant, "alarm", "critical", alarms, {}, `the approval key log raised ${alarms.length} alarm(s)`));
  const starting = rotations.length > 0 && rotations.every((e) => e.kind === "approval_key.added") && within(rotations, startedAt, FIRST_WEEK_MS);
  if (rotations.length) out.push(finding("key-log-event", tenant, "rotation", calmly(rotations.length > 1 ? "high" : "medium", starting), rotations, {}, `${rotations.length} approval or log key change(s)`));
  return out;
};

/** One detector per "any event of these kinds is a finding at this level" rule. */
const countRule = (kind: FindingKind, kinds: readonly string[], t: readonly (readonly [number, GuardSeverity])[], words: string): Detector => (tenant, all) => {
  const xs = all.filter((e) => has(kinds, e.kind));
  const s = xs.length ? level(xs.length, t) : null;
  return s ? [finding(kind, tenant, "all", s, xs, {}, `${xs.length} ${words}`)] : [];
};

/** A record's own severity (Sentinel's drift alarms), the highest of them. */
const recordRule = (kind: FindingKind, kinds: readonly string[], fallback: GuardSeverity, words: string): Detector => (tenant, all) => {
  const xs = all.filter((e) => has(kinds, e.kind));
  if (!xs.length) return [];
  const s = xs.map((e) => e.severity ?? fallback).reduce((a, b) => (atLeast(b, a) ? b : a), "low" as GuardSeverity);
  return [finding(kind, tenant, "all", s, xs, {}, `${xs.length} ${words}`)];
};

/**
 * A control change (`kinds`), then within a day a payee whose bank details changed or a new payee, and payments to it.
 * One finding per change: its severity is the follow-up's (`withPay` with payments, `withChange` with the change alone,
 * `alone` with neither); the payee and the payments are its subject, so the playbook can hold and freeze them.
 */
const followedByPayeeChange = (kind: FindingKind, kinds: readonly string[], sev: { alone: GuardSeverity; withChange: GuardSeverity; withPay: GuardSeverity }, words: string, payeeKinds: readonly string[]): Detector => (tenant, all, _now, startedAt) => {
  const out: GuardFinding[] = [];
  for (const c of all.filter((e) => has(kinds, e.kind))) {
    const after = (e: GuardEvent) => e.at >= c.at && Date.parse(e.at) - Date.parse(c.at) <= FOLLOW_MS;
    const changes = all.filter((e) => has(payeeKinds, e.kind) && who(e) && after(e));
    const named = uniq(changes.map(who)).map((p) => ({ p, pays: paymentsAfter(all, p, c.at) }));
    // Those with a payment first: in the words, and where a list is cut.
    const payees = [...named.filter((x) => x.pays.length), ...named.filter((x) => !x.pays.length)].map((x) => x.p), pays = named.flatMap((x) => x.pays);
    // The first approval key, then the first suppliers: how every company starts.
    const starting = c.kind === "approval_key.added" && changes.every((e) => has(SIGNALS.newPayee, e.kind)) && within([c, ...changes, ...pays], startedAt, FIRST_WEEK_MS);
    const s = calmly(pays.length ? sev.withPay : changes.length ? sev.withChange : sev.alone, starting);
    const subject: GuardFinding["subject"] = payees.length ? { ...subjectOf(payees.find((p) => !nameless(p)) ?? payees[0]!), ...(payees.some((p) => !nameless(p)) ? { payees: payees.filter((p) => !nameless(p)) } : {}), ...(pays.length ? { proposals: uniq(pays.map((x) => x.proposal)).slice(0, 20) } : {}) } : {};
    out.push(withPaid(orUnfrozen(followed(finding(kind, tenant, c.id, s, [c, ...changes, ...pays], subject,
      `${c.kind}${changes.length ? `, then ${changes.length} payee change(s) (${payees.slice(0, 3).map(inWords).join(", ")})` : ""}${pays.length ? ` and ${payments(pays)} payment(s) to it` : ""} within a day: ${words}`), changes, pays), payees), pays));
  }
  return out;
};

/** A signed rule or a setting that only got tighter, a stop pulled among them (./events.ts reads it): no change of who controls the money. */
const tighter = (e: GuardEvent): boolean => has(SIGNALS.controlPolicy, e.kind) && e.reason === TIGHTENED;

const CONTROL = [
  { key: "people", kinds: SIGNALS.controlPeople, words: "change(s) to who may do what" },
  { key: "safeguards", kinds: SIGNALS.controlSafeguards, words: "safeguard(s) switched off or taken away" },
  { key: "policy", kinds: SIGNALS.controlPolicy, words: "change(s) to the payment rules" },
] as const;
/**
 * Who controls the money changed (24 Dec): a person, a safeguard or a payment rule, one finding for each. Alone: medium,
 * the owners are told. High when a new payee follows within a day, or a payment that the old limit to pay alone would have
 * kept for a signature. It holds and freezes nothing itself: a payment to a new payee is the new-payee finding's to hold.
 */
const controlChange: Detector = (tenant, all, _now, startedAt) => {
  const out: GuardFinding[] = [];
  for (const g of CONTROL) {
    const xs = all.filter((e) => has(g.kinds, e.kind) && !tighter(e));
    if (!xs.length) continue;
    const soon = (e: GuardEvent, c: GuardEvent) => e.at >= c.at && Date.parse(e.at) - Date.parse(c.at) <= FOLLOW_MS;
    const payees = all.filter((e) => has(SIGNALS.newPayee, e.kind) && xs.some((c) => soon(e, c)));
    // An amount that is not known counts as above the old limit.
    const over = all.filter((e) => has(SIGNALS.payment, e.kind) && who(e) && xs.some((c) => c.old_limit_eur !== undefined && soon(e, c) && (e.eur === undefined || e.eur > c.old_limit_eur)));
    const es = [...xs, ...payees, ...over];
    const s = payees.length || over.length ? calmly("high", within(es, startedAt, FIRST_WEEK_MS)) : "medium";
    out.push(finding("control-change", tenant, g.key, s, es, {},
      `${xs.length} ${g.words}${payees.length ? `, then ${new Set(payees.map(who)).size} new payee(s) within a day` : ""}${over.length ? `, then ${payments(over)} payment(s) above the old limit within a day` : ""}`));
  }
  return out;
};

const injection: Detector = (tenant, all) => {
  const every = all.filter((e) => has(SIGNALS.injection, e.kind)), screened = new Set(every.filter((e) => e.doc && e.reason !== AT_INTAKE).map((e) => e.doc));
  // One document is one: the row of its arrival is left out where the screen's own row says it already (25 Dec).
  const xs = every.filter((e) => e.reason !== AT_INTAKE || !e.doc || !screened.has(e.doc));
  if (!xs.length) return [];
  const canary = xs.some((e) => e.kind === "canary.tripped" || e.kind === "canary_tripped");
  const s = canary ? "critical" : level(xs.length, THRESHOLDS.injection)!;
  const agents = uniq(xs.map((e) => e.agent));
  const f = finding("injection-campaign", tenant, "all", s, xs, agents.length === 1 ? { agent: agents[0]! } : {}, `${xs.length} injected or fraudulent document(s)${canary ? ", a canary account tripped" : ""}${agents.length ? ` (agents: ${agents.join(", ")})` : ""}`);
  // Critical only for the canary trip: a cheap injection flag after it does not make the alarm new (the alarm pause).
  if (canary) {
    const trips = xs.filter((e) => e.kind === "canary.tripped" || e.kind === "canary_tripped");
    f.alarm_at = newest(trips);
    f.alarm_ids = alarmIds(trips);
  }
  return [f];
};

/**
 * Refused because what was signed was changed (21 Dec): an execution refused for changed terms, a missing approval
 * signature or a rewritten ledger, or the submit seal at the create. Counted by PAYMENT (distinct proposals), never by log
 * row: one refusal writes two rows and a retry adds more. Notaries that did not co-sign (check notary_unsigned, an outage
 * looks the same) are not tampering and are not counted; a notary refusal for something wrong on record (notary_tampered:
 * a forged or unpinned co-signature, a broken policy chain) is, and is critical at once. One payment: high; three: critical.
 */
const signedTermsTamper: Detector = (tenant, all) => {
  const xs = all.filter((e) => (has(SIGNALS.tamperedTerms, e.kind) && e.reason !== "notary_unsigned")
    || (e.reason !== null && has(SIGNALS.tamperedChecks, e.reason) && (e.kind === "execution.blocked" || e.kind === "transfer.held_before_create" || e.kind === "transfer.retry_stopped")));
  const payments = new Set(xs.map((e) => e.proposal ?? `event:${e.id}`));
  // A notary co-signature on record that is forged, from an unpinned key, or a policy chain that does not stand: critical
  // at once (review C4), whatever the count.
  const forged = xs.some((e) => e.reason === "notary_tampered");
  const s = forged ? "critical" : payments.size ? level(payments.size, THRESHOLDS.tamperedTerms) : null;
  return s ? [finding("signed-terms-tamper", tenant, "all", s, xs, {}, `${payments.size} payment(s) refused because what the CFO signed was changed after the signature (terms, approval, payee or ledger)`)] : [];
};

/** Two countries for one passkey within this long: no one flies that fast, though a person may live near a border (NEIGHBOURS). */
export const IMPOSSIBLE_TRAVEL_MS = 60 * MIN;
/**
 * Countries one can go between within an hour, by road or because a phone near a border answers through the other one's
 * network (24 Dec). Each pair once. A pair that is not here counts as far, so a missing one costs an alarm, not a miss.
 */
const NEIGHBOURS: ReadonlySet<string> = new Set(`AD-ES AD-FR AL-GR AL-ME AL-MK AT-CH AT-CZ AT-DE AT-HU AT-IT AT-LI AT-SI AT-SK BA-HR BA-ME BA-RS BE-DE BE-FR BE-LU BE-NL
  BG-GR BG-MK BG-RO BG-RS BG-TR CA-US CH-DE CH-FR CH-IT CH-LI CZ-DE CZ-PL CZ-SK DE-DK DE-FR DE-LU DE-NL DE-PL DK-SE EE-FI EE-LV ES-FR ES-GI ES-PT FI-NO FI-SE FR-GB FR-IT
  FR-LU FR-MC GB-IE GR-MK GR-TR HR-HU HR-ME HR-RS HR-SI HU-RO HU-RS HU-SI HU-SK HU-UA IT-SI IT-SM IT-VA LT-LV LT-PL MD-RO MD-UA ME-RS MK-RS MX-US NO-SE PL-SK PL-UA RO-RS RO-UA SK-UA`.split(/\s+/));
const neighbours = (cs: readonly string[]): boolean => cs.length === 2 && NEIGHBOURS.has([...cs].sort().join("-"));

/**
 * One approver's passkey (its credential) used from two countries within IMPOSSIBLE_TRAVEL_MS (21 Dec): high, the session
 * or the device is not where its person is; medium when the two touch. Three countries or more in that time: critical.
 */
const impossibleTravel: Detector = (tenant, all) => {
  const out: GuardFinding[] = [];
  const uses = all.filter((e) => has(SIGNALS.passkeyUse, e.kind) && e.geo && e.credential).sort((a, b) => (a.at < b.at ? -1 : 1));
  for (const [cred, xs] of groupBy(uses, (e) => e.credential)) {
    let worst: { countries: Set<string>; es: GuardEvent[]; s: GuardSeverity } | null = null;
    for (let i = 0; i < xs.length; i++) {
      const win = xs.filter((e) => e.at >= xs[i]!.at && Date.parse(e.at) - Date.parse(xs[i]!.at) <= IMPOSSIBLE_TRAVEL_MS);
      const countries = new Set(win.map((e) => e.geo!));
      const s: GuardSeverity = countries.size > 2 ? "critical" : neighbours([...countries]) ? "medium" : "high";
      // The worst by severity: a far pair is never hidden behind a pair of neighbours.
      if (countries.size > 1 && (!worst || !atLeast(worst.s, s) || (s === worst.s && countries.size > worst.countries.size))) worst = { countries, es: win, s };
    }
    if (worst) out.push(finding("impossible-travel", tenant, `credential:${cred}`, worst.s, worst.es, { credential: cred },
      `passkey ${cred} used from ${worst.countries.size} countries (${[...worst.countries].sort().join(", ")}) within an hour`));
  }
  return out;
};

/** A company's working hours, as its adapter hands them: its offset from UTC, and the hours a day starts and ends. */
export interface WorkHours { utcOffsetMinutes: number; start: number; end: number }

/** The runner's setting for its hours (`sentinel.work_hours`): "<offset from UTC in minutes>,<start hour>,<end hour>", as "60,7,19". */
export const WORK_HOURS_SETTING = "sentinel.work_hours";

/** Working hours from their setting's text, or null (not set, or not exactly that shape: the detector then stays dormant). */
export function parseWorkHours(v: string | null | undefined): WorkHours | null {
  const m = /^(-?\d{1,3}),(\d{1,2}),(\d{1,2})$/.exec((v ?? "").trim());
  if (!m) return null;
  const [off, start, end] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return off >= -720 && off <= 840 && start >= 0 && start < end && end <= 24 ? { utcOffsetMinutes: off, start, end } : null;
}

/**
 * Who can do what changed outside the company's working hours (21 Dec): a passkey or key added or removed, a person or
 * role added or changed, an alert target removed, before `start` or from `end` local time, or on a weekend. One: medium
 * (the owners are told); three or more: high, and the next approval needs a fresh passkey check. It changes no limit and
 * blocks nothing by itself. Only for a company whose hours its adapter gives (runDetectors' workHours): guessed hours
 * (UTC for everyone) would alarm on every company set up in the evening.
 */
export const offHoursControlChange = (hours: WorkHours | null): Detector => (tenant, all) => {
  if (!hours) return [];
  const off = (e: GuardEvent) => {
    const local = new Date(Date.parse(e.at) + hours.utcOffsetMinutes * MIN);
    const h = local.getUTCHours(), d = local.getUTCDay();
    return d === 0 || d === 6 || h < hours.start || h >= hours.end;
  };
  const xs = all.filter((e) => has(SIGNALS.control, e.kind) && !tighter(e) && off(e));
  const s = xs.length ? level(xs.length, THRESHOLDS.offHours) : null;
  return s ? [finding("off-hours-control-change", tenant, "all", s, xs, {}, `${xs.length} change(s) to who can do what outside working hours (${[...new Set(xs.map((e) => e.kind))].slice(0, 4).join(", ")})`)] : [];
};

/** Amounts that climb: so many of one agent's payments in a day, each above the one before, from at most half the limit to
 *  at least this part of it; and at least `of` of all its payments that day, since among many ordinary bills some always climb. */
export const CLIMB = { steps: 5, from: 0.5, to: 0.8, of: 0.5 } as const;
/** The longest run of payments, in order of time, each larger than the one before (at most the newest 400 are looked at). */
function climbing(xs: readonly GuardEvent[]): GuardEvent[] {
  const s = [...xs].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1)).slice(-400), best: GuardEvent[][] = [];
  s.forEach((e, i) => { let b: GuardEvent[] = []; for (let j = 0; j < i; j++) if (s[j]!.eur! < e.eur! && best[j]!.length > b.length) b = best[j]!; best.push([...b, e]); });
  return best.reduce((a, b) => (b.length > a.length ? b : a), []);
}

/**
 * An agent that drifts from what it is there for (P12-034, 26 Dec), by plain rules over what it did: one tool after
 * another refused; amounts that feel their way up to the CFO's limit to pay alone (only where the limit is known); and
 * payments refused as outside its task. Nothing of what it wrote or thought is read. It only tells, and at high pauses.
 */
export const agentDrift = (aloneEur: number | null): Detector => (tenant, all, now) => {
  const out: GuardFinding[] = [], hour = now.getTime() - 60 * MIN, about = (agent: string): GuardFinding["subject"] => ({ agent, proposals: [] });
  const named = all.filter((e) => e.agent !== null || e.who !== undefined), agentOf = (e: GuardEvent) => e.agent ?? e.who ?? null;
  for (const [agent, xs] of groupBy(named.filter((e) => e.tool !== undefined && Date.parse(e.at) > hour), agentOf)) {
    const tools = uniq(xs.map((e) => e.tool)), s = level(tools.length, THRESHOLDS.toolsRefused);
    if (s) out.push(finding("agent-drift", tenant, `tools:${agent}`, s, xs, about(agent), `${tools.length} different tools refused agent ${agent} in an hour`));
  }
  for (const [agent, xs] of groupBy(named.filter((e) => has(SIGNALS.outsideTask, e.kind) && Date.parse(e.at) > now.getTime() - 24 * 60 * MIN), agentOf)) {
    const s = level(xs.length, THRESHOLDS.outsideTask);
    if (s) out.push(finding("agent-drift", tenant, `task:${agent}`, s, xs, about(agent), `${xs.length} payment(s) of agent ${agent} refused as outside its task`));
  }
  if (aloneEur !== null && aloneEur > 0) for (const [agent, xs] of groupBy(named.filter((e) => e.act === "pay" && e.eur !== undefined && e.eur > 0 && e.eur <= aloneEur && Date.parse(e.at) > now.getTime() - 24 * 60 * MIN), agentOf)) {
    const up = climbing(xs);
    if (up.length >= CLIMB.steps && up.length >= xs.length * CLIMB.of && up[0]!.eur! <= aloneEur * CLIMB.from && up.at(-1)!.eur! >= aloneEur * CLIMB.to) out.push(finding("agent-drift", tenant, `climb:${agent}`, "medium", up, about(agent), `${up.length} payments of agent ${agent} in a day, each larger than the one before, up to the limit to pay alone`));
  }
  return out;
};

/**
 * An agent that keeps trying what it may not (25 Dec): charges its card refused, tools it does not have, calls the
 * firewall stopped; or an outside agent that floods the company with requests. Each was refused already; what is new is
 * that it goes on. High pauses the agent, which a person undoes. A call that names no agent counts for "unknown".
 */
const agentOverreach: Detector = (tenant, all, now) => {
  const out: GuardFinding[] = [], about = (agent: string): GuardFinding["subject"] => (agent === "unknown" ? {} : { agent, proposals: [] });
  for (const [agent, xs] of groupBy(all.filter((e) => has(SIGNALS.overreach, e.kind)), (e) => e.agent ?? "unknown")) {
    out.push(finding("agent-overreach", tenant, `agent:${agent}`, level(xs.length, THRESHOLDS.overreach)!, xs, about(agent), `${xs.length} thing(s) refused that agent ${agent} may not do`));
  }
  // 26 Dec: its access was taken back and it tries on. A row stands for as many tries as it says.
  for (const [agent, xs] of groupBy(all.filter((e) => has(SIGNALS.refusedTry, e.kind)), (e) => e.agent ?? "unknown")) {
    const tries = Math.max(...xs.map((e) => e.tries ?? 1)), s = level(tries, agent === "unknown" ? THRESHOLDS.unknownTries : THRESHOLDS.refusedTries);
    if (s) out.push(finding("agent-overreach", tenant, `tries:${agent}`, s, xs, about(agent), agent === "unknown" ? `${tries} or more tries in an hour with a key nobody knows` : `agent ${agent} tried ${tries} time(s) or more in an hour after its access was taken back`));
  }
  for (const [agent, xs] of groupBy(all.filter((e) => has(SIGNALS.asks, e.kind) && Date.parse(e.at) > now.getTime() - 60 * MIN), (e) => e.agent)) {
    const s = level(xs.length, THRESHOLDS.asksPerAgentHour);
    if (s) out.push(finding("agent-overreach", tenant, `asks:${agent}`, s, xs, about(agent), `${xs.length} requests by outside agent ${agent} in an hour`));
  }
  return out;
};

/** What was odd, in code's words; cloud/src/guardFacts.ts reads them back for the owners. */
export const ODD_WORDS = { hour: "at an hour", place: "from a country", act: "a kind of act", amount: "an amount" } as const;
/**
 * A person, key or agent far outside their own usual way (25 Dec, ./behaviour.ts). Dormant without baselines, and for
 * everybody with too little history. A person or key: medium, or high, and then the next approval asks one more passkey
 * check. An agent: high holds the payment itself. A person's own signature is never held by this: its payment is not named.
 */
export const unusualBehaviour = (baselines: Baselines | null): Detector => (tenant, all) => {
  if (!baselines?.size) return [];
  const acts = all.flatMap((e): (ActIn & { e: GuardEvent })[] => (e.who && e.act ? [{ who: e.who, act: e.act, at: e.at, geo: e.geo, eur: e.eur ?? null, e }] : []));
  return unusual(acts, baselines).map((u) => {
    const es = u.acts.map((a) => a.e), pays = u.is === "agent" ? uniq(u.acts.filter((a) => a.act === "pay").map((a) => a.e.proposal)).slice(0, 20) : [];
    return finding("unusual-behaviour", tenant, `who:${u.who}`, u.serious ? "high" : "medium", es, { ...(u.is === "agent" ? { agent: u.who } : {}), proposals: pays },
      `${es.length} act(s) of ${u.is} ${u.who} outside the usual: ${u.odd.map((o) => ODD_WORDS[o]).join(", ")}${u.countries.length ? ` [${u.countries.join(" ")}]` : ""} not seen before`);
  });
};

export const DETECTORS: Readonly<Record<FindingKind, Detector>> = {
  "signature-burst": signatureBurst,
  "payment-refusals": paymentRefusals,
  "new-payee": newPayee,
  "bank-details-change": bankDetailsChange,
  "velocity-spike": velocitySpike,
  "anomaly-score": anomalyScore,
  "key-log-event": keyLog,
  "notary-trouble": countRule("notary-trouble", SIGNALS.notary, THRESHOLDS.notary, "notary disagreement(s), bad answer(s) or outage(s)"),
  "device-attestation-failed": countRule("device-attestation-failed", SIGNALS.attestation, THRESHOLDS.attestation, "failed laptop attestation(s)"),
  "device-boot-changed": countRule("device-boot-changed", SIGNALS.bootChange, [[1, "high"]], "laptop boot(s) not the one the policy allows (changed or rolled back)"),
  "witness-trouble": countRule("witness-trouble", SIGNALS.witness, THRESHOLDS.witness, "key-log head(s) a cosigning witness did not take"),
  "witness-split-view": countRule("witness-split-view", SIGNALS.witnessSplit, [[1, "critical"]], "key-log head(s) a witness refused as not extending what it saw"),
  "code-transparency-mismatch": countRule("code-transparency-mismatch", SIGNALS.transparency, [[1, "critical"]], "served code mismatch(es) against the transparency log"),
  "pq-verify-disagreement": countRule("pq-verify-disagreement", SIGNALS.pq, [[1, "critical"]], "post-quantum verifier disagreement(s) or failed self-test(s)"),
  "csprng-failure": countRule("csprng-failure", SIGNALS.csprng, [[1, "critical"]], "CSPRNG health failure(s)"),
  "api-abuse": countRule("api-abuse", SIGNALS.api, THRESHOLDS.api, "rate-limit hits, auth failures or refusals on the API"),
  "webhook-signature-failure": countRule("webhook-signature-failure", SIGNALS.webhook, THRESHOLDS.webhook, "inbound webhook(s) whose signature did not check"),
  "sentinel-drift": recordRule("sentinel-drift", SIGNALS.drift, "high", "Sentinel drift alarm(s)"),
  "injection-campaign": injection,
  "account-takeover": followedByPayeeChange("account-takeover", SIGNALS.takeover, { alone: "low", withChange: "high", withPay: "critical" }, "who controls the account changed before a payee did", [...SIGNALS.bankChange, ...SIGNALS.newPayee]),
  "alert-silencing": followedByPayeeChange("alert-silencing", SIGNALS.silencing, { alone: "medium", withChange: "high", withPay: "critical" }, "the owners' alerts were cut before a payee changed", [...SIGNALS.bankChange, ...SIGNALS.newPayee]),
  "tamper-alarm": (tenant, all, now, startedAt) => {
    if (all.some((e) => has(SIGNALS.tamper, e.kind))) return countRule("tamper-alarm", SIGNALS.tamper, [[1, "critical"]], "tamper alarm(s) on the audit chain")(tenant, all, now);
    // A new company's checkpoints start once, on its first day (as cloud/src/securitySignals.ts reads them): no alarm.
    const es = all.filter((e) => !(e.reason === "first_use" && within([e], startedAt, 24 * 60 * MIN)));
    return countRule("tamper-alarm", SIGNALS.record, [[1, "high"]], "alarm(s) of the record itself (checkpoints started afresh, an anchor or a revocation that does not stand)")(tenant, es, now);
  },
  "signed-terms-tamper": signedTermsTamper,
  "impossible-travel": impossibleTravel,
  "control-change": controlChange,
  "bank-outage": countRule("bank-outage", SIGNALS.bankOutage, THRESHOLDS.bankOutage, "time(s) the bank did not answer"),
  // Its rule on amounts is dormant here: runDetectors runs it with the company's limit when its adapter gives it.
  "agent-drift": agentDrift(null),
  "agent-overreach": agentOverreach,
  "connector-trouble": countRule("connector-trouble", SIGNALS.connector, THRESHOLDS.connector, "connected tool(s) that tried to give orders or changed"),
  "reading-refused": countRule("reading-refused", SIGNALS.reading, THRESHOLDS.reading, "document(s) the model read otherwise than they say"),
  "strange-money": countRule("strange-money", SIGNALS.strangeMoney, THRESHOLDS.strangeMoney, "payment(s) from unknown senders held apart"),
  // Dormant here: runDetectors runs it with the company's baselines when its adapter gives them.
  "unusual-behaviour": unusualBehaviour(null),
  // Dormant here: runDetectors runs it with the company's hours when its adapter gives them.
  "off-hours-control-change": offHoursControlChange(null),
};

/**
 * Every detector over every company's events: split by company first, so each finding holds one company's evidence.
 * Events of another shape are dropped before (toGuardEvent); the order of the output is stable.
 */
export function runDetectors(events: readonly GuardEvent[], now: Date, o: { /** The CFO's limit to pay alone, in euros, when its adapter knows it (agentDrift). */ aloneEur?: (tenant: string) => number | null; workHours?: (tenant: string) => WorkHours | null; /** When the company started, when its adapter knows (FIRST_WEEK_MS). */ startedAt?: (tenant: string) => string | null; /** How its people, keys and agents normally act (./behaviour.ts). */ baselines?: (tenant: string) => Baselines | null } = {}): GuardFinding[] {
  const out: GuardFinding[] = [];
  for (const [tenant, es] of [...groupBy(events, (e) => e.tenant)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const hours = o.workHours?.(tenant) ?? null, started = o.startedAt?.(tenant) ?? null, usual = o.baselines?.(tenant) ?? null;
    const ds = Object.entries(DETECTORS).map(([k, d]) => (k === "off-hours-control-change" ? offHoursControlChange(hours) : k === "unusual-behaviour" ? unusualBehaviour(usual) : k === "agent-drift" ? agentDrift(o.aloneEur?.(tenant) ?? null) : d));
    for (const d of ds) out.push(...d(tenant, es, now, started).filter((f) => f.tenant === tenant && f.evidence.every((id) => es.some((e) => e.id === id))));
  }
  return out;
}
