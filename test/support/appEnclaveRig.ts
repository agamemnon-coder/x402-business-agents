// A stand-in for Apple App Attest and for Purser's iOS app (src/passkey/appAttest.ts, src/passkey/appEnclave.ts;
// docs/security/app-enclave.md), for the tests only: a self-signed App Attest root and intermediate (ECDSA P-384, as
// Apple's), credential certificates (P-256) carrying the nonce extension, attestation objects and assertions laid out
// as Apple documents them, and an "app" whose ML-DSA-65 key stands in for the Secure Enclave's (@noble/post-quantum).
// Every key is made here at run time; none is written down, and the test root is passed to the verifier by the tests
// alone (AppAttestPolicy.roots): production trusts Apple's root only. Apple's own sample attestation is the committed
// fixture test/fixtures/app-attest/apple-sample-attestation.json.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { APP_ATTEST_AAGUID, APP_ATTEST_NONCE_OID, type AppAttestEnvironment } from "../../src/passkey/appAttest.js";
import { APP_BIND_TAG, appLegId, appOrigin } from "../../src/passkey/appEnclave.js";
import { APP_ATTEST_EXTENSION } from "../../src/passkey/appEnclaveCheck.js";

// --- A minimal DER writer ----------------------------------------------------------------------------------------------
function len(n: number): Uint8Array {
  if (n < 0x80) return Uint8Array.of(n);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}
