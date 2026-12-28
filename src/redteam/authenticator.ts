// A software WebAuthn authenticator (P-256, ES256, attestation "none") that produces the same JSON a phone's passkey
// hands the page. The tests use it to play the CFO's phone; the red team (src/redteam) uses it as the attacker's own
// key. Every field it signs can be set wrong on purpose: origin, rpId, challenge, counter, user verification.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();
const b64url = (data: Uint8Array) => Buffer.from(data).toString("base64url");
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_BE = 0x08;
const FLAG_BS = 0x10;
const FLAG_AT = 0x40;

/**
 * What a browser writes into clientDataJSON when the passkey signs through Secure Payment Confirmation (SPC, W3C;
 * src/passkey/spc.ts): the `payment` member, in the order Chromium writes it (content/browser/webauth/client_data_json.cc).
 */
export interface SpcClientPayment {
  rpId: string;
  topOrigin: string;
  payeeName?: string;
  payeeOrigin?: string;
  total: { value: string; currency: string };
  instrument: { icon: string; displayName: string; details?: string };
  [more: string]: unknown;
}

export interface Ceremony {
  /** base64url, exactly as the page passes it in the options. */
  challenge: string;
  origin: string;
  rpId: string;
  userVerified?: boolean;
  counter?: number;
}

export class FakeAuthenticator {
  readonly credentialId: string;
  private readonly privateKey: KeyObject;
  private readonly cosePublicKey: Uint8Array;
  /** sha256 of the public key as SPKI DER: what the phone shows as the new passkey's fingerprint. */
  readonly spkiSha256: string;
  /** The public key as a JWK (P-256): what a receipt carries so anyone can check a signature offline. */
  readonly publicJwk: { kty: "EC"; crv: "P-256"; x: string; y: string };

  /** Not backup eligible (no BE or BS flag): a key bound to its device, as a security key is (30 Nov, device-bound keys). */
  readonly deviceBound: boolean;
  /** The authenticator model's AAGUID it registers with (all zeros, as attestation "none" gives, unless set). */
  readonly aaguid: string;

  /** "platform" plays a phone's passkey (Face ID); "cross-platform" a security key (USB or NFC, such as a YubiKey). */
  /**
   * `key`: a key this authenticator held before (exportKey()), so a throwaway test key can be used again across runs
   * (the partner notaries' conformance kit, src/notary/conformance.ts); a fresh key otherwise.
   */
  constructor(readonly attachment: "platform" | "cross-platform" = "platform", o: { deviceBound?: boolean; aaguid?: string; key?: { pkcs8: string; credentialId: string } } = {}) {
    this.deviceBound = o.deviceBound === true;
    this.aaguid = o.aaguid ?? "00000000-0000-0000-0000-000000000000";
    const { privateKey, publicKey } = o.key
      ? (() => { const k = createPrivateKey({ key: Buffer.from(o.key.pkcs8, "base64url"), format: "der", type: "pkcs8" }); return { privateKey: k, publicKey: createPublicKey(k) }; })()
      : generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = privateKey;
    this.spkiSha256 = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex");
    const jwk = publicKey.export({ format: "jwk" });
    this.publicJwk = { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! };
    // COSE_Key for ES256: kty EC2 (2), alg ES256 (-7), crv P-256 (1), x, y.
    this.cosePublicKey = isoCBOR.encode(new Map<number, number | Uint8Array>([
      [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")],
    ]));
    this.credentialId = o.key?.credentialId ?? b64url(randomBytes(16));
  }

  /** The private key (PKCS#8 DER, base64url) and credential id, to load it again: test keys only. */
  exportKey(): { pkcs8: string; credentialId: string } {
    return { pkcs8: this.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"), credentialId: this.credentialId };
  }

  /** The public key as SubjectPublicKeyInfo DER, base64url (what a notary pins). */
  spki(): string {
    return createPublicKey(this.privateKey).export({ format: "der", type: "spki" }).toString("base64url");
  }

  private flags(c: Ceremony, extra = 0, backupEligible = !this.deviceBound): number {
    return FLAG_UP | (c.userVerified === false ? 0 : FLAG_UV) | (backupEligible ? FLAG_BE | FLAG_BS : 0) | extra;
  }

  /** What navigator.credentials.create() returns, serialised as the page sends it. */
  register(c: Ceremony): RegistrationResponseJSON {
    const credId = Buffer.from(this.credentialId, "base64url");
    const idLen = Buffer.alloc(2);
    idLen.writeUInt16BE(credId.length);
    const authData = Buffer.concat([
      sha256(c.rpId), Buffer.from([this.flags(c, FLAG_AT)]), u32(c.counter ?? 0),
      Buffer.from(this.aaguid.replace(/-/g, ""), "hex"), idLen, credId, Buffer.from(this.cosePublicKey),
    ]);
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]) as never);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: c.challenge, origin: c.origin, crossOrigin: false }));
    return {
      id: this.credentialId, rawId: this.credentialId, type: "public-key",
      response: { clientDataJSON: b64url(clientDataJSON), attestationObject: b64url(attestationObject), transports: this.attachment === "platform" ? ["internal", "hybrid"] : ["usb", "nfc"] },
      clientExtensionResults: {}, authenticatorAttachment: this.attachment,
    };
  }

  /**
   * What navigator.credentials.get() returns, serialised as the page sends it. With `payment`, what a browser's Secure
   * Payment Confirmation dialog returns instead (PaymentResponse.details): clientDataJSON of type "payment.get" with the
   * payee, total and instrument the browser showed. `type` sets any other type, to test a refusal; so do `backupEligible`
   * (the BE flag of this one signature, whatever the key registered with) and `clientData` (the exact bytes signed as
   * clientDataJSON, made from the honest text).
   */
  sign(c: Ceremony & { userHandle?: string; payment?: SpcClientPayment; type?: string; backupEligible?: boolean; clientData?: (honest: string) => Uint8Array }): AuthenticationResponseJSON {
    const authData = Buffer.concat([sha256(c.rpId), Buffer.from([this.flags(c, 0, c.backupEligible)]), u32(c.counter ?? 0)]);
    const type = c.type ?? (c.payment ? "payment.get" : "webauthn.get");
    const honest = JSON.stringify({ type, challenge: c.challenge, origin: c.origin, crossOrigin: false, ...(c.payment ? { payment: c.payment } : {}) });
    const clientDataJSON = Buffer.from(c.clientData?.(honest) ?? Buffer.from(honest));
    const signature = sign("sha256", Buffer.concat([authData, sha256(clientDataJSON)]), this.privateKey);
    return {
      id: this.credentialId, rawId: this.credentialId, type: "public-key",
      response: {
        clientDataJSON: b64url(clientDataJSON), authenticatorData: b64url(authData), signature: b64url(signature),
        ...(c.userHandle ? { userHandle: c.userHandle } : {}),
      },
      clientExtensionResults: {}, authenticatorAttachment: this.attachment,
    };
  }
}
