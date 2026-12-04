// A payment's AP2 mandate chain as the ledger stores it, read with SQL only (no signing code), so the proof bundle's
// builder (src/engine/proofBundle.ts, which Purser Cloud's engine runs too) can carry it. The chain is the company's
// own: the query names the ledger's tenant id. The CFO's passkey authorizations are attached from the stored
// assertions over these exact terms, with each key as enrolment pinned it. Null when there is no chain (or no table).

import type { DB } from "../db/open.js";

/** The CFO's passkey authorizations of a proposal's exact terms, and every active approval passkey as enrolled. */
export function passkeyAuthorizations(db: DB, proposalId: string, termsSha256: string): { auths: Record<string, unknown>[]; pinned: { credential_id: string; public_key: string; rp_id: string; origin: string }[] } {
  const rows = db.prepare(`SELECT a.credential_id, a.assertion_json, a.verified_at, k.public_key, k.rp_id, k.origin FROM passkey_assertions a JOIN passkeys k ON k.credential_id = a.credential_id
    WHERE a.proposal_id = ? AND a.terms_sha256 = ? AND a.outcome = 'APPROVED' AND k.status = 'ACTIVE' ORDER BY a.verified_at`).all(proposalId, termsSha256) as { credential_id: string; assertion_json: string; verified_at: string; public_key: string; rp_id: string; origin: string }[];
  const auths = rows.map((r) => ({ type: "passkey", challenge_scheme: "v1", signed_at: r.verified_at, credential_id: r.credential_id, public_key: r.public_key, rp_id: r.rp_id, origin: r.origin, assertion: JSON.parse(r.assertion_json) as unknown }));
  const pinned = db.prepare("SELECT credential_id, public_key, rp_id, origin FROM passkeys WHERE status = 'ACTIVE'").all() as { credential_id: string; public_key: string; rp_id: string; origin: string }[];
  return { auths, pinned };
}

/** The ledger's tenant id, as src/policy/agentIdentity.ts keeps it; null when none was set. */
export function ledgerTenant(db: DB): string | null {
  try { return (db.prepare("SELECT value FROM agent_identity_settings WHERE name = 'tenant'").get() as { value: string } | undefined)?.value ?? null; } catch { return null; }
}

/** The proposal's chain with the CFO's authorizations attached, as JSON data (checked by whoever reads it); null when none. */
export function storedChain(db: DB, proposalId: string): Record<string, unknown> | null {
  const tenant = ledgerTenant(db);
  if (!tenant) return null;
  try {
    const r = db.prepare("SELECT chain_json FROM ap2_mandate_chains WHERE tenant = ? AND proposal_id = ?").get(tenant, proposalId) as { chain_json: string } | undefined;
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string } | undefined;
    if (!r || !p) return null;
    return { ...(JSON.parse(r.chain_json) as Record<string, unknown>), user_authorizations: passkeyAuthorizations(db, proposalId, p.terms_sha256).auths };
  } catch {
    return null; // no such table: this ledger never filed a chain
  }
}
