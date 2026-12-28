// The shape of an account's token (src/ap/accountToken.ts makes it), for the code that only compares them.
export const ACCOUNT_TOKEN = /^t1\.[0-9a-f]{8}\.[A-Za-z0-9_-]{43}$/;
/** Whether two are of one account; null when they cannot be compared: one is no token, or another ledger's key made it. */
export function sameAccountToken(a: string | null | undefined, b: string | null | undefined): boolean | null {
  if (!a || !b || !ACCOUNT_TOKEN.test(a) || !ACCOUNT_TOKEN.test(b) || a.slice(0, 11) !== b.slice(0, 11)) return null;
  return a === b;
}
