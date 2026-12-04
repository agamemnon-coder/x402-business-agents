// Envelope encryption under a company's own KMS key (src/crypto/kek/, cloud/src/envelope.ts; docs/security/byok.md):
// the AWS KMS and Cloud KMS clients against fakes that check SigV4 / the bearer token and bind every wrapping to its
// context, and the v3 format on top. The refusals first-class: a revoked key, another company's wrapped key, a KMS
// that answers a short data key, another key or a bad checksum. No network.
import { beforeEach, describe, expect, it } from "vitest";
import { awsKmsKek } from "../src/crypto/kek/awsKmsKek.js";
import { gcpKmsKek } from "../src/crypto/kek/gcpKmsKek.js";
import { KekError, type Kek } from "../src/crypto/kek/kek.js";
import { dekCache, EnvelopeError, envelopeKeyId, isEnvelope, kekRefId, openEnvelope, sealEnvelope, type DekCache, type TenantKek } from "../cloud/src/envelope.js";
import { SealError, sealedKeyId, sealKeyring, unsealWith } from "../cloud/src/sealed.js";
import { fakeAwsKms, fakeGcpKms, fakeSymmetricKey, testCredentials, type FakeAwsKms, type FakeGcpKms } from "./fakes/kms.js";

const NOW = new Date("2026-12-04T10:00:00Z");
const ARN = "arn:aws:kms:eu-central-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab";
const GCP = "projects/acme-finance/locations/europe-west4/keyRings/purser/cryptoKeys/secrets";
const A = "t_acmeAAAAAAAA", B = "t_betaBBBBBBBB";

let aws: FakeAwsKms, gcp: FakeGcpKms, awsKek: Kek, gcpKek: Kek;
beforeEach(() => {
  const credentials = testCredentials();
  aws = fakeAwsKms({ region: "eu-central-1", credentials, now: () => NOW });
  aws.symmetric.set(ARN, fakeSymmetricKey());
  awsKek = awsKmsKek({ keyArn: ARN, credentials: async () => credentials, fetch: aws.fetch, now: () => NOW });
  gcp = fakeGcpKms();
  gcp.symmetric.set(GCP, fakeSymmetricKey());
  gcpKek = gcpKmsKek({ keyName: GCP, accessToken: async () => gcp.token, fetch: gcp.fetch });
});

const code = async (p: Promise<unknown>): Promise<string> => { try { await p; return "accepted"; } catch (e) { return e instanceof EnvelopeError ? e.code : e instanceof KekError ? `kek:${e.code}` : `threw ${String(e)}`; } };
async function tk(kek: Kek, tenantId: string, purpose = "fields", cache: DekCache | null = null): Promise<TenantKek> {
  return { kek, kref: await kekRefId(kek.provider, kek.keyRef), ctx: { tenantId, purpose }, cache };
}

describe.each([["AWS KMS", () => awsKek], ["Google Cloud KMS", () => gcpKek]] as const)("%s as the company's key-encryption key", (_name, kekOf) => {
  it("round trip: a fresh data key per value, v3 format, opens only for its company, purpose and field", async () => {
    const k = await tk(kekOf(), A);
    const one = await sealEnvelope(k, "whsec_test_value", "purser-field|webhooks|secret|t_acmeAAAAAAAA|main");
    const two = await sealEnvelope(k, "whsec_test_value", "purser-field|webhooks|secret|t_acmeAAAAAAAA|main");
    expect(isEnvelope(one)).toBe(true);
    expect(one.split(".")[2]).not.toBe(two.split(".")[2]); // per-record data keys
    expect(await openEnvelope(k, one, "purser-field|webhooks|secret|t_acmeAAAAAAAA|main")).toBe("whsec_test_value");
    expect(await code(openEnvelope(k, one, "purser-field|webhooks|secret|t_acmeAAAAAAAA|other-row"))).toBe("does_not_open");
    expect(await code(openEnvelope(await tk(kekOf(), A, "oauth"), one, "purser-field|webhooks|secret|t_acmeAAAAAAAA|main"))).toBe("does_not_open");
  });

  it("tenant A's wrapped data key under tenant B's context is refused by the KMS, and by the cache when it is warm", async () => {
    const cache = dekCache();
    const a = await tk(kekOf(), A, "fields", cache);
    const sealedA = await sealEnvelope(a, "a secret of A", "aad");
    expect(await openEnvelope(a, sealedA, "aad")).toBe("a secret of A");
    expect(cache.size).toBe(1);
    // B's row holding A's value (copied in the database): B's context does not unwrap it, cached or not.
    expect(await code(openEnvelope(await tk(kekOf(), B, "fields", cache), sealedA, "aad"))).toBe("does_not_open");
    expect(await code(openEnvelope(await tk(kekOf(), B, "fields", null), sealedA, "aad"))).toBe("does_not_open");
  });

  it("a revoked key (disabled, scheduled for deletion, access removed) refuses cleanly: unavailable, nothing opens", async () => {
    const k = await tk(kekOf(), A);
    const sealed = await sealEnvelope(k, "secret", "aad");
    const key = (kekOf() === awsKek ? aws.symmetric.get(ARN) : gcp.symmetric.get(GCP))!;
    for (const change of [() => { key.state = "Disabled"; }, () => { key.state = "PendingDeletion"; }, () => { key.state = "Enabled"; key.allowed = false; }]) {
      change();
      const e = await openEnvelope(k, sealed, "aad").catch((x: unknown) => x);
      expect(e).toBeInstanceOf(EnvelopeError);
      expect((e as EnvelopeError).code).toBe("unavailable");
      expect(["revoked", "denied"]).toContain((e as EnvelopeError).kek);
      expect(await code(sealEnvelope(k, "new secret", "aad"))).toBe("unavailable");
    }
    key.allowed = true;
    key.state = "Enabled";
    expect(await openEnvelope(k, sealed, "aad")).toBe("secret");
  });

  it("a KMS that answers a data key of the wrong length, or under another key, is refused", async () => {
    const k = await tk(kekOf(), A);
    const sealed = await sealEnvelope(k, "secret", "aad");
    const fake = kekOf() === awsKek ? aws : gcp;
    fake.misbehave = "short-plaintext";
    expect(await code(openEnvelope(k, sealed, "aad"))).toBe("kms_error");
    expect(await code(kekOf().unwrap(new Uint8Array(40), { tenantId: A, purpose: "fields" }))).toMatch(/^kek:(context_mismatch|bad_answer)$/);
    fake.misbehave = "wrong-key-id";
    expect(await code(sealEnvelope(k, "secret", "aad"))).toBe("kms_error");
  });
});

