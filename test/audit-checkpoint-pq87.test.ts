// The highest level (4 Dec; src/audit/pq.ts, docs/security/post-quantum.md): a second hybrid suite, "ed25519+ml-dsa-87"
// (ML-DSA-87, FIPS 204 category 5), for audit checkpoints, money rows' intents and Purser's signature on a proof bundle,
// after CIRG statement 1 ("choose the highest security level each application can support"). Its key comes from the same
// Ed25519 seed under its own HKDF info; a chain keeps its suite; once a chain has an ML-DSA-87 line, an ML-DSA-65 or an
// Ed25519-only line after it is a downgrade; an ML-DSA-87 leg carrying an ML-DSA-65 key, and a suite this code does not
// know, are refused. Records signed before keep verifying. Test keys only.
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CHECKPOINT_SCHEMA, checkpointId, INTENT_SCHEMA, keyIdOf, parseCheckpoint, rawPublicKey, signCheckpoint, signIntent, splitCheckpointFile,
  verifyCheckpointedLedger, type Checkpoint, type CheckpointBody, type Intent,
} from "../src/audit/checkpoint.js";
import { chainSuite, checkpointHealth, checkpointRefusal, resetCheckpointMemory, signerForChain, withPq, writeCheckpoint } from "../src/audit/checkpointer.js";
import { audit, GENESIS, type AuditRowStored } from "../src/audit/log.js";
import {
  ed25519Seed, HYBRID_SCHEME, HYBRID_SCHEME_87, ML_DSA_65, ML_DSA_87, ML_DSA_87_INFO, ML_DSA_INFO, mlDsaFromSeed, pqSignerFor, pqVerify, type PqSigner,
} from "../src/audit/pq.js";
import { CRYPTO_DISABLE_ENV, RECORD_SUITE_ENV } from "../src/config/cryptoAgility.js";
import { openDb } from "../src/db/open.js";
import type { ProofBundle } from "../src/proof/bundle.js";
import { verifyProofBundleNode } from "../src/proof/bundleNode.js";
import { pqProofVerify, signProofBundle } from "../src/proof/bundleSignature.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";

const T = "2026-12-04T10:00:00.000Z";
const A = generateKeyPairSync("ed25519").privateKey;
const pubA = rawPublicKey(A);
const pq65 = pqSignerFor(A, 65);
const pq87 = pqSignerFor(A, 87);
const file = (...xs: object[]) => xs.map((x) => `${JSON.stringify(x)}\n`).join("");
const body = (key: KeyObject, over: Pick<CheckpointBody, "n" | "entries" | "head" | "prev">): CheckpointBody => {
  const pub = rawPublicKey(key);
  return { v: CHECKPOINT_SCHEMA, ts: T, key_id: keyIdOf(pub), public_key: pub, ...over };
};
const cp = (n: number, prev: string, pq?: PqSigner, key: KeyObject = A) => signCheckpoint(body(key, { n, entries: 0, head: GENESIS, prev }), key, pq);
const intentOf = (seq: number, pq?: PqSigner) => signIntent({ v: INTENT_SCHEMA, seq, row_hash: "c".repeat(64), ts: T, key_id: keyIdOf(pubA), public_key: pubA }, A, pq);
const verify = (text: string, trusted = [pubA]) => verifyCheckpointedLedger({ rows: [], checkpoints: text, trusted });

afterEach(() => { delete process.env[CRYPTO_DISABLE_ENV]; delete process.env[RECORD_SUITE_ENV]; });

describe("the ML-DSA-87 key: from the same Ed25519 seed, never the ML-DSA-65 key", () => {
  it("has its own HKDF info, FIPS 204's sizes, and is stable per Ed25519 key", () => {
    expect(ML_DSA_87_INFO).toBe("purser/checkpoint/ml-dsa-87/v1");
    expect(ML_DSA_87_INFO).not.toBe(ML_DSA_INFO);
    expect(pq87).toMatchObject({ level: 87 });
    expect(Buffer.from(pq87.publicKey, "base64url")).toHaveLength(ML_DSA_87.publicKey);
    expect(mlDsaFromSeed(ed25519Seed(A), 87).publicKey).toBe(pq87.publicKey);
    expect(pq87.publicKey).not.toBe(pq65.publicKey);
  });
});

