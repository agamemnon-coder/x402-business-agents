// The deterministic core: from a scan and the pinned policy, at a given date (an argument: no clock here), each
// asset's post-quantum status and NIST IR 8547 deadlines, and the findings with their evidence and a proposed
// action. Generalised from Purser's Crypto Steward (src/crypto/steward/findings.ts): the same rules for algorithms,
// without Purser's keys, hosts and libraries. Proposals are for a person to decide on; the scanner changes nothing.
//
// Status, per asset:
//   post-quantum  a public-key algorithm at NIST category 1 or more (ML-DSA, SLH-DSA, ML-KEM)
//   hybrid        a quantum-vulnerable public-key algorithm the repository pairs with a post-quantum one of the same
//                 family (declared in .pq-scan.json hybridWith); for TLS, X25519MLKEM768 configured
//   classical     a quantum-vulnerable public-key algorithm with no declared pairing. `pqAlongside` says when a
//                 post-quantum algorithm of the same family is used in the same file: hybrid or algorithm-agile, which
//                 a pattern cannot tell apart, so it is reported, not assumed
//   not-affected  symmetric algorithms, hashes, KDFs, randomness: Grover's search at most halves their strength

import { CATALOGUE, PQ_KEMS, PQ_SIGNATURES, type CatalogueAsset } from "./catalogue.js";
import type { Owner } from "./config.js";
import { DEFAULT_OWNERS, DEFAULT_TARGETS, HNDL_PRIMITIVES, MINIMUMS, NIST_IR_8547, PQ_TARGETS, PUBLIC_KEY_PRIMITIVES } from "./policy.js";
import type { ScanResult } from "./scan.js";

export type Status = "classical" | "hybrid" | "post-quantum" | "not-affected";
export type Stage = "acceptable" | "deprecated" | "disallowed";

export interface AssetReadiness {
  ref: string;
  name: string;
  kind: "algorithm" | "protocol";
  primitive: string | null;
  classicalBits: number | null;
  quantumCategory: number;
  files: number;
  status: Status;
  /** For a classical asset: a post-quantum algorithm of its family is used in the same file(s). */
  pqAlongside: boolean;
  /** The post-quantum asset(s) it is declared hybrid with, when hybrid. */
  hybridWith: string[];
  owner: Owner;
  /** For a quantum-vulnerable asset: its target and its NIST IR 8547 dates (YYYY-MM-DD, from that day). */
  target: string | null;
  nistIr8547: { deprecatedFrom: string | null; disallowedFrom: string; stage: Stage } | null;
}

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low", "info"];
export type FindingKind = "classical-asset" | "below-minimum";

export interface Finding {
  /** Stable: the same subject and kind give the same id on every run. */
  id: string;
  kind: FindingKind;
  severity: Severity;
  ref: string;
  subject: string;
  title: string;
  evidence: string[];
  proposal: { action: "migrate-algorithm" | "track-outside-party" | "confine-use"; summary: string; steps: string[] };
}

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const atLeast = (a: Severity, b: Severity): Severity => (RANK[a] <= RANK[b] ? a : b);

/** Where a quantum-vulnerable algorithm of this classical strength stands under NIST IR 8547 on this date. */
export function transitionStage(classicalBits: number | null, now: Date): Stage {
  if (now.getTime() >= Date.parse(NIST_IR_8547.disallowedFrom)) return "disallowed";
  // The final report deprecates them all from 2031, whatever their strength (policy v2); the strength is kept in the
  // signature for callers that read it.
  void classicalBits;
  if (now.getTime() >= Date.parse(NIST_IR_8547.deprecatedFrom)) return "deprecated";
  return "acceptable";
}

const familyOf = (primitive: string): Set<string> => (HNDL_PRIMITIVES.has(primitive) ? PQ_KEMS : PQ_SIGNATURES);

