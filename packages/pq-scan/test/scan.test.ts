// purser-pq-scan on fixture repositories: a classical-only toy (RSA, ECDSA, ECDH) and a hybrid one (Ed25519 with
// ML-DSA-65, X25519 with ML-KEM-768, TLS offering X25519MLKEM768): what it finds, file by file and line by line, each
// asset's status and NIST IR 8547 dates, the findings, the score and its rule, the CycloneDX CBOM and the SARIF.
// Plus the partial Python/Go/Java stubs, weak algorithms, dates past 2030 and 2035, and what the walk refuses.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { analyse, CATALOGUE, ConfigError, formatReport, parseConfig, scanRepository, SCORE_RULE, type Analysis } from "../src/index.js";

const FIX = resolve(import.meta.dirname, "fixtures");
const DAY = new Date("2026-12-04T00:00:00Z");
const temps: string[] = [];
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
function tempRepo(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), "pq-scan-"));
  temps.push(d);
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(d, p, ".."), { recursive: true });
    writeFileSync(join(d, p), text);
  }
  return d;
}
const statuses = (a: Analysis) => Object.fromEntries(a.report.assets.map((x) => [x.name, x.status]));

describe("a classical-only repository", () => {
  const a = analyse(join(FIX, "classical-repo"), { asOf: DAY });

  it("finds each asset, with the file and line of its first use", () => {
    expect(Object.fromEntries([...a.scan.occurrences].map(([ref, o]) => [ref, o.map((x) => `${x.location}:${x.line}`)]))).toEqual({
      "crypto/algorithm/sha-256": ["src/sign.ts:9"],
      "crypto/algorithm/aes-256-gcm": ["src/session.ts:12"],
      "crypto/algorithm/ecdsa-p256": ["src/sign.ts:14"],
      "crypto/algorithm/ecdh-p256": ["src/session.ts:5"],
      "crypto/algorithm/rsa": ["src/sign.ts:5"],
      "crypto/algorithm/csprng": ["src/session.ts:2"],
    });
    expect(a.report.languages).toEqual([{ language: "js", files: 2, support: "supported" }]);
  });

  // Policy v2 (4 Dec 2026): the final NIST IR 8547 deprecates every quantum-vulnerable algorithm from 2031, not only
  // the 112-bit ones the initial public draft named.
  it("calls every public-key asset classical, with NIST IR 8547's dates (all deprecated from 2031)", () => {
    expect(statuses(a)).toEqual({ "SHA-256": "not-affected", "AES-256-GCM": "not-affected", "ECDSA P-256": "classical", "ECDH P-256": "classical", RSA: "classical", CSPRNG: "not-affected" });
    const nist = Object.fromEntries(a.report.assets.filter((x) => x.nistIr8547).map((x) => [x.name, x.nistIr8547]));
    expect(nist).toEqual({
      "ECDSA P-256": { deprecatedFrom: "2031-01-01", disallowedFrom: "2036-01-01", stage: "acceptable" },
      "ECDH P-256": { deprecatedFrom: "2031-01-01", disallowedFrom: "2036-01-01", stage: "acceptable" },
      RSA: { deprecatedFrom: "2031-01-01", disallowedFrom: "2036-01-01", stage: "acceptable" },
    });
    expect(a.report.findings.map((f) => [f.id, f.severity, f.proposal.action])).toEqual([
      ["classical-asset:crypto/algorithm/ecdh-p256", "medium", "migrate-algorithm"],
      ["classical-asset:crypto/algorithm/ecdsa-p256", "medium", "migrate-algorithm"],
      ["classical-asset:crypto/algorithm/rsa", "medium", "migrate-algorithm"],
    ]);
  });

  it("scores 0 (grade F) under the documented rule: nothing post-quantum, nothing hybrid", () => {
    expect(a.report.score).toMatchObject({ score: 0, grade: "F", base: 0, penalties: [], rule: SCORE_RULE });
    expect(formatReport(a.report)).toMatch(/^PQ readiness, 2026-12-04 .*\nScore 0\/100 \(grade F\); 6 asset\(s\): 0 post-quantum, 0 hybrid, 3 classical, 3 not affected/);
  });

  it("past 2030 every classical asset is deprecated (high, 15 points off each); past 2035 disallowed (critical)", () => {
    const y2031 = analyse(join(FIX, "classical-repo"), { asOf: new Date("2031-06-01T00:00:00Z") });
    expect(y2031.report.findings.find((f) => f.ref === "crypto/algorithm/rsa")).toMatchObject({ severity: "high", evidence: expect.arrayContaining([expect.stringMatching(/deprecated under NIST IR 8547 \(final, 27 Oct 2026\) since 2031/)]) });
    expect(y2031.report.findings.map((f) => f.severity)).toEqual(["high", "high", "high"]);
    expect(y2031.report.score.penalties.map((p) => [p.ref, p.points])).toEqual([["crypto/algorithm/ecdsa-p256", 15], ["crypto/algorithm/ecdh-p256", 15], ["crypto/algorithm/rsa", 15]]);
    const y2036 = analyse(join(FIX, "classical-repo"), { asOf: new Date("2036-01-01T00:00:00Z") });
    expect(y2036.report.findings.map((f) => f.severity)).toEqual(["critical", "critical", "critical"]);
    expect(y2036.report.score.penalties.map((p) => p.points)).toEqual([30, 30, 30]);
  });
});

