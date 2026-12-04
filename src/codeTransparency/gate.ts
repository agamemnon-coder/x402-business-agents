// The deploy gate (docs/security/code-transparency.md, "The deploy gate"): the one decision scripts/deploy.ts takes
// before any upload. It refuses to deploy unless ALL of these hold, and names every one that does not:
// - the tree is clean and the commit is on origin/main (as before: scripts/deploy.ts deployRefusal);
// - the commit is signed, and the signature verified (GitHub's verification of the commit, or git verify-commit);
// - the toolchain is the pinned one (Node from .nvmrc, wrangler and esbuild from worker/'s lockfile);
// - the bundle was built twice and both builds are identical, file for file;
// - each target's manifest is signed (Ed25519 + ML-DSA-65, the pinned code key), included in the log, for this
//   commit and target, and lists exactly the files of the bundle about to be uploaded.
// Pure: the facts are gathered by the caller (scripts/deploy.ts), so every refusal is tested without git or a network.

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

/** Every reason not to deploy; [] when the deploy may go ahead. */
export function codeGateRefusals(f: GateFacts): string[] {
  const out: string[] = [];
  if (f.treeRefusal) out.push(f.treeRefusal);
  if (!f.signature.verified) out.push(`the commit's signature is not verified (${f.signature.how}): deploy only a signed commit`);
  if (f.toolchainRefusal) out.push(f.toolchainRefusal);
  if (!f.build) out.push("no reproducible build: the bundle must be built twice and compared");
  else if (f.build.builds < 2) out.push(`the bundle was built ${f.build.builds} time(s): it must be built twice and compared`);
  else if (f.build.differences.length) out.push(`the build is not reproducible: ${f.build.differences.length} difference(s) between two builds (${f.build.differences.slice(0, 3).join("; ")})`);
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
