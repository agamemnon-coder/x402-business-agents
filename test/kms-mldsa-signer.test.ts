// P04-006, P15-006, X-PLAN-004 (10 Dec 2026): Purser Cloud's server-side ML-DSA-65 signature over each checkpoint's
// anchor made by an external KMS (Google Cloud KMS, src/crypto/signer/googleKmsSigner.ts), so the private key is never
// in the Worker's memory or env. Selected by configuration (PURSER_GCP_KMS_ML_DSA_KEY + PURSER_GCP_KMS_CREDENTIALS),
// the KMS's public key pinned by SHA-256 in a committed manifest, a KMS that cannot be reached or answers with another
// key refused with no signature and no fallback to a local key, and nothing secret in a log line or an error.
// Only fakes (test/fakes/kms.ts: Cloud KMS and Google's token endpoint); no network, no real credential.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { audit } from "../src/audit/log.js";
import { checkpointRefusal, resetCheckpointMemory } from "../src/audit/checkpointer.js";
import { openDb } from "../src/db/open.js";
import { loadPq, pqVerify } from "../src/audit/pq.js";
import { sqliteSql } from "../cloud/src/node.js";
import { anchorSignatureValid, anchorSignerFrom, companyCheckpointKey, companyCheckpoints, ROTATE_AFTER_DAYS } from "../cloud/src/engine/checkpoints.js";
import { crc32c } from "../src/crypto/signer/gcpKms.js";
import { googleKmsConfig, openGoogleKmsSigner } from "../src/crypto/signer/googleKmsSigner.js";
import { serviceAccountAccessToken } from "../src/crypto/signer/googleServiceAccount.js";
import { KMS_PINS_SCHEMA, parseKmsPins, type KmsPins, type KmsSigner } from "../src/crypto/signer/kmsSigner.js";
import { externalMu, sha256Hex, SignerError, verifySignature } from "../src/crypto/signer/signer.js";
import COMMITTED from "../docs/security/kms-public-keys.json" with { type: "json" };
import { fakeGcpKms, fakeGoogleServiceAccount, FakeKey } from "./fakes/kms.js";

const SECRET = "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef";
const T = "t_kms_mldsa_co1";
const VERSION = "projects/purser-test-project/locations/europe-west4/keyRings/purser-signing/cryptoKeys/checkpoint-anchor-ml-dsa-65/cryptoKeyVersions/1";
const CONTEXT = new TextEncoder().encode("purser.checkpoint/v1");
const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
afterEach(() => { resetCheckpointMemory(); vi.restoreAllMocks(); });

function world(o: { pinOf?: FakeKey } = {}) {
  const gcp = fakeGcpKms();
  const key = new FakeKey("ml-dsa-65");
  gcp.keys.set(VERSION, { key, algorithm: "PQ_SIGN_ML_DSA_65_EXTERNAL_MU" });
  const sa = fakeGoogleServiceAccount(gcp);
  const pins: KmsPins = parseKmsPins({ v: KMS_PINS_SCHEMA, keys: [{ provider: "gcp-kms", purpose: "checkpoint-anchor", key_version: VERSION, algorithm: "PQ_SIGN_ML_DSA_65_EXTERNAL_MU", public_key_sha256: sha256Hex((o.pinOf ?? key).publicKey), pinned_at: "2026-12-10" }] });
  const env = { PURSER_GCP_KMS_ML_DSA_KEY: VERSION, PURSER_GCP_KMS_CREDENTIALS: sa.credentialJson };
  return { gcp, key, sa, pins, env, access: { fetch: sa.fetch, pins } };
}