describe("a hybrid repository", () => {
  const a = analyse(join(FIX, "hybrid-repo"), { asOf: DAY });

  it("sees the post-quantum halves and the declared pairs as hybrid; TLS offering X25519MLKEM768 is hybrid", () => {
    expect(statuses(a)).toEqual({
      "SHA-256": "not-affected", Ed25519: "hybrid", X25519: "hybrid", "ML-DSA-65": "post-quantum", "ML-KEM-768": "post-quantum", "TLS key exchange (configured in code)": "hybrid",
    });
    expect(a.report.assets.find((x) => x.name === "Ed25519")).toMatchObject({ hybridWith: ["ML-DSA-65"], pqAlongside: true });
    expect(a.report.findings.map((f) => [f.id, f.severity, f.title])).toEqual([
      ["classical-asset:crypto/algorithm/x25519", "medium", "Partly classical asset X25519; target ML-KEM-768 (FIPS 203), hybrid with X25519 (X25519MLKEM768)"],
      ["classical-asset:crypto/algorithm/ed25519", "low", "Partly classical asset Ed25519; target ML-DSA-65 (FIPS 204), hybrid with the classical signature (both must verify)"],
    ]);
    expect(a.report.score).toMatchObject({ score: 100, grade: "A" });
  });

  it("without its .pq-scan.json the pairs are not assumed: classical, with post-quantum alongside (half a point each)", () => {
    const bare = analyse(join(FIX, "hybrid-repo"), { asOf: DAY, config: parseConfig({}) });
    expect(bare.report.assets.filter((x) => x.status === "classical").map((x) => [x.name, x.pqAlongside])).toEqual([["Ed25519", true], ["X25519", true]]);
    // Ed25519 (weight 1) 0.5, X25519 (weight 2) 0.5 each, ML-DSA-65 1, ML-KEM-768 2, TLS hybrid 2: 6.5 of 8.
    expect(bare.report.score).toMatchObject({ score: 81, grade: "B", base: 81.3 });
  });

  it("writes a CycloneDX 1.6 CBOM: one component per asset, OIDs, occurrences with lines, status; the same bytes twice", () => {
    const bom = a.cbom as { bomFormat: string; specVersion: string; serialNumber: string; components: { "bom-ref": string; cryptoProperties: { assetType: string; oid?: string }; evidence: { occurrences: { location: string; line: number }[] }; properties: { name: string; value: string }[] }[] };
    expect(bom).toMatchObject({ bomFormat: "CycloneDX", specVersion: "1.6", version: 1, metadata: { component: { name: "hybrid-repo" }, tools: { components: [{ name: "purser-pq-scan", version: "0.1.0" }] } } });
    expect(bom.serialNumber).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const ml = bom.components.find((c) => c["bom-ref"] === "crypto/algorithm/ml-dsa-65")!;
    expect(ml.cryptoProperties).toMatchObject({ assetType: "algorithm", oid: "2.16.840.1.101.3.4.3.18" });
    expect(ml.evidence.occurrences).toEqual([{ location: "src/sign.ts", line: 4 }]);
    expect(ml.properties.find((p) => p.name === "purser-pq-scan:status")!.value).toBe("post-quantum");
    expect(JSON.stringify(analyse(join(FIX, "hybrid-repo"), { asOf: DAY }).cbom)).toBe(JSON.stringify(a.cbom));
  });

  it("writes SARIF 2.1.0: a rule per finding, a result per file at its line, levels and security-severity", () => {
    const s = a.sarif as { version: string; runs: { tool: { driver: { name: string; rules: { id: string; defaultConfiguration: { level: string }; properties: Record<string, unknown> }[] } }; results: { ruleId: string; ruleIndex: number; level: string; locations: { physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }[] }[] }[] };
    expect(s.version).toBe("2.1.0");
    const run = s.runs[0]!;
    expect(run.tool.driver.name).toBe("purser-pq-scan");
    expect(run.tool.driver.rules.map((r) => [r.id, r.defaultConfiguration.level, r.properties["security-severity"]])).toEqual([
      ["classical-asset:crypto/algorithm/x25519", "warning", "5.0"], ["classical-asset:crypto/algorithm/ed25519", "note", "2.0"],
    ]);
    expect(run.results.map((r) => [r.ruleId, r.level, r.locations[0]!.physicalLocation.artifactLocation.uri, r.locations[0]!.physicalLocation.region.startLine])).toEqual([
      ["classical-asset:crypto/algorithm/x25519", "warning", "src/kem.ts", 8],
      ["classical-asset:crypto/algorithm/ed25519", "note", "src/sign.ts", 7],
    ]);
    for (const r of run.results) expect(run.tool.driver.rules[r.ruleIndex]!.id).toBe(r.ruleId);
  });
});

