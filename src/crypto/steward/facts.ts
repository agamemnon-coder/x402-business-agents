// The Crypto Steward's facts: what the repository (and files a person hands it) say about Purser's cryptography, read
// without a secret and without the network. Each reader parses its file with zod first (the files are data) and keeps
// only what a finding needs: algorithms, key ids, dates, hosts, versions. A public key's bytes are never kept, and a
// private key is never read: the steward has no path to one.
//
// Sources, all read-only:
// - the CBOM, docs/security/cbom.cdx.json (npm run cbom);
// - the TLS measurements, docs/evidence/**/pq-tls*.jsonl (npm run pq-tls-check -- --json) and the partner check's
//   record, docs/evidence/**/pq-tls-partners*.json (npm run pq-tls-partners);
// - key metadata: the transparency entries' signer (docs/transparency/entries/), and when given, a checkpoint chain
//   file (PURSER_CHECKPOINT_FILE), a saved GET /v1/audit/checkpoint-keys answer, and the ledger's agent identity keys
//   (their ids, status and dates, read by the CLI);
// - the library versions in package-lock.json and package.json, and advisories from an OSV-Scanner JSON output when
//   given, and the OpenVEX statements in docs/security/vex/ (no OSV database is in the repository: without the
//   scanner's output, advisories are unknown, and said so);
// - the post-quantum families the code knows and the crypto-agility switch leaves off, each with why (4 Dec 2026:
//   FN-DSA, HQC), handed in by the CLI (src/crypto/familyStatus.ts reads the switch; the steward imports no crypto code).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import { LIBRARY_RULES, RELEASE_KEY, ROTATION_RULES, type KeyKind } from "./policy.js";

export interface CbomAsset {
  ref: string;
  name: string;
  assetType: "algorithm" | "protocol";
  primitive: string | null;
  /** Classical security in bits, as the CBOM states it (null: none stated). */
  classicalBits: number | null;
  /** NIST post-quantum category (0: none). */
  quantumCategory: number;
  /** For a protocol: the key-exchange groups its cipher suites name (e.g. X25519MLKEM768). */
  kexGroups: string[];
  /** How many files use it. */
  occurrences: number;
  /**
   * For an algorithm the CBOM marks experimental (purser:status): why, the kill-switch entry that keeps it off, and
   * whether the committed list has it on (as the CBOM records it; an override can only narrow that further).
   */
  experimental?: { why: string; killSwitch: string; enabled: boolean };
  /**
   * For an algorithm the CBOM marks pre-standard (purser:status "pre-standard: ..."; 4 Dec 2026: Falcon round 3, HQC
   * v5.1): why, every kill-switch entry that uses it, and whether any of them is on (as the CBOM records it).
   */
  preStandard?: { why: string; killSwitches: string[]; enabled: boolean };
}

export interface KeyFact {
  kind: KeyKind;
  /** A short id (at most 16 hex characters): never the key itself. */
  keyId: string;
  algorithm: string;
  /** When the key was first seen in its source (ISO). */
  firstSeen: string;
  retired: boolean;
  source: string;
}

export interface TlsFact {
  host: string;
  at: string;
  result: "pq-hybrid" | "classical" | "unmeasured";
  source: string;
  /** The chain's CA keys as npm run pq-tls-check recorded them (since 4 Dec), when it did. */
  ca?: { result: "ok" | "p256-ca" | "unmeasured"; keys: string[] };
  /** How the server is authenticated (leaf key, the CA's signature on the leaf), when recorded (since 4 Dec). */
  auth?: { result: "classical" | "post-quantum" | "mtc" | "unmeasured"; leafKey: string; leafSignature: string };
}

/** A post-quantum family's scheme on the crypto-agility switch: on or off, and why it is off. */
export interface FamilyFact {
  /** kind:id as the switch names it. */
  scheme: string;
  family: string;
  enabled: boolean;
  /** Why the code cannot run it (no trustworthy implementation), when that is why it is off. */
  unavailable: string | null;
  /** Set when it is implemented before its standard (Falcon round 3, HQC v5.1): what it is instead. */
  preStandard?: string;
}

export interface LibraryFact {
  name: string;
  /** Every installed version (a nested copy too). */
  versions: string[];
  /** The range package.json asks for, when it is a direct dependency. */
  wanted: string | null;
  /** Advisory ids per version; null when no advisory data was available (unknown, not none). */
  advisories: string[] | null;
}

