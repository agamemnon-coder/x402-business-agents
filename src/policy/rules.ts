// The CFO policy (tier 2 item 6): limits in code that sit inside the on-chain mandates and are checked before
// anything is signed. The mandates stay the hard outer wall; the policy can only be stricter. Values live in the
// settings table and change only through an approved policy_change proposal (src/executors/policyChange.ts).

import { ALL_RAILS_KEY } from "./allRailsRule.js";
import { AGENTS, CARDS, REFUND_AUTO_EACH_CENTS, REFUND_AUTO_PER_DISPUTE_CENTS, SWIFT_FEE_MAX_EUR_CENTS, TASK_CARD_EUR_FALLBACK, type Agent } from "../config/policy.js";
import { agentName } from "../config/brand.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { stopped } from "./velocity.js";
import { ALONE_AGENTS, type AloneAgent } from "../lib/aloneAgents.js";
import { GUARD_PREFIX, guardKeys, guardPaused, isGuardKey } from "./guardHold.js";
import { PERSON_STOP_KEY, PERSON_STOP_RULE, personStopRef, personStopWords, standingPersonStop, type PersonStop } from "./personStop.js";
import { activeAlarmPause, ALARM_PAUSE_KEY, ALARM_PAUSE_RULE, alarmPauseWords, type AlarmPause } from "./alarmPause.js";
import { agentsOn } from "../config/agents.js";
import { agentCardControls, cardLimitsFrom } from "./cardRules.js";
import { CORRIDOR_KEYS, corridorListProblem, corridorRefusal, PAYOUT_COUNTRIES_KEY, PAYOUT_CURRENCIES_KEY, PAYOUT_METHODS_KEY } from "./corridorRule.js";
import { cardControlOf, cardHoursProblem, cardHoursWords, currencyListProblem, mccListProblem } from "./cardHours.js";
import { airiRailOn, airiRuleDefs } from "../airi/policy.js";
import { payableCurrency, SWIFT_CURRENCIES } from "../payouts/routes.js";
import { SEPA_FEE_ESTIMATE_EUR_CENTS } from "../payouts/sepa.js";
import { FEE_BPS_CAP, platformFeeOn } from "../lib/platformFee.js";
import { payFromRule, payFromRules } from "./entities.js";
import { aloneGate } from "./aloneGate.js";
import { COOLDOWN_CHOICES, COOLDOWN_KEY } from "./cooldownRule.js";
import { PAYEE_CHECK_AGE_CHOICES, PAYEE_CHECK_AGE_DEFAULT, PAYEE_CHECK_AGE_KEY } from "./payeeCheckRule.js";
import { FRAUD_INTEL_CHOICES, FRAUD_INTEL_DEFAULT, FRAUD_INTEL_KEY } from "../fraudintel/rule.js";
import { SANCTIONS_MAX_AGE_CHOICES, SANCTIONS_MAX_AGE_DEFAULT, SANCTIONS_MAX_AGE_KEY, SANCTIONS_STALE_HOLD_CHOICES, SANCTIONS_STALE_HOLD_DEFAULT, SANCTIONS_STALE_HOLD_KEY, SANCTIONS_THRESHOLD_CHOICES, SANCTIONS_THRESHOLD_DEFAULT, SANCTIONS_THRESHOLD_KEY } from "../compliance/sanctions/rule.js";
import { aaguidListProblem } from "./deviceBoundWords.js";
import { SELF_PAY_KEY, SELF_PAY_LABEL, readSelfPay, selfPayProblem } from "./selfPayRule.js";
import { FREE_MAIL } from "../compliance/freeMail.js";
import { STRUCTURING_HOURS_CHOICES, STRUCTURING_HOURS_DEFAULT, STRUCTURING_KEY } from "./structuringRule.js";
import { MANDATE_CHAIN_CHOICES, MANDATE_CHAIN_KEY } from "../ap2/setting.js";
import { MEASURED_ENGINE_KEY } from "./measuredEngineRule.js";
import { PQ_LARGE_KEY, PQ_PIN_FALLBACK_KEY, PQ_REQUIRED_KEY } from "./pqPolicyRule.js";
import { BANK_KEY_QUORUM_CHOICES, BANK_KEY_QUORUM_DEFAULT, BANK_KEY_QUORUM_KEY } from "../bankkey/rule.js";
import { ANOMALY_MODEL_KEY, CALLBACK_KEY, FRAUD_DEFENSE_DEFAULTS, ON_OFF, VOP_KEY, VOP_NOT_POSSIBLE_CHOICES, VOP_NOT_POSSIBLE_KEY } from "./fraudDefenseRule.js";
import { COOLING_HOURS_CHOICES, COOLING_HOURS_KEY, COOLING_SMALL_KEY, MICRO_VERIFY_KEY, SECOND_CHANNEL_KEY, SECURE_TIME_MAX_AGE, SECURE_TIME_MAX_AGE_CHOICES, SECURE_TIME_REQUIRED } from "./paymentControlsRule.js";

/** The secure defaults of the first-payment and new-payee rules (30 Nov, security review finding 2). */
export const FIRST_PAYMENT_EUR = "250.00";
export const NEW_PAYEE_EUR = "1000.00";

export type PolicyKey = "approval.airi_alone" | "approval.airi_alone_per_day" | `airi.merchant.${string}` | "freeze" | `stop.${string}` | `pause.${string}` | "approval.four_eyes_eur" | "approval.second_key_eur" | "approval.second_key_new_payee" | "approval.second_key_bank_changed" | "approval.second_key_new_country" | `cap.${Agent}` | `card.${string}.per_tx` | `card.${string}.monthly` | `card.${string}.hours` | `card.${string}.mccs` | `card.${string}.currencies` | "eur_floor" | "usd_floor" | "approval.refund_each" | "approval.refund_per_dispute" | "approval.task_card_eur" | `counterparty:${string}`
  | "payout.funding_currency" | `floor.${string}` | `fee_reserve.${"LOCAL" | "SWIFT"}.${string}` | "platform.fee_bps" | "ap.alone_eur" | `pay_from.${string}`
  | typeof ALL_RAILS_KEY | "approval.policy_sod_eur" | "treasury.fx_threshold_eur"
  | "approval.anomaly_multiple" | "approval.anomaly_history" | "approval.anomaly_first_eur" | "approval.anomaly_new_payee_eur" | `task_mandate.${string}`
  | "approval.two_people_multiple" | typeof COOLDOWN_KEY | "approval.confirmation" | "approval.device_bound" | "approval.aaguids" | "approval.browser_confirmed_eur"
  | "ap.alone_hour_eur" | "ap.alone_day_eur" | "ap.alone_hour_count" | typeof PAYEE_CHECK_AGE_KEY | typeof STRUCTURING_KEY
  | `guard.${string}`
  | typeof SECURE_TIME_REQUIRED | typeof SECURE_TIME_MAX_AGE | typeof SECOND_CHANNEL_KEY | typeof COOLING_HOURS_KEY | typeof COOLING_SMALL_KEY | typeof MICRO_VERIFY_KEY | typeof FRAUD_INTEL_KEY
  | typeof MANDATE_CHAIN_KEY | typeof MEASURED_ENGINE_KEY | typeof PQ_REQUIRED_KEY | typeof PQ_LARGE_KEY | typeof PQ_PIN_FALLBACK_KEY | typeof BANK_KEY_QUORUM_KEY
  | typeof CALLBACK_KEY | typeof VOP_KEY | typeof VOP_NOT_POSSIBLE_KEY | typeof ANOMALY_MODEL_KEY | typeof ALARM_PAUSE_KEY | typeof PERSON_STOP_KEY
  | typeof PAYOUT_COUNTRIES_KEY | typeof PAYOUT_CURRENCIES_KEY | typeof PAYOUT_METHODS_KEY
  | typeof SELF_PAY_KEY | typeof SANCTIONS_THRESHOLD_KEY | typeof SANCTIONS_MAX_AGE_KEY | typeof SANCTIONS_STALE_HOLD_KEY;

