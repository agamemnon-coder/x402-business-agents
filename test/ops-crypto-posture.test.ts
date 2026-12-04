// Integrity keys unset are never silent (posture review, 4 Dec): with the checkpoint key unset (the default) audit
// checkpoints are off, and with no enrolment seal key a passkey row written straight into the ledger is not refused.
// Both used to show only as "off" in a log line at start. Now the runner's health carries crypto_posture (degraded,
// naming each key that is unset and what is off for it), a metric a scraper can alarm on, and the relay's start prints
// a warning. No network; dev keys made per test.
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { health, prometheus } from "../src/ops/health.js";
import { CRYPTO_POSTURE_DEGRADED, cryptoPosture, cryptoPostureWarning } from "../src/ops/cryptoPosture.js";
import { useEnrolmentSealKey } from "../src/passkey/seal.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";

const now = new Date("2026-12-04T10:00:00Z");
const SEAL = "s".repeat(32); // a made-up test key, never a real one
let fx: CheckpointFixture | null = null;

afterEach(() => {
  fx?.restore();
  fx = null;
  useEnrolmentSealKey(undefined);
});

describe("the crypto posture (integrity keys)", () => {
  it("is degraded, naming both keys, when neither the checkpoint key nor the seal key is set", () => {
    useEnrolmentSealKey(null);
    const db = openDb(":memory:");
    const p = cryptoPosture(db);
    expect(p.state).toBe("degraded");
    expect(p.unset.map((u) => u.key)).toEqual(["checkpoint_key", "enrolment_seal_key"]);
    expect(p.unset[0]!.names).toEqual(["PURSER_CHECKPOINT_KEY_FILE", "PURSER_CHECKPOINT_KEY"]);
    expect(p.unset[1]!.names).toEqual(["PURSER_ENROLMENT_SEAL_KEY"]);
    expect(p.words).toMatch(/checkpoints are off/);
    expect(p.words).toMatch(/enrolment seal is off/);

    const h = health(db, now);
    expect(h.crypto_posture).toMatchObject({ state: "degraded", unset: ["checkpoint_key", "enrolment_seal_key"] });
    expect(h.metrics.crypto_keys_unset).toBe(2);
    expect(prometheus(h)).toContain("purser_crypto_keys_unset 2");
    expect(prometheus(h)).toContain(`purser_${CRYPTO_POSTURE_DEGRADED} 1`);
  });

  it("is degraded for the checkpoint key alone when only the seal key is set", () => {
    useEnrolmentSealKey(SEAL);
    const db = openDb(":memory:");
    expect(cryptoPosture(db).unset.map((u) => u.key)).toEqual(["checkpoint_key"]);
    expect(health(db, now).metrics.crypto_keys_unset).toBe(1);
  });

  it("is degraded for the seal key alone when only the checkpoint key is set", () => {
    fx = useCheckpointKey();
    useEnrolmentSealKey(null);
    const db = openDb(":memory:");
    expect(cryptoPosture(db).unset.map((u) => u.key)).toEqual(["enrolment_seal_key"]);
  });

  it("is ok, with no warning, when both are set", () => {
    fx = useCheckpointKey();
    useEnrolmentSealKey(SEAL);
    const db = openDb(":memory:");
    const p = cryptoPosture(db);
    expect(p).toMatchObject({ state: "ok", unset: [] });
    expect(cryptoPostureWarning(p)).toBeNull();
    const h = health(db, now);
    expect(h.crypto_posture).toEqual({ state: "ok", unset: [] });
    expect(h.metrics.crypto_keys_unset).toBe(0);
    expect(prometheus(h)).toContain(`purser_${CRYPTO_POSTURE_DEGRADED} 0`);
  });

  it("warns loudly at start when one is unset, naming the setting and never a value", () => {
    useEnrolmentSealKey(SEAL);
    const w = cryptoPostureWarning(cryptoPosture(openDb(":memory:")));
    expect(w).toMatch(/^WARNING/);
    expect(w).toMatch(/PURSER_CHECKPOINT_KEY_FILE/);
    expect(w).not.toContain(SEAL);
  });

  it("does not count a broken checkpoint key as unset (its own alarm, audit_checkpoint_config, says so)", () => {
    fx = useCheckpointKey();
    process.env.PURSER_CHECKPOINT_KEY_FILE = `${fx.dir}/missing.pem`;
    useEnrolmentSealKey(SEAL);
    expect(cryptoPosture(openDb(":memory:")).unset).toEqual([]);
  });
});
