// The head log's second key (25 Dec 2026; src/witness/tlog.ts, src/witness/keys.ts): ML-DSA-87 beside Ed25519 on every
// head, so a head still proves who signed it when Ed25519 can be forged. Heads from before it verify as they did; once
// the log signs with two keys, a head with one is refused, and none is published. Test keys only, no network.
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { mlDsaFromOwnSeed } from "../src/audit/pq.js";
import { parsePqSeed } from "../src/audit/pqSeed.js";
import { newCompanySalt } from "../src/witness/heads.js";
import { generateLogKey, generateLogPqKey, loadLogKey, loadLogPqKey, logVkey } from "../src/witness/keys.js";
import { publishTreeHeads, type BatchRecord, type HeadLogState, type PublishDeps } from "../src/witness/publish.js";
import { cosignatureLine, cosignerVkey, formatVkey, logPqSignatureLine, logPqVkey, logSignatureLine, parseNote, parseVkey, readCheckpointText, verifyCosignedCheckpoint } from "../src/witness/tlog.js";
import { verifyBatch, type WitnessTrust } from "../src/witness/verify.js";
import { inProcessWitness } from "./fakes/witnessParties.js";
import { rmTemp } from "./support/rmTemp.js";

const ORIGIN = "purser.test/heads";
const dir = mkdtempSync(join(tmpdir(), "purser-head-log-"));
afterAll(() => rmTemp(dir));
const root = process.cwd();
const NOW = new Date("2026-12-25T10:00:00Z");

generateLogKey(root, join(dir, "log.pem"), ORIGIN);
const pqVkeyText = generateLogPqKey(root, join(dir, "log.ml-dsa"), ORIGIN);
writeFileSync(join(dir, "witnesses.json"), JSON.stringify([{ label: "w", url: "https://witness.example/w", vkey: cosignerVkey("witness.example/w", { alg: "ml-dsa-44", seed: Buffer.alloc(32, 7) }) }]));
const env = { PURSER_HEAD_LOG_KEY_FILE: join(dir, "log.pem"), PURSER_HEAD_LOG_PQ_KEY_FILE: join(dir, "log.ml-dsa") };
const key = loadLogKey(root, env), pq = loadLogPqKey(root, key, env)!;
const lv = logVkey(ORIGIN, key), pv = parseVkey(pqVkeyText);
const W = { alg: "ml-dsa-44" as const, seed: Buffer.alloc(32, 7) };

/** A log carried from run to run, with the owner's own witness service (witness-server/), which does not know the second key. */
function log() {
  const witness = inProcessWitness("witness.example/purser", W, [formatVkey(lv)]);
  let state: HeadLogState = { origin: ORIGIN, leaves: [], cosigned: {} }, n = 0;
  const run = async (withPq: boolean): Promise<BatchRecord> => {
    const deps: PublishDeps = { now: NOW, headLog: { state, key, ...(withPq ? { pq } : {}), witnesses: [{ client: witness.client, vkey: parseVkey(witness.vkey) }] } };
    n++;
    const r = await publishTreeHeads([{ source: "key-transparency", n, id: n.toString(16).padStart(64, "0"), salt: newCompanySalt() }], deps);
    state = r.headLog!;
    return r.batch!;
  };
  const trust = (from?: number): WitnessTrust => ({ headLog: { log: lv, ...(from ? { logPq: { vkey: pv, from } } : {}), witnesses: [parseVkey(witness.vkey)] } });
  return { run, trust, state: () => state, witness };
}

describe("the second key", () => {
  it("is made apart, in a file of its own (mode 0600), and is not a checkpoint's key even from the same seed", () => {
    if (process.platform !== "win32") expect(statSync(join(dir, "log.ml-dsa")).mode & 0o777).toBe(0o600);
    expect(formatVkey(logPqVkey(ORIGIN, pq))).toBe(pqVkeyText);
    const seed = parsePqSeed(readFileSync(join(dir, "log.ml-dsa"), "utf8"), "x", key);
    expect(mlDsaFromOwnSeed(seed, 87).publicKey).not.toBe(pq.publicKey);
    expect(() => generateLogPqKey(root, join(dir, "log.ml-dsa"), ORIGIN)).toThrow(/not overwritten/);
    expect(() => generateLogPqKey(root, join(root, "log.ml-dsa"), ORIGIN)).toThrow(/inside the repository/);
    writeFileSync(join(dir, "open.ml-dsa"), readFileSync(join(dir, "log.ml-dsa")), { mode: 0o644 });
    if (process.platform !== "win32") expect(() => loadLogPqKey(root, key, { PURSER_HEAD_LOG_PQ_KEY_FILE: join(dir, "open.ml-dsa") })).toThrow(/readable by others/);
    expect(loadLogPqKey(root, key, {})).toBeNull();
  });
});

