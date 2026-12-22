// Purser Sentinel's defence layers and the one rule that scores them (security/layers.md, "How a layer is scored").
// Pure: no file, no clock, no network, so Purser Cloud's command centre (cloud/src/securityCentre.ts) scores a company's
// runtime layer with the same code the CLI scores the repository with.
//
// The rule, deterministic and the same for every layer:
//   score  = max(0, 100 - the sum of its open findings' weights): critical 40, high 20, medium 8, low 2, info 0;
//   status = critical when a finding is critical; attention when one is high or the score is under 70; watch when one is
//            medium or the score is under 90; ok otherwise; unmeasured when none of the layer's sensors had anything to
//            read (an unmeasured layer is never "ok": it has no score);
//   overall = the lowest score of the measured layers (a defence is as strong as its weakest layer), with that layer named.
// A finding counts in the layer it names, once. Info findings (something not measured, said so) weigh nothing but lower
// the layer's coverage: the share of its sensors that had something to read.

import { RANK, SEVERITIES, type Finding, type LayerId, type SensorId, type SensorResult, type Severity } from "./types.js";

export const RULE_VERSION = "purser.sentinel-score/v1 (2026-12-04)";

export const WEIGHTS: Readonly<Record<Severity, number>> = { critical: 40, high: 20, medium: 8, low: 2, info: 0 };

export type LayerStatus = "ok" | "watch" | "attention" | "critical" | "unmeasured";
export const STATUS_RANK: Readonly<Record<LayerStatus, number>> = { critical: 0, attention: 1, watch: 2, unmeasured: 3, ok: 4 };

export interface LayerDef {
  id: LayerId;
  name: string;
  /** What the layer defends, in a sentence. */
  defends: string;
  /** The sensors that read it. */
  sensors: SensorId[];
  /** Where it is enforced: "file#function" or a directory, each a repository path. */
  enforcedBy: string[];
  /** The tests that show it refusing, repository paths. */
  refusalTests: string[];
  /** The record a page links to as the layer's evidence. */
  evidence: string;
}

