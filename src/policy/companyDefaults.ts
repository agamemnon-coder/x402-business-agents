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
//   The hands-on demo (/try): the visitor watches an agent pay a sample invoice alone and pays one with their passkey at
//     once; its test company sets those rules off, four eyes off (one visitor, one passkey) and the cancel window to
//     none, labelled as the demo's own values.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { COOLDOWN_KEY } from "./cooldownRule.js";
/** src/policy/fourEyes.ts FOUR_EYES_KEY (not imported: that module reads the policy, and this one is read by the seed). */
const FOUR_EYES_KEY = "approval.four_eyes_eur";

export const SYSTEM_DEFAULT_EVENT = "policy.system_default";

export interface CompanyDefaults { label: string; values: Record<string, string> }

/** Four eyes for a business account (A2, 5 Dec 2026): above this a payment needs two different people's passkeys. */
export const FOUR_EYES_DEFAULT_EUR = "10000.00";

/** Purser Cloud's defaults for a real company. */
export const CLOUD_COMPANY_DEFAULTS: CompanyDefaults = {
  label: "Purser Cloud's secure default for a company (security review, 30 Nov; four eyes, 5 Dec), not signed by the CFO",
  values: { [COOLDOWN_KEY]: "10", [FOUR_EYES_KEY]: FOUR_EYES_DEFAULT_EUR },
};

/** The hands-on demo's own values for a /try test company: labelled as the demo's, never a real company's. */
export const TRY_DEMO_DEFAULTS: CompanyDefaults = {
  label: "the hands-on demo's own value for a /try test company (test money only), not a real company's default",
  values: { [COOLDOWN_KEY]: "0", [FOUR_EYES_KEY]: "", "approval.anomaly_first_eur": "", "approval.anomaly_new_payee_eur": "", "ap.alone_hour_count": "50", "ap.alone_day_eur": "100000.00", "ap.alone_hour_eur": "100000.00" },
};

/**
 * A test run's own values (30 Nov): the Worker var ENGINE_TEST_DEFAULTS=on, set only by tests that run the real Worker
 * (test/cloud-engine-workerd.test.ts, test/cloud-edge-workerd.test.ts) so a payment is paid once approved; no
 * deployment sets it (test/company-defaults-guard.test.ts reads every wrangler file).
 */
export const TEST_RUN_DEFAULTS: CompanyDefaults = {
  label: "a test run's own values (ENGINE_TEST_DEFAULTS=on; never set by a deployment), not Purser Cloud's defaults",
  values: { ...TRY_DEMO_DEFAULTS.values },
};
/** Writes each value the company has none of yet, labelled; answers the keys written. */
export function applyCompanyDefaults(db: DB, d: CompanyDefaults, now = new Date()): string[] {
  return db.transaction((): string[] => {
    const written: string[] = [];
    for (const [key, value] of Object.entries(d.values)) {
      if (db.prepare("SELECT 1 FROM settings WHERE key = ?").get(key)) continue;
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(key, value, now.toISOString());
      audit(db, "system", SYSTEM_DEFAULT_EVENT, key, { key, value, label: d.label }, now);
      written.push(key);
    }
    return written;
  }).immediate();
}
