// A stored passkey signature, checked again where code cannot wait (security review, 20 November, finding 1). The
// execution guard (src/policy/approvals.ts beginExecution) is one synchronous transaction under the write lock, and
// about twenty executors and checks call it synchronously; @simplewebauthn/server verifies with WebCrypto, which only
// answers asynchronously. So the guard re-verifies here, with node:crypto (as the receipt check in src/try/receipt.ts
// does), making the checks verifyApprovalSignature (src/passkey/webauthn.ts) makes at counter 0, as `npm run verify`
// does: a passkey assertion (webauthn.get), the challenge equal to the signed hash, the enrolled origin and not inside a
// frame (for a payment the browser confirmed through SPC, type payment.get, also its payee and total equal to the
// signed terms': src/passkey/spc.ts), the enrolled RP id, user present and user verified, and the signature over the
// authenticator data and the
// client data's SHA-256 with the enrolled public key (ES256 or RS256; or ML-DSA-44, -65 or -87, a post-quantum passkey
// as RFC 9964 puts it in COSE, checked with @noble/post-quantum by src/passkey/mlDsa.ts).
// test/stored-signature.test.ts holds the two verifiers to the same answer on the same inputs. For an ML-DSA passkey,
// which @simplewebauthn/server cannot check without WebCrypto ML-DSA, verifyApprovalSignature uses this check itself.
// Nothing runs at import: no key is parsed until a signature is checked.
// The crypto-agility switch (4 Dec; src/config/cryptoAgility.ts): a passkey whose COSE algorithm, or a signature whose
// challenge version (v1, v0), is taken off the list is refused here and in src/passkey/webauthn.ts, naming the switch.

import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import { cryptoRefusal, KNOWN_SCHEMES } from "../config/cryptoAgility.js";
import { APPROVE_TAG, legacyChallengeAllowed, SIGNIN_TAG } from "../lib/challengeDomain.js";
import { isFramed, readClientData } from "../lib/clientData.js";
import { isAkpKey, mlDsaKeyOf, mlDsaVerifies } from "./mlDsa.js";
import { checkSpcClientData, SPC_TYPE, spcTermsOf, type SpcTerms } from "./spc.js";

const HEX64 = /^[0-9a-f]{64}$/;
const B64URL = /^[A-Za-z0-9_-]*$/;
const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_BE = 0x08;
const FLAG_BS = 0x10;
const FLAG_AT = 0x40;
const FLAG_ED = 0x80;

/**
 * What the passkey signs to approve the decision over `termsSha256` (scheme v1, src/lib/challengeDomain.ts):
 * base64url of SHA-256("purser/approve/v1" ‖ the hash's 32 bytes). No sign-in challenge can be this (finding 1, 30 Nov).
 */
export function challengeFor(termsSha256: string): string {
  if (!HEX64.test(termsSha256)) throw new Error("a terms hash is 64 lowercase hex characters");
  return createHash("sha256").update(APPROVE_TAG).update(Buffer.from(termsSha256, "hex")).digest("base64url");
}

/** v0: the hash's 32 raw bytes as base64url. Approvals signed before the switch, and an owners_execute's on-chain digest. */
export function rawChallengeFor(hashHex: string): string {
  if (!HEX64.test(hashHex)) throw new Error("a terms hash is 64 lowercase hex characters");
  return Buffer.from(hashHex, "hex").toString("base64url");
}

/** What a passkey signs to sign in, for a server's one-time nonce (base64url): SHA-256("purser/signin/v1" ‖ nonce). */
export function signInChallengeFor(nonceB64u: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(nonceB64u)) throw new Error("a sign-in nonce is base64url");
  return createHash("sha256").update(SIGNIN_TAG).update(Buffer.from(nonceB64u, "base64url")).digest("base64url");
}

/**
 * Which challenge a signature over a hash may carry. Default: v1 only (every new approval). `raw`: the raw hash only
 * (an owners_execute's on-chain digest, which the contract checks as is). `signedAt`: when the record says it was
 * signed; before CHALLENGE_V1_SINCE a v0 (raw hash) signature is accepted too, as it was made then; after, never.
 */
export interface ChallengeRule {
  raw?: boolean;
  signedAt?: string | null;
  /**
   * What the browser had to show if the passkey signed through Secure Payment Confirmation (src/passkey/spc.ts): the
   * signed terms' payee and amount. Absent (no terms given) or null (terms the browser cannot show as one payment): a
   * browser-confirmed ("payment.get") signature is refused; a plain passkey one ("webauthn.get") is checked as before.
   */
  spc?: SpcTerms | null;
  /** This exact challenge and no other (4 Dec: a second-channel confirmation, under its own tag, src/policy/secondChannel.ts). */
  exact?: string;
}

