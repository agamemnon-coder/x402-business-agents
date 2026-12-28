// Secure defaults (security review, 30 November, finding 2). Before: the cancel window was off, the runner's
// confirmation channel was off unless an environment variable was set, and the first-payment and new-payee rules were
// off. Now, for a real company:
//   - a first payment to a payee above EUR 250.00, and a payment above EUR 1,000.00 to a payee first paid less than 30
//     days ago, go to a person even within the limit to pay alone (src/policy/anomaly.ts);
//   - a payment for a person to approve is not filed while the deployment has no confirmation channel, unless the company
//     opted out (approval.confirmation: a loosening the CFO signs, shown in the policy; src/policy/confirmationGate.ts);
//   - Purser Cloud starts a real company with a 10-minute cancel window, recorded as its default; the hands-on demo's
//     test company sets its own values, labelled as the demo's (src/policy/companyDefaults.ts).
// Breaks if any default goes back to off, if the gate files a payment for a person with no channel, or if a demo or test
// value is written without its label.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { anomalyThresholds } from "../src/policy/anomaly.js";
import { createProposal, nextProposalId, ProposalRefused } from "../src/policy/approvals.js";
import { applyCompanyDefaults, CLOUD_COMPANY_DEFAULTS, SYSTEM_DEFAULT_EVENT, TRY_DEMO_DEFAULTS } from "../src/policy/companyDefaults.js";
import { CONFIRMATION_KEY, confirmationChannels, recordConfirmationChannels } from "../src/policy/confirmationGate.js";
import { cooldownMinutes } from "../src/policy/cooldown.js";
import { currentPolicy, loosens, policyValue } from "../src/policy/rules.js";

const NOW = new Date("2026-11-30T10:00:00Z");
const set = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());
function file(db: DB, amount: string, kind = "supplier_payment"): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind, proposal_id: id, expires_at: "2026-12-30T11:00:00Z", amount, currency: "EUR", vendor: "Bergtex Textil GmbH", beneficiary_name: "Bergtex Textil GmbH", beneficiary_id: "ben_bergtex", total: amount } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, NOW);
  return id;
}
const refusal = (f: () => unknown) => { try { f(); return null; } catch (e) { return e instanceof ProposalRefused ? e.message : `not a refusal: ${(e as Error).message}`; } };

describe("secure defaults for a real company", () => {
  it("the first-payment and new-payee rules are on: EUR 250.00 and EUR 1,000.00; switching either off loosens (Face ID)", () => {
    const db = openDb(":memory:");
    expect(anomalyThresholds(db)).toMatchObject({ firstEurCents: 25_000, newPayeeEurCents: 100_000 });
    expect(policyValue(db, "approval.anomaly_first_eur")).toBe("250.00");
    expect(policyValue(db, "approval.anomaly_new_payee_eur")).toBe("1000.00");
    expect(loosens({ key: "approval.anomaly_new_payee_eur", from: "1000.00", to: "" })).toBe(true);
    expect(loosens({ key: "approval.anomaly_new_payee_eur", from: "1000.00", to: "500.00" })).toBe(false);
  });

  it("a confirmation channel is required: with none recorded by the runner, a payment for a person is not filed", () => {
    const db = openDb(":memory:");
    // A ledger no deployment recorded channels in (a library caller, a test of something else) is not gated.
    expect(confirmationChannels(db)).toBeNull();
    expect(refusal(() => file(db, "900.00"))).toBeNull();
    // The runner started with no Slack or Teams webhook.
    recordConfirmationChannels(db, [], NOW);
    expect(refusal(() => file(db, "900.00"))).toMatch(/no confirmation channel is set up/);
    // Within the limit to pay alone, code may pay it without a person: filed.
    setSystemDefaultAloneLimit(db, "500.00", NOW);
    expect(refusal(() => file(db, "400.00"))).toBeNull();
    expect(refusal(() => file(db, "900.00"))).toMatch(/no confirmation channel/);
    // Not a supplier payment: not gated.
    expect(refusal(() => file(db, "0.60", "refund_batch"))).toBeNull();
    // With a webhook, filed; recorded in the audit log when it changes.
    recordConfirmationChannels(db, ["slack"], NOW);
    expect(refusal(() => file(db, "900.00"))).toBeNull();
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'confirmation.channels'").get() as { n: number }).n).toBe(2);
  });

  it("opting out is the company's choice: a loosening the CFO signs, shown in the policy", () => {
    const db = openDb(":memory:");
    recordConfirmationChannels(db, [], NOW);
    const entry = currentPolicy(db).find((e) => e.key === CONFIRMATION_KEY)!;
    expect(entry).toMatchObject({ value: "required", display: expect.stringMatching(/^required/) });
    expect(loosens({ key: CONFIRMATION_KEY, from: "required", to: "opted_out" })).toBe(true);
    expect(loosens({ key: CONFIRMATION_KEY, from: "opted_out", to: "required" })).toBe(false);
    set(db, CONFIRMATION_KEY, "opted_out");
    expect(currentPolicy(db).find((e) => e.key === CONFIRMATION_KEY)!.display).toMatch(/^opted out/);
    expect(refusal(() => file(db, "900.00"))).toBeNull();
  });

  it("Purser Cloud starts a real company with a 10-minute cancel window, labelled; the demo's own values say they are the demo's", () => {
    const db = openDb(":memory:");
    expect(cooldownMinutes(db)).toBe(0); // the rule's own fallback (the runner's)
    expect(applyCompanyDefaults(db, CLOUD_COMPANY_DEFAULTS, NOW)).toEqual(["approval.cooldown_minutes", "approval.four_eyes_eur", "payee.callback_verify", "approval.pq_required", "approval.pq_large_eur"]);
    expect(cooldownMinutes(db)).toBe(10);
    // Four eyes for a business account (A2, 5 Dec): above EUR 10,000.00, two different people.
    expect(policyValue(db, "approval.four_eyes_eur")).toBe("10000.00");
    const rec = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = 'approval.cooldown_minutes'").get(SYSTEM_DEFAULT_EVENT) as { payload_json: string }).payload_json) as { value: string; label: string };
    expect(rec).toEqual({ key: "approval.cooldown_minutes", value: "10", label: expect.stringMatching(/Purser Cloud's secure default/) });
    // Never over a value the company has: a second run writes nothing.
    set(db, "approval.cooldown_minutes", "30");
    expect(applyCompanyDefaults(db, CLOUD_COMPANY_DEFAULTS, NOW)).toEqual([]);
    expect(cooldownMinutes(db)).toBe(30);
    const demo = openDb(":memory:");
    applyCompanyDefaults(demo, TRY_DEMO_DEFAULTS, NOW);
    expect(policyValue(demo, "approval.anomaly_first_eur")).toBe("");
    expect(policyValue(demo, "approval.four_eyes_eur")).toBe("");
    const labels = (demo.prepare("SELECT payload_json FROM audit_log WHERE event = ?").all(SYSTEM_DEFAULT_EVENT) as { payload_json: string }[]).map((r) => (JSON.parse(r.payload_json) as { label: string }).label);
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) expect(l).toMatch(/hands-on demo's own value/);
  });
});
