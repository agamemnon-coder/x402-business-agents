// device:inode of a ledger file: every path to it (another spelling, a symbolic link, a hard link) gives the same id,
// and a copy of it another. Used for the runner's lock (src/ops/runnerLock.ts) and the payout lock (src/db/open.ts).
import { statSync } from "node:fs";

// bigint: a Windows file id is 64 bits, and as a number two files made one after the other can round to the same id.
export const fileId = (path: string) => { const st = statSync(path, { bigint: true }); return `${st.dev}:${st.ino}`; };