describe("the partial language stubs, weak algorithms and the walk's limits", () => {
  it("Python, Go and Java: common standard-library calls only, and the report says each is partial", () => {
    const repo = tempRepo({
      "py/tokens.py": "import hashlib, secrets\nfrom cryptography.hazmat.primitives.asymmetric import ec, rsa\nk = ec.generate_private_key(ec.SECP256R1())\nr = rsa.generate_private_key(public_exponent=65537, key_size=3072)\nt = hashlib.sha256(b'x').hexdigest() + secrets.token_hex(16)\n",
      "go/sign.go": "package sign\nimport (\n\t\"crypto/ed25519\"\n\t\"crypto/rand\"\n)\nfunc K() { ed25519.GenerateKey(rand.Reader) }\n",
      "java/Seal.java": "class Seal { Object c() throws Exception { java.security.KeyPairGenerator.getInstance(\"RSA\"); return javax.crypto.Cipher.getInstance(\"AES/GCM/NoPadding\"); } }\n",
    });
    const a = analyse(repo, { asOf: DAY });
    expect(a.report.languages).toEqual([{ language: "python", files: 1, support: "partial" }, { language: "go", files: 1, support: "partial" }, { language: "java", files: 1, support: "partial" }]);
    expect(Object.fromEntries([...a.scan.occurrences].map(([ref, o]) => [ref.replace("crypto/algorithm/", ""), o.map((x) => x.location)]))).toEqual({
      "sha-256": ["py/tokens.py"], "aes-256-gcm": ["java/Seal.java"], ed25519: ["go/sign.go"], "ecdsa-p256": ["py/tokens.py"], rsa: ["java/Seal.java", "py/tokens.py"], csprng: ["go/sign.go", "py/tokens.py"],
    });
    expect(formatReport(a.report)).toContain("python 1 file(s) (partial: regex stub)");
  });

  it("MD5 and SHA-1 are below the minimum (high, 10 points each); a legacy-allowed one is low (2 points)", () => {
    const repo = tempRepo({ "src/legacy.ts": "import { createHash } from \"node:crypto\";\nexport const a = (b: string) => createHash(\"md5\").update(b).digest(\"hex\");\nexport const c = (b: string) => createHash(\"sha1\").update(b).digest(\"hex\");\n" });
    const a = analyse(repo, { asOf: DAY });
    expect(a.report.findings.map((f) => [f.id, f.severity])).toEqual([["below-minimum:crypto/algorithm/md5", "high"], ["below-minimum:crypto/algorithm/sha-1", "high"]]);
    expect(a.report.score).toMatchObject({ score: 80, base: 100 });
    expect(formatReport(a.report)).toContain("not-affected MD5 (1 file(s)), below the policy's minimum");
    writeFileSync(join(repo, ".pq-scan.json"), JSON.stringify({ legacyAllowed: { "crypto/algorithm/sha-1": "the partner's format fixes it" } }));
    const b = analyse(repo, { asOf: DAY });
    expect(b.report.findings.map((f) => [f.id, f.severity, f.proposal.action])).toEqual([["below-minimum:crypto/algorithm/md5", "high", "migrate-algorithm"], ["below-minimum:crypto/algorithm/sha-1", "low", "confine-use"]]);
    expect(b.report.score.score).toBe(88);
  });

  it("skips dependencies, builds, type declarations, generated files and symbolic links; counts files over 1 MB", () => {
    const repo = tempRepo({
      "src/a.ts": "export const x = crypto.getRandomValues(new Uint8Array(32));\n",
      "node_modules/lib/index.js": "require('crypto').createHash(\"md5\");\n",
      "dist/a.js": "createHash(\"md5\")\n",
      "src/types.d.ts": "declare const k: \"ECDSA\";\n",
      "src/pages.gen.ts": "createHash(\"md5\")\n",
      "src/big.js": `// ${"x".repeat(1_100_000)}\ncreateHash("md5")\n`,
    });
    const outside = tempRepo({ "evil.ts": "createHash(\"md5\")\n" });
    symlinkSync(outside, join(repo, "src/linked"));
    const r = scanRepository(repo);
    expect([...r.occurrences.keys()]).toEqual(["crypto/algorithm/csprng"]);
    expect(r.skippedLarge).toBe(1);
  });

  it("a configuration that is not exactly right is refused, saying what is wrong", () => {
    const why = (raw: unknown) => { try { parseConfig(raw); return "accepted"; } catch (e) { expect(e).toBeInstanceOf(ConfigError); return (e as Error).message; } };
    expect(why({ root: ["src"] })).toBe(".pq-scan.json: unknown key \"root\"");
    expect(why({ roots: ["../other"] })).toBe("roots: ../other is not inside the repository");
    expect(why({ roots: ["/etc"] })).toBe("roots: /etc is not inside the repository");
    expect(why({ patterns: { "crypto/algorithm/nope": ["x"] } })).toBe("patterns: crypto/algorithm/nope is not an asset the scanner knows");
    expect(why({ patterns: { "crypto/algorithm/csprng": ["("] } })).toMatch(/is not a regular expression/);
    expect(why({ owners: { "crypto/algorithm/rsa": "nobody" } })).toMatch(/owners.crypto\/algorithm\/rsa is not one of self, platform, partner, chain/);
    expect(why({ hybridWith: { "crypto/algorithm/ed25519": "crypto/algorithm/ml-dsa-99" } })).toMatch(/is not an asset the scanner knows/);
    expect(why({ composites: { "crypto/algorithm/x-wing": { files: ["^a\\.ts$"], parts: ["crypto/algorithm/nope"] } } })).toMatch(/is not another asset the scanner knows/);
    expect(why({ composites: { "crypto/algorithm/x-wing": { files: ["^a\\.ts$"], parts: ["crypto/algorithm/x-wing"] } } })).toMatch(/is not another asset the scanner knows/);
    expect(why({ composites: { "crypto/algorithm/x-wing": { files: ["("], parts: ["crypto/algorithm/x25519"] } } })).toMatch(/is not a regular expression/);
    expect(why({ composites: { "crypto/algorithm/x-wing": { parts: ["crypto/algorithm/x25519"], also: 1 } } })).toMatch(/unknown key "also"/);
    expect(why([])).toBe(".pq-scan.json is not a JSON object");
    expect(why({ $comment: "x", roots: ["src"] })).toBe("accepted");
  });

  it("a hybrid a file builds from its parts (composites) counts there as the hybrid, and only there", () => {
    const repo = tempRepo({
      "src/xwing.ts": 'import { x25519 } from "@noble/curves/ed25519.js";\nimport { ml_kem768 } from "@noble/post-quantum/ml-kem.js";\nexport const k = (s: Uint8Array) => [ml_kem768.keygen(s), x25519.getPublicKey(s)];\n',
      "src/dh.ts": 'import { x25519 } from "@noble/curves/ed25519.js";\nexport const s = (a: Uint8Array, b: Uint8Array) => x25519.getSharedSecret(a, b);\n',
    });
    const config = parseConfig({ composites: { "crypto/algorithm/x-wing": { files: ["^src/xwing\\.ts$"], parts: ["crypto/algorithm/x25519", "crypto/algorithm/ml-kem-768"] } } });
    const r = scanRepository(repo, config);
    expect(r.occurrences.get("crypto/algorithm/x-wing")?.map((o) => `${o.location}:${o.line}`)).toEqual(["src/xwing.ts:2"]);
    // X25519 elsewhere is still X25519, classical; ML-KEM-768 is not reported apart from the X-Wing that holds it.
    expect(r.occurrences.get("crypto/algorithm/x25519")?.map((o) => o.location)).toEqual(["src/dh.ts"]);
    expect(r.occurrences.get("crypto/algorithm/ml-kem-768")).toBeUndefined();
    const plain = scanRepository(repo);
    expect(plain.occurrences.get("crypto/algorithm/x25519")?.map((o) => o.location)).toEqual(["src/dh.ts", "src/xwing.ts"]);
  });

  it("every catalogue asset has a unique ref, a quantum note, and a JavaScript or path detector", () => {
    expect(new Set(CATALOGUE.map((c) => c.ref)).size).toBe(CATALOGUE.length);
    for (const c of CATALOGUE) expect({ ref: c.ref, ok: c.quantum.length > 20 && !!(c.detect.js || c.detect.path) && !!(c.algorithm || c.protocol) }).toEqual({ ref: c.ref, ok: true });
  });
});