describe("an ML-DSA-87 chain", () => {
  const one = cp(1, GENESIS, pq87);
  const two = cp(2, checkpointId(one), pq87);

  it("names its suite inside what both keys sign, and verifies, counted as ML-DSA-87", () => {
    expect(one).toMatchObject({ sig_scheme: HYBRID_SCHEME_87, pq_public_key: pq87.publicKey });
    expect(Buffer.from(one.pq_sig!, "base64url")).toHaveLength(ML_DSA_87.signature);
    expect(parseCheckpoint(JSON.stringify(one))).toEqual(one);
    const i = intentOf(1, pq87);
    expect(verify(file(one, two, i))).toMatchObject({ ok: true, checkpoints: 2, schemes: { [HYBRID_SCHEME_87]: 2, [HYBRID_SCHEME]: 0, ed25519: 0 }, intentSchemes: { [HYBRID_SCHEME_87]: 1 } });
  });

  it("refuses a step down: an ML-DSA-65 checkpoint after it (downgrade), even under the chain's own keys", () => {
    const down = cp(3, checkpointId(two), pq65);
    const r = verify(file(one, two, down));
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatchObject({ code: "downgrade", n: 3, detail: expect.stringContaining("a lower security level cannot follow a higher one") });
  });

  it("refuses an ML-DSA-65 intent after it, and an Ed25519-only one (downgrade)", () => {
    for (const i of [intentOf(1, pq65), intentOf(1)]) {
      const r = verify(file(one, two, i));
      expect(r.ok).toBe(false);
      expect(r.problems[0]).toMatchObject({ code: "downgrade", seq: 1 });
    }
  });

  it("refuses an Ed25519-only checkpoint after it (downgrade)", () => {
    expect(verify(file(one, two, cp(3, checkpointId(two)))).problems[0]).toMatchObject({ code: "downgrade", n: 3 });
  });

  it("refuses an ML-DSA-87 leg that carries an ML-DSA-65 key (and the other way round): malformed, named", () => {
    const mixed = { ...one, pq_public_key: pq65.publicKey };
    expect(parseCheckpoint(JSON.stringify(mixed))).toBe(`pq_public_key is an ML-DSA-65 key, but sig_scheme ${HYBRID_SCHEME_87} is ML-DSA-87`);
    expect(verify(file(mixed)).problems[0]).toMatchObject({ code: "malformed" });
    const back = { ...cp(1, GENESIS, pq65), pq_public_key: pq87.publicKey };
    expect(parseCheckpoint(JSON.stringify(back))).toBe(`pq_public_key is an ML-DSA-87 key, but sig_scheme ${HYBRID_SCHEME} is ML-DSA-65`);
    // An ML-DSA-65-sized signature on an ML-DSA-87 line.
    expect(parseCheckpoint(JSON.stringify({ ...one, pq_sig: cp(1, GENESIS, pq65).pq_sig }))).toBe("pq_sig is not an ML-DSA-87 signature");
    // The ML-DSA-87 half is checked at level 87: an ML-DSA-65 verification of it fails.
    expect(pqVerify("checkpoint", "x", one.pq_sig!, pq87.publicKey, 65)).toBe(false);
  });

  it("refuses a suite this code does not know, and a relabelled suite (Ed25519 signed the marker)", () => {
    for (const s of ["ed25519+ml-dsa-44", "ed25519+slh-dsa-sha2-192s", "ED25519+ML-DSA-87", ""]) {
      expect(parseCheckpoint(JSON.stringify({ ...one, sig_scheme: s }))).toMatch(/is not a suite this code knows/);
      expect(verify(file({ ...one, sig_scheme: s })).problems[0]).toMatchObject({ code: "malformed" });
    }
    // Relabelled as ML-DSA-65 with a matching-size forged key and signature cannot be built from it; relabel the marker
    // alone and the Ed25519 signature no longer covers it.
    const relabelled = { ...two, sig_scheme: HYBRID_SCHEME };
    expect(verify(file(one, relabelled)).ok).toBe(false);
  });

  it("an ML-DSA-87 signature that does not verify is refused, though Ed25519 does", () => {
    const other = pqSignerFor(generateKeyPairSync("ed25519").privateKey, 87);
    const forged = { ...one, pq_sig: cp(1, GENESIS, other).pq_sig };
    expect(verify(file(forged)).problems[0]).toMatchObject({ code: "bad_signature", detail: expect.stringContaining("ML-DSA-87 signature does not verify") });
  });

  it("a rotation keeps the suite: rotate_to must name an ML-DSA-87 key", () => {
    const B = generateKeyPairSync("ed25519").privateKey;
    const bad = signCheckpoint({ ...body(A, { n: 1, entries: 0, head: GENESIS, prev: GENESIS }), rotate_to: { key_id: keyIdOf(rawPublicKey(B)), public_key: rawPublicKey(B), pq_public_key: pqSignerFor(B, 65).publicKey } }, A, pq87);
    expect(parseCheckpoint(JSON.stringify(bad))).toMatch(/rotate_to names an ML-DSA-65 key, but the checkpoint is ML-DSA-87/);
  });
});

