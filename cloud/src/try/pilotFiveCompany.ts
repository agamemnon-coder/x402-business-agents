// The pilot in 5 minutes (21 Dec 2026; ./pilotFive.ts): what a pilot company is, read where its engine opens
// (../engine/node.ts, ../engine/hostWorker.ts), where its Claude reads are counted (../engine/tryClaude.ts) and where the
// gate lets its session upload (./gate.ts). Kept small: no engine code, no page.
//
// A pilot company is a try company (t_try_<16 hex>, try_companies) with a pilot_five row: its visitor signed in, typed a
// company name and chose, once, the most Purser's agents may pay alone. It holds at most PILOT_FIVE_DOCUMENTS documents
// of its own (counted at the upload, company_modes.invoice_quota; the engine holds room for a test copy of each), PDFs only; Claude reads at most PILOT_FIVE_READS of them (then
// Purser's parser and checks read on: ../pilotReads.ts); it lives PILOT_FIVE_DAYS, then the sweep erases it (./sweep.ts).
import type { Sql } from "../store.js";
// Types only from the engine's policy (the Worker's start must not load engine code: test/cloud-engine-bundle.test.ts);
// the engines hand in the trial's defaults (src/policy/companyDefaults.ts TRIAL_DEFAULTS).
import type { CompanyDefaults } from "../../../src/policy/companyDefaults.js";

export const PILOT_FIVE_DAYS = 7;
export const PILOT_FIVE_DOCUMENTS = 10;
export const PILOT_FIVE_READS = 10;
/** The limit the visitor picks, in EUR cents: EUR 50 to EUR 5,000 (the pilot sandbox's most for one payment), EUR 500 by default. */
export const PILOT_FIVE_LIMIT = { min_cents: 5_000, max_cents: 500_000, default_cents: 50_000, step_cents: 5_000 } as const;
/** What a document read by the parser after the pilot's reads were used says, word for word. */
export const PILOT_FIVE_READS_USED = `the pilot's ${PILOT_FIVE_READS} reads by Claude are used: read by Purser's parser and checks only`;

export interface PilotFiveRow { tenant_id: string; company: string; limit_cents: number; created_at: string; expires_at: string }

/** The company's pilot row, or null for any other company (and for a table that does not exist yet). */
export async function pilotFiveOf(sql: Sql, tenantId: string): Promise<PilotFiveRow | null> {
  if (!/^t_try_[0-9a-f]{16}$/.test(tenantId)) return null;
  try {
    return (await sql.first<PilotFiveRow>("SELECT tenant_id, company, limit_cents, created_at, expires_at FROM pilot_five WHERE tenant_id = ?", [tenantId])) ?? null;
  } catch (e) {
    if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return null;
    throw e;
  }
}

export const isPilotFive = async (sql: Sql, tenantId: string): Promise<boolean> => (await pilotFiveOf(sql, tenantId)) !== null;

/** EUR cents as the engine writes an amount: 50000 is "500.00". */
export const centsToAmount = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

/**
 * The engine's options for a pilot company, laid over a try company's: its document cap, no seeded history (the
 * visitor's own invoices only), and the visitor's limit to pay alone, written once by the engine's seed and labelled as
 * a test company's default the CFO did not sign (src/policy/aloneLimit.ts). Raising it later is a policy change the
 * CFO signs with the passkey, as in every company. Any other company: nothing. A row that cannot be read throws, and no
 * engine opens.
 */
export async function pilotFiveEngineOptions(sql: Sql, tenantId: string, trialDefaults: CompanyDefaults): Promise<{ maxDocuments: number; seedPaid: false; aloneLimit: { currency: "EUR"; amount: string; trial: true }; companyDefaults: CompanyDefaults; demoCompany: false } | Record<string, never>> {
  // A row that cannot be read fails the engine's open (money-path review, M1): never the demo's limit in its place.
  const row = await pilotFiveOf(sql, tenantId);
  // Not the public demo's ledger: its first passkey turns "require Face ID and a post-quantum key" on, as a real
  // company's does (src/passkey/pqLegGuard.ts markNewCompanyHybrid), in force from its first post-quantum leg.
  return row ? { maxDocuments: PILOT_FIVE_DOCUMENTS * 2, seedPaid: false, aloneLimit: { currency: "EUR", amount: centsToAmount(row.limit_cents), trial: true }, companyDefaults: trialDefaults, demoCompany: false } : {};
}
