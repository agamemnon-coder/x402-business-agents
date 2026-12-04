// Where the AP2 chain's ledger code (./ledger.ts) registers itself when it is loaded: the runner's ledger opener
// (src/db/open.ts) loads it, Purser Cloud's engine does not, so the Worker's bundle carries no signing code (as
// src/policy/identityHook.ts does for agent keys). Where nothing registered, a company that requires mandate chains has
// every payment refused (./gate.ts, fail closed), and no chain is filed. No imports: safe from any cycle.

export interface Ap2Hook {
  /** Why this payment's mandate chain does not stand (the execution guard's check), or null when it does. */
  refusal: ((db: never, proposalId: string, now: Date) => string | null) | null;
  /** A payment proposal was filed by `agent` (its origin, when an agent decided): file its chain, when the keys are held. */
  filed: ((db: never, proposalId: string, origin: { agent?: string | null; model?: string | null } | null, now: Date) => void) | null;
}

export const ap2Hook: Ap2Hook = { refusal: null, filed: null };
