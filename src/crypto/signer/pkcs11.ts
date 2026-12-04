// A PKCS#11 hardware security module as a signature provider: the interface and its adapter only
// (docs/security/key-custody.md, "PKCS#11 HSM"). PKCS#11 is a C API (OASIS PKCS #11 Specification Version 3.2, OASIS
// Standard, 3 June 2026); Node reaches it only through a native binding (a C++ addon such as pkcs11js or graphene-pk11),
// and there is no pure-JavaScript path to a token. Purser ships no such binding: whoever deploys an HSM supplies a
// Pkcs11Session over their vendor's module, and this adapter gives it the same checks as every other provider.
//
// Mechanisms (PKCS #11 v3.2): CKM_EDDSA on a CKK_EC_EDWARDS key (pure Ed25519: no CK_EDDSA_PARAMS, so no prehash and no
// context); CKM_ML_DSA on a CKK_ML_DSA key (section 6.67.5, pure ML-DSA, with CK_SIGN_ADDITIONAL_CONTEXT carrying
// Purser's FIPS 204 context string and the hedge variant); CKM_ECDSA_SHA256 on a CKK_EC P-256 key (its signature is
// r || s, re-encoded here as DER so every provider returns the same).

import { SignerError, type ProviderSignature, type SignatureAlgorithm, type SignatureProvider, type SignOptions } from "./signer.js";

/** The public half of a token key, as C_GetAttributeValue reads it. */
export type Pkcs11PublicKey =
  | { keyType: "CKK_EC_EDWARDS"; ecPoint: Uint8Array }
  | { keyType: "CKK_EC"; curve: "P-256"; ecPoint: Uint8Array }
  | { keyType: "CKK_ML_DSA"; parameterSet: "CKP_ML_DSA_44" | "CKP_ML_DSA_65" | "CKP_ML_DSA_87"; value: Uint8Array };

export type Pkcs11Mechanism =
  | { mechanism: "CKM_EDDSA" }
  | { mechanism: "CKM_ECDSA_SHA256" }
  | { mechanism: "CKM_ML_DSA"; parameter: { hedgeVariant: "CKH_HEDGE_PREFERRED" | "CKH_HEDGE_REQUIRED" | "CKH_DETERMINISTIC_REQUIRED"; context: Uint8Array } };

/**
 * An open, logged-in session on a token (C_OpenSession, C_Login with the user PIN, held by the deployment, never by
 * Purser's code), over a vendor's PKCS#11 module through a native binding.
 */
export interface Pkcs11Session {
  /** The RFC 7512 URI of the key pair, e.g. "pkcs11:token=purser;object=checkpoint-2027". */
  readonly uri: string;
  /** C_FindObjects on the public key object, then C_GetAttributeValue. */
  publicKey(): Promise<Pkcs11PublicKey>;
  /** C_SignInit on the private key object with the mechanism, then C_Sign. */
  sign(mechanism: Pkcs11Mechanism, data: Uint8Array): Promise<Uint8Array>;
}

/** CKA_EC_POINT holds a DER OCTET STRING of the point; some tokens give the bare point. */
function unwrapOctetString(b: Uint8Array, size: number): Uint8Array {
  if (b.length === size) return b;
  if (b.length === size + 2 && b[0] === 0x04 && b[1] === size) return b.subarray(2);
  throw new SignerError("bad_public_key", `the token's CKA_EC_POINT is not a ${size}-byte point`);
}

/** r || s (64 bytes) as an ASN.1 DER ECDSA-Sig-Value. */
function derFromRs(rs: Uint8Array): Uint8Array {
  if (rs.length !== 64) throw new SignerError("provider_error", "a P-256 CKM_ECDSA signature is 64 bytes (r || s)");
  const int = (v: Uint8Array) => {
    let i = 0;
    while (i < v.length - 1 && v[i] === 0) i++;
    const t = v.subarray(i);
    const body = t[0]! & 0x80 ? Uint8Array.from([0, ...t]) : t;
    return Uint8Array.from([0x02, body.length, ...body]);
  };
  const seq = [...int(rs.subarray(0, 32)), ...int(rs.subarray(32))];
  return Uint8Array.from([0x30, seq.length, ...seq]);
}

export function pkcs11Provider(session: Pkcs11Session, o: { hedge?: "CKH_HEDGE_PREFERRED" | "CKH_HEDGE_REQUIRED" | "CKH_DETERMINISTIC_REQUIRED" } = {}): SignatureProvider {
  let algorithm: SignatureAlgorithm | null = null;
  return {
    name: "PKCS#11",
    async describe() {
      const k = await session.publicKey();
      let publicKey: Uint8Array;
      if (k.keyType === "CKK_EC_EDWARDS") { algorithm = "ed25519"; publicKey = unwrapOctetString(k.ecPoint, 32); }
      else if (k.keyType === "CKK_EC") { algorithm = "ecdsa-p256-sha256"; publicKey = unwrapOctetString(k.ecPoint, 65); }
      else { algorithm = k.parameterSet === "CKP_ML_DSA_44" ? "ml-dsa-44" : k.parameterSet === "CKP_ML_DSA_65" ? "ml-dsa-65" : "ml-dsa-87"; publicKey = k.value; }
      return { algorithm, keyId: session.uri, publicKey: new Uint8Array(publicKey) };
    },
    async signRaw(message: Uint8Array, s: SignOptions & { algorithm: SignatureAlgorithm }): Promise<ProviderSignature> {
      if (!algorithm) throw new SignerError("bad_config", "describe() the key before signing (openSigner does)");
      let signature: Uint8Array;
      if (s.algorithm === "ed25519") signature = await session.sign({ mechanism: "CKM_EDDSA" }, message);
      else if (s.algorithm === "ecdsa-p256-sha256") signature = derFromRs(await session.sign({ mechanism: "CKM_ECDSA_SHA256" }, message));
      else signature = await session.sign({ mechanism: "CKM_ML_DSA", parameter: { hedgeVariant: o.hedge ?? "CKH_HEDGE_PREFERRED", context: s.context ?? new Uint8Array(0) } }, message);
      // A token answers with bytes only: the key and algorithm are the session's, and the signature is checked by openSigner.
      return { signature, algorithm, keyId: session.uri };
    },
  };
}
