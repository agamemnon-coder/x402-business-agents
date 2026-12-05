// Controls B4 (5 Dec 2026): Purser's manifest keys in a KMS or an HSM, as the owner picks (PURSER_SIGNER,
// src/crypto/signer/fromConfig.ts): AWS KMS, Google Cloud KMS or a PKCS#11 token holds the Ed25519 key and the ML-DSA-65
// key, signs an audit pack's manifest, and npm run verify-audit-pack checks it as it checks one signed with the key
// file (the default). A custodian that answers with another key, a key not the pinned one, or a signature that does
// not verify is refused before anything is signed with it. Fakes only (test/fakes/kms.ts): no network, no real key.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { buildAuditPackSigned, verifyAuditPack } from "../src/audit/pack.js";
import { loadPq } from "../src/audit/pq.js";
import { openDb } from "../src/db/open.js";
import { hybridPublicKeys, hybridSignerConfig, openHybridSigner, type SignerAccess } from "../src/crypto/signer/fromConfig.js";
import { sha256Hex } from "../src/crypto/signer/signer.js";
import { fakeAwsKms, fakeGcpKms, FakeKey, fakePkcs11, testCredentials } from "./fakes/kms.js";

const PERIOD = { from: "2026-11-01", to: "2026-11-30" };
const REGION = "eu-west-1";
const arn = (n: number) => `arn:aws:kms:${REGION}:111122223333:key/1234abcd-12ab-34cd-56ef-12345678900${n}`;
const version = (k: string) => `projects/purser-test/locations/europe-west1/keyRings/purser/cryptoKeys/${k}/cryptoKeyVersions/1`;
const now = () => new Date("2026-12-05T10:00:00Z");

function world() {
  const db = openDb(":memory:");
  audit(db, "system", "x.note", "a", { origin: null }, new Date("2026-11-05T09:00:00Z"));
  audit(db, "system", "x.note", "b", { origin: null }, new Date("2026-11-06T09:00:00Z"));
  return db;
}

function custodians(): Record<"aws-kms" | "gcp-kms" | "pkcs11", { env: Record<string, string>; access: SignerAccess; keys: [FakeKey, FakeKey] }> {
  const ed = new FakeKey("ed25519"), ml = new FakeKey("ml-dsa-65");
  const credentials = testCredentials();
  const aws = fakeAwsKms({ region: REGION, credentials, now });
  aws.keys.set(arn(1), ed); aws.keys.set(arn(2), ml);
  const ed2 = new FakeKey("ed25519"), ml2 = new FakeKey("ml-dsa-65");
  const gcp = fakeGcpKms();
  gcp.keys.set(version("manifest-ed"), { key: ed2, algorithm: "EC_SIGN_ED25519" });
  gcp.keys.set(version("manifest-ml"), { key: ml2, algorithm: "PQ_SIGN_ML_DSA_65_EXTERNAL_MU" });
  const ed3 = new FakeKey("ed25519"), ml3 = new FakeKey("ml-dsa-65");
  const tokens = new Map([["pkcs11:token=purser;object=manifest-ed", fakePkcs11(ed3, "pkcs11:token=purser;object=manifest-ed")], ["pkcs11:token=purser;object=manifest-ml", fakePkcs11(ml3, "pkcs11:token=purser;object=manifest-ml")]]);
  return {
    "aws-kms": { env: { PURSER_SIGNER: "aws-kms", PURSER_SIGNER_ED25519_KEY: arn(1), PURSER_SIGNER_ML_DSA_KEY: arn(2) }, access: { aws: { credentials: async () => credentials }, fetch: aws.fetch, now }, keys: [ed, ml] },
    "gcp-kms": { env: { PURSER_SIGNER: "gcp-kms", PURSER_SIGNER_ED25519_KEY: version("manifest-ed"), PURSER_SIGNER_ML_DSA_KEY: version("manifest-ml") }, access: { gcp: { accessToken: async () => gcp.token }, fetch: gcp.fetch }, keys: [ed2, ml2] },
    pkcs11: { env: { PURSER_SIGNER: "pkcs11", PURSER_SIGNER_ED25519_KEY: "pkcs11:token=purser;object=manifest-ed", PURSER_SIGNER_ML_DSA_KEY: "pkcs11:token=purser;object=manifest-ml" }, access: { pkcs11: async (uri) => tokens.get(uri)! }, keys: [ed3, ml3] },
  };
}