/** Each used asset's status, owner, target and deadlines, in catalogue order. */
export function readiness(scan: ScanResult, now: Date, catalogue: readonly CatalogueAsset[] = CATALOGUE): AssetReadiness[] {
  const files = (ref: string) => new Set((scan.occurrences.get(ref) ?? []).map((o) => o.location));
  const out: AssetReadiness[] = [];
  for (const a of catalogue) {
    const where = files(a.ref);
    if (!where.size) continue;
    const owner = scan.config.owners[a.ref] ?? DEFAULT_OWNERS[a.ref] ?? "self";
    const base = { ref: a.ref, name: a.name, owner, files: where.size, pqAlongside: false, hybridWith: [] as string[] };
    if (a.protocol) {
      // TLS configured in code: hybrid when a file that configures it names an ML-KEM group.
      const hybrid = (scan.occurrences.get(a.ref) ?? []).some((o) => scan.hybridTls.has(o.location));
      out.push({ ...base, kind: "protocol", primitive: "key-agree", classicalBits: null, quantumCategory: 0, status: hybrid ? "hybrid" : "classical", target: hybrid ? null : PQ_TARGETS.kem, nistIr8547: hybrid ? null : { deprecatedFrom: null, disallowedFrom: NIST_IR_8547.disallowedFrom, stage: transitionStage(128, now) } });
      continue;
    }
    const alg = a.algorithm!;
    const pk = PUBLIC_KEY_PRIMITIVES.has(alg.primitive);
    const common = { ...base, kind: "algorithm" as const, primitive: alg.primitive, classicalBits: alg.classicalSecurityLevel ?? null, quantumCategory: alg.nistQuantumSecurityLevel };
    if (!pk) {
      out.push({ ...common, status: "not-affected", target: null, nistIr8547: null });
      continue;
    }
    if (alg.nistQuantumSecurityLevel >= MINIMUMS.quantumCategory) {
      out.push({ ...common, status: "post-quantum", target: null, nistIr8547: null });
      continue;
    }
    const family = familyOf(alg.primitive);
    const declared = scan.config.hybridWith[a.ref];
    const hybridWith = declared && files(declared).size ? [catalogue.find((c) => c.ref === declared)?.name ?? declared] : [];
    const pqAlongside = [...family].some((pq) => [...files(pq)].some((f) => where.has(f)));
    const bits = alg.classicalSecurityLevel ?? null;
    out.push({
      ...common, status: hybridWith.length ? "hybrid" : "classical", pqAlongside, hybridWith,
      target: scan.config.targets[a.ref] ?? DEFAULT_TARGETS[a.ref] ?? (HNDL_PRIMITIVES.has(alg.primitive) ? PQ_TARGETS.kem : PQ_TARGETS.signature),
      nistIr8547: { deprecatedFrom: NIST_IR_8547.deprecatedFrom, disallowedFrom: NIST_IR_8547.disallowedFrom, stage: transitionStage(bits, now) },
    });
  }
  return out;
}

