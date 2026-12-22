// device:inode of a ledger file: every path to it (another spelling, a symbolic link, a hard link) gives the same id,
// and a copy of it another. Used for the runner's lock (src/ops/runnerLock.ts) and the payout lock (src/db/open.ts).
import { statSync } from "node:fs";

// bigint: a Windows file id is 64 bits, and as a number two files made one after the other can round to the same id.
export const fileId = (path: string) => { const st = statSync(path, { bigint: true }); return `${st.dev}:${st.ino}`; };

/**
 * Throws when the ledger file has a second name (a hard link). SQLite keeps what is not yet in the file in a write-ahead
 * file beside the name it was opened by: two names mean two of those, and a hold or a payout row written through one is
 * not seen through the other, or is lost. A symbolic link is fine (SQLite follows it to the one name).
 */
export function oneNameOnly(path: string): void {
  const names = statSync(path, { bigint: true, throwIfNoEntry: false })?.nlink ?? 0n;
  if (names > 1n) throw new Error(`the ledger file ${path} has ${names} names (hard links): each would keep a write-ahead file of its own, and a payment written through one could be lost through the other. Keep one and remove the other name (find <folder> -samefile <this file> lists them), or make a real copy; nothing was opened`);
}
