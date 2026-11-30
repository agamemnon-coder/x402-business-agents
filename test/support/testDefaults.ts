// A test company's own policy values, set explicitly and labelled (30 Nov, security review finding 2). The secure
// defaults hold a first payment to a payee above EUR 250.00 and a payment above EUR 1,000.00 to a new payee for a person,
// and cap what code pays alone across payees. A test of another rule switches these off in its own company so that its
// rule is the only one that speaks; a test of the defaults themselves does not call this.
import type { DB } from "../../src/db/open.js";

/** What this sets, in words, for a reader of the test. */
export const TEST_DEFAULTS_LABEL = "test company: first-payment, new-payee and company-wide caps off (set by the test, not the product's defaults)";

export function testCompanyDefaults(db: DB, at = new Date("2026-11-01T00:00:00Z")): void {
  const set = db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at");
  for (const [key, value] of [["approval.anomaly_first_eur", ""], ["approval.anomaly_new_payee_eur", ""], ["ap.alone_hour_eur", "999999.00"], ["ap.alone_day_eur", "999999.00"], ["ap.alone_hour_count", "50"]] as const) set.run(key, value, at.toISOString());
}

/** The same, on a ledger just opened: `withTestDefaults(openDb(":memory:"))`. */
export function withTestDefaults<D extends DB>(db: D): D {
  testCompanyDefaults(db);
  return db;
}
