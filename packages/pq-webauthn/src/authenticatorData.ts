// authenticatorData (WebAuthn Level 3, section 6.1): rpIdHash (32) | flags (1) | signCount (4, big-endian)
// | attestedCredentialData (when AT) | extensions (CBOR, when ED). The flags this library reads:
//   UP 0x01 user present, UV 0x04 user verified, BE 0x08 backup eligible, BS 0x10 backed up,
//   AT 0x40 attested credential data, ED 0x80 extensions.

import { decodeFirst } from "./cbor.js";
import { PqWebAuthnError } from "./errors.js";

export interface AuthenticatorFlags { up: boolean; uv: boolean; be: boolean; bs: boolean; at: boolean; ed: boolean }

export interface AttestedCredential {
  aaguid: Uint8Array;
  credentialId: Uint8Array;
  /** The credential's COSE public key, exactly the bytes the authenticator wrote. */
  publicKey: Uint8Array;
}

export interface AuthenticatorData {
  rpIdHash: Uint8Array;
  flags: AuthenticatorFlags;
  signCount: number;
  attested?: AttestedCredential;
}

const bad = (m: string) => new PqWebAuthnError("bad-authenticator-data", m);

export function parseAuthenticatorData(b: Uint8Array): AuthenticatorData {
  if (b.length < 37) throw bad(`authenticatorData is ${b.length} bytes; at least 37 are needed`);
  const f = b[32]!;
  const flags: AuthenticatorFlags = { up: !!(f & 0x01), uv: !!(f & 0x04), be: !!(f & 0x08), bs: !!(f & 0x10), at: !!(f & 0x40), ed: !!(f & 0x80) };
  // WebAuthn section 6.1.3: BS set without BE is invalid.
  if (flags.bs && !flags.be) throw bad("the backed-up flag (BS) is set without backup eligibility (BE)");
  const signCount = ((b[33]! << 24) >>> 0) + (b[34]! << 16) + (b[35]! << 8) + b[36]!;
  let pos = 37;
  let attested: AttestedCredential | undefined;
  if (flags.at) {
    if (b.length < pos + 18) throw bad("attested credential data is cut short");
    const aaguid = b.slice(pos, pos + 16);
    const idLen = (b[pos + 16]! << 8) | b[pos + 17]!;
    pos += 18;
    if (idLen > 1023 || b.length < pos + idLen) throw bad("the credential id is cut short or longer than 1023 bytes");
    const credentialId = b.slice(pos, pos + idLen);
    pos += idLen;
    const { end } = decodeFirst(b.subarray(pos));
    attested = { aaguid, credentialId, publicKey: b.slice(pos, pos + end) };
    pos += end;
  }
  if (flags.ed) {
    if (pos >= b.length) throw bad("the extensions flag (ED) is set but there are no extensions");
    pos += decodeFirst(b.subarray(pos)).end;
  }
  if (pos !== b.length) throw bad(`${b.length - pos} unexpected byte(s) at the end of authenticatorData`);
  return { rpIdHash: b.slice(0, 32), flags, signCount, ...(attested ? { attested } : {}) };
}