export interface Rule {
  key: PolicyKey;
  label: string;
  /** USDZ, a currency code, or "" for a choice. */
  unit: string;
  /**
   * money: a decimal amount; optional_money: an amount or "" (no extra limit); choice: one of `choices`; text: a value
   * its own reader checks (a card's hours, merchant categories, currencies: src/policy/cardHours.ts); mandate: a task
   * mandate in its canonical JSON (src/policy/taskMandateCore.ts), never listed with the editable rules.
   */
  kind: "money" | "optional_money" | "choice" | "text" | "mandate";
  min?: number;
  max?: number;
  choices?: string[];
  fallback: string;
  /** The agent this setting belongs to, for the Agents page; company-wide settings have none. */
  agent?: string;
}

export interface PolicyEntry extends Rule {
  value: string;
  /** The value in words, as the editor and the dashboard show it. */
  display: string;
}

const MONEY = /^\d{1,9}\.\d{2}$/;
const MAX_FLOOR = 10_000_000_000;

const STATIC: Rule[] = [
  // The emergency stop (E2): on, every agent payment is refused before signing and every company card is frozen.
  { key: "freeze", label: "Emergency stop: all agent payments and cards", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  { key: "cap.sourcing", label: "Sourcing agent: most per payment", unit: "USDZ", kind: "optional_money", min: 1, max: 2000, fallback: "", agent: "sourcing" },
  { key: "cap.support", label: "Support agent: most per refund", unit: "USDZ", kind: "optional_money", min: 1, max: 2000, fallback: "", agent: "support" },
  { key: "cap.treasury", label: "Treasury agent: most per sweep", unit: "USDZ", kind: "optional_money", min: 1, max: 2000, fallback: "", agent: "treasury" },
  { key: "approval.refund_each", label: "A refund above this needs a person", unit: "USDZ", kind: "money", min: 0, max: 2000, fallback: fromCents(REFUND_AUTO_EACH_CENTS), agent: "support" },
  { key: "approval.refund_per_dispute", label: "Refunds per dispute above this need a person", unit: "USDZ", kind: "money", min: 0, max: 2000, fallback: fromCents(REFUND_AUTO_PER_DISPUTE_CENTS), agent: "support" },
  // E1, four eyes: above this a payment needs the Face ID of two different people (src/policy/fourEyes.ts). Off when empty.
  // Ask Purser (G): a task card the CFO asks for up to this amount is issued at once; above it, with Face ID.
  { key: "approval.task_card_eur", label: "Task cards up to this are issued without Face ID", unit: "EUR", kind: "money", min: 0, max: 150_000, fallback: TASK_CARD_EUR_FALLBACK, agent: "treasury" },
  { key: "approval.four_eyes_eur", label: "Payments above this need two people (four eyes)", unit: "EUR", kind: "optional_money", min: 0, max: MAX_FLOOR, fallback: "" },
  // 30 Nov (src/policy/usualAmount.ts): a supplier payment far above what its payee is usually paid needs two people,
  // whatever the threshold above; on by default.
  { key: "approval.two_people_multiple", label: "Two people sign a supplier payment over this many times what the payee is usually paid (the median of its last 6 paid, from 4)", unit: "", kind: "choice", choices: ["off", "2", "3", "4", "5", "10"], fallback: "3" },
  // The cancel window (src/policy/cooldown.ts, 30 Nov): an approved payment waits this many minutes before it runs, so
  // the CFO can cancel it after reading the confirmation on another channel. Off (0) by default.
  { key: COOLDOWN_KEY, label: "Approved payments wait this many minutes before they run (cancel window)", unit: "", kind: "choice", choices: [...COOLDOWN_CHOICES], fallback: "0" },
  // Verification of Payee in the signed terms (v1.7.0, src/policy/payeeCheck.ts): terms v2 carry the payee check; one
  // older than this is refused at execution (a no_match always is). A day by default.
  { key: PAYEE_CHECK_AGE_KEY, label: "A signed payee check (Verification of Payee) is good for this many hours at execution", unit: "", kind: "choice", choices: [...PAYEE_CHECK_AGE_CHOICES], fallback: PAYEE_CHECK_AGE_DEFAULT },
  // Shared fraud intelligence (src/fraudintel/, 4 Dec): on, a payment code would pay alone is checked first, and a reported
  // payee, or no completed check, goes to the CFO. Off by default for every company.
  { key: FRAUD_INTEL_KEY, label: "Check payees against shared fraud intelligence before code pays alone (a reported payee goes to the CFO)", unit: "", kind: "choice", choices: [...FRAUD_INTEL_CHOICES], fallback: FRAUD_INTEL_DEFAULT },
  // Sanctions screening against the official lists (src/compliance/sanctions/gate.ts, 21 Dec 2026): every payee on every
  // rail, at filing and again before execution. An exact hit is refused; a close one waits for a person. How close, how
  // old the list may be, and what a stale list holds, the CFO sets; each looser value is signed with the passkey.
  { key: SANCTIONS_THRESHOLD_KEY, label: "Sanctions screening: a payee name this close to a listed name (0 to 1) waits for a person", unit: "", kind: "choice", choices: [...SANCTIONS_THRESHOLD_CHOICES], fallback: SANCTIONS_THRESHOLD_DEFAULT },
  { key: SANCTIONS_MAX_AGE_KEY, label: "Sanctions screening: the list is stale after this many days without an update", unit: "", kind: "choice", choices: [...SANCTIONS_MAX_AGE_CHOICES], fallback: SANCTIONS_MAX_AGE_DEFAULT },
  { key: SANCTIONS_STALE_HOLD_KEY, label: "Sanctions screening: with a stale list, hold every payment (all), those above the limit to pay alone (above_limit), or only warn (off)", unit: "", kind: "choice", choices: [...SANCTIONS_STALE_HOLD_CHOICES], fallback: SANCTIONS_STALE_HOLD_DEFAULT },
  // High-risk payments need Face ID and a security key (src/policy/secondKey.ts); every trigger is off until set.
  { key: "approval.second_key_eur", label: "High-risk payments need Face ID and a security key: at or above this amount", unit: "EUR", kind: "optional_money", min: 0, max: MAX_FLOOR, fallback: "" },
  { key: "approval.second_key_new_payee", label: "High-risk payments need Face ID and a security key: a payee first paid less than 30 days ago", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  { key: "approval.second_key_bank_changed", label: "High-risk payments need Face ID and a security key: bank details changed since the last payment", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  { key: "approval.second_key_new_country", label: "High-risk payments need Face ID and a security key: a new country", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  // The anomaly hold (src/policy/anomaly.ts, 26 Nov): a supplier payment far outside what its payee normally receives
  // goes to the CFO, even within the limit to pay alone. Secure defaults (30 Nov, security review finding 2): the
  // multiple, a first payment to a payee above EUR 250.00, and a payment above EUR 1,000.00 to a payee first paid less
  // than 30 days ago are all on by default; a test company sets its own values, labelled.
  { key: "approval.anomaly_multiple", label: "To the CFO: over this many times the payee's median paid invoice", unit: "", kind: "choice", choices: ["off", "2", "3", "4", "5", "10"], fallback: "3", agent: "treasury" },
  { key: "approval.anomaly_history", label: "To the CFO: the median of the payee's last this many paid invoices", unit: "", kind: "choice", choices: ["3", "5", "10", "20"], fallback: "5", agent: "treasury" },
  { key: "approval.anomaly_first_eur", label: "To the CFO: a first payment to a payee above this", unit: "EUR", kind: "optional_money", min: 1, max: MAX_FLOOR, fallback: FIRST_PAYMENT_EUR, agent: "treasury" },
  { key: "approval.anomaly_new_payee_eur", label: "To the CFO: a payment above this to a payee first paid less than 30 days ago", unit: "EUR", kind: "optional_money", min: 1, max: MAX_FLOOR, fallback: NEW_PAYEE_EUR, agent: "treasury" },
  // The confirmation channel (30 Nov, security review finding 2): a payment for a person to approve is filed only when
  // the confirmation of what was signed can reach a second channel (the runner's Slack or Teams webhook, Purser Cloud's
  // alert targets), or when the company opted out, which is a loosening the CFO signs and is shown here
  // (src/policy/confirmationGate.ts).
  { key: "approval.confirmation", label: "A payment for a person to approve is filed only with a confirmation channel (second channel for what was signed)", unit: "", kind: "choice", choices: ["required", "opted_out"], fallback: "required" },
  // Device-bound approval keys (30 Nov, finding 5, src/policy/deviceBound.ts): off by default, recommended.
  { key: "approval.device_bound", label: "Approval keys must be device-bound (a synced passkey is refused)", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  { key: "approval.aaguids", label: "Approval keys: only these authenticator models (AAGUIDs, comma-separated)", unit: "", kind: "text", fallback: "" },
  // Browser-confirmed approvals (Secure Payment Confirmation, src/policy/browserConfirmed.ts): above this, the browser
  // itself must show the payee and amount the passkey signs. Off by default: Safari and Firefox do not implement SPC.
  { key: "approval.browser_confirmed_eur", label: "Payments above this must be approved in the browser's own payment confirmation (Secure Payment Confirmation: Chrome or Edge)", unit: "EUR", kind: "optional_money", min: 0, max: MAX_FLOOR, fallback: "" },
  { key: "eur_floor", label: "EUR reserve floor", unit: "EUR", kind: "money", min: 0, max: MAX_FLOOR, fallback: "", agent: "treasury" },
  { key: "usd_floor", label: "USD reserve floor", unit: "USD", kind: "money", min: 0, max: MAX_FLOOR, fallback: "", agent: "treasury" },
  // Each agent's company card at Airwallex (K2). The card itself is synced to these, so Airwallex declines the rest.
  ...AGENTS.flatMap((a): Rule[] => [
    // Set to on by code when the agent breaks a velocity limit (src/policy/velocity.ts); off again only with Face ID.
    { key: `stop.${a}`, label: `${agentName(a)}: stopped (velocity limit)`, unit: "", kind: "choice", choices: ["off", "on"], fallback: "off", agent: a },
    { key: `card.${a}.per_tx`, label: `${agentName(a)}'s card: most per purchase`, unit: "EUR", kind: "money", min: 100, max: 100_000, fallback: fromCents(CARDS[a].perTxCents), agent: a },
    { key: `card.${a}.monthly`, label: `${agentName(a)}'s card: most per month`, unit: "EUR", kind: "money", min: 100, max: 500_000, fallback: fromCents(CARDS[a].monthlyCents), agent: a },
    // When the card may pay, and at which merchants and in which currencies (src/policy/cardHours.ts). The hours are
    // Purser's own control (Airwallex has no recurring time window); the merchant categories and currencies are
    // Airwallex's, pushed to the card. Wider is a loosening: the CFO's passkey, checked again at the card.
    { key: `card.${a}.hours`, label: `${agentName(a)}'s card: hours it may pay (enforced by Purser)`, unit: "", kind: "text", fallback: "", agent: a },
    { key: `card.${a}.mccs`, label: `${agentName(a)}'s card: merchant categories it may pay`, unit: "", kind: "text", fallback: agentCardControls(a, new Date(0)).mccs.join(","), agent: a },
    { key: `card.${a}.currencies`, label: `${agentName(a)}'s card: currencies it may pay`, unit: "", kind: "text", fallback: agentCardControls(a, new Date(0)).currencies.join(","), agent: a },
  ]),
];

/** Why `to` cannot be the value of a text setting (a card's hours, merchant categories, currencies), or null. */
function textProblem(r: Rule, to: string): string | null {
  if (r.key === "approval.aaguids") { const p = aaguidListProblem(to); return p ? `${r.label}: ${p}` : null; }
  if (r.key === SELF_PAY_KEY) { const own = readSelfPay(to)?.own, p = selfPayProblem(to) ?? (own && FREE_MAIL.has(own) ? `${own} is a mail service for everybody, not the company's own domain` : null); return p ? `${r.label}: ${p}` : null; }
  if ((CORRIDOR_KEYS as readonly string[]).includes(r.key)) { const p = corridorListProblem(r.key, to); return p ? `${r.label}: ${p}` : null; }
  const c = cardControlOf(r.key);
  if (!c) return `${r.label}: no rule reads this setting`;
  const problem = c.control === "hours" ? cardHoursProblem(to) : c.control === "mccs" ? mccListProblem(to) : currencyListProblem(to);
  return problem ? `${r.label}: ${problem}` : null;
}

/**
 * Supplier payouts in any currency (src/payouts/plan.ts): the currency a shortfall is bought with, each currency's
 * reserve floor (EUR and USD keep eur_floor and usd_floor) and the fee held back per method and currency. CFO policy
 * like the rest: changed only through an approved policy_change (Face ID), within these bounds.
 */
const PAYABLE: string[] = SWIFT_CURRENCIES.filter(payableCurrency);
/**
 * The fee reserve's default: SWIFT as the Kit 11 EUR ceiling and an equivalent elsewhere (safety margins, not Airwallex's
 * prices); LOCAL in EUR (SEPA) what the sandbox charged (src/payouts/sepa.ts, 30 Nov), LOCAL elsewhere none.
 */
const SWIFT_RESERVE_DEFAULT: Record<string, number> = { EUR: SWIFT_FEE_MAX_EUR_CENTS, USD: 2500, GBP: 2000, CHF: 2500, CNY: 20_000, TRY: 100_000 };
export function feeReserveDefaultCents(method: "LOCAL" | "SWIFT", currency: string): number {
  return method === "SWIFT" ? SWIFT_RESERVE_DEFAULT[currency] ?? 2500 : currency === "EUR" ? SEPA_FEE_ESTIMATE_EUR_CENTS : 0;
}
/** At most ten times the SWIFT default in that currency: a reserve is a margin, not a second payment. */
const feeReserveMaxCents = (currency: string) => 10 * (SWIFT_RESERVE_DEFAULT[currency] ?? 2500);

/** The payout rule for a key, for any payable currency; null for any other key. */
export function payoutRule(key: string): Rule | null {
  if (key === "payout.funding_currency") {
    return { key, label: "Supplier payouts: currency a shortfall is bought with", unit: "", kind: "choice", choices: PAYABLE, fallback: "EUR", agent: "treasury" };
  }
  const floor = /^floor\.([A-Z]{3})$/.exec(key);
  if (floor && PAYABLE.includes(floor[1]!) && floor[1] !== "EUR" && floor[1] !== "USD") {
    return { key: key as PolicyKey, label: `${floor[1]} reserve floor`, unit: floor[1]!, kind: "money", min: 0, max: MAX_FLOOR, fallback: "0.00", agent: "treasury" };
  }
  const fee = /^fee_reserve\.(LOCAL|SWIFT)\.([A-Z]{3})$/.exec(key);
  if (fee && PAYABLE.includes(fee[2]!)) {
    const [method, cur] = [fee[1] as "LOCAL" | "SWIFT", fee[2]!];
    return { key: key as PolicyKey, label: `Fee held back per ${method} payout in ${cur}`, unit: cur, kind: "money", min: 0, max: feeReserveMaxCents(cur), fallback: fromCents(feeReserveDefaultCents(method, cur)), agent: "treasury" };
  }
  return null;
}

/** The payout rules shown with the policy: the funding currency, and the floors and fee reserves of currencies in use. */
function payoutRules(db: DB): Rule[] {
  const keys = new Set<string>(["payout.funding_currency"]);
  const funding = (db.prepare("SELECT value FROM settings WHERE key = 'payout.funding_currency'").get() as { value: string } | undefined)?.value ?? "EUR";
  keys.add(`floor.${funding}`);
  for (const b of db.prepare("SELECT DISTINCT currency, method FROM beneficiaries WHERE details_json IS NOT NULL AND status = 'ACTIVE'").all() as { currency: string; method: string | null }[]) {
    keys.add(`floor.${b.currency}`);
    if (b.method === "LOCAL" || b.method === "SWIFT") keys.add(`fee_reserve.${b.method}.${b.currency}`);
  }
  for (const r of db.prepare("SELECT key FROM settings WHERE key LIKE 'floor.%' OR key LIKE 'fee_reserve.%'").all() as { key: string }[]) keys.add(r.key);
  return [...keys].sort().map(payoutRule).filter((r): r is Rule => r !== null);
}

/**
 * Purser as an Airwallex platform (docs/airwallex-platform.md): Purser's fee per payout in basis points, CFO policy
 * like the rest (changed only through an approved policy_change, with Face ID) and never above FEE_BPS_CAP (red team 6).
 */
export const PLATFORM_FEE_RULE: Rule = {
  key: "platform.fee_bps", label: "Purser's fee per supplier payout (basis points; 100 = 1.00%)", unit: "", kind: "choice",
  choices: ["0", "5", "10", "15", "20", "25", "30", "40", "50", "60", "75", "90", String(FEE_BPS_CAP)], fallback: "0", agent: "treasury",
};

/**
 * The limit an agent may pay a supplier invoice alone up to (security review, 20 November, finding 7): CFO policy like
 * the rest, so it counts only when a policy change the CFO signed with the passkey set it (src/policy/aloneLimit.ts);
 * empty: none, and the CFO signs every invoice. Raising it loosens the policy (src/policy/loosens.ts).
 */
export const ALONE_RULE: Rule = {
  key: "ap.alone_eur", label: "An agent may pay a supplier invoice alone up to this", unit: "EUR", kind: "optional_money", min: 1, max: MAX_FLOOR, fallback: "", agent: "treasury",
};

/**
 * The company-wide caps on what code pays alone (30 Nov, security review finding 3, src/policy/aloneCap.ts): across all
 * payees, an hour and a day, and a number of bank payouts an hour. Empty amounts: 2x and 3x the limit to pay alone.
 * Shown with the limit to pay alone, once that is set.
 */
export const ALONE_CAP_RULES: Rule[] = [
  { key: "ap.alone_hour_eur", label: "Paid alone by code across all payees: at most this an hour", unit: "EUR", kind: "optional_money", min: 1, max: MAX_FLOOR, fallback: "", agent: "treasury" },
  { key: "ap.alone_day_eur", label: "Paid alone by code across all payees: at most this in 24 hours", unit: "EUR", kind: "optional_money", min: 1, max: MAX_FLOOR, fallback: "", agent: "treasury" },
  { key: "ap.alone_hour_count", label: "Paid alone by code: at most this many bank payouts an hour", unit: "", kind: "choice", choices: ["3", "5", "10", "20", "50"], fallback: "5", agent: "treasury" },
  // Structuring (salami) detection (src/policy/structuring.ts): payments each within the limit to one payee or a cluster
  // of payees (one account, one bank branch, all added recently) are added up over this many hours.
  { key: STRUCTURING_KEY, label: "Structuring: payments each within the limit, to one payee or a cluster of payees, are added up over this many hours", unit: "", kind: "choice", choices: STRUCTURING_HOURS_CHOICES, fallback: STRUCTURING_HOURS_DEFAULT, agent: "treasury" },
];

/**
 * The CFO's rule for invoices that are paid by themselves (src/policy/selfPayRule.ts): counts only as src/engine/selfPay.ts
 * reads it, from a change the CFO signed. Shown once set, so a policy that never set it keeps its recorded hash.
 */
export const SELF_PAY_RULE: Rule = { key: SELF_PAY_KEY, label: SELF_PAY_LABEL, unit: "", kind: "text", fallback: "", agent: "treasury" };

/**
 * Segregation of duties for the policy itself (src/policy/policySod.ts): loosening the CFO policy above this needs a
 * second person's passkey; tightening stays one person. Off when empty. Shown once set, like the limit to pay alone, so
 * a policy that never set it keeps its recorded hash.
 */
export const SOD_RULE: Rule = {
  key: "approval.policy_sod_eur", label: "Loosening the CFO policy above this needs a second person (segregation of duties)", unit: "EUR", kind: "optional_money", min: 0, max: MAX_FLOOR, fallback: "",
};

/** The limit over every way of paying together in 24 hours (./allRails.ts): off until the CFO sets it, listed once it is. */
export const ALL_RAILS_RULE: Rule = {
  key: ALL_RAILS_KEY, label: "Bank payouts, cards and Alta together: at most this leaves in 24 hours", unit: "EUR", kind: "optional_money", min: 1, max: MAX_FLOOR, fallback: "",
};

/**
 * The payment controls of 4 Dec (docs/security/payment-controls.md): secure time, the second channel for large payments
 * and the payee cooling-off. Each is shown once set, like the SoD rule, so a policy that never set one keeps its hash.
 */
export const PAYMENT_CONTROL_RULES: Rule[] = [
  // Where supplier payouts may go (src/policy/corridorRule.ts, P13-024): empty is no limit; wider needs the passkey.
  { key: PAYOUT_COUNTRIES_KEY, label: "Supplier payouts only to banks in these countries (ISO codes, comma-separated; empty: any)", unit: "", kind: "text", fallback: "" },
  { key: PAYOUT_CURRENCIES_KEY, label: "Supplier payouts only in these currencies (comma-separated; empty: any)", unit: "", kind: "text", fallback: "" },
  { key: PAYOUT_METHODS_KEY, label: "Supplier payouts only by these rails (LOCAL, SWIFT; empty: both)", unit: "", kind: "text", fallback: "" },
  { key: SECURE_TIME_REQUIRED, label: "Nothing runs without a time a quorum of Roughtime servers agreed on (secure time)", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  { key: SECURE_TIME_MAX_AGE, label: "Secure time: a measurement counts for this many seconds", unit: "", kind: "choice", choices: [...SECURE_TIME_MAX_AGE_CHOICES], fallback: "600" },
  { key: SECOND_CHANNEL_KEY, label: "Payments at or above this also need a confirmation on a second device or by a second approver", unit: "EUR", kind: "optional_money", min: 0, max: MAX_FLOOR, fallback: "" },
  { key: COOLING_HOURS_KEY, label: "A new or changed payee account waits this many hours before a payment above the small amount", unit: "", kind: "choice", choices: [...COOLING_HOURS_CHOICES], fallback: "0" },
  { key: COOLING_SMALL_KEY, label: "What a payee account still cooling off may be paid", unit: "EUR", kind: "money", min: 0, max: 1000, fallback: "0.00" },
  { key: MICRO_VERIFY_KEY, label: "A new or changed payee account also needs the one-cent verification code confirmed", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  // The post-quantum approval (src/passkey/pqLegGuard.ts, 4 Dec review M1 and L1): set only by a CFO-signed change.
  { key: PQ_REQUIRED_KEY, label: "Every passkey approval also needs its post-quantum key's signature over the same terms (hybrid approval), from the company's first post-quantum key", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  { key: PQ_LARGE_KEY, label: "Payments above this also need the post-quantum key's signature over the same terms, from the company's first post-quantum key", unit: "EUR", kind: "optional_money", min: 0, max: MAX_FLOOR, fallback: "" },
  { key: PQ_PIN_FALLBACK_KEY, label: "A post-quantum key unlocked with a PIN (weaker than the passkey's PRF) counts", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  // AP2 (src/ap2/setting.ts, docs/security/agent-attestation.md): every payment needs a verifying mandate chain.
  { key: MANDATE_CHAIN_KEY, label: "Every payment needs a verifying AP2 mandate chain: the agent's attested capability, its intent, the checkout and payment mandates, the CFO's passkey", unit: "", kind: "choice", choices: [...MANDATE_CHAIN_CHOICES], fallback: "off" },
  // The measured engine (docs/security/confidential-engine.md): off unless the company turns it on.
  { key: MEASURED_ENGINE_KEY, label: "Payments run only on an engine in a confidential VM that attested the reviewed image for them (measured engine)", unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
  // The bank-key quorum (docs/security/bank-key-quorum.md): the Airwallex payout key is released per payment by the notaries.
  { key: BANK_KEY_QUORUM_KEY, label: "Airwallex payouts run only on a bank key the approval notaries released for exactly that payment (bank-key quorum; auto: on once notaries and the sealed key exist)", unit: "", kind: "choice", choices: [...BANK_KEY_QUORUM_CHOICES], fallback: BANK_KEY_QUORUM_DEFAULT },
  // The fraud defences (docs/security/fraud-defense.md): each only holds; off as the rules' fallback, so a policy that
  // never set one keeps its hash. A real company's engine writes the call-back on (src/policy/companyDefaults.ts).
  { key: CALLBACK_KEY, label: "A new or changed payee account is paid nothing until a person called the supplier back on a contact from before the change and recorded it with their passkey", unit: "", kind: "choice", choices: [...ON_OFF], fallback: FRAUD_DEFENSE_DEFAULTS[CALLBACK_KEY] },
  { key: VOP_KEY, label: "Verification of Payee before a first payment to an account or after a change: a close match or no match goes to the CFO", unit: "", kind: "choice", choices: [...ON_OFF], fallback: FRAUD_DEFENSE_DEFAULTS[VOP_KEY] },
  { key: VOP_NOT_POSSIBLE_KEY, label: "Verification of Payee: a \"verification not possible\" answer goes to the CFO too (hold) or not (allow)", unit: "", kind: "choice", choices: [...VOP_NOT_POSSIBLE_CHOICES], fallback: FRAUD_DEFENSE_DEFAULTS[VOP_NOT_POSSIBLE_KEY] },
  { key: ANOMALY_MODEL_KEY, label: "A payment the company's own anomaly model scores above its threshold goes to the CFO", unit: "", kind: "choice", choices: [...ON_OFF], fallback: FRAUD_DEFENSE_DEFAULTS[ANOMALY_MODEL_KEY] },
];

/**
 * The Treasury advisor's FX threshold (src/treasury/fxCore.ts): a forecast shortfall worth at least this in EUR gets a
 * suggested conversion, filed for the CFO's passkey. Empty: none is suggested. Shown once set, like the SoD rule.
 */
export const FX_THRESHOLD_RULE: Rule = {
  key: "treasury.fx_threshold_eur", label: "Treasury advisor: suggest a conversion for a forecast shortfall of at least this", unit: "EUR", kind: "optional_money", min: 1, max: MAX_FLOOR, fallback: "", agent: "treasury",
};

/**
 * A task mandate's rule (src/policy/taskMandates.ts), for any id, granted or not yet: changed through a policy change
 * like the rest, but never listed with the editable rules (the phone edits amounts and switches, not mandates).
 */
export function taskMandateRule(key: string): Rule | null {
  const id = /^task_mandate\.([a-z0-9][a-z0-9-]{1,39})$/.exec(key)?.[1];
  return id ? { key: key as PolicyKey, label: `Task mandate ${id}`, unit: "", kind: "mandate", fallback: "" } : null;
}

/** The rule for a key: a payout rule for any payable currency (shown or not yet), else one from the policy. */
export function ruleFor(db: DB, key: string): Rule | undefined {
  return ruleIn(db, key, null);
}

/**
 * ruleFor, given the rule set when the caller has just read it (`all`: rules(db) of the same call). Only currentPolicy
 * passes one, read in the same call, so no caller can hand in a stale set (4 Dec review, b).
 */
function ruleIn(db: DB, key: string, all: readonly Rule[] | null): Rule | undefined {
  if (key === "platform.fee_bps") return PLATFORM_FEE_RULE;
  const mandate = taskMandateRule(key);
  if (mandate) return mandate;
  if (key === ALONE_RULE.key) return ALONE_RULE;
  // Which legal entity an agent may pay from (src/policy/entities.ts): only for an entity the company holds.
  if (key.startsWith("pay_from.")) return payFromRule(db, key) ?? undefined;
  if (key === SOD_RULE.key) return SOD_RULE;
  if (key === ALL_RAILS_KEY) return ALL_RAILS_RULE;
  if (key === SELF_PAY_KEY) return SELF_PAY_RULE;
  // Sentinel Guard's restrictions (src/policy/guardHold.ts): on (the guard's, a tightening) or off (the CFO's passkey).
  if (key.startsWith(GUARD_PREFIX)) return isGuardKey(key) ? { key: key as PolicyKey, label: `Sentinel Guard: ${key.slice(GUARD_PREFIX.length)}`, unit: "", kind: "choice", choices: ["on", "off"], fallback: "off" } : undefined;
  // The alarm pause's lift (src/policy/alarmPause.ts): to "off" only, with the owner's passkey; never listed with the rules.
  if (key === ALARM_PAUSE_KEY) return ALARM_PAUSE_RULE;
  // The lift of a person's stop (src/policy/personStop.ts): to "off" only, with an approval passkey; never listed.
  if (key === PERSON_STOP_KEY) return PERSON_STOP_RULE;
  if (key === FX_THRESHOLD_RULE.key) return FX_THRESHOLD_RULE;
  const control = PAYMENT_CONTROL_RULES.find((r) => r.key === key);
  if (control) return control;
  // A fixed rule is the first of rules(db) with its key (rules(db) starts with STATIC), so it is found without reading
  // the whole rule set from the ledger (perf, 4 Dec: currentPolicy read it once per rule). `all`: currentPolicy's rules(db).
  return payoutRule(key) ?? STATIC_FIRST.get(key) ?? (all ?? rules(db)).find((r) => r.key === key);
}

/** The first STATIC rule with each key: what rules(db).find returns for that key, whatever the ledger holds. */
const STATIC_FIRST: ReadonlyMap<string, Rule> = new Map([...STATIC].reverse().map((r) => [r.key, r]));

/** Every rule, the allowed counterparties (Airwallex beneficiaries) and outside agents' cards (P1) included. */
export function rules(db: DB): Rule[] {
  // An outside agent's card, once the CFO approved it: the same limits as our own agents', starting from what was approved.
  const outside = (db.prepare("SELECT agent_id, display_name, per_tx_cents, monthly_cents FROM external_agents WHERE status = 'ACTIVE' ORDER BY agent_id").all() as
    { agent_id: string; display_name: string; per_tx_cents: number; monthly_cents: number }[]).flatMap((x): Rule[] => [
    { key: `stop.${x.agent_id}`, label: `${x.display_name} (outside agent): stopped (velocity limit)`, unit: "", kind: "choice", choices: ["off", "on"], fallback: "off", agent: x.agent_id },
    { key: `card.${x.agent_id}.per_tx`, label: `${x.display_name} (outside agent)'s card: most per purchase`, unit: "EUR", kind: "money", min: 100, max: 100_000, fallback: fromCents(x.per_tx_cents), agent: x.agent_id },
    { key: `card.${x.agent_id}.monthly`, label: `${x.display_name} (outside agent)'s card: most per month`, unit: "EUR", kind: "money", min: 100, max: 500_000, fallback: fromCents(x.monthly_cents), agent: x.agent_id },
  ]);
  // A task card (Ask Purser): its limit is the approved amount, per purchase and in all; like any card it can be stopped.
  const tasks = (db.prepare("SELECT task_id, kind, amount_cents FROM task_cards ORDER BY task_id").all() as
    { task_id: string; kind: string; amount_cents: number }[]).flatMap((x): Rule[] => [
    { key: `stop.${x.task_id}`, label: `${x.kind} task card (${x.task_id.slice(5)}): stopped`, unit: "", kind: "choice", choices: ["off", "on"], fallback: "off" },
    { key: `card.${x.task_id}.per_tx`, label: `${x.kind} task card (${x.task_id.slice(5)}): most per purchase`, unit: "EUR", kind: "money", min: 1, max: x.amount_cents, fallback: fromCents(x.amount_cents) },
    { key: `card.${x.task_id}.monthly`, label: `${x.kind} task card (${x.task_id.slice(5)}): most in all`, unit: "EUR", kind: "money", min: 1, max: x.amount_cents, fallback: fromCents(x.amount_cents) },
  ]);
  const payees = (db.prepare("SELECT DISTINCT name FROM beneficiaries ORDER BY name").all() as { name: string }[]).map((b): Rule => ({
    key: `counterparty:${b.name}`, label: `${b.name} (Airwallex payee)`, unit: "", kind: "choice", choices: ["allowed", "blocked"], fallback: "allowed",
  }));
  // The Airi rail's keys (src/airi/policy.ts): only with KIT11_AIRI_RAIL=on, or once the CFO has set one of them.
  const airi = airiRailOn() || db.prepare("SELECT 1 FROM settings WHERE key LIKE 'approval.airi_%' OR key LIKE 'airi.merchant.%'").get() ? airiRuleDefs() as Rule[] : [];
  // Purser's fee (platform.fee_bps): only with AIRWALLEX_PLATFORM_FEE=on, or once the CFO has set it.
  const platform = platformFeeOn() || db.prepare("SELECT 1 FROM settings WHERE key = 'platform.fee_bps'").get() ? [PLATFORM_FEE_RULE] : [];
  // The limit to pay alone (ap.alone_eur): shown once it is set (a test company's default, or one the CFO signed).
  const alone = db.prepare("SELECT 1 FROM settings WHERE key = 'ap.alone_eur'").get() ? [ALONE_RULE, ...ALONE_CAP_RULES] : [];
  // Which legal entity each agent may pay from: one rule per entity and agent, once the company holds entities.
  const sod = db.prepare("SELECT 1 FROM settings WHERE key = ?").get(SOD_RULE.key) ? [SOD_RULE] : [];
  const allRails = db.prepare("SELECT 1 FROM settings WHERE key = ?").get(ALL_RAILS_KEY) ? [ALL_RAILS_RULE] : [];
  const fx = db.prepare("SELECT 1 FROM settings WHERE key = ?").get(FX_THRESHOLD_RULE.key) ? [FX_THRESHOLD_RULE] : [];
  const selfPay = db.prepare("SELECT 1 FROM settings WHERE key = ?").get(SELF_PAY_KEY) ? [SELF_PAY_RULE] : [];
  const controls = PAYMENT_CONTROL_RULES.filter((r) => db.prepare("SELECT 1 FROM settings WHERE key = ?").get(r.key));
  return [...STATIC, ...payoutRules(db), ...pauseRules(db), ...outside, ...tasks, ...payees, ...airi, ...platform, ...alone, ...payFromRules(db), ...sod, ...allRails, ...fx, ...selfPay, ...controls];
}

/**
 * 4.2 The CFO pauses one agent with Face ID: its Metal mandate is revoked on chain and its card frozen at Airwallex
 * (src/policy/pause.ts); here, Purser refuses its payments before signing. Only with the agents switch on.
 */
function pauseRules(db: DB): Rule[] {
  // A paused agent keeps its rule even with the switch off, so it can still be resumed (review of 4.2).
  return AGENTS.filter((a) => agentsOn() || paused(db, a)).map((a): Rule => ({ key: `pause.${a}`, label: `${agentName(a)}: paused by the CFO (Metal mandate revoked, card frozen)`, unit: "", kind: "choice", choices: ["off", "on"], fallback: "off", agent: a }));
}

/** Whether the CFO has paused this agent (4.2). */
export function paused(db: DB, agent: string): boolean {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(`pause.${agent}`) as { value: string } | undefined;
  // Sentinel Guard's pause (src/policy/guardHold.ts) stops the agent the same way; only the CFO's passkey lifts it.
  return row?.value === "on" || guardPaused(db, agent);
}

/** The Payer or the Checker, when it is paused. */
export const aloneAgentPaused = (db: DB): AloneAgent | undefined => ALONE_AGENTS.find((a) => paused(db, a));

/**
 * Whether a pause of the Payer or the Checker was set or lifted at or after `since`: the settings keep the time of their
 * last change, so a pause that came and went is seen too.
 */
export function alonePauseTouched(db: DB, since: string): boolean {
  const keys = ALONE_AGENTS.flatMap((a) => [`pause.${a}`, guardKeys.pause(a)]);
  const rows = db.prepare(`SELECT updated_at FROM settings WHERE key IN (${keys.map(() => "?").join(", ")})`).all(...keys) as { updated_at: string }[];
  // A time that cannot be read counts as after: refused rather than paid.
  return rows.some((r) => !(Date.parse(r.updated_at) < Date.parse(since)));
}

export function policyValue(db: DB, key: string): string {
  // The alarm pause is no setting: its value is the standing pause's id (what a lift names), or "off".
  if (key === ALARM_PAUSE_KEY) return activeAlarmPause(db)?.id ?? "off";
  // Nor is a person's stop: its value is the standing stop's id and time, which a lift's signature covers.
  if (key === PERSON_STOP_KEY) { const s = standingPersonStop(db); return s ? personStopRef(s) : "off"; }
  const rule = ruleFor(db, key);
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? rule?.fallback ?? "";
}

function display(r: Rule, value: string): string {
  if ((r.key === "approval.anomaly_first_eur" || r.key === "approval.anomaly_new_payee_eur") && value === "") return "off";
  if (r.key === "ap.alone_hour_eur" && value === "") return "2x the limit to pay alone (the default)";
  if (r.key === "ap.alone_day_eur" && value === "") return "3x the limit to pay alone (the default)";
  if (r.key === STRUCTURING_KEY) return `${value} hours${value === STRUCTURING_HOURS_DEFAULT ? " (the default)" : ""}`;
  if (r.key === "approval.confirmation") return value === "opted_out" ? "opted out: a payment is filed for a person without a confirmation channel (the company chose this)" : "required: no confirmation channel, no payment filed for a person";
  if (r.key === "approval.aaguids") return value === "" ? "any model" : value;
  if (r.key === "approval.four_eyes_eur" && value === "") return "off (one person approves)";
  if (r.key === ALL_RAILS_KEY && value === "") return "off (each way of paying has its own limits only)";
  if (r.key === SELF_PAY_KEY && value === "") return "off (somebody presses Pay for every invoice)";
  if (r.key === SOD_RULE.key && value === "") return "off (one person approves a policy change)";
  if (r.key === "approval.second_key_eur" && value === "") return "off (Face ID alone)";
  if (r.key === "approval.browser_confirmed_eur" && value === "") return "off (a passkey approves in any browser)";
  if (r.key === COOLDOWN_KEY) return value === "0" ? "off (an approved payment runs at once)" : `${value} minutes (an approved payment waits, and the CFO can cancel it)`;
  if (cardControlOf(r.key)?.control === "hours") return cardHoursWords(value);
  if (r.kind === "optional_money" && value === "") return "no extra limit (the mandate's cap applies)";
  if (r.kind === "money" && value === "") return "not set yet";
  return r.unit ? `${value} ${r.unit}` : value;
}

export function currentPolicy(db: DB): PolicyEntry[] {
  // Within this one call (it writes nothing): the rule set and the settings are read once, not once per rule; each
  // value is policyValue's (the setting, else the fallback of ruleFor's rule for the key), as before.
  const all = rules(db);
  const set = new Map((db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  return all.map((r) => {
    const value = set.get(r.key) ?? ruleIn(db, r.key, all)?.fallback ?? "";
    return { ...r, value, display: display(r, value) };
  });
}

/** Null if the change is acceptable now; otherwise why not. `from` must be the value it replaces. */
export function validateChange(db: DB, c: { key: string; from: string; to: string }): string | null {
  const r = ruleFor(db, c.key);
  if (!r) return `unknown policy setting ${c.key}`;
  const now = policyValue(db, c.key);
  if (c.from !== now) return `${r.label} is now ${now || "not set"}, not ${c.from || "not set"}`;
  if (c.to === now) return `no change to ${r.label}`;
  // A task mandate (src/policy/taskMandates.ts): granted or widened here, never removed (it is revoked, at once).
  if (r.kind === "mandate") {
    const why = c.to === "" ? "revoke it instead (npm run mandates)" : aloneGate().validate(c.to);
    return why && `${r.label}: ${why}`;
  }
  if (r.kind === "choice") {
    if (r.choices!.includes(c.to)) return null;
    return r.choices!.join() === "allowed,blocked" ? `${r.label} must be allowed or blocked` : `${r.label} must be one of ${r.choices!.join(", ")}`;
  }
  if (r.kind === "text") return textProblem(r, c.to);
  if (r.kind === "optional_money" && c.to === "") return null;
  if (!MONEY.test(c.to)) return `${r.label}: bad format ${JSON.stringify(c.to)}; write an amount like 0.03`;
  const cents = toCents(c.to);
  if (r.min !== undefined && cents < r.min) return `${r.label} must be at least ${fromCents(r.min)}`;
  if (r.max !== undefined && cents > r.max) return `${r.label} must be at most ${fromCents(r.max)}`;
  return null;
}

/** The agent's policy limit per payment in cents, or null when only the mandate's cap applies. */
export function policyCapCents(db: DB, agent: Agent): number | null {
  const v = policyValue(db, `cap.${agent}`);
  return v === "" ? null : toCents(v);
}

/**
 * Whether the CFO has pulled the emergency stop: the CFO's own setting, for what shows or proposes the stop. Whether money
 * may leave is halt()'s to answer, which asks this AND the alarm pause; no asker of the stop asks this alone
 * (test/alarm-pause.test.ts).
 */
export function frozen(db: DB): boolean {
  return policyValue(db, "freeze") === "on";
}

/** What holds every payment now: the CFO's emergency stop, a person's stop (src/policy/personStop.ts), or the automatic alarm pause (src/policy/alarmPause.ts). */
export type Halt = { by: "freeze" } | { by: "person"; stop: PersonStop; words: string } | { by: "alarm_pause"; pause: AlarmPause; words: string };

/**
 * The one question every way money leaves asks before it pays: the CFO's emergency stop first (its own words stay each
 * asker's), then a person's stop, then the alarm pause a critical alarm armed (at most one hour; src/policy/alarmPause.ts). Null: none holds.
 * Read-only. `now` is the asker's clock: the pause ends by itself one hour after it was armed.
 */
export function halt(db: DB, now = new Date()): Halt | null {
  if (frozen(db)) return { by: "freeze" };
  const stop = standingPersonStop(db);
  if (stop) return { by: "person", stop, words: personStopWords(stop) };
  const pause = activeAlarmPause(db, now);
  return pause ? { by: "alarm_pause", pause, words: alarmPauseWords(pause) } : null;
}

/** halt(), as a yes or no. */
export const halted = (db: DB, now = new Date()): boolean => halt(db, now) !== null;

/** Why a payment of this size must not be signed, or null if the policy allows it. */
export function capRefusal(db: DB, agent: Agent, cents: number, now = new Date()): string | null {
  const h = halt(db, now);
  if (h) return h.by === "freeze" ? `frozen_by_cfo: the CFO stopped every agent payment (emergency stop); the ${agentName(agent)} signs nothing` : h.words;
  if (paused(db, agent)) return `paused_by_cfo: the CFO paused the ${agentName(agent)}; its Metal mandate is revoked and its card frozen, so it signs nothing`;
  if (stopped(db, agent)) return `stopped_by_velocity: the ${agentName(agent)} was stopped automatically (velocity limit); the CFO lifts it with Face ID`;
  const cap = policyCapCents(db, agent);
  return cap !== null && cents > cap ? `policy_cap_exceeded: ${fromCents(cents)} is over the ${agentName(agent)}'s limit of ${fromCents(cap)}` : null;
}

/** The limits the agent's card should have at Airwallex, from the policy. */
export function cardLimits(db: DB, agent: string): { currency: "EUR"; perTxCents: number; monthlyCents: number } {
  return cardLimitsFrom((key) => policyValue(db, key), agent);
}

export function refundThresholds(db: DB): { eachCents: number; perDisputeCents: number } {
  return { eachCents: toCents(policyValue(db, "approval.refund_each")), perDisputeCents: toCents(policyValue(db, "approval.refund_per_dispute")) };
}

export function counterpartyAllowed(db: DB, name: string): boolean {
  return policyValue(db, `counterparty:${name}`) !== "blocked";
}

/** Why the CFO policy refuses a supplier payout on this corridor (P13-024), or null: the bank's country, currency, rail. */
export function corridorRefusalOf(db: DB, p: { country: string; currency: string; method: string }): string | null {
  return corridorRefusal({ countries: policyValue(db, PAYOUT_COUNTRIES_KEY), currencies: policyValue(db, PAYOUT_CURRENCIES_KEY), methods: policyValue(db, PAYOUT_METHODS_KEY) }, p);
}
/** corridorRefusalOf for an account that names more than one country (an IBAN's and a BIC's): each must be allowed. */
export function corridorRefusalFor(db: DB, countries: readonly string[], currency: string, method: string): string | null {
  for (const country of countries) { const r = corridorRefusalOf(db, { country, currency, method }); if (r) return r; }
  return null;
}

/** Whether a change loosens the policy (src/policy/loosens.ts, shared with /try/sign's policy step). */
export { loosens } from "./loosens.js";
