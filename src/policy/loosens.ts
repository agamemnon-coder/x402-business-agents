// Whether a CFO policy change loosens the policy. Pure (no database, no Node modules), so the runner's rules
// (src/policy/rules.ts re-exports it) and /try/sign's policy step (src/try/policy.ts) decide it with the same code.

import { cardControlLoosens } from "./cardHours.js";
import { COOLDOWN_KEY, cooldownLoosens } from "./cooldownRule.js";
import { aaguidsLoosen } from "./deviceBoundWords.js";
import { PAYEE_CHECK_AGE_KEY, payeeCheckAgeLoosens } from "./payeeCheckRule.js";
import { STRUCTURING_KEY, structuringLoosens } from "./structuringRule.js";
import { paymentControlLoosens } from "./paymentControlsRule.js";
import { FRAUD_INTEL_KEY, fraudIntelLoosens } from "../fraudintel/rule.js";
import { MANDATE_CHAIN_KEY, mandateChainLoosens } from "../ap2/setting.js";
import { measuredEngineLoosens } from "./measuredEngineRule.js";
import { pqPolicyLoosens } from "./pqPolicyRule.js";
import { bankKeyQuorumLoosens } from "../bankkey/rule.js";
import { fraudDefenseLoosens } from "./fraudDefenseRule.js";
import { syncPqLoosens } from "../config/syncPqRule.js";
import { corridorLoosens } from "./corridorRule.js";
import { sanctionsLoosens } from "../compliance/sanctions/rule.js";
import { selfPayLoosens } from "./selfPayRule.js";

/**
 * Whether a change makes the policy less strict: a higher or removed agent limit, a higher approval threshold, a
 * lower reserve floor, or a payee unblocked. The phone may only tighten (review N2); loosening is proposed on the
 * runner (npm run policy -- set) and then approved with Face ID like any proposal.
 */