describe("records signed before keep verifying; an ML-DSA-65 chain may not jump up mid-chain without a rotation", () => {
  it("an Ed25519-only chain, then ML-DSA-65: verifies as before", () => {
    const one = cp(1, GENESIS);
    const two = cp(2, checkpointId(one), pq65);
    expect(verify(file(one, two))).toMatchObject({ ok: true, schemes: { ed25519: 1, [HYBRID_SCHEME]: 1, [HYBRID_SCHEME_87]: 0 } });
  });

  it("an ML-DSA-65 chain then an ML-DSA-87 line under another ML-DSA key: refused (no checkpoint introduced that key)", () => {
    const one = cp(1, GENESIS, pq65);
    const r = verify(file(one, cp(2, checkpointId(one), pq87)));
    expect(r.problems[0]).toMatchObject({ code: "unknown_key", n: 2 });
  });
});

describe("the crypto-agility switch over the record suites", () => {
  it("ML-DSA-87 taken off the list: an ML-DSA-87 chain is refused, naming the switch", () => {
    const one = cp(1, GENESIS, pq87);
    process.env[CRYPTO_DISABLE_ENV] = "record-suite:ed25519+ml-dsa-87";
    expect(verify(file(one)).problems[0]).toMatchObject({ code: "scheme_disabled", n: 1, detail: expect.stringContaining("record-suite:ed25519+ml-dsa-87 is disabled by the crypto-agility switch") });
  });
});

describe("the runner: a new chain takes the configured suite, an existing chain keeps its own", () => {
  let fx: CheckpointFixture;
  beforeEach(() => { fx = useCheckpointKey({ file: true }); });
  afterEach(() => fx.restore());
  const lines = () => splitCheckpointFile(readFileSync(fx.file!, "utf8")).map(parseCheckpoint) as (Checkpoint | Intent)[];
  const ledgerRows = (db: ReturnType<typeof openDb>) => db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];

  it("PURSER_RECORD_SUITE=ed25519+ml-dsa-87: a new chain's checkpoints and intents are ML-DSA-87, health says so", () => {
    process.env[RECORD_SUITE_ENV] = HYBRID_SCHEME_87;
    const db = openDb(":memory:");
    audit(db, "system", "refund.paid", "r1", { origin: null });
    const ls = lines();
    expect(ls.length).toBeGreaterThan(1);
    expect(new Set(ls.map((l) => l.sig_scheme))).toEqual(new Set([HYBRID_SCHEME_87]));
    const k87 = pqSignerFor(fx.key.key, 87);
    expect(checkpointHealth(db)).toMatchObject({ state: "ok", sig_scheme: HYBRID_SCHEME_87, pq_public_key: k87.publicKey });
    expect(checkpointRefusal(db, "payment")).toBeNull();
    expect(verifyCheckpointedLedger({ rows: ledgerRows(db), checkpoints: readFileSync(fx.file!, "utf8"), trusted: [fx.key.publicKey, k87.publicKey] })).toMatchObject({ ok: true, intentSchemes: { [HYBRID_SCHEME_87]: 1 } });
  });

  it("an existing ML-DSA-65 chain stays ML-DSA-65 when the new-chain suite says ML-DSA-87: no downgrade, no jump", () => {
    const db = openDb(":memory:");
    resetCheckpointMemory(db);
    writeFileSync(fx.file!, file(signCheckpoint({ v: CHECKPOINT_SCHEMA, n: 1, entries: 0, head: GENESIS, ts: T, key_id: keyIdOf(fx.key.publicKey), public_key: fx.key.publicKey, prev: GENESIS }, fx.key.key, pqSignerFor(fx.key.key, 65))));
    process.env[RECORD_SUITE_ENV] = HYBRID_SCHEME_87;
    audit(db, "system", "refund.paid", "r1", { origin: null });
    expect(new Set(lines().map((l) => l.sig_scheme))).toEqual(new Set([HYBRID_SCHEME]));
    expect(checkpointRefusal(db, "payment")).toBeNull();
    expect(chainSuite(readFileSync(fx.file!, "utf8"))).toBe(HYBRID_SCHEME);
  });

  it("no hybrid suite on the list: the configuration is broken, and every sensitive operation is refused (fail closed)", () => {
    process.env[CRYPTO_DISABLE_ENV] = "record-suite:ed25519+ml-dsa-65,record-suite:ed25519+ml-dsa-87";
    const db = openDb(":memory:");
    expect(writeCheckpoint(db, { init: true })).toMatchObject({ ok: false, reason: expect.stringContaining("allows no hybrid record suite") });
    expect(checkpointRefusal(db, "payment")).not.toBeNull();
  });

  it("signerForChain: the chain's last hybrid line decides; none, the new-chain suite", () => {
    const s = withPq({ key: fx.key.key, publicKey: fx.key.publicKey, keyId: keyIdOf(fx.key.publicKey) }, 65);
    expect(signerForChain(s, "").pq).toMatchObject({ level: 65 });
    process.env[RECORD_SUITE_ENV] = HYBRID_SCHEME_87;
    expect(signerForChain(s, "").pq).toMatchObject({ level: 87 });
    expect(signerForChain(s, file(cp(1, GENESIS, pq65))).pq).toMatchObject({ level: 65 });
    expect(chainSuite(file(cp(1, GENESIS, pq87)))).toBe(HYBRID_SCHEME_87);
    expect(chainSuite('{"sig_scheme":"ed25519+ml-dsa-99"}')).toBeNull();
  });
});