/** A key of the rotation engine (src/crypto/rotation/), as its inventory lists it: never a key, only its id and dates. */
export interface RotationKeyFact { keyClass: "approver-pq-leg" | "notary" | "checkpoint" | "byok-data-key"; keyId: string; algorithm: string; createdAt: string; status: "PENDING" | "ACTIVE" | "OVERLAP" | "SUSPENDED" | "REVOKED" | "DESTROYED"; overlapUntil: string | null }

/** What the v3 readiness rules read (absent: those rules are not run, as for a hand-made set of facts). */
export interface TransitionFacts {
  /** The release's post-quantum public key file: present, and in its one-line format. */
  releaseKey: { path: string; present: boolean; wellFormed: boolean };
  /** The rotation engine's keys, when an inventory was given (--ledger); null: not measured. */
  rotation: { source: string; keys: RotationKeyFact[] } | null;
}

export interface StewardFacts {
  cbom: { source: string; assets: CbomAsset[] };
  keys: KeyFact[];
  /** Which key kinds a source was read for (a kind with no source: its ages are not measured). */
  keySources: Partial<Record<KeyKind, string[]>>;
  tls: TlsFact[];
  libraries: LibraryFact[];
  /** Where the advisories came from; null: none available offline. */
  advisorySource: string | null;
  /** v3: the release key and the rotation inventory (gatherFacts reads them). */
  transition?: TransitionFacts;
  /** The families beside ML-DSA, ML-KEM and SLH-DSA, as the switch lists them (absent: not read). */
  families?: FamilyFact[];
}

const rel = (root: string, p: string) => relative(root, p).split("\\").join("/") || p;
/** A key id at most 16 hex characters long, as keyIdOf (src/audit/checkpoint.ts) makes one. */
const shortId = (id: string) => id.toLowerCase().replace(/[^0-9a-f]/g, "").slice(0, 16) || "unknown";

// --- The CBOM --------------------------------------------------------------------------------------------------------

const CbomComponent = z.object({
  "bom-ref": z.string(),
  name: z.string(),
  cryptoProperties: z.object({
    assetType: z.enum(["algorithm", "protocol"]),
    algorithmProperties: z.object({
      primitive: z.string(),
      classicalSecurityLevel: z.number().int().nonnegative().optional(),
      nistQuantumSecurityLevel: z.number().int().min(0).max(6),
    }).optional(),
    protocolProperties: z.object({ cipherSuites: z.array(z.object({ identifiers: z.array(z.string()) })).optional() }).optional(),
  }),
  evidence: z.object({ occurrences: z.array(z.object({ location: z.string() })) }).optional(),
  properties: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
});
const Cbom = z.object({ bomFormat: z.literal("CycloneDX"), components: z.array(CbomComponent) });

/** TLS group code points the CBOM may name (IANA TLS Supported Groups); another is kept as its code point. */
const GROUPS: Record<string, string> = { "0x11EC": "X25519MLKEM768" };

/**
 * An experimental asset's status from its CBOM properties (purser:status "experimental: ...", purser:kill-switch
 * "kind:id (listed: on | not listed: off; ...)", which npm run cbom writes from src/config/cryptoAgility.ts and its
 * --check holds to it). Nothing when the asset is not experimental. A kill-switch line that does not say "not listed:
 * off" counts as on: the steward warns rather than assume.
 */
