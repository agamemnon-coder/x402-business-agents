// The proof bundle's checks in Node with every primitive: src/proof/bundle.ts runs the same plain JavaScript as the
// /verify page and imports nothing; here a post-quantum passkey's ML-DSA signature (COSE AKP, RFC 9964) is checked
// with @noble/post-quantum (Node 22 has no WebCrypto ML-DSA), loaded lazily by src/passkey/mlDsa.ts.

import { cryptoRefusal } from "../config/cryptoAgility.js";
import { loadPasskeyMlDsa, ML_DSA_COSE, mlDsaVerifies } from "../passkey/mlDsa.js";
import { verifyProofBundle, type ProofResult, type ProofVerifyOptions } from "./bundle.js";
import { starkBundleVerify } from "./starkNode.js";

/** An ML-DSA signature, checked with @noble/post-quantum: what /verify's text calls pvMlDsaVerify. */
export async function mlDsaWithNoble(name: string, pub: Uint8Array, sig: Uint8Array, data: Uint8Array): Promise<boolean> {
  const entry = Object.entries(ML_DSA_COSE).find(([, p]) => p.name === name);
  if (!entry || !(await loadPasskeyMlDsa())) throw new Error(`${name} cannot be checked here`);
  return mlDsaVerifies({ alg: Number(entry[0]), params: entry[1], pub }, data, sig);
}

/**
 * verifyProofBundle with the ML-DSA passkey check, the STARK proof's verifier (src/proof/starkNode.ts) and the crypto-agility switch (a suite of Purser's signature taken off
 * src/config/cryptoAgility.ts is refused, naming it) handed in: what npm run verify-bundle and the tests use.
 */
export function verifyProofBundleNode(bundle: unknown, o: ProofVerifyOptions = {}): Promise<ProofResult> {
  return verifyProofBundle(bundle, { ...o, mlDsaVerify: o.mlDsaVerify ?? mlDsaWithNoble, starkVerify: o.starkVerify ?? starkBundleVerify, suiteRefusal: o.suiteRefusal ?? ((s) => cryptoRefusal("record-suite", s)) });
}