describe("Purser's signature on a proof bundle at ML-DSA-87", () => {
  const sample = JSON.parse(readFileSync(new URL("../docs/proof/try-paid.json", import.meta.url), "utf8")) as ProofBundle;
  const signed = signProofBundle({ ...sample, purser_signature: undefined }, { key: A, publicKey: pubA, keyId: keyIdOf(pubA), pq: pq87 });

  it("names the suite in the signed header and verifies, both halves", async () => {
    expect(signed.purser_signature).toMatchObject({ sig_scheme: HYBRID_SCHEME_87, pq_public_key: pq87.publicKey });
    const r = await verifyProofBundleNode(signed, { pqVerify: pqProofVerify, trusted: [pubA, pq87.publicKey] });
    expect(r.purser).toMatchObject({ state: "verified", words: expect.stringContaining("ML-DSA-87") });
  });

  it("relabelled as ML-DSA-65, or with an ML-DSA-65 key in the ML-DSA-87 suite: refused", async () => {
    const relabelled = { ...signed, purser_signature: { ...signed.purser_signature!, sig_scheme: HYBRID_SCHEME } };
    expect((await verifyProofBundleNode(relabelled, { pqVerify: pqProofVerify })).purser.state).toBe("failed");
    const mixed = { ...signed, purser_signature: { ...signed.purser_signature!, pq_public_key: pq65.publicKey } };
    expect((await verifyProofBundleNode(mixed, { pqVerify: pqProofVerify })).purser).toMatchObject({ state: "failed", words: expect.stringContaining("wrong size for its suite") });
    const unknown = { ...signed, purser_signature: { ...signed.purser_signature!, sig_scheme: "ed25519+ml-dsa-44" } } as unknown as ProofBundle;
    expect((await verifyProofBundleNode(unknown, { pqVerify: pqProofVerify })).purser.state).toBe("failed");
    expect(pqProofVerify("purser.proof-bundle/v2", "m", signed.purser_signature!.pq_sig, pq87.publicKey, "ed25519+ml-dsa-44")).toBe(false);
  });

  it("an ML-DSA-65 bundle made before keeps verifying", async () => {
    const old = signProofBundle({ ...sample, purser_signature: undefined }, { key: A, publicKey: pubA, keyId: keyIdOf(pubA), pq: pq65 });
    expect(old.purser_signature).toMatchObject({ sig_scheme: HYBRID_SCHEME });
    expect(Buffer.from(old.purser_signature!.pq_public_key, "base64url")).toHaveLength(ML_DSA_65.publicKey);
    expect((await verifyProofBundleNode(old, { pqVerify: pqProofVerify, trusted: [pubA, pq65.publicKey] })).purser.state).toBe("verified");
  });
});
