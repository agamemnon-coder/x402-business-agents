// The plug between the pattern watch and Sentinel Guard. A finding of ./watch.ts becomes a GuardFinding of a kind the
// guard's playbook already knows (src/guard/plan.ts), so nothing new may be done and nothing in the playbook changes:
//
//   tell   anomaly-score, medium      alert_owners, open_incident
//   stop   anomaly-score, high        hold_payment (and pause_agent when an agent was fooled)
//          bank-details-change, high  hold_payment, freeze_payee: a known supplier on another account
//          new-payee, high            hold_payment, freeze_payee: a new supplier
//
// They stand beside the detectors' findings and take nothing from them (planBeside; docs/security/sentinel-lab.md, "How to
// plug it in"): every stop of the detectors stays, and the watch decides only whether it is told loudly. A finding never
// approves, pays, releases or loosens anything: a GuardFinding cannot.

import { capActions, playbook, TIGHTENING } from "../plan.js";
import { GUARD_ACTIONS_PER_HOUR, SEVERITY_RANK, type GuardAction, type FindingKind, type GuardFinding, type PlannedAction } from "../types.js";
import type { Fact } from "./facts.js";
import { nextMorning } from "./holidays.js";
import { watchAll, type Sign, type WatchFinding } from "./watch.js";

const NEW_SUPPLIER: ReadonlySet<Sign> = new Set(["look-alike", "copied-bill", "big-first-bill", "many-new-payees", "many-small-bills", "shared-account", "only-customer", "same-hands"]);
/** Only a document that carried an instruction says the agent itself was fooled. */
const FOOLED: Sign = "after-flagged-document";

/** Whether the payee itself is frozen with the payment: it is new here, or on an account it never used. A bill paid twice freezes nobody. */
export function freezes(f: WatchFinding): boolean {
  return f.level === "stop" && (f.signs.includes("new-account") || f.signs.some((s) => NEW_SUPPLIER.has(s)));
}

/**
 * What the detectors say from one day's events and the watch judges from a year's payments: a payment the policy already
 * holds for a person, a supplier that is new. Never a changed account: that is always told.
 */
export const MAY_BE_CALM: ReadonlySet<FindingKind> = new Set(["anomaly-score", "new-payee"]);

/** What the watch made of a company: null when its ledger could not be read. */
export interface Seen { findings: readonly GuardFinding[]; /** Payments ordinary to the watch (./watch.ts Watch.weigh). */ ordinary: ReadonlySet<string>; /** False when a late row could not be read (src/policy/watchFacts.ts). */ whole: boolean; }

/**
 * Whether a detectors' finding is told calmly: a line on the page, no message. Only when the watch itself saw every
 * payment it names and found each ordinary. Never a critical one, never one whose payee could not be frozen, and never
 * when the ledger, or a late row of it, could not be read. It changes nothing but how loudly the finding is told.
 */
export function isCalm(f: GuardFinding, seen: Seen | null): boolean {
  // A finding lists at most twenty payments: with that many, there may be more.
  const held = f.subject.proposals ?? [];
  return !!seen && seen.whole && !f.synthetic && !f.unfrozen && f.severity !== "critical" && MAY_BE_CALM.has(f.kind)
    && held.length > 0 && held.length < 20 && held.every((p) => seen.ordinary.has(p));
}

/** What the page says of a calm finding that stopped something; a person lets it go on, with the passkey as for any other. */
export interface CalmLine { finding: string; proposals: string[]; agents: string[]; payees: string[]; nl: string; en: string }
export interface Beside {
  /** Exactly the detectors' own playbook, but for the message: the watch takes nothing out of it. */
  today: PlannedAction[];
  /** What the watch adds. */
  watch: PlannedAction[];
  /** The detectors' messages to the owners, about whatever is not calm, the most serious first: `nextAlerts` says which goes now. */
  alert: PlannedAction[];
  /** The watch's own messages, one per finding: apart, so none takes the place of the detectors' or of another. */
  watchAlert: PlannedAction[];
  calm: CalmLine[];
}
function calmLine(finding: string, proposals: string[], agents: string[], payees: string[]): CalmLine | null {
  if (!proposals.length && !agents.length && !payees.length) return null;
  return { finding, proposals, agents, payees, nl: agents.length ? "Purser heeft de agent gepauzeerd. Het lijkt gewoon. Laat het doorgaan." : "Purser houdt dit vast. Het lijkt gewoon. Laat het doorgaan.", en: agents.length ? "Purser paused the agent. It looks ordinary. Let it go on." : "Purser is holding this. It looks ordinary. Let it go on." };
}
const same = (a: PlannedAction, b: PlannedAction) => a.tenant === b.tenant && a.action === b.action && a.target === b.target;