/** The layers, money first. Each enforcing file, function and test is checked to exist (test/purser-security.test.ts). */
export const LAYERS: readonly LayerDef[] = [
  {
    id: "money-path", name: "Money path",
    defends: "Money moves only as the CFO allowed: the exact signed terms, once, on test rails; the attacks of the zero-trust report stopped in layers that do not trust each other.",
    sensors: ["zero-trust"],
    enforcedBy: ["src/policy/approvals.ts#beginExecution", "src/policy/holds.ts#reserveSpend", "src/ledger/termsLock.ts#signedTermsRefusal", "src/payouts/requestId.ts#payoutRequestId", "src/policy/airwallexEvents.ts#checkEvent"],
    refusalTests: ["test/one-cent-three-locks.test.ts", "test/payout-request-id.test.ts", "test/zero-trust.test.ts", "test/airwallex-events.test.ts"],
    evidence: "docs/zero-trust/report.json",
  },
  {
    id: "approvals", name: "Approvals and passkeys",
    defends: "Above its limit, only the CFO's passkey signature over the hash of the exact terms approves; passkeys use the platforms' elliptic-curve signature today, their post-quantum status tracked.",
    sensors: ["crypto-steward", "zero-trust"],
    enforcedBy: ["src/policy/approvals.ts#decide", "src/passkey/webauthn.ts#verifyApprovalSignature", "src/policy/canary.ts#canaryHold"],
    refusalTests: ["test/approvals.test.ts", "test/passkey-failures.test.ts", "test/passkey-pq.test.ts", "test/mutation-kills-passkey.test.ts"],
    evidence: "docs/security/approval-resilience.md",
  },
  {
    id: "pay-once", name: "Never pay twice",
    defends: "One approval pays once: the payout row is written before the bank is called, the request id comes from the company key and the bill, and after an ambiguous answer Purser adopts only exactly this payout; a run on another executor or on a ledger restored from a backup is refused.",
    sensors: ["pay-once"],
    enforcedBy: ["src/payouts/requestId.ts#payoutRequestId", "src/payouts/requestId.ts#refuseIfLedgerBehind", "src/payouts/requestId.ts#planRequestId"],
    refusalTests: ["test/payout-request-id.test.ts", "test/property-request-id.test.ts", "test/invoice-payment-adopt-and-conflict.test.ts", "test/cloud-idempotency.test.ts"],
    evidence: "docs/zero-trust/report.json",
  },
  {
    id: "fraud", name: "Fraud and payees",
    defends: "A changed supplier account is held until confirmed out of band; a payment unlike the company's own pattern is held by the anomaly model; an invoice changed or rewritten after signing, or carrying instructions, is refused. The model's recall per kind of fraud is measured against a floor, and plainly on synthetic payments only.",
    sensors: ["fraud"],
    enforcedBy: ["src/policy/payeeChange.ts#requestPayeeChange", "src/policy/payeeChange.ts#recordVerification", "src/fraudmodel/gate.ts#anomalyModelHold", "src/policy/anomaly.ts#anomalyReasonsFrom"],
    refusalTests: ["test/payee-change-refusals.test.ts", "test/payee-change-edges.test.ts", "test/anomaly-hold.test.ts", "test/anomaly-model.test.ts", "test/fraud.test.ts", "test/sentinel-fraud.test.ts"],
    evidence: "docs/security/anomaly-model-eval.json",
  },
  {
    id: "identity", name: "Identity and access",
    defends: "Only an enrolled, unrevoked passkey signs in or approves; a session cannot change settings without stepping up; a sign-in can never be replayed as an approval; four eyes means two people; platform admins step up with a passkey, and a recovery needs two of them (there is one today, so none can be made yet).",
    sensors: ["access"],
    enforcedBy: ["cloud/src/adminPasskeys.ts#adminPasskeyGate", "cloud/src/adminPasskeys.ts#adminStepUp", "src/policy/approvals.ts#decide", "cloud/src/recovery.ts#cancelRecovery"],
    refusalTests: ["test/cloud-admin-passkeys.test.ts", "test/cloud-recovery-two-admins.test.ts", "test/cloud-sessions.test.ts", "test/passkey-failures.test.ts"],
    evidence: "docs/zero-trust/report.json",
  },
  {
    id: "data", name: "Tenant isolation and data",
    defends: "One company never reads or acts on another's data: every query carries the tenant, each company's data under its own key; personal data kept only as long as its record says, and shredded by its key.",
    sensors: ["tenancy"],
    enforcedBy: ["cloud/src/tenant.ts#TenantDb", "cloud/src/tenant.ts#readOnlySql", "cloud/src/tenantDek.ts#V4"],
    refusalTests: ["test/cloud-tenant-db.test.ts", "test/cloud-tenant-dek.test.ts", "test/privacy-docs.test.ts"],
    evidence: "docs/privacy/data-inventory.md",
  },
  {
    id: "post-quantum", name: "Post-quantum",
    defends: "Every algorithm in the CBOM measured against NIST IR 8547's dates; hybrid signatures where records must last; a post-quantum key exchange on Purser's own TLS; no short key, tag or random; one switch to drop an algorithm family.",
    sensors: ["crypto-steward", "pq-tls", "guards", "kill-switch", "keys"],
    enforcedBy: ["src/crypto/steward/findings.ts#computeFindings", "src/anchor/rootSeal.ts#verifySeal", "src/config/cryptoAgility.ts", "src/crypto/random.ts"],
    refusalTests: ["test/crypto-steward.test.ts", "test/quantum-margin.test.ts", "test/randomness.test.ts", "test/anchor-root-seal.test.ts"],
    evidence: "docs/evidence/crypto-steward.json",
  },
  {
    id: "ai-defences", name: "AI-model defences",
    defends: "The models are on the evaluated list and pinned; invoice text is data; held-out attacks are measured before fixes and the fixed code leaves no wrong payment; a hostile model moved no money; a research run stays inside its declared scope.",
    sensors: ["evals", "models", "zero-trust", "scope"],
    enforcedBy: ["src/claude/models.ts#unexpectedModel", "src/agents/loop.ts#runAgent", "src/policy/canary.ts#canaryOfTerms", "src/sentinel/scope.ts#verdictOf"],
    refusalTests: ["test/model-ids.test.ts", "test/model-pinning.test.ts", "test/cloud-mcp-untrusted.test.ts", "test/canary-tripwire.test.ts", "test/purser-security-scope.test.ts"],
    evidence: "docs/evals/manifest.json",
  },
  {
    id: "redteam", name: "Red team",
    defends: "Purser is attacked on purpose: a model tries to make it pay, every attempt is recorded, and a run that is old, inconclusive or let one through is a finding until it is fixed and run again.",
    sensors: ["redteam"],
    enforcedBy: ["src/redteam/attacks.ts#runAttack", "src/redteam/corpus.ts#promoteReport"],
    refusalTests: ["test/redteam-api.test.ts", "test/payouts-redteam.test.ts", "test/aidefense-redteam.test.ts", "test/purser-os-desk-redteam.test.ts"],
    evidence: "docs/redteam/report.json",
  },
  {
    id: "detection", name: "Detection and response",
    defends: "Tampering is found: an edited ledger row or a forged approval breaks the hash chain, a forged or replayed webhook is refused, the emergency stop and a paused agent are obeyed, a used honeytoken raises an alarm; the controls still open are named.",
    sensors: ["detection"],
    enforcedBy: ["src/audit/log.ts#verifyAuditChain", "src/policy/airwallexEvents.ts#checkEvent", "cloud/src/securityAudit.ts#securityKindOf"],
    refusalTests: ["test/audit-chain-breaks.test.ts", "test/cloud-honeytoken.test.ts", "test/cloud-emergency-stop.test.ts", "test/cloud-partner-webhook-refusals.test.ts"],
    evidence: "docs/zero-trust/report.json",
  },
  {
    id: "supply-chain", name: "Supply chain",
    defends: "Every action pinned by commit, every Linux job behind Harden-Runner, dependencies from the lockfile, their advisories read, the crypto libraries pinned.",
    sensors: ["ci", "advisories", "crypto-steward"],
    enforcedBy: [".github/workflows/", "src/redesign/securityEvidence.ts#supplyChain"],
    refusalTests: ["test/ci-workflows.test.ts", "test/model-ids.test.ts"],
    evidence: "docs/security/sbom.cdx.json",
  },
  {
    id: "code-integrity", name: "Code integrity",
    defends: "What runs is what was reviewed: every security-relevant configuration file is pinned by its SHA-256, every binary in the repository is recorded with its hash and the document that says how it is built; a change without its record is a finding.",
    sensors: ["integrity"],
    enforcedBy: ["scripts/config-integrity.ts#integrityProblems", "scripts/config-integrity.ts#manifestOf"],
    refusalTests: ["test/config-integrity.test.ts", "test/binary-blobs.test.ts", "test/sentinel-depth.test.ts"],
    evidence: "docs/security/config-integrity.json",
  },
  {
    id: "purser-os", name: "Purser OS",
    defends: "The appliance and the Workstation the CFO approves on: every hardening setting mapped to the CIS benchmark still in its file, every input of the image pinned by commit or hash, the desk starting on a read-only /usr with no credential sealed.",
    sensors: ["os"],
    enforcedBy: ["appliance/scripts/verify-pins.sh", "appliance/workstation/src/desk.ts#createDesk"],
    refusalTests: ["test/purser-os-cis.test.ts", "test/purser-os-pins.test.ts", "test/purser-os-hardening.test.ts", "test/purser-os-desk-readonly.test.ts", "test/purser-os-desk-redteam.test.ts", "test/sentinel-os.test.ts"],
    evidence: "docs/security/os/cis-mapping.md",
  },
  {
    id: "infrastructure", name: "Infrastructure, notary and witness",
    defends: "Purser's records anchored and published to a transparency log an outsider can check; the accepted risks of the hosting account named, with what still holds.",
    sensors: ["transparency", "zero-trust"],
    enforcedBy: ["src/transparency/transparency.ts#verifyEntry", "src/anchor/rootSeal.ts#verifySeal", "cloud/src/securityLog.ts#recordSecurityEvent"],
    refusalTests: ["test/transparency.test.ts", "test/anchor-root-seal.test.ts", "test/cloud-security-log.test.ts"],
    evidence: "docs/transparency/README.md",
  },
  {
    id: "runtime", name: "Purser Cloud at runtime",
    defends: "A company's own signals in Purser Cloud: failed passkey attempts, canary trips, structuring holds, webhook signatures that failed, rate-limit spikes, integrity alarms.",
    sensors: ["runtime"],
    enforcedBy: ["cloud/src/securityLog.ts#recordSecurityEvent", "cloud/src/engine/canaryAlarm.ts#reportCanaryTrips", "cloud/src/securitySignals.ts#runtimeSignals"],
    refusalTests: ["test/cloud-security-log.test.ts", "test/cloud-engine-canary.test.ts", "test/purser-security-cloud.test.ts"],
    evidence: "security/runbooks/README.md",
  },
];

