// A software post-quantum passkey (4 Dec): the JSON a phone would hand the page the day its platform makes ML-DSA
// passkeys, built exactly as RFC 9964 puts the key in COSE (kty 7 AKP, alg -48/-49/-50, pub at label -1) and as
// WebAuthn signs (authenticatorData ‖ SHA-256(clientDataJSON)), with attestation "none". The key is made here with
// @noble/post-quantum; its SPKI (the fingerprint the phone shows) is written out by hand from RFC 9881, independently
// of src/passkey/mlDsa.ts. `cose` rewrites the COSE key before it is sent, to play a key that is not what it says.

import { createHash, randomBytes, sign as cryptoSign, type KeyObject } from "node:crypto";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import type { Ceremony } from "../../src/redteam/authenticator.js";

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();
const b64url = (data: Uint8Array) => Buffer.from(data).toString("base64url");
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

/** Per COSE algorithm: the noble signer and the DER head of the key's SubjectPublicKeyInfo (RFC 9881: OID, no parameters, BIT STRING). */
export const PQ = {
  [-48]: { lib: ml_dsa44, spkiHead: "30820532300b06096086480165030403110382052100" },
  [-49]: { lib: ml_dsa65, spkiHead: "308207b2300b0609608648016503040312038207a100" },
  [-50]: { lib: ml_dsa87, spkiHead: "30820a32300b060960864801650304031303820a2100" },
} as const;
export type PqAlg = keyof typeof PQ;

export class PqAuthenticator {
  readonly credentialId = b64url(randomBytes(16));
  readonly publicKey: Uint8Array;
  private readonly secretKey: Uint8Array;
  /** SHA-256 of the key's SPKI DER: what the phone shows as the new passkey's fingerprint. */
  readonly spkiSha256: string;
  readonly deviceBound: boolean;

  constructor(readonly alg: PqAlg = -49, private readonly o: {
    deviceBound?: boolean; cose?: (m: Map<number, unknown>) => Map<number, unknown>; fmt?: string;
    /** A hardware security key: its AAGUID, reported as cross-platform, and packed attestation with this chain and key (ES256). */
    aaguid?: string; attest?: { x5c: Buffer[]; key: KeyObject; alg?: number; selfAttest?: boolean };
  } = {}) {
    const { publicKey, secretKey } = PQ[alg].lib.keygen(randomBytes(32));
    this.publicKey = publicKey;
    this.secretKey = secretKey;
    this.deviceBound = o.deviceBound === true;
    this.spkiSha256 = sha256(Buffer.concat([Buffer.from(PQ[alg].spkiHead, "hex"), publicKey])).toString("hex");
  }

  /** The COSE_Key (RFC 9964): kty AKP (7), alg, pub; or as `cose` rewrites it. */
  coseKey(): Uint8Array {
    const m = new Map<number, unknown>([[1, 7], [3, this.alg], [-1, this.publicKey]]);
    return isoCBOR.encode((this.o.cose ? this.o.cose(m) : m) as never);
  }

  private flags(c: Ceremony, extra = 0): number {
    return 0x01 | (c.userVerified === false ? 0 : 0x04) | (this.deviceBound ? 0 : 0x08 | 0x10) | extra;
  }

  /** What navigator.credentials.create() returns, serialised as the page sends it. */
  register(c: Ceremony): RegistrationResponseJSON {
    const credId = Buffer.from(this.credentialId, "base64url");
    const idLen = Buffer.alloc(2);
    idLen.writeUInt16BE(credId.length);
    const aaguid = this.o.aaguid ? Buffer.from(this.o.aaguid.replace(/-/g, ""), "hex") : Buffer.alloc(16);
    const authData = Buffer.concat([sha256(c.rpId), Buffer.from([this.flags(c, 0x40)]), u32(c.counter ?? 0), aaguid, idLen, credId, Buffer.from(this.coseKey())]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: c.challenge, origin: c.origin, crossOrigin: false }));
    let attStmt = new Map<string, unknown>();
    if (this.o.attest) {
      const sig = cryptoSign("sha256", Buffer.concat([authData, sha256(clientDataJSON)]), this.o.attest.key);
      attStmt = new Map<string, unknown>([["alg", this.o.attest.alg ?? -7], ["sig", new Uint8Array(sig)], ...(this.o.attest.selfAttest ? [] : [["x5c", this.o.attest.x5c.map((b) => new Uint8Array(b))] as [string, unknown]])]);
    }
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", this.o.fmt ?? (this.o.attest ? "packed" : "none")], ["attStmt", attStmt], ["authData", authData]]) as never);
    const external = this.o.aaguid !== undefined;
    return {
      id: this.credentialId, rawId: this.credentialId, type: "public-key",
      response: { clientDataJSON: b64url(clientDataJSON), attestationObject: b64url(attestationObject), transports: external ? ["usb", "nfc"] : ["internal", "hybrid"] },
      clientExtensionResults: {}, authenticatorAttachment: external ? "cross-platform" : "platform",
    };
  }

  /** What navigator.credentials.get() returns: an ML-DSA signature over authenticatorData ‖ SHA-256(clientDataJSON). */
  sign(c: Ceremony): AuthenticationResponseJSON {
    const authData = Buffer.concat([sha256(c.rpId), Buffer.from([this.flags(c)]), u32(c.counter ?? 0)]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: c.challenge, origin: c.origin, crossOrigin: false }));
    const signature = PQ[this.alg].lib.sign(Buffer.concat([authData, sha256(clientDataJSON)]), this.secretKey);
    return {
      id: this.credentialId, rawId: this.credentialId, type: "public-key",
      response: { clientDataJSON: b64url(clientDataJSON), authenticatorData: b64url(authData), signature: b64url(signature) },
      clientExtensionResults: {}, authenticatorAttachment: "platform",
    };
  }
}
