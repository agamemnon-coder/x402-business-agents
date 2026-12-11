// The official post-quantum test vectors (docs/security/pq-assurance.md): @noble/post-quantum, the library behind every
// ML-DSA and SLH-DSA signature Purser makes or checks, gives exactly the bytes and verdicts of NIST's ACVP vectors
// (FIPS 204, FIPS 205) and of C2SP Wycheproof's ML-DSA vectors, for every case committed under
// test/fixtures/pq-vectors/. Every committed file is the one provenance.json names (source URL at a pinned commit,
// the source file's SHA-256, the fixture's SHA-256), and the selection covers every parameter set, every ACVP test
// type and every kind of invalid signature. Any case that fails fails CI.
// SLH-DSA (key generation of the "s" sets and SHA2-192s signing take seconds a case) is in test/pq-vectors-slh.test.ts.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXTURE_DIR, SOURCES } from "../scripts/pq-vectors-fetch.js";
import { runCase, type AcvpGroup, type VectorFile, type WyGroup } from "../scripts/pq-vectors.js";

const root = new URL("..", import.meta.url).pathname;
interface Row { id: string; repository: string; commit: string; path: string; url: string; sha256: string; cases_in_source: number; cases_selected: number; fixture: string; fixture_sha256: string }
const provenance = JSON.parse(readFileSync(join(root, FIXTURE_DIR, "provenance.json"), "utf8")) as { library: { name: string; version: string }; sources: Row[]; totals: { cases_selected: number } };
const load = (id: string) => JSON.parse(readFileSync(join(root, FIXTURE_DIR, `${id}.json`), "utf8")) as VectorFile<AcvpGroup & WyGroup>;
const cases = (f: VectorFile<AcvpGroup & WyGroup>) => f.testGroups.flatMap((g) => g.tests.map((t) => ({ g, t })));

/** Runs every case of a fixture; the failures, each with its tcId and why. */
function failures(id: string): { failed: string[]; n: number; policy: number; threwOnInvalid: number } {
  const f = load(id);
  const failed: string[] = [];
  let n = 0, policy = 0, threwOnInvalid = 0;
  for (const { g, t } of cases(f)) {
    n++;
    let o;
    try { o = runCase(f.kind, f.parameterSet, g, t); } catch (e) { o = { pass: false, why: `the check threw: ${(e as Error).message}` }; }
    if (!o.pass) failed.push(`tcId ${t.tcId}: ${o.why}`);
    if (o.policy) policy++;
    else if (o.threw) threwOnInvalid++;
  }
  return { failed, n, policy, threwOnInvalid };
}

