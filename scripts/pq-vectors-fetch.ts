// npm run pq:vectors: the official post-quantum test vectors Purser's tests hold @noble/post-quantum to
// (docs/security/pq-assurance.md). Fetches NIST's ACVP vectors for FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA) and C2SP
// Wycheproof's ML-DSA vectors at pinned commits, checks each file against the SHA-256 the provenance records, selects a
// reproducible subset (the rules below: every parameter set, every test type, every invalid-signature kind) and writes
// it to test/fixtures/pq-vectors/, with provenance.json naming the source URL, commit and SHA-256 of every file.
// The selection is a pure function of the source bytes: running it again gives the same files, byte for byte.
//
//   npm run pq:vectors                            fetch at the pinned commits, select, write
//   npm run pq:vectors -- --check                 exit 1 when the committed fixtures are not what this selects now
//   npm run pq:vectors -- --all                   also run noble over EVERY case of the full source files (slow:
//                                                 SLH-DSA "s" signing takes seconds a case) and print the counts
//   npm run pq:vectors -- --cache <dir>           keep the downloads in <dir> and reuse them (checked by SHA-256)
//   npm run pq:vectors -- --acvp-commit <sha> --wycheproof-commit <sha>   move to newer commits (provenance follows)
//
// The downloads are data: parsed as JSON, never run; each case is checked by scripts/pq-vectors.ts.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runCase, type VectorKind } from "./pq-vectors.js";

const root = resolve(import.meta.dirname, "..");
export const FIXTURE_DIR = "test/fixtures/pq-vectors";
export const PROVENANCE = `${FIXTURE_DIR}/provenance.json`;

/** The pinned commits (4 Dec 2026: each repository's default branch that day). */
export const ACVP_COMMIT = "c719d09ba78c58c8a2083f0967c23fafb2e088bc";
export const WYCHEPROOF_COMMIT = "c0cfeee0654850a5f407628a00381e6e685227cd";

type Json = Record<string, unknown>;
interface Group extends Json { tests: Test[] }
interface Test extends Json { tcId: number }
interface SourceFile { testGroups: Group[]; [k: string]: unknown }

interface Source {
  id: string;
  repository: "usnistgov/ACVP-Server" | "C2SP/wycheproof";
  path: string;
  kind: VectorKind;
  parameterSet?: string;
  /** In words, for provenance.json and the fixture. */
  selection: string;
  /** Picks the cases from one group (the selection rule; deterministic). */
  pick: (g: Group, state: Map<string, unknown>) => Test[];
  /** Fields dropped from each case (what the check does not read). */
  drop?: string[];
}

const msgLen = (t: Test) => String(t.message ?? t.mu ?? t.msg ?? "").length;
const bySmall = (a: Test, b: Test) => msgLen(a) - msgLen(b) || a.tcId - b.tcId;
const first = (n: number) => (g: Group) => [...g.tests].sort((a, b) => a.tcId - b.tcId).slice(0, n);
const smallest = (n: number) => (g: Group) => [...g.tests].sort(bySmall).slice(0, n);
/** One case per distinct value of `key` (the smallest message for each). */
const onePer = (key: (t: Test) => string) => (g: Group) => {
  const seen = new Map<string, Test>();
  for (const t of [...g.tests].sort(bySmall)) if (!seen.has(key(t))) seen.set(key(t), t);
  return [...seen.values()];
};
/** For a prehash group: up to `n` hashes, those not yet taken in this file first, the smallest message for each. */
const prehashSpread = (n: number) => (g: Group, state: Map<string, unknown>) => {
  const taken = (state.get("hashes") as Set<string> | undefined) ?? new Set<string>();
  state.set("hashes", taken);
  const per = onePer((t) => String(t.hashAlg))(g);
  per.sort((a, b) => Number(taken.has(String(a.hashAlg))) - Number(taken.has(String(b.hashAlg))) || String(a.hashAlg).localeCompare(String(b.hashAlg)));
  const out = per.slice(0, n);
  for (const t of out) taken.add(String(t.hashAlg));
  return out;
};
/** Wycheproof: every case that is not valid, and for valid ones the first case of each distinct set of flags. */
const invalidAllValidPerFlags = (g: Group, state: Map<string, unknown>) => {
  const flagsSeen = (state.get("flags") as Set<string> | undefined) ?? new Set<string>();
  state.set("flags", flagsSeen);
  return g.tests.filter((t) => {
    if (t.result !== "valid") return true;
    const f = [...((t.flags as string[] | undefined) ?? [])].sort().join(",");
    if (flagsSeen.has(f)) return false;
    flagsSeen.add(f);
    return true;
  });
};