const alerts = (fs: readonly GuardFinding[]) => playbook(fs).filter((a) => a.action === "alert_owners");

/** One company's plan with the watch beside the detectors. With `seen` null it is the detectors' plan and no other. */
export function planBeside(detected: readonly GuardFinding[], seen: Seen | null): Beside {
  const all = playbook(detected), today = all.filter((a) => a.action !== "alert_owners"), added = seen?.findings ?? [];
  const watch = playbook(added).filter((a) => a.action !== "alert_owners");
  const loud = detected.filter((f) => !isCalm(f, seen)).sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.id < b.id ? -1 : 1));
  const alert = seen ? loud.flatMap((f) => alerts([f])) : alerts(detected), watchAlert = added.flatMap((f) => alerts([f]));
  const calm = detected.filter((f) => isCalm(f, seen)).flatMap((f): CalmLine[] => {
    const of = (action: PlannedAction["action"]) => today.filter((a) => a.action === action && a.finding === f.id).map((a) => a.target), l = calmLine(f.id, of("hold_payment"), of("pause_agent"), of("freeze_payee"));
    return l ? [l] : [];
  });
  return { today, watch, alert, watchAlert, calm };
}

/**
 * Of the messages not told yet, the one that goes this pass, and every one about a payee that could not be frozen. The
 * guard alone names its most serious finding or nobody; a finding that was calm and turned loud must not wait behind
 * one the owners know already.
 */
export const nextAlerts = (untold: readonly PlannedAction[], findings: readonly GuardFinding[]): PlannedAction[] => {
  const always = (a: PlannedAction) => !!findings.find((f) => f.id === a.finding)?.unfrozen, first = untold.find((a) => !always(a));
  return untold.filter((a) => a === first || always(a));
};

/** The watch's own tightening actions per company per hour: beside the detectors' cap, never out of it. */
export const WATCH_ACTIONS_PER_HOUR = 10;
/** The watch's messages per company per hour. An adapter sends only so many an hour (cloud/src/alerts.ts): the watch must leave room for a critical one. */
export const WATCH_ALERTS_PER_HOUR = 3;
/** The detectors' further messages per company per hour (./port.ts nextAlerts). A critical one always goes. */
export const NEXT_ALERTS_PER_HOUR = 3;
/**
 * The hourly caps, each over its own: `done` counts this hour's tightening actions by whose finding they came from
 * (ofWatch). So however much the watch adds, the detectors' actions that run are those that would have run without it.
 */
export function capBeside(plan: Omit<Beside, "calm">, done: { today: number; watch: number }, perHour = GUARD_ACTIONS_PER_HOUR): { run: PlannedAction[]; capped: PlannedAction[] } {
  const a = capActions([...plan.today, ...plan.alert], done.today, perHour), b = capActions([...plan.watch.filter((w) => !a.run.some((t) => same(t, w))), ...plan.watchAlert], done.watch, WATCH_ACTIONS_PER_HOUR);
  // capActions would tell of the watch's full cap every pass: its findings have their own messages, and what was held back is logged.
  return { run: [...a.run, ...b.run.filter((x) => x.action !== "alert_owners" || plan.watchAlert.includes(x))], capped: [...a.capped, ...b.capped] };
}

/** Whether a finding's id is the watch's, as a guard's record keeps it. */
export const ofWatch = (r: { finding: string }): boolean => /^[a-z-]+:.*:watch:/.test(r.finding);
/**
 * The records the detectors' own plan is compared with. What a person undid of the watch's answers the watch only: else
 * lifting a hold of the watch would also lift the detectors' hold on the same payment, which without it had still come.
 */
export const recordsForToday = <R extends { finding: string; status: string }>(recent: readonly R[]): R[] => recent.filter((r) => !(r.status === "undone" && ofWatch(r)));

interface Rec { action: GuardAction; target: string; finding: string; status: string; at: string; undone_at?: string | null }
const DAY = 86_400_000;
/** How far back passBeside reads the records: over the longest run of closed days, so a stop from before it is still told of. */
export const BESIDE_DAYS = 14;
const STOPS: ReadonlySet<GuardAction> = new Set(["hold_payment", "pause_agent", "freeze_payee"]);
/** The id of a message of passBeside's own: about no one finding. */
const cappedId = (tenant: string, day: string) => `anomaly-score:${tenant}:capped:${day}`;
const morningId = (tenant: string, day: string) => `anomaly-score:${tenant}:morning:${day}`, ofMorning = (r: { finding: string }) => /^anomaly-score:.*:morning:\d{4}-\d\d-\d\d$/.test(r.finding);
/**
 * What was stopped, still stands the next working morning and was never told: one message about all of it, once, or null.
 * Mostly calm stops: their line reaches only who opens the page, and until then a paused agent pays nothing. But any other
 * too, and a payee found frozen in the engine alone (cloud/src/guard.ts rowsForFrozen). Read from the records alone, so it
 * comes also when the finding has left the guard's day (a stop on Friday). A finding of its own, that supports no stop.
 */
