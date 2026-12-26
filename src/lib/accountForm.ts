// How a ledger or the cloud's database writes an account's fingerprint (24 Dec 2026). Plain: the SHA-256 of the account
// (./ibanSha.ts), which anyone who holds it beside the last four digits can guess back to the IBAN in seconds. Marked: an
// HMAC-SHA-256 of that under a key of the company, "k1.<key id>.<64 hex>" (../db/accountMark.ts), which says nothing
// without the key. Nothing is imported here, so the Worker and the pure checks can use it.

/** "k1.", the eight hex characters of the key's id, a point and the HMAC. */
export const ACCOUNT_MARK = /^k1\.([0-9a-f]{8})\.[0-9a-f]{64}$/;

/** Whether a value has the shape of an account's fingerprint in either form. */
export const isAccountFingerprint = (v: string): boolean => /^[0-9a-f]{64}$/.test(v) || ACCOUNT_MARK.test(v);

/** The id of the key a mark was made with, or null for a value that is no mark. */
export const markedWith = (v: string): string | null => ACCOUNT_MARK.exec(v)?.[1] ?? null;

/** Whether two fingerprints can be compared as they stand: both plain, or both marked with one key. */
export const sameForm = (a: string, b: string): boolean => markedWith(a) === markedWith(b);