function ledger() {
  const sql = sqliteSql();
  const db = openDb(":memory:");
  const now = () => new Date("2026-12-10T10:00:00Z");
  return { sql, db, now };
}
const sigRow = (sql: ReturnType<typeof sqliteSql>) => sql.first<{ n: number; checkpoint_id: string; statement: string; signer: string; public_key: string; pq_public_key: string; sig: string; pq_sig: string }>("SELECT * FROM engine_checkpoint_anchor_sigs WHERE tenant_id = ?", [T]);
/** Anchors signed by any key, in either table (none when the tables were never made). */
const anyAnchor = async (sql: ReturnType<typeof sqliteSql>) => {
  for (const t of ["engine_checkpoint_anchor_sigs", "engine_checkpoint_anchors"]) {
    try { if (await sql.first(`SELECT 1 FROM ${t} WHERE tenant_id = ?`, [T])) return true; } catch { /* no such table */ }
  }
  return false;
};
const pay = (db: ReturnType<typeof openDb>, id: string, now: () => Date) => audit(db, "treasury", "refund.paid", id, { amount: "5.00", origin: null }, now());

describe("selecting the signer by configuration", () => {
  it("is the local key when neither setting is set, the KMS when both are, and refused when only one is or two signers are chosen", async () => {
    expect(googleKmsConfig({})).toBeNull();
    expect(await anchorSignerFrom({})).toBeNull();
    expect(() => googleKmsConfig({ PURSER_GCP_KMS_ML_DSA_KEY: VERSION })).toThrow(/PURSER_GCP_KMS_CREDENTIALS is not/);
    expect(() => googleKmsConfig({ PURSER_GCP_KMS_CREDENTIALS: "{}" })).toThrow(/PURSER_GCP_KMS_ML_DSA_KEY is not/);
    expect(await anchorSignerFrom({ PURSER_GCP_KMS_ML_DSA_KEY: VERSION })).toBeInstanceOf(Error);
    const w = world();
    const both = await anchorSignerFrom({ ...w.env, PURSER_SIGNER: "aws-kms", PURSER_SIGNER_ED25519_KEY: "arn:aws:kms:eu-west-1:111122223333:key/a", PURSER_SIGNER_ML_DSA_KEY: "arn:aws:kms:eu-west-1:111122223333:key/b" }, w.access);
    expect(String(both)).toMatch(/choose one anchor signer/);
  });

  it("the committed manifest parses and pins only the owner's Cloud KMS key; a configured key version it does not list is refused", async () => {
    // Pinned 21 Dec 2026 by the owner (docs/security/runbooks/google-kms-signer.md, step 6): the SHA-256 of the key's
    // NIST_PQC public key (1,952 bytes) as gcloud fetched it.
    expect(parseKmsPins(COMMITTED).keys.map((k) => [k.provider, k.purpose, k.algorithm, k.key_version.split("/").slice(0, 2).join("/"), k.public_key_sha256])).toEqual([
      ["gcp-kms", "checkpoint-anchor", "PQ_SIGN_ML_DSA_65_EXTERNAL_MU", "projects/purser-signing-14524", "d590f9b1de80836c1da55f1fb7f4cde9e62f4b60ad051a4c474f8a78fcdc74c0"],
    ]);
    const w = world();
    const r = await anchorSignerFrom(w.env, { fetch: w.sa.fetch });
    expect(r).toBeInstanceOf(SignerError);
    expect((r as SignerError).code).toBe("bad_config");
    expect(String(r)).toMatch(/no pinned public key in docs\/security\/kms-public-keys\.json/);
    // Nothing was asked of the KMS: no pin, no call.
    expect(w.gcp.requests).toEqual([]);
  });
});

