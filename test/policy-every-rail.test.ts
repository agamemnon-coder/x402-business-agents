// The CFO's policy, rule by rule, and which way of paying holds each (P19-016; docs/evidence/formal-model.md). One table with
// every key of the policy (src/policy/rules.ts PolicyKey). A new key without a line here fails, so nobody adds a rule without
// saying who enforces it. For each rule: the test that shows Purser's own code refuses, and for each rail that does not know
// the rule, why that is not a way around it. Where a rail has the same limit, both are asked here the same payment: a rail
// that lets through what Purser refuses fails this test. (May it go out without a signature, asked of the engine, OPA, the
// API and the bank gateway: test/formal-policy-conformance.test.ts, with the model's own vectors.)
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { AGENTS, CARDS, INITIAL_MANDATES } from "../src/config/policy.js";
import { openDb } from "../src/db/open.js";
import { fromCents } from "../src/lib/money.js";
import { cardOf, setupCards, syncCards } from "../src/policy/cards.js";
import { reserveSpend } from "../src/policy/holds.js";
import { exportRegoInput } from "../src/policy/rego.js";
import { FakeIssuing } from "../src/redteam/issuing.js";

/**
 * Why a rail that does not hold a rule itself is no way around it. A payment reaches a rail only through Purser's code: the
 * reasons say what stands there besides.
 */
const WHY = {
  one_key: "the rail's key is in Purser's code alone, which asks this rule in the write before it calls",
  signed: "the gateway beside the bank key lets nothing above its own ceiling out without the CFO's signature over these terms, whatever this rule says",
  other_rail: "the rule is about another way of paying",
  records: "the rule is about who signs and when, which only the ledger knows; the gateway asks for the signature itself",
} as const;
type Rail = "gateway" | "card" | "alta";
interface Case { key: RegExp; test: string; /** What the test names it by, when not by the key itself. */ named?: string; same?: Rail[]; else: Partial<Record<Rail, keyof typeof WHY>> }
const all = (gateway: keyof typeof WHY, card: keyof typeof WHY, alta: keyof typeof WHY) => ({ gateway, card, alta });
const PAYOUT = all("signed", "other_rail", "other_rail"), SIGNING = all("records", "other_rail", "other_rail"), AGENTS_STOP = all("one_key", "one_key", "one_key");

