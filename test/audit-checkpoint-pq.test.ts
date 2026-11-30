// Hybrid post-quantum checkpoints (30 Nov; src/audit/pq.ts, docs/security/post-quantum.md): a new checkpoint and a
// money row's intent carry ML-DSA-65 (FIPS 204) beside Ed25519, under the scheme marker "ed25519+ml-dsa-65" that both
// keys sign; a hybrid record verifies only when both signatures do; a chain that went hybrid never takes an Ed25519-only
// line again; and checkpoints written before stay verifiable with Ed25519 alone, labelled as such. A forger who can
// make Ed25519 signatures (simulated here by an oracle that signs with the Ed25519 key and nothing else: what Shor's
// algorithm would give) still cannot make a hybrid checkpoint verify. Test keys only.
import { generateKeyPairSync, sign as edSign, type KeyObject } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CHECKPOINT_SCHEMA, checkpointId, INTENT_SCHEMA, keyIdOf, normalisePublicKey, parseCheckpoint, rawPublicKey, signCheckpoint, signIntent,
  signatureValid, splitCheckpointFile, verifyCheckpointedLedger, walkCheckpoints, type Checkpoint, type CheckpointBody, type Intent,
} from "../src/audit/checkpoint.js";
import { checkpointHealth, checkpointRefusal, resetCheckpointMemory, writeCheckpoint } from "../src/audit/checkpointer.js";
import { audit, GENESIS, type AuditRowStored } from "../src/audit/log.js";
import {
  ed25519Seed, HYBRID_SCHEME, ML_DSA_65, ML_DSA_INFO, mlDsaFromSeed, pqAvailable, pqSignerFor, pqVerify, simulatePqMissing, type PqSigner,
} from "../src/audit/pq.js";
import { openDb } from "../src/db/open.js";
import { devCheckpointKey, useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";

const T = "2026-11-30T10:00:00.000Z";
const ed = () => generateKeyPairSync("ed25519").privateKey;
const A = ed();
const pubA = rawPublicKey(A);
const pqA = pqSignerFor(A);

function rowsOf(n: number, moneyAt: number[] = []): AuditRowStored[] {
  const db = openDb(":memory:");
  for (let i = 1; i <= n; i++) audit(db, "system", moneyAt.includes(i) ? "refund.paid" : "x.note", `r${i}`, { i, origin: null }, new Date(T));
  return db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
}
function body(key: KeyObject, over: Partial<CheckpointBody> & Pick<CheckpointBody, "n" | "entries" | "head" | "prev">): CheckpointBody {
  const pub = rawPublicKey(key);
  return { v: CHECKPOINT_SCHEMA, ts: T, key_id: keyIdOf(pub), public_key: pub, ...over };
}
const hybrid = (key: KeyObject, over: Parameters<typeof body>[1], pq: PqSigner = pqSignerFor(key)) => signCheckpoint(body(key, over), key, pq);
const legacy = (key: KeyObject, over: Parameters<typeof body>[1]) => signCheckpoint(body(key, over), key);
const file = (...xs: object[]) => xs.map((x) => `${JSON.stringify(x)}\n`).join("");

/** What a quantum forger of Ed25519 holds: a signature under the victim's Ed25519 key over any bytes, and nothing else. */
const ed25519Oracle = (key: KeyObject) => (bytes: string) => edSign(null, Buffer.from(bytes, "utf8"), key).toString("base64url");
/** The body a checkpoint's signatures cover: everything but the signatures. */
const signedBody = (cp: Checkpoint) => { const { sig: _s, pq_sig: _p, ...b } = cp; return b; };

describe("the ML-DSA-65 key: derived from the Ed25519 seed, no new secret", () => {
  it("is the same for the same Ed25519 key, differs between keys, and has FIPS 204's sizes", () => {
    const again = mlDsaFromSeed(ed25519Seed(A));
    expect(again.publicKey).toBe(pqA.publicKey);
    expect(pqSignerFor(ed()).publicKey).not.toBe(pqA.publicKey);
    expect(Buffer.from(pqA.publicKey, "base64url")).toHaveLength(ML_DSA_65.publicKey);
    expect(ML_DSA_INFO).toBe("purser/checkpoint/ml-dsa-65/v1");
  });

  it("is derived through HKDF, never the Ed25519 seed itself", () => {
    const seed = ed25519Seed(A);
    // The seed fed to ML-DSA key generation directly gives another key: the HKDF step is there.
    expect(Buffer.from(ml_dsa65.keygen(seed).publicKey).toString("base64url")).not.toBe(pqA.publicKey);
    expect(mlDsaFromSeed(seed).publicKey).toBe(pqA.publicKey);
    expect(() => ed25519Seed(generateKeyPairSync("ed25519").publicKey)).toThrow("derived from an Ed25519 private key");
  });
});

describe("a hybrid checkpoint", () => {
  const rows = rowsOf(3);
  const cp1 = hybrid(A, { n: 1, entries: 3, head: rows[2]!.row_hash, prev: GENESIS });

  it("carries both signatures under the scheme marker, and verifies", () => {
    expect(cp1).toMatchObject({ sig_scheme: HYBRID_SCHEME, pq_public_key: pqA.publicKey });
    expect(Buffer.from(cp1.pq_sig!, "base64url")).toHaveLength(ML_DSA_65.signature);
    expect(parseCheckpoint(JSON.stringify(cp1))).toEqual(cp1);
    const r = verifyCheckpointedLedger({ rows, checkpoints: file(cp1), trusted: [pubA] });
    expect(r).toMatchObject({ ok: true, checkpoints: 1, schemes: { [HYBRID_SCHEME]: 1, ed25519: 0 } });
  });

  it("refuses the ML-DSA signature stripped, or the scheme marker taken off with it: Ed25519 signed the marker", () => {
    const { pq_sig: _p, ...noPq } = cp1;
    expect(parseCheckpoint(JSON.stringify(noPq))).toBe("sig_scheme ed25519+ml-dsa-65 needs pq_public_key and pq_sig");
    const { pq_sig: _q, sig_scheme: _s, pq_public_key: _k, ...stripped } = cp1;
    const r = verifyCheckpointedLedger({ rows, checkpoints: file(stripped), trusted: [pubA] });
    expect(r.problems[0]).toMatchObject({ code: "bad_signature", n: 1 });
  });

  it("refuses an ML-DSA signature that does not verify, even when Ed25519 does", () => {
    const other = hybrid(A, { n: 1, entries: 2, head: rows[1]!.row_hash, prev: GENESIS });
    const r = verifyCheckpointedLedger({ rows, checkpoints: file({ ...cp1, pq_sig: other.pq_sig }), trusted: [pubA] });
    expect(r.problems[0]).toMatchObject({ code: "bad_signature", n: 1 });
    expect(r.problems[0]!.detail).toContain("ML-DSA-65");
  });
});

describe("an attacker who can forge Ed25519 (a future quantum computer) cannot forge a hybrid checkpoint", () => {
  // The ledger as it was signed, then rewritten: row 2 changed, every hash after it recomputed.
  const real = rowsOf(3);
  const forgedDb = openDb(":memory:");
  audit(forgedDb, "system", "x.note", "r1", { i: 1, origin: null }, new Date(T));
  audit(forgedDb, "system", "x.note", "r2", { i: 2, origin: "forged" }, new Date(T));
  audit(forgedDb, "system", "x.note", "r3", { i: 3, origin: null }, new Date(T));
  const forged = forgedDb.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
  const forge = ed25519Oracle(A);

  it("a hybrid checkpoint re-signed over the forged head with Ed25519: refused, ML-DSA-65 does not match", () => {
    const cp = hybrid(A, { n: 1, entries: 3, head: real[2]!.row_hash, prev: GENESIS });
    expect(verifyCheckpointedLedger({ rows: forged, checkpoints: file(cp), trusted: [pubA] }).problems[0]).toMatchObject({ code: "rewritten" });
    const b = { ...signedBody(cp), head: forged[2]!.row_hash };
    const reSigned = { ...b, sig: forge(jcs(b as unknown as Json)), pq_sig: cp.pq_sig };
    const r = verifyCheckpointedLedger({ rows: forged, checkpoints: file(reSigned), trusted: [pubA] });
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatchObject({ code: "bad_signature", n: 1 });
    expect(r.problems[0]!.detail).toContain("ML-DSA-65");
  });

  it("with an ML-DSA-65 key of the forger's own, appended to a hybrid chain: refused, it is not the chain's key", () => {
    const cp1 = hybrid(A, { n: 1, entries: 2, head: real[1]!.row_hash, prev: GENESIS });
    const mine = pqSignerFor(ed());
    const b = { ...signedBody(hybrid(A, { n: 2, entries: 3, head: real[2]!.row_hash, prev: checkpointId(cp1) }, mine)) };
    const appended = { ...b, sig: forge(jcs(b as unknown as Json)), pq_sig: signCheckpoint(body(A, { n: 2, entries: 3, head: real[2]!.row_hash, prev: checkpointId(cp1) }), A, mine).pq_sig };
    expect(pqVerify("checkpoint", jcs(b as unknown as Json), appended.pq_sig!, mine.publicKey)).toBe(true);
    const r = verifyCheckpointedLedger({ rows: real, checkpoints: file(cp1, appended), trusted: [pubA] });
    expect(r.problems[0]).toMatchObject({ code: "unknown_key", n: 2 });
  });

  it("downgraded to an Ed25519-only line after the chain went hybrid: refused", () => {
    const cp1 = hybrid(A, { n: 1, entries: 2, head: real[1]!.row_hash, prev: GENESIS });
    const b = body(A, { n: 2, entries: 3, head: real[2]!.row_hash, prev: checkpointId(cp1) });
    const downgraded = { ...b, sig: forge(jcs(b as unknown as Json)) };
    const r = verifyCheckpointedLedger({ rows: real, checkpoints: file(cp1, downgraded), trusted: [pubA] });
    expect(r.problems[0]).toMatchObject({ code: "downgrade", n: 2 });
  });

  it("a whole chain forged Ed25519-only under the pinned key: refused once the ML-DSA-65 key is pinned too", () => {
    const b = body(A, { n: 1, entries: 3, head: forged[2]!.row_hash, prev: GENESIS });
    const whole = { ...b, sig: forge(jcs(b as unknown as Json)) };
    // Ed25519 alone pinned: this is what an Ed25519-only record cannot tell apart (the residual risk, labelled).
    expect(verifyCheckpointedLedger({ rows: forged, checkpoints: file(whole), trusted: [pubA] })).toMatchObject({ ok: true, schemes: { ed25519: 1 } });
    const r = verifyCheckpointedLedger({ rows: forged, checkpoints: file(whole), trusted: [pubA, pqA.publicKey] });
    expect(r.problems).toEqual([expect.objectContaining({ code: "untrusted" })]);
    expect(r.problems[0]!.detail).toContain("ML-DSA-65");
  });

  // The limit, said out loud (docs/security/post-quantum.md): a money row's intent is Ed25519 alone (ML-DSA-65 is signed
  // once per checkpoint, never per row). It bridges a row's commit and the checkpoint after it; a forger of Ed25519 can
  // make one excuse a forged money row appended after the latest checkpoint. Every checkpoint already written still holds.
  it("a money row's intent stays Ed25519-only: what it can excuse, and what it cannot", () => {
    const rows = rowsOf(3, [3]);
    const cp1 = hybrid(A, { n: 1, entries: 2, head: rows[1]!.row_hash, prev: GENESIS });
    const ib = { v: INTENT_SCHEMA, seq: 3, row_hash: rows[2]!.row_hash, ts: T, key_id: keyIdOf(pubA), public_key: pubA } as const;
    const forgedIntent = { ...ib, sig: forge(jcs(ib as unknown as Json)) } as Intent;
    expect(verifyCheckpointedLedger({ rows, checkpoints: file(cp1, forgedIntent), trusted: [pubA] })).toMatchObject({ ok: true });
    expect(signIntent(ib, A)).not.toHaveProperty("pq_sig");
    // It excuses the tail only: the rows the hybrid checkpoint covers cannot be rewritten under it.
    const rewritten = [...forged.slice(0, 2), rows[2]!];
    expect(verifyCheckpointedLedger({ rows: rewritten, checkpoints: file(hybrid(A, { n: 1, entries: 2, head: real[1]!.row_hash, prev: GENESIS }), forgedIntent), trusted: [pubA] }).ok).toBe(false);
  });
});

describe("a verifier without the ML-DSA-65 library: the Ed25519 half is checked, the ML-DSA-65 half is said NOT checked", () => {
  const rows = rowsOf(2);
  const cp1 = hybrid(A, { n: 1, entries: 2, head: rows[1]!.row_hash, prev: GENESIS });
  afterEach(() => simulatePqMissing(false));

  it("never passes a hybrid checkpoint as fully verified", () => {
    simulatePqMissing(true);
    expect(pqAvailable()).toBe(false);
    const r = verifyCheckpointedLedger({ rows, checkpoints: file(cp1), trusted: [pubA] });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([expect.objectContaining({ code: "pq_not_checked", n: 1 })]);
    expect(r.problems[0]!.detail).toContain("NOT checked");
    expect(signatureValid(cp1)).toBe(false);
  });

  it("still finds a forged Ed25519 half", () => {
    simulatePqMissing(true);
    const r = verifyCheckpointedLedger({ rows, checkpoints: file({ ...cp1, head: rows[0]!.row_hash }), trusted: [pubA] });
    expect(r.problems[0]).toMatchObject({ code: "bad_signature", n: 1 });
  });

  it("an Ed25519-only chain verifies with no ML-DSA-65 code at all", () => {
    simulatePqMissing(true);
    expect(verifyCheckpointedLedger({ rows, checkpoints: file(legacy(A, { n: 1, entries: 2, head: rows[1]!.row_hash, prev: GENESIS })), trusted: [pubA] })).toMatchObject({ ok: true });
  });
});

describe("checkpoints written before: verifiable with Ed25519 alone, labelled as such", () => {
  const rows = rowsOf(4);
  const old1 = legacy(A, { n: 1, entries: 1, head: rows[0]!.row_hash, prev: GENESIS });
  const old2 = legacy(A, { n: 2, entries: 2, head: rows[1]!.row_hash, prev: checkpointId(old1) });
  const new3 = hybrid(A, { n: 3, entries: 4, head: rows[3]!.row_hash, prev: checkpointId(old2) });

  it("an Ed25519-only chain verifies as before, every checkpoint counted Ed25519-only", () => {
    expect(old1.sig_scheme).toBeUndefined();
    expect(verifyCheckpointedLedger({ rows: rows.slice(0, 2), checkpoints: file(old1, old2), trusted: [pubA] })).toMatchObject({ ok: true, schemes: { ed25519: 2, [HYBRID_SCHEME]: 0 } });
  });

  it("a chain that goes hybrid part way verifies, and says which checkpoints are which", () => {
    const r = verifyCheckpointedLedger({ rows, checkpoints: file(old1, old2, new3), trusted: [pubA] });
    expect(r).toMatchObject({ ok: true, schemes: { ed25519: 2, [HYBRID_SCHEME]: 1 }, hybridFrom: 3 });
    // With the ML-DSA-65 key pinned as well, the hybrid checkpoint is what vouches for the file.
    expect(verifyCheckpointedLedger({ rows, checkpoints: file(old1, old2, new3), trusted: [pubA, pqA.publicKey] })).toMatchObject({ ok: true });
  });

  it("a pinned ML-DSA-65 key reads as base64url, standard base64 or with an ml-dsa-65: prefix", () => {
    expect(normalisePublicKey(`ml-dsa-65:${pqA.publicKey}`)).toBe(pqA.publicKey);
    expect(normalisePublicKey(Buffer.from(pqA.publicKey, "base64url").toString("base64"))).toBe(pqA.publicKey);
    expect(() => normalisePublicKey("AAAA")).toThrow("a checkpoint public key is 32 bytes, base64url; got 3 bytes");
  });
});

describe("rotation in a hybrid chain hands over both keys", () => {
  it("rotate_to names the new ML-DSA-65 key; the next checkpoint signs with it", () => {
    const rows = rowsOf(2);
    const B = ed();
    const pubB = rawPublicKey(B), pqB = pqSignerFor(B);
    const cp1 = hybrid(A, { n: 1, entries: 2, head: rows[1]!.row_hash, prev: GENESIS, rotate_to: { key_id: keyIdOf(pubB), public_key: pubB, pq_public_key: pqB.publicKey } });
    const cp2 = hybrid(B, { n: 2, entries: 2, head: rows[1]!.row_hash, prev: checkpointId(cp1) });
    expect(verifyCheckpointedLedger({ rows, checkpoints: file(cp1, cp2), trusted: [pubA] })).toMatchObject({ ok: true });
    // A hybrid rotation that does not name the new ML-DSA-65 key is malformed: the chain could not stay hybrid.
    const bad = hybrid(A, { n: 1, entries: 2, head: rows[1]!.row_hash, prev: GENESIS, rotate_to: { key_id: keyIdOf(pubB), public_key: pubB } });
    expect(parseCheckpoint(JSON.stringify(bad))).toBe("a hybrid checkpoint's rotate_to names the new ML-DSA-65 key (pq_public_key)");
  });
});

describe("ML-DSA-65 verified once: lines up to a checkpoint the host already signed or verified are pinned by its id", () => {
  const rows = rowsOf(3);
  const c1 = hybrid(A, { n: 1, entries: 1, head: rows[0]!.row_hash, prev: GENESIS });
  const c2 = hybrid(A, { n: 2, entries: 2, head: rows[1]!.row_hash, prev: checkpointId(c1) });
  const c3 = hybrid(A, { n: 3, entries: 3, head: rows[2]!.row_hash, prev: checkpointId(c2) });
  const lines = [c1, c2, c3].map((c) => parseCheckpoint(JSON.stringify(c)));
  afterEach(() => simulatePqMissing(false));

  it("does not verify ML-DSA-65 again up to the anchor (shown with the code absent), and does after it", () => {
    simulatePqMissing(true);
    expect(walkCheckpoints(lines, [pubA]).state.pqUnchecked).toEqual([1, 2, 3]);
    const w = walkCheckpoints(lines, [pubA], undefined, { pqCheckedThrough: { n: 2, id: checkpointId(c2) } });
    expect(w.problem).toBeNull();
    expect(w.state.pqUnchecked).toEqual([3]);
  });

  it("an anchor the store does not reach, or reaches with another checkpoint: replay", () => {
    expect(walkCheckpoints(lines, [pubA], undefined, { pqCheckedThrough: { n: 2, id: checkpointId(c3) } }).problem).toMatchObject({ code: "replay", n: 2 });
    expect(walkCheckpoints(lines.slice(0, 1), [pubA], undefined, { pqCheckedThrough: { n: 2, id: checkpointId(c2) } }).problem).toMatchObject({ code: "replay", n: 2 });
  });

  it("Ed25519 is still verified on every line under the anchor", () => {
    const bad = { ...c1, sig: c2.sig };
    const w = walkCheckpoints([bad], [pubA], undefined, { pqCheckedThrough: { n: 1, id: checkpointId(bad) } });
    expect(w.problem).toMatchObject({ code: "bad_signature", n: 1 });
  });
});

describe("size and time (the Worker's CPU budget)", () => {
  it("a hybrid checkpoint's ML-DSA-65 signature is 3309 bytes; signing and verifying one stays well inside a Worker's CPU limit", () => {
    const rows = rowsOf(1);
    const t0 = performance.now();
    const N = 10;
    let cp: Checkpoint | null = null;
    for (let i = 0; i < N; i++) cp = hybrid(A, { n: 1, entries: 1, head: rows[0]!.row_hash, prev: GENESIS, ts: new Date(Date.parse(T) + i).toISOString() });
    const signMs = (performance.now() - t0) / N;
    const t1 = performance.now();
    for (let i = 0; i < N; i++) expect(verifyCheckpointedLedger({ rows, checkpoints: file(cp!), trusted: [pubA] }).ok).toBe(true);
    const verifyMs = (performance.now() - t1) / N;
    const line = JSON.stringify(cp);
    // Recorded in docs/security/post-quantum.md: ~10 ms to sign, ~3 ms to verify on a laptop; a line of ~7.9 KB.
    expect(Buffer.from(cp!.pq_sig!, "base64url")).toHaveLength(3309);
    expect(line.length).toBeLessThan(8_500);
    // A Worker request may use 30 s of CPU (paid plan default); one checkpoint is a few milliseconds. Generous for CI.
    expect(signMs).toBeLessThan(250);
    expect(verifyMs).toBeLessThan(250);
  });
});

describe("the runner signs hybrid from now on, and takes over a chain written before", () => {
  let fx: CheckpointFixture;
  beforeEach(() => { fx = useCheckpointKey({ file: true }); });
  afterEach(() => fx.restore());
  const lines = () => splitCheckpointFile(readFileSync(fx.file!, "utf8")).map(parseCheckpoint) as (Checkpoint | Intent)[];
  const ledgerRows = (db: ReturnType<typeof openDb>) => db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];

  it("each checkpoint is hybrid (a money row's intent Ed25519 alone); health names the ML-DSA-65 key", () => {
    const db = openDb(":memory:");
    audit(db, "system", "refund.paid", "r1", { origin: null });
    const ls = lines();
    const cps = ls.filter((l): l is Checkpoint => l.v === CHECKPOINT_SCHEMA);
    expect(cps.length).toBeGreaterThan(0);
    expect(cps.map((l) => l.sig_scheme)).toEqual(cps.map(() => HYBRID_SCHEME));
    expect(ls.filter((l) => l.v === INTENT_SCHEMA).map((l) => (l as { pq_sig?: string }).pq_sig)).toEqual([undefined]);
    expect(checkpointRefusal(db, "payment")).toBeNull();
    const pq = pqSignerFor(fx.key.key);
    expect(checkpointHealth(db)).toMatchObject({ state: "ok", sig_scheme: HYBRID_SCHEME, pq_key_id: pq.keyId, pq_public_key: pq.publicKey });
    expect(verifyCheckpointedLedger({ rows: ledgerRows(db), checkpoints: readFileSync(fx.file!, "utf8"), trusted: [fx.key.publicKey, pq.publicKey] })).toMatchObject({ ok: true, schemes: { ed25519: 0 } });
  });

  it("a chain written Ed25519-only before goes on hybrid: both verify, each labelled", () => {
    const db = openDb(":memory:");
    resetCheckpointMemory(db);
    const first = signCheckpoint({ v: CHECKPOINT_SCHEMA, n: 1, entries: 0, head: GENESIS, ts: T, key_id: keyIdOf(fx.key.publicKey), public_key: fx.key.publicKey, prev: GENESIS }, fx.key.key);
    writeFileSync(fx.file!, `${JSON.stringify(first)}\n`);
    audit(db, "system", "refund.paid", "r1", { origin: null });
    expect(checkpointRefusal(db, "payment")).toBeNull();
    const r = verifyCheckpointedLedger({ rows: ledgerRows(db), checkpoints: readFileSync(fx.file!, "utf8"), trusted: [fx.key.publicKey] });
    expect(r).toMatchObject({ ok: true, schemes: { ed25519: 1 }, hybridFrom: 2 });
    expect(r.schemes[HYBRID_SCHEME]).toBeGreaterThan(0);
  });

  it("rotation hands the chain to the new key pair, Ed25519 and ML-DSA-65", () => {
    const db = openDb(":memory:");
    audit(db, "system", "refund.paid", "r1", { origin: null });
    const next = devCheckpointKey(fx.dir, "next.pem");
    expect(writeCheckpoint(db, { rotateTo: next.key })).toMatchObject({ ok: true });
    const cps = lines().filter((l): l is Checkpoint => l.v === CHECKPOINT_SCHEMA);
    expect(cps.at(-2)!.rotate_to).toEqual({ key_id: keyIdOf(next.publicKey), public_key: next.publicKey, pq_public_key: pqSignerFor(next.key).publicKey });
    expect(cps.at(-1)).toMatchObject({ public_key: next.publicKey, pq_public_key: pqSignerFor(next.key).publicKey });
    fx.useKey(next);
    expect(checkpointRefusal(db, "payment")).toBeNull();
  });
});
