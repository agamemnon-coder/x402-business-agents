// The runner's checkpoint key changes by itself each year (P02-024; src/audit/checkpointRotation.ts): on day 335 and not
// before, once, with one valid chain whatever crash comes in between, and the old key signs nothing afterwards.
import Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { checkpointId, parseCheckpoint, rawPublicKey, signCheckpoint, verifyCheckpointedLedger, type Checkpoint } from "../src/audit/checkpoint.js";
import { CHECKPOINT_ENV, checkpointRefusal, checkpointSigner, resetCheckpointMemory, withPq, writeCheckpoint } from "../src/audit/checkpointer.js";
import { changeCheckpointKeyWhenDue, CHECKPOINT_KEY_DAYS, finishCheckpointKeyChange } from "../src/audit/checkpointRotation.js";
import { audit, type AuditRowStored } from "../src/audit/log.js";
import { loadPq } from "../src/audit/pq.js";
import { newPqSeedText, parsePqSeed } from "../src/audit/pqSeed.js";
import { openDb, type DB } from "../src/db/open.js";

const DAY = 86_400_000, T0 = new Date("2026-01-01T09:00:00Z");
let dir: string, keyFile: string, pqFile: string, file: string, db: DB;
beforeAll(async () => { await loadPq(); });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ck-year-")); keyFile = join(dir, "ed.pem"); pqFile = join(dir, "pq.seed"); file = join(dir, "ledger.sqlite");
  writeFileSync(keyFile, generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  writeFileSync(pqFile, newPqSeedText(), { mode: 0o600 });
  vi.stubEnv(CHECKPOINT_ENV.keyFile, keyFile); vi.stubEnv(CHECKPOINT_ENV.pqKeyFile, pqFile);
  resetCheckpointMemory();
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(T0);
  db = openDb(file); work(T0);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); db.close(); resetCheckpointMemory(); rmSync(dir, { recursive: true, force: true }); });
const at = (days: number) => { const d = new Date(T0.getTime() + days * DAY); vi.setSystemTime(d); return d; };
function work(now: Date): void { audit(db, "system", "note.kept", null, { at: now.getTime() }, now); const w = writeCheckpoint(db, { now }); expect(w.ok, w.ok ? "" : w.reason).toBe(true); }
const lines = () => readFileSync(`${file}.checkpoints.jsonl`, "utf8").trim().split("\n");
const cps = () => lines().map(parseCheckpoint).filter((c): c is Checkpoint => typeof c === "object" && c.v === "purser.checkpoint/v1");
const rows = () => db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
const verified = (extra: string[] = []) => verifyCheckpointedLedger({ rows: rows(), checkpoints: [...lines(), ...extra].join("\n"), trusted: [cps()[0]!.public_key, cps()[0]!.pq_public_key!] });
const pubOf = (f: string) => rawPublicKey(createPrivateKey(readFileSync(f, "utf8")));
/** As a new process: nothing remembered, the ledger opened again. */
const restart = () => { db.close(); resetCheckpointMemory(); db = new Database(file) as unknown as DB; };

