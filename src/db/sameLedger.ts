// Which ledger a database handle belongs to. Two handles on one file are one ledger; every other handle (in memory, or
// one company's Durable Object) is its own. What is kept per ledger in this process, such as the payout lock
// (src/policy/payoutLock.ts), is kept under this key.

const files = new Map<string, object>();
const known = new WeakMap<object, object>();

/** Said once by whoever opens a ledger file (src/db/open.ts), with the file's real path. */
export function handleOfFile(db: object, realPath: string): void {
  let key = files.get(realPath);
  if (!key) files.set(realPath, (key = {}));
  known.set(db, key);
}

/** The ledger's key: the same object for every handle on one file, else the handle itself. */
export const ledgerKey = (db: object): object => known.get(db) ?? db;