const CASES: Case[] = [
  { key: /^cap\.x$/, test: "adversarial.test.ts", named: "cap.", same: ["alta"], else: { gateway: "other_rail", card: "other_rail" } },
  { key: /^card\.x\.(per_tx|monthly|mccs|currencies)$/, test: "card-governance.test.ts", named: ".mccs", same: ["card"], else: { gateway: "other_rail", alta: "other_rail" } },
  { key: /^card\.x\.hours$/, test: "card-hours.test.ts", named: ".hours", else: { card: "one_key", gateway: "other_rail", alta: "other_rail" } },
  { key: /^limits\.all_rails_day$/, test: "all-rails-limit.test.ts", else: all("signed", "one_key", "one_key") },
  { key: /^ap\.alone_eur$/, test: "formal-policy-conformance.test.ts", named: "aloneLimit", same: ["gateway"], else: { card: "other_rail", alta: "other_rail" } },
  { key: /^ap\.alone_(hour_eur|day_eur|hour_count)$/, test: "alone-company-cap.test.ts", else: PAYOUT },
  { key: /^ap\.self_pay$/, test: "self-pay.test.ts", named: "KEY", else: PAYOUT },
  { key: /^ap\.structuring_hours$/, test: "structuring.test.ts", else: PAYOUT },
  { key: /^freeze$/, test: "agent-cards-refusals.test.ts", else: AGENTS_STOP },
  { key: /^(stop|pause)\.x$/, test: "holds-card.test.ts", named: "stop.", else: AGENTS_STOP },
  { key: /^person_stop$/, test: "cloud-person-stop.test.ts", named: "person_stop", else: AGENTS_STOP },
  { key: /^alarm_pause$/, test: "alarm-pause.test.ts", else: AGENTS_STOP },
  { key: /^guard\.x$/, test: "alarm-pause-cloud.test.ts", named: "guard.", else: AGENTS_STOP },
  { key: /^(eur|usd)_floor$/, test: "supplier-payment-floors.test.ts", named: "floor", else: PAYOUT },
  { key: /^floor\.x$/, test: "payouts-redteam.test.ts", named: "floor.", else: PAYOUT },
  { key: /^fee_reserve\.x\.x$/, test: "payouts-redteam.test.ts", named: "fee_reserve.", else: PAYOUT },
  { key: /^payout\.funding_currency$/, test: "payouts-redteam.test.ts", else: PAYOUT },
  { key: /^payout\.(countries|currencies|methods)$/, test: "payout-corridor.test.ts", named: "PAYOUT_", else: PAYOUT },
  { key: /^platform\.fee_bps$/, test: "airwallex-platform.test.ts", else: PAYOUT },
  { key: /^pay_from\.x$/, test: "entities.test.ts", named: "pay_from.", else: PAYOUT },
  { key: /^counterparty:x$/, test: "ap-payer-agent.test.ts", named: "counterparty:", else: PAYOUT },
  { key: /^task_mandate\.x$/, test: "cloud-task-mandates.test.ts", named: "task_mandate.", else: PAYOUT },
  { key: /^approval\.refund_(each|per_dispute)$/, test: "policy-rules.test.ts", named: "approval.refund_per_dispute", else: { alta: "one_key", gateway: "other_rail", card: "other_rail" } },
  { key: /^approval\.task_card_eur$/, test: "ask-purser-policy.test.ts", else: { card: "one_key", gateway: "other_rail", alta: "other_rail" } },
  { key: /^(approval\.airi_alone(_per_day)?|airi\.merchant\.x)$/, test: "airi-policy-vic1.test.ts", named: "approval.airi_alone", else: all("other_rail", "other_rail", "other_rail") },
  { key: /^treasury\.fx_threshold_eur$/, test: "treasury-fx-proposal.test.ts", else: PAYOUT },
  { key: /^approval\.(four_eyes_eur|policy_sod_eur)$/, test: "engine-approvals-fuzz.test.ts", else: SIGNING },
  { key: /^approval\.second_key_(eur|new_payee|bank_changed|new_country)$/, test: "second-key.test.ts", named: "approval.second_key", else: SIGNING },
  { key: /^approval\.anomaly_(multiple|history|first_eur|new_payee_eur)$/, test: "anomaly-hold.test.ts", else: SIGNING },
  { key: /^approval\.two_people_multiple$/, test: "anomaly-hold.test.ts", else: SIGNING },
  { key: /^approval\.cooldown_minutes$/, test: "cancel-window.test.ts", else: SIGNING },
  { key: /^approval\.confirmation$/, test: "secure-defaults.test.ts", else: SIGNING },
  { key: /^approval\.(device_bound|aaguids)$/, test: "device-bound-keys.test.ts", else: SIGNING },
  { key: /^approval\.browser_confirmed_eur$/, test: "passkey-spc.test.ts", else: SIGNING },
  { key: /^approval\.second_channel_eur$/, test: "four-eyes-accounts.test.ts", named: "SECOND_CHANNEL_KEY", else: SIGNING },
  { key: /^approval\.payee_check_max_age_hours$/, test: "payee-check-terms.test.ts", named: "PAYEE_CHECK_AGE_KEY", else: SIGNING },
  { key: /^approval\.mandate_chain$/, test: "ap2-attestation.test.ts", named: "MANDATE_CHAIN", else: SIGNING },
  { key: /^approval\.pq_(required|large_eur|pin_fallback)$/, test: "pq-large-payments.test.ts", named: "approval.pq_", else: SIGNING },
  { key: /^time\.secure_(required|max_age_seconds)$/, test: "secure-clock.test.ts", named: "SECURE_TIME_", else: SIGNING },
  { key: /^payee\.(cooling_hours|cooling_small_eur|micro_verify)$/, test: "payee-cooling.test.ts", named: "COOLING_", else: PAYOUT },
  { key: /^payee\.callback_verify$/, test: "callback-verify.test.ts", named: "CALLBACK_KEY", else: PAYOUT },
  { key: /^payee\.vop(_not_possible)?$/, test: "vop.test.ts", named: "VOP", else: PAYOUT },
  { key: /^fraud_intel\.check$/, test: "fraudintel.test.ts", named: "FRAUD_INTEL_KEY", else: PAYOUT },
  { key: /^fraud\.anomaly_model$/, test: "anomaly-model.test.ts", named: "ANOMALY_MODEL_KEY", else: PAYOUT },
  { key: /^engine\.measured$/, test: "measured-engine.test.ts", named: "MEASURED_ENGINE_KEY", else: PAYOUT },
  { key: /^bank_key\.quorum$/, test: "bank-key-quorum.test.ts", named: "BANK_KEY_QUORUM_KEY", else: PAYOUT },
  { key: /^sanctions\.(match_threshold|max_age_days|stale_hold)$/, test: "sanctions-screening.test.ts", named: "SANCTIONS_", else: all("signed", "one_key", "one_key") },
];

/** Every key the policy can hold, from the type itself: a variable part reads "x"; a constant's value from where it is set. */
async function policyKeys(): Promise<string[]> {
  const src = readFileSync("src/policy/rules.ts", "utf8"), union = /export type PolicyKey = ([\s\S]*?);\n/.exec(src)![1]!;
  const keys: string[] = [];
  // `typeof X`: X's own value, in the file rules.ts takes it from.
  for (const [, name] of union.matchAll(/typeof ([A-Z_]+)/g)) {
    const from = new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from "([^"]+)"`).exec(src)?.[1];
    expect(from, name).toBeDefined();
    const value = ((await import(/* @vite-ignore */ new URL(`../src/policy/${from!.replace(/^\.\//, "").replace(/\.js$/, ".ts")}`, import.meta.url).href)) as Record<string, unknown>)[name!] as string;
    expect(typeof value, `${name} in ${from}`).toBe("string");
    keys.push(value);
  }
  for (const [, t] of union.matchAll(/`([^`]+)`/g)) keys.push(t!.replace(/\$\{[^}]*\}/g, "x"));
  for (const [, t] of union.replace(/`[^`]*`/g, "").matchAll(/"([^"]+)"/g)) keys.push(t!);
  return [...new Set(keys)];
}

