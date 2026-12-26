// The Crypto Steward as three of Purser Sentinel's sensors (src/crypto/steward/): its findings about algorithms and
// libraries (crypto-steward), keys (keys) and TLS (pq-tls), each placed in the layer it defends, and the CBOM's
// post-quantum coverage. The steward's own findings, severities and ids are kept as they are: the sentinel adds where
// each belongs and who approves its proposal, nothing else, so `npm run crypto-steward` and this agree.

import type { CbomAsset, StewardFacts } from "../../crypto/steward/facts.js";
import type { Finding as StewardFinding, ProposalAction, StewardReport } from "../../crypto/steward/findings.js";
import { ALGORITHM_RULES, assetId, MINIMUMS, ownHostsOn, TLS_RULES } from "../../crypto/steward/policy.js";
import type { Finding, LayerId, SensorId, SensorResult } from "../types.js";
import { APPROVED_BY, daysSince } from "./util.js";

const APPROVER: Record<ProposalAction, string> = {
  "migrate-algorithm": APPROVED_BY.pr, "confine-use": APPROVED_BY.pr, "update-library": APPROVED_BY.pr, "pin-library": APPROVED_BY.pr,
  "add-pq-tls-host": APPROVED_BY.pr, "track-outside-party": APPROVED_BY.ownerPartner, "ask-partner-for-ml-kem": APPROVED_BY.ownerPartner,
  "rotate-key": APPROVED_BY.ownerRotates, "measure-key-ages": APPROVED_BY.ownerCommand, "check-advisories": APPROVED_BY.ownerCommand,
  "remeasure-tls": APPROVED_BY.ownerCommand, "review-experimental": APPROVED_BY.pr, "review-pre-standard": APPROVED_BY.pr,
  // A certificate chain with a P-256 CA key (pq-hardening-2's TLS check): the host's provider or CA changes it, at the owner's ask.
  "replace-certificate": APPROVED_BY.ownerPartner,
  // Crypto Steward policy v3 (pq-phase3): the release key is made by the maintainer and its public half committed; the
  // rotation sweep and a rotation's witnessing are the owner's commands; closing a harvest-now exposure is a code change.
  "set-release-key": APPROVED_BY.ownerCommand, "sweep-rotations": APPROVED_BY.ownerCommand, "witness-rotation": APPROVED_BY.ownerRotates,
  "close-hndl": APPROVED_BY.pr,
  // 4 Dec: a family known and off (FN-DSA, HQC) is enabled only by a reviewed change; a certificate move is the owner's with the CA.
  "recheck-pq-family": APPROVED_BY.pr, "plan-pq-certificates": APPROVED_BY.ownerPartner, "bind-pq-channel": APPROVED_BY.pr,
};

/** Which sensor and layer a steward finding belongs to. Passkeys (ES256) are the approvals layer's; libraries the supply chain's. */
export function placeOf(f: Pick<StewardFinding, "kind" | "id">): { sensor: SensorId; layer: LayerId } {
  if (f.kind.startsWith("library-")) return { sensor: "crypto-steward", layer: "supply-chain" };
  if (f.kind.startsWith("key-") || f.kind === "classical-key") return { sensor: "keys", layer: "post-quantum" };
  if (f.kind.startsWith("tls-")) return { sensor: "pq-tls", layer: "post-quantum" };
  if (f.id === "classical-asset:crypto/algorithm/ecdsa-p256") return { sensor: "crypto-steward", layer: "approvals" };
  return { sensor: "crypto-steward", layer: "post-quantum" };
}

export const fromSteward = (f: StewardFinding): Finding => ({
  id: f.id, ...placeOf(f), kind: f.kind, severity: f.severity, subject: f.subject, title: f.title, evidence: [...f.evidence],
  proposal: { action: f.proposal.action, summary: f.proposal.summary, steps: [...f.proposal.steps], approvedBy: APPROVER[f.proposal.action] },
});

// --- Post-quantum coverage of the CBOM -----------------------------------------------------------------------------

export type PqClass = "pq" | "hybrid" | "classical" | "symmetric";
const PUBLIC_KEY = new Set(["signature", "key-agree", "pke", "kem"]);

/**
 * Each CBOM asset's class. The question is Shor's, so only public-key algorithms and protocols are counted:
 *   pq        a public-key algorithm at NIST quantum category 1 or more (ML-DSA, SLH-DSA, ML-KEM);
 *   hybrid    a classical one the policy pairs with a post-quantum asset the CBOM also lists in use (Ed25519 with
 *             ML-DSA-65), or a protocol whose key exchange offers an ML-KEM group (TLS with X25519MLKEM768);
 *   classical any other public-key algorithm or protocol;
 *   symmetric hashes, MACs, ciphers, KDFs, randomness: outside the count (Grover's margin is the quantum-margin guard's).
 */
