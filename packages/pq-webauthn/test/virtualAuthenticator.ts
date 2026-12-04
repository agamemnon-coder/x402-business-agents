// A software authenticator for the package's tests, built as Purser's test/support/pqAuthenticator.ts builds one and
// independently of the package's own code: CBOR from @simplewebauthn's encoder, ES256 from node:crypto, ML-DSA from
// @noble/post-quantum, attestation "none". `cose` rewrites the COSE key before it is sent, to play a key that is not
// what it says; `flags` and `clientData` do the same for the flags byte and clientDataJSON.

import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";

export interface Ceremony { challenge: string; origin: string; rpId: string; counter?: number; userVerified?: boolean; crossOrigin?: boolean; type?: string }

const sha256 = (d: Uint8Array | string) => createHash("sha256").update(d).digest();
const b64url = (d: Uint8Array) => Buffer.from(d).toString("base64url");
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

const ML = { [-48]: ml_dsa44, [-49]: ml_dsa65, [-50]: ml_dsa87 } as const;
export type Alg = -7 | -48 | -49 | -50;

export class VirtualAuthenticator {
  readonly credentialId = b64url(randomBytes(16));
  private readonly ec?: { privateKey: KeyObject; x: Buffer; y: Buffer };
  private readonly pq?: { publicKey: Uint8Array; secretKey: Uint8Array };

  constructor(readonly alg: Alg = -49, private readonly o: { cose?: (m: Map<number, unknown>) => Map<number, unknown>; fmt?: string; flags?: (f: number) => number } = {}) {
    if (alg === -7) {
      const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
      const jwk = publicKey.export({ format: "jwk" });
      this.ec = { privateKey, x: Buffer.from(jwk.x!, "base64url"), y: Buffer.from(jwk.y!, "base64url") };
    } else {
      this.pq = ML[alg].keygen(randomBytes(32));
    }
  }

  get publicKeyBytes(): Uint8Array {
    return this.pq ? this.pq.publicKey : Buffer.concat([Buffer.from([4]), this.ec!.x, this.ec!.y]);
  }

  coseKey(): Uint8Array {
    const m = this.pq
      ? new Map<number, unknown>([[1, 7], [3, this.alg], [-1, this.pq.publicKey]])
      : new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, this.ec!.x], [-3, this.ec!.y]]);
    return isoCBOR.encode((this.o.cose ? this.o.cose(m) : m) as never);
  }

  private flags(c: Ceremony, extra = 0): number {
    const f = 0x01 | (c.userVerified === false ? 0 : 0x04) | 0x08 | 0x10 | extra;
    return this.o.flags ? this.o.flags(f) : f;
  }

  private clientData(c: Ceremony, type: string): Buffer {
    return Buffer.from(JSON.stringify({ type: c.type ?? type, challenge: c.challenge, origin: c.origin, crossOrigin: c.crossOrigin ?? false }));
  }

  /** Signs bytes as this credential: DER ECDSA for ES256, pure ML-DSA (empty context) otherwise. */
  signBytes(data: Uint8Array): Uint8Array {
    if (this.pq) return ML[this.alg as -48 | -49 | -50].sign(data, this.pq.secretKey);
    return createSign("SHA256").update(data).sign(this.ec!.privateKey);
  }

  register(c: Ceremony) {
    const credId = Buffer.from(this.credentialId, "base64url");
    const idLen = Buffer.alloc(2);
    idLen.writeUInt16BE(credId.length);
    const authData = Buffer.concat([sha256(c.rpId), Buffer.from([this.flags(c, 0x40)]), u32(c.counter ?? 0), Buffer.alloc(16), idLen, credId, Buffer.from(this.coseKey())]);
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", this.o.fmt ?? "none"], ["attStmt", new Map()], ["authData", authData]]) as never);
    return { id: this.credentialId, response: { clientDataJSON: b64url(this.clientData(c, "webauthn.create")), attestationObject: b64url(attestationObject) } };
  }

  sign(c: Ceremony) {
    const authData = Buffer.concat([sha256(c.rpId), Buffer.from([this.flags(c)]), u32(c.counter ?? 0)]);
    const clientDataJSON = this.clientData(c, "webauthn.get");
    const signature = this.signBytes(Buffer.concat([authData, sha256(clientDataJSON)]));
    return { id: this.credentialId, response: { clientDataJSON: b64url(clientDataJSON), authenticatorData: b64url(authData), signature: b64url(signature) } };
  }
}