describe("a checkpoint signed through the KMS", { timeout: 60_000 }, () => {
  it("verifies with the pinned public key, and the anchor names the KMS key version that signed it", async () => {
    await loadPq();
    const w = world();
    const kms = await anchorSignerFrom(w.env, w.access) as KmsSigner;
    expect(kms).not.toBeInstanceOf(Error);
    expect(kms).toMatchObject({ provider: "gcp-kms", algorithm: "ml-dsa-65", keyVersion: VERSION, signer: `gcp-kms:${VERSION}`, publicKeySha256: w.pins.keys[0]!.public_key_sha256 });

    const s = ledger();
    const cp = await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: kms });
    expect(cp.on).toBe(true);
    pay(s.db, "r1", s.now);
    expect(checkpointRefusal(s.db, "payment", s.now())).toBeNull();
    await cp.anchor();
    const row = (await sigRow(s.sql))!;
    const anchor = (await s.sql.first<{ n: number; checkpoint_id: string }>("SELECT n, checkpoint_id FROM engine_checkpoint_anchors WHERE tenant_id = ?", [T]))!;
    expect(row).toMatchObject({ n: anchor.n, checkpoint_id: anchor.checkpoint_id, signer: `gcp-kms:${VERSION}` });
    expect(anchor.n).toBeGreaterThanOrEqual(2);

    // Anyone verifies it with the public key alone: the one the manifest pins.
    const pub = Buffer.from(row.pq_public_key, "base64url");
    expect(sha256Hex(pub)).toBe(w.pins.keys[0]!.public_key_sha256);
    expect(pqVerify("checkpoint", row.statement, row.pq_sig, row.pq_public_key)).toBe(true);
    expect(ml_dsa65.verify(Buffer.from(row.pq_sig, "base64url"), new TextEncoder().encode(row.statement), pub, { context: CONTEXT })).toBe(true);
    const own = companyCheckpointKey(SECRET, T);
    expect(anchorSignatureValid(row, [{ publicKey: own.publicKey, pqPublicKey: b64u(w.key.publicKey) }])).toBe(true);
    // The company's own ML-DSA key did not sign it.
    expect(anchorSignatureValid(row, [{ publicKey: own.publicKey, pqPublicKey: own.pq!.publicKey }])).toBe(false);

    // The next start trusts the KMS's anchor.
    resetCheckpointMemory();
    expect((await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: kms })).on).toBe(true);
  });

  it("the yearly change of the company's own key goes on under the KMS's anchor, also when the KMS did not answer on that day", async () => {
    await loadPq();
    const w = world(), s = ledger(), kms = await anchorSignerFrom(w.env, w.access) as KmsSigner;
    let day = 0;
    const now = () => new Date(Date.parse("2026-12-10T10:00:00Z") + day * 864e5);
    const start = (anchorSigner: KmsSigner) => { resetCheckpointMemory(); return companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now, anchorSigner }); };
    await start(kms);
    const first = (await sigRow(s.sql))!;
    day = ROTATE_AFTER_DAYS;
    // The chain is handed over, its anchor is not signed: held, and nothing is paid.
    await start({ ...kms, sign: async () => { throw new Error("the KMS does not answer"); } });
    expect(checkpointRefusal(s.db, "payment", now())).toMatch(/did not sign/);
    expect((await sigRow(s.sql))!.public_key).toBe(first.public_key);
    day++;
    expect((await start(kms)).on).toBe(true);
    expect(checkpointRefusal(s.db, "payment", now())).toBeNull();
    const row = (await sigRow(s.sql))!;
    expect(row.signer).toBe(`gcp-kms:${VERSION}`);
    expect(row.n).toBeGreaterThan(first.n);
    expect(anchorSignatureValid(row, [{ publicKey: row.public_key, pqPublicKey: b64u(w.key.publicKey) }])).toBe(true);
    expect(row.public_key).not.toBe(first.public_key);
    expect((await start(kms)).on).toBe(true);
  });

  it("each request carries the exact digest: FIPS 204's mu over the message and context, its CRC32C, never the message", async () => {
    await loadPq();
    const w = world();
    const token = serviceAccountAccessToken({ credentialJson: w.sa.credentialJson, name: "PURSER_GCP_KMS_CREDENTIALS", fetch: w.sa.fetch });
    const kms = await openGoogleKmsSigner({ keyVersion: VERSION, pins: w.pins, accessToken: token, fetch: w.sa.fetch });
    const message = new TextEncoder().encode('{"v":"purser.checkpoint-anchor/v1","n":7}');
    const out = await kms.sign(message, CONTEXT);
    expect(out).toMatchObject({ keyVersion: VERSION, signer: `gcp-kms:${VERSION}` });
    expect(verifySignature("ml-dsa-65", w.key.publicKey, message, out.signature, CONTEXT)).toBe(true);

    const [get, sign] = w.gcp.requests;
    expect(get).toMatchObject({ method: "GET", path: `/v1/${VERSION}/publicKey?publicKeyFormat=NIST_PQC`, body: null });
    const mu = externalMu(w.key.publicKey, message, CONTEXT);
    expect(sign).toEqual({ method: "POST", path: `/v1/${VERSION}:asymmetricSign`, body: { digest: { externalMu: Buffer.from(mu).toString("base64") }, digestCrc32c: String(crc32c(mu)) } });
    expect(w.gcp.requests).toHaveLength(2);

    // One short-lived token, asked with an RS256 assertion for the cloudkms scope only, for at most an hour.
    expect(w.sa.tokenRequests).toHaveLength(1);
    const { header, claims } = w.sa.tokenRequests[0]!;
    expect(header).toMatchObject({ alg: "RS256", typ: "JWT" });
    expect(claims).toMatchObject({ iss: "purser-kms-signer@purser-test-project.iam.gserviceaccount.com", aud: "https://oauth2.googleapis.com/token", scope: "https://www.googleapis.com/auth/cloudkms" });
    expect(Number(claims.exp) - Number(claims.iat)).toBeLessThanOrEqual(3600);
    await kms.sign(message, CONTEXT);
    expect(w.sa.tokenRequests).toHaveLength(1);
  });
});

