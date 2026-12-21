// The alarm pause's constants and its one pure rule (src/policy/alarmPause.ts, docs/security/alarm-pause.md), with no
// imports, so Purser Cloud's Worker reads a runner's synced pause the same way the runner does (cloud/src/app.ts
// stopRefusesCard) without bundling the ledger's code.

/** The policy key of a lift (to "off" only), and the value it names while a pause stands: the pause's id. */
export const ALARM_PAUSE_KEY = "alarm_pause";
/** How long one pause lasts at most: one hour from its arming. */
export const ALARM_PAUSE_MS = 60 * 60_000;
/** Pauses armed automatically in any 24 hours, at most; past it, only an alert and the emergency stop proposed. */
export const ALARM_PAUSES_PER_DAY = 3;
export const ALARM_PAUSE_DAY_MS = 24 * 60 * 60_000;

export const ALARM_PAUSE_EVENTS = {
  armed: "alarm_pause.armed",
  notExtended: "alarm_pause.not_extended",
  limited: "alarm_pause.limited",
  lifted: "alarm_pause.lifted",
  expired: "alarm_pause.expired",
  notified: "alarm_pause.notified",
} as const;

/**
 * What arms it, and why each. Kinds as Sentinel Guard's detectors name them (src/guard/types.ts FINDING_KINDS), at
 * severity critical; the same list as the guard's STOP_SUPPORT (src/guard/plan.ts), held equal by the test.
 */
export const ALARM_PAUSE_TRIGGERS = {
  "pq-verify-disagreement": "the two post-quantum verifiers disagreed or failed a self-test: a passkey signature check may not be trusted",
  "csprng-failure": "the operating system's random generator failed its health check: keys, nonces and request ids may not be secret",
  "code-transparency-mismatch": "a served script is not the one in the transparency log: the approval page may show the CFO other terms than it signs",
  "key-log-event": "the approval key log raised its alarm: an approval key may have been added or replaced outside the ceremony",
  "injection-campaign": "a canary account was found (critical only then): someone holds data no supplier should, and is trying to be paid with it",
  "tamper-alarm": "the audit chain's tamper alarm: the record of who approved what may have been changed, so nothing should rest on it",
  "signed-terms-tamper": "three or more payments refused because what the CFO signed was changed after the signature: someone is rewriting approved terms, approvals or payees",
} as const;
export type AlarmTrigger = keyof typeof ALARM_PAUSE_TRIGGERS;

/**
 * Whether a pause armed at `armedAt` (the armed audit row's own time) stands at `nowMs`: until one hour after it was
 * armed. A row armed after `nowMs` (an asker holding an older clock, or a clock behind) counts as standing, failing
 * closed; it still ends one hour after its own time. An unreadable time stands (fails closed) for the caller to refuse.
 */
export function armedStands(armedAt: string, nowMs: number): boolean {
  const at = Date.parse(armedAt);
  return !Number.isFinite(at) || nowMs < at + ALARM_PAUSE_MS;
}
