// Agent passports in Purser Cloud (12 Dec 2026; src/agentpass/passport.ts, docs/security/agent-passport.md).
//
// d1Reserver: Purser's one spend counter for a company's passports, the Reserve that checkSpend asks last. It buckets the
// day and month by Purser's own clock (never the receiver's `at`, so a receiver cannot pick a fresh day), and reserves in
// one D1 transaction through the tenant-scoped data layer (cloud/src/tenant.ts reserveAgentSpend): the nonce, the day,
// the month, all or nothing. A database that does not answer is a throw, which checkSpend refuses as counter_unavailable.

import type { Reserve } from "../../src/agentpass/passportCore.js";
import type { ReserveChain } from "../../src/agentpass/delegation.js";
import type { TenantDb } from "./tenant.js";

export function d1Reserver(db: TenantDb, clock: () => Date = () => new Date()): Reserve {
  return async (r) => {
    const now = clock();
    if (!Number.isFinite(now.getTime())) throw new Error("Purser's clock is not a time");
    const iso = now.toISOString();
    return db.reserveAgentSpend({ passport_sha256: r.passport_sha256, nonce: r.nonce, amount_cents: r.amount_cents, day: iso.slice(0, 10), month: iso.slice(0, 7), per_day_cents: r.per_day_cents, per_month_cents: r.per_month_cents, at: iso, ...(r.request_sha256 ? { request_sha256: r.request_sha256 } : {}), ...(r.payee ? { payee: r.payee } : {}), ...(r.currency ? { currency: r.currency } : {}) });
  };
}

/**
 * d1ChainReserver: the same counter for a sub-agent's spend under a delegation chain (20 Dec 2026;
 * src/agentpass/delegation.ts checkChainSpend): the nonce under the last link and the amount on EVERY link's day and month,
 * in one D1 transaction (cloud/src/tenant.ts reserveAgentChain), only while the root passport and every link are live.
 */
export function d1ChainReserver(db: TenantDb, clock: () => Date = () => new Date()): ReserveChain {
  return async (r) => {
    const now = clock();
    if (!Number.isFinite(now.getTime())) throw new Error("Purser's clock is not a time");
    const iso = now.toISOString();
    return db.reserveAgentChain({ links: r.links, nonce: r.nonce, amount_cents: r.amount_cents, day: iso.slice(0, 10), month: iso.slice(0, 7), at: iso, totals: true, ...(r.request_sha256 ? { request_sha256: r.request_sha256 } : {}), ...(r.payee ? { payee: r.payee } : {}), ...(r.currency ? { currency: r.currency } : {}) });
  };
}
