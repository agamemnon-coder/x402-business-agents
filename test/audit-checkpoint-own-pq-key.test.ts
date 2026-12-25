// P03-012: the runner checkpoint's ML-DSA key made on its own, not derived from the Ed25519 key (src/audit/pqSeed.ts).
// Whoever holds one of the two files cannot make the other key; a chain begun with the derived key keeps verifying and
// moves to an own key at a rotation; nothing is signed with a key the chain does not know. Test keys only.
import { spawnSync } from "node:child_process";
import { createPrivateKey } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseCheckpoint, rawPublicKey, splitCheckpointFile, verifyCheckpointedLedger, type Checkpoint } from "../src/audit/checkpoint.js";
import { CHECKPOINT_ENV, checkpointHealth, checkpointRefusal, checkpointSigner, resetCheckpointMemory, signerForChain, writeCheckpoint } from "../src/audit/checkpointer.js";
import { audit, type AuditRowStored } from "../src/audit/log.js";
import { hybridManifestFields, manifestSignatureChecks, signManifest, signManifestPq } from "../src/audit/pack.js";
import { ed25519Seed, mlDsaFromOwnSeed, mlDsaFromSeed, pqSignerFor } from "../src/audit/pq.js";
import { newPqSeedText, parsePqSeed } from "../src/audit/pqSeed.js";
import { openDb, type DB } from "../src/db/open.js";
import { devCheckpointKey, useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { rmTemp } from "./support/rmTemp.js";

let fx: CheckpointFixture;
let db: DB;
beforeEach(() => { fx = useCheckpointKey({ file: true }); db = openDb(":memory:"); });
afterEach(() => { db.close(); fx.restore(); });

const seedFile = (name = "pq.seed", text = newPqSeedText()): string => { const f = join(fx.dir, name); writeFileSync(f, text, { mode: 0o600 }); return f; };
const usePq = (file: string | null) => { if (file) process.env[CHECKPOINT_ENV.pqKeyFile] = file; else delete process.env[CHECKPOINT_ENV.pqKeyFile]; resetCheckpointMemory(); };
const lines = () => splitCheckpointFile(readFileSync(fx.file!, "utf8"));
const cps = () => lines().map(parseCheckpoint) as Checkpoint[];
const verify = (trusted: string[]) => verifyCheckpointedLedger({ rows: db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[], checkpoints: readFileSync(fx.file!, "utf8"), trusted });
const row = (n: number) => audit(db, "system", "test.row", String(n), { n });

describe("the seed file", () => {
  it("is 32 random bytes that share nothing with the Ed25519 key", () => {
    const a = parsePqSeed(newPqSeedText(), "x", fx.key.key), b = parsePqSeed(newPqSeedText(), "x", fx.key.key);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(mlDsaFromOwnSeed(a, 65).publicKey).not.toBe(mlDsaFromOwnSeed(a, 87).publicKey);
    // Even the same bytes used for both would not give the derived key.
    const ed = ed25519Seed(fx.key.key);
    expect(mlDsaFromOwnSeed(ed, 65).publicKey).not.toBe(mlDsaFromSeed(ed, 65).publicKey);
  });
  it("refuses the Ed25519 key's own seed, a repeated byte, and what is no seed, without printing it", () => {
    const own = `purser-ml-dsa-seed/v1:${Buffer.from(ed25519Seed(fx.key.key)).toString("base64url")}`;
    expect(() => parsePqSeed(own, "the file", fx.key.key)).toThrow(/must be made apart/);
    expect(() => parsePqSeed(`purser-ml-dsa-seed/v1:${Buffer.alloc(32, 7).toString("base64url")}`, "the file", null)).toThrow(/no random seed/);
    for (const bad of ["", "c2VjcmV0", own.slice(0, -1), readFileSync(fx.key.file, "utf8")]) {
      let said = "";
      try { parsePqSeed(bad, "the file", null); } catch (e) { said = (e as Error).message; }
      expect(said).toMatch(/is not an ML-DSA seed file/);
      if (bad) expect(said).not.toContain(bad.slice(0, 12));
    }
  });
  it.skipIf(process.platform === "win32")("a file others can read, or a missing one, is a broken configuration: nothing sensitive runs", () => {
    const f = seedFile();
    chmodSync(f, 0o644);
    usePq(f);
    expect(checkpointRefusal(db, "payment")).toMatch(/can be read by others/);
    usePq(join(fx.dir, "gone"));
    expect(checkpointRefusal(db, "payment")).toMatch(/does not exist/);
  });
});

describe("a new chain with an own ML-DSA key", () => {
  it("is signed with it, verifies with both keys pinned, and the Ed25519 file alone cannot make that key", () => {
    usePq(seedFile());
    row(1);
    expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    const pq = cps()[0]!.pq_public_key!;
    for (const level of [65, 87] as const) expect(pq).not.toBe(pqSignerFor(fx.key.key, level).publicKey);
    expect(verify([fx.key.publicKey, pq])).toMatchObject({ ok: true });
    expect(checkpointRefusal(db, "payment")).toBeNull();
  });
  it("is not carried on when the ML-DSA file is missing or another's: refused, and no line is written", () => {
    usePq(seedFile());
    row(1); writeCheckpoint(db);
    const before = lines().length;
    for (const f of [null, seedFile("other.seed")]) {
      usePq(f);
      expect(writeCheckpoint(db)).toMatchObject({ ok: false, reason: expect.stringMatching(/an ML-DSA key that is not here/) });
      expect(checkpointRefusal(db, "payment")).toMatch(/an ML-DSA key that is not here/);
      expect(checkpointHealth(db).state).not.toBe("ok");
      // A money row's intent is not signed with a stranger's key either (it would break the chain for good).
      audit(db, "system", "transfer.created", "x", {});
    }
    expect(lines()).toHaveLength(before);
  });
  it("signs the audit pack's manifest with a key of the same seed, not the derived one", () => {
    usePq(seedFile());
    const s = checkpointSigner()!;
    const m = { public_key: s.publicKey, key_id: s.keyId, ...hybridManifestFields(s) };
    expect(m.pq_public_key).toBe(mlDsaFromOwnSeed(s.pqSeed!, 65).publicKey);
    expect(m.pq_public_key).not.toBe(pqSignerFor(s.key).publicKey);
    expect(manifestSignatureChecks(m, signManifest(m, s), [s.publicKey, m.pq_public_key], signManifestPq(m, s)).every((c) => c.ok)).toBe(true);
    expect(manifestSignatureChecks(m, signManifest(m, s), [s.publicKey, m.pq_public_key], signManifestPq(m, { key: s.key })).every((c) => c.ok)).toBe(false);
  });
});

describe("a chain begun with the derived key", () => {
  it("keeps it though an own key is set, moves to the own key at a rotation, and the whole file verifies", () => {
    row(1); writeCheckpoint(db);
    const derived = cps()[0]!.pq_public_key!;
    usePq(seedFile());
    row(2);
    expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    expect(cps().at(-1)!.pq_public_key).toBe(derived);

    const next = devCheckpointKey(fx.dir, "next.pem"), nextSeed = seedFile("next.seed");
    const seed = parsePqSeed(readFileSync(nextSeed, "utf8"), "x", next.key);
    expect(writeCheckpoint(db, { rotateTo: next.key, rotateToPqSeed: seed })).toMatchObject({ ok: true });
    fx.useKey(next); usePq(nextSeed);
    row(3);
    expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    expect(cps().at(-1)!.pq_public_key).toBe(mlDsaFromOwnSeed(seed, signerForChain(checkpointSigner()!, readFileSync(fx.file!, "utf8")).pq!.level).publicKey);
    expect(verify([fx.key.publicKey])).toMatchObject({ ok: true });
  });
  it("never goes from two secrets back to one: a rotation to a derived key is refused", () => {
    usePq(seedFile());
    row(1); writeCheckpoint(db);
    expect(writeCheckpoint(db, { rotateTo: devCheckpointKey(fx.dir, "next.pem").key })).toMatchObject({ ok: false, reason: expect.stringContaining("--new-pq-key") });
  });
});

describe("npm run verify-audit -- keygen", () => {
  it("makes two files, mode 0600, whose keys are made apart, and prints no secret", () => {
    const d = mkdtempSync(join(tmpdir(), "purser-keygen-"));
    try {
      const run = (...a: string[]) => spawnSync(process.execPath, ["--import", "tsx", "src/cli/verifyAudit.ts", "keygen", ...a], { encoding: "utf8", timeout: 60_000 });
      const a = join(d, "a.pem"), b = join(d, "elsewhere.seed");
      const r = run("--out", a, "--pq-out", b);
      expect(r.status, r.stderr).toBe(0);
      const key = createPrivateKey(readFileSync(a, "utf8")), text = readFileSync(b, "utf8");
      if (process.platform !== "win32") for (const f of [a, b]) expect(statSync(f).mode & 0o777).toBe(0o600);
      const pub = JSON.parse(readFileSync(`${a}.pub.json`, "utf8")) as { ed25519: { public_key: string } } & Record<string, { public_key: string }>;
      const level = pub.ml_dsa_87 ? 87 : 65;
      expect(pub.ed25519.public_key).toBe(rawPublicKey(key));
      expect(pub[`ml_dsa_${level}`]!.public_key).toBe(mlDsaFromOwnSeed(parsePqSeed(text, "x", key), level).publicKey);
      expect(pub[`ml_dsa_${level}`]!.public_key).not.toBe(pqSignerFor(key, level).publicKey);
      expect(r.stdout + r.stderr).not.toContain(text.trim().split(":")[1]);
      expect(run("--out", join(d, "b.pem"), "--pq-out", join(d, "b.pem")).status).toBe(2);
    } finally { rmTemp(d); }
  });
});
