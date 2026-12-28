// The policy a company starts with, written by its engine's seed and labelled in the record (30 November, security
// review finding 2: secure defaults for real companies). A value is written only where the company has none yet, so a
// value the CFO signed is never overwritten, and each is recorded (policy.system_default, hash-chained) with the label
// that says whose default it is: Purser Cloud's for a real company, the hands-on demo's for a /try test company.
//
//   A real company in Purser Cloud: the cancel window is 10 minutes (an approved payment waits, and the CFO can cancel
//     it after reading the confirmation on a second channel). The rules' own defaults (src/policy/rules.ts) hold the
//     rest: a first payment above EUR 250.00 and a payment above EUR 1,000.00 to a new payee go to a person, and code
//     pays alone at most 2x the limit an hour and 3x a day across payees. Since 5 Dec 2026 (controls A2) four eyes is on
//     too: a payment above EUR 10,000.00 needs the passkeys of two different people, as src/policy/fourEyes.ts counts
//     them (src/policy/samePeople.ts: the same account or the same name is one person). It is written where the company
//     has no value yet, so an existing company gets it at its engine's next start, and a threshold the CFO signed (or
//     switched off, with the passkey and, above the CFO's threshold for it, a second person) stays.
//     Since 10 Dec 2026 (X-PLAN-062) the out-of-band call-back is on too (payee.callback_verify,
//     src/policy/callbackVerify.ts): a new or changed payee account is paid nothing until a person has called the
//     supplier back on a contact from before the change and recorded it with their passkey. Written the same way: an
//     existing company gets it at its engine's next start, and a value the company already has (the CFO's "off",
//     signed with the passkey as a loosening) stays.
//     Since 10 Dec 2026 (X-PLAN-029) the post-quantum leg is required too (approval.pq_required "on",
//     src/policy/pqPolicyRule.ts): every passkey approval also needs its bound ML-DSA leg's signature over the same
//     terms, in force from the company's first leg (src/passkey/pqLegGuard.ts pqRequired), so a company with no
//     post-quantum key at all approves with its passkeys as before. Written the same way: an existing company gets it
//     at its engine's next start (in force at once where it already bound a leg), and the CFO's signed "off", the
//     recorded exception, stays. Unlike the others it is written over an unsigned row: only a value the CFO signed
//     (signedPolicyValue) keeps it from being written, so an "off" planted in the database keeps nothing off.
//     Since 25 Dec 2026 a payment above EUR 10,000.00 needs the post-quantum leg even where the CFO later switches the
//     requirement above off (approval.pq_large_eur, src/policy/pqLarge.ts), in force from the first leg as well. It is
//     not written for a company whose CFO had already signed the requirement off: that decision stands.
//   The hands-on demo (/try): the visitor watches an agent pay a sample invoice alone and pays one with their passkey at
//     once; its test company sets those rules off, four eyes off (one visitor, one passkey), the cancel window to none,
//     the call-back off (a visitor has no supplier to call), labelled as the demo's own values. The post-quantum leg is
//     required as in a real company since 21 Dec 2026: from the test company's first leg on, so a device that cannot make
//     one still signs with its passkey (its engine marks the ledger a demo's by the tenant id alone,
//     src/passkey/pqLegGuard.ts markDemoLedger, which changes what a first passkey alone turns on, not this).
//
// Which of these a company gets is decided in one place, where its engine is made (cloud/src/engine/hostWorker.ts and
// cloud/src/engine/node.ts): a /try visitor's test company (its exact id, t_try_ and 16 hex digits) the demo's, every
// other company Purser Cloud's.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { COOLDOWN_KEY } from "./cooldownRule.js";
import { CALLBACK_KEY, DEMO_CALLBACK_DEFAULT, REAL_COMPANY_CALLBACK_DEFAULT } from "./fraudDefenseRule.js";
import { DEMO_PQ_REQUIRED_DEFAULT, PQ_LARGE_KEY, PQ_REQUIRED_KEY, REAL_COMPANY_PQ_LARGE_DEFAULT, REAL_COMPANY_PQ_REQUIRED_DEFAULT } from "./pqPolicyRule.js";
import { signedPolicyValue } from "./signedPolicyValue.js";
import { SANCTIONS_STALE_HOLD_KEY } from "../compliance/sanctions/rule.js";
/** src/policy/fourEyes.ts FOUR_EYES_KEY (not imported: that module reads the policy, and this one is read by the seed). */
const FOUR_EYES_KEY = "approval.four_eyes_eur";

