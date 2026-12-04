// The pre-standard families (4 Dec 2026; docs/security/post-quantum.md, "Pre-standard families: Falcon-512 round 3 and
// HQC v5.1"), across the code that watches them: the default suites are unchanged; the CBOM lists both with
// purser:status pre-standard and every kill-switch entry off; the Crypto Steward reports each as info while off and
// medium once switched on; Sentinel's post-quantum coverage counts them only when they are in use; the kill-switch drift
// alarm does not fire on code that is there and kept off on purpose. The schemes' own known answers and refusals are in
// test/falcon.test.ts and test/hqc.test.ts. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCbom } from "../scripts/cbom.js";
import { ANCHOR_SEAL_ALLOWED_SUITES, CRYPTO_ALLOW_LIST, KNOWN_SCHEMES, PQ_ENCRYPTION_ALLOWED_SUITES } from "../src/config/cryptoAgility.js";
import { readFamilies } from "../src/crypto/familyStatus.js";
import { readCbom, type CbomAsset, type StewardFacts } from "../src/crypto/steward/facts.js";
import { computeFindings } from "../src/crypto/steward/findings.js";
import { killSwitchDrift } from "../src/sentinel/alarms.js";
import { fsTree } from "../src/sentinel/registry.js";
import { pqCoverage } from "../src/sentinel/sensors/steward.js";

const FALCON = "crypto/algorithm/falcon-512-round3";
const HQC = "crypto/algorithm/hqc-256-v5.1";
const NOW = new Date("2026-12-04T00:00:00.000Z");
const cbom = readCbom(new URL("../docs/security/cbom.cdx.json", import.meta.url).pathname);
const facts = (assets: CbomAsset[]): StewardFacts => ({ cbom: { source: "cbom.cdx.json", assets }, keys: [], keySources: {}, tls: [], libraries: [], advisorySource: null });
const switchedOn = (a: CbomAsset): CbomAsset => ({ ...a, preStandard: { ...a.preStandard!, enabled: true } });

describe("the default suites are unchanged", () => {
  it("lists exactly what it listed before the pre-standard families, in the same order", () => {
    // pq-closeout (4 Dec) put the ML-DSA-87 suite first; no pre-standard suite is listed.
    expect(CRYPTO_ALLOW_LIST["anchor-seal-suite"]).toEqual(["purser.anchor-seal/ed25519+ml-dsa-87+slh-dsa-sha2-192s/v1", "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1", "purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1"]);
    expect(ANCHOR_SEAL_ALLOWED_SUITES).toEqual(CRYPTO_ALLOW_LIST["anchor-seal-suite"]);
    expect(CRYPTO_ALLOW_LIST["pq-encryption-suite"]).toEqual(["purser.pqenc/x-wing-aes256gcm/v1", "purser.pqenc/local-aes256gcm/v1"]);
    expect(PQ_ENCRYPTION_ALLOWED_SUITES).toEqual(CRYPTO_ALLOW_LIST["pq-encryption-suite"]);
    expect(CRYPTO_ALLOW_LIST["artifact-signature"]).toEqual(["hss-lms-sha256"]);
  });

  it("knows the pre-standard ids beside the standards' reserved ones, and lists none of them", () => {
    const pre = ["anchor-seal-suite:purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1", "artifact-signature:falcon-512-round3", "pq-encryption-suite:purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1"];
    const reserved = ["anchor-seal-suite:purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1", "artifact-signature:fn-dsa-512", "pq-encryption-suite:purser.pqenc/x-wing+hqc-256-aes256gcm/v1"];
    for (const s of [...pre, ...reserved]) {
      const [kind, id] = [s.slice(0, s.indexOf(":")), s.slice(s.indexOf(":") + 1)] as [keyof typeof KNOWN_SCHEMES, string];
      expect({ s, known: KNOWN_SCHEMES[kind].includes(id), listed: CRYPTO_ALLOW_LIST[kind].includes(id) }).toEqual({ s, known: true, listed: false });
    }
  });

  it("the switch's family facts: the reserved slots unavailable, the pre-standard ones implemented and off", () => {
    const f = new Map(readFamilies().map((x) => [x.scheme, x]));
    expect(f.get("artifact-signature:falcon-512-round3")).toMatchObject({ enabled: false, unavailable: null, preStandard: expect.stringMatching(/not FIPS 206/) });
    expect(f.get("pq-encryption-suite:purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1")).toMatchObject({ enabled: false, unavailable: null, preStandard: expect.stringMatching(/not FIPS 207/) });
    expect(f.get("pq-encryption-suite:purser.pqenc/x-wing+hqc-256-aes256gcm/v1")).toMatchObject({ enabled: false, unavailable: expect.stringMatching(/kept for HQC as FIPS 207/) });
    expect(f.get("artifact-signature:fn-dsa-512")).toMatchObject({ enabled: false, unavailable: expect.stringMatching(/FIPS 206 is not published/) });
  });
});

