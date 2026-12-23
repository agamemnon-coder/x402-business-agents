// A signed agreement on record for a test company (docs/pilot/agreement-gate.md, cloud/src/pilotAgreement.ts): made-up
// words, the row alone: the route writes the company's event with it, and most tests count events of their own. Since 22 Dec 2026 no company's own invoice goes in without one.
import type { Sql } from "../../cloud/src/store.js";

export async function recordTestAgreement(sql: Sql, tenantId: string, now: Date): Promise<void> {
  await sql.run("INSERT OR REPLACE INTO pilot_agreement (tenant_id, version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until) VALUES (?, '1.0', ?, 'Test Signatory', 'Director', 'platform:test', ?, ?)",
    [tenantId, now.toISOString().slice(0, 10), now.toISOString(), `${now.getUTCFullYear() + 7}-12-31`]);
}