describe("the runner's checkpoint key", () => {
  it("day 334 nothing, day 335 one change signed by the old key, and again a year after; a reader that pinned the first key follows", async () => {
    const first = pubOf(keyFile), seed = readFileSync(pqFile, "utf8");
    expect(CHECKPOINT_KEY_DAYS).toBe(335);
    const n = lines().length;
    expect(await changeCheckpointKeyWhenDue(db, at(334))).toEqual({ changed: false });
    expect(lines()).toHaveLength(n);
    const r = await changeCheckpointKeyWhenDue(db, at(335));
    expect(r.changed).toBe(true);
    const over = cps().filter((c) => c.rotate_to);
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ public_key: first, rotate_to: { public_key: pubOf(keyFile) } });
    expect([pubOf(keyFile) === first, readFileSync(pqFile, "utf8") === seed]).toEqual([false, false]);
    for (const f of [keyFile, pqFile]) { expect(statSync(f).mode & 0o777).toBe(0o600); expect(existsSync(`${f}.next`)).toBe(false); }
    // This very process signs with the new one, and the same day nothing more happens.
    work(at(335)); expect(checkpointRefusal(db, "payment", at(335))).toBeNull();
    expect(await changeCheckpointKeyWhenDue(db, at(336))).toEqual({ changed: false });
    restart(); work(at(337));
    expect((await changeCheckpointKeyWhenDue(db, at(335 + 335))).changed).toBe(true);
    expect(verified()).toMatchObject({ ok: true });
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'checkpoint_key.changed'").get() as { n: number }).n).toBe(2);
  });

  it("the old key signs nothing afterwards: its file put back is refused, and so is a line it signs", async () => {
    const old = join(dir, "old.pem"), oldPq = join(dir, "old.seed");
    copyFileSync(keyFile, old); copyFileSync(pqFile, oldPq);
    await changeCheckpointKeyWhenDue(db, at(335)); work(at(336));
    const key = createPrivateKey(readFileSync(old, "utf8")), last = cps().at(-1)!, { sig: _s, pq_sig: _p, ...body } = last;
    const k = withPq({ key, publicKey: rawPublicKey(key), keyId: "", pqSeed: parsePqSeed(readFileSync(oldPq, "utf8"), "x", key) });
    const forged = signCheckpoint({ ...body, n: last.n + 1, prev: checkpointId(last), public_key: k.publicKey, key_id: cps()[0]!.key_id }, key, k.pq!);
    expect(verified([JSON.stringify(forged)]).problems[0]).toMatchObject({ code: "rotated_out_key" });
    const n = lines().length;
    vi.stubEnv(CHECKPOINT_ENV.keyFile, old); vi.stubEnv(CHECKPOINT_ENV.pqKeyFile, oldPq);
    restart();
    expect(checkpointRefusal(db, "payment", at(336))).toMatch(/active key/);
    expect(writeCheckpoint(db, { now: at(336) }).ok).toBe(false);
    expect(lines()).toHaveLength(n);
  });

  it("a crash in the middle leaves one valid chain: before the hand-over, right after it, and between the two files", async () => {
    // Before: the pair is on disk and was never offered. The same pair is used the next time.
    const next = generateKeyPairSync("ed25519").privateKey, seed = newPqSeedText();
    writeFileSync(`${keyFile}.next`, next.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 }); writeFileSync(`${pqFile}.next`, seed, { mode: 0o600 });
    const first = pubOf(keyFile);
    restart();
    expect(await finishCheckpointKeyChange(db)).toBe(false);
    expect(pubOf(keyFile)).toBe(first);
    work(at(1));
    // Right after the hand-over: the chain is under the next key, the files still have their old names.
    expect(writeCheckpoint(db, { now: at(335), rotateTo: next, rotateToPqSeed: parsePqSeed(seed, "x", next) }).ok).toBe(true);
    const pq = readFileSync(pqFile, "utf8");
    restart();
    expect(checkpointRefusal(db, "payment", at(335))).not.toBeNull();
    expect(await finishCheckpointKeyChange(db)).toBe(true);
    expect(pubOf(keyFile)).toBe(rawPublicKey(next));
    expect(readFileSync(pqFile, "utf8")).toBe(seed);
    // Between the two renames: the Ed25519 file is the new one, the seed still the old.
    writeFileSync(`${pqFile}.next`, seed, { mode: 0o600 }); writeFileSync(pqFile, pq, { mode: 0o600 });
    restart();
    expect(await finishCheckpointKeyChange(db)).toBe(true);
    expect(readFileSync(pqFile, "utf8")).toBe(seed);
    expect(checkpointRefusal(db, "payment", at(335))).toBeNull();
    work(at(336));
    expect(await changeCheckpointKeyWhenDue(db, at(337))).toEqual({ changed: false });
    expect(cps().filter((c) => c.rotate_to)).toHaveLength(1);
    expect(verified().ok).toBe(true);
  });

  it("a half pair from a crash is made anew; a ledger that does not match its checkpoints keeps its key and says why", async () => {
    writeFileSync(`${pqFile}.next`, newPqSeedText(), { mode: 0o600 });
    const half = readFileSync(`${pqFile}.next`, "utf8");
    db.exec("DROP TRIGGER IF EXISTS audit_log_no_update"); db.exec("DROP TRIGGER IF EXISTS audit_no_update");
    const first = pubOf(keyFile), copy = lines();
    writeFileSync(`${file}.checkpoints.jsonl`, `${copy.join("\n").replace(/"entries":\d+/, '"entries":99')}\n`);
    restart();
    expect(await changeCheckpointKeyWhenDue(db, at(335))).toMatchObject({ changed: false, why: expect.stringMatching(/\w/) });
    expect(pubOf(keyFile)).toBe(first);
    writeFileSync(`${file}.checkpoints.jsonl`, `${copy.join("\n")}\n`);
    restart();
    expect((await changeCheckpointKeyWhenDue(db, at(335))).changed).toBe(true);
    expect(readFileSync(pqFile, "utf8")).not.toBe(half);
  });

  it("a key given in the environment is not changed by the runner, nor is one that is not set", async () => {
    vi.stubEnv(CHECKPOINT_ENV.key, readFileSync(keyFile, "utf8")); vi.stubEnv(CHECKPOINT_ENV.keyFile, "");
    expect(await changeCheckpointKeyWhenDue(db, at(400))).toEqual({ changed: false });
    vi.stubEnv(CHECKPOINT_ENV.key, ""); vi.stubEnv(CHECKPOINT_ENV.pqKeyFile, "");
    expect(checkpointSigner()).toBeNull();
    expect(await changeCheckpointKeyWhenDue(db, at(400))).toEqual({ changed: false });
  });
});
