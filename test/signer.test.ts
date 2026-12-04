// The pluggable signer (src/crypto/signer/; docs/security/key-custody.md): one interface over a local key file, a FROST
// quorum, AWS KMS, Google Cloud KMS and a PKCS#11 token, each tested only against fakes (test/fakes/kms.ts: no network,
// no real credential). The refusals every provider gets: a signature that does not verify under the published public
// key, an algorithm that is not the configured one, a key id that is not the configured one, a public key that is not
// the pinned one. And the request signing each cloud documents: SigV4 (AWS's own published example), CRC32C (RFC 3720).
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, createPublicKey, verify as nodeVerify } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { awsKmsProvider, sigV4Authorization } from "../src/crypto/signer/awsKms.js";
import { crc32c, gcpKmsProvider, metadataAccessToken, type GcpSigningAlgorithm } from "../src/crypto/signer/gcpKms.js";
import { frostQuorumProvider, inProcessParticipant, localKeyProvider, localMlDsaProvider, type FrostParticipantHandle } from "../src/crypto/signer/local.js";
import { pkcs11Provider } from "../src/crypto/signer/pkcs11.js";
import { externalMu, openSigner, sha256Hex, SignerError, spkiFromRaw, verifySignature, type SignatureAlgorithm, type SignatureProvider } from "../src/crypto/signer/signer.js";
import { serializeScalar, trustedDealerKeygen } from "../src/crypto/frost/frost.js";
import { FakeKey, fakeAwsKms, fakeGcpKms, fakePkcs11, testCredentials } from "./fakes/kms.js";

const enc = new TextEncoder();
const MSG = enc.encode('{"v":"purser.checkpoint/v1","n":3,"head":"9f"}');
const CTX = enc.encode("purser.checkpoint/v1");
const ALL: SignatureAlgorithm[] = ["ed25519", "ecdsa-p256-sha256", "ml-dsa-44", "ml-dsa-65", "ml-dsa-87"];
const isMl = (a: SignatureAlgorithm) => a.startsWith("ml-dsa-");

