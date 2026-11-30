// Checkpoints that a ledger's host sets up for that ledger, instead of this process's environment (30 Nov): Purser
// Cloud's engine runs in a Durable Object whose process.env holds the Worker's bindings, and its key, store and trusted
// keys are its own (cloud/src/engine/checkpoints.ts). For such a ledger the environment's PURSER_CHECKPOINT_KEY_FILE,
// PURSER_CHECKPOINT_FILE and PURSER_CHECKPOINT_TRUST count for nothing; with no key the ledger runs as before; a
// broken setting refuses and alarms; the host's copy of the latest checkpoint (kept outside the ledger) finds a store
// cut back to an older one. Dev keys made per test; no network.
import { createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { afterEach, describe, expect, it } from "vitest";
import { CHECKPOINT_SCHEMA, checkpointId, keyIdOf, parseCheckpoint, rawPublicKey, signCheckpoint, type Checkpoint } from "../src/audit/checkpoint.js";
import {
  CHECKPOINT_ENV, checkpointAlerts, checkpointHealth, checkpointRefusal, resetCheckpointMemory, useHostedCheckpoints, writeCheckpoint,
  type CheckpointSigner, type CheckpointStore,
} from "../src/audit/checkpointer.js";
import { audit, type AuditRowStored } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { sha256Hex } from "../src/lib/terms.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";

const MONEY = "refund.paid";
let fx: CheckpointFixture | undefined;
afterEach(() => { fx?.restore(); fx = undefined; resetCheckpointMemory(); });

const signerOf = (key: KeyObject): CheckpointSigner => { const publicKey = rawPublicKey(key); return { key, publicKey, keyId: keyIdOf(publicKey) }; };
const newKey = () => generateKeyPairSync("ed25519").privateKey;

/** A store in memory, as a host keeps one: an id of its own and the lines appended. */
function memStore(id: string): CheckpointStore & { text: string } {
  const s = { id, path: null, text: "", read: () => s.text, append: (t: string) => { s.text += t; } };
  return s;
}
const cps = (text: string) => text.split("\n").filter(Boolean).map(parseCheckpoint).filter((c): c is Checkpoint => typeof c !== "string" && c.v === CHECKPOINT_SCHEMA);

const rowHash = (r: Omit<AuditRowStored, "row_hash">) =>
  sha256Hex(r.prev_hash + jcs({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload: JSON.parse(r.payload_json) as Json }));
/** A correctly chained money row appended by plain SQL, past Purser's code. */
function forgeAppend(db: DB, event = MONEY): AuditRowStored {
  const last = db.prepare("SELECT seq, row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; row_hash: string };
  const r = { seq: last.seq + 1, ts: new Date().toISOString(), actor: "treasury", event, subject: "forged", payload_json: jcs({ amount: "500.00", origin: null }), prev_hash: last.row_hash };
  const full = { ...r, row_hash: rowHash(r) };
  db.prepare("INSERT INTO audit_log (seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (@seq, @ts, @actor, @event, @subject, @payload_json, @prev_hash, @row_hash)").run(full);
  return full;
}

describe("checkpoints a ledger's host sets up, not the process's environment", () => {
  it("off for that ledger with no key, whatever the environment says: nothing is checked or written, and health says off", () => {
    fx = useCheckpointKey({ file: true }); // the runner's switch, set in this process (as a Worker's bindings are in process.env)
    const db = openDb(":memory:");
    useHostedCheckpoints(db, { signer: null, off: "off: the host has no checkpoint key" });
    audit(db, "support", MONEY, "R-1", { amount: "1.00", origin: null });
    forgeAppend(db);
    expect(checkpointRefusal(db, "payment")).toBeNull();
    expect(checkpointAlerts(db)).toEqual([]);
    expect(existsSync(fx.file!) ? readFileSync(fx.file!, "utf8") : "").toBe("");
    expect(writeCheckpoint(db)).toMatchObject({ ok: false });
    expect(checkpointHealth(db)).toEqual({ state: "off", words: "off: the host has no checkpoint key", key_id: null, public_key: null, sig_scheme: null, pq_key_id: null, pq_public_key: null, latest: null, alerts: [] });
    // Another ledger in the same process still follows the environment.
    const runner = openDb(":memory:");
    audit(runner, "support", MONEY, "R-1", { amount: "1.00", origin: null });
    expect(cps(readFileSync(fx.file!, "utf8"))).toHaveLength(1);
  });

  it("on with the host's key and store; it trusts the host's key only, not PURSER_CHECKPOINT_TRUST; each write is told", () => {
    fx = useCheckpointKey({ file: true });
    const stranger = newKey();
    process.env[CHECKPOINT_ENV.trust] = rawPublicKey(stranger);
    const k = signerOf(newKey());
    const store = memStore("host:a");
    const told: number[] = [];
    const db = openDb(":memory:");
    useHostedCheckpoints(db, { signer: k, store, onWrite: (w) => told.push(...w.map((c) => c.n)) });
    audit(db, "support", "x.note", null, { a: 1 });
    audit(db, "support", MONEY, "R-1", { amount: "1.00", origin: null });
    const written = cps(store.text);
    expect(written.map((c) => c.key_id)).toEqual(written.map(() => k.keyId));
    expect(written.at(-1)!.entries).toBe(2);
    expect(told).toEqual(written.map((c) => c.n));
    expect(existsSync(fx.file!)).toBe(false); // the environment's file is not the host's store
    expect(checkpointRefusal(db, "payment")).toBeNull();
    expect(checkpointHealth(db)).toMatchObject({ state: "ok", key_id: k.keyId, public_key: k.publicKey, latest: { n: written.at(-1)!.n, entries: 2 }, alerts: [] });

    // Someone who writes the ledger and the store, with a key the host never introduced (even one the environment pins).
    const f = forgeAppend(db);
    const latest = written.at(-1)!;
    const pub = rawPublicKey(stranger);
    store.append(`${JSON.stringify(signCheckpoint({ v: CHECKPOINT_SCHEMA, n: latest.n + 1, entries: f.seq, head: f.row_hash, ts: new Date().toISOString(), key_id: keyIdOf(pub), public_key: pub, prev: checkpointId(latest) }, stranger))}\n`);
    expect(checkpointRefusal(db, "payment")).toMatch(/^audit_checkpoint_mismatch: .*signed by key .*which no checkpoint introduced.*no payment until/);
    expect(checkpointHealth(db)).toMatchObject({ state: "mismatch", alerts: [expect.objectContaining({ code: "audit_checkpoint_mismatch" }), expect.objectContaining({ code: "audit_checkpoint_refused" })] });
  });

  it("a whole store signed by another key is not trusted, even when it links up", () => {
    const k = signerOf(newKey());
    const other = signerOf(newKey());
    const db = openDb(":memory:");
    const store = memStore("host:b");
    useHostedCheckpoints(db, { signer: other, store });
    audit(db, "support", MONEY, "R-1", { amount: "1.00", origin: null });
    expect(cps(store.text).length).toBeGreaterThan(0);
    resetCheckpointMemory(db);
    useHostedCheckpoints(db, { signer: k, store });
    expect(checkpointRefusal(db, "key enrolment")).toMatch(new RegExp(`no checkpoint is signed by this runner's key ${k.keyId}`));
  });

  it("a broken setting of the host refuses every sensitive operation and raises the configuration alarm", () => {
    const db = openDb(":memory:");
    useHostedCheckpoints(db, { signer: null, error: "the host's checkpoint secret is too short" });
    audit(db, "support", "x.note", null, { a: 1 });
    expect(checkpointRefusal(db, "policy change")).toMatch(/the checkpoint configuration is broken: the host's checkpoint secret is too short.*no policy change until/);
    expect(checkpointAlerts(db)).toEqual([expect.objectContaining({ code: "audit_checkpoint_config", severity: "critical" })]);
    expect(checkpointHealth(db)).toMatchObject({ state: "broken", words: expect.stringContaining("too short"), key_id: null });
  });

  it("the host's copy of the latest checkpoint, kept outside the ledger: a store cut back to an older one is a replay", () => {
    const k = signerOf(createPrivateKey(newKey().export({ type: "pkcs8", format: "pem" })));
    const db = openDb(":memory:");
    const store = memStore("host:c");
    useHostedCheckpoints(db, { signer: k, store });
    audit(db, "support", MONEY, "R-1", { amount: "1.00", origin: null });
    const first = store.text;
    audit(db, "support", MONEY, "R-2", { amount: "2.00", origin: null });
    const latest = cps(store.text).at(-1)!;
    expect(latest.n).toBeGreaterThan(cps(first).at(-1)!.n);

    // A fresh process: the store cut back to its first state (the ledger's later rows deleted to match would pass it).
    resetCheckpointMemory(db);
    store.text = first;
    useHostedCheckpoints(db, { signer: k, store: { ...store, id: "host:c2", read: () => store.text }, known: { n: latest.n, id: checkpointId(latest) } });
    expect(checkpointRefusal(db, "payment")).toMatch(new RegExp(`the checkpoint file ends at checkpoint ${cps(first).at(-1)!.n}, but checkpoint ${latest.n} was seen before`));
  });

  it("a store and a ledger both emptied, after the host kept a checkpoint elsewhere: not signed afresh from the first new row", () => {
    const k = signerOf(newKey());
    const db = openDb(":memory:");
    const store = memStore("host:d");
    useHostedCheckpoints(db, { signer: k, store, known: { n: 4, id: "a".repeat(64) } });
    audit(db, "support", MONEY, "R-1", { amount: "1.00", origin: null });
    expect(cps(store.text)).toEqual([]); // its signed intent only: no first checkpoint over the new row
    expect(checkpointRefusal(db, "payment")).toMatch(/the checkpoints are gone, but checkpoint 4 was seen before: the store was emptied/);
  });
});