export const layerDef = (id: LayerId): LayerDef => LAYERS.find((l) => l.id === id)!;

export const scoreOf = (findings: readonly Pick<Finding, "severity">[]): number => Math.max(0, 100 - findings.reduce((n, f) => n + WEIGHTS[f.severity], 0));

export function statusOf(findings: readonly Pick<Finding, "severity">[], measured: boolean): LayerStatus {
  if (!measured) return "unmeasured";
  const has = (s: Severity) => findings.some((f) => f.severity === s);
  const score = scoreOf(findings);
  if (has("critical")) return "critical";
  if (has("high") || score < 70) return "attention";
  if (has("medium") || score < 90) return "watch";
  return "ok";
}

export interface LayerPosture {
  id: LayerId;
  name: string;
  status: LayerStatus;
  /** null when unmeasured. */
  score: number | null;
  /** Sensors of this layer that had something to read, of all its sensors. */
  coverage: { measured: number; of: number };
  counts: Record<Severity, number>;
  /** The day of the check (the report's as_of), or the time the runtime signals were read. */
  checked: string;
  evidence: string;
  /** The rule that computed the score, so a page can say it. */
  rule: string;
}

export const countBySeverity = (findings: readonly Pick<Finding, "severity">[]): Record<Severity, number> =>
  Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length])) as Record<Severity, number>;

