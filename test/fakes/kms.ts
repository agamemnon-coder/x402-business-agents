// Fakes of AWS KMS, Google Cloud KMS and a PKCS#11 token (src/crypto/signer/; docs/security/key-custody.md): in
// memory, no network, no real credential. Each holds real key pairs made here, answers the documented request and
// response shapes, checks the caller's authentication (AWS: the SigV4 signature, recomputed with the fake's own copy of
// a credential made at run time; Google: the bearer token), and can be told to misbehave: answer with another key id,
// another algorithm, a signature that does not verify, or a signature by another key.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createVerify, generateKeyPairSync, randomBytes, sign as nodeSign, type KeyObject } from "node:crypto";
import { p256 } from "@noble/curves/p256";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { sigV4Authorization, type AwsCredentials, type Fetch } from "../../src/crypto/signer/awsKms.js";
import { crc32c } from "../../src/crypto/signer/gcpKms.js";
import type { Pkcs11Mechanism, Pkcs11PublicKey, Pkcs11Session } from "../../src/crypto/signer/pkcs11.js";
import { rawFromSpki, spkiFromRaw, type SignatureAlgorithm } from "../../src/crypto/signer/signer.js";
const CLOUDKMS_SCOPE = "https://www.googleapis.com/auth/cloudkms";

export type Misbehaviour = null | "wrong-key-id" | "wrong-algorithm" | "bad-signature" | "other-key" | "bad-crc" | "short-plaintext";

// --- Symmetric keys (key-encryption keys for envelope encryption: src/crypto/kek/, docs/security/byok.md) ------------

/**
 * A symmetric KMS key: AES-256 made here, never shown. `state` is the key's (AWS: Enabled, Disabled, PendingDeletion;
 * Cloud KMS: a disabled or destroyed primary version); `allowed` false is a key policy or IAM binding that no longer
 * names Purser. Wrappings are AES-256-GCM under the key, bound to the context, as KMS binds them.
 */
export interface FakeSymmetricKey {
  key: Buffer; state: "Enabled" | "Disabled" | "PendingDeletion"; allowed: boolean;
  /**
   * AWS only: the key policy's condition "kms:EncryptionContext:purser:tenant" (docs/security/byok.md). Set, a request
   * whose context names another tenant is refused as AccessDenied before any cryptography, as KMS evaluates a policy.
   */
  tenant?: string;
  /** Which calls that condition covers (default both): a policy can condition GenerateDataKey and leave Decrypt open. */
  tenantOn?: ("GenerateDataKey" | "Decrypt")[];
  /** What the KMS says of it when it is asked (DescribeKey, cryptoKeys.get): what it is for, and whether its material came from outside. */
  usage?: "signing"; imported?: boolean;
}
export const fakeSymmetricKey = (): FakeSymmetricKey => ({ key: randomBytes(32), state: "Enabled", allowed: true });

function wrapUnder(k: FakeSymmetricKey, plain: Buffer, aad: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k.key, iv);
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([Buffer.of(1), iv, c.getAuthTag(), ct]);
}
function unwrapUnder(k: FakeSymmetricKey, blob: Buffer, aad: Buffer): Buffer | null {
  if (blob.length < 30 || blob[0] !== 1) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", k.key, blob.subarray(1, 13));
    d.setAAD(aad);
    d.setAuthTag(blob.subarray(13, 29));
    return Buffer.concat([d.update(blob.subarray(29)), d.final()]);
  } catch { return null; }
}
/** AWS binds the encryption context whatever the order of its pairs. */
const contextAad = (arn: string, ctx: unknown) => Buffer.from(`${arn}|${JSON.stringify(Object.entries((ctx ?? {}) as Record<string, string>).sort(([a], [b]) => (a < b ? -1 : 1)))}`);

const ML = { "ml-dsa-44": ml_dsa44, "ml-dsa-65": ml_dsa65, "ml-dsa-87": ml_dsa87 } as const;

/** A key pair of any algorithm the signers use, with a way to sign a message, a SHA-256 digest or an ML-DSA mu. */
export class FakeKey {
  readonly publicKey: Uint8Array;
  readonly #ed?: KeyObject;
  readonly #p256?: Uint8Array;
  readonly #ml?: Uint8Array;