async function refusal(p: Promise<unknown>): Promise<SignerError> {
  try { await p; } catch (e) { if (e instanceof SignerError) return e; throw e; }
  throw new Error("expected a refusal");
}

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("request signing as the clouds document it", () => {
  it("SigV4 signs AWS's own published example (S3 PUT Object, examplebucket, 24 May 2013) to its published signature", () => {
    // From https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html: AWS's documented example
    // credential, published by AWS for exactly this check (the same one test/cloud-evidence-sink.test.ts uses).
    const body = "Welcome to Amazon S3.";
    const sha = createHash("sha256").update(body).digest("hex");
    const auth = sigV4Authorization({
      method: "PUT", canonicalUri: "/test%24file.text", body, region: "us-east-1", service: "s3", amzDate: "20130524T000000Z",
      credentials: { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
      headers: { host: "examplebucket.s3.amazonaws.com", date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-date": "20130524T000000Z", "x-amz-storage-class": "REDUCED_REDUNDANCY", "x-amz-content-sha256": sha },
    });
    expect(auth).toBe("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  });

  it("CRC32C is Castagnoli's (RFC 3720 Appendix B.4 check values)", () => {
    expect(crc32c(enc.encode("123456789"))).toBe(0xe3069283);
    expect(crc32c(new Uint8Array(32))).toBe(0x8a9136aa);
    expect(crc32c(new Uint8Array(32).fill(0xff))).toBe(0x62a8ab43);
  });

  it("external mu is FIPS 204's: a signature over mu verifies as an ordinary ML-DSA signature over the message and context", () => {
    for (const a of ["ml-dsa-44", "ml-dsa-65", "ml-dsa-87"] as const) {
      const k = new FakeKey(a);
      const sig = k.signMu(externalMu(k.publicKey, MSG, CTX));
      expect(verifySignature(a, k.publicKey, MSG, sig, CTX)).toBe(true);
      expect(verifySignature(a, k.publicKey, MSG, sig)).toBe(false); // the context is bound
    }
  });
});

describe("AWS KMS (against the fake)", { timeout: 30_000 }, () => {
  const region = "eu-west-1";
  const arn = (n: number) => `arn:aws:kms:${region}:111122223333:key/1234abcd-12ab-34cd-56ef-12345678900${n}`;
  const now = () => new Date("2026-12-04T10:00:00Z");

  function setup(algorithm: SignatureAlgorithm) {
    const credentials = testCredentials();
    const kms = fakeAwsKms({ region, credentials, now });
    kms.keys.set(arn(1), new FakeKey(algorithm));
    const provider = awsKmsProvider({ keyArn: arn(1), region, credentials: async () => credentials, fetch: kms.fetch, now });
    return { kms, provider, credentials };
  }

  it("signs with every key spec Purser would use; each signature verifies under the published key, SigV4 accepted", async () => {
    for (const a of ALL) {
      const { kms, provider } = setup(a);
      const s = await openSigner(provider, { algorithm: a, keyId: arn(1) });
      const sig = await s.sign(MSG, isMl(a) ? { context: CTX } : {});
      expect(verifySignature(a, s.publicKey, MSG, sig, isMl(a) ? CTX : undefined)).toBe(true);
      expect(kms.refusedAuth).toBe(0);
      const sign = kms.requests.find((r) => r.target === "TrentService.Sign")!;
      expect(sign.body.MessageType).toBe(a === "ed25519" ? "RAW" : a === "ecdsa-p256-sha256" ? "DIGEST" : "EXTERNAL_MU");
      expect(sign.headers.authorization).toMatch(/SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target,/);
    }
  });

  it("an Ed25519 signature from KMS is checked by node:crypto too", async () => {
    const { provider } = setup("ed25519");
    const s = await openSigner(provider, { algorithm: "ed25519", keyId: arn(1) });
    const sig = await s.sign(MSG);
    expect(nodeVerify(null, MSG, createPublicKey({ key: Buffer.from(spkiFromRaw("ed25519", s.publicKey)), format: "der", type: "spki" }), sig)).toBe(true);
  });

  it("refuses a signature that does not verify, another algorithm, another key id, another public key", async () => {
    for (const [m, code] of [["bad-signature", "bad_signature"], ["wrong-algorithm", "algorithm_mismatch"], ["wrong-key-id", "key_id_mismatch"], ["other-key", "bad_signature"]] as const) {
      const { kms, provider } = setup("ml-dsa-65");
      const s = await openSigner(provider, { algorithm: "ml-dsa-65", keyId: arn(1) });
      kms.misbehave = m;
      expect({ m, code: (await refusal(s.sign(MSG, { context: CTX }))).code }).toEqual({ m, code });
    }
    // A key whose published public key is not the pinned one is refused at open.
    const { kms, provider } = setup("ed25519");
    const pinned = sha256Hex(kms.keys.get(arn(1))!.publicKey);
    kms.misbehave = "other-key";
    expect((await refusal(openSigner(provider, { algorithm: "ed25519", keyId: arn(1), publicKeySha256: pinned }))).code).toBe("public_key_mismatch");
  });

  it("refuses at open a key of another algorithm or under another id than the configured one", async () => {
    const { provider } = setup("ml-dsa-65");
    expect((await refusal(openSigner(provider, { algorithm: "ed25519", keyId: arn(1) }))).code).toBe("algorithm_mismatch");
    expect((await refusal(openSigner(provider, { algorithm: "ml-dsa-65", keyId: arn(2) }))).code).toBe("key_id_mismatch");
  });

  it("refuses what KMS cannot sign as asked: a context on Ed25519, an Ed25519 message over 4096 bytes", async () => {
    const { provider } = setup("ed25519");
    const s = await openSigner(provider, { algorithm: "ed25519", keyId: arn(1) });
    expect((await refusal(s.sign(MSG, { context: CTX }))).code).toBe("context_unsupported");
    expect((await refusal(s.sign(new Uint8Array(4097)))).code).toBe("message_too_large");
    // ML-DSA through external mu signs any length.
    const ml = setup("ml-dsa-65");
    const m = await openSigner(ml.provider, { algorithm: "ml-dsa-65", keyId: arn(1) });
    expect(verifySignature("ml-dsa-65", m.publicKey, new Uint8Array(100_000), await m.sign(new Uint8Array(100_000), { context: CTX }), CTX)).toBe(true);
  });

  it("a wrong secret is refused by the service (its SigV4 check), and an alias or plain http is refused before any request", async () => {
    const { kms } = setup("ed25519");
    const wrong = { ...testCredentials(), accessKeyId: "AKIAWRONGWRONGWRONG0" };
    const p = awsKmsProvider({ keyArn: arn(1), region, credentials: async () => wrong, fetch: kms.fetch, now });
    expect((await refusal(openSigner(p, { algorithm: "ed25519", keyId: arn(1) }))).message).toMatch(/InvalidSignatureException/);
    expect(kms.refusedAuth).toBe(1);
    expect(() => awsKmsProvider({ keyArn: "alias/purser", region, credentials: async () => wrong })).toThrow(/key ARN/);
    expect(() => awsKmsProvider({ keyArn: arn(1), region, credentials: async () => wrong, endpoint: "http://kms.eu-west-1.amazonaws.com/" })).toThrow(/https/);
  });
});

describe("Google Cloud KMS (against the fake)", { timeout: 30_000 }, () => {
  const version = (n: number) => `projects/purser-test/locations/europe-west1/keyRings/purser/cryptoKeys/checkpoint/cryptoKeyVersions/${n}`;
  const GCP: Record<string, SignatureAlgorithm> = {
    EC_SIGN_ED25519: "ed25519", EC_SIGN_P256_SHA256: "ecdsa-p256-sha256", PQ_SIGN_ML_DSA_65: "ml-dsa-65",
    PQ_SIGN_ML_DSA_44_EXTERNAL_MU: "ml-dsa-44", PQ_SIGN_ML_DSA_65_EXTERNAL_MU: "ml-dsa-65", PQ_SIGN_ML_DSA_87_EXTERNAL_MU: "ml-dsa-87",
  };

  function setup(gcpAlgorithm: string) {
    const kms = fakeGcpKms();
    kms.keys.set(version(1), { key: new FakeKey(GCP[gcpAlgorithm]!), algorithm: gcpAlgorithm });
    const provider = gcpKmsProvider({ keyVersion: version(1), algorithm: gcpAlgorithm as GcpSigningAlgorithm, accessToken: async () => kms.token, fetch: kms.fetch });
    return { kms, provider };
  }

  it("signs with Ed25519, P-256 and ML-DSA (pure, and external mu keeping the context); each verifies", async () => {
    for (const [g, a] of Object.entries(GCP)) {
      const { kms, provider } = setup(g);
      const s = await openSigner(provider, { algorithm: a, keyId: version(1) });
      const ctx = g.endsWith("_EXTERNAL_MU") ? CTX : undefined;
      const sig = await s.sign(MSG, ctx ? { context: ctx } : {});
      expect({ g, ok: verifySignature(a, s.publicKey, MSG, sig, ctx) }).toEqual({ g, ok: true });
      const req = kms.requests.find((r) => r.path.endsWith(":asymmetricSign"))!.body!;
      expect(Object.keys(req).sort()).toEqual(g === "EC_SIGN_ED25519" || g === "PQ_SIGN_ML_DSA_65" ? ["data", "dataCrc32c"] : ["digest", "digestCrc32c"]);
      if (g.startsWith("PQ_")) expect(kms.requests.some((r) => r.path.endsWith("publicKeyFormat=NIST_PQC"))).toBe(true);
    }
  });

  it("pure ML-DSA in Cloud KMS has an empty context: a context is refused (use the _EXTERNAL_MU algorithm)", async () => {
    const { provider } = setup("PQ_SIGN_ML_DSA_65");
    const s = await openSigner(provider, { algorithm: "ml-dsa-65", keyId: version(1) });
    expect((await refusal(s.sign(MSG, { context: CTX }))).code).toBe("context_unsupported");
  });

  it("refuses a bad signature, a CRC32C that does not match, another key version, another public key", async () => {
    for (const [m, code] of [["bad-signature", "bad_signature"], ["bad-crc", "integrity_check_failed"], ["wrong-key-id", "key_id_mismatch"], ["other-key", "bad_signature"]] as const) {
      const { kms, provider } = setup("PQ_SIGN_ML_DSA_65_EXTERNAL_MU");
      const s = await openSigner(provider, { algorithm: "ml-dsa-65", keyId: version(1) });
      kms.misbehave = m;
      expect({ m, code: (await refusal(s.sign(MSG, { context: CTX }))).code }).toEqual({ m, code });
    }
    for (const [m, code] of [["bad-crc", "integrity_check_failed"], ["wrong-key-id", "key_id_mismatch"]] as const) {
      const { kms, provider } = setup("PQ_SIGN_ML_DSA_65_EXTERNAL_MU");
      kms.misbehave = m;
      expect({ m, code: (await refusal(openSigner(provider, { algorithm: "ml-dsa-65", keyId: version(1) }))).code }).toEqual({ m, code });
    }
    const { kms, provider } = setup("EC_SIGN_ED25519");
    expect((await refusal(openSigner(provider, { algorithm: "ml-dsa-65", keyId: version(1) }))).code).toBe("algorithm_mismatch");
    // A key whose algorithm in Cloud KMS is not the one configured is refused before any signing.
    const misconfigured = gcpKmsProvider({ keyVersion: version(1), algorithm: "EC_SIGN_P256_SHA256", accessToken: async () => kms.token, fetch: kms.fetch });
    expect((await refusal(openSigner(misconfigured, { algorithm: "ecdsa-p256-sha256", keyId: version(1) }))).code).toBe("algorithm_mismatch");
  });

  it("an unauthenticated request is refused by the service; tokens come from the metadata server, cached", async () => {
    const { kms } = setup("EC_SIGN_ED25519");
    const p = gcpKmsProvider({ keyVersion: version(1), algorithm: "EC_SIGN_ED25519", accessToken: async () => "not-the-token", fetch: kms.fetch });
    expect((await refusal(openSigner(p, { algorithm: "ed25519", keyId: version(1) }))).message).toMatch(/401 \(UNAUTHENTICATED\)/);
    let calls = 0;
    const token = metadataAccessToken(async (url, init) => {
      calls++;
      expect([url, init.headers["metadata-flavor"]]).toEqual(["http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", "Google"]);
      return { status: 200, text: async () => JSON.stringify({ access_token: kms.token, expires_in: 3599, token_type: "Bearer" }) };
    }, () => 1_000_000);
    const q = gcpKmsProvider({ keyVersion: version(1), algorithm: "EC_SIGN_ED25519", accessToken: token, fetch: kms.fetch });
    const s = await openSigner(q, { algorithm: "ed25519", keyId: version(1) });
    await s.sign(MSG);
    expect(calls).toBe(1);
  });
});

describe("PKCS#11 (the interface, against a fake token)", () => {
  it("signs Ed25519 (CKM_EDDSA), P-256 (CKM_ECDSA_SHA256, r||s re-encoded as DER) and ML-DSA-65 (CKM_ML_DSA with the context)", async () => {
    for (const a of ["ed25519", "ecdsa-p256-sha256", "ml-dsa-65"] as const) {
      const token = fakePkcs11(new FakeKey(a));
      const s = await openSigner(pkcs11Provider(token), { algorithm: a, keyId: token.uri });
      const sig = await s.sign(MSG, isMl(a) ? { context: CTX } : {});
      expect(verifySignature(a, s.publicKey, MSG, sig, isMl(a) ? CTX : undefined)).toBe(true);
      if (a === "ml-dsa-65") expect(token.mechanisms[0]).toEqual({ mechanism: "CKM_ML_DSA", parameter: { hedgeVariant: "CKH_HEDGE_PREFERRED", context: CTX } });
    }
  });

  it("refuses a token's signature by another key, and a token key of another algorithm or URI", async () => {
    const token = fakePkcs11(new FakeKey("ml-dsa-65"));
    const s = await openSigner(pkcs11Provider(token), { algorithm: "ml-dsa-65", keyId: token.uri });
    token.misbehave = "other-key";
    expect((await refusal(s.sign(MSG, { context: CTX }))).code).toBe("bad_signature");
    expect((await refusal(openSigner(pkcs11Provider(token), { algorithm: "ed25519", keyId: token.uri }))).code).toBe("algorithm_mismatch");
    expect((await refusal(openSigner(pkcs11Provider(token), { algorithm: "ml-dsa-65", keyId: "pkcs11:object=other" }))).code).toBe("key_id_mismatch");
  });
});

describe("local providers: today's behaviour behind the same interface", { timeout: 30_000 }, () => {
  it("a PEM key file (mode 0600) signs Ed25519 and P-256; a file others can read is refused", async () => {
    const d = mkdtempSync(join(tmpdir(), "purser-signer-")); dirs.push(d);
    for (const a of ["ed25519", "ecdsa-p256-sha256"] as const) {
      const file = join(d, `${a}.pem`);
      writeFileSync(file, new FakeKey(a).keyObject().export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
      chmodSync(file, 0o600);
      const s = await openSigner(localKeyProvider({ file }), { algorithm: a, keyId: `file:${file}` });
      expect(verifySignature(a, s.publicKey, MSG, await s.sign(MSG))).toBe(true);
      if (process.platform !== "win32") {
        chmodSync(file, 0o644);
        expect(() => localKeyProvider({ file })).toThrow(/read by others/);
      }
    }
  });

  it("a local ML-DSA-65 key signs deterministically under the context, as the hybrid checkpoints do", async () => {
    const k = new FakeKey("ml-dsa-65");
    const { ml_dsa65 } = await import("@noble/post-quantum/ml-dsa.js");
    const kp = ml_dsa65.keygen(new Uint8Array(32).fill(9));
    const p = localMlDsaProvider("ml-dsa-65", kp.secretKey, kp.publicKey);
    const id = (await p.describe()).keyId;
    const s = await openSigner(p, { algorithm: "ml-dsa-65", keyId: id, publicKeySha256: sha256Hex(kp.publicKey) });
    const a = await s.sign(MSG, { context: CTX }), b = await s.sign(MSG, { context: CTX });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(verifySignature("ml-dsa-65", k.publicKey, MSG, a, CTX)).toBe(false);
  });

  it("a FROST quorum is a signer: two of three custodians sign an Ed25519 signature node:crypto verifies under the group key", async () => {
    const { shares, group } = trustedDealerKeygen({ min: 2, max: 3, labels: ["CFO", "director", "safe"] });
    const participants = shares.map(inProcessParticipant);
    const provider = frostQuorumProvider(group, participants.slice(1));
    const keyId = (await provider.describe()).keyId;
    expect(keyId).toBe(`frost:${sha256Hex(group.groupPublicKey).slice(0, 16)}`);
    const s = await openSigner(provider, { algorithm: "ed25519", keyId, publicKeySha256: sha256Hex(group.groupPublicKey) });
    const sig = await s.sign(MSG);
    expect(nodeVerify(null, MSG, createPublicKey({ key: Buffer.from(spkiFromRaw("ed25519", group.groupPublicKey)), format: "der", type: "spki" }), sig)).toBe(true);
    // One custodian reachable: refused. A custodian who sends a forged share: named by the FROST aggregation.
    expect((await refusal(openSigner(frostQuorumProvider(group, [participants[0]!]), { algorithm: "ed25519", keyId }).then((x) => x.sign(MSG)))).code).toBe("provider_error");
    const liar: FrostParticipantHandle = { id: 3, commit: (m) => participants[2]!.commit(m), sign: async (pkg) => ({ ...(await participants[2]!.sign(pkg)), share: serializeScalar(1n) }) };
    const bad = await openSigner(frostQuorumProvider(group, [participants[1]!, liar]), { algorithm: "ed25519", keyId });
    await expect(bad.sign(MSG)).rejects.toMatchObject({ code: "bad_share", participants: [3] });
    for (const p of participants) p.wipe();
  });

  it("a provider that answers for another key or algorithm than it published is refused (any provider)", async () => {
    const k = new FakeKey("ed25519");
    const lying = (over: Partial<{ algorithm: SignatureAlgorithm; keyId: string }>): SignatureProvider => ({
      name: "lying", describe: async () => ({ algorithm: "ed25519", keyId: "k1", publicKey: k.publicKey }),
      signRaw: async (m) => ({ signature: k.signMessage(m), algorithm: "ed25519", keyId: "k1", ...over }),
    });
    expect((await refusal((await openSigner(lying({ keyId: "k2" }), { algorithm: "ed25519", keyId: "k1" })).sign(MSG))).code).toBe("key_id_mismatch");
    expect((await refusal((await openSigner(lying({ algorithm: "ml-dsa-65" }), { algorithm: "ed25519", keyId: "k1" })).sign(MSG))).code).toBe("algorithm_mismatch");
    expect(verifySignature("ed25519", k.publicKey, MSG, new Uint8Array(64))).toBe(false);
  });
});