function experimentalOf(props: readonly { name: string; value: string }[]): Pick<CbomAsset, "experimental"> {
  const status = props.find((p) => p.name === "purser:status")?.value;
  if (!status?.startsWith("experimental: ")) return {};
  const line = props.find((p) => p.name === "purser:kill-switch")?.value ?? "";
  const entry = /^([a-z-]+:\S+)/.exec(line)?.[1];
  return { experimental: { why: status.slice("experimental: ".length), killSwitch: entry ?? "(none named)", enabled: !/\(not listed: off;/.test(line) } };
}

/**
 * A pre-standard asset's status from its CBOM properties (purser:status "pre-standard: ...", one purser:kill-switch per
 * entry that uses it). On when any entry does not say "not listed: off": the steward warns rather than assume.
 */
function preStandardOf(props: readonly { name: string; value: string }[]): Pick<CbomAsset, "preStandard"> {
  const status = props.find((p) => p.name === "purser:status")?.value;
  if (!status?.startsWith("pre-standard: ")) return {};
  const lines = props.filter((p) => p.name === "purser:kill-switch").map((p) => p.value);
  const killSwitches = lines.map((l) => /^([a-z-]+:\S+)/.exec(l)?.[1] ?? "(none named)");
  return { preStandard: { why: status.slice("pre-standard: ".length), killSwitches: killSwitches.length ? killSwitches : ["(none named)"], enabled: !lines.length || lines.some((l) => !/\(not listed: off;/.test(l)) } };
}

export function readCbom(path: string, root = process.cwd()): StewardFacts["cbom"] {
  const bom = Cbom.parse(JSON.parse(readFileSync(path, "utf8")));
  const assets = bom.components.map((c): CbomAsset => {
    const alg = c.cryptoProperties.algorithmProperties;
    const ids = c.cryptoProperties.protocolProperties?.cipherSuites?.flatMap((s) => s.identifiers) ?? [];
    const kexGroups = [...new Set(ids.map((i) => /^group (0x[0-9A-Fa-f]{4})$/.exec(i)?.[1]?.toUpperCase().replace("0X", "0x")).filter((g): g is string => !!g).map((g) => GROUPS[g] ?? g))];
    return {
      ref: c["bom-ref"], name: c.name, assetType: c.cryptoProperties.assetType, primitive: alg?.primitive ?? null,
      classicalBits: alg?.classicalSecurityLevel ?? null, quantumCategory: alg?.nistQuantumSecurityLevel ?? 0, kexGroups,
      occurrences: c.evidence?.occurrences.length ?? 0,
      ...experimentalOf(c.properties ?? []),
      ...preStandardOf(c.properties ?? []),
    };
  });
  return { source: rel(root, path), assets };
}

// --- TLS measurements ------------------------------------------------------------------------------------------------

const TlsCa = z.object({ result: z.enum(["ok", "p256-ca", "unmeasured"]), keys: z.array(z.string().max(300)).max(16) });
const TlsAuth = z.object({ result: z.enum(["classical", "post-quantum", "mtc", "unmeasured"]), leafKey: z.string().max(80), leafSignature: z.string().max(120) });
const TlsLine = z.object({ at: z.iso.datetime(), host: z.string().regex(/^[a-z0-9.-]+$/), result: z.enum(["pq-hybrid", "classical", "unmeasured"]), ca: TlsCa.optional(), auth: TlsAuth.optional() });
const TlsPartnerRecord = z.object({
  at: z.iso.datetime(),
  results: z.array(z.object({ host: z.string().regex(/^[a-z0-9.-]+$/), result: z.enum(["pq-hybrid", "classical", "unmeasured"]) })),
});

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Every recorded pq-tls-check line under docs/evidence (a line that does not parse is skipped). */
export function readTlsEvidence(root: string): TlsFact[] {
  const out: TlsFact[] = [];
  for (const f of walk(join(root, "docs/evidence")).filter((p) => /pq-tls[^/\\]*\.jsonl$/.test(p))) {
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let raw: unknown;
      try { raw = JSON.parse(line); } catch { continue; }
      const p = TlsLine.safeParse(raw);
      if (p.success) {
        out.push({
          host: p.data.host, at: p.data.at, result: p.data.result, source: rel(root, f),
          ...(p.data.ca ? { ca: { result: p.data.ca.result, keys: p.data.ca.keys } } : {}),
          ...(p.data.auth ? { auth: { result: p.data.auth.result, leafKey: p.data.auth.leafKey, leafSignature: p.data.auth.leafSignature } } : {}),
        });
      }
    }
  }
  // The partner check's record (npm run pq-tls-partners): one file, its time at the top and one result per host.
  for (const f of walk(join(root, "docs/evidence")).filter((p) => /pq-tls-partners[^/\\]*\.json$/.test(p))) {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(f, "utf8")); } catch { continue; }
    const p = TlsPartnerRecord.safeParse(raw);
    if (!p.success) continue;
    for (const r of p.data.results) out.push({ host: r.host, at: p.data.at, result: r.result, source: rel(root, f) });
  }
  return out;
}

// --- Key metadata ----------------------------------------------------------------------------------------------------

const TransparencyEntry = z.object({
  published_at: z.iso.datetime(),
  signer: z.object({ key_id: z.string(), algorithm: z.string() }),
  // The post-quantum co-signature beside the Rekor entry (src/transparency/pqCosign.ts), when the entry has one.
  pq_cosignature: z.object({ alg: z.literal("slh-dsa-sha2-192s") }).loose().optional(),
  // The hybrid co-signature (src/transparency/hybridCosign.ts): Ed25519 + ML-DSA-87 (or -65), when the entry has one.
  hybrid_cosignature: z.object({ sig_scheme: z.enum(["ed25519+ml-dsa-87", "ed25519+ml-dsa-65"]) }).loose().optional(),
});

