// currentPolicy (src/policy/rules.ts) reads the rule set and the settings once per call, not once per rule (perf, 4 Dec):
// it must still give each rule exactly the value policyValue gives on its own. Held here on a ledger with every kind of
// rule rules(db) can list: outside agents, task cards, payees, legal entities and their pay_from.* rules, the limit to
// pay alone with its caps, segregation of duties, the treasury threshold, payment controls and set floors (4 Dec review, a).
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { payFromKey, registerEntity } from "../src/policy/entities.js";
import { currentPolicy, PAYMENT_CONTROL_RULES, policyValue, rules, SOD_RULE } from "../src/policy/rules.js";

describe("currentPolicy", () => {
  it("gives every rule the value policyValue gives, on a fully populated ledger", () => {
    const db = openDb(":memory:");
    const now = "2026-12-04T10:00:00.000Z";
    db.prepare("INSERT INTO external_agents (agent_id, display_name, purpose, per_tx_cents, monthly_cents, status, created_at) VALUES ('ext:trailbot', 'Trailbot', 'buys route maps', 2000, 8000, 'ACTIVE', ?)").run(now);
    db.prepare("INSERT INTO external_agents (agent_id, display_name, purpose, per_tx_cents, monthly_cents, status, created_at) VALUES ('ext:waiting', 'Waiting', 'not yet approved', 1000, 1000, 'REQUESTED', ?)").run(now);
    db.prepare("INSERT INTO task_cards (task_id, proposal_id, kind, purpose, mccs, amount_cents, valid_until, status, created_at) VALUES ('task:abc123', 'P-T1', 'travel', 'a train ticket', '4112', 12000, '2026-12-31T00:00:00.000Z', 'ACTIVE', ?)").run(now);
    for (const [id, name] of [["ben_a", "Bergtex GmbH"], ["ben_b", "Fjell Textiles Ltd"]] as const) {
      db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, status) VALUES (?, ?, '0042', ?, 'TESTDEFF', 'EUR', 'LOCAL', 'ACTIVE')").run(id, name, id.padEnd(64, "0"));
    }
    registerEntity(db, "system", { id: "nl-bv", name: "Northwind Outdoor BV", country: "NL", currency: "EUR", funding_account: "acct_nwbv_0001" });
    registerEntity(db, "system", { id: "uk-ltd", name: "Northwind Outdoor Ltd", country: "GB", currency: "GBP", funding_account: "acct_nwltd_0001" });
    const ins = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)");
    const set = { run: (key: string, value: string) => ins.run(key, value, now) };
    set.run(payFromKey("nl-bv", "treasury"), "allowed");
    set.run("ap.alone_eur", "250.00");
    set.run("ap.alone_day_eur", "900.00");
    set.run(SOD_RULE.key, "1000.00");
    set.run("treasury.fx_threshold_eur", "5000.00");
    for (const r of PAYMENT_CONTROL_RULES) set.run(r.key, r.fallback || (r.choices?.[0] ?? "1"));
    set.run("approval.four_eyes_eur", "2000.00");
    set.run("counterparty:Bergtex GmbH", "blocked");
    set.run("card.ext:trailbot.per_tx", "15.00");

    const all = rules(db);
    const keys = all.map((r) => r.key);
    for (const want of ["card.ext:trailbot.per_tx", "card.task:abc123.monthly", "counterparty:Fjell Textiles Ltd", payFromKey("uk-ltd", "treasury"), "ap.alone_day_eur", SOD_RULE.key, "treasury.fx_threshold_eur", ...PAYMENT_CONTROL_RULES.map((r) => r.key)]) {
      expect(keys, want).toContain(want);
    }
    expect(keys.some((k) => k.includes("ext:waiting"))).toBe(false);
    expect(currentPolicy(db).map((e) => [e.key, e.value])).toEqual(all.map((r) => [r.key, policyValue(db, r.key)]));
  });
});