export const SYSTEM_DEFAULT_EVENT = "policy.system_default";

export interface CompanyDefaults { label: string; values: Record<string, string> }

/** Four eyes for a business account (A2, 5 Dec 2026): above this a payment needs two different people's passkeys. */
export const FOUR_EYES_DEFAULT_EUR = "10000.00";

/** Purser Cloud's defaults for a real company. */
export const CLOUD_COMPANY_DEFAULTS: CompanyDefaults = {
  label: "Purser Cloud's secure default for a company (security review, 30 Nov; four eyes, 5 Dec; call-back and post-quantum leg, 10 Dec; the leg on large payments, 25 Dec), not signed by the CFO",
  values: { [COOLDOWN_KEY]: "10", [FOUR_EYES_KEY]: FOUR_EYES_DEFAULT_EUR, [CALLBACK_KEY]: REAL_COMPANY_CALLBACK_DEFAULT, [PQ_REQUIRED_KEY]: REAL_COMPANY_PQ_REQUIRED_DEFAULT, [PQ_LARGE_KEY]: REAL_COMPANY_PQ_LARGE_DEFAULT },
};

/** The hands-on demo's own values for a /try test company: labelled as the demo's, never a real company's. */
export const TRY_DEMO_DEFAULTS: CompanyDefaults = {
  label: "the hands-on demo's own value for a /try test company (test money only), not a real company's default",
  values: { [COOLDOWN_KEY]: "0", [FOUR_EYES_KEY]: "", "approval.anomaly_first_eur": "", "approval.anomaly_new_payee_eur": "", "ap.alone_hour_count": "50", "ap.alone_day_eur": "100000.00", "ap.alone_hour_eur": "100000.00", [CALLBACK_KEY]: DEMO_CALLBACK_DEFAULT, [PQ_REQUIRED_KEY]: DEMO_PQ_REQUIRED_DEFAULT },
};

/**
 * The trial's own values (21 Dec 2026, cloud/src/try/pilotFiveCompany.ts): a signed-in visitor's sandbox company, test
 * money only. The demo's values (no cancel window, one approver), except that Face ID and a post-quantum key are
 * required as in a real company (the owner: "Face ID combined with PQC was the thing"): approval.pq_required on, in force
 * from the company's first post-quantum leg, so a passkey without PRF approves alone until then, labelled classical.
 */
export const TRIAL_DEFAULTS: CompanyDefaults = {
  label: "the trial's own value for a signed-in visitor's sandbox company (test money only): the demo's, with the post-quantum key required as in a real company",
  values: { ...TRY_DEMO_DEFAULTS.values, [PQ_REQUIRED_KEY]: REAL_COMPANY_PQ_REQUIRED_DEFAULT },
};

/**
 * The demo's values without the post-quantum requirement: a test's own company keeps the ledger's own rule for it (on
 * from its first passkey, src/passkey/pqLegGuard.ts markNewCompanyHybrid), as before X-PLAN-029, so the tests of the
 * hybrid approval run against a company that requires it.
 */
export function withoutPqRequirement(values: Record<string, string>): Record<string, string> {
  const { [PQ_REQUIRED_KEY]: _dropped, ...rest } = values;
  return rest;
}

/**
 * A test run's own values (30 Nov): the Worker var ENGINE_TEST_DEFAULTS=on, set only by tests that run the real Worker
 * (test/cloud-engine-workerd.test.ts, test/cloud-edge-workerd.test.ts) so a payment is paid once approved; no
 * deployment sets it (test/company-defaults-guard.test.ts reads every wrangler file).
 */
