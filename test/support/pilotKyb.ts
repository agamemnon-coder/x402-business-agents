// A completed business identity check for a test pilot company (docs/pilot/kyb.md, cloud/src/pilotKyb.ts): made-up
// company and signatory, screened "clear" against this repository's committed sanctions list record (no names are
// screened here: a test's own record of a check, never the network). Since 21 Dec 2026 no company becomes a pilot
// without one.
import { readFileSync } from "node:fs";
import { KYB_SCREENING_SCHEMA, kybNamesSha256 } from "../../src/compliance/kyb.js";
import { checkKyb, recordKyb, type KybBody } from "../../cloud/src/pilotKyb.js";
import type { Sql } from "../../cloud/src/store.js";

const RECORD = JSON.parse(readFileSync(new URL("../../docs/evidence/sanctions/record.json", import.meta.url), "utf8")) as { dataset_sha256: string; version: string; built_at: string };

/** A KYB body for `company`, screened at `now`; `over` changes any field (a refusal's test). */
export function testKyb(company: string, now: Date, over: Partial<KybBody> = {}, listUpdatedAt = RECORD.built_at): KybBody {
  const signatory = over.signatory_name ?? "Test Signatory";
  const name = over.company_name ?? company;
  return {
    company_name: name, registration_number: "12345678", country: "NL", signatory_name: signatory, signatory_email: "signatory@pilot.example",
    company_domain: "pilot.example", confirmed: true,
    screening: { schema: KYB_SCREENING_SCHEMA, names_sha256: kybNamesSha256(name, signatory), list_version: RECORD.version, list_sha256: RECORD.dataset_sha256, list_updated_at: listUpdatedAt, screened_at: now.toISOString(), threshold: 0.88, result: "clear", hits: [] },
    ...over,
  };
}

/**
 * Records a completed check for `tenantId` straight in the platform's table, as the admin route does, against the
 * committed list as if it had been updated at `now` (so a test's clock never makes it stale).
 */
export async function recordTestKyb(sql: Sql, tenantId: string, now: Date): Promise<void> {
  const list = { ...RECORD, built_at: now.toISOString() };
  await recordKyb(sql, tenantId, checkKyb(testKyb(`${tenantId} test company`, now, {}, list.built_at), "platform:test", now, list));
}

export { RECORD as TEST_SANCTIONS_RECORD };