describe("the CBOM", () => {
  it("lists both with purser:status pre-standard and every kill-switch entry that uses them, off", () => {
    const comps = (buildCbom().components as { "bom-ref": string; properties: { name: string; value: string }[]; evidence?: unknown }[]);
    const props = (ref: string) => comps.find((c) => c["bom-ref"] === ref)!.properties;
    const status = (ref: string) => props(ref).find((p) => p.name === "purser:status")!.value;
    const switches = (ref: string) => props(ref).filter((p) => p.name === "purser:kill-switch").map((p) => p.value);
    expect(status(FALCON)).toMatch(/^pre-standard: Falcon round 3, not FIPS 206/);
    expect(status(HQC)).toMatch(/^pre-standard: HQC specification v5.1, not FIPS 207/);
    expect(switches(FALCON)).toEqual([
      "artifact-signature:falcon-512-round3 (not listed: off; src/config/cryptoAgility.ts)",
      "anchor-seal-suite:purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1 (not listed: off; src/config/cryptoAgility.ts)",
    ]);
    expect(switches(HQC)).toEqual(["pq-encryption-suite:purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1 (not listed: off; src/config/cryptoAgility.ts)"]);
    // The standards' own entries are no longer matched by the pre-standard code: no file uses FN-DSA or FIPS 207 HQC.
    expect(comps.find((c) => c["bom-ref"] === "crypto/algorithm/fn-dsa-512")!.evidence).toBeUndefined();
    expect(comps.find((c) => c["bom-ref"] === "crypto/algorithm/hqc-256")!.evidence).toBeUndefined();
  }, 60_000);
});

describe("the Crypto Steward and Sentinel", () => {
  const falcon = cbom.assets.find((a) => a.ref === FALCON)!;
  const hqc = cbom.assets.find((a) => a.ref === HQC)!;

  it("reads each as pre-standard and off from the committed CBOM", () => {
    expect(falcon.preStandard).toMatchObject({ enabled: false, killSwitches: ["artifact-signature:falcon-512-round3", "anchor-seal-suite:purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1"] });
    expect(hqc.preStandard).toMatchObject({ enabled: false, killSwitches: ["pq-encryption-suite:purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1"] });
  });

  it("reports each as info while off, and medium once switched on", () => {
    const off = computeFindings(facts([falcon, hqc]), NOW).filter((f) => f.kind === "pre-standard-asset");
    expect(off.map((f) => [f.id, f.severity])).toEqual([[`pre-standard-asset:${FALCON}`, "info"], [`pre-standard-asset:${HQC}`, "info"]]);
    const on = computeFindings(facts([switchedOn(falcon), hqc]), NOW).filter((f) => f.kind === "pre-standard-asset");
    expect(on.map((f) => [f.id, f.severity])).toEqual([[`pre-standard-asset:${FALCON}`, "medium"], [`pre-standard-asset:${HQC}`, "info"]]);
    expect(on[0]!.title).toMatch(/turned ON .*plan for its standard/);
    expect(on[0]!.proposal.action).toBe("review-pre-standard");
    // The committed record says the same.
    const record = JSON.parse(readFileSync(new URL("../docs/evidence/crypto-steward.json", import.meta.url), "utf8")) as { findings: { id: string; severity: string }[] };
    expect(record.findings.filter((f) => f.id.startsWith("pre-standard-asset:")).map((f) => [f.id, f.severity])).toEqual([[`pre-standard-asset:${FALCON}`, "info"], [`pre-standard-asset:${HQC}`, "info"]]);
  });

  it("Sentinel's post-quantum coverage counts only what is in use: not the pre-standard families while off", () => {
    const cov = pqCoverage(cbom);
    expect(cov.assets.map((a) => a.ref)).not.toContain(FALCON);
    expect(cov.assets.map((a) => a.ref)).not.toContain(HQC);
    const withFalconOn = pqCoverage({ ...cbom, assets: cbom.assets.map((a) => (a.ref === FALCON ? switchedOn(a) : a)) });
    expect(withFalconOn.assets.find((a) => a.ref === FALCON)).toMatchObject({ class: "pq" });
    expect(withFalconOn.counted).toBe(cov.counted + 1);
    expect(cov.rule).toMatch(/pre-standard algorithm the kill switch keeps off.*is not counted/);
  });

  it("raises no kill-switch drift for pre-standard code kept off on purpose", () => {
    expect(killSwitchDrift(fsTree("."))).toEqual([]);
  }, 60_000);
});
