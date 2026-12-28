// A CFO's passkey assertion, verified by the notary against the key IT pinned at enrolment (never a key it is sent with
// the request). Written independently of Purser's verifier (src/passkey/storedSignature.ts), with the same checks:
// a webauthn.get assertion; the challenge exactly base64url(SHA-256("purser/approve/v1" ‖ the hash's 32 bytes)) (scheme
// v1 only: the notary never accepts the raw-hash v0 scheme); the pinned origin, not inside a frame; the pinned RP id;
// user present and user verified; and the signature over authenticatorData ‖ SHA-256(clientDataJSON) with the pinned
// key: ES256 (P-256, SubjectPublicKeyInfo) or ML-DSA-44/65/87 (RFC 9881 SubjectPublicKeyInfo; FIPS 204 pure ML-DSA,
// empty context, as RFC 9964 puts a post-quantum passkey in WebAuthn). Never throws: a reason, or ok.

import { createHash, createPublicKey, verify } from "node:crypto";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { B64URL, HEX64 } from "./canonical.js";

export const APPROVE_TAG = "purser/approve/v1";
export const PASSKEY_ALGS = ["ES256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"] as const;
export type PasskeyAlg = (typeof PASSKEY_ALGS)[number];

/** A passkey as the notary pinned it at enrolment. */
export interface PinnedPasskey {
  credential_id: string;
  alg: PasskeyAlg;
  /** SubjectPublicKeyInfo DER, base64url. */
  spki: string;
  rp_id: string;
  origin: string;
  /** Whose key it is (four eyes counts people, not keys). */
  person: string;
  /**
   * A post-quantum leg (PAP-1 section 7): the credential id of the passkey it is bound to. A leg is never an approval key
   * on its own: it counts only beside its passkey's signature over the same challenge, and that passkey's signature
   * counts only with it.
   */
  bound_to?: string;
}

/** An assertion as navigator.credentials.get() returns it, serialised (only the fields read here). */
export interface Assertion {
  id: string;
  rawId: string;
  type: string;
  response: { clientDataJSON: string; authenticatorData: string; signature: string };
}

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

/** What the passkey signs to approve the decision over `hashHex`. */
export function approveChallenge(hashHex: string): string {
  if (!HEX64.test(hashHex)) throw new Error("a hash is 64 lowercase hex characters");
  return createHash("sha256").update(APPROVE_TAG).update(Buffer.from(hashHex, "hex")).digest("base64url");
}

/** RFC 9881: the DER head of an ML-DSA SubjectPublicKeyInfo (OID, no parameters, BIT STRING), and the key's size. */
const ML_DSA: Record<Exclude<PasskeyAlg, "ES256">, { head: string; pub: number; sig: number; lib: typeof ml_dsa65 }> = {
  "ML-DSA-44": { head: "30820532300b06096086480165030403110382052100", pub: 1312, sig: 2420, lib: ml_dsa44 },
  "ML-DSA-65": { head: "308207b2300b0609608648016503040312038207a100", pub: 1952, sig: 3309, lib: ml_dsa65 },
  "ML-DSA-87": { head: "30820a32300b060960864801650304031303820a2100", pub: 2592, sig: 4627, lib: ml_dsa87 },
};

/** Why `spki` is not a well-formed public key of `alg`, or null. */
export function spkiProblem(alg: PasskeyAlg, spki: string): string | null {
  if (!B64URL.test(spki)) return "the public key is not base64url";
  const der = Buffer.from(spki, "base64url");
  if (alg === "ES256") {
    try {
      const k = createPublicKey({ key: der, format: "der", type: "spki" });
      const d = k.asymmetricKeyDetails;
      return k.asymmetricKeyType === "ec" && d?.namedCurve === "prime256v1" ? null : "an ES256 key is a P-256 public key";
    } catch {
      return "the ES256 public key is not a SubjectPublicKeyInfo";
    }
  }
  const p = ML_DSA[alg];
  const head = Buffer.from(p.head, "hex");
  return der.length === head.length + p.pub && der.subarray(0, head.length).equals(head) ? null : `an ${alg} key is its RFC 9881 SubjectPublicKeyInfo (${head.length + p.pub} bytes)`;
}

