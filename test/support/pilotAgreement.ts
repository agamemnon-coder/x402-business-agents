// A signed agreement on record for a test company (docs/pilot/agreement-gate.md, cloud/src/pilotAgreement.ts): made-up
// words, written by the function the platform's route uses. Since 22 Dec 2026 no company's own invoice goes in without one.
import { recordAgreement } from "../../cloud/src/pilotAgreement.js";
import type { Sql } from "../../cloud/src/store.js";

export async function recordTestAgreement(sql: Sql, tenantId: string, now: Date): Promise<void> {
  await recordAgreement(sql, tenantId, { version: "1.0", signed_on: now.toISOString().slice(0, 10), signatory_name: "Test Signatory", signatory_role: "Director", confirmed: true }, "platform:test", now);
}