const ACVP_DIR = "gen-val/json-files";
const SLH_USED = "SLH-DSA-SHA2-192s";

export const SOURCES: Source[] = [
  { id: "acvp-ml-dsa-keygen", repository: "usnistgov/ACVP-Server", path: `${ACVP_DIR}/ML-DSA-keyGen-FIPS204/internalProjection.json`, kind: "acvp-ml-dsa-keygen",
    selection: "every group (ML-DSA-44, -65, -87): the first 3 cases by tcId", pick: first(3) },
  { id: "acvp-ml-dsa-siggen", repository: "usnistgov/ACVP-Server", path: `${ACVP_DIR}/ML-DSA-sigGen-FIPS204/internalProjection.json`, kind: "acvp-ml-dsa-siggen",
    selection: "every group (3 parameter sets x deterministic/hedged x external pure / external HashML-DSA / internal / internal external-mu): the case with the shortest message; HashML-DSA groups: one case for each of 2 hashes, hashes not yet taken first (each of the 12 ACVP hashes appears)",
    pick: (g, s) => (g.preHash === "preHash" ? prehashSpread(2)(g, s) : smallest(1)(g)) },
  { id: "acvp-ml-dsa-sigver", repository: "usnistgov/ACVP-Server", path: `${ACVP_DIR}/ML-DSA-sigVer-FIPS204/internalProjection.json`, kind: "acvp-ml-dsa-sigver",
    selection: "every group (3 parameter sets x external pure / external HashML-DSA / internal / internal external-mu): one case of each kind (ACVP reason: valid; modified message; modified signature z, hint, commitment), the shortest message for each",
    pick: onePer((t) => String(t.reason)), drop: ["sk", "additionalRandomness"] },
  { id: "acvp-ml-kem-keygen", repository: "usnistgov/ACVP-Server", path: `${ACVP_DIR}/ML-KEM-keyGen-FIPS203/internalProjection.json`, kind: "acvp-ml-kem-keygen",
    selection: "every group (ML-KEM-512, -768, -1024): the first 3 cases by tcId", pick: first(3) },
  { id: "acvp-ml-kem-encapdecap", repository: "usnistgov/ACVP-Server", path: `${ACVP_DIR}/ML-KEM-encapDecap-FIPS203/internalProjection.json`, kind: "acvp-ml-kem-encapdecap",
    selection: "every group (3 parameter sets x encapsulation, decapsulation and both key checks): encapsulation the first 3 cases by tcId; the others one case for each ACVP reason (valid, modified ciphertext, modified H, noisy linear system, ...)",
    pick: (g) => (g.function === "encapsulation" ? first(3)(g) : onePer((t) => String(t.reason))(g)) },
  { id: "acvp-slh-dsa-keygen", repository: "usnistgov/ACVP-Server", path: `${ACVP_DIR}/SLH-DSA-keyGen-FIPS205/internalProjection.json`, kind: "acvp-slh-dsa-keygen",
    selection: `every group (all 12 FIPS 205 parameter sets): the first case by tcId; ${SLH_USED}: the first 3`, pick: (g) => first(g.parameterSet === SLH_USED ? 3 : 1)(g) },
  { id: "acvp-slh-dsa-siggen", repository: "usnistgov/ACVP-Server", path: `${ACVP_DIR}/SLH-DSA-sigGen-FIPS205/internalProjection.json`, kind: "acvp-slh-dsa-siggen",
    selection: `${SLH_USED} only (the parameter set Purser signs with; signing an "s" set costs seconds): the deterministic external pure group and the hedged internal group, the shortest message of each`,
    pick: (g) => (g.parameterSet === SLH_USED && ((g.deterministic === true && g.signatureInterface === "external" && g.preHash === "pure") || (g.deterministic === false && g.signatureInterface === "internal")) ? smallest(1)(g) : []) },
  { id: "acvp-slh-dsa-sigver", repository: "usnistgov/ACVP-Server", path: `${ACVP_DIR}/SLH-DSA-sigVer-FIPS205/internalProjection.json`, kind: "acvp-slh-dsa-sigver",
    selection: `${SLH_USED}: every group (external pure / external HashSLH-DSA / internal), one case of each kind (ACVP reason: valid; modified message; modified signature R, SIGFORS, SIGHT; signature too small, too large), the shortest message for each; every other parameter set: one valid case (external pure, shortest message)`,
    pick: (g) => (g.parameterSet === SLH_USED ? onePer((t) => String(t.reason))(g) : g.signatureInterface === "external" && g.preHash === "pure" ? smallest(1)({ ...g, tests: g.tests.filter((t) => t.testPassed === true) }) : []),
    drop: ["sk", "additionalRandomness"] },
  ...(["44", "65", "87"] as const).flatMap((l): Source[] => [
    { id: `wycheproof-mldsa-${l}-verify`, repository: "C2SP/wycheproof", path: `testvectors_v1/mldsa_${l}_verify_test.json`, kind: "wycheproof-ml-dsa-verify", parameterSet: `ML-DSA-${l}`,
      selection: "every invalid case; of the valid ones, the first case with each distinct set of flags", pick: invalidAllValidPerFlags },
    { id: `wycheproof-mldsa-${l}-sign-seed`, repository: "C2SP/wycheproof", path: `testvectors_v1/mldsa_${l}_sign_seed_test.json`, kind: "wycheproof-ml-dsa-sign", parameterSet: `ML-DSA-${l}`,
      selection: "every invalid case; of the valid ones, the first case with each distinct set of flags", pick: invalidAllValidPerFlags },
    { id: `wycheproof-mldsa-${l}-sign-noseed`, repository: "C2SP/wycheproof", path: `testvectors_v1/mldsa_${l}_sign_noseed_test.json`, kind: "wycheproof-ml-dsa-sign", parameterSet: `ML-DSA-${l}`,
      selection: "every invalid case; of the valid ones, the first case with each distinct set of flags", pick: invalidAllValidPerFlags },
  ]),
];