const keys = await policyKeys();

describe("every rule of the CFO's policy, on every way of paying", () => {
  it("each key has one line in the table, and each line a key: a new rule without one fails here", () => {
    expect(keys.length).toBeGreaterThan(70);
    expect(keys.filter((k) => CASES.filter((c) => c.key.test(k)).length !== 1)).toEqual([]);
    expect(CASES.filter((c) => !keys.some((k) => c.key.test(k))).map((c) => String(c.key))).toEqual([]);
    // What it would say of a rule nobody placed.
    expect(CASES.some((c) => c.key.test("limits.new_rule"))).toBe(false);
  });

  it("each line names a test that holds the rule, and for each rail that it is the same there or why it need not be", () => {
    const unnamed: string[] = [];
    for (const c of CASES) {
      const path = `test/${c.test}`;
      expect(existsSync(path), path).toBe(true);
      const text = readFileSync(path, "utf8"), names = c.named ? [c.named] : keys.filter((k) => c.key.test(k));
      if (!names.some((n) => text.includes(n))) unnamed.push(`${path} names ${names.join(" or ")}`);
      for (const rail of ["gateway", "card", "alta"] as const) expect([c.same?.includes(rail) ?? false, c.else[rail] !== undefined].filter(Boolean), `${String(c.key)} ${rail}`).toHaveLength(1);
    }
    expect(unnamed).toEqual([]);
    for (const why of Object.values(WHY)) expect(why.length).toBeGreaterThan(30);
  });

  it("a card at the bank declines what Purser's own limit does not allow, at the starting limit and at one the CFO lowered", async () => {
    const now = new Date("2026-11-10T09:00:00Z"), db = openDb(":memory:"), awx = new FakeIssuing();
    awx.clock = () => now.getTime();
    await setupCards(db, awx, now);
    const charge = async (agent: string, amountCents: number) => (await awx.simulateCardCharge({ cardId: cardOf(db, agent)!.card_id, amountCents, currency: "EUR", merchant: "Packwise", mcc: awx.cards.find((c) => c.cardId === cardOf(db, agent)!.card_id)!.controls?.mccs[0] ?? "5734" })).approved;
    for (const c of awx.cards) c.status = "ACTIVE";
    for (const agent of AGENTS) {
      expect(await charge(agent, CARDS[agent].perTxCents + 1), agent).toBe(false);
      const lower = 500;
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(`card.${agent}.per_tx`, fromCents(lower), now.toISOString());
    }
    await syncCards(db, awx, now);
    for (const c of awx.cards) c.status = "ACTIVE";
    for (const agent of AGENTS) {
      expect(await charge(agent, 501), `${agent}, a cent over`).toBe(false);
      expect(await charge(agent, 500), `${agent}, at the limit`).toBe(true);
    }
  });

  it("Purser never says yes to what the mandate on Alta's chain refuses, however high the cap is set; and above a lowered cap it refuses before the chain is asked", () => {
    const now = new Date("2026-11-10T09:00:00Z"), db = openDb(":memory:");
    for (const agent of AGENTS) {
      const cap = INITIAL_MANDATES[agent].capCents;
      audit(db, "treasury", "mandate.bound", agent, { cap: fromCents(cap), budget: fromCents(INITIAL_MANDATES[agent].budgetCents) }, now);
      // However high the CFO sets the cap, Purser never says yes to what the mandate on chain refuses.
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, '20.00', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(`cap.${agent}`, now.toISOString());
      const ask = (cents: number, ref: string) => reserveSpend(db, { agent, rail: "metal", cents, ref, payee: INITIAL_MANDATES[agent].payee, now });
      expect(ask(cap + 1, `${agent}-over`), agent).toMatch(/^mandate_cap_exceeded: /);
      // Lowered: the chain would still let the old amount through, and is not asked for it. The one rail that is wider, and why.
      if (cap > 1) {
        db.prepare("UPDATE settings SET value = ? WHERE key = ?").run(fromCents(cap - 1), `cap.${agent}`);
        expect(ask(cap, `${agent}-lowered`), agent).toMatch(/cap/);
      }
    }
  });

  it("what OPA is given is the part it restates and no more: no rule is read as absent there", () => {
    // OPA answers three questions (policy/purser.rego). A rule outside them is not in its input, so its "pay" is never the last word.
    const input = exportRegoInput({ aloneLimit: { currency: "EUR", amount: "500.00" }, cashFloors: {}, payLate: null }, { kind: "pay_alone", amount: "100.00", currency: "EUR" });
    expect(Object.keys(input.policy as object).sort()).toEqual(["aloneLimit", "cashFloors", "payLate"]);
    const rego = readFileSync("policy/purser.rego", "utf8");
    expect(rego).toContain("Purser does not read this file");
    for (const k of ["limits.all_rails_day", "approval.four_eyes_eur"]) expect(rego).not.toContain(k);
  });
});
