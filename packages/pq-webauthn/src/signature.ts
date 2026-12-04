// The signature check, by the credential key's algorithm:
//   ES256: WebCrypto ECDSA P-256 with SHA-256 (WebAuthn sends the signature DER-encoded; WebCrypto wants r || s).
//   ML-DSA: @noble/post-quantum, pure ML-DSA (never HashML-DSA) with the empty context (RFC 9964 section 5), loaded
//           lazily with a dynamic import the first time a post-quantum signature is checked, so a relying party that
//           only ever sees ES256 never evaluates it. Where it cannot be loaded, the signature is refused, never passed.
// A malformed signature is a "no", never an exception.

import { own } from "./bytes.js";
import type { CosePublicKey, MlDsaName } from "./cose.js";
import { PqWebAuthnError } from "./errors.js";

/** What verifies ML-DSA: @noble/post-quantum by default; another (a WebCrypto ML-DSA, a test double) can be set. */
export interface MlDsaVerifier {
  verify(alg: MlDsaName, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean | Promise<boolean>;
}

type Noble = typeof import("@noble/post-quantum/ml-dsa.js");
const LIB: Record<MlDsaName, "ml_dsa44" | "ml_dsa65" | "ml_dsa87"> = { "ML-DSA-44": "ml_dsa44", "ML-DSA-65": "ml_dsa65", "ML-DSA-87": "ml_dsa87" };

const nobleLoader = async (): Promise<MlDsaVerifier> => {
  const noble: Noble = await import("@noble/post-quantum/ml-dsa.js");
  return { verify: (alg, pub, msg, sig) => noble[LIB[alg]].verify(sig, msg, pub) === true };
};
let loading: Promise<MlDsaVerifier> | null = null;
let loader: () => Promise<MlDsaVerifier> = nobleLoader;

/**
 * Sets how ML-DSA is verified: a function that loads a verifier (for example one backed by WebCrypto where the
 * platform has ML-DSA), or null for the default (@noble/post-quantum, loaded on first use).
 */
export function setMlDsaLoader(load: (() => Promise<MlDsaVerifier>) | null): void {
  loader = load ?? nobleLoader;
  loading = null;
}

/** Loads the ML-DSA verifier now (optional: the first post-quantum check does it). Throws when it cannot be loaded. */
export async function loadMlDsa(): Promise<MlDsaVerifier> {
  loading ??= loader().catch((e: unknown) => {
    loading = null;
    throw new PqWebAuthnError("pq-library-missing", `ML-DSA cannot be checked here: its library did not load (${e instanceof Error ? e.message : String(e)})`);
  });
  return loading;
}

/** DER ECDSA-Sig-Value (SEQUENCE of two INTEGERs) to the 64-byte r || s WebCrypto verifies; null if malformed. */
export function derToRaw(sig: Uint8Array): Uint8Array | null {
  let p = 0;
  const byte = () => (p < sig.length ? sig[p++]! : -1);
  if (byte() !== 0x30) return null;
  const total = byte();
  if (total < 0 || total & 0x80 || total !== sig.length - 2) return null;
  const out = new Uint8Array(64);
  for (let i = 0; i < 2; i++) {
    if (byte() !== 0x02) return null;
    const len = byte();
    if (len < 1 || len > 33 || p + len > sig.length) return null;
    let int = sig.subarray(p, p + len);
    p += len;
    if (int.length === 33) {
      if (int[0] !== 0) return null;
      int = int.subarray(1);
    }
    out.set(int, i * 32 + (32 - int.length));
  }
  return p === sig.length ? out : null;
}

/** Whether `signature` is the key's signature over `data`. Throws only when ML-DSA cannot be loaded. */
export async function verifySignature(key: CosePublicKey, data: Uint8Array, signature: Uint8Array): Promise<boolean> {
  if (key.kty === "AKP") {
    const v = await loadMlDsa();
    if (signature.length !== key.params.signature) return false;
    try {
      return (await v.verify(key.params.name, key.pub, data, signature)) === true;
    } catch {
      return false;
    }
  }
  const raw = derToRaw(signature);
  if (!raw) return false;
  try {
    const point = new Uint8Array(65);
    point[0] = 0x04;
    point.set(key.x, 1);
    point.set(key.y, 33);
    const k = await crypto.subtle.importKey("raw", point, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, k, own(raw), own(data));
  } catch {
    return false;
  }
}
