// D20: a passkey sign-in, verified in the Worker itself: the WebAuthn assertion's clientDataJSON (type, challenge,
// origin), its authenticator data (RP id hash, user present, user verified, the signature counter) and its ES256
// signature over authenticatorData ‖ SHA-256(clientDataJSON), against the public key of a credential the runner
// enrolled. Every failure says which check, and nothing throws to the caller.
//
// Twice, both must accept (ASVS V1.2.3, a single vetted authentication mechanism, 5 Dec 2026): Purser's own checks
// below, and then the same assertion through @simplewebauthn/server's verifyAuthenticationResponse, the maintained
// library the runner already verifies approvals with (src/passkey/webauthn.ts), with user verification required. The
// library is the vetted verifier; Purser's checks stay as a second, stricter gate (cross-origin refused outright, a
// device-bound company's synced passkey refused). Either one refusing refuses: verifying twice can only refuse more.
// The library is loaded on the first assertion, not when the Worker starts (test/cloud-engine-bundle.test.ts: nothing
// heavy on the Worker's start path).
import { isCanonicalEcdsaDer } from "../../src/crypto/derSignature.js";
import { isFramed, readClientData } from "../../src/lib/clientData.js";

const library = () => Promise.all([import("@simplewebauthn/server"), import("@simplewebauthn/server/helpers")]);

export interface PublicKeyXY { x: string; y: string }
/** Another kind of passkey than ES256, for the bank gateway's check (./awxProof.ts): its own signature check, and its COSE key where the library can check it too. */
export interface OtherKey { cose: Uint8Array<ArrayBuffer> | null; holds(signature: Uint8Array<ArrayBuffer>, signed: Uint8Array<ArrayBuffer>): Promise<boolean> }
export interface AssertionB64 { authenticatorData: string; clientDataJSON: string; signature: string }
/**
 * deviceBound (30 Nov, src/policy/deviceBound.ts): the company requires device-bound approval keys, so an assertion
 * whose authenticator data says the credential is backup eligible (BE, a synced passkey) is refused.
 * confirmed: also an assertion the browser made through Secure Payment Confirmation (type payment.get). Its challenge is
 * the signed terms' all the same; what the browser's own dialog showed is the engine's to compare (src/passkey/spc.ts).
 */
export interface Expected { challenge: string; origin: string; rpId: string; lastCounter: number; deviceBound?: boolean; confirmed?: true }
export type Verdict = { ok: true; counter: number } | { ok: false; why: string };

const fromB64u = (s: string): Uint8Array => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("not base64url");
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** An ES256 DER signature (SEQUENCE of two INTEGERs) as the 64-byte r ‖ s WebCrypto verifies. */
export function derToRaw(der: Uint8Array): Uint8Array {
  // Canonical DER only (#488): one signature, one encoding, as the runner and the execution guard read it.
  if (!isCanonicalEcdsaDer(der)) throw new Error("not canonical DER");
  let i = 0;
  const take = (tag: number) => {
    if (der[i++] !== tag) throw new Error("bad DER");
    let len = der[i++]!;
    if (len & 0x80) { const n = len & 0x7f; len = 0; for (let k = 0; k < n; k++) len = (len << 8) | der[i++]!; }
    const out = der.slice(i, i + len); i += len;
    if (out.length !== len) throw new Error("short DER");
    return out;
  };
  const seq = take(0x30);
  if (i !== der.length) throw new Error("trailing bytes");
  der = seq; i = 0;
  const int = (b: Uint8Array) => { let s = 0; while (s < b.length - 1 && b[s] === 0) s++; const v = b.slice(s); if (v.length > 32) throw new Error("integer too long"); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o; };
  const r = int(take(0x02)), s = int(take(0x02));
  if (i !== der.length) throw new Error("trailing bytes");
  const raw = new Uint8Array(64); raw.set(r, 0); raw.set(s, 32);
  return raw;
}

/** The signature itself, by the enrolled key's own algorithm. */
async function signatureHolds(key: PublicKeyXY | OtherKey, signature: Uint8Array, signed: Uint8Array<ArrayBuffer>): Promise<boolean> {
  if ("holds" in key) return key.holds(new Uint8Array(signature), signed);
  const pub = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: key.x, y: key.y, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, new Uint8Array(derToRaw(signature)), signed);
}