/** The challenges `rule` accepts for `hashHex`, the expected one first. */
export function acceptedChallenges(hashHex: string, rule: ChallengeRule = {}): string[] {
  if (rule.exact !== undefined) return [rule.exact];
  if (rule.raw) return [rawChallengeFor(hashHex)];
  // The switch: a challenge version taken off the list is accepted nowhere; with none left, every approval is refused.
  const v1 = cryptoRefusal("challenge-version", "v1") ? [] : [challengeFor(hashHex)];
  const v0 = legacyChallengeAllowed(rule.signedAt) && !cryptoRefusal("challenge-version", "v0") ? [rawChallengeFor(hashHex)] : [];
  if (!v1.length && !v0.length) throw new Error(cryptoRefusal("challenge-version", "v1")!);
  return [...v1, ...v0];
}

/** Why a raw-hash (v0) signature is refused: made after the switch to v1, or v0 taken off the crypto-agility list. */
export function v0Refusal(rule: ChallengeRule = {}): string {
  return (legacyChallengeAllowed(rule.signedAt) ? cryptoRefusal("challenge-version", "v0") : null) ?? V0_AFTER_SWITCH;
}

/**
 * Why a passkey (its COSE public key, base64url) may not sign: its algorithm is one this code knows and it is off the
 * crypto-agility list; or null. An algorithm the code does not know is left to the verifier, which refuses it in its
 * own words (naming the key's type and algorithm).
 */
export function passkeyAlgRefusal(cosePublicKey: string): string | null {
  let alg: unknown;
  try { alg = isoCBOR.decodeFirst<Map<number, unknown>>(new Uint8Array(Buffer.from(cosePublicKey, "base64url"))).get(3); } catch { return null; } // unreadable: the verifier refuses it
  return switchedOff(alg);
}

/** The switch's refusal of a known COSE algorithm, or null (unknown ones are the verifier's to refuse). */
function switchedOff(alg: unknown): string | null {
  return KNOWN_SCHEMES["passkey-alg"].includes(String(alg)) ? cryptoRefusal("passkey-alg", String(alg)) : null;
}

/**
 * The rule for an approval of `kind` recorded at `signedAt` (an owners_execute signs its on-chain digest raw). Given
 * the signed `terms`, a browser-confirmed (SPC) signature is checked against their payee and amount (src/passkey/spc.ts);
 * without them it is refused.
 */
export function approvalRule(kind: string | null | undefined, signedAt?: string | null, terms?: unknown): ChallengeRule {
  if (kind === "owners_execute") return { raw: true };
  return terms === undefined ? { signedAt: signedAt ?? null } : { signedAt: signedAt ?? null, spc: spcTermsOf(String(kind ?? ""), terms) };
}

/** The scheme of a challenge a signature over `hashHex` carries: "v1", "v0" (raw) or null (neither). */
export function challengeScheme(challenge: unknown, hashHex: string): "v1" | "v0" | null {
  if (typeof challenge !== "string" || !HEX64.test(hashHex)) return null;
  return challenge === challengeFor(hashHex) ? "v1" : challenge === rawChallengeFor(hashHex) ? "v0" : null;
}

/** Why a raw-hash (v0) approval signature is refused: made, or dated, after the switch to v1 (or not dated at all). */
export const V0_AFTER_SWITCH = "the passkey signed the raw terms hash (challenge scheme v0), which is not accepted for an approval made after the switch to v1";

/** One signature's identity: what the authenticator signed and the signature itself. */
export function assertionSha256(r: AuthenticationResponseJSON): string {
  return createHash("sha256").update(`${r.response.clientDataJSON}.${r.response.authenticatorData}.${r.response.signature}`).digest("hex");
}

/** What a stored signature is checked against: the credential as enrolment pinned it. */
export interface PinnedKey { credential_id: string; public_key: string; rp_id: string; origin: string }

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

/** The enrolled COSE key as a node:crypto key, with its algorithm: ES256 (P-256) or RS256, nothing else. */
function keyOf(cose: Map<number, number | Uint8Array>): KeyObject {
  const b64 = (v: unknown) => Buffer.from(v as Uint8Array).toString("base64url");
  const [kty, alg] = [cose.get(1), cose.get(3)];
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) return createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64(cose.get(-2)), y: b64(cose.get(-3)) }, format: "jwk" });
  if (kty === 3 && alg === -257) return createPublicKey({ key: { kty: "RSA", n: b64(cose.get(-1)), e: b64(cose.get(-2)) }, format: "jwk" });
  throw new Error(`the enrolled key is not ES256 or RS256 (kty ${String(kty)}, alg ${String(alg)})`);
}

