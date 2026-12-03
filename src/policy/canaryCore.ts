// The canary tripwire's pure part (src/policy/canary.ts has the ledger's): whether a text or any value names one of the
// canary accounts (src/config/canaries.ts), in any spacing or case. No database, no Node module: code's own checks of an
// invoice (src/ap/checkerCore.ts codeFindings) ask it too, wherever they run.

import { CANARY_ACCOUNTS, type CanaryAccount } from "../config/canaries.js";

export interface CanaryHit {
  /** The canary's id (src/config/canaries.ts). */
  id: string;
  rail: CanaryAccount["rail"];
  /** The account's last four characters: all of it the record ever names. */
  last4: string;
}

/** The finding code of a document held for a canary (src/ap/checkerCore.ts codeFindings, src/ap/inbox.ts). */
export const CANARY_FINDING = "canary_account";

/** Letters and digits only, upper case: "DE10 0000 …" and "de10-0000…" read the same. */
export const plainAccount = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export interface CanaryPattern { canary: CanaryAccount; needle: string; bic8: string | null; last4: string }

/** Each canary as what is looked for: its account as plain letters and digits (an EVM address without its 0x), its BIC's first eight. */
export const CANARY_PATTERNS: readonly CanaryPattern[] = CANARY_ACCOUNTS.map((c) => {
  const v = plainAccount(c.value);
  return { canary: c, needle: c.rail === "evm" ? v.replace(/^0X/, "") : v, bic8: c.bic ? plainAccount(c.bic).slice(0, 8) : null, last4: v.slice(-4) };
});

export const hitOf = (p: CanaryPattern): CanaryHit => ({ id: p.canary.id, rail: p.canary.rail, last4: p.last4 });

/** A matcher of whole strings beside the text scan (src/policy/canary.ts: the hashes the ledger keeps of an account). */
export type ExactMatch = (s: string) => CanaryHit | null;

/** The canary a piece of text names, in any spacing or case (or, with `exact`, as a whole value); null when none. */
export function canaryInText(text: string, exact?: ExactMatch): CanaryHit | null {
  if (!text) return null;
  const s = plainAccount(text);
  for (const p of CANARY_PATTERNS) if (s.includes(p.needle)) return hitOf(p);
  return exact ? exact(text) : null;
}

/**
 * The canary anything carries, or null: every string in it, at any depth (an object's keys too), and an object that
 * names an account the way a payment's terms do, by its last four characters and its bank's BIC. Reads at most 20,000
 * values, so a value built to be endless cannot hold the check up; past that it stops looking (the other checks stand).
 */
export function canaryIn(value: unknown, exact?: ExactMatch): CanaryHit | null {
  let budget = 20_000;
  const seen = new Set<object>();
  const walk = (v: unknown): CanaryHit | null => {
    if (--budget < 0) return null;
    if (typeof v === "string") return canaryInText(v, exact);
    if (typeof v === "number" || typeof v === "bigint") return canaryInText(String(v));
    if (!v || typeof v !== "object" || seen.has(v)) return null;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) { const h = walk(x); if (h) return h; }
      return null;
    }
    const o = v as Record<string, unknown>;
    const bicOf = (x: unknown) => (typeof x === "string" ? plainAccount(x).slice(0, 8) : null);
    const bic = bicOf(o.bic) ?? bicOf(o.swiftCode);
    const last4 = typeof o.iban_last4 === "string" ? plainAccount(o.iban_last4) : null;
    if (bic && last4) for (const p of CANARY_PATTERNS) if (p.bic8 === bic && p.last4 === last4) return hitOf(p);
    for (const [k, x] of Object.entries(o)) {
      const h = canaryInText(k) ?? walk(x);
      if (h) return h;
    }
    return null;
  };
  return walk(value);
}