describe("a wrong or changed public key is refused", { timeout: 60_000 }, () => {
  it("a KMS key whose public key is not the pinned one: refused at once, and the company's ledger fails closed", async () => {
    await loadPq();
    const w = world({ pinOf: new FakeKey("ml-dsa-65") });
    const r = await anchorSignerFrom(w.env, w.access);
    expect(r).toBeInstanceOf(SignerError);
    expect((r as SignerError).code).toBe("public_key_mismatch");
    // Only its public key was read: nothing was signed.
    expect(w.gcp.requests.map((q) => q.method)).toEqual(["GET"]);
    const s = ledger();
    const cp = await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: r as Error });
    expect(cp.on).toBe(false);
    expect(checkpointRefusal(s.db, "payment", s.now())).toMatch(/cannot be used.*public key.*no local key signs in its place/);
    expect(await anyAnchor(s.sql)).toBe(false);
  });

  it("a KMS that answers another key's public key, or another key version's: refused", async () => {
    const other = world();
    other.gcp.misbehave = "other-key";
    expect(((await anchorSignerFrom(other.env, other.access)) as SignerError).code).toBe("public_key_mismatch");
    const wrong = world();
    wrong.gcp.misbehave = "wrong-key-id";
    expect(((await anchorSignerFrom(wrong.env, wrong.access)) as SignerError).code).toBe("key_id_mismatch");
  });

  it("a key changed in the KMS after it was opened: its signature is refused, nothing is recorded, and the ledger is held", async () => {
    await loadPq();
    const w = world();
    const kms = await anchorSignerFrom(w.env, w.access) as KmsSigner;
    const s = ledger();
    const cp = await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: kms });
    const before = (await sigRow(s.sql))!;
    w.gcp.keys.set(VERSION, { key: new FakeKey("ml-dsa-65"), algorithm: "PQ_SIGN_ML_DSA_65_EXTERNAL_MU" });
    await expect(kms.sign(new Uint8Array([1, 2, 3]), CONTEXT)).rejects.toMatchObject({ code: "bad_signature" });
    pay(s.db, "r1", s.now);
    await cp.anchor();
    expect(await sigRow(s.sql)).toEqual(before);
    expect(checkpointRefusal(s.db, "payment", s.now())).toMatch(/did not sign.*fail closed; no local key signs in its place/);
  });
});