/**
 * Whether `signature` over `data` is the enrolled key's: an AKP key (kty 7) is ML-DSA and nothing else
 * (src/passkey/mlDsa.ts); any other key is ES256 or RS256 as before.
 */
function signedBy(cosePublicKey: string, data: Buffer, signature: Buffer): boolean {
  const cose = isoCBOR.decodeFirst<Map<number, number | Uint8Array>>(new Uint8Array(Buffer.from(cosePublicKey, "base64url")));
  const off = switchedOff(cose.get(3));
  if (off) throw new Error(`the passkey's algorithm: ${off}`);
  if (isAkpKey(cose)) {
    const key = mlDsaKeyOf(cose);
    if (key instanceof Error) throw key;
    return mlDsaVerifies(key, data, signature);
  }
  return verify("sha256", data, keyOf(cose), signature);
}

/**
 * Whether `response`, a passkey assertion as stored, is a signature over `signedSha256` by the pinned key: the checks
 * verifyApprovalSignature makes at counter 0, synchronously. Never throws.
 */
export function verifyStoredSignature(response: AuthenticationResponseJSON, signedSha256: string, key: PinnedKey, rule: ChallengeRule = {}): { ok: true } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  try {
    if (!response || typeof response !== "object") return no("the stored signature cannot be read");
    if (response.type !== "public-key") return no("the stored signature is not a passkey's");
    if (!response.id || response.id !== response.rawId) return no("the stored signature's credential id is malformed");
    if (response.id !== key.credential_id) return no("the stored signature names another passkey");
    const r = response.response;
    if (!r || typeof r.clientDataJSON !== "string" || typeof r.authenticatorData !== "string" || typeof r.signature !== "string") return no("the stored signature is incomplete");
    if (![r.clientDataJSON, r.authenticatorData, r.signature].every((s) => B64URL.test(s))) return no("the stored signature is not base64url");
    const clientBytes = Buffer.from(r.clientDataJSON, "base64url");
    const client = readClientData(clientBytes);
    if (client === null) return no("the stored signature's client data cannot be read (it must be one JSON object in UTF-8)");
    if (r.userHandle !== undefined && r.userHandle !== null && typeof r.userHandle !== "string") return no("the stored signature's user handle is malformed");
    // A passkey assertion, or one the browser confirmed through SPC, whose payment must then be the signed terms' (below).
    const spc = client.type === SPC_TYPE;
    if (client.type !== "webauthn.get" && !spc) return no(`the stored signature is not a passkey assertion (${String(client.type)})`);
    if (typeof client.challenge !== "string" || !acceptedChallenges(signedSha256, rule).includes(client.challenge)) {
      return no(!rule.raw && client.challenge === rawChallengeFor(signedSha256) ? v0Refusal(rule) : "the passkey signed other terms");
    }
    if (isFramed(client)) return no("the passkey was used inside a frame on another site (cross-origin)");
    if (client.topOrigin) return no("the stored signature names a top origin outside a frame");
    if (client.origin !== key.origin) return no(`the passkey signed on ${String(client.origin)}, not ${key.origin}`);
    if (spc) {
      const shown = checkSpcClientData(r.clientDataJSON, { terms: rule.spc, rpId: key.rp_id, origin: key.origin });
      if (!shown.ok) return shown;
    }
    if (client.tokenBinding !== undefined) {
      const status = (client.tokenBinding as { status?: unknown } | null)?.status;
      if (typeof client.tokenBinding !== "object" || typeof status !== "string" || !["present", "supported", "notSupported"].includes(status)) return no("the stored signature's token binding is malformed");
    }
    const auth = Buffer.from(r.authenticatorData, "base64url");
    if (auth.length < 37) return no("the stored authenticator data is too short");
    const flags = auth[32]!;
    if (!(flags & (FLAG_AT | FLAG_ED)) && auth.length !== 37) return no("the stored authenticator data has bytes it does not account for");
    parseAuthenticatorData(new Uint8Array(auth)); // a malformed extension or credential part throws: refused below, as the library does
    if (!sha256(key.rp_id).equals(auth.subarray(0, 32))) return no(`the passkey signed for another RP id than ${key.rp_id}`);
    if (!(flags & FLAG_UP)) return no("User not present during authentication");
    if (!(flags & FLAG_UV)) return no("User verification required, but user could not be verified");
    if ((flags & FLAG_BS) && !(flags & FLAG_BE)) return no("the stored authenticator data has impossible backup flags");
    const ok = signedBy(key.public_key, Buffer.concat([auth, sha256(clientBytes)]), Buffer.from(r.signature, "base64url"));
    return ok ? { ok: true } : no("the signature does not verify");
  } catch (e) {
    return no(((e instanceof Error ? e.message : String(e)) || "the stored signature cannot be checked").slice(0, 240));
  }
}