describe("the manifest keys in a KMS or an HSM (B4)", { timeout: 60_000 }, () => {
  it("signs an audit pack with Cloud KMS or a PKCS#11 token; verify-audit-pack accepts it under the custodian's public keys only", async () => {
    await loadPq();
    for (const [name, c] of Object.entries(custodians()).filter(([n]) => n !== "aws-kms")) {
      const signer = await openHybridSigner(hybridSignerConfig(c.env)!, c.access);
      const pack = await buildAuditPackSigned(world(), PERIOD, signer, now());
      const keys = hybridPublicKeys(signer);
      expect(keys.ed25519, name).toBe(Buffer.from(c.keys[0].publicKey).toString("base64url"));
      expect(pack.manifest, name).toMatchObject({ public_key: keys.ed25519, pq_public_key: keys.ml_dsa_65, sig_scheme: "ed25519+ml-dsa-65" });
      expect(verifyAuditPack(JSON.parse(JSON.stringify(pack)), { trusted: [keys.ed25519, keys.ml_dsa_65] }).ok, name).toBe(true);
      // Another key pinned: the key check fails; the manifest changed: the signature check fails.
      expect(verifyAuditPack(JSON.parse(JSON.stringify(pack)), { trusted: [Buffer.from(new FakeKey("ed25519").publicKey).toString("base64url")] }).ok, name).toBe(false);
      const changed = JSON.parse(JSON.stringify(pack)) as typeof pack;
      changed.manifest.made_at = "2026-12-06T00:00:00.000Z";
      expect(verifyAuditPack(changed, { trusted: [keys.ed25519, keys.ml_dsa_65] }).ok, name).toBe(false);
    }
  });

  it("AWS KMS signs pure Ed25519 over 4,096 bytes at most: a manifest larger than that is refused, never signed another way", async () => {
    await loadPq();
    const c = custodians()["aws-kms"];
    const signer = await openHybridSigner(hybridSignerConfig(c.env)!, c.access);
    await expect(buildAuditPackSigned(world(), PERIOD, signer, now())).rejects.toMatchObject({ code: "message_too_large" });
  });

  it("refuses a custodian whose key is not the pinned one, or that answers with another key", async () => {
    await loadPq();
    const c = custodians()["aws-kms"];
    const pinned = { ...c.env, PURSER_SIGNER_ED25519_SHA256: sha256Hex(new FakeKey("ed25519").publicKey) };
    await expect(openHybridSigner(hybridSignerConfig(pinned)!, c.access)).rejects.toMatchObject({ code: "public_key_mismatch" });
    const right = { ...c.env, PURSER_SIGNER_ED25519_SHA256: sha256Hex(c.keys[0].publicKey), PURSER_SIGNER_ML_DSA_SHA256: sha256Hex(c.keys[1].publicKey) };
    expect((await openHybridSigner(hybridSignerConfig(right)!, c.access)).provider).toBe("aws-kms");
    // A PKCS#11 binding that opens a session on another object than the URI asked: refused.
    const p = custodians().pkcs11;
    await expect(openHybridSigner(hybridSignerConfig(p.env)!, { pkcs11: async () => fakePkcs11(new FakeKey("ed25519"), "pkcs11:token=other;object=x") })).rejects.toMatchObject({ code: "key_id_mismatch" });
  });

  it("refuses a signature the custodian made with another key: nothing is signed with it", async () => {
    await loadPq();
    const g = custodians()["gcp-kms"];
    const gcp = fakeGcpKms();
    const ed = new FakeKey("ed25519"), ml = new FakeKey("ml-dsa-65");
    gcp.keys.set(version("manifest-ed"), { key: ed, algorithm: "EC_SIGN_ED25519" });
    gcp.keys.set(version("manifest-ml"), { key: ml, algorithm: "PQ_SIGN_ML_DSA_65_EXTERNAL_MU" });
    const signer = await openHybridSigner(hybridSignerConfig(g.env)!, { gcp: { accessToken: async () => gcp.token }, fetch: gcp.fetch });
    gcp.misbehave = "bad-signature";
    await expect(buildAuditPackSigned(world(), PERIOD, signer, now())).rejects.toMatchObject({ code: "bad_signature" });
  });
});
