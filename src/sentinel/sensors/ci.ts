// CI's security posture, read from the workflows themselves (.github/workflows/*.yml), counted the way /security counts
// them (src/redesign/securityEvidence.ts supplyChain; test/purser-security.test.ts holds the two counts equal):
//   an action not pinned to a commit SHA (the SLSA generator alone by its release tag, the owner's decision) is critical;
//   a pinned action without its version comment is low (one finding for all);
//   a Linux job whose first step is not Harden-Runner is high (a Windows job is exempt: Harden-Runner does not run there);
//   jobs whose Harden-Runner audits egress instead of blocking it are low (one finding for all, with the count);
//   a workflow with no top-level `permissions:` (so the token's default applies) is medium.

import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "yaml";
import type { Finding, SensorResult } from "../types.js";
import { APPROVED_BY, listFiles } from "./util.js";

export const WORKFLOWS_DIR = ".github/workflows";
export const SLSA_GENERATOR = "slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml";

type Step = { uses?: string; with?: Record<string, unknown> };
type Job = { "runs-on"?: unknown; steps?: Step[]; uses?: string };

export interface CiCounts { actions: number; pinned: number; withComment: number; hardened: number; jobs: number; jobsWithSteps: number; blocking: number; auditing: number; workflows: number }

export function ciSensor(root: string): SensorResult {
  const files = listFiles(join(root, WORKFLOWS_DIR), /\.ya?ml$/);
  const f: Finding[] = [];
  const c: CiCounts = { actions: 0, pinned: 0, withComment: 0, hardened: 0, jobs: 0, jobsWithSteps: 0, blocking: 0, auditing: 0, workflows: files.length };
  const noComment: string[] = [], auditing: string[] = [];
  for (const path of files) {
    const name = basename(path), text = readFileSync(path, "utf8");
    // The `uses:` lines as written (with their comment), as supplyChain counts them.
    for (const m of text.matchAll(/^\s*(?:-\s+)?uses:\s*([^\s#]+)(.*)$/gm)) {
      const u = m[1]!;
      if (u.startsWith("./") || u.startsWith("docker://")) continue;
      c.actions++;
      if (u.startsWith("step-security/harden-runner@")) c.hardened++;
      if (/@[0-9a-f]{40}$/.test(u)) {
        c.pinned++;
        if (/#\s*v\d/.test(m[2] ?? "")) c.withComment++; else noComment.push(`${name}: ${u}`);
      } else if (!(u.startsWith(`${SLSA_GENERATOR}@`) && /@v\d+\.\d+\.\d+$/.test(u))) {
        f.push({ id: `ci-unpinned:${name}:${u}`, layer: "supply-chain", sensor: "ci", kind: "action-unpinned", severity: "critical", subject: `${name}: ${u}`, title: `${name} uses ${u}, not pinned to a commit SHA`, evidence: [`${WORKFLOWS_DIR}/${name}: uses: ${u}`], proposal: { action: "pin-action", summary: `Pin ${u.split("@")[0]} to the commit of its release, with the version as a comment`, steps: ["Look up the release's commit SHA on the action's repository", "Replace the tag with the SHA and add # vX.Y.Z, in a reviewed pull request"], approvedBy: APPROVED_BY.pr } });
      }
    }
    c.jobs += (text.match(/^\s+runs-on:/gm) ?? []).length;
    let wf: { permissions?: unknown; jobs?: Record<string, Job> };
    try { wf = parse(text) as typeof wf; } catch { continue; }
    if (wf.permissions === undefined) f.push({ id: `ci-permissions:${name}`, layer: "supply-chain", sensor: "ci", kind: "workflow-permissions", severity: "medium", subject: name, title: `${name} sets no top-level permissions: its jobs get the token's default`, evidence: [`${WORKFLOWS_DIR}/${name}: no permissions: at the top`], proposal: { action: "least-permissions", summary: "Set permissions: {} at the top and the least each job needs", steps: ["Add permissions: {} and per-job permissions in a reviewed pull request"], approvedBy: APPROVED_BY.pr } });
    for (const [job, j] of Object.entries(wf.jobs ?? {})) {
      if (!Array.isArray(j.steps)) continue;
      c.jobsWithSteps++;
      if (/windows|macos/i.test(String(j["runs-on"] ?? ""))) continue;
      const first = j.steps[0];
      if (!first?.uses?.startsWith("step-security/harden-runner@")) {
        f.push({ id: `ci-unhardened:${name}:${job}`, layer: "supply-chain", sensor: "ci", kind: "job-unhardened", severity: "high", subject: `${name} ${job}`, title: `${name}'s job ${job} does not start with Harden-Runner`, evidence: [`${WORKFLOWS_DIR}/${name}: jobs.${job}.steps[0] is ${first?.uses ?? "a run step"}`], proposal: { action: "harden-job", summary: "Start the job with Harden-Runner, egress blocked but for the hosts it lists", steps: ["Add step-security/harden-runner (pinned) as its first step with egress-policy: block and its allowed-endpoints, in a reviewed pull request"], approvedBy: APPROVED_BY.pr } });
        continue;
      }
      if (String(first.with?.["egress-policy"]) === "block") c.blocking++;
      else { c.auditing++; auditing.push(`${name} ${job}`); }
    }
  }
  if (noComment.length) f.push({ id: "ci-version-comment", layer: "supply-chain", sensor: "ci", kind: "action-no-version-comment", severity: "low", subject: "pinned actions", title: `${noComment.length} pinned action(s) without their version as a comment`, evidence: noComment.slice(0, 10), proposal: { action: "comment-version", summary: "Add # vX.Y.Z after each SHA, so a reviewer sees what it is", steps: ["Add the comments in a reviewed pull request"], approvedBy: APPROVED_BY.pr } });
  if (auditing.length) f.push({ id: "ci-egress-audit", layer: "supply-chain", sensor: "ci", kind: "egress-audit", severity: "low", subject: "Harden-Runner egress", title: `${auditing.length} of ${c.blocking + c.auditing} hardened jobs audit outbound traffic instead of blocking it`, evidence: [`auditing: ${auditing.slice(0, 12).join("; ")}${auditing.length > 12 ? "; …" : ""}`, "blocking is the rule for every job that releases, publishes, deploys or holds a model key (test/ci-workflows.test.ts)"], proposal: { action: "block-egress", summary: "Move the auditing jobs to egress-policy: block, each with the hosts its audit log shows", steps: ["Read each job's Harden-Runner insights for the hosts it calls", "Switch it to block with those hosts listed, one host:443 per line, in a reviewed pull request"], approvedBy: APPROVED_BY.pr } });
  return {
    sensor: "ci", measured: files.length > 0, sources: files.map((p) => `${WORKFLOWS_DIR}/${basename(p)}`),
    facts: { workflows: c.workflows, actions: c.actions, pinned_by_sha: c.pinned, with_version_comment: c.withComment, harden_runner_steps: c.hardened, jobs: c.jobs, jobs_blocking_egress: c.blocking, jobs_auditing_egress: c.auditing },
    findings: f, note: files.length ? null : `no workflow under ${WORKFLOWS_DIR}`,
  };
}
