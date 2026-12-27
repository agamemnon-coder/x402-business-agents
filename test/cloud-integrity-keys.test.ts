// Purser Cloud's integrity keys are never silently unset (posture review, 4 Dec): with the engine on and
// PURSER_CLOUD_CHECKPOINT_KEY or PURSER_ENROLMENT_SEAL_KEY unset, GET /v1/health says integrity.ok false (a boolean
// only: it is public), GET /v1/status names the unset keys and what is off for the owners, and the Worker logs it once.
// Never a value. Made-up values only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { integrityKeys } from "../cloud/src/integrityKeys.js";
import { integrityOf, type Bindings } from "../cloud/src/worker.js";
import { ENGINE_MODE } from "../cloud/src/engine/client.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const CHECKPOINT = "c".repeat(44); // made up
const SEAL = "e".repeat(40); // made up

describe("the integrity keys' status", () => {
  it("names each key that is unset while the engine runs, and what is off for it", () => {
    const k = integrityKeys({}, true);
    expect(k.ok).toBe(false);
    expect(k.unset.map((u) => u.name)).toEqual(["PURSER_CLOUD_CHECKPOINT_KEY", "PURSER_ENROLMENT_SEAL_KEY"]);
    // Since 5 Dec (L1) the engine fails closed without it, and the status says so.
    expect(k.unset[0]!.off).toMatch(/cannot be signed.*refuses payments.*fail closed/);
    expect(k.unset[1]!.off).toMatch(/no re-seal step/);
    expect(integrityKeys({ PURSER_CLOUD_CHECKPOINT_KEY: "   " }, true).unset.map((u) => u.name)).toContain("PURSER_CLOUD_CHECKPOINT_KEY");
  });

  it("is ok with both set, and with the engine off (no company's ledger is in the cloud)", () => {
    expect(integrityKeys({ PURSER_CLOUD_CHECKPOINT_KEY: CHECKPOINT, PURSER_ENROLMENT_SEAL_KEY: SEAL }, true)).toEqual({ ok: true, engine: true, unset: [] });
    expect(integrityKeys({}, false)).toEqual({ ok: true, engine: false, unset: [] });
  });

  it("a signer setting that cannot work is not ok, and is named without its value; none at all is fine", () => {
    const both = { PURSER_CLOUD_CHECKPOINT_KEY: CHECKPOINT, PURSER_ENROLMENT_SEAL_KEY: SEAL }, KEY = "projects/p/locations/europe-west4/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1";
    const account = (key: string) => JSON.stringify({ type: "service_account", client_email: "signer@made-up.iam.gserviceaccount.com", private_key: key });
    const pem = (label: string) => `-----BEGIN ${label}-----\n${"A".repeat(200)}\n-----END ${label}-----\n`;
    for (const bad of ["not json, made up", "{}", account("too short"), account(pem("SOMETHING ELSE"))]) {
      const k = integrityKeys({ ...both, PURSER_GCP_KMS_ML_DSA_KEY: KEY, PURSER_GCP_KMS_CREDENTIALS: bad }, true);
      expect(k.ok, bad.slice(0, 20)).toBe(false);
      expect(k.unset).toEqual([]);
      expect(k.broken).toHaveLength(1);
      expect(k.broken![0]!.off).toMatch(/PURSER_GCP_KMS_CREDENTIALS.*refuses payments.*fail closed/s);
      if (bad.length > 5) expect(JSON.stringify(k)).not.toContain(bad.slice(0, 12));
    }
    // Half set is broken too: never taken for "off".
    expect(integrityKeys({ ...both, PURSER_GCP_KMS_ML_DSA_KEY: KEY }, true).ok).toBe(false);
    expect(integrityKeys({ ...both, PURSER_GCP_KMS_CREDENTIALS: "{}" }, true).ok).toBe(false);
    expect(integrityKeys({ ...both, PURSER_GCP_KMS_ML_DSA_KEY: KEY, PURSER_GCP_KMS_CREDENTIALS: account(pem(["PRIVATE", "KEY"].join(" "))) }, true)).toEqual({ ok: true, engine: true, unset: [] });
    expect(integrityKeys({ PURSER_GCP_KMS_CREDENTIALS: "{}" }, false).ok).toBe(true);
  });

  it("reads the Worker's bindings, never keeping a value", () => {
    const b = { ENGINE: {}, ENGINE_MODE, PURSER_CLOUD_CHECKPOINT_KEY: CHECKPOINT } as unknown as Bindings;
    const k = integrityOf(b);
    expect(k.unset.map((u) => u.name)).toEqual(["PURSER_ENROLMENT_SEAL_KEY"]);
    expect(JSON.stringify(k)).not.toContain(CHECKPOINT);
    expect(integrityOf({ ENGINE_MODE: "off" } as unknown as Bindings).engine).toBe(false);
  });
});

describe("where it shows", () => {
  let c: TestCloud;
  beforeEach(() => { c = testCloud(); });
  afterEach(() => { c.close(); vi.restoreAllMocks(); });

  it("GET /v1/health: integrity.ok false while a key is unset, without naming it", async () => {
    c.env.integrity = integrityKeys({ PURSER_ENROLMENT_SEAL_KEY: SEAL }, true);
    const r = await c.req("GET", "/v1/health");
    expect(r.json).toMatchObject({ integrity: { ok: false } });
    expect(JSON.stringify(r.json)).not.toMatch(/PURSER_|checkpointed/);
    c.env.integrity = integrityKeys({ PURSER_CLOUD_CHECKPOINT_KEY: CHECKPOINT, PURSER_ENROLMENT_SEAL_KEY: SEAL }, true);
    expect((await c.req("GET", "/v1/health")).json).toMatchObject({ integrity: { ok: true } });
  });

  it("GET /v1/status: the owners see which key is unset and what is off", async () => {
    const t = await c.tenant("northwind");
    c.env.integrity = integrityKeys({ PURSER_ENROLMENT_SEAL_KEY: SEAL }, true);
    const s = (await c.req("GET", "/v1/status", { key: t.key })).json;
    expect(s).toMatchObject({ integrity: { ok: false, unset: [{ name: "PURSER_CLOUD_CHECKPOINT_KEY" }] } });
    expect(JSON.stringify(s)).not.toContain(SEAL);
  });
});
