// Purser Sentinel's shapes (security/README.md): what a sensor answers, what a finding and its proposal carry, and the
// report. Types only, and the one list of severities (the Crypto Steward's, so both agents grade alike).

import type { Severity } from "../crypto/steward/findings.js";

export type { Severity };
export const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low", "info"];
export const RANK: Readonly<Record<Severity, number>> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

/** The defence layers, from the money path out to the infrastructure (security/layers.md). */
// 11 Dec 2026 (the owner: "more layers"): identity and access, tenant isolation and data, detection and response, the red team.
export const LAYER_IDS = ["money-path", "approvals", "pay-once", "fraud", "identity", "data", "post-quantum", "ai-defences", "redteam", "detection", "supply-chain", "code-integrity", "purser-os", "infrastructure", "runtime"] as const;
export type LayerId = (typeof LAYER_IDS)[number];

/** The sensors: each a module under src/sentinel/sensors/ that reads committed records or a file a person gives it. */
export const SENSOR_IDS = [
  "crypto-steward", "advisories", "guards", "pq-tls", "keys", "zero-trust", "evals", "models", "scope", "transparency", "kill-switch", "ci", "runtime",
  "access", "tenancy", "detection", "redteam", "pay-once", "integrity", "os", "fraud",
] as const;
export type SensorId = (typeof SENSOR_IDS)[number];

export interface Proposal {
  /** What kind of change, in a word or two (migrate-algorithm, rotate-key, run-eval, ...). */
  action: string;
  /** One line: what a person would do. */
  summary: string;
  /** How, step by step; each step is run by a person or by an existing reviewed command it names. */
  steps: string[];
  /** The human step that approves it: who, and how (a reviewed pull request, the owner's own command, the CFO's passkey). */
  approvedBy: string;
}

export interface Finding {
  /** Stable: the same subject and kind give the same id on every run. */
  id: string;
  layer: LayerId;
  sensor: SensorId;
  kind: string;
  severity: Severity;
  subject: string;
  title: string;
  evidence: string[];
  proposal: Proposal;
}

export type Fact = string | number | boolean | null;

export interface SensorResult {
  sensor: SensorId;
  /** Whether the sensor had something to read; an unmeasured sensor says why in `note` and never counts as fine. */
  measured: boolean;
  /** The files it read, repository paths (or the name of what a person handed it). */
  sources: string[];
  /** Numbers and words a page or the agent can quote: never a key, a token or a person's data. */
  facts: Record<string, Fact>;
  findings: Finding[];
  note: string | null;
}