const commitOf = (s: Source, c: { acvp: string; wycheproof: string }) => (s.repository === "usnistgov/ACVP-Server" ? c.acvp : c.wycheproof);
export const rawUrl = (s: Source, commit: string) => `https://raw.githubusercontent.com/${s.repository}/${commit}/${s.path}`;
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** The fixture for one source: the selected groups, each with only its selected cases, in the source's own fields. */
export function select(s: Source, file: SourceFile, url: string): { fixture: Json; inSource: number; selected: number } {
  const state = new Map<string, unknown>();
  let inSource = 0, selected = 0;
  const testGroups: Group[] = [];
  for (const g of file.testGroups) {
    inSource += g.tests.length;
    const picked = s.pick(g, state).sort((a, b) => a.tcId - b.tcId);
    if (picked.length === 0) continue;
    selected += picked.length;
    const head = Object.fromEntries(Object.entries(g).filter(([k]) => k !== "tests"));
    testGroups.push({ ...head, tests: picked.map((t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== "deferred" && !(s.drop ?? []).includes(k))) as Test) });
  }
  const header = Object.fromEntries(Object.entries(file).filter(([k]) => ["algorithm", "mode", "revision", "schema", "notes"].includes(k)));
  return { fixture: { source: url, kind: s.kind, ...(s.parameterSet ? { parameterSet: s.parameterSet } : {}), selection: s.selection, ...header, testGroups }, inSource, selected };
}

/** JSON with one case per line: small diffs, and each case greppable against its source by tcId. */
export function format(fixture: Json): string {
  const { testGroups, ...head } = fixture as { testGroups: Group[] };
  const groups = testGroups.map((g) => {
    const { tests, ...gh } = g;
    return `${JSON.stringify(gh).slice(0, -1)},"tests":[\n${tests.map((t) => JSON.stringify(t)).join(",\n")}]}`;
  });
  return `${JSON.stringify(head).slice(0, -1)},"testGroups":[\n${groups.join(",\n")}]}\n`;
}

interface Provenance { sources: { id: string; sha256: string; commit: string }[] }

