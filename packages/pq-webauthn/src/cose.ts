// COSE public keys as WebAuthn credentials carry them: ML-DSA as RFC 9964 registers it (key type AKP), and ES256
// (EC2, P-256) for the classical leg of a hybrid. A key is accepted only when it is exactly what it says; nothing is
// guessed, and a key that carries private material is refused.
//
// AKP (RFC 9964 sections 3, 5, 8.1.1 to 8.1.3):
//   kty (label 1)  = 7
//   alg (label 3)  = -48 ML-DSA-44, -49 ML-DSA-65, -50 ML-DSA-87 (REQUIRED for every AKP key)
//   pub (label -1) = bstr, the FIPS 204 public key: 1312, 1952 or 2592 bytes (REQUIRED)
//   priv (label -2) MUST NOT be present in a public key
// EC2 (RFC 9053): kty 2, alg -7 (ES256), crv 1 (P-256), x and y of 32 bytes each, and no d (label -4).

import { decodeOne, type CborValue } from "./cbor.js";
import { bytes, type BytesLike } from "./bytes.js";
import { PqWebAuthnError } from "./errors.js";

export const COSE_KTY = { EC2: 2, AKP: 7 } as const;
export const COSE_ALG = { ES256: -7, ML_DSA_44: -48, ML_DSA_65: -49, ML_DSA_87: -50 } as const;

export type MlDsaName = "ML-DSA-44" | "ML-DSA-65" | "ML-DSA-87";
export type MlDsaAlg = -48 | -49 | -50;

export interface MlDsaParams {
  name: MlDsaName;
  /** FIPS 204 Table 2 sizes, in bytes. */
  publicKey: number;
  signature: number;
  /** RFC 9881 section 2 (NIST CSOR). */
  oid: string;
  /** NIST post-quantum security category. */
  category: 2 | 3 | 5;
}

/** The three COSE algorithms of RFC 9964 with FIPS 204's sizes and RFC 9881's OIDs. */
export const ML_DSA: Readonly<Record<MlDsaAlg, MlDsaParams>> = {
  [-48]: { name: "ML-DSA-44", publicKey: 1312, signature: 2420, oid: "2.16.840.1.101.3.4.3.17", category: 2 },
  [-49]: { name: "ML-DSA-65", publicKey: 1952, signature: 3309, oid: "2.16.840.1.101.3.4.3.18", category: 3 },
  [-50]: { name: "ML-DSA-87", publicKey: 2592, signature: 4627, oid: "2.16.840.1.101.3.4.3.19", category: 5 },
};

export const isMlDsaAlg = (alg: unknown): alg is MlDsaAlg => alg === -48 || alg === -49 || alg === -50;

/**
 * The algorithms to ask the browser for at registration (pubKeyCredParams, in order of preference): ML-DSA-65,
 * ML-DSA-87, ML-DSA-44, then ES256. A platform skips what it does not support, so today's platforms pick ES256.
 */
export const PUB_KEY_CRED_PARAMS: readonly { type: "public-key"; alg: number }[] = [-49, -50, -48, -7].map((alg) => ({ type: "public-key", alg }));

/** A post-quantum credential key. */
export interface MlDsaPublicKey { kty: "AKP"; alg: MlDsaAlg; params: MlDsaParams; pub: Uint8Array }
/** A classical ES256 credential key. */
export interface Es256PublicKey { kty: "EC2"; alg: -7; crv: 1; x: Uint8Array; y: Uint8Array }
export type CosePublicKey = MlDsaPublicKey | Es256PublicKey;

export const isPostQuantum = (k: CosePublicKey): k is MlDsaPublicKey => k.kty === "AKP";

/** A key's algorithm name: ES256, ML-DSA-44/65/87, or "COSE algorithm n". */
export function algName(alg: number | undefined): string {
  if (alg === -7) return "ES256";
  if (alg === -257) return "RS256";
  return isMlDsaAlg(alg) ? ML_DSA[alg].name : `COSE algorithm ${String(alg)}`;
}

const KTY = 1, ALG = 3, AKP_PUB = -1, AKP_PRIV = -2, EC2_CRV = -1, EC2_X = -2, EC2_Y = -3, EC2_D = -4;
const bad = (m: string) => new PqWebAuthnError("bad-cose-key", m);

function mlDsaKey(m: Map<number | string, CborValue>): MlDsaPublicKey {
  const alg = m.get(ALG);
  if (!isMlDsaAlg(alg)) throw bad(`the AKP key's algorithm ${String(alg)} is not ML-DSA-44 (-48), ML-DSA-65 (-49) or ML-DSA-87 (-50)`);
  const params = ML_DSA[alg];
  if (m.has(AKP_PRIV)) throw bad("the public key carries a private key (AKP priv, label -2)");
  const pub = m.get(AKP_PUB);
  if (!(pub instanceof Uint8Array)) throw bad(`the ${params.name} key has no public key bytes (AKP pub, label -1)`);
  if (pub.length !== params.publicKey) throw bad(`an ${params.name} public key is ${params.publicKey} bytes, not ${pub.length}`);
  return { kty: "AKP", alg, params, pub };
}

function es256Key(m: Map<number | string, CborValue>): Es256PublicKey {
  const alg = m.get(ALG);
  if (alg !== -7) throw new PqWebAuthnError("unsupported-algorithm", `an EC2 key's algorithm ${String(alg)} is not ES256 (-7)`);
  if (m.get(EC2_CRV) !== 1) throw bad(`an ES256 key's curve ${String(m.get(EC2_CRV))} is not P-256 (1)`);
  if (m.has(EC2_D)) throw bad("the public key carries a private key (EC2 d, label -4)");
  const x = m.get(EC2_X), y = m.get(EC2_Y);
  if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) throw bad("an ES256 key's x and y are not 32 bytes each");
  return { kty: "EC2", alg: -7, crv: 1, x, y };
}

/** A COSE public key from its CBOR bytes (or base64url) or an already decoded map; throws PqWebAuthnError. */
export function parseCosePublicKey(input: BytesLike | Map<number | string, CborValue>): CosePublicKey {
  const m = input instanceof Map ? input : decodeOne(bytes(input, "the COSE key"));
  if (!(m instanceof Map)) throw bad("a COSE key is a CBOR map");
  const kty = m.get(KTY);
  if (kty === COSE_KTY.AKP) return mlDsaKey(m);
  if (kty === COSE_KTY.EC2) return es256Key(m);
  throw new PqWebAuthnError("unsupported-algorithm", `COSE key type ${String(kty)} is not AKP (7) or EC2 (2)`);
}
