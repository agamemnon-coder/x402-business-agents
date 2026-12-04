// A post-quantum leg for the server's tests, made with the Purser PQ Authenticator's own byte layer
// (pq-authenticator/src/core/webauthn.ts): ML-DSA-65 or -87, attestation "none", its AAGUID, the purser-uv extension.
// `uv` plays how it was unlocked (prf, pin, tpm, or none said); `aaguid` plays another authenticator.
import { createHash, randomBytes } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { b64u } from "../../pq-authenticator/src/core/bytes.js";
import { assertionInput, ML_DSA, registration, type MlDsaAlg, type UvMethod } from "../../pq-authenticator/src/core/webauthn.js";

export class SoftLeg {
  readonly seed = new Uint8Array(randomBytes(32));
  readonly credentialId = new Uint8Array(randomBytes(19));
  readonly id = b64u(this.credentialId);
  readonly publicKey: Uint8Array;
  readonly spkiSha256: string;
  private count = 0;

  constructor(readonly alg: MlDsaAlg = -49, private readonly o: { uv?: UvMethod | null; aaguid?: string } = {}) {
    this.publicKey = ML_DSA[alg].lib.keygen(this.seed).publicKey;
    this.spkiSha256 = createHash("sha256").update(Buffer.concat([ML_DSA[alg].spkiHead, this.publicKey])).digest("hex");
  }

  async register(c: { challenge: string; origin: string; rpId: string }): Promise<RegistrationResponseJSON> {
    const m = await registration({ alg: this.alg, publicKey: this.publicKey, credentialId: this.credentialId, rpId: c.rpId, origin: c.origin, challenge: Buffer.from(c.challenge, "base64url"), uv: this.o.uv ?? "prf", ...(this.o.aaguid ? { aaguid: this.o.aaguid } : {}) });
    return { id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
      response: { clientDataJSON: b64u(m.clientDataJSON), attestationObject: b64u(m.attestationObject), transports: ["internal"] } };
  }

  async sign(c: { challenge: string; origin: string; rpId: string }): Promise<AuthenticationResponseJSON> {
    const uv = this.o.uv === undefined ? "prf" : this.o.uv;
    const input = await assertionInput({ rpId: c.rpId, origin: c.origin, challenge: Buffer.from(c.challenge, "base64url"), signCount: ++this.count, uv: uv ?? "prf" });
    let authData = input.authenticatorData, message = input.message;
    if (uv === null) {
      // No purser-uv said: the authenticator data without the extension (ED off), as another ML-DSA authenticator signs.
      authData = Uint8Array.from(authData.subarray(0, 37));
      authData[32] = authData[32]! & ~0x80;
      message = Buffer.concat([authData, createHash("sha256").update(input.clientDataJSON).digest()]);
    }
    const { secretKey } = ML_DSA[this.alg].lib.keygen(this.seed);
    const signature = ML_DSA[this.alg].lib.sign(message, secretKey);
    return { id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
      response: { clientDataJSON: b64u(input.clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature) } };
  }
}
