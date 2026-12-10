// A native ML-DSA-65 passkey (RFC 9964, COSE alg -49, key type AKP) as a standard authenticator makes it, for the
// server's tests: a security key or a password manager that supports ML-DSA itself, with no Purser extension. Its key
// pair is one of the repository's own NIST ACVP ML-DSA-65 key-generation vectors (test/fixtures/pq-vectors/), checked
// against the vector's public key; attestation "none"; its maker's AAGUID (not one of Purser's); and no "purser-uv"
// authenticator extension: the authenticator data carries only the standard flags, the UV flag being its own word for
// user verification. `uv: false` plays one that did not verify the user; `synced: true` one whose credential may be
// backed up (BE, as a synced password manager's passkey says).
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { b64u } from "../../pq-authenticator/src/core/bytes.js";
import { attestationObjectNone, authenticatorData, clientDataJSON, FLAG, ML_DSA } from "../../pq-authenticator/src/core/webauthn.js";

/** A maker's AAGUID that is none of Purser's (src/passkey/pqLegGuard.ts PQ_LEG_KINDS). */
export const NATIVE_AAGUID = "d548826e-79b4-db40-a3d8-11116f7e8349";

interface KeyGenCase { tcId: number; seed: string; pk: string }

/** The ML-DSA-65 key-generation cases of the committed ACVP vectors. */
export function mlDsa65KeyGenVectors(): KeyGenCase[] {
  const file = join(new URL("../..", import.meta.url).pathname, "test/fixtures/pq-vectors/acvp-ml-dsa-keygen.json");
  const d = JSON.parse(readFileSync(file, "utf8")) as { testGroups: { parameterSet: string; tests: KeyGenCase[] }[] };
  return d.testGroups.find((g) => g.parameterSet === "ML-DSA-65")!.tests;
}

export class NativeMlDsaLeg {
  readonly alg = -49 as const;
  readonly seed: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly credentialId = new Uint8Array(randomBytes(16));
  readonly id = b64u(this.credentialId);
  readonly spkiSha256: string;
  private count = 0;

  constructor(vector = 0, private readonly o: { uv?: boolean; synced?: boolean; aaguid?: string } = {}) {
    const v = mlDsa65KeyGenVectors()[vector]!;
    this.seed = Uint8Array.from(Buffer.from(v.seed, "hex"));
    this.publicKey = ML_DSA[-49].lib.keygen(this.seed).publicKey;
    // The key pair is the vector's: the library's key from its seed is the vector's public key, byte for byte.
    if (Buffer.from(this.publicKey).toString("hex").toUpperCase() !== v.pk.toUpperCase()) throw new Error(`ACVP ML-DSA-65 keyGen case ${v.tcId}: the public key differs`);
    this.spkiSha256 = createHash("sha256").update(Buffer.concat([ML_DSA[-49].spkiHead, this.publicKey])).digest("hex");
  }

  /** The standard flags: UP, UV unless `uv: false`, BE and BS when `synced`; never an extension. */
  private flagged(authData: Uint8Array): Uint8Array {
    const a = Uint8Array.from(authData);
    if (this.o.uv === false) a[32] = a[32]! & ~FLAG.UV;
    if (this.o.synced) a[32] = a[32]! | FLAG.BE | FLAG.BS;
    return a;
  }

  async register(c: { challenge: string; origin: string; rpId: string }): Promise<RegistrationResponseJSON> {
    const authData = this.flagged(await authenticatorData({ rpId: c.rpId, flags: FLAG.UP | FLAG.UV, signCount: 0, attested: { alg: -49, credentialId: this.credentialId, publicKey: this.publicKey, aaguid: this.o.aaguid ?? NATIVE_AAGUID } }));
    const cd = clientDataJSON("webauthn.create", Buffer.from(c.challenge, "base64url"), c.origin);
    return { id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "cross-platform",
      response: { clientDataJSON: b64u(cd), attestationObject: b64u(attestationObjectNone(authData)), transports: ["usb"] } };
  }

  async sign(c: { challenge: string; origin: string; rpId: string }): Promise<AuthenticationResponseJSON> {
    const authData = this.flagged(await authenticatorData({ rpId: c.rpId, flags: FLAG.UP | FLAG.UV, signCount: ++this.count }));
    const cd = clientDataJSON("webauthn.get", Buffer.from(c.challenge, "base64url"), c.origin);
    const message = Buffer.concat([authData, createHash("sha256").update(cd).digest()]);
    const signature = ML_DSA[-49].lib.sign(message, ML_DSA[-49].lib.keygen(this.seed).secretKey);
    return { id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "cross-platform",
      response: { clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(signature) } };
  }
}
