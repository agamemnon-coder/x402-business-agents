// The deploy gate (docs/security/code-transparency.md, "The deploy gate"): the one decision scripts/deploy.ts takes
// before any upload. It refuses to deploy unless ALL of these hold, and names every one that does not:
// - the tree is clean and the commit is on origin/main (as before: scripts/deploy.ts deployRefusal);
// - the commit is signed, and the signature verified (GitHub's verification of the commit, or git verify-commit);
// - the toolchain is the pinned one (Node from .nvmrc, wrangler and esbuild from worker/'s lockfile);
// - the bundle was built twice and both builds are identical, file for file;
// - each target's manifest is signed (Ed25519 + ML-DSA-65, the pinned code key), included in the log, for this
//   commit and target, and lists exactly the files of the bundle about to be uploaded.
// Pure: the facts are gathered by the caller (scripts/deploy.ts), so every refusal is tested without git or a network.
//
// Staged rollout (4 Dec 2026, docs/security/code-transparency.md "Staged until the key exists"): until the owner has made
// the code transparency key and committed its public file (docs/transparency/code/purser-code-transparency.pub.json),
// no manifest can be signed. Then, and only then, the gate is STAGED: the clean tree on main, the signed commit, the
// pinned toolchain and the reproducible double build are still required, the manifest checks are not, and the deploy
// says loudly that no manifest is signed or published. Once the public file is committed the full gate is mandatory,
// with no flag, variable or argument that skips it: the mode is read from the repository, nothing else.

import type { Verdict } from "./verify.js";

export interface GateFacts {
  /** scripts/deploy.ts deployRefusal's answer: null when the tree is clean and the commit on origin/main. */
  treeRefusal: string | null;
  /** Whether the commit's signature verified, and how that was checked (or why not). */
  signature: { verified: boolean; how: string };
  /** Why the toolchain may not build a release (build.ts toolchainRefusal), or null. */
  toolchainRefusal: string | null;
  /** The double build: how many builds, and their differences ([] when identical); null when none was made. */
  build: { builds: number; differences: string[] } | null;
  /** Per target: the record's verdict (verify.ts verifyRecord) and what differs between its manifest and the bundle. */
  manifests: { target: string; verdict: Verdict | null; bundleProblems: string[] }[];
}

/** Enforced once the code transparency key's public file is committed; staged before. */
export type CodeTransparencyMode = "enforced" | "staged";
export const codeTransparencyMode = (publicKeyCommitted: boolean): CodeTransparencyMode => (publicKeyCommitted ? "enforced" : "staged");

/** What a staged deploy says, loudly, every time. */
export const STAGED_WARNING = "CODE TRANSPARENCY IS STAGED: no code transparency key is committed yet (docs/transparency/code/purser-code-transparency.pub.json), so this deploy's code manifests are NOT signed and NOT published in Rekor, and no client can check the code against one. The clean tree on main, the signed commit and the reproducible double build were still required. Make the key (npm run code-transparency -- keygen) and commit its public file: from then on the full gate is mandatory.";

/**
 * The post-deploy code check's problems, by mode: errors that fail the deploy (enforced), or warnings (staged: no
 * manifest can be published yet, so "no manifest served" is the expected answer and fails nothing).
 */
export function codeCheckOutcome(mode: CodeTransparencyMode, problems: string[]): { errors: string[]; warnings: string[] } {
  if (mode === "enforced") return { errors: problems, warnings: [] };
  return { errors: [], warnings: problems.map((p) => `staged, no manifest published yet: ${p}`) };
}

/** Every reason not to deploy; [] when the deploy may go ahead. Staged: everything but the manifests. */
export function codeGateRefusals(f: GateFacts, mode: CodeTransparencyMode = "enforced"): string[] {
  const out: string[] = [];
  if (f.treeRefusal) out.push(f.treeRefusal);
  if (!f.signature.verified) out.push(`the commit's signature is not verified (${f.signature.how}): deploy only a signed commit`);
  if (f.toolchainRefusal) out.push(f.toolchainRefusal);
  if (!f.build) out.push("no reproducible build: the bundle must be built twice and compared");
  else if (f.build.builds < 2) out.push(`the bundle was built ${f.build.builds} time(s): it must be built twice and compared`);
  else if (f.build.differences.length) out.push(`the build is not reproducible: ${f.build.differences.length} difference(s) between two builds (${f.build.differences.slice(0, 3).join("; ")})`);
  if (mode === "staged") return out;
  if (!f.manifests.length) out.push("no code manifest: each target's manifest must be signed and published first");
  for (const m of f.manifests) {
    if (!m.verdict) out.push(`${m.target}: no code manifest published`);
    else if (!m.verdict.ok) out.push(`${m.target}: the code manifest is refused (${m.verdict.reason}: ${m.verdict.details.slice(0, 3).join("; ")})`);
    for (const p of m.bundleProblems) out.push(`${m.target}: ${p}`);
  }
  return out;
}

/** GitHub's answer about a commit (GET /repos/{repo}/commits/{sha}): whether its signature verified, and why not. */
export function githubSignature(body: unknown): { verified: boolean; how: string } {
  const v = (body as { commit?: { verification?: { verified?: unknown; reason?: unknown } } } | null)?.commit?.verification;
  if (!v || typeof v.verified !== "boolean") return { verified: false, how: "GitHub gave no verification for the commit" };
  return { verified: v.verified, how: `GitHub: ${typeof v.reason === "string" ? v.reason : v.verified ? "valid" : "unverified"}` };
}

/**
 * What Sentinel Guard records of a gate or a post-deploy check (src/guard/records.ts; its code-transparency-mismatch
 * detector): one event per target whose manifest was refused or does not match the bundle, or whose served code does
 * not match its manifest. Kind, code and target only. Staged (no key yet): nothing, since no manifest can exist.
 */
export function transparencyGuardEvents(f: Pick<GateFacts, "manifests"> | null, live: { target: string; problems: string[] }[], mode: CodeTransparencyMode): { kind: string; code: string; target: string }[] {
  if (mode === "staged") return [];
  const out: { kind: string; code: string; target: string }[] = [];
  for (const m of f?.manifests ?? []) {
    if (m.verdict && !m.verdict.ok) out.push({ kind: "code_transparency.refused", code: m.verdict.reason, target: m.target });
    else if (m.bundleProblems.length) out.push({ kind: "code_transparency.refused", code: "bundle_mismatch", target: m.target });
  }
  for (const l of live) if (l.problems.length) out.push({ kind: "transparency.mismatch", code: "live_mismatch", target: l.target });
  return out;
}
