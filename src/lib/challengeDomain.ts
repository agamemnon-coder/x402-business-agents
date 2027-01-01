// Domain separation of what a passkey signs (security review, 30 November, finding 1). Sign-in and approval use the
// same passkey, and before this both signed 32 bytes the other side chose: a sign-in signed the relay's random
// challenge as is, an approval the raw terms hash. A modified relay could then hand a pending terms hash to the phone
// as a "sign-in" challenge and get a valid approval back. Now each ceremony signs a SHA-256 under its own tag:
//
//   approval (and every other decision over a hash: a rejection, a batch line taken out, an endorsement)
//     challenge = SHA-256("purser/approve/v1" ‖ the 32 bytes of the hash)
//   sign-in (the relay's session, Purser Cloud's sign-in, step-up and enrolment proof)
//     challenge = SHA-256("purser/signin/v1" ‖ the server's nonce bytes), derived by the page itself
//
// so a sign-in assertion never verifies as an approval and an approval never as a sign-in, whatever the server sent.
// The one exception is an owners_execute approval, whose challenge is the account's on-chain Execute digest as the
// contract's WebAuthn verifier demands (an EIP-712 digest, domain-separated by its own construction).
//
// Approvals signed before the switch (scheme "v0": the raw hash) stay verifiable where the record says when they were
// signed and that moment is before CHALLENGE_V1_SINCE; a new approval is v1 only, and a v0 signature dated after the
// switch is refused. Isomorphic: WebCrypto only, so the relay Worker, Purser Cloud and the runner share it (the phone
// page and the browser verifiers carry the same few lines inline, and test/challenge-domain.test.ts holds them equal).

/** The tag of an approval's challenge. */
export const APPROVE_TAG = "purser/approve/v1";
/** The tag of a sign-in's challenge. */
export const SIGNIN_TAG = "purser/signin/v1";
/** The scheme a new record names (challenge_scheme). */
export const CHALLENGE_SCHEME = "v1" as const;
/** From this moment an approval must be v1: a raw-hash (v0) signature dated at or after it is refused. */
export const CHALLENGE_V1_SINCE = "2026-12-01T00:00:00.000Z";

/** Whether a signature recorded at `at` may still be v0 (signed before the switch). No date: no. */
export function legacyChallengeAllowed(at: string | null | undefined): boolean {
  if (typeof at !== "string") return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && t < Date.parse(CHALLENGE_V1_SINCE);
}

const HEX64 = /^[0-9a-f]{64}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;

export function hexBytes(hex: string): Uint8Array {
  if (!HEX64.test(hex)) throw new Error("a hash is 64 lowercase hex characters");
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function b64uBytes(s: string): Uint8Array {
  if (!B64URL.test(s) || s.length % 4 === 1) throw new Error("not base64url");
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function toB64u(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The bytes a tagged challenge hashes: the tag's UTF-8 bytes, then the payload's bytes. */
export function taggedBytes(tag: string, payload: Uint8Array): Uint8Array {
  const t = new TextEncoder().encode(tag);
  const out = new Uint8Array(t.length + payload.length);
  out.set(t, 0);
  out.set(payload, t.length);
  return out;
}

async function sha256(b: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(b)));
}

/** v1: what a passkey signs to approve (or reject, or take a line out of) the decision over `hashHex`. */
export async function approvalChallengeOf(hashHex: string): Promise<string> {
  return toB64u(await sha256(taggedBytes(APPROVE_TAG, hexBytes(hashHex))));
}

/** The tag of an owner's sign-off of the access review (22 Dec 2026, cloud/src/accessReviewSign.ts). */
export const ACCESS_REVIEW_TAG = "purser/access-review/v1";

/**
 * What a passkey signs to sign the access review off: SHA-256(tag ‖ SHA-256 of the statement), the statement naming the
 * company, the owner, the list's fingerprint, the time and a one-time nonce. Its own tag: it never verifies as an
 * approval (APPROVE_TAG) or a sign-in or step-up (SIGNIN_TAG), and neither of those as this. The page derives it itself.
 */
export async function accessReviewChallengeOf(statement: string): Promise<string> {
  return toB64u(await sha256(taggedBytes(ACCESS_REVIEW_TAG, await sha256(new TextEncoder().encode(statement)))));
}

/** The tag of a second person's confirmation of what one person loosened (24 Dec 2026, cloud/src/looseningWait.ts). */
export const SECOND_PERSON_TAG = "purser/second-person/v1";

/**
 * What a second owner or CFO's passkey signs to let a loosening start without its waiting time: SHA-256(tag ‖ SHA-256 of
 * the statement), the statement naming the company, the waiting change and the hash of exactly what it changes. Its own
 * tag, as the access review's: it is never an approval, a sign-in or a sign-off, and none of those is this.
 */
export async function secondPersonChallengeOf(statement: string): Promise<string> {
  return toB64u(await sha256(taggedBytes(SECOND_PERSON_TAG, await sha256(new TextEncoder().encode(statement)))));
}

/** The tag of a CFO who says no to their own removal or to an approval key somebody else got (26 Dec 2026, cloud/src/cfoStop.ts). */
export const CFO_STOP_TAG = "purser/cfo-stop/v1";
/** What a CFO's passkey signs to stop that, for the server's one-time nonce (base64url). It opens no session and approves nothing. */
export async function cfoStopChallengeOf(nonceB64u: string): Promise<string> {
  return toB64u(await sha256(taggedBytes(CFO_STOP_TAG, b64uBytes(nonceB64u))));
}

/** The tag of a person who says that it is really them in a call, or that it is not (1 Jan 2027, cloud/src/askKey.ts). */
export const ITS_ME_TAG = "purser/its-me/v1";
/**
 * What a passkey signs to answer "are you in this call now?": SHA-256(tag ‖ SHA-256 of the statement), the statement naming the company,
 * the question, who asks, who is asked, until when, the answer and the two digits that were typed. Its own tag: "I am here" is never
 * an approval, a sign-in or anything else a passkey signs here, and none of those is this. The page derives it itself.
 */
export async function itsMeChallengeOf(statement: string): Promise<string> {
  return toB64u(await sha256(taggedBytes(ITS_ME_TAG, await sha256(new TextEncoder().encode(statement)))));
}

/** What a passkey signs to sign in, for the server's one-time nonce (base64url): the page derives it itself. */
export async function signInChallengeOf(nonceB64u: string): Promise<string> {
  return toB64u(await sha256(taggedBytes(SIGNIN_TAG, b64uBytes(nonceB64u))));
}