  constructor(readonly algorithm: SignatureAlgorithm) {
    if (algorithm === "ed25519") {
      const { privateKey, publicKey } = generateKeyPairSync("ed25519");
      this.#ed = privateKey;
      this.publicKey = rawFromSpki("ed25519", new Uint8Array(publicKey.export({ format: "der", type: "spki" })));
    } else if (algorithm === "ecdsa-p256-sha256") {
      this.#p256 = p256.utils.randomPrivateKey();
      this.publicKey = p256.getPublicKey(this.#p256, false);
    } else {
      const kp = ML[algorithm].keygen(new Uint8Array(randomBytes(32)));
      this.#ml = kp.secretKey;
      this.publicKey = kp.publicKey;
    }
  }

  get spki(): Uint8Array { return spkiFromRaw(this.algorithm, this.publicKey); }
  get pem(): string { return `-----BEGIN PUBLIC KEY-----\n${Buffer.from(this.spki).toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END PUBLIC KEY-----\n`; }

  signMessage(message: Uint8Array, context?: Uint8Array): Uint8Array {
    if (this.#ed) return new Uint8Array(nodeSign(null, message, this.#ed));
    if (this.#p256) return this.signDigest(new Uint8Array(createHash("sha256").update(message).digest()));
    const alg = this.algorithm as keyof typeof ML;
    return ML[alg].sign(message, this.#ml!, { context: context ?? new Uint8Array(0) });
  }

  signDigest(digest: Uint8Array): Uint8Array { return p256.sign(digest, this.#p256!, { prehash: false }).toDERRawBytes(); }

  signMu(mu: Uint8Array): Uint8Array { return ML[this.algorithm as keyof typeof ML].internal.sign(mu, this.#ml!, { externalMu: true }); }

  /** The private key as a node KeyObject (Ed25519 and P-256), for the local provider's tests. */
  keyObject(): KeyObject {
    if (this.#ed) return this.#ed;
    const d = Buffer.from(this.#p256!);
    const pub = Buffer.from(this.publicKey);
    return createPrivateKey({ key: { kty: "EC", crv: "P-256", d: d.toString("base64url"), x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") }, format: "jwk" });
  }
}

/** A credential made at run time: never a literal, so no scanner, log or reader mistakes it for a real one. */
export function testCredentials(): AwsCredentials {
  return { accessKeyId: `AKIATEST${randomBytes(6).toString("hex").toUpperCase()}`, secretAccessKey: randomBytes(30).toString("base64"), sessionToken: randomBytes(24).toString("base64") };
}

type Res = { status: number; text(): Promise<string> };
const reply = (status: number, body: unknown): Res => ({ status, text: async () => JSON.stringify(body) });

// --- AWS KMS -------------------------------------------------------------------------------------------------------------

const AWS_SPEC: Record<SignatureAlgorithm, { spec: string; signing: string }> = {
  ed25519: { spec: "ECC_NIST_EDWARDS25519", signing: "ED25519_SHA_512" },
  "ecdsa-p256-sha256": { spec: "ECC_NIST_P256", signing: "ECDSA_SHA_256" },
  "ml-dsa-44": { spec: "ML_DSA_44", signing: "ML_DSA_SHAKE_256" },
  "ml-dsa-65": { spec: "ML_DSA_65", signing: "ML_DSA_SHAKE_256" },
  "ml-dsa-87": { spec: "ML_DSA_87", signing: "ML_DSA_SHAKE_256" },
};

export interface FakeAwsKms {
  fetch: Fetch;
  keys: Map<string, FakeKey>;
  /** Every request the fake received (headers and parsed body), for the tests to read. */
  requests: { target: string; headers: Record<string, string>; body: Record<string, unknown> }[];
  misbehave: Misbehaviour;
  /** Requests whose SigV4 signature the fake refused. */
  refusedAuth: number;
  /** Symmetric keys (key ARN -> key), for GenerateDataKey and Decrypt. */
  symmetric: Map<string, FakeSymmetricKey>;
}

export function fakeAwsKms(o: { region: string; credentials: AwsCredentials; now: () => Date }): FakeAwsKms {
  const host = `kms.${o.region}.amazonaws.com`;
  const self: FakeAwsKms = {
    keys: new Map(), requests: [], misbehave: null, refusedAuth: 0, symmetric: new Map(),
    fetch: async (url, init) => {
      const u = new URL(url);
      if (u.host !== host || init.method !== "POST" || u.pathname !== "/") return reply(404, { __type: "UnknownOperationException" });
      const h = init.headers;
      const target = h["x-amz-target"] ?? "";
      const body = (init.body ? JSON.parse(init.body) : {}) as Record<string, unknown>;
      self.requests.push({ target, headers: h, body });
      // Authenticate as AWS does: recompute the signature over the signed headers with the secret this fake knows.
      const auth = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([a-z0-9-]+)\/kms\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=[0-9a-f]{64}$/.exec(h.authorization ?? "");
      const signed = auth?.[4]!.split(";") ?? [];
      const amzDate = h["x-amz-date"] ?? "";
      const skew = Math.abs(Date.parse(`${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`) - o.now().getTime());
      const expected = auth && sigV4Authorization({
        method: "POST", canonicalUri: "/", headers: Object.fromEntries(signed.map((n) => [n, n === "host" ? host : h[n] ?? ""])), body: init.body ?? "",
        region: o.region, service: "kms", amzDate, credentials: o.credentials,
      });
      if (!auth || auth[1] !== o.credentials.accessKeyId || auth[3] !== o.region || !(skew <= 5 * 60_000) || expected !== h.authorization
        || !signed.includes("x-amz-target") || !signed.includes("x-amz-date") || (o.credentials.sessionToken && h["x-amz-security-token"] !== o.credentials.sessionToken)) {
        self.refusedAuth++;
        return reply(400, { __type: "com.amazon.coral.service#InvalidSignatureException", message: "The request signature we calculated does not match" });
      }
      if (h["content-type"] !== "application/x-amz-json-1.1") return reply(400, { __type: "SerializationException" });
      if (target === "TrentService.DescribeKey") {
        const arn = String(body.KeyId), k = self.symmetric.get(arn);
        if (!k) return reply(400, { __type: "com.amazonaws.kms#NotFoundException" });
        if (!k.allowed) return reply(400, { __type: "com.amazonaws.kms#AccessDeniedException" });
        return reply(200, { KeyMetadata: { Arn: self.misbehave === "wrong-key-id" ? `${arn}0` : arn, Enabled: k.state === "Enabled", KeyState: k.state, KeyUsage: k.usage ? "SIGN_VERIFY" : "ENCRYPT_DECRYPT", KeySpec: k.usage ? "RSA_2048" : "SYMMETRIC_DEFAULT", Origin: k.imported ? "EXTERNAL" : "AWS_KMS", KeyManager: "CUSTOMER" } });
      }
      if (target === "TrentService.GenerateDataKey" || target === "TrentService.Decrypt") {
        const arn = String(body.KeyId);
        const k = self.symmetric.get(arn);
        if (!k) return reply(400, { __type: "com.amazonaws.kms#NotFoundException" });
        if (!k.allowed) return reply(400, { __type: "com.amazonaws.kms#AccessDeniedException" });
        const conditioned = (k.tenantOn ?? ["GenerateDataKey", "Decrypt"]).some((a) => target === `TrentService.${a}`);
        if (k.tenant !== undefined && conditioned && (body.EncryptionContext as Record<string, unknown> | undefined)?.["purser:tenant"] !== k.tenant) return reply(400, { __type: "com.amazonaws.kms#AccessDeniedException" });
        if (k.state === "Disabled") return reply(400, { __type: "com.amazonaws.kms#DisabledException" });
        if (k.state === "PendingDeletion") return reply(400, { __type: "com.amazonaws.kms#KMSInvalidStateException" });
        const aad = contextAad(arn, body.EncryptionContext);
        const keyId = self.misbehave === "wrong-key-id" ? arn.replace(/key\/.*/, "key/00000000-0000-0000-0000-000000000000") : arn;
        if (target === "TrentService.GenerateDataKey") {
          if (body.KeySpec !== "AES_256") return reply(400, { __type: "ValidationException" });
          const dk = randomBytes(32);
          const plain = self.misbehave === "short-plaintext" ? dk.subarray(0, 16) : dk;
          return reply(200, { KeyId: keyId, CiphertextBlob: wrapUnder(k, dk, aad).toString("base64"), Plaintext: plain.toString("base64") });
        }
        const dk = unwrapUnder(k, Buffer.from(String(body.CiphertextBlob), "base64"), aad);
        if (!dk) return reply(400, { __type: "com.amazonaws.kms#InvalidCiphertextException" });
        const plain = self.misbehave === "short-plaintext" ? dk.subarray(0, 16) : dk;
        return reply(200, { KeyId: keyId, Plaintext: plain.toString("base64"), EncryptionAlgorithm: "SYMMETRIC_DEFAULT" });
      }
      const key = self.keys.get(String(body.KeyId));
      if (!key) return reply(400, { __type: "com.amazonaws.kms#NotFoundException" });
      const arn = String(body.KeyId);
      if (target === "TrentService.GetPublicKey") {
        const spki = self.misbehave === "other-key" ? new FakeKey(key.algorithm).spki : key.spki;
        return reply(200, { KeyId: arn, KeySpec: AWS_SPEC[key.algorithm].spec, KeyUsage: "SIGN_VERIFY", PublicKey: Buffer.from(spki).toString("base64"), SigningAlgorithms: [AWS_SPEC[key.algorithm].signing] });
      }
      if (target !== "TrentService.Sign") return reply(400, { __type: "UnknownOperationException" });
      if (body.SigningAlgorithm !== AWS_SPEC[key.algorithm].signing) return reply(400, { __type: "com.amazonaws.kms#InvalidKeyUsageException" });
      const msg = new Uint8Array(Buffer.from(String(body.Message), "base64"));
      if (msg.length < 1 || msg.length > 4096) return reply(400, { __type: "ValidationException" });
      const signer = self.misbehave === "other-key" ? new FakeKey(key.algorithm) : key;
      let sig: Uint8Array;
      if (body.MessageType === "RAW" && key.algorithm === "ed25519") sig = signer.signMessage(msg);
      else if (body.MessageType === "DIGEST" && key.algorithm === "ecdsa-p256-sha256" && msg.length === 32) sig = signer.signDigest(msg);
      else if (body.MessageType === "EXTERNAL_MU" && key.algorithm.startsWith("ml-dsa-") && msg.length === 64) sig = signer.signMu(msg);
      else return reply(400, { __type: "com.amazonaws.kms#ValidationException" });
      if (self.misbehave === "bad-signature") sig = Uint8Array.from(sig, (b, i) => (i === 10 ? b ^ 1 : b));
      return reply(200, {
        KeyId: self.misbehave === "wrong-key-id" ? arn.replace(/key\/.*/, "key/00000000-0000-0000-0000-000000000000") : arn,
        Signature: Buffer.from(sig).toString("base64"),
        SigningAlgorithm: self.misbehave === "wrong-algorithm" ? "RSASSA_PSS_SHA_256" : AWS_SPEC[key.algorithm].signing,
      });
    },
  };
  return self;
}

// --- Google Cloud KMS ----------------------------------------------------------------------------------------------------

export interface FakeGcpKms {
  fetch: Fetch;
  /** Key version name -> its key and Cloud KMS algorithm name. */
  keys: Map<string, { key: FakeKey; algorithm: string }>;
  requests: { method: string; path: string; body: Record<string, unknown> | null }[];
  misbehave: Misbehaviour;
  token: string;
  /** Symmetric keys (CryptoKey name, no version -> key), for encrypt and decrypt; their primary version is 1. */
  symmetric: Map<string, FakeSymmetricKey>;
}

export function fakeGcpKms(): FakeGcpKms {
  const self: FakeGcpKms = {
    keys: new Map(), requests: [], misbehave: null, token: randomBytes(24).toString("base64url"), symmetric: new Map(),
    fetch: async (url, init) => {
      const u = new URL(url);
      if (u.host !== "cloudkms.googleapis.com") return reply(404, { error: { status: "NOT_FOUND" } });
      const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      self.requests.push({ method: init.method, path: `${u.pathname}${u.search}`, body });
      if (init.headers.authorization !== `Bearer ${self.token}`) return reply(401, { error: { status: "UNAUTHENTICATED" } });
      const said = /^\/v1\/(projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/:]+)$/.exec(u.pathname);
      if (said && init.method === "GET") {
        const k = self.symmetric.get(said[1]!);
        if (!k) return reply(404, { error: { status: "NOT_FOUND" } });
        if (!k.allowed) return reply(403, { error: { status: "PERMISSION_DENIED" } });
        return reply(200, { name: said[1]!, purpose: k.usage ? "ASYMMETRIC_SIGN" : "ENCRYPT_DECRYPT", primary: { name: `${said[1]!}/cryptoKeyVersions/1`, state: k.state === "Enabled" ? "ENABLED" : "DISABLED", protectionLevel: "HSM", ...(k.imported ? { importJob: `${said[1]!}-job` } : {}) } });
      }
      const sym = /^\/v1\/(projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/:]+):(encrypt|decrypt)$/.exec(u.pathname);
      if (sym && init.method === "POST" && body) {
        const k = self.symmetric.get(sym[1]!);
        if (!k) return reply(404, { error: { status: "NOT_FOUND" } });
        if (!k.allowed) return reply(403, { error: { status: "PERMISSION_DENIED" } });
        if (k.state !== "Enabled") return reply(400, { error: { status: "FAILED_PRECONDITION" } });
        const aad = Buffer.from(String(body.additionalAuthenticatedData ?? ""), "base64");
        if (body.additionalAuthenticatedDataCrc32c !== undefined && Number(body.additionalAuthenticatedDataCrc32c) !== crc32c(aad)) return reply(400, { error: { status: "INVALID_ARGUMENT" } });
        const flip = (n: number) => String((n ^ (self.misbehave === "bad-crc" ? 1 : 0)) >>> 0);
        if (sym[2] === "encrypt") {
          const plain = Buffer.from(String(body.plaintext), "base64");
          if (body.plaintextCrc32c !== undefined && Number(body.plaintextCrc32c) !== crc32c(plain)) return reply(400, { error: { status: "INVALID_ARGUMENT" } });
          const ct = wrapUnder(k, plain, aad);
          const name = self.misbehave === "wrong-key-id" ? `${sym[1]!}-other/cryptoKeyVersions/1` : `${sym[1]!}/cryptoKeyVersions/1`;
          return reply(200, { name, ciphertext: ct.toString("base64"), ciphertextCrc32c: flip(crc32c(ct)), verifiedPlaintextCrc32c: true, verifiedAdditionalAuthenticatedDataCrc32c: true, protectionLevel: "HSM" });
        }
        const ct = Buffer.from(String(body.ciphertext), "base64");
        if (body.ciphertextCrc32c !== undefined && Number(body.ciphertextCrc32c) !== crc32c(ct)) return reply(400, { error: { status: "INVALID_ARGUMENT" } });
        const dk = unwrapUnder(k, ct, aad);
        if (!dk) return reply(400, { error: { status: "INVALID_ARGUMENT", message: "Decryption failed" } });
        const plain = self.misbehave === "short-plaintext" ? dk.subarray(0, 16) : dk;
        return reply(200, { plaintext: plain.toString("base64"), plaintextCrc32c: flip(crc32c(plain)), usedPrimary: true, protectionLevel: "HSM" });
      }
      const m = /^\/v1\/(projects\/.+\/cryptoKeyVersions\/\d+)(\/publicKey|:asymmetricSign)$/.exec(u.pathname);
      const k = m ? self.keys.get(m[1]!) : undefined;
      if (!m || !k) return reply(404, { error: { status: "NOT_FOUND" } });
      const pq = k.algorithm.startsWith("PQ_");
      const name = self.misbehave === "wrong-key-id" ? m[1]!.replace(/\/\d+$/, "/999") : m[1]!;
      if (m[2] === "/publicKey" && init.method === "GET") {
        const format = u.searchParams.get("publicKeyFormat");
        const key = self.misbehave === "other-key" ? new FakeKey(k.key.algorithm) : k.key;
        if (pq && format !== "NIST_PQC") return reply(400, { error: { status: "INVALID_ARGUMENT" } });
        if (pq) return reply(200, { name, algorithm: k.algorithm, publicKeyFormat: "NIST_PQC", protectionLevel: "SOFTWARE", publicKey: { data: Buffer.from(key.publicKey).toString("base64"), crc32cChecksum: String((crc32c(key.publicKey) ^ (self.misbehave === "bad-crc" ? 1 : 0)) >>> 0) } });
        return reply(200, { name, algorithm: k.algorithm, pem: key.pem, pemCrc32c: String(crc32c(new TextEncoder().encode(key.pem))), protectionLevel: "SOFTWARE" });
      }
      if (m[2] !== ":asymmetricSign" || init.method !== "POST" || !body) return reply(400, { error: { status: "INVALID_ARGUMENT" } });
      const signer = self.misbehave === "other-key" ? new FakeKey(k.key.algorithm) : k.key;
      let sig: Uint8Array, checked: string;
      const digest = body.digest as Record<string, string> | undefined;
      if (typeof body.data === "string" && (k.algorithm === "EC_SIGN_ED25519" || /^PQ_SIGN_ML_DSA_\d\d$/.test(k.algorithm))) {
        const data = new Uint8Array(Buffer.from(body.data, "base64"));
        if (body.dataCrc32c !== undefined && Number(body.dataCrc32c) !== crc32c(data)) return reply(400, { error: { status: "INVALID_ARGUMENT" } });
        sig = signer.signMessage(data);
        checked = "verifiedDataCrc32c";
      } else if (digest?.sha256 && k.algorithm === "EC_SIGN_P256_SHA256") {
        const d = new Uint8Array(Buffer.from(digest.sha256, "base64"));
        if (body.digestCrc32c !== undefined && Number(body.digestCrc32c) !== crc32c(d)) return reply(400, { error: { status: "INVALID_ARGUMENT" } });
        sig = signer.signDigest(d);
        checked = "verifiedDigestCrc32c";
      } else if (digest?.externalMu && k.algorithm.endsWith("_EXTERNAL_MU")) {
        const mu = new Uint8Array(Buffer.from(digest.externalMu, "base64"));
        if (mu.length !== 64 || (body.digestCrc32c !== undefined && Number(body.digestCrc32c) !== crc32c(mu))) return reply(400, { error: { status: "INVALID_ARGUMENT" } });
        sig = signer.signMu(mu);
        checked = "verifiedDigestCrc32c";
      } else return reply(400, { error: { status: "INVALID_ARGUMENT" } });
      if (self.misbehave === "bad-signature") sig = Uint8Array.from(sig, (b, i) => (i === 10 ? b ^ 1 : b));
      return reply(200, { name, signature: Buffer.from(sig).toString("base64"), signatureCrc32c: String((crc32c(sig) ^ (self.misbehave === "bad-crc" ? 1 : 0)) >>> 0), [checked]: true, protectionLevel: "SOFTWARE" });
    },
  };
  return self;
}

// --- A PKCS#11 token -----------------------------------------------------------------------------------------------------

/** A session on a fake token holding one key; `misbehave` as above (a token returns bytes only). */
export function fakePkcs11(key: FakeKey, uri = "pkcs11:token=purser-test;object=checkpoint"): Pkcs11Session & { misbehave: Misbehaviour; mechanisms: Pkcs11Mechanism[] } {
  const self = {
    uri, misbehave: null as Misbehaviour, mechanisms: [] as Pkcs11Mechanism[],
    publicKey: async (): Promise<Pkcs11PublicKey> => {
      if (key.algorithm === "ed25519") return { keyType: "CKK_EC_EDWARDS", ecPoint: Uint8Array.from([0x04, 32, ...key.publicKey]) };
      if (key.algorithm === "ecdsa-p256-sha256") return { keyType: "CKK_EC", curve: "P-256", ecPoint: Uint8Array.from([0x04, 65, ...key.publicKey]) };
      return { keyType: "CKK_ML_DSA", parameterSet: key.algorithm === "ml-dsa-44" ? "CKP_ML_DSA_44" : key.algorithm === "ml-dsa-65" ? "CKP_ML_DSA_65" : "CKP_ML_DSA_87", value: key.publicKey };
    },
    sign: async (m: Pkcs11Mechanism, data: Uint8Array): Promise<Uint8Array> => {
      self.mechanisms.push(m);
      const signer = self.misbehave === "other-key" ? new FakeKey(key.algorithm) : key;
      let sig: Uint8Array;
      if (m.mechanism === "CKM_EDDSA" && key.algorithm === "ed25519") sig = signer.signMessage(data);
      else if (m.mechanism === "CKM_ECDSA_SHA256" && key.algorithm === "ecdsa-p256-sha256") {
        // A token answers r || s.
        sig = p256.Signature.fromDER(signer.signMessage(data)).toCompactRawBytes();
      } else if (m.mechanism === "CKM_ML_DSA" && key.algorithm.startsWith("ml-dsa-")) sig = signer.signMessage(data, m.parameter.context);
      else throw new Error("CKR_MECHANISM_INVALID");
      return self.misbehave === "bad-signature" ? Uint8Array.from(sig, (b, i) => (i === 10 ? b ^ 1 : b)) : sig;
    },
  };
  return self;
}

// --- Google's OAuth 2.0 token endpoint, for a service account ------------------------------------------------------------

export interface FakeGoogleServiceAccount {
  /** The service account's JSON key as a Worker secret holds it: an RSA key made here, at run time, for this fake only. */
  credentialJson: string;
  /** The private key's PEM (to check that no log line or error carries it). */
  privateKeyPem: string;
  /** Routes https://oauth2.googleapis.com/token here and everything else to the fake Cloud KMS. */
  fetch: Fetch;
  /** Each accepted assertion's header and claims. */
  tokenRequests: { header: Record<string, unknown>; claims: Record<string, unknown> }[];
  /** "refuse": answer invalid_grant (a deleted key, a disabled account); "offline": nothing can be reached at all. */
  misbehave: null | "refuse" | "offline";
}

/**
 * A service account and Google's token endpoint (RFC 7523 JWT bearer, as developers.google.com documents it): the
 * assertion's RS256 signature is verified with the account's public key, its aud, iss, scope and lifetime checked, and the
 * access token it answers is the fake Cloud KMS's own, so only a correctly signed assertion reaches the KMS. Its error
 * descriptions echo part of the key on purpose: the code under test must not pass them on.
 */
export function fakeGoogleServiceAccount(gcp: FakeGcpKms, now: () => number = Date.now): FakeGoogleServiceAccount {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const email = "purser-kms-signer@purser-test-project.iam.gserviceaccount.com";
  const keyId = randomBytes(20).toString("hex");
  const self: FakeGoogleServiceAccount = {
    credentialJson: JSON.stringify({ type: "service_account", project_id: "purser-test-project", private_key_id: keyId, private_key: privateKeyPem, client_email: email, token_uri: "https://oauth2.googleapis.com/token" }),
    privateKeyPem, tokenRequests: [], misbehave: null,
    fetch: async (url, init) => {
      const u = new URL(url);
      if (self.misbehave === "offline") throw new TypeError(`fetch failed: ${u.host}`);
      if (u.host !== "oauth2.googleapis.com") return gcp.fetch(url, init);
      if (u.pathname !== "/token" || init.method !== "POST" || init.headers["content-type"] !== "application/x-www-form-urlencoded") return reply(400, { error: "invalid_request" });
      const form = new URLSearchParams(init.body ?? "");
      if (form.get("grant_type") !== "urn:ietf:params:oauth:grant-type:jwt-bearer") return reply(400, { error: "unsupported_grant_type" });
      const [h, c, s] = (form.get("assertion") ?? "").split(".");
      if (!h || !c || !s) return reply(400, { error: "invalid_grant" });
      const header = JSON.parse(Buffer.from(h, "base64url").toString()) as Record<string, unknown>;
      const claims = JSON.parse(Buffer.from(c, "base64url").toString()) as Record<string, unknown>;
      const signed = createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"));
      const t = Math.floor(now() / 1000);
      const iat = Number(claims.iat), exp = Number(claims.exp);
      const fine = signed && header.alg === "RS256" && header.typ === "JWT" && header.kid === keyId && claims.iss === email && claims.aud === "https://oauth2.googleapis.com/token"
        && String(claims.scope).split(" ").some((s) => s === CLOUDKMS_SCOPE) && exp > t && exp - iat <= 3600 && iat <= t + 60;
      if (!fine) return reply(400, { error: "invalid_grant", error_description: `Invalid JWT Signature for ${privateKeyPem.slice(40, 80)}` });
      self.tokenRequests.push({ header, claims });
      if (self.misbehave === "refuse") return reply(400, { error: "invalid_grant", error_description: `account disabled; key ${privateKeyPem.slice(40, 80)}` });
      return reply(200, { access_token: gcp.token, expires_in: 3599, token_type: "Bearer" });
    },
  };
  return self;
}
