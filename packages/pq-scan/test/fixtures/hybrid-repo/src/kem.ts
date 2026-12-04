// A toy key exchange, hybrid: X25519 and ML-KEM-768, the session key from both shared secrets (a pq-scan fixture:
// scanned, never run).
import { createHash } from "node:crypto";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { x25519 } from "@noble/curves/ed25519.js";

export function hybridEncapsulate(peerX25519: Uint8Array, peerMlKem: Uint8Array, ephemeral: Uint8Array) {
  const classical = x25519.getSharedSecret(ephemeral, peerX25519);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(peerMlKem);
  const key = createHash("sha256").update(classical).update(sharedSecret).digest();
  return { cipherText, key };
}
