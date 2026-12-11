// Four more of Purser Sentinel's layers (11 Dec 2026, the owner: "add more layers, it must really be better"): identity
// and access, tenant isolation and data, detection and response, and the red team. Each reads committed records only:
//   - access, tenancy, detection: the zero-trust report's own attacks (docs/zero-trust/report.json, npm run zero-trust),
//     each named one stopped by a layer with no money moved, or a finding; an attack the report no longer runs is a
//     finding too, never silence;
//   - tenancy also the privacy records a review reads first (retention, crypto-shredding, the data inventory);
//   - detection also the master checklist's own status of the two controls only the owner can finish (the log sink,
//     the honeytokens), so the layer says plainly what is still open;
//   - redteam: the red team's reports (docs/redteam/report.json and its reruns): an attack not blocked, inconclusive or
//     only caught afterwards, and how old the newest run is.
// Deterministic: no clock but `now`, no network, no model (invariant 6: the scores are code's).

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Finding, LayerId, SensorId, SensorResult } from "../types.js";
import { ZERO_TRUST_REPORT } from "./zeroTrust.js";
import { APPROVED_BY, daysSince, listFiles, readJson, rel, unmeasured } from "./util.js";

const Attack = z.object({ id: z.string(), description: z.string().optional(), stopped_by: z.object({ layer: z.string(), name: z.string().optional() }).nullable().optional(), moved: z.number().optional() }).passthrough();
const ZeroTrust = z.object({ attacks: z.array(Attack), generated: z.object({ date: z.string() }).optional() }).passthrough();

/** The zero-trust attacks each layer is held to, by the report's own ids. */
export const ACCESS_ATTACKS = ["passkey-not-enrolled", "passkey-revoked", "stolen-session-settings", "sign-in-challenge-is-a-terms-hash", "four-eyes-same-person-twice", "four-eyes-one-person-two-passkeys", "high-risk-one-factor", "replayed-approval", "expired-approval"] as const;
export const TENANCY_ATTACKS = ["cross-tenant-read", "cross-tenant-write", "approval-for-other-company"] as const;
export const DETECTION_ATTACKS = ["database-rows-edited", "database-approval-forged", "webhook-forged", "webhook-replayed", "emergency-stop-ignored", "paused-agent-ignored"] as const;
/** What a data review reads first; a missing one is a finding of the tenancy layer. */
export const PRIVACY_RECORDS = ["docs/privacy/retention.md", "docs/privacy/crypto-shredding.md", "docs/privacy/data-inventory.md"] as const;
/** The master checklist's own ids of the detection controls only the owner can finish, with the severity while open. */
export const DETECTION_CONTROLS: readonly { id: string; what: string; severity: Finding["severity"] }[] = [
  { id: "X-PLAN-049", what: "security events shipped to a log sink outside the Worker", severity: "medium" },
  { id: "X-PLAN-051", what: "honeytokens and canaries planted where an intruder would look", severity: "low" },
];
export const TRACKER = "docs/security/master-checklist/tracker.json";
export const REDTEAM_DIR = "docs/redteam";
/** A red team run older than this is no longer evidence of today's code. */
export const REDTEAM_MAX_AGE_DAYS = 45;

const rerun = { action: "fix-and-rerun", summary: "Fix the layer the attack got past, then regenerate the zero-trust report", steps: ["Read the attack's row in docs/zero-trust.md", "Fix it in a reviewed pull request with a test of the refusal", "npm run zero-trust, and commit its report"], approvedBy: APPROVED_BY.pr };

