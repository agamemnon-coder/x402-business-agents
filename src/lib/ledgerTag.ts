// The company a row of the audit log belongs to, as a hashed field of the row (P14-002). In Purser Cloud the host says
// whose ledger it is (src/audit/ledgerTenant.ts) before the engine writes; from then on each new row's payload carries
// `ledger_tenant`, so the row's own hash covers it. A row, or a run of rows, taken from another company's log and
// chained in again names the company it came from, and the chain's check (src/audit/log.ts) refuses it.
//
//   the value   128 bits of SHA-256 over the tenant id: it says "the same company" to whoever holds the id and nothing
//               to whoever reads an exported row.
//   in the      so every check made before (the cloud's, a dossier's, an auditor's own by hand) hashes the row as it
//   payload     always did; rows written before carry none and verify as before.
//   a missing   is not a fault, also after rows that carry one: an older version of the Worker, put back in an
//   tag         emergency, writes none, and that must not stop a company's payments. What gives a row away is another
//               company's tag.
//
// Whoever can rewrite the whole log can rewrite the tag with it: that is what the signed checkpoints are for
// (src/audit/checkpoint.ts). A runner's ledger holds one company and names none, unless its host says so.
//
// This file reads the tag and needs no crypto (the cloud's front Worker loads it); src/audit/ledgerTenant.ts makes it.

export const LEDGER_TENANT = "ledger_tenant";
const TAG = /^[0-9a-f]{32}$/;

/** The text a company's tag is the first 32 hex characters of the SHA-256 of. */
export const tagText = (tenantId: string): string => `purser/ledger-tenant/v1\n${tenantId}`;

/** The company a stored row names, or null (written before, or on a ledger that names none). Anything odd counts as another's. */
export function rowTag(payloadJson: string): string | null {
  // Not parsed when it cannot hold the field; a key can also be spelled with \u escapes, which hash the same.
  if (!payloadJson.includes(`"${LEDGER_TENANT}"`) && !payloadJson.includes("\\u")) return null;
  const p = JSON.parse(payloadJson) as unknown;
  if (!p || typeof p !== "object" || Array.isArray(p) || !Object.hasOwn(p, LEDGER_TENANT)) return null;
  const tag = (p as Record<string, unknown>)[LEDGER_TENANT];
  return typeof tag === "string" && TAG.test(tag) ? tag : "not a company";
}

/**
 * The first row that names another company than `own`, or, with none given, than the rows before it; null when all agree.
 */
export function foreignRow<T extends { seq: number; payload_json: string }>(rows: readonly T[], own: string | null = null): { seq: number; reason: string } | null {
  let named = own;
  for (const r of rows) {
    const tag = rowTag(r.payload_json);
    if (tag === null) continue;
    if (named !== null && tag !== named) return { seq: r.seq, reason: own !== null ? "the row names another company" : "the row names another company than the rows before it" };
    named = tag;
  }
  return null;
}
