// How a person approves here: only with a passkey (security review H1; since 22 December also before one is enrolled).

import type { DB } from "../db/open.js";
import { activePasskey } from "../passkey/ledger.js";

export function approvalHint(db: DB, id = "<id>", prefix = "<first 8 hex>"): string {
  return activePasskey(db)
    ? `approve or reject ${id} on the phone with Face ID (the approval page on the relay, npm run relay)`
    : `no passkey is enrolled, and only a passkey approves: npm run relay -- --local --enrol, then npm run passkey (to reject: npm run approve -- ${id} ${prefix} --reject)`;
}