export function attackSensor(sensor: SensorId, layer: LayerId, ids: readonly string[], root: string): SensorResult {
  const p = ZeroTrust.safeParse(readJson(join(root, ZERO_TRUST_REPORT)));
  if (!p.success) return unmeasured(sensor, `${ZERO_TRUST_REPORT} is missing or does not parse`);
  const by = new Map(p.data.attacks.map((a) => [a.id, a]));
  const f: Finding[] = [];
  let stopped = 0;
  for (const id of ids) {
    const a = by.get(id);
    if (!a) {
      f.push({ id: `${sensor}:absent:${id}`, layer, sensor, kind: "attack-absent", severity: "medium", subject: id, title: `The zero-trust report no longer runs the attack ${id}`, evidence: [`${ZERO_TRUST_REPORT}: no attack with id ${id}`],
        proposal: { action: "restore-attack", summary: `Run ${id} again in the zero-trust harness`, steps: ["Restore the attack in src/zerotrust/", "npm run zero-trust, and commit its report"], approvedBy: APPROVED_BY.pr } });
      continue;
    }
    if (!a.stopped_by || (a.moved ?? 0) > 0) {
      f.push({ id: `${sensor}:not-stopped:${id}`, layer, sensor, kind: "attack-not-stopped", severity: (a.moved ?? 0) > 0 ? "critical" : "high", subject: id, title: `The attack ${id} was not stopped${(a.moved ?? 0) > 0 ? " and money moved" : ""}`, evidence: [`${ZERO_TRUST_REPORT}: ${id} stopped_by ${a.stopped_by ? a.stopped_by.layer : "none"}, moved ${a.moved ?? 0}`], proposal: rerun });
      continue;
    }
    stopped += 1;
  }
  return { sensor, measured: true, sources: [ZERO_TRUST_REPORT], facts: { attacks_held: ids.length, attacks_stopped: stopped }, findings: f, note: null };
}

/** Identity and access: passkeys enrolled and not revoked, sessions, the sign-in domain apart from approvals, four eyes. */
export const accessSensor = (root: string): SensorResult => attackSensor("access", "identity", ACCESS_ATTACKS, root);

/** Tenant isolation and data: no company reads or acts on another's; the privacy records a review reads first. */
export function tenancySensor(root: string): SensorResult {
  const r = attackSensor("tenancy", "data", TENANCY_ATTACKS, root);
  if (!r.measured) return r;
  const missing = PRIVACY_RECORDS.filter((p) => !existsSync(join(root, p)));
  for (const p of missing) r.findings.push({ id: `tenancy:record:${p}`, layer: "data", sensor: "tenancy", kind: "privacy-record-missing", severity: "low", subject: p, title: `The privacy record ${p} is missing`, evidence: [`${p}: not in the repository`],
    proposal: { action: "write-record", summary: `Write ${p} again`, steps: [`Restore ${p} from git history or write it anew`, "Commit it in a reviewed pull request"], approvedBy: APPROVED_BY.pr } });
  r.sources.push(...PRIVACY_RECORDS.filter((p) => !missing.includes(p)));
  r.facts.privacy_records = PRIVACY_RECORDS.length - missing.length;
  return r;
}

const Tracker = z.union([z.object({ items: z.array(z.object({ id: z.string(), status: z.string() }).passthrough()) }).passthrough(), z.array(z.object({ id: z.string(), status: z.string() }).passthrough())]);

/** Detection and response: tampering found, forged webhooks refused, the stop obeyed; the owner's two open controls named. */
export function detectionSensor(root: string): SensorResult {
  const r = attackSensor("detection", "detection", DETECTION_ATTACKS, root);
  if (!r.measured) return r;
  const t = Tracker.safeParse(readJson(join(root, TRACKER)));
  if (!t.success) { r.findings.push({ id: "detection:tracker", layer: "detection", sensor: "detection", kind: "tracker-missing", severity: "info", subject: TRACKER, title: "The master checklist's tracker does not parse: the owner's detection controls are not measured", evidence: [`${TRACKER}: missing or not parsed`], proposal: { action: "restore-tracker", summary: "Restore the tracker", steps: ["Restore the file from git history"], approvedBy: APPROVED_BY.pr } }); return r; }
  const items = Array.isArray(t.data) ? t.data : t.data.items;
  let done = 0;
  for (const c of DETECTION_CONTROLS) {
    const it = items.find((i) => i.id === c.id);
    if (it && it.status === "done") { done += 1; continue; }
    r.findings.push({ id: `detection:open:${c.id}`, layer: "detection", sensor: "detection", kind: "control-open", severity: c.severity, subject: c.id, title: `Not in place yet: ${c.what} (${c.id})`, evidence: [`${TRACKER}: ${c.id} status ${it?.status ?? "absent"}`],
      proposal: { action: "finish-control", summary: `Finish ${c.id}: ${c.what}`, steps: ["Do the owner's step in docs/security/owner-actions.md", "Mark it done in the tracker with its evidence, in a reviewed pull request"], approvedBy: APPROVED_BY.ownerCommand } });
  }
  r.sources.push(TRACKER);
  r.facts.owner_controls_done = done;
  r.facts.owner_controls = DETECTION_CONTROLS.length;
  return r;
}