describe("the clients' own checks", () => {
  it("AWS: the encryption context names the tenant and the purpose; the request is SigV4-signed; an alias is refused", async () => {
    await awsKek.generateDataKey({ tenantId: A, purpose: "oauth" });
    const req = aws.requests.at(-1)!;
    expect(req.target).toBe("TrentService.GenerateDataKey");
    expect(req.body).toMatchObject({ KeyId: ARN, KeySpec: "AES_256", EncryptionContext: { "purser:tenant": A, "purser:purpose": "oauth", "purser:format": "v3" } });
    expect(aws.refusedAuth).toBe(0);
    expect(() => awsKmsKek({ keyArn: "alias/purser", credentials: async () => testCredentials() })).toThrow(KekError);
    expect(await code(awsKek.generateDataKey({ tenantId: "t_a|b", purpose: "fields" }))).toBe("kek:bad_config");
  });

  it("Google: a checksum the KMS did not confirm, or that does not match, is discarded; a version name is refused", async () => {
    gcp.misbehave = "bad-crc";
    expect(await code(gcpKek.generateDataKey({ tenantId: A, purpose: "fields" }))).toBe("kek:bad_answer");
    gcp.misbehave = null;
    const dk = await gcpKek.generateDataKey({ tenantId: A, purpose: "fields" });
    gcp.misbehave = "bad-crc";
    expect(await code(gcpKek.unwrap(dk.wrapped, { tenantId: A, purpose: "fields" }))).toBe("kek:bad_answer");
    expect(() => gcpKmsKek({ keyName: `${GCP}/cryptoKeyVersions/1`, accessToken: async () => "x" })).toThrow(KekError);
  });
});

describe("byok keeps a data key a minute; hyok never", () => {
  it("byok: the second read uses the kept key; a revocation takes effect once it expires, and drops the company's keys", async () => {
    let t = 0;
    const cache = dekCache({ ttlMs: 60_000, now: () => t });
    const k = await tk(awsKek, A, "fields", cache);
    const sealed = await sealEnvelope(k, "secret", "aad");
    await openEnvelope(k, sealed, "aad");
    const calls = aws.requests.length;
    await openEnvelope(k, sealed, "aad");
    expect(aws.requests.length).toBe(calls);
    aws.symmetric.get(ARN)!.state = "Disabled";
    expect(await openEnvelope(k, sealed, "aad")).toBe("secret"); // within the minute
    t = 60_001;
    expect(await code(openEnvelope(k, sealed, "aad"))).toBe("unavailable");
    expect(cache.size).toBe(0);
  });

  it("hyok: every read asks the KMS, so a revocation takes effect at the next read", async () => {
    const k = await tk(awsKek, A, "fields", null);
    const sealed = await sealEnvelope(k, "secret", "aad");
    const before = aws.requests.length;
    await openEnvelope(k, sealed, "aad");
    await openEnvelope(k, sealed, "aad");
    expect(aws.requests.length).toBe(before + 2);
    aws.symmetric.get(ARN)!.state = "Disabled";
    expect(await code(openEnvelope(k, sealed, "aad"))).toBe("unavailable");
  });
});

describe("v3 beside v1/v2 (cloud/src/sealed.ts)", () => {
  it("sealedKeyId names a v3 value's key; unsealWith never opens one (only the company's key does); v2 still works", async () => {
    const k = await tk(awsKek, A);
    const v3 = await sealEnvelope(k, "secret", "aad");
    expect(sealedKeyId(v3)).toBe(envelopeKeyId(v3));
    expect(sealedKeyId(v3)).toMatch(/^v3:[A-Za-z0-9_-]{8}$/);
    const ring = await sealKeyring(Buffer.alloc(32, 7).toString("base64"));
    await expect(unsealWith(ring, "fields", v3, "aad")).rejects.toThrow(SealError);
    await expect(unsealWith(ring, "fields", v3, "aad")).rejects.toThrow(/company's own key/);
    expect(await code(openEnvelope({ ...k, kref: "AAAAAAAA" }, v3, "aad"))).toBe("other_key");
  });
});