/** The findings for each used asset, sorted by severity then id; the same rules as Purser's Crypto Steward. */
export function findings(assets: readonly AssetReadiness[], scan: ScanResult): Finding[] {
  const out: Finding[] = [];
  for (const a of assets) {
    if (a.kind !== "algorithm" || !a.primitive) continue;
    const where = `${a.name} (${a.ref}), ${a.primitive}, classical ${a.classicalBits ?? "?"} bits, NIST quantum category ${a.quantumCategory}, used in ${a.files} file(s)`;

    const weakHash = a.primitive === "hash" && (a.classicalBits ?? 0) < MINIMUMS.hashBits / 2;
    const weakSym = (a.primitive === "ae" || a.primitive === "block-cipher" || a.primitive === "mac") && (a.classicalBits ?? 0) < MINIMUMS.symmetricBits;
    const weakPk = PUBLIC_KEY_PRIMITIVES.has(a.primitive) && a.classicalBits !== null && a.classicalBits < MINIMUMS.publicKeyBits;
    if (weakHash || weakSym || weakPk) {
      const legacy = scan.config.legacyAllowed[a.ref];
      out.push({
        id: `below-minimum:${a.ref}`, kind: "below-minimum", severity: legacy ? "low" : "high", ref: a.ref, subject: a.name,
        title: `${a.name} is below the policy's minimum (${weakHash ? `hash ${MINIMUMS.hashBits} bits` : weakSym ? `symmetric ${MINIMUMS.symmetricBits} bits` : `public key ${MINIMUMS.publicKeyBits} bits`})${legacy ? ", kept where an outside format fixes it" : ""}`,
        evidence: [where, ...(legacy ? [`.pq-scan.json legacyAllowed: ${legacy}`] : [])],
        proposal: legacy
          ? { action: "confine-use", summary: `Keep ${a.name} to the outside formats that fix it; no new use`, steps: [`Review each new file the scan lists for ${a.name}`, "Refuse a new use that signs or pins anything of your own"] }
          : { action: "migrate-algorithm", summary: `Replace ${a.name} with an algorithm at the policy's minimum`, steps: [`Find each use (${a.files} file(s) in the CBOM) and replace it in a reviewed pull request`, "Run purser-pq-scan again and commit the new CBOM"] },
      });
    }

    if (a.status !== "classical" && a.status !== "hybrid") continue;
    const paired = a.status === "hybrid";
    const stage = a.nistIr8547!.stage;
    const hndl = HNDL_PRIMITIVES.has(a.primitive);
    let severity: Severity = hndl ? "medium" : a.owner === "self" && !paired ? "medium" : "low";
    if (stage === "deprecated") severity = atLeast(severity, "high");
    if (stage === "disallowed") severity = "critical";
    const target = a.target!;
    const stageWords = stage === "acceptable"
      ? `acceptable under ${NIST_IR_8547.document} until ${a.nistIr8547!.deprecatedFrom ? "the end of 2030 (deprecated after), " : ""}the end of 2035 (disallowed after)`
      : stage === "deprecated" ? `deprecated under ${NIST_IR_8547.document} since 2031, disallowed after 2035` : `disallowed under ${NIST_IR_8547.document} since 2036`;
    const evidence = [where, `${a.name} is quantum-vulnerable (Shor's algorithm); ${stageWords}`];
    if (paired) evidence.push(`declared hybrid with ${a.hybridWith.join(", ")}`);
    else if (a.pqAlongside) evidence.push("a post-quantum algorithm of the same family is used in the same file(s): hybrid or algorithm-agile (declare it in .pq-scan.json hybridWith if it is hybrid)");
    out.push({
      id: `classical-asset:${a.ref}`, kind: "classical-asset", severity, ref: a.ref, subject: a.name,
      title: `${paired ? "Partly classical" : "Classical-only"} asset ${a.name}; target ${target}`,
      evidence,
      proposal: a.owner === "self"
        ? {
          action: "migrate-algorithm",
          summary: paired ? `Extend the ${a.hybridWith.join(", ")} hybrid to every use of ${a.name}` : `Move ${a.name} to ${target}`,
          steps: [`Design the hybrid (${target}) for each of the ${a.files} file(s) the CBOM lists`, "Land it in a reviewed pull request with a test of the refusal (a record that fails either half)", "Run purser-pq-scan again and commit the new CBOM"],
        }
        : {
          action: "track-outside-party",
          summary: `${a.name} is fixed by ${a.owner === "platform" ? "a platform's standard" : a.owner === "chain" ? "the chain" : "an outside party's format"}: track it until ${target.replace(/^.*?, when /, "")}`,
          steps: [`Watch for the ${a.owner}'s post-quantum option (${target})`, "When it ships, propose the migration in a reviewed pull request", "Until then, keep what it protects short-lived"],
        },
    });
  }
  return out.sort((x, y) => RANK[x.severity] - RANK[y.severity] || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}