async function download(s: Source, commit: string, cache: string | null, expected: string | undefined): Promise<Uint8Array> {
  const cached = cache ? join(cache, `${s.id}@${commit.slice(0, 12)}.json`) : null;
  let bytes: Uint8Array | null = cached && existsSync(cached) ? new Uint8Array(readFileSync(cached)) : null;
  if (!bytes) {
    const r = await fetch(rawUrl(s, commit));
    if (!r.ok) throw new Error(`${rawUrl(s, commit)}: HTTP ${r.status}`);
    bytes = new Uint8Array(await r.arrayBuffer());
    if (cached) writeFileSync(cached, bytes);
  }
  if (expected && sha256(bytes) !== expected) throw new Error(`${s.id}: SHA-256 ${sha256(bytes)} is not the ${expected} provenance.json records for commit ${commit}`);
  return bytes;
}

async function main(argv: string[]): Promise<number> {
  const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const check = argv.includes("--check"), all = argv.includes("--all");
  const commits = { acvp: arg("--acvp-commit") ?? ACVP_COMMIT, wycheproof: arg("--wycheproof-commit") ?? WYCHEPROOF_COMMIT };
  const cache = arg("--cache") ?? null;
  if (cache) mkdirSync(cache, { recursive: true });
  const provPath = join(root, PROVENANCE);
  const prior = existsSync(provPath) ? (JSON.parse(readFileSync(provPath, "utf8")) as Provenance) : null;
  const outDir = join(root, FIXTURE_DIR);
  mkdirSync(outDir, { recursive: true });
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { devDependencies?: Record<string, string>; dependencies?: Record<string, string> };
  const rows: Json[] = [];
  let stale = 0, failed = 0;
  for (const s of SOURCES) {
    const commit = commitOf(s, commits);
    const known = prior?.sources.find((p) => p.id === s.id && p.commit === commit)?.sha256;
    const bytes = await download(s, commit, cache, known);
    const file = JSON.parse(Buffer.from(bytes).toString("utf8")) as SourceFile;
    const url = rawUrl(s, commit);
    const { fixture, inSource, selected } = select(s, file, url);
    const text = format(fixture);
    const out = join(outDir, `${s.id}.json`);
    if (check) {
      if (!existsSync(out) || readFileSync(out, "utf8") !== text) { console.error(`stale: ${FIXTURE_DIR}/${s.id}.json`); stale++; }
    } else writeFileSync(out, text);
    rows.push({ id: s.id, repository: `https://github.com/${s.repository}`, commit, path: s.path, url, sha256: sha256(bytes), bytes: bytes.length, cases_in_source: inSource, cases_selected: selected, fixture: `${FIXTURE_DIR}/${s.id}.json`, fixture_sha256: sha256(Buffer.from(text)), selection: s.selection });
    console.log(`${s.id}: ${selected} of ${inSource} cases (${(text.length / 1024).toFixed(0)} KiB)`);
    if (all) {
      let pass = 0, n = 0, policy = 0;
      for (const g of file.testGroups) for (const t of g.tests) {
        n++;
        let o;
        try { o = runCase(s.kind, s.parameterSet, g as never, t as never); } catch (e) { o = { pass: false, why: (e as Error).message }; }
        if (o.pass) pass++; else { failed++; console.error(`  FAIL ${s.id} tcId ${t.tcId}: ${o.why}`); }
        if ("policy" in o && o.policy) policy++;
      }
      console.log(`  all cases: ${pass}/${n} pass${policy ? ` (${policy} of them noble's refusal of a prehash weaker than the parameter set)` : ""}`);
    }
  }
  const provenance = {
    about: "Official post-quantum test vectors selected for Purser's tests (docs/security/pq-assurance.md). Regenerate with npm run pq:vectors; check with npm run pq:vectors -- --check.",
    generated_by: "scripts/pq-vectors-fetch.ts",
    library: { name: "@noble/post-quantum", version: pkg.dependencies?.["@noble/post-quantum"] ?? pkg.devDependencies?.["@noble/post-quantum"] ?? "unknown" },
    sources: rows,
    totals: { cases_in_sources: rows.reduce((a, r) => a + (r.cases_in_source as number), 0), cases_selected: rows.reduce((a, r) => a + (r.cases_selected as number), 0) },
  };
  const provText = `${JSON.stringify(provenance, null, 2)}\n`;
  if (check) {
    if (!existsSync(provPath) || readFileSync(provPath, "utf8") !== provText) { console.error(`stale: ${PROVENANCE}`); stale++; }
  } else writeFileSync(provPath, provText);
  if (stale) console.error(`${stale} file(s) differ from what npm run pq:vectors selects now`);
  return stale || failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main(process.argv.slice(2)));
