// Four eyes by account and by name (money path): who signed, for "two different people". Two signers are one person on
// EITHER signal: the same account (Purser Cloud's engine_passkey_people: the signed-in user's id, so one person's keys
// are one person whatever they are labelled), OR the same name as four eyes reads a name (src/lib/personName.ts
// samePerson, the rule before accounts were recorded). Accounts only ever add merges: two accounts under one display name
// are one person here (an owner can invite a second account under their own name; it must not count as a second pair
// of eyes), so four eyes never counts more people than the name rule alone did. The same rule as
// src/passkey/pqLegRecovery.ts sameWho.
//
// Counting only ever merges: signers are grouped by "one person" transitively (if A is B and B is C, all three are one,
// even when A and C alone would be two), so the count is never more than the number of people the rule can tell apart.

import type { DB } from "../db/open.js";
import { personName, samePerson } from "../lib/personName.js";

/** One signer: the name four eyes reads, and the account its key belongs to, where the ledger records one. */
export interface Signer { name: string; account: string | null }

/** The account a passkey belongs to (engine_passkey_people), or null: no such row, or no such table (a runner). */
export function accountOf(db: DB, credentialId: string): string | null {
  try {
    const r = db.prepare("SELECT person FROM engine_passkey_people WHERE credential_id = ?").get(credentialId) as { person: unknown } | undefined;
    return typeof r?.person === "string" && r.person.length > 0 ? r.person : null;
  } catch {
    return null;
  }
}

/** The signer of a passkey: its label's name and its account. */
export const signerOf = (db: DB, credentialId: string, label: string): Signer => ({ name: personName(label), account: accountOf(db, credentialId) });

/** Whether two signers are one person: the same account (where both have one), or the same name. Either is enough. */
export function sameSigner(a: Signer, b: Signer): boolean {
  if (a.account !== null && a.account === b.account) return true;
  return samePerson(a.name, b.name);
}

/** How many different people these signers are: connected groups under sameSigner (merging, never splitting). */
export function countPeople(signers: readonly Signer[]): number {
  const parent = signers.map((_, i) => i);
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  for (let i = 0; i < signers.length; i++) {
    for (let j = i + 1; j < signers.length; j++) if (sameSigner(signers[i]!, signers[j]!)) parent[root(j)] = root(i);
  }
  return new Set(signers.map((_, i) => root(i))).size;
}
