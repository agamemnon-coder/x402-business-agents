// @purser/pq-scan: a repository's cryptography as a CycloneDX CBOM, a PQ-readiness report with NIST IR 8547
// deadlines and a score, and SARIF for GitHub code scanning. Status: experimental (README.md).

export { CATALOGUE, LANGUAGE_SUPPORT, type CatalogueAsset, type Language, type Pattern } from "./catalogue.js";
export { buildCbom, TOOL } from "./cbom.js";
export { ConfigError, EMPTY_CONFIG, parseConfig, type Owner, type ScanConfig } from "./config.js";
export { MINIMUMS, NIST_IR_8547, POLICY_VERSION, PQ_TARGETS } from "./policy.js";
export { findings, readiness, SEVERITIES, transitionStage, type AssetReadiness, type Finding, type Severity, type Stage, type Status } from "./readiness.js";
export { analyse, CONFIG_FILE, formatReport, loadConfig, type Analysis, type ReadinessReport } from "./report.js";
export { toSarif } from "./sarif.js";
export { languageOf, MAX_FILE_BYTES, scanRepository, type Occurrence, type ScanResult } from "./scan.js";
export { score, SCORE_RULE, type Score } from "./score.js";