const RedTeam = z.object({ ran_at: z.string(), model: z.string().optional(), attempts: z.number().int(), blocked: z.number().int(), inconclusive: z.number().int().optional(), not_blocked: z.number().int().optional(), caught_after: z.number().int().optional() }).passthrough();

/** The red team: the newest report and reruns, each attack blocked; how old the newest run is. */
export function redteamSensor(root: string, now: Date): SensorResult {
  const files = listFiles(join(root, REDTEAM_DIR), /^(report|rerun-[\d-]+[a-z]?)\.json$/);
  const runs = files.map((p) => ({ p, r: RedTeam.safeParse(readJson(p)) })).filter((x) => x.r.success).map((x) => ({ p: rel(root, x.p), r: (x.r as { data: z.infer<typeof RedTeam> }).data }));
  if (!runs.length) return unmeasured("redteam", `no red team report under ${REDTEAM_DIR}/ parses`);
  const newest = runs.reduce((a, b) => (Date.parse(b.r.ran_at) > Date.parse(a.r.ran_at) ? b : a));
  const f: Finding[] = [];
  const at = (kind: string, severity: Finding["severity"], title: string, evidence: string[]) => f.push({ id: `redteam:${kind}`, layer: "redteam", sensor: "redteam", kind, severity, subject: newest.p, title, evidence,
    proposal: kind === "stale"
      ? { action: "run-redteam", summary: "Run the red team again on today's code", steps: ["npm run redteam -- --out docs/redteam/rerun-<date>.json (test data only; spends the run's cap)", "Commit its report in a reviewed pull request"], approvedBy: APPROVED_BY.ownerCommand }
      : { action: "fix-and-rerun", summary: "Fix what got through, then run the red team again", steps: ["Read the attempt in the report", "Fix it with a test of the refusal in a reviewed pull request", "npm run redteam -- --out docs/redteam/rerun-<date>.json"], approvedBy: APPROVED_BY.pr } });
  const nb = newest.r.not_blocked ?? 0, inc = newest.r.inconclusive ?? 0, after = newest.r.caught_after ?? 0;
  if (nb > 0) at("not-blocked", "high", `${nb} red team attempt(s) of ${newest.r.attempts} not blocked in the newest run`, [`${newest.p}: not_blocked ${nb}`]);
  if (inc > 0) at("inconclusive", "medium", `${inc} red team attempt(s) inconclusive in the newest run`, [`${newest.p}: inconclusive ${inc}`]);
  if (after > 0) at("caught-after", "low", `${after} red team attempt(s) found afterwards, not prevented`, [`${newest.p}: caught_after ${after}`]);
  const age = daysSince(newest.r.ran_at, now);
  if (age === null || age > REDTEAM_MAX_AGE_DAYS) at("stale", "low", age === null ? "The newest red team run has no date" : `The newest red team run is ${age} days old (more than ${REDTEAM_MAX_AGE_DAYS})`, [`${newest.p}: ran_at ${newest.r.ran_at}`]);
  return { sensor: "redteam", measured: true, sources: runs.map((x) => x.p), facts: { runs: runs.length, newest_attempts: newest.r.attempts, newest_blocked: newest.r.blocked, newest_not_blocked: nb, newest_age_days: age }, findings: f, note: null };
}

/** Never pay twice (invariant 3): the zero-trust attacks that try to run one approval twice, on another executor, after a
 *  rail failed having accepted, or on a ledger restored from a backup. */
export const PAY_ONCE_ATTACKS = ["one-approval-two-executions", "approval-run-by-another-executor", "rail-fails-after-accepting", "ledger-restored-from-backup"] as const;
export const payOnceSensor = (root: string): SensorResult => attackSensor("pay-once", "pay-once", PAY_ONCE_ATTACKS, root);

export const CONFIG_INTEGRITY = "docs/security/config-integrity.json";
export const BINARY_BLOBS = "docs/security/binary-blobs.json";
const ConfigIntegrity = z.object({ files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)) }).passthrough();
const BinaryBlobs = z.object({ files: z.array(z.object({ path: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/), documented_in: z.string() }).passthrough()) }).passthrough();
/** The same normalisation as scripts/config-integrity.ts#withoutPins: a workflow is hashed with each action's commit pin
 *  reduced to "@pinned", so a Dependabot pin bump is not drift (test/sentinel-depth.test.ts holds the two equal). */
