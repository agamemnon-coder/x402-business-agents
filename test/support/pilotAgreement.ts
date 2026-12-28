// What the agreement gate asks, on record for a test company (docs/pilot/agreement-gate.md, cloud/src/pilotAgreement.ts):
// made-up words, the rows alone: the route writes the company's event with it, and most tests count events of their own.
// Since 22 Dec 2026 no company's own invoice goes in without one.
import { DPA_SUBPROCESSORS } from "../../src/compliance/dpaSubprocessors.js";
import type { Sql } from "../../cloud/src/store.js";

/** A made-up final text: the committed ones are drafts, which open nothing. */
export const FINAL_TEXT = [{ doc: "test/final.md", version: "1.0", sha256: "0".repeat(64), draft: false, counsel_open: 0 }];

export function testAgreementRows(tenantId: string, now: Date): { sql: string; params: string[] }[] {
  const at = now.toISOString();
  return [
    { sql: "INSERT OR REPLACE INTO pilot_agreement (tenant_id, version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until) VALUES (?, '1.0', ?, 'Test Signatory', 'Director', 'platform:test', ?, ?)",
      params: [tenantId, at.slice(0, 10), at, `${now.getUTCFullYear() + 7}-12-31`] },
    { sql: "INSERT OR REPLACE INTO pilot_agreement_texts (tenant_id, version, recorded_at, language, texts_json) VALUES (?, '1.0', ?, 'en', ?)", params: [tenantId, at, JSON.stringify(FINAL_TEXT)] },
    { sql: "INSERT OR REPLACE INTO pilot_leak_contacts (tenant_id, name, email, phone, recorded_by, recorded_at) VALUES (?, 'Test Contact', 'privacy@firm.example', '+31 20 000 0000', 'platform:test', ?)", params: [tenantId, at] },
    // Purser's own agreements with its subprocessors, once for the whole cloud: one a test took away comes back.
    { sql: `INSERT OR REPLACE INTO subprocessor_agreements (provider, counterparty, document, agreed_on, read_by, recorded_by, recorded_at) VALUES ${DPA_SUBPROCESSORS.map((id) => `('${id}', 'Test Provider', 'Test document', '2026-01-01', 'Test Reader', 'platform:test', '2026-01-01T00:00:00.000Z')`).join(", ")}`, params: [] },
  ];
}

export async function recordTestAgreement(sql: Sql, tenantId: string, now: Date): Promise<void> {
  for (const r of testAgreementRows(tenantId, now)) await sql.run(r.sql, r.params);
}
