// Which ledger a database handle belongs to. Two handles on one file (by another spelling of its path, a symbolic link or
// a second mount), or on one Durable Object's storage, are one ledger; every other handle (in memory) is its own. A
// file with a second name (a hard link) is never opened: sharing this key would order its payments, but each name has a
// write-ahead file of its own, so one handle would not see what the other wrote (src/db/fileId.ts oneNameOnly). What is kept per ledger in this
// process, such as the payout lock (src/policy/payoutLock.ts), is kept under this key. Nothing here imports from Node:
// the Worker carries it.

const files = new Map<string, object>();
const known = new WeakMap<object, object>();

/**
 * Said once by whoever opens a ledger file (src/db/open.ts), with the file's identity (src/db/fileId.ts: device and
 * inode). Kept for as long as the process runs: a file made later under a deleted one's inode shares its key, which
 * only makes payments wait for each other, never lets two pass at once.
 */
export function handleOfFile(db: object, id: string): void {
  let key = files.get(id);
  if (!key) files.set(id, (key = {}));
  known.set(db, key);
}

/** Said once by whoever makes a handle over a Durable Object's storage (src/db/doSql.ts): the storage is the ledger. */
export function handleOfStorage(db: object, storage: object): void {
  known.set(db, storage);
}

/** The ledger's key: the same object for every handle on one file or one storage, else the handle itself. */
export const ledgerKey = (db: object): object => known.get(db) ?? db;
