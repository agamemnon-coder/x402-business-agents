// A toy record signer, hybrid: Ed25519 and ML-DSA-65 over the same bytes, both must verify (a pq-scan fixture:
// scanned, never run).
import { generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export function hybridKeys(seed: Uint8Array) {
  return { ed: generateKeyPairSync("ed25519"), pq: ml_dsa65.keygen(seed) };
}

export function hybridSign(edKey: KeyObject, pqSecret: Uint8Array, msg: Uint8Array) {
  return { ed25519: sign(null, msg, edKey), mlDsa65: ml_dsa65.sign(msg, pqSecret) };
}

export function hybridVerify(edPub: KeyObject, pqPub: Uint8Array, msg: Uint8Array, s: { ed25519: Uint8Array; mlDsa65: Uint8Array }): boolean {
  return verify(null, msg, edPub, s.ed25519) && ml_dsa65.verify(s.mlDsa65, msg, pqPub);
}