/** The transparency key: its id, algorithm and the first entry it signed (docs/transparency/entries/). */
export function readTransparencyKeys(root: string): { keys: KeyFact[]; sources: string[] } {
  const dir = join(root, "docs/transparency/entries");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => join(dir, f)) : [];
  const first = new Map<string, KeyFact>();
  for (const f of files) {
    const p = TransparencyEntry.safeParse(JSON.parse(readFileSync(f, "utf8")));
    if (!p.success) continue;
    const id = shortId(p.data.signer.key_id);
    const seen = first.get(id);
    const cosigned = [
      ...(p.data.pq_cosignature ? ["SLH-DSA-SHA2-192s co-signature"] : []),
      ...(p.data.hybrid_cosignature ? [`Ed25519 + ML-DSA-${p.data.hybrid_cosignature.sig_scheme.slice(-2)} co-signature`] : []),
    ];
    const algorithm = [p.data.signer.algorithm, ...cosigned].join(" + ");
    // The key counts as co-signed only when its first entry is: an earlier entry without one stays classical.
    if (!seen || p.data.published_at < seen.firstSeen) first.set(id, { kind: "transparency", keyId: id, algorithm, firstSeen: p.data.published_at, retired: false, source: rel(root, f) });
  }
  return { keys: [...first.values()], sources: files.map((f) => rel(root, f)) };
}

const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "not a date");
/** A checkpoint key's algorithm as a finding names it (src/audit/pq.ts: hybrid checkpoints since 30 Nov 2026). */
const CHECKPOINT_HYBRID = "Ed25519 + ML-DSA-65";
const CHECKPOINT_CLASSICAL = "Ed25519 alone";
const CheckpointLine = z.object({
  key_id: z.string().regex(/^[0-9a-f]{8,64}$/),
  ts: isoDate,
  n: z.number().int().optional(),
  sig_scheme: z.string().optional(),
  rotate_to: z.object({ key_id: z.string() }).optional(),
});

/**
 * A checkpoint chain file (PURSER_CHECKPOINT_FILE, JSONL; src/audit/checkpoint.ts): each signing key, when it first
 * signed, whether its checkpoints were hybrid, and whether a later checkpoint rotated it out. Public keys and
 * signatures are not kept.
 */
export function readCheckpointChain(path: string, root = process.cwd()): KeyFact[] {
  const keys = new Map<string, { first: string; hybrid: boolean; retired: boolean }>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let raw: unknown;
    try { raw = JSON.parse(line); } catch { continue; }
    const p = CheckpointLine.safeParse(raw);
    if (!p.success || p.data.n === undefined) continue; // intents (no n) are signed by the same key; checkpoints carry n
    const id = shortId(p.data.key_id);
    const k = keys.get(id) ?? { first: p.data.ts, hybrid: false, retired: false };
    if (Date.parse(p.data.ts) < Date.parse(k.first)) k.first = p.data.ts;
    if (p.data.sig_scheme === "ed25519+ml-dsa-65") k.hybrid = true;
    keys.set(id, k);
    if (p.data.rotate_to) k.retired = true;
  }
  return [...keys.entries()].map(([keyId, k]) => ({ kind: "checkpoint", keyId, algorithm: k.hybrid ? CHECKPOINT_HYBRID : CHECKPOINT_CLASSICAL, firstSeen: new Date(k.first).toISOString(), retired: k.retired, source: rel(root, path) }));
}

const CheckpointKeysAnswer = z.object({
  keys: z.array(z.object({ key_id: z.string(), first_seen: isoDate, algorithm: z.string().optional() })),
  current: z.string().nullable().optional(),
  sig_scheme: z.string().optional(),
});

/** A saved answer of GET /v1/audit/checkpoint-keys (Purser Cloud): each key's id, algorithm and first sighting. */
export function readCheckpointKeysAnswer(path: string, root = process.cwd()): KeyFact[] {
  const a = CheckpointKeysAnswer.parse(JSON.parse(readFileSync(path, "utf8")));
  // The classical keys carry the chain (the ML-DSA-65 key is handed on with them): one fact per classical key.
  const ed = a.keys.filter((k) => !k.algorithm || /^ed25519$/i.test(k.algorithm));
  const hybrid = a.sig_scheme === "ed25519+ml-dsa-65" || a.keys.some((k) => k.algorithm === "ML-DSA-65");
  const current = a.current ? shortId(a.current) : null;
  return ed.map((k) => ({
    kind: "checkpoint", keyId: shortId(k.key_id), algorithm: hybrid ? CHECKPOINT_HYBRID : CHECKPOINT_CLASSICAL,
    firstSeen: new Date(k.first_seen).toISOString(), retired: current !== null && shortId(k.key_id) !== current, source: rel(root, path),
  }));
}