describe("rotating the KMS key to a new version", { timeout: 60_000 }, () => {
  it("an anchor the old version signed verifies while the manifest still pins it, and fails closed once it does not", async () => {
    await loadPq();
    const w = world();
    const v1 = await anchorSignerFrom(w.env, w.access) as KmsSigner;
    const s = ledger();
    await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: v1 });
    expect((await sigRow(s.sql))!.signer).toBe(`gcp-kms:${VERSION}`);

    const V2 = VERSION.replace(/\/1$/, "/2");
    const k2 = new FakeKey("ml-dsa-65");
    w.gcp.keys.set(V2, { key: k2, algorithm: "PQ_SIGN_ML_DSA_65_EXTERNAL_MU" });
    const pin2 = { ...w.pins.keys[0]!, key_version: V2, public_key_sha256: sha256Hex(k2.publicKey) };
    const env2 = { ...w.env, PURSER_GCP_KMS_ML_DSA_KEY: V2 };
    const v2 = await anchorSignerFrom(env2, { fetch: w.sa.fetch, pins: parseKmsPins({ ...w.pins, keys: [w.pins.keys[0]!, pin2] }) }) as KmsSigner;
    expect(v2.trustedPublicKeySha256).toEqual([w.pins.keys[0]!.public_key_sha256, pin2.public_key_sha256]);
    resetCheckpointMemory();
    const cp = await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: v2 });
    expect(cp.on).toBe(true);
    pay(s.db, "r1", s.now);
    await cp.anchor();
    expect((await sigRow(s.sql))!.signer).toBe(`gcp-kms:${V2}`);

    // The old pin removed and a stored anchor still from version 1: refused at the start.
    const s2 = ledger();
    await companyCheckpoints({ db: s2.db, sql: s2.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s2.now, anchorSigner: v1 });
    resetCheckpointMemory();
    const only2 = await anchorSignerFrom(env2, { fetch: w.sa.fetch, pins: parseKmsPins({ ...w.pins, keys: [pin2] }) }) as KmsSigner;
    expect((await companyCheckpoints({ db: s2.db, sql: s2.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s2.now, anchorSigner: only2 })).on).toBe(false);
    expect(checkpointRefusal(s2.db, "payment", s2.now())).toMatch(/carries no signature this deployment's keys verify/);
  });
});

describe("KMS unreachable with KMS configured: no signature and no fallback", { timeout: 60_000 }, () => {
  it("at the start: no signer, the ledger refuses, and no anchor is signed by any key", async () => {
    await loadPq();
    const w = world();
    w.sa.misbehave = "offline";
    const r = await anchorSignerFrom(w.env, w.access);
    expect(r).toBeInstanceOf(SignerError);
    expect(String(r)).toMatch(/could not be reached/);
    const s = ledger();
    const cp = await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: r as Error });
    expect(cp.on).toBe(false);
    expect(checkpointRefusal(s.db, "payment", s.now())).toMatch(/fail closed/);
    expect(await anyAnchor(s.sql)).toBe(false);
    // A token endpoint that refuses the account is the same: no signer.
    const refused = world();
    refused.sa.misbehave = "refuse";
    expect(String(await anchorSignerFrom(refused.env, refused.access))).toMatch(/token endpoint refused .* \(400 invalid_grant\)/);
  });

  it("after the start: the anchor is not moved, nothing is signed locally, payments are refused until the KMS signs again", async () => {
    await loadPq();
    const w = world();
    const kms = await anchorSignerFrom(w.env, w.access) as KmsSigner;
    const s = ledger();
    const cp = await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: kms });
    const before = (await sigRow(s.sql))!;
    expect(before.signer).toBe(`gcp-kms:${VERSION}`);
    const signsBefore = w.gcp.requests.filter((q) => q.path.endsWith(":asymmetricSign")).length;

    w.sa.misbehave = "offline";
    pay(s.db, "r1", s.now);
    await cp.anchor();
    expect(await sigRow(s.sql)).toEqual(before);
    expect(checkpointRefusal(s.db, "payment", s.now())).toMatch(/did not sign/);
    expect(checkpointRefusal(s.db, "key enrolment", s.now())).toMatch(/did not sign/);
    await cp.anchor();
    expect(await sigRow(s.sql)).toEqual(before);

    // Back: the pending anchor is signed by the KMS, and only then does the ledger take payments again.
    w.sa.misbehave = null;
    await cp.anchor();
    const after = (await sigRow(s.sql))!;
    expect(after.n).toBeGreaterThan(before.n);
    expect(after.signer).toBe(`gcp-kms:${VERSION}`);
    expect(pqVerify("checkpoint", after.statement, after.pq_sig, b64u(w.key.publicKey))).toBe(true);
    expect(checkpointRefusal(s.db, "payment", s.now())).toBeNull();
    expect(w.gcp.requests.filter((q) => q.path.endsWith(":asymmetricSign")).length).toBe(signsBefore + 1);
  });
});

