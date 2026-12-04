// How a tenant commits to its policy for the per-payment STARK, and what the prover is handed (docs/security/stark-proofs.md).
//
//   the opening     the policy as the STARK proves against it, read from the ledger (starkPolicyOpening): the limit to pay
//                   alone in force (src/policy/aloneLimit.ts: signed by the CFO, or a labelled test default; none: nothing
//                   is within it), the latest policy version (src/policy/versions.ts), the currencies the policy keeps a
//                   reserve floor for, and the payee allowlist: ACTIVE beneficiaries clear of any cooling-off
//                   (src/policy/payeeCooling.ts: no cooling row, or its wait over, no micro-verification owed and the change
//                   behind it applied). A random 32-byte salt hides it. The opening stays private.
//   the commitment  Rescue over the tenant, the version, the limit, the currencies, the allowlist's Merkle root and the salt
//                   (stark/src/statement.rs policy_sponge), computed by the pinned WebAssembly verifier.
//   publishing it   an audit row, policy.stark_commitment {tenant, version, commitment} (recordStarkPolicyCommitment): the
//                   hash chain links it and the next signed audit checkpoint (Ed25519 + ML-DSA, src/audit/checkpoint.ts)
//                   covers it, so a verifier who trusts the checkpoint keys knows which policy a proof was made against.
//   the record      what `npm run stark:prove` reads for one executed payment (starkPaymentRecord): the canonical terms
//                   whose hash was approved, how they were approved, the opening and a terms salt. Private.
//
// None of this is on the money path: it reads the ledger and writes one audit row; no payment waits on it.

import { audit } from "../audit/log.js";
import { secureRandomHex } from "../crypto/random.js";
import type { DB } from "../db/open.js";
import { canonicalTerms, sha256Hex, type Terms } from "../lib/terms.js";
import { aloneLimitInForce } from "../policy/aloneLimit.js";
import { coolingHours, coolingState, ensurePayeeCoolingTables, type CoolingRow } from "../policy/payeeCooling.js";
import { policyValues } from "../policy/versions.js";
import { STARK_RECORD_FORMAT, type StarkCheckpoint, type StarkPolicyOpening, type StarkVerifier } from "./stark.js";

/** The audit event that publishes a policy commitment. */
export const STARK_POLICY_EVENT = "policy.stark_commitment";
/** The STARK's limits (stark/src/statement.rs MAX_CURRENCIES, TREE_DEPTH). */
export const STARK_MAX_CURRENCIES = 4;
export const STARK_MAX_PAYEES = 65_536;

/** The currencies the CFO policy keeps a reserve floor for (eur_floor, usd_floor, floor.XXX), in code order. */
export function floorCurrencies(db: DB): string[] {
  const values = policyValues(db);
  const out = new Set<string>();
  for (const [k, v] of Object.entries(values)) {
    if (!v || v.trim() === "") continue;
    const m = /^(eur|usd)_floor$/.exec(k) ?? /^floor\.([A-Z]{3})$/.exec(k);
    if (m) out.add(m[1]!.toUpperCase());
  }
  return [...out].sort();
}

/** Beneficiaries an executed payment may be proven to: ACTIVE, and clear of cooling-off at `now`. */
export function clearedPayees(db: DB, now = new Date()): string[] {
  ensurePayeeCoolingTables(db);
  const active = db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE status = 'ACTIVE' ORDER BY beneficiary_id").all() as { beneficiary_id: string }[];
  return active.map((r) => r.beneficiary_id).filter((id) => {
    const c = db.prepare("SELECT * FROM payee_cooling WHERE beneficiary_id = ?").get(id) as CoolingRow | undefined;
    if (!c) return true;
    const s = coolingState(db, c);
    if (s.microOwed) return false;
    const off = Math.max(c.hours, coolingHours(db)) === 0;
    const over = now.getTime() >= Date.parse(s.until);
    const source = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(c.source_proposal_id) as { status: string } | undefined;
    return (off || over) && source?.status === "EXECUTED";
  });
}

/** The policy opening as the ledger stands at `now`; throws when it cannot be committed (more than the STARK holds). */
export function starkPolicyOpening(db: DB, opts: { now?: Date; currencies?: string[]; salt?: string } = {}): StarkPolicyOpening {
  const version = (db.prepare("SELECT version FROM policy_versions ORDER BY version DESC LIMIT 1").get() as { version: number } | undefined)?.version;
  if (version === undefined) throw new Error("no policy version is recorded yet: nothing to commit to");
  const limit = aloneLimitInForce(db);
  const currencies = opts.currencies ?? floorCurrencies(db);
  if (currencies.length === 0 || currencies.length > STARK_MAX_CURRENCIES) throw new Error(`the policy names ${currencies.length} currencies; the STARK commits to 1 to ${STARK_MAX_CURRENCIES}`);
  const payees = clearedPayees(db, opts.now);
  if (payees.length > STARK_MAX_PAYEES) throw new Error(`${payees.length} payees: the STARK's allowlist holds at most ${STARK_MAX_PAYEES}`);
  return { version, limit: limit ? { currency: limit.currency, amount: limit.amount } : null, currencies, payees, salt: opts.salt ?? secureRandomHex(32) };
}

/** Publishes a policy commitment: computed here from the opening, recorded as an audit row (never the opening). */
export function recordStarkPolicyCommitment(db: DB, v: StarkVerifier, tenant: string, opening: StarkPolicyOpening, now = new Date()): string {
  const c = v.policyCommitment(tenant, opening);
  if (!c.ok) throw new Error(`no policy commitment: ${c.reason}`);
  audit(db, "system", STARK_POLICY_EVENT, `v${opening.version}`, { tenant, version: opening.version, commitment: c.commitment }, now);
  return c.commitment;
}

/** The payment record of one executed payment, for `npm run stark:prove`. Throws for anything that is not one. */
export function starkPaymentRecord(db: DB, proposalId: string, a: { tenant: string; checkpoint: StarkCheckpoint; opening: StarkPolicyOpening; termsSalt?: string }) {
  const p = db.prepare("SELECT status, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string; terms_json: string; terms_sha256: string } | undefined;
  if (!p) throw new Error(`${proposalId} is not a proposal`);
  if (p.status !== "EXECUTED") throw new Error(`${proposalId} is ${p.status}: only an executed payment is proven`);
  const canonical = canonicalTerms(JSON.parse(p.terms_json) as Terms);
  if (sha256Hex(canonical) !== p.terms_sha256) throw new Error(`${proposalId}: the stored terms do not hash to the approved hash`);
  const a2 = db.prepare("SELECT method, approved_sha256 FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { method: string; approved_sha256: string } | undefined;
  if (!a2 || a2.approved_sha256 !== p.terms_sha256) throw new Error(`${proposalId} has no approval of these terms`);
  if (a2.method !== "passkey" && a2.method !== "policy") throw new Error(`${proposalId} was approved by ${a2.method}: the STARK's tier bit covers the CFO's passkey or the policy`);
  return {
    format: STARK_RECORD_FORMAT, tenant: a.tenant, checkpoint: a.checkpoint, canonical, terms_sha256: p.terms_sha256,
    approval: a2.method, terms_salt: a.termsSalt ?? secureRandomHex(32), policy: a.opening,
  };
}