const tlv = (tag: number, ...parts: Uint8Array[]): Uint8Array => { const body = Buffer.concat(parts); return new Uint8Array(Buffer.concat([Uint8Array.of(tag), len(body.length), body])); };
const seq = (...p: Uint8Array[]) => tlv(0x30, ...p);
const set = (...p: Uint8Array[]) => tlv(0x31, ...p);
const ctx = (n: number, ...p: Uint8Array[]) => tlv(0xa0 + n, ...p);
const int = (n: number) => tlv(0x02, Uint8Array.of(n));
const octets = (b: Uint8Array) => tlv(0x04, b);
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const bool = (b: boolean) => tlv(0x01, Uint8Array.of(b ? 0xff : 0));
function oid(dotted: string): Uint8Array {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const out = [a! * 40 + b!];
  for (const v of rest) {
    const arc = [v & 0x7f];
    for (let x = Math.floor(v / 128); x > 0; x = Math.floor(x / 128)) arc.unshift(0x80 | (x & 0x7f));
    out.push(...arc);
  }
  return tlv(0x06, Uint8Array.from(out));
}
const time = (d: Date) => tlv(0x17, Buffer.from(`${d.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));
const ECDSA_SHA384 = seq(oid("1.2.840.10045.4.3.3"));
const name = (cn: string) => seq(set(seq(oid("2.5.4.3"), utf8(cn))), set(seq(oid("2.5.4.10"), utf8("Test Attest Inc."))));

function cert(c: { serial: number; issuer: string; subject: string; publicKey: KeyObject; signer: KeyObject; ca: boolean; extensions?: [string, Uint8Array][]; notBefore: Date; notAfter: Date }): Uint8Array {
  const exts: Uint8Array[] = [seq(oid("2.5.29.19"), bool(true), octets(c.ca ? seq(bool(true)) : seq()))];
  for (const [o, v] of c.extensions ?? []) exts.push(seq(oid(o), octets(v)));
  const tbs = seq(ctx(0, int(2)), int(c.serial), ECDSA_SHA384, name(c.issuer), seq(time(c.notBefore), time(c.notAfter)), name(c.subject),
    new Uint8Array(c.publicKey.export({ type: "spki", format: "der" })), ctx(3, seq(...exts)));
  return seq(tbs, ECDSA_SHA384, tlv(0x03, Uint8Array.of(0), new Uint8Array(sign("sha384", tbs, c.signer))));
}
const pem = (der: Uint8Array) => `-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`;
const sha256 = (...p: Uint8Array[]) => { const h = createHash("sha256"); for (const x of p) h.update(x); return h.digest(); };

/** A test App Attest CA: a self-signed P-384 root and a P-384 intermediate (valid 2025 to 2030). */
export class TestAppAttestCa {
  private readonly root = generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  private readonly ca = generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  readonly rootDer: Uint8Array;
  readonly caDer: Uint8Array;
  readonly rootPem: string;
  constructor(readonly validity = { notBefore: new Date("2025-01-01T00:00:00Z"), notAfter: new Date("2030-01-01T00:00:00Z") }) {
    this.rootDer = cert({ serial: 1, issuer: "Test App Attestation Root CA", subject: "Test App Attestation Root CA", publicKey: this.root.publicKey, signer: this.root.privateKey, ca: true, ...validity });
    this.caDer = cert({ serial: 2, issuer: "Test App Attestation Root CA", subject: "Test App Attestation CA 1", publicKey: this.ca.publicKey, signer: this.root.privateKey, ca: true, ...validity });
    this.rootPem = pem(this.rootDer);
  }
  /** A credential certificate for `key` carrying `nonce` (Apple's extension 1.2.840.113635.100.8.2). */
  credCert(key: KeyObject, nonce: Uint8Array, o: { notAfter?: Date } = {}): Uint8Array {
    return cert({ serial: 3, issuer: "Test App Attestation CA 1", subject: "App Attest key", publicKey: key, signer: this.ca.privateKey, ca: false,
      extensions: [[APP_ATTEST_NONCE_OID, seq(ctx(1, octets(nonce)))]], notBefore: this.validity.notBefore, notAfter: o.notAfter ?? this.validity.notAfter });
  }
}

/** The bytes CryptoKit's leg writes as purser-uv: CBOR {"purser-uv": "secure-enclave"}. */
export const UV_EXTENSION_BYTES = Buffer.from(isoCBOR.encode(new Map([["purser-uv", "secure-enclave"]]) as never));

/**
 * Purser's iOS app, played: an App Attest key (P-256) the CA attests, and the ML-DSA-65 leg (the Secure Enclave's,
 * here @noble/post-quantum's). `appId` and `env` are what its attestations say.
 */
export class SoftAppEnclave {
  readonly seed = new Uint8Array(randomBytes(32));
  readonly publicKey: Uint8Array;
  readonly id: string;
  readonly attestKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  readonly keyId: string;
  /** App Attest's counter (Apple keeps it with the key); the leg's signed counter is this one. */
  counter = 0;

  constructor(readonly ca: TestAppAttestCa, readonly appId = "ABCDE12345.com.purser.approve", readonly env: AppAttestEnvironment = "production") {
    this.publicKey = ml_dsa65.keygen(this.seed).publicKey;
    this.id = appLegId(this.publicKey);
    const jwk = this.attestKey.publicKey.export({ format: "jwk" });
    this.keyId = sha256(Buffer.concat([Uint8Array.of(4), Buffer.from(String(jwk.x), "base64url"), Buffer.from(String(jwk.y), "base64url")])).toString("base64");
  }

  get origin(): string { return appOrigin(this.appId); }

  /** The attested client data's bytes, as the Swift reference writes them. */
  bindClientData(w: { challenge: string; rpId: string; partner: string }, o: { publicKey?: Uint8Array; credentialId?: string } = {}): Buffer {
    const pub = o.publicKey ?? this.publicKey;
    return Buffer.from(JSON.stringify({ purser: APP_BIND_TAG, challenge: w.challenge, rp_id: w.rpId, partner: w.partner, credential_id: o.credentialId ?? appLegId(pub), alg: -49, public_key_sha256: sha256(pub).toString("hex") }), "utf8");
  }

  /** An App Attest attestation object over `clientDataHash`, as attestKey returns it. */
  attestation(clientDataHash: Uint8Array, o: { appId?: string; env?: AppAttestEnvironment; counter?: number; nonce?: Uint8Array; extensions?: Map<string, unknown> } = {}): Buffer {
    const jwk = this.attestKey.publicKey.export({ format: "jwk" });
    const cose = Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(String(jwk.x), "base64url")], [-3, Buffer.from(String(jwk.y), "base64url")]]) as never));
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(o.counter ?? 0);
    const keyId = Buffer.from(this.keyId, "base64");
    const authData = Buffer.concat([sha256(Buffer.from(o.appId ?? this.appId)), Uint8Array.of(0x40), counter, APP_ATTEST_AAGUID[o.env ?? this.env], Uint8Array.of(0, 32), keyId, cose,
      ...(o.extensions ? [Buffer.from(isoCBOR.encode(o.extensions as never))] : [])]);
    const nonce = o.nonce ?? sha256(authData, clientDataHash);
    const credCert = this.ca.credCert(this.attestKey.publicKey, nonce);
    return Buffer.from(isoCBOR.encode(new Map<string, unknown>([["fmt", "apple-appattest"], ["attStmt", new Map<string, unknown>([["x5c", [credCert, this.ca.caDer]], ["receipt", Buffer.from("test receipt")]])], ["authData", authData]]) as never));
  }

  /** What the app sends to bind: key id, attestation, client data and the ML-DSA key (base64url). */
  bindRequest(w: { challenge: string; rpId: string; partner: string }, o: { attest?: Parameters<SoftAppEnclave["attestation"]>[1]; clientData?: Buffer; publicKey?: Uint8Array } = {}) {
    const clientData = o.clientData ?? this.bindClientData(w);
    return { key_id: this.keyId, attestation: this.attestation(sha256(clientData), o.attest).toString("base64url"), client_data: clientData.toString("base64url"), public_key: Buffer.from(o.publicKey ?? this.publicKey).toString("base64url") };
  }

  /** An App Attest assertion over `clientData` at `counter` (the next one by default). */
  appAssertion(clientData: Uint8Array, counter = ++this.counter, appId = this.appId): Buffer {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(counter);
    const authData = Buffer.concat([sha256(Buffer.from(appId)), Uint8Array.of(0x00), c]);
    const signature = sign("sha256", sha256(authData, sha256(clientData)), this.attestKey.privateKey);
    return Buffer.from(isoCBOR.encode(new Map<string, unknown>([["signature", signature], ["authenticatorData", authData]]) as never));
  }

  /**
   * The leg's signature over `challenge`, WebAuthn-shaped exactly as apps/ios/PurserApproveKit writes it: client data
   * {type webauthn.get, challenge, origin ios:app-id:<App ID>}, authenticator data SHA-256(RP id) ‖ UP|UV|ED ‖ counter ‖
   * purser-uv, ML-DSA-65 over authenticatorData ‖ SHA-256(clientDataJSON); with an App Attest assertion over the same
   * client data unless `appAttest` is false. `counter` defaults to the App Attest counter the assertion uses.
   */
  sign(c: { challenge: string; rpId: string }, o: { appAttest?: boolean; counter?: number; attestCounter?: number; uv?: Buffer; seed?: Uint8Array } = {}): AuthenticationResponseJSON {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: c.challenge, origin: this.origin, crossOrigin: false }), "utf8");
    const attestCounter = o.appAttest === false ? 0 : (o.attestCounter ?? ++this.counter);
    const assertion = o.appAttest === false ? null : this.appAssertion(clientDataJSON, attestCounter);
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(o.counter ?? attestCounter);
    const authenticatorData = Buffer.concat([sha256(Buffer.from(c.rpId)), Uint8Array.of(0x85), counter, o.uv ?? UV_EXTENSION_BYTES]);
    const { secretKey } = ml_dsa65.keygen(o.seed ?? this.seed);
    const signature = ml_dsa65.sign(Buffer.concat([authenticatorData, sha256(clientDataJSON)]), secretKey);
    return {
      id: this.id, rawId: this.id, type: "public-key", authenticatorAttachment: "platform",
      clientExtensionResults: (assertion ? { [APP_ATTEST_EXTENSION]: { assertion: assertion.toString("base64url") } } : {}) as AuthenticationResponseJSON["clientExtensionResults"],
      response: { clientDataJSON: clientDataJSON.toString("base64url"), authenticatorData: authenticatorData.toString("base64url"), signature: Buffer.from(signature).toString("base64url") },
    };
  }

  /** The binding signature (counter 0, as the attestation's: no App Attest assertion at binding). */
  signBinding(c: { challenge: string; rpId: string }): AuthenticationResponseJSON {
    return this.sign(c, { appAttest: false, counter: 0 });
  }
}