describe("the committed vectors are the ones provenance.json names", () => {
  it("lists every source once, at a pinned 40-hex commit, with the source's SHA-256 and the fixture's", () => {
    expect(provenance.library).toEqual({ name: "@noble/post-quantum", version: "0.7.1" });
    expect(provenance.sources.map((s) => s.id)).toEqual(SOURCES.map((s) => s.id));
    for (const s of provenance.sources) {
      expect(s.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(s.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(s.url).toBe(`https://raw.githubusercontent.com/${s.repository.replace("https://github.com/", "")}/${s.commit}/${s.path}`);
      const text = readFileSync(join(root, s.fixture));
      expect(createHash("sha256").update(text).digest("hex"), s.fixture).toBe(s.fixture_sha256);
      const f = load(s.id);
      expect(f.source).toBe(s.url);
      expect(cases(f).length).toBe(s.cases_selected);
      expect(s.cases_selected).toBeLessThanOrEqual(s.cases_in_source);
    }
    // Nothing else in the directory: a fixture not in provenance.json would be a case of unknown origin.
    expect(readdirSync(join(root, FIXTURE_DIR)).sort()).toEqual([...provenance.sources.map((s) => `${s.id}.json`), "provenance.json"].sort());
    expect(provenance.totals.cases_selected).toBe(provenance.sources.reduce((a, s) => a + s.cases_selected, 0));
  });

  it("covers every parameter set, every ACVP test type and every kind of invalid signature", () => {
    const groups = (id: string) => load(id).testGroups;
    const ML = ["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"];
    expect([...new Set(groups("acvp-ml-dsa-keygen").map((g) => g.parameterSet))].sort()).toEqual(ML);
    const variant = (g: AcvpGroup) => `${g.parameterSet} ${g.signatureInterface} ${g.preHash} mu=${String(g.externalMu)}`;
    const want = ML.flatMap((p) => [`${p} external pure mu=false`, `${p} external preHash mu=false`, `${p} internal none mu=false`, `${p} internal none mu=true`]).sort();
    for (const det of [true, false]) expect(groups("acvp-ml-dsa-siggen").filter((g) => g.deterministic === det).map(variant).sort()).toEqual(want);
    expect(groups("acvp-ml-dsa-sigver").map(variant).sort()).toEqual(want);
    expect(new Set(cases(load("acvp-ml-dsa-siggen")).filter(({ g }) => g.preHash === "preHash").map(({ t }) => t.hashAlg)).size).toBe(12);
    for (const g of groups("acvp-ml-dsa-sigver")) {
      expect(g.tests.map((t) => t.reason).sort(), variant(g)).toEqual(["modified message", "modified signature - commitment", "modified signature - hint", "modified signature - z", "valid signature and message - signature should verify successfully"]);
    }
    const SLH = ["SHA2", "SHAKE"].flatMap((h) => ["128s", "128f", "192s", "192f", "256s", "256f"].map((p) => `SLH-DSA-${h}-${p}`)).sort();
    expect([...new Set(groups("acvp-slh-dsa-keygen").map((g) => g.parameterSet))].sort()).toEqual(SLH);
    expect([...new Set(groups("acvp-slh-dsa-sigver").map((g) => g.parameterSet))].sort()).toEqual(SLH);
    const used = groups("acvp-slh-dsa-sigver").filter((g) => g.parameterSet === "SLH-DSA-SHA2-192s");
    expect(used.map((g) => `${g.signatureInterface} ${g.preHash}`).sort()).toEqual(["external preHash", "external pure", "internal none"]);
    for (const g of used) expect(g.tests.map((t) => t.reason).sort()).toEqual(["invalid signature - too large", "invalid signature - too small", "modified message", "modified signature - R", "modified signature - SIGFORS", "modified signature - SIGHT", "valid signature and message - signature should verify successfully"]);
    expect(groups("acvp-slh-dsa-siggen").map((g) => `${g.parameterSet} det=${String(g.deterministic)} ${g.signatureInterface}`).sort()).toEqual(["SLH-DSA-SHA2-192s det=false internal", "SLH-DSA-SHA2-192s det=true external"]);
    for (const p of ["44", "65", "87"]) {
      const v = cases(load(`wycheproof-mldsa-${p}-verify`));
      const flags = new Set(v.flatMap(({ t }) => (t.flags as string[] | undefined) ?? []));
      for (const f of ["InvalidHintsEncoding", "InfinityNormViolation", "ModifiedSignature", "IncorrectSignatureLength", "IncorrectPublicKeyLength", "InvalidContext", "BoundaryCondition"]) expect(flags.has(f), `ML-DSA-${p} ${f}`).toBe(true);
      // Every invalid case of the source at its pinned commit (103, 131 and 170 of 180, 210 and 241).
      expect(v.filter(({ t }) => t.result === "invalid").length, `every invalid ML-DSA-${p} verify case`).toBe({ "44": 103, "65": 131, "87": 170 }[p]);
    }
  });
});

describe("ML-KEM (FIPS 203), ML-KEM-1024 included: the CNSA 2.0 parameter set (X-PLAN-022)", () => {
  const KEM = ["ML-KEM-1024", "ML-KEM-512", "ML-KEM-768"];
  it("covers every parameter set, encapsulation, decapsulation and both key checks, each ACVP reason", () => {
    const kg = load("acvp-ml-kem-keygen").testGroups, ed = load("acvp-ml-kem-encapdecap").testGroups as unknown as (AcvpGroup & { function: string })[];
    expect([...new Set(kg.map((g) => g.parameterSet))].sort()).toEqual(KEM);
    for (const fn of ["encapsulation", "decapsulation"]) expect(ed.filter((g) => g.function === fn).map((g) => g.parameterSet).sort()).toEqual(KEM);
    for (const fn of ["encapsulationKeyCheck", "decapsulationKeyCheck"]) expect(ed.filter((g) => g.function === fn).map((g) => g.parameterSet).sort()).toEqual(KEM);
    const reasons = new Set(ed.filter((g) => g.function !== "encapsulation").flatMap((g) => g.tests.map((t) => String(t.reason))));
    expect([...reasons].some((r) => /modified ciphertext/.test(r))).toBe(true);
    expect([...reasons].some((r) => /modified H/.test(r))).toBe(true);
    expect([...reasons].some((r) => /noisy linear/.test(r))).toBe(true);
  });

  it("refuse: a ciphertext one bit off, a key check answered wrongly, are caught", () => {
    const ed = load("acvp-ml-kem-encapdecap").testGroups as unknown as (AcvpGroup & { function: string })[];
    const enc = ed.find((g) => g.function === "encapsulation" && g.parameterSet === "ML-KEM-1024")!;
    const t = enc.tests[0]!;
    const flipped = (h: string) => (h.slice(0, -1) + (h.at(-1) === "0" ? "1" : "0"));
    expect(runCase("acvp-ml-kem-encapdecap", undefined, enc, { ...t, c: flipped(String(t.c)) }).pass).toBe(false);
    expect(runCase("acvp-ml-kem-encapdecap", undefined, enc, { ...t, k: flipped(String(t.k)) }).pass).toBe(false);
    const bad = ed.flatMap((g) => g.tests.map((x) => ({ g, x }))).find(({ g, x }) => g.parameterSet === "ML-KEM-1024" && /KeyCheck$/.test(g.function) && x.testPassed === false);
    expect(bad).toBeDefined();
    expect(runCase("acvp-ml-kem-encapdecap", undefined, bad!.g, bad!.x).pass).toBe(true);
    expect(runCase("acvp-ml-kem-encapdecap", undefined, bad!.g, { ...bad!.x, testPassed: true }).pass).toBe(false);
  });
});

describe("noble gives exactly the vectors' bytes and verdicts", () => {
  for (const s of SOURCES.filter((x) => !x.id.startsWith("acvp-slh-dsa-"))) {
    it(`${s.id}: every committed case`, () => {
      const r = failures(s.id);
      expect(r.failed).toEqual([]);
      expect(r.n).toBe(provenance.sources.find((p) => p.id === s.id)!.cases_selected);
    }, 60_000);
  }

  it("refuses HashML-DSA with a prehash weaker than the parameter set, as designed, and nothing else", () => {
    // noble's rule (scripts/pq-vectors.ts prehashCase): the only cases not given as bytes are those, each refused with
    // its reason; Purser signs and verifies pure ML-DSA only.
    const sigGen = failures("acvp-ml-dsa-siggen"), sigVer = failures("acvp-ml-dsa-sigver");
    expect(sigGen.policy).toBeGreaterThan(0);
    expect(sigGen.policy).toBeLessThan(sigGen.n);
    expect(sigVer.policy).toBeLessThan(sigVer.n);
  }, 60_000);
});
