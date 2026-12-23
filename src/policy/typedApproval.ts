// A typed hash prefix approves nothing (22 December; the first invariant in CLAUDE.md: above its limit a payment needs
// the CFO's passkey over the exact terms). Until then the runner took one while no passkey was enrolled, whatever the
// amount, and deleting every passkey row brought that back. Now decide() (./approvals.ts) and the execution guard
// (./signedApproval.ts) both refuse it, whether a passkey is enrolled, revoked, deleted or never was. A typed prefix
// still rejects, closes and cancels: none of those moves money.
//
// The one exception is not a setting: a test, an eval or a drill whose rail is a stand-in may permit it for one ledger
// handle that lives in this process's memory and is gone with it. A ledger on disk (any runner's) and a Durable Object's
// are refused the permission, and it is asked again at every use. No environment variable, option, row or file grants it.
// test/typed-approval.test.ts holds the refusals and the list of the code under src/ that asks for it.

import type { DB } from "../db/open.js";

const permitted = new WeakSet<object>();

/** In this process's memory only: not a file, not SQLite's temporary file (""), not a Durable Object's storage. */
const inMemory = (db: DB): boolean => db.memory === true && db.name === ":memory:";

/** Lets a typed hash prefix approve on this one in-memory ledger, as long as no passkey is enrolled in it. Throws for any other. */
export function permitTypedApprovals<T extends DB>(db: T): T {
  if (!inMemory(db)) throw new Error("typed approvals are permitted only on a test's in-memory ledger, never on one on disk: approve with a passkey (npm run passkey)");
  permitted.add(db);
  return db;
}

/** Why a typed hash prefix approves nothing on this ledger, or null where a test permitted it. */
export function typedApprovalRefusal(db: DB): string | null {
  return permitted.has(db) && inMemory(db) ? null : "only a passkey approves (Face ID): a typed hash prefix can only reject. Enrol one with npm run relay -- --enrol (add --local on a laptop) and confirm it with npm run passkey";
}

/** What a command that cannot approve says instead. No quotes or shell in it: it is printed, and shown on the local page. */
export const PASSKEY_ONLY = "Only a passkey approves (Face ID): on the approval page of the runner (npm run relay). None enrolled yet: npm run relay -- --local --enrol on a laptop, or npm run relay -- --enrol for the phone, then npm run passkey to confirm it.";