export function pqClassOf(a: CbomAsset, all: readonly CbomAsset[]): PqClass {
  if (a.assetType === "protocol") return a.kexGroups.some((g) => /MLKEM/i.test(g)) ? "hybrid" : "classical";
  if (!a.primitive || !PUBLIC_KEY.has(a.primitive)) return "symmetric";
  if (a.quantumCategory >= MINIMUMS.quantumCategory) return "pq";
  const pairWith = ALGORITHM_RULES[assetId(a.ref)]?.hybridWith;
  const pair = pairWith ? all.find((x) => assetId(x.ref) === pairWith) : undefined;
  return pair && pair.quantumCategory >= MINIMUMS.quantumCategory && pair.occurrences > 0 ? "hybrid" : "classical";
}

export interface PqCoverage {
  /** (pq + hybrid) / counted, a whole percent. */
  percent: number;
  pq: number;
  hybrid: number;
  classical: number;
  counted: number;
  /** Assets outside the count (symmetric). */
  symmetric: number;
  source: string;
  rule: string;
  assets: { ref: string; name: string; class: PqClass }[];
}

export function pqCoverage(cbom: StewardFacts["cbom"]): PqCoverage {
  // An experimental or pre-standard algorithm the kill switch keeps off protects nothing yet (FrodoKEM; Falcon round 3,
  // HQC v5.1), and only what is in use counts: an algorithm the CBOM lists with no file using it (HQC-256, FN-DSA-512:
  // known, off) is no coverage; a protocol is a platform's and has no file of ours, so it counts (4 Dec 2026).
  const assets = cbom.assets.filter((a) => (!a.experimental || a.experimental.enabled) && (!a.preStandard || a.preStandard.enabled) && (a.assetType === "protocol" || a.occurrences > 0)).map((a) => ({ ref: a.ref, name: a.name, class: pqClassOf(a, cbom.assets) }));
  const n = (c: PqClass) => assets.filter((a) => a.class === c).length;
  const counted = n("pq") + n("hybrid") + n("classical");
  return {
    percent: counted ? Math.round((100 * (n("pq") + n("hybrid"))) / counted) : 0, pq: n("pq"), hybrid: n("hybrid"), classical: n("classical"), counted,
    symmetric: n("symmetric"), source: cbom.source,
    rule: "public-key algorithms and protocols in the CBOM that are post-quantum (NIST category 1 or more) or hybrid (paired with one in use, or TLS offering ML-KEM), of all public-key algorithms and protocols; an experimental or pre-standard algorithm the kill switch keeps off, or one no file uses (known and off), is not counted",
    assets,
  };
}

// --- The three sensors -------------------------------------------------------------------------------------------

/** The steward's report as the crypto-steward, keys and pq-tls sensors. */
export function stewardSensors(facts: StewardFacts, report: StewardReport, now: Date): SensorResult[] {
  const all = report.findings.map(fromSteward);
  const of = (s: SensorId) => all.filter((f) => f.sensor === s);
  const cov = pqCoverage(facts.cbom);
  const latest = new Map<string, string>();
  for (const t of facts.tls) if (!latest.has(t.host) || t.at > latest.get(t.host)!) latest.set(t.host, t.at);
  const ownAges = ownHostsOn(now).map((h) => daysSince(latest.get(h), now));
  const keyKinds = Object.keys(facts.keySources);
  return [
    {
      sensor: "crypto-steward", measured: true, sources: [facts.cbom.source, "package-lock.json", "docs/security/vex/purser.openvex.json"],
      facts: { policy: report.policy, cbom_assets: facts.cbom.assets.length, pq_coverage_percent: cov.percent, pq_or_hybrid: cov.pq + cov.hybrid, public_key_assets: cov.counted, advisories: facts.advisorySource ?? "unknown (no OSV output given)" },
      findings: of("crypto-steward"), note: null,
    },
    {
      sensor: "keys", measured: keyKinds.length > 0, sources: Object.values(facts.keySources).flat(),
      facts: { keys_seen: facts.keys.length, kinds_measured: keyKinds.sort().join(", ") || "none", retired: facts.keys.filter((k) => k.retired).length },
      findings: of("keys"), note: keyKinds.length ? null : "no key metadata was given",
    },
    {
      sensor: "pq-tls", measured: facts.tls.length > 0, sources: [...new Set(facts.tls.map((t) => t.source))].sort(),
      facts: {
        measurements: facts.tls.length, group: TLS_RULES.group,
        own_hosts_hybrid: ownHostsOn(now).filter((h) => facts.tls.some((t) => t.host === h && t.at === latest.get(h) && t.result === "pq-hybrid")).length,
        own_hosts: ownHostsOn(now).length,
        oldest_own_measurement_days: ownAges.some((a) => a === null) ? null : Math.max(...(ownAges as number[])),
        stale_after_days: TLS_RULES.maxAgeDays,
      },
      findings: of("pq-tls"), note: facts.tls.length ? null : "no TLS measurement is committed",
    },
  ];
}