describe("a head signed with both keys", () => {
  it("verifies with both pinned, and with Ed25519 alone pinned; the witnesses cosign it as before", async () => {
    const l = log(), b = await l.run(true);
    expect(verifyBatch(b, l.trust(1), NOW)).toMatchObject({ problems: [], witnessed: [{ kind: "cosignature" }] });
    expect(verifyBatch(b, l.trust(), NOW).problems).toEqual([]);
    expect(l.state().pq_from).toBe(1);
  });
  it("Ed25519 broken: a head its forger writes is refused, with the second signature left out, copied from another head, or made with another key", async () => {
    const l = log();
    await l.run(true);
    const b = await l.run(true), note = parseNote(b.headlog!.checkpoint)!;
    // Whoever can forge Ed25519 has, in effect, the log's Ed25519 key; the witness here is on their side too.
    const forgedText = `${ORIGIN}\n2\n${Buffer.alloc(32, 9).toString("base64")}\n`, cp = readCheckpointText(forgedText)!;
    const other = loadLogPqKey(root, key, { PURSER_HEAD_LOG_PQ_KEY: `purser-ml-dsa-seed/v1:${Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString("base64url")}` })!;
    const real = note.sigs.find((s) => s.keyId.equals(pv.keyId))!.line;
    const check = (second: string, now = NOW) => verifyCosignedCheckpoint(`${forgedText}\n${logSignatureLine(ORIGIN, key, forgedText)}${second}${cosignatureLine("witness.example/purser", W, cp, NOW.getTime() / 1000)}`, lv, [parseVkey(l.witness.vkey)], 1, now, { vkey: pv, from: 1 });
    expect(check("")).toMatchObject({ ok: false, logSigned: true, logPqSigned: false, problems: [expect.stringMatching(/no valid ML-DSA-87 signature by the log/)] });
    expect(check(real).problems.join()).toMatch(/ML-DSA-87 signature does not verify/);
    expect(check(logPqSignatureLine(ORIGIN, other, forgedText))).toMatchObject({ ok: false, logPqSigned: false });
    // The check would pass with the log's own second key: it is that signature that is missing.
    expect(check(logPqSignatureLine(ORIGIN, pq, forgedText)).ok).toBe(true);
  });
  it("the second signature alone is not a head either: Ed25519 is still asked", async () => {
    const l = log(), b = await l.run(true), n = parseNote(b.headlog!.checkpoint)!;
    const stripped = `${n.text}\n${n.sigs.filter((s) => !s.keyId.equals(lv.keyId)).map((s) => s.line).join("")}`;
    expect(verifyCosignedCheckpoint(stripped, lv, [parseVkey(l.witness.vkey)], 1, NOW, { vkey: pv, from: 1 })).toMatchObject({ ok: false, logSigned: false, logPqSigned: true });
  });
});

describe("a log that began with Ed25519 alone", () => {
  it("keeps its old heads valid, asks two signatures from the size the second key began at, and never goes back to one", async () => {
    const l = log();
    const old = await l.run(false), both = await l.run(true);
    expect(l.state().pq_from).toBe(2);
    for (const b of [old, both]) expect(verifyBatch(b, l.trust(2), NOW).problems).toEqual([]);
    // Pinned from the first size on, the old head is one with a signature missing: said, not passed over.
    expect(verifyBatch(old, l.trust(1), NOW).problems.map((p) => p.detail).join()).toMatch(/no valid ML-DSA-87 signature/);
    await expect(l.run(false)).rejects.toThrow(/signed with two keys from size 2, and its ML-DSA key is not here/);
  });
});

describe("the key pinned as the second one", () => {
  it("is ML-DSA-87: the log's Ed25519 key pinned twice vouches for nothing", async () => {
    const l = log(), b = await l.run(false);
    const t: WitnessTrust = { headLog: { log: lv, logPq: { vkey: lv, from: 1 }, witnesses: [parseVkey(l.witness.vkey)] } };
    expect(verifyBatch(b, t, NOW).problems.map((p) => p.detail).join()).toMatch(/no ML-DSA-87 key/);
    const cli = spawnSync(process.execPath, ["--import", "tsx", "src/cli/witness.ts", "verify", "--store", dir, "--source", "x", "--tree-head", `1:${"0".repeat(64)}`, "--witnesses", join(dir, "witnesses.json")],
      { encoding: "utf8", timeout: 60_000, env: { ...process.env, PURSER_HEAD_LOG_VKEY: formatVkey(lv), PURSER_HEAD_LOG_PQ_VKEY: formatVkey(lv) } });
    expect(cli.status, cli.stderr).toBe(2);
    expect(cli.stderr).toMatch(/PURSER_HEAD_LOG_PQ_VKEY is no ML-DSA-87 vkey/);
  });
});

describe("a vkey of type 0xff", () => {
  it("is read only for Purser's own identifier and the right size", () => {
    const ed = generateKeyPairSync("ed25519").privateKey;
    expect(() => parseVkey(formatVkey({ name: ORIGIN, type: 0xff, publicKey: Buffer.alloc(2592, 1) }))).toThrow(/not one this verifier knows/);
    expect(() => parseVkey(formatVkey({ name: ORIGIN, type: 0xff, publicKey: pv.publicKey.subarray(0, 900) }))).toThrow(/wrong size/);
    expect(cosignerVkey("w.example/ed", { alg: "ed25519", key: ed })).toMatch(/^w\.example\/ed\+/);
  });
});