export function stillStanding(tenant: string, recent: readonly Rec[], now: Date): GuardFinding | null {
  const t = now.getTime(), alerts = recent.filter((r) => r.action === "alert_owners");
  const due = recent.filter((r) => {
    const at = Date.parse(r.at), morning = nextMorning(at);
    return r.status === "active" && STOPS.has(r.action) && at > t - (BESIDE_DAYS - 1) * DAY && morning <= t
      && !alerts.some((a) => (ofMorning(a) ? Date.parse(a.at) >= morning : a.finding === r.finding && Date.parse(a.at) > at - DAY));
  });
  if (!due.length) return null;
  const of = (action: GuardAction, one: string, many: string) => { const xs = [...new Set(due.filter((r) => r.action === action).map((r) => r.target))]; return xs.length ? [`${xs.length > 1 ? many : one} ${xs.slice(0, 5).join(", ")}${xs.length > 5 ? ` and ${xs.length - 5} more` : ""}`] : []; };
  const what = [...of("pause_agent", "agent", "agents"), ...of("hold_payment", "payment", "payments"), ...of("freeze_payee", "supplier", "suppliers")].join("; ");
  return { id: morningId(tenant, now.toISOString().slice(0, 10)), kind: "anomaly-score", tenant, severity: "medium", at: now.toISOString(), subject: {}, count: due.length, evidence: [], summary: `Purser stopped this and it still stands: ${what}. You had no message about it yet. Until you let it go on, nothing of it is paid.`, synthetic: false };
}

/** The guard's own filter (guard.ts guardPass, sameAs and afterUndo): what of `planned` is new against `records`, supported by `findings`. */
export type Fresh<R> = (planned: readonly PlannedAction[], records: readonly R[], findings: readonly GuardFinding[]) => PlannedAction[];
/**
 * One company's pass, whole: what to do now, what the caps held back, and the calm lines for the page. All that is left to
 * the caller, for every company with a finding of the detectors or of the watch, or a stop that stands (`detected` may be empty):
 *
 *   - `recent` as the guard's port reads it, nothing left out, but BESIDE_DAYS back instead of a day;
 *   - `fresh`: guard.ts freshActions with this company's events;
 *   - supportFor right before each action, with the detectors' findings, the watch's, and `own`;
 *   - the alarm pause and proposeFor from the detectors' findings alone, as today;
 *   - of a model's suggestions only those that tighten, among the detectors' own (`extra`); its alert would undo the calm.
 *
 * The records must keep the time of undoing per action, as both adapters' do: with one time per restriction, lifting a
 * freeze of the watch would also answer the detectors' older one (test/sentinel-runner-undo.test.ts).
 *
 * Not proven here: after a person lifts a hold of the watch, the detectors' own hold on it may come an hour's cap later
 * than without the watch, and then push another of theirs to the next hour. It is late then, not lost.
 */