/** Rows of the ledger's principal_identity_keys (never its public_key column), as the CLI reads them. */
export interface IdentityKeyRow { key_id: string; principal_id: string; status: string; created_at: string; suite?: string | null }
/** A hybrid agent key's algorithm (src/crypto/agentIdentitySuite.ts suites), else Ed25519 alone. */
const identityAlgorithm = (suite: string | null | undefined): string =>
  suite === "purser.agent-id/ed25519+ml-dsa-65/v1" ? "Ed25519 + ML-DSA-65" : suite === "purser.agent-id/ed25519+ml-dsa-87/v1" ? "Ed25519 + ML-DSA-87" : "Ed25519";
export function identityKeyFacts(rows: readonly IdentityKeyRow[], source: string): KeyFact[] {
  return rows.map((r) => ({ kind: "agent-identity", keyId: shortId(r.key_id), algorithm: `${identityAlgorithm(r.suite)} (${r.principal_id.slice(0, 40)})`, firstSeen: new Date(r.created_at).toISOString(), retired: r.status !== "current", source }));
}

// --- Libraries and advisories ----------------------------------------------------------------------------------------

const Lock = z.object({ packages: z.record(z.string(), z.object({ version: z.string().optional() }).loose()) });
const Pkg = z.object({ dependencies: z.record(z.string(), z.string()).optional(), devDependencies: z.record(z.string(), z.string()).optional() });

/** OSV-Scanner's JSON output (osv-scanner --format json): per package, its vulnerabilities' ids. */
const OsvOutput = z.object({
  results: z.array(z.object({
    packages: z.array(z.object({
      package: z.object({ name: z.string(), version: z.string(), ecosystem: z.string().optional() }),
      vulnerabilities: z.array(z.object({ id: z.string() })).optional(),
    })).optional(),
  })),
});
export type Advisories = Map<string, string[]>;
const key = (name: string, version: string) => `${name}@${version}`;

export function readOsv(path: string): Advisories {
  const out: Advisories = new Map();
  for (const r of OsvOutput.parse(JSON.parse(readFileSync(path, "utf8"))).results) {
    for (const p of r.packages ?? []) {
      const k = key(p.package.name, p.package.version);
      out.set(k, [...new Set([...(out.get(k) ?? []), ...(p.vulnerabilities ?? []).map((v) => v.id)])].sort());
    }
  }
  return out;
}

