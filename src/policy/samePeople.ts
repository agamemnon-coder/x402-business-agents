// Four eyes by account (money path): who signed, for "two different people". Where the ledger records the account a
// passkey belongs to (Purser Cloud's engine_passkey_people: the signed-in user's id, stronger than any label), two
// signers are one person when their accounts are the same, whatever their keys are labelled. Where either side has no
// account (a runner, an older key, a name on an approval row), they are one person when their names are the same as
// four eyes reads a name (src/lib/personName.ts samePerson), as before. Two accounts with the same name are two people.
// The same rule as src/passkey/pqLegRecovery.ts sameWho.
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

/** Whether two signers are one person: the same account where both have one; otherwise the same name. */
export function sameSigner(a: Signer, b: Signer): boolean {
  if (a.account !== null && b.account !== null) return a.account === b.account;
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