export function loosens(c: { key: string; from: string; to: string }): boolean {
  const cents = (v: string) => (/^\d+\.\d{2}$/.test(v) ? Number(v.replace(".", "")) : null);
  const [from, to] = [cents(c.from), cents(c.to)];
  // The Airi rail (src/airi/policy.ts): more purchases a day without Face ID, or a merchant allowed, loosens.
  if (c.key === "approval.airi_alone_per_day") return /^\d+$/.test(c.from) && (!/^\d+$/.test(c.to) || Number(c.to) > Number(c.from));
  if (c.key.startsWith("airi.merchant.")) return c.from !== "allowed" && c.to === "allowed";
  if (c.key.startsWith("cap.")) return from !== null && (to === null || to > from);
  // A card's hours, merchant categories and currencies (src/policy/cardHours.ts): wider hours (or none), a new merchant
  // category or a new currency loosens; narrower ones tighten. Unreadable values loosen (fail closed).
  const control = cardControlLoosens(c.key, c.from, c.to);
  if (control !== null) return control;
  if (c.key.startsWith("card.")) return from !== null && (to === null || to > from);
  // Four eyes: turning it off or raising the threshold loosens; turning it on or lowering it tightens.
  if (c.key === "approval.four_eyes_eur") return from !== null && (to === null || to > from);
  // Segregation of duties for the policy itself (src/policy/policySod.ts): the same, off or higher loosens.
  if (c.key === "approval.policy_sod_eur") return from !== null && (to === null || to > from);
  // The limit over every way of paying together (./allRails.ts): off, or higher, loosens; set, or lower, tightens.
  if (c.key === "limits.all_rails_day") return from !== null && (to === null || to > from);
  // A second key for high-risk payments: off, or a higher amount, loosens; on, or a lower amount, tightens.
  if (c.key === "approval.second_key_eur") return from !== null && (to === null || to > from);
  // Browser-confirmed approvals (src/policy/browserConfirmed.ts): off, or a higher amount, loosens; on, or lower, tightens.
  if (c.key === "approval.browser_confirmed_eur") return from !== null && (to === null || to > from);
  if (c.key.startsWith("approval.second_key_")) return c.from === "on" && c.to !== "on";
  // The anomaly hold (src/policy/anomaly.ts): off, or a higher multiple, loosens; on, or a lower one, tightens. A higher
  // amount for a first payment, or none, loosens. A different history length is a change the CFO signs either way.
  if (c.key === "approval.anomaly_multiple") return /^\d+$/.test(c.from) && (!/^\d+$/.test(c.to) || Number(c.to) > Number(c.from));
  if (c.key === "approval.anomaly_first_eur" || c.key === "approval.anomaly_new_payee_eur") return from !== null && (to === null || to > from);
  // 30 Nov: opting out of the confirmation channel, device-bound keys off, or a wider allowlist of key models loosens.
  if (c.key === "approval.confirmation") return c.from !== "opted_out" && c.to === "opted_out";
  if (c.key === "approval.device_bound") return c.from === "on" && c.to !== "on";
  if (c.key === "approval.aaguids") return aaguidsLoosen(c.from, c.to);
  if (c.key === "approval.anomaly_history") return c.from !== c.to;
  // 4 Dec (docs/security/payment-controls.md): secure time, the second channel and the payee cooling-off. Off, shorter,
  // a higher threshold or small amount, an older measurement, or anything unreadable loosens.
  const guarded = paymentControlLoosens(c.key, c.from, c.to);
  if (guarded !== null) return guarded;
  // Where supplier payouts may go (src/policy/corridorRule.ts, P13-024): a wider list, none, or unreadable loosens.
  const corridor = corridorLoosens(c.key, c.from, c.to);
  if (corridor !== null) return corridor;
  // The post-quantum approval (src/policy/pqPolicyRule.ts, 4 Dec review M1 and L1): the requirement off, or the PIN
  // fallback on, loosens; the requirement on, or the fallback off, tightens.
  const pq = pqPolicyLoosens(c.key, c.from, c.to);
  if (pq !== null) return pq;
  // The fraud defences (docs/security/fraud-defense.md): the call-back, Verification of Payee, its "not possible" hold
  // and the anomaly model. Off, "allow", or anything unreadable loosens; checked before the generic "approval." rule.
  const fraud = fraudDefenseLoosens(c.key, c.from, c.to);
  if (fraud !== null) return fraud;
  // Sanctions screening (src/compliance/sanctions/rule.ts): a higher threshold, an older list allowed, or a stale list
  // holding less, loosens; anything unreadable loosens.
  const sanctions = sanctionsLoosens(c.key, c.from, c.to);
  if (sanctions !== null) return sanctions;
  // Invoices that are paid by themselves (src/policy/selfPayRule.ts): on, or any of its three numbers up, loosens.
  const selfPay = selfPayLoosens(c.key, c.from, c.to);
  if (selfPay !== null) return selfPay;
  // AP2 mandate chains (src/ap2/setting.ts): required ("on") to anything else loosens; to "on" tightens.
  if (c.key === MANDATE_CHAIN_KEY) return mandateChainLoosens(c.from, c.to);
  // The measured engine (src/policy/measuredEngine.ts): off, or anything but "on", loosens; on tightens.
  const measured = measuredEngineLoosens(c.key, c.from, c.to);
  if (measured !== null) return measured;
  // The runner's sync proof (src/config/syncPqRule.ts): required to anything else loosens; to required tightens.
  const syncPq = syncPqLoosens(c.key, c.from, c.to);
  if (syncPq !== null) return syncPq;
  // The bank-key quorum (src/bankkey/rule.ts): on > auto > off; anything looser, or unreadable, loosens; tighter tightens.
  const bankKey = bankKeyQuorumLoosens(c.key, c.from, c.to);
  if (bankKey !== null) return bankKey;
  // A second person for an unusual amount (src/policy/usualAmount.ts): off, or a higher multiple, loosens; on, or a
  // lower one, tightens (so the phone may only lower it).
  if (c.key === "approval.two_people_multiple") return /^\d+$/.test(c.from) && (!/^\d+$/.test(c.to) || Number(c.to) > Number(c.from));
  // The cancel window (src/policy/cooldown.ts, 30 Nov): a longer one tightens; shorter, off or unreadable loosens, so
  // the phone can lengthen it and only the runner can propose to shorten it.
  if (c.key === COOLDOWN_KEY) return cooldownLoosens(c.from, c.to);
  // Verification of Payee (v1.7.0, src/policy/payeeCheck.ts): a longer age for a signed payee check loosens.
  if (c.key === PAYEE_CHECK_AGE_KEY) return payeeCheckAgeLoosens(c.from, c.to);
  // Shared fraud intelligence (src/fraudintel/rule.ts): turning the check off loosens; turning it on tightens.
  if (c.key === FRAUD_INTEL_KEY) return fraudIntelLoosens(c.from, c.to);
  if (c.key.startsWith("approval.")) return from !== null && to !== null && to > from;
  // The limit an agent may pay alone up to: set where there was none, or raised, loosens; lowered or removed tightens.
  if (c.key === "ap.alone_eur") return to !== null && (from === null || to > from);
  // The company-wide caps on what code pays alone (src/policy/aloneCap.ts): empty is a default derived from the limit,
  // so any change to or from empty, or a higher cap or count, loosens (Face ID); only a lower set cap tightens.
  if (c.key === "ap.alone_hour_eur" || c.key === "ap.alone_day_eur") return from === null || to === null || to > from;
  if (c.key === "ap.alone_hour_count") return !/^\d+$/.test(c.from) || !/^\d+$/.test(c.to) || Number(c.to) > Number(c.from);
  // Structuring detection's window (src/policy/structuring.ts): a shorter window, or an unreadable one, loosens.
  if (c.key === STRUCTURING_KEY) return structuringLoosens(c.from, c.to);
  // A task mandate (src/policy/taskMandates.ts): any change through a policy change counts as loosening (Face ID); it is
  // narrowed or revoked at once on the runner instead, where widens() (src/policy/taskMandateCore.ts) refuses a widening.
  if (c.key.startsWith("task_mandate.")) return true;
  if (c.key.endsWith("_floor") || c.key.startsWith("floor.")) return from !== null && (to === null || to < from);
  // Supplier payouts: less held back for the fee loosens; any other funding currency is a change for Face ID.
  if (c.key.startsWith("fee_reserve.")) return from !== null && (to === null || to < from);
  if (c.key.startsWith("counterparty:")) return c.from === "blocked" && c.to === "allowed";
  // Which legal entity an agent may pay from (src/policy/entities.ts): allowing one loosens, blocking it tightens.
  if (c.key.startsWith("pay_from.")) return c.from !== "allowed" && c.to === "allowed";
  if (c.key === "freeze" || c.key.startsWith("stop.") || c.key.startsWith("pause.")) return c.from === "on" && c.to !== "on";
  // Sentinel Guard's restrictions (src/policy/guardHold.ts): lifting one (on to anything else) loosens; the CFO signs it.
  if (c.key.startsWith("guard.")) return c.from === "on" && c.to !== "on";
  // The alarm pause (src/policy/alarmPause.ts ALARM_PAUSE_KEY): set only by code on a critical alarm; any change through a
  // policy change is its lift, a loosening the owner signs with the passkey.
  if (c.key === "alarm_pause") return true;
  // A person's stop (src/policy/personStop.ts): a policy change only ever lifts it.
  if (c.key === "person_stop") return true;
  return true;
}