export const TEST_RUN_DEFAULTS: CompanyDefaults = {
  label: "a test run's own values (ENGINE_TEST_DEFAULTS=on; never set by a deployment), not Purser Cloud's defaults",
  // 21 Dec 2026: a run of the real Worker has no sanctions list unless the test uploads the committed one, which is stale
  // a week after it was built; a stale or missing list then only warns in a test run (sanctions.stale_hold "off"), so a
  // payment approved there is paid. Purser Cloud's own defaults keep "above_limit" (src/compliance/sanctions/rule.ts).
  values: { ...withoutPqRequirement(TRY_DEMO_DEFAULTS.values), [SANCTIONS_STALE_HOLD_KEY]: "off" },
};
/** A /try visitor's test company: its id starts with this (cloud/src/try/start.ts TRY_PREFIX), on test money only. */
export const DEMO_TENANT_PREFIX = "t_try_";
/**
 * The exact id /try gives a visitor's test company (cloud/src/try/start.ts TRY_ID: the prefix and 8 random bytes in
 * hex; test/callback-default.test.ts holds the two to each other). Not imported from there: this module is the engine's.
 */
export const DEMO_TENANT_ID = /^t_try_[0-9a-f]{16}$/;

/**
 * Whether a company is the public demo's: a /try visitor's test company, by its exact id. Every other company is a real
 * company and starts with Purser Cloud's secure defaults (fail closed: an id that only looks like a demo's is real).
 */
export const isDemoCompany = (tenantId: string): boolean => DEMO_TENANT_ID.test(tenantId);

/**
 * The policy a company's engine starts it with, decided here and only here (cloud/src/engine/hostWorker.ts and
 * cloud/src/engine/node.ts both ask): a /try visitor's test company the hands-on demo's own values; every other company
 * `real`, Purser Cloud's secure defaults unless the caller hands in a test's own (ENGINE_TEST_DEFAULTS, a test's set).
 */
export function companyDefaultsFor(tenantId: string, real: CompanyDefaults = CLOUD_COMPANY_DEFAULTS): CompanyDefaults {
  return isDemoCompany(tenantId) ? TRY_DEMO_DEFAULTS : real;
}

/**
 * Whether the post-quantum requirement's "on" default is to be (re)written (X-PLAN-029): unless the CFO's verified signed
 * change set a value (signedPolicyValue), whatever the settings row says. A row written straight into the database (an
 * unsigned "off") never keeps it off; once the row says "on" beside the default's own audit row, nothing is written again.
 */
function pqDefaultDue(db: DB): boolean {
  if (signedPolicyValue(db, PQ_REQUIRED_KEY) !== null) return false;
  const row = (db.prepare("SELECT value FROM settings WHERE key = ?").get(PQ_REQUIRED_KEY) as { value: string } | undefined)?.value;
  const recorded = (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").all(SYSTEM_DEFAULT_EVENT, PQ_REQUIRED_KEY) as { payload_json: string }[])
    .some((r) => { try { return (JSON.parse(r.payload_json) as { value?: unknown }).value === "on"; } catch { return false; } });
  return !(row === "on" && recorded);
}

/**
 * Writes each value the company has none of yet, labelled; answers the keys written. The post-quantum requirement's
 * "on" (a real company's) is the exception: written unless the CFO signed a value, over an unsigned row (pqDefaultDue).
 */
export function applyCompanyDefaults(db: DB, d: CompanyDefaults, now = new Date()): string[] {
  return db.transaction((): string[] => {
    const written: string[] = [];
    for (const [key, value] of Object.entries(d.values)) {
      if (key === PQ_REQUIRED_KEY && value === "on") {
        if (!pqDefaultDue(db)) continue;
        db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, value, now.toISOString());
        audit(db, "system", SYSTEM_DEFAULT_EVENT, key, { key, value, label: d.label }, now);
        written.push(key);
        continue;
      }
      if (db.prepare("SELECT 1 FROM settings WHERE key = ?").get(key)) continue;
      if (key === PQ_LARGE_KEY && signedPolicyValue(db, PQ_REQUIRED_KEY) === "off") continue;
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(key, value, now.toISOString());
      audit(db, "system", SYSTEM_DEFAULT_EVENT, key, { key, value, label: d.label }, now);
      written.push(key);
    }
    return written;
  }).immediate();
}
