// How long a loosening by one person waits (src/policy/loosenWait.ts, cloud/src/looseningWait.ts), alone in its file so
// the Worker reads it without the ledger's code.
export const LOOSEN_WAIT_MS = 24 * 60 * 60 * 1000;
/** How long after its start it may still be carried out; then it is asked for again. */
export const LOOSEN_LATE_MS = 24 * 60 * 60 * 1000;