/** A pinned key as one value whatever its SPKI's encoding: an ES256 key by its point, an ML-DSA key by its bytes. */
export function publicKeyIdentity(alg: PasskeyAlg, spki: string): string {
  const der = Buffer.from(spki, "base64url");
  if (alg === "ES256") {
    try {
      const j = createPublicKey({ key: der, format: "der", type: "spki" }).export({ format: "jwk" });
      return `ES256:${String(j.x)}:${String(j.y)}`;
    } catch { /* spkiProblem refuses it */ }
  }
  return `${alg}:${der.toString("hex")}`;
}

/** SHA-256 of the SPKI, grouped as Purser shows a passkey's fingerprint (first 16 hex, in fours). */
export function fingerprint(spki: string): string {
  const h = sha256(Buffer.from(spki, "base64url")).toString("hex").slice(0, 16).toUpperCase();
  return h.match(/.{4}/g)!.join("-");
}

function signatureVerifies(key: PinnedPasskey, data: Buffer, signature: Buffer): boolean {
  const der = Buffer.from(key.spki, "base64url");
  if (key.alg === "ES256") return verify("sha256", data, createPublicKey({ key: der, format: "der", type: "spki" }), signature);
  const p = ML_DSA[key.alg];
  if (signature.length !== p.sig) return false;
  try {
    return p.lib.verify(signature, data, der.subarray(der.length - p.pub)) === true;
  } catch {
    return false;
  }
}

const FLAG_UP = 0x01, FLAG_UV = 0x04, FLAG_BE = 0x08, FLAG_BS = 0x10, FLAG_AT = 0x40, FLAG_ED = 0x80;

/** Whether `a` is `key`'s approval of the decision over `hashHex`: ok, or why not. */
export function verifyAssertion(a: Assertion, hashHex: string, key: PinnedPasskey): { ok: true } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  try {
    if (a.type !== "public-key") return no("not a passkey assertion");
    if (a.id !== a.rawId || a.id !== key.credential_id) return no("the assertion names another passkey");
    const r = a.response;
    if (![r.clientDataJSON, r.authenticatorData, r.signature].every((s) => typeof s === "string" && B64URL.test(s))) return no("the assertion is not base64url");
    const clientBytes = Buffer.from(r.clientDataJSON, "base64url");
    const client = JSON.parse(clientBytes.toString("utf8")) as Record<string, unknown>;
    if (client.type !== "webauthn.get") return no("the client data is not a passkey assertion");
    if (client.challenge !== approveChallenge(hashHex)) return no("the passkey signed other terms");
    if ((client.crossOrigin !== undefined && client.crossOrigin !== false) || client.topOrigin !== undefined) return no("the passkey was used inside a frame");
    if (client.origin !== key.origin) return no("the passkey signed on another origin than the pinned one");
    const auth = Buffer.from(r.authenticatorData, "base64url");
    if (auth.length < 37) return no("the authenticator data is too short");
    const flags = auth[32]!;
    if (!(flags & (FLAG_AT | FLAG_ED)) && auth.length !== 37) return no("the authenticator data has bytes it does not account for");
    if (!sha256(key.rp_id).equals(auth.subarray(0, 32))) return no("the passkey signed for another RP id than the pinned one");
    if (!(flags & FLAG_UP)) return no("the user was not present");
    if (!(flags & FLAG_UV)) return no("the user was not verified");
    if ((flags & FLAG_BS) && !(flags & FLAG_BE)) return no("the authenticator data has impossible backup flags");
    const ok = signatureVerifies(key, Buffer.concat([auth, sha256(clientBytes)]), Buffer.from(r.signature, "base64url"));
    return ok ? { ok: true } : no("the signature does not verify with the pinned key");
  } catch {
    return no("the assertion cannot be read");
  }
}