const Vex = z.object({ statements: z.array(z.object({ vulnerability: z.object({ name: z.string() }), status: z.string(), impact_statement: z.string().optional() })) });
/** The OpenVEX statements that say a package IS affected (or is under investigation): those are advisories too. */
export function readVexAffected(path: string): Advisories {
  const out: Advisories = new Map();
  if (!existsSync(path)) return out;
  for (const s of Vex.parse(JSON.parse(readFileSync(path, "utf8"))).statements) {
    if (s.status !== "affected" && s.status !== "under_investigation") continue;
    for (const m of (s.impact_statement ?? "").matchAll(/pkg:npm\/((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)@(\d[\w.+-]*)/gi)) {
      const k = key(m[1]!, m[2]!);
      out.set(k, [...new Set([...(out.get(k) ?? []), s.vulnerability.name])].sort());
    }
  }
  return out;
}

/** The watched libraries' installed versions, what package.json asks for, and their advisories (null: unknown). */
export function readLibraries(root: string, osv: Advisories | null, vex: Advisories): LibraryFact[] {
  const lock = Lock.parse(JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")));
  const pkg = Pkg.parse(JSON.parse(readFileSync(join(root, "package.json"), "utf8")));
  return LIBRARY_RULES.map(({ name }) => {
    const versions = [...new Set(Object.entries(lock.packages).filter(([p]) => p === `node_modules/${name}` || p.endsWith(`/node_modules/${name}`)).map(([, v]) => v.version).filter((v): v is string => !!v))].sort();
    const fromVex = versions.flatMap((v) => vex.get(key(name, v)) ?? []);
    const fromOsv = osv ? versions.flatMap((v) => osv.get(key(name, v)) ?? []) : null;
    const advisories = fromOsv === null && fromVex.length === 0 ? null : [...new Set([...(fromOsv ?? []), ...fromVex])].sort();
    return { name, versions, wanted: pkg.dependencies?.[name] ?? pkg.devDependencies?.[name] ?? null, advisories };
  });
}

// --- All of it -------------------------------------------------------------------------------------------------------

export interface GatherOptions {
  root?: string;
  cbomPath?: string;
  /** A checkpoint chain file (PURSER_CHECKPOINT_FILE). */
  checkpoints?: string;
  /** A saved GET /v1/audit/checkpoint-keys answer. */
  checkpointKeys?: string;
  /** The ledger's identity keys, already read (src/cli/cryptoSteward.ts), with where from. */
  identityKeys?: { rows: IdentityKeyRow[]; source: string };
  /** An OSV-Scanner JSON output. */
  osv?: string;
  /** The rotation engine's key inventory, already read (src/cli/cryptoSteward.ts, from the ledger's rotation_keys). */
  rotationKeys?: { rows: unknown[]; source: string };
  /** The families on the crypto-agility switch (src/crypto/familyStatus.ts, read by the CLI). */
  families?: FamilyFact[];
}

/** The release key file: whether it is there and in its format (a public key; its bytes are not kept). */
export function readReleaseKey(root: string): TransitionFacts["releaseKey"] {
  const p = join(root, RELEASE_KEY.path);
  if (!existsSync(p)) return { path: RELEASE_KEY.path, present: false, wellFormed: false };
  return { path: RELEASE_KEY.path, present: true, wellFormed: RELEASE_KEY.line.test(readFileSync(p, "utf8").trim()) };
}

const RotationRow = z.object({
  key_class: z.enum(Object.keys(ROTATION_RULES) as [keyof typeof ROTATION_RULES, ...(keyof typeof ROTATION_RULES)[]]),
  key_id: z.string().min(1).max(400), algorithm: z.string().max(40), created_at: z.string().max(40),
  status: z.enum(["PENDING", "ACTIVE", "OVERLAP", "SUSPENDED", "REVOKED", "DESTROYED"]), overlap_until: z.string().max(40).nullable(),
});

/** The rotation engine's inventory rows (src/crypto/rotation/engine.ts keyInventory, or the ledger's rotation_keys), parsed. */
export function rotationKeyFacts(rows: unknown[]): RotationKeyFact[] {
  return rows.map((r) => RotationRow.parse(r)).map((r) => ({ keyClass: r.key_class, keyId: r.key_id.slice(0, 16), algorithm: r.algorithm, createdAt: r.created_at, status: r.status, overlapUntil: r.overlap_until }));
}

export function gatherFacts(o: GatherOptions = {}): StewardFacts {
  const root = resolve(o.root ?? process.cwd());
  const cbom = readCbom(resolve(root, o.cbomPath ?? "docs/security/cbom.cdx.json"), root);
  const t = readTransparencyKeys(root);
  const keys: KeyFact[] = [...t.keys];
  const keySources: StewardFacts["keySources"] = {};
  if (t.sources.length) keySources.transparency = t.sources;
  const cp: string[] = [];
  if (o.checkpoints) { keys.push(...readCheckpointChain(resolve(o.checkpoints), root)); cp.push(rel(root, resolve(o.checkpoints))); }
  if (o.checkpointKeys) { keys.push(...readCheckpointKeysAnswer(resolve(o.checkpointKeys), root)); cp.push(rel(root, resolve(o.checkpointKeys))); }
  if (cp.length) keySources.checkpoint = cp;
  if (o.identityKeys) { keys.push(...identityKeyFacts(o.identityKeys.rows, o.identityKeys.source)); keySources["agent-identity"] = [o.identityKeys.source]; }
  const osv = o.osv ? readOsv(resolve(o.osv)) : null;
  const vexPath = join(root, "docs/security/vex/purser.openvex.json");
  const libraries = readLibraries(root, osv, readVexAffected(vexPath));
  const transition: TransitionFacts = { releaseKey: readReleaseKey(root), rotation: o.rotationKeys ? { source: o.rotationKeys.source, keys: rotationKeyFacts(o.rotationKeys.rows) } : null };
  return { cbom, keys, keySources, tls: readTlsEvidence(root), libraries, advisorySource: o.osv ? rel(root, resolve(o.osv)) : null, transition, ...(o.families ? { families: o.families } : {}) };
}