export async function verifyAssertion(a: AssertionB64, key: PublicKeyXY | OtherKey, exp: Expected): Promise<Verdict> {
  try {
    const authData = fromB64u(a.authenticatorData), clientData = fromB64u(a.clientDataJSON), der = fromB64u(a.signature);
    const c = readClientData(clientData);
    if (c === null) return { ok: false, why: "client data" };
    if (c.type !== "webauthn.get" && !(exp.confirmed && c.type === "payment.get")) return { ok: false, why: "type" };
    if (c.challenge !== exp.challenge) return { ok: false, why: "challenge" };
    if (c.origin !== exp.origin || isFramed(c)) return { ok: false, why: "origin" };
    if (authData.length < 37) return { ok: false, why: "authenticator data" };
    const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(exp.rpId)));
    if (!same(authData.slice(0, 32), rpHash)) return { ok: false, why: "rp id" };
    const flags = authData[32]!;
    if (!(flags & 0x01)) return { ok: false, why: "user presence" };
    if (!(flags & 0x04)) return { ok: false, why: "user verification" };
    if (exp.deviceBound && (flags & 0x08)) return { ok: false, why: "backup eligible" };
    const counter = ((authData[33]! << 24) | (authData[34]! << 16) | (authData[35]! << 8) | authData[36]!) >>> 0;
    const cdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(clientData)));
    const signed = new Uint8Array(authData.length + 32); signed.set(authData, 0); signed.set(cdHash, authData.length);
    const good = await signatureHolds(key, der, signed);
    if (!good) return { ok: false, why: "signature" };
    // A counter that is used must move forward (a cloned or replayed authenticator); 0 and 0 means the authenticator
    // keeps no counter (iCloud passkeys), and the one-time challenge stops a replay.
    if ((counter !== 0 || exp.lastCounter !== 0) && counter <= exp.lastCounter) return { ok: false, why: "counter" };
    // The library cannot check ML-DSA without WebCrypto ML-DSA, which a Worker does not have (src/passkey/webauthn.ts).
    const vetted = "holds" in key ? key.cose : await coseOfXY(key);
    if (vetted && !(await vettedAccepts(a, vetted, exp, counter))) return { ok: false, why: "vetted verifier" };
    return { ok: true, counter };
  } catch {
    return { ok: false, why: "malformed" };
  }
}

/** The P-256 public key as the COSE_Key the library reads (RFC 9053: kty EC2, alg ES256, crv P-256, x, y). */
export async function coseOfXY(key: PublicKeyXY): Promise<Uint8Array<ArrayBuffer>> {
  const [, { isoCBOR }] = await library();
  return new Uint8Array(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, fromB64u(key.x)], [-3, fromB64u(key.y)]])));
}

/**
 * The same assertion through @simplewebauthn/server (ASVS V1.2.3): user verification required, the expected
 * challenge, origin and RP id, and the stored counter. True only when the library accepts it and reads the same
 * counter Purser read; any error is a refusal.
 */
async function vettedAccepts(a: AssertionB64, cose: Uint8Array<ArrayBuffer>, exp: Expected, counter: number): Promise<boolean> {
  try {
    const [{ verifyAuthenticationResponse }] = await library();
    const id = "cHVyc2Vy"; // The library compares id with rawId only; the credential was chosen by the caller.
    const v = await verifyAuthenticationResponse({
      response: { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { authenticatorData: a.authenticatorData, clientDataJSON: a.clientDataJSON, signature: a.signature } },
      expectedChallenge: exp.challenge, expectedOrigin: exp.origin, expectedRPID: exp.rpId, requireUserVerification: true, ...(exp.confirmed ? { expectedType: ["webauthn.get", "payment.get"] } : {}),
      credential: { id, publicKey: cose, counter: exp.lastCounter },
    });
    return v.verified && v.authenticationInfo.newCounter === counter;
  } catch {
    return false;
  }
}

/**
 * The AAGUID a registration's attestation object states (its authenticator data), as a UUID string, or null when it
 * cannot be read. Loaded on use like the rest of this file's library calls; it proves nothing about the device.
 */
export async function attestationAaguid(attestationObjectB64url: string): Promise<string | null> {
  try {
    const [, h] = await library();
    const authData = h.decodeAttestationObject(h.isoBase64URL.toBuffer(attestationObjectB64url)).get("authData");
    const a = h.parseAuthenticatorData(authData);
    return a.aaguid ? h.convertAAGUIDToString(a.aaguid) : null;
  } catch { return null; }
}

/**
 * A registration (navigator.credentials.create()) of one P-256 key with attestation "none", checked against what this server
 * asked for: the challenge, the origin, the relying party, and that the person was verified on the device. Answers the key and
 * its id, read from the bytes the authenticator made, never from what the page says beside them; or why not.
 */
export async function verifyFirstKey(credential: unknown, exp: { challenge: string; origin: string; rpId: string }): Promise<{ ok: true; id: string; x: string; y: string; counter: number } | { ok: false; why: string }> {
  try {
    const [s, h] = await library();
    const r = await s.verifyRegistrationResponse({ response: credential as Parameters<typeof s.verifyRegistrationResponse>[0]["response"], expectedChallenge: exp.challenge, expectedOrigin: exp.origin, expectedRPID: exp.rpId, requireUserVerification: true, supportedAlgorithmIDs: [-7] });
    if (!r.verified) return { ok: false, why: "the registration does not check" };
    const k = r.registrationInfo.credential, cose = h.decodeCredentialPublicKey(k.publicKey) as unknown as Map<number, unknown>, x = cose.get(-2), y = cose.get(-3);
    if (cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1 || !(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) return { ok: false, why: "not a P-256 key" };
    if (k.id !== (credential as { id?: unknown }).id) return { ok: false, why: "another key than the one named" };
    return { ok: true, id: k.id, x: h.isoBase64URL.fromBuffer(new Uint8Array(x)), y: h.isoBase64URL.fromBuffer(new Uint8Array(y)), counter: k.counter };
  } catch (e) { return { ok: false, why: e instanceof Error ? e.message.slice(0, 160) : "unreadable" }; }
}