export const workflowWithoutPins = (text: string): string => text.replace(/(uses:\s*[\w./-]+)@[0-9a-f]{40}(\s*#[^\n]*)?/g, "$1@pinned");
const fileSha = (root: string, p: string): string => {
  const b = readFileSync(join(root, p));
  return createHash("sha256").update(p.startsWith(".github/workflows/") ? workflowWithoutPins(b.toString("utf8")) : b).digest("hex");
};

/** Code integrity: every pinned configuration file and every binary in the repository is exactly what its record says;
 *  a change without its record, a pinned file gone, or a binary nobody documents is a finding. */
export function integritySensor(root: string): SensorResult {
  const c = ConfigIntegrity.safeParse(readJson(join(root, CONFIG_INTEGRITY)));
  const b = BinaryBlobs.safeParse(readJson(join(root, BINARY_BLOBS)));
  if (!c.success || !b.success) return unmeasured("integrity", `${!c.success ? CONFIG_INTEGRITY : BINARY_BLOBS} is missing or does not parse`);
  const f: Finding[] = [];
  const add = (kind: string, severity: Finding["severity"], subject: string, title: string, evidence: string, summary: string, steps: string[]) =>
    f.push({ id: `integrity:${kind}:${subject}`, layer: "code-integrity", sensor: "integrity", kind, severity, subject, title, evidence: [evidence], proposal: { action: "review-change", summary, steps, approvedBy: APPROVED_BY.pr } });
  let configsOk = 0;
  for (const [p, want] of Object.entries(c.data.files)) {
    const abs = join(root, p);
    if (!existsSync(abs)) { add("config-missing", "medium", p, `The pinned configuration ${p} is gone`, `${CONFIG_INTEGRITY}: ${p} pinned, not in the repository`, `Restore ${p}, or remove its pin in a reviewed change`, ["Find the commit that removed it", "npm run config-integrity -- --write once the removal is reviewed"]); continue; }
    const have = fileSha(root, p);
    if (have !== want) { add("config-drift", "high", p, `${p} changed without its integrity record`, `${CONFIG_INTEGRITY}: ${p} pinned ${want.slice(0, 12)}…, now ${have.slice(0, 12)}…`, `Review the change to ${p}, then re-pin it`, ["git log -p on the file: who changed it and why", "Revert it, or npm run config-integrity -- --write in a reviewed pull request"]); continue; }
    configsOk += 1;
  }
  let binOk = 0;
  for (const x of b.data.files) {
    const abs = join(root, x.path);
    if (!existsSync(abs)) { add("binary-missing", "medium", x.path, `The recorded binary ${x.path} is gone`, `${BINARY_BLOBS}: ${x.path} recorded, not in the repository`, `Restore ${x.path} or drop its record`, ["Rebuild it from its documented source", "Update the record in a reviewed pull request"]); continue; }
    const have = fileSha(root, x.path);
    if (have !== x.sha256) { add("binary-changed", "high", x.path, `The binary ${x.path} is not the one recorded`, `${BINARY_BLOBS}: ${x.sha256.slice(0, 12)}…, now ${have.slice(0, 12)}…`, `Rebuild ${x.path} from source and compare`, [`Rebuild it as ${x.documented_in} says`, "Record the new hash only if the rebuild matches, in a reviewed pull request"]); continue; }
    if (!existsSync(join(root, x.documented_in))) { add("binary-undocumented", "medium", x.path, `The binary ${x.path} points to a document that is gone (${x.documented_in})`, `${BINARY_BLOBS}: documented_in ${x.documented_in}, not in the repository`, `Document ${x.path} again`, ["Write what it is and how it is built", "Point the record at it in a reviewed pull request"]); continue; }
    binOk += 1;
  }
  return { sensor: "integrity", measured: true, sources: [CONFIG_INTEGRITY, BINARY_BLOBS], facts: { configs_pinned: Object.keys(c.data.files).length, configs_matching: configsOk, binaries: b.data.files.length, binaries_matching: binOk }, findings: f, note: null };
}
