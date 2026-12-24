// The key exchange of a file sealed for an accountant (./seal.ts): X25519 AND ML-KEM-1024 (FIPS 203, category 5) as one
// KEM, so both must be broken before a file opens without the accountant's secret. Nothing here is Purser's own
// cryptography: the two KEMs and the combiner are @noble/post-quantum's (createKitchenSink: HKDF-SHA-256 over BOTH shared
// secrets, both ciphertexts, both public keys and the label), the one its KitchenSink_ml_kem768_x25519 preset uses, here
// with ML-KEM-1024. The combiner relies on no property of either KEM. The secret is one 32-byte seed; both keys come from it.
// An X25519 share of low order (an all-zero result) is refused by @noble/curves.

import { x25519 } from "@noble/curves/ed25519.js";
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";
import { shake256 } from "@noble/hashes/sha3.js";
import { _ecdhKem, createKitchenSink } from "@noble/post-quantum/hybrid.js";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { secureRandomBytes } from "../crypto/random.js";
import { concat, hex, SealedOutError, sha256, utf8 } from "./bytes.js";

export const KEM_ID = "x25519+ml-kem-1024";
// @noble/post-quantum carries its own copy of @noble/curves and @noble/hashes, whose types name ArrayBuffer where the copy
// here says ArrayBufferLike: the same functions, so only their types are told apart.
const kem = /* @__PURE__ */ createKitchenSink("purser.sealed-export/kem/x25519+ml-kem-1024/v1", ml_kem1024, _ecdhKem(x25519 as unknown as Parameters<typeof _ecdhKem>[0]), shake256 as unknown as Parameters<typeof createKitchenSink>[3], nobleSha256 as unknown as Parameters<typeof createKitchenSink>[4]);
export const KEM_SEED = 32, KEM_PUBLIC = 1600, KEM_ENC = 1600;

export const kemPublic = (seed: Uint8Array): Uint8Array => kem.keygen(seed).publicKey;

export function encapsulate(publicKey: Uint8Array): { enc: Uint8Array; secret: Uint8Array } {
  try {
    const r = kem.encapsulate(publicKey, secureRandomBytes(64));
    return { enc: r.cipherText, secret: r.sharedSecret };
  } catch { throw new SealedOutError("bad_key", "the accountant's key is not a usable key: nothing was sealed"); }
}

export function decapsulate(enc: Uint8Array, seed: Uint8Array): Uint8Array {
  try { return kem.decapsulate(enc, kem.keygen(seed).secretKey); } catch { throw new SealedOutError("changed", "the file was changed: nothing was opened"); }
}

/** The fingerprint (SHA-256, not encryption) of an accountant's public key: what both sides compare on the phone. */
export async function accountantFingerprint(publicKey: Uint8Array): Promise<string> {
  if (publicKey.byteLength !== KEM_PUBLIC) throw new SealedOutError("bad_key", "an accountant's key has another length");
  return hex(await sha256(concat(utf8("purser.accountant-key/fingerprint/v1\n"), publicKey)));
}