describe("no key material in logs or errors", { timeout: 60_000 }, () => {
  it("neither the service account's key, its JSON, the access token nor a signature reaches a log line or an error", async () => {
    await loadPq();
    const lines: string[] = [];
    for (const m of ["log", "warn", "error", "info", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
    const errors: string[] = [];
    const note = (r: unknown) => { if (r instanceof Error) errors.push(`${r.name} ${r.message} ${r.stack ?? ""}`); };

    // The token endpoint refuses, echoing part of the key in its description (the fake does on purpose).
    const refused = world();
    refused.sa.misbehave = "refuse";
    note(await anchorSignerFrom(refused.env, refused.access));
    // A credential that is not one, a private key that is not RSA.
    note(await anchorSignerFrom({ ...refused.env, PURSER_GCP_KMS_CREDENTIALS: refused.sa.credentialJson.replace("service_account", "user") }, refused.access));
    const broken = JSON.parse(refused.sa.credentialJson) as Record<string, string>;
    broken.private_key = broken.private_key!.replace(/[A-Za-z]{30}/, "A".repeat(30));
    note(await anchorSignerFrom({ ...refused.env, PURSER_GCP_KMS_CREDENTIALS: JSON.stringify(broken) }, refused.access));
    // Unreachable, at the start and while signing; a changed key.
    const off = world();
    off.sa.misbehave = "offline";
    note(await anchorSignerFrom(off.env, off.access));
    const w = world();
    const kms = await anchorSignerFrom(w.env, w.access) as KmsSigner;
    const s = ledger();
    const cp = await companyCheckpoints({ db: s.db, sql: s.sql, tenantId: T, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null, now: s.now, anchorSigner: kms });
    w.sa.misbehave = "offline";
    pay(s.db, "r1", s.now);
    await cp.anchor();
    await kms.sign(new Uint8Array([9]), CONTEXT).catch(note);
    w.sa.misbehave = null;
    w.gcp.keys.set(VERSION, { key: new FakeKey("ml-dsa-65"), algorithm: "PQ_SIGN_ML_DSA_65_EXTERNAL_MU" });
    await kms.sign(new Uint8Array([9]), CONTEXT).catch(note);
    const refusal = checkpointRefusal(s.db, "payment", s.now());

    expect(errors.length).toBeGreaterThanOrEqual(6);
    expect(lines.some((l) => l.includes("engine_checkpoints_held"))).toBe(true);
    const said = [...lines, ...errors, refusal ?? ""].join("\n");
    for (const sa of [refused.sa, off.sa, w.sa]) {
      const body = sa.privateKeyPem.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
      for (let i = 0; i + 24 <= body.length; i += 24) expect(said).not.toContain(body.slice(i, i + 24));
      expect(said).not.toContain(sa.credentialJson.slice(0, 60));
      expect(said).not.toContain(String((JSON.parse(sa.credentialJson) as { private_key_id: string }).private_key_id));
    }
    for (const g of [refused.gcp, off.gcp, w.gcp]) expect(said).not.toContain(g.token);
    expect(said).not.toMatch(/Bearer\s+[A-Za-z0-9_-]{10}/);
    expect(said).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
  });
});