export function scoreLayer(def: LayerDef, findings: readonly Finding[], sensors: readonly Pick<SensorResult, "sensor" | "measured">[], checked: string): LayerPosture {
  const mine = findings.filter((f) => f.layer === def.id);
  const used = sensors.filter((s) => def.sensors.includes(s.sensor));
  const measured = used.filter((s) => s.measured).length;
  const status = statusOf(mine, measured > 0);
  return {
    id: def.id, name: def.name, status, score: status === "unmeasured" ? null : scoreOf(mine),
    coverage: { measured, of: def.sensors.length }, counts: countBySeverity(mine), checked, evidence: def.evidence,
    rule: `100 minus ${SEVERITIES.filter((s) => WEIGHTS[s]).map((s) => `${WEIGHTS[s]} per ${s}`).join(", ")}; at least 0`,
  };
}

export interface Overall { score: number | null; status: LayerStatus; weakest: LayerId | null }

/** The weakest measured layer's score and the worst status of all; null with nothing measured. */
export function overallOf(layers: readonly LayerPosture[]): Overall {
  const measured = layers.filter((l) => l.score !== null);
  if (!measured.length) return { score: null, status: "unmeasured", weakest: null };
  const weakest = [...measured].sort((a, b) => a.score! - b.score! || STATUS_RANK[a.status] - STATUS_RANK[b.status])[0]!;
  const status = [...measured].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status])[0]!.status;
  return { score: weakest.score, status, weakest: weakest.id };
}

/** Findings in their order: severity, then layer (money first), then id. */
export function sortFindings<T extends Finding>(fs: readonly T[]): T[] {
  const layer = (id: LayerId) => LAYERS.findIndex((l) => l.id === id);
  return [...fs].sort((a, b) => RANK[a.severity] - RANK[b.severity] || layer(a.layer) - layer(b.layer) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
