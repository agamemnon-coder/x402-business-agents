// A credential key's SubjectPublicKeyInfo (DER) and its fingerprint, SHA-256 of that DER: what the phone computes
// from getPublicKey() at registration, so a person can compare the two.
//   ML-DSA: RFC 9881 section 4: AlgorithmIdentifier with the NIST OID and no parameters; the raw public key as the
//           BIT STRING (no unused bits).
//   ES256:  RFC 5480: id-ecPublicKey with the P-256 OID; the uncompressed point 04 || x || y.

import { concat, hex, sha256 } from "./bytes.js";
import type { CosePublicKey } from "./cose.js";

function der(tag: number, body: Uint8Array): Uint8Array {
  const n = body.length;
  const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : n < 0x10000 ? [0x82, n >> 8, n & 0xff] : [0x83, n >> 16, (n >> 8) & 0xff, n & 0xff];
  return concat(Uint8Array.of(tag, ...len), body);
}

/** An OID's DER contents (base-128 arcs, the first two combined). */
export function oidBytes(oid: string): Uint8Array {
  const arcs = oid.split(".").map(Number);
  const out: number[] = [];
  for (const arc of [arcs[0]! * 40 + arcs[1]!, ...arcs.slice(2)]) {
    const b = [arc & 0x7f];
    for (let v = arc >>> 7; v > 0; v >>>= 7) b.unshift((v & 0x7f) | 0x80);
    out.push(...b);
  }
  return Uint8Array.from(out);
}

const EC_PUBLIC_KEY = "1.2.840.10045.2.1";
const P256 = "1.2.840.10045.3.1.7";

/** The key's SubjectPublicKeyInfo, DER. */
export function spki(key: CosePublicKey): Uint8Array {
  const algorithm = key.kty === "AKP"
    ? der(0x30, der(0x06, oidBytes(key.params.oid)))
    : der(0x30, concat(der(0x06, oidBytes(EC_PUBLIC_KEY)), der(0x06, oidBytes(P256))));
  const point = key.kty === "AKP" ? key.pub : concat(Uint8Array.of(0x04), key.x, key.y);
  return der(0x30, concat(algorithm, der(0x03, concat(Uint8Array.of(0), point))));
}

/** SHA-256 of the key's SPKI DER, lowercase hex. */
export async function spkiFingerprint(key: CosePublicKey): Promise<string> {
  return hex(await sha256(spki(key)));
}
