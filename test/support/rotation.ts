// A key-rotation context for the tests (src/crypto/rotation/): a ledger, the log's keys, and two witnesses run
// in-process with the same add-checkpoint logic as the owner's witness service (src/witness/tlog.ts
// witnessAddCheckpoint): one Ed25519 cosigner, one ML-DSA-44 cosigner. No network; every key is made here and thrown away.
import { createCipheriv, createDecipheriv, generateKeyPairSync, randomBytes } from "node:crypto";
import { mlDsaFromSeed } from "../../src/audit/pq.js";
import type { RotationContext } from "../../src/crypto/rotation/engine.js";
import { logVkeyOf, trustOf, type RotationLogSigner } from "../../src/crypto/rotation/log.js";
import type { Kek, KekContext } from "../../src/crypto/kek/kek.js";
import { KekError } from "../../src/crypto/kek/kek.js";
import type { DB } from "../../src/db/open.js";
import { cosignerVkey, parseVkey, witnessAddCheckpoint, type CosignerKey, type WitnessClient, type WitnessState } from "../../src/witness/tlog.js";

export interface TestWitness extends WitnessClient { up: boolean; state: WitnessState; vkey: ReturnType<typeof parseVkey> }

export function testWitness(name: string, alg: "ed25519" | "ml-dsa-44", log: RotationLogSigner, now: () => Date): TestWitness {
  const key: CosignerKey = alg === "ed25519" ? { alg, key: generateKeyPairSync("ed25519").privateKey } : { alg, seed: randomBytes(32) };
  const w: TestWitness = {
    name, up: true, state: {}, vkey: parseVkey(cosignerVkey(name, key)),
    async addCheckpoint(body) {
      if (!w.up) throw new Error("connection refused");
      const a = witnessAddCheckpoint(w.state, body, { name, key, logs: [logVkeyOf(log)] }, now());
      w.state = a.state;
      return { status: a.status, body: a.body };
    },
  };
  return w;
}

export function rotationLog(): RotationLogSigner {
  const logId = randomBytes(16).toString("hex");
  return { ed: generateKeyPairSync("ed25519").privateKey, pq: mlDsaFromSeed(new Uint8Array(randomBytes(32))), logId, origin: `purser.example/key-rotations/${logId}` };
}

/** A context with both witnesses pinned. */
export function rotationContext(db: DB, tenant: string, now: () => Date, o: { witnesses?: ("ed25519" | "ml-dsa-44")[] } = {}) {
  const log = rotationLog();
  const witnesses = (o.witnesses ?? ["ed25519", "ml-dsa-44"]).map((alg, i) => testWitness(`witness-${i + 1}.example/${alg}`, alg, log, now));
  const ctx: RotationContext = { db, tenant, log, trust: trustOf(log, witnesses.map((w) => w.vkey)), witnesses, adapters: {} };
  return { ctx, witnesses, log };
}

/** A company's KMS key in memory: AES-256-GCM wrapping bound to the tenant and purpose; `revoked` plays the company disabling it. */
export function memoryKek(name = "arn:aws:kms:eu-west-1:000000000000:key/test"): Kek & { revoked: boolean } {
  const kek = randomBytes(32);
  const bind = (ctx: KekContext) => Buffer.from(`${ctx.tenantId}|${ctx.purpose}`);
  const k = {
    provider: "fake", keyRef: name, revoked: false,
    async generateDataKey(ctx: KekContext) {
      if (k.revoked) throw new KekError("revoked", "the key is disabled");
      const plaintext = new Uint8Array(randomBytes(32)), iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", kek, iv).setAAD(bind(ctx));
      const ct = Buffer.concat([c.update(plaintext), c.final()]);
      return { plaintext, wrapped: new Uint8Array(Buffer.concat([iv, ct, c.getAuthTag()])) };
    },
    async unwrap(wrapped: Uint8Array, ctx: KekContext) {
      if (k.revoked) throw new KekError("revoked", "the key is disabled");
      const w = Buffer.from(wrapped), d = createDecipheriv("aes-256-gcm", kek, w.subarray(0, 12)).setAAD(bind(ctx));
      d.setAuthTag(w.subarray(w.length - 16));
      try { return new Uint8Array(Buffer.concat([d.update(w.subarray(12, w.length - 16)), d.final()])); } catch { throw new KekError("context_mismatch", "does not unwrap"); }
    },
  };
  return k;
}