export function passBeside<R extends Rec>(o: { tenant: string; detected: readonly GuardFinding[]; seen: Seen | null; recent: readonly R[]; fresh: Fresh<R>; now: Date; extra?: readonly PlannedAction[]; perHour?: number }): { run: PlannedAction[]; capped: PlannedAction[]; calm: CalmLine[]; /** What messages of its own in `run` are about (stops that still stand in the morning, a full cap): supportFor needs them too. They support no stop. */ own: GuardFinding[] } {
  // The guard's own day, exactly as guardPass reads it; only the morning's message looks further back.
  // A record of a message may say it failed: such a one counts for an hour.
  const since = new Date(o.now.getTime() - DAY).toISOString(), all = o.recent.filter((r) => r.action !== "alert_owners" || r.status !== "failed" || Date.parse(r.at) > o.now.getTime() - 3_600_000), recent = all.filter((r) => r.at >= since || r.status === "active" || (r.undone_at ?? "") >= since);
  const plan = planBeside(o.detected, o.seen), added = o.seen?.findings ?? [], mine = recordsForToday(recent);
  const today = [...plan.today, ...(o.extra ?? []).filter((a) => a.action !== "alert_owners" && !plan.today.some((t) => same(a, t)))];
  const hour = recent.filter((r) => TIGHTENING.has(r.action) && Date.parse(r.at) > o.now.getTime() - 3_600_000), watchs = hour.filter(ofWatch).length;
  // A critical finding is told once more when it was told only once, before its newest evidence: it may have been less then.
  const grown = !o.seen ? [] : plan.alert.filter((a) => {
    const f = o.detected.find((x) => x.id === a.finding), told = mine.filter((r) => r.action === "alert_owners" && r.finding === a.finding);
    return f?.severity === "critical" && told.length === 1 && told[0]!.at < (f.alarm_at ?? f.at);
  });
  // Further messages have their limit; a critical one always goes.
  const lately = new Set(mine.filter((r) => r.action === "alert_owners" && !ofWatch(r) && Date.parse(r.at) > o.now.getTime() - 3_600_000).map((r) => r.finding)).size, alone = new Set(alerts(o.detected).map((a) => a.finding));
  const goes = (a: PlannedAction) => { const f = o.detected.find((x) => x.id === a.finding); return alone.has(a.finding) || lately < NEXT_ALERTS_PER_HOUR || f?.severity === "critical" || f?.unfrozen === true; };
  const alert = nextAlerts(o.fresh(plan.alert, mine, o.detected), o.detected).filter(goes);
  // One message of the watch a pass, the most serious first; what waits is counted in it, and told in a later pass.
  const high = (a: PlannedAction) => Number(added.find((f) => f.id === a.finding)?.severity === "high");
  const waiting = o.fresh(plan.watchAlert, recent, added).sort((a, b) => high(b) - high(a)), room = recent.filter((r) => r.action === "alert_owners" && ofWatch(r) && Date.parse(r.at) > o.now.getTime() - 3_600_000).length < WATCH_ALERTS_PER_HOUR;
  const { run: now, capped } = capBeside({
    today: o.fresh(today, mine, o.detected), alert: [...alert, ...grown.filter((g) => !alert.some((a) => a.finding === g.finding))],
    watch: o.fresh(plan.watch, recent, added), watchAlert: room ? waiting.slice(0, 1).map((a) => (waiting.length > 1 ? { ...a, why: `${a.why} And ${waiting.length - 1} more to look at.` } : a)) : [],
  }, { today: hour.length - watchs, watch: watchs }, o.perHour);
  // The message that the cap is full is about itself, once a day.
  const isCap = (a: PlannedAction) => !!o.seen && a.action === "alert_owners" && !ofWatch(a) && a.why.startsWith("the guard's hourly cap"), cap = now.find(isCap), day = o.now.toISOString().slice(0, 10), id = cappedId(o.tenant, day);
  const full: GuardFinding | null = cap && !recent.some((r) => r.finding === id) ? { id, kind: "anomaly-score", tenant: o.tenant, severity: "medium", at: o.now.toISOString(), subject: {}, count: capped.length, evidence: [], summary: cap.why, synthetic: false } : null;
  const morning = stillStanding(o.tenant, all, o.now), own = [full, morning].filter((f): f is GuardFinding => f !== null), run: PlannedAction[] = [...now.filter((a) => !isCap(a)), ...own.flatMap((f) => alerts([f]))];
  // A line only says what stands: not what the cap held back, nor what a person lifted already.
  const stands = (action: GuardAction) => (target: string) => run.some((a) => a.action === action && a.target === target) || recent.some((r) => r.status === "active" && r.action === action && r.target === target);
  const calm = plan.calm.map((l) => calmLine(l.finding, l.proposals.filter(stands("hold_payment")), l.agents.filter(stands("pause_agent")), l.payees.filter(stands("freeze_payee")))).filter((l): l is CalmLine => l !== null);
  return { run, capped, calm, own };
}

export function toGuardFinding(tenant: string, f: WatchFinding, evidence: readonly string[] = f.payments): GuardFinding {
  const kind: FindingKind = !freezes(f) ? "anomaly-score" : f.signs.includes("new-account") ? "bank-details-change" : "new-payee";
  const agent = f.level === "stop" && kind === "anomaly-score" && f.signs.includes(FOOLED) && f.agent ? { agent: f.agent } : {};
  // A payee whose name gives no key (a double dash: src/policy/watchFacts.ts) cannot be frozen, as in ../detectors.ts: the
  // payment is held, and the owners always hear.
  const nameless = f.supplier.includes("--");
  return { id: `${kind}:${tenant}:${f.id}`, kind, tenant, severity: f.level === "stop" ? "high" : "medium", at: f.at, subject: { ...(nameless ? {} : { payee: f.supplier }), ...agent, proposals: f.payments }, count: f.payments.length, evidence: [...evidence], summary: f.words, synthetic: false, ...(nameless && f.level === "stop" ? { unfrozen: true as const } : {}) };
}

/** The watch over a company's facts, ready for `planBeside`: its findings of the last day, as the detectors read a day. */
export function watchSeen(tenant: string, ledger: { facts: readonly Fact[]; whole: boolean }, now: Date): Seen {
  const w = watchAll(ledger.facts, now);
  return { findings: w.findings.map((f) => toGuardFinding(tenant, f)), ordinary: w.ordinary, whole: ledger.whole };
}
