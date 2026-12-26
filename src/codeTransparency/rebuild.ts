// The code that runs, built again by somebody else (master checklist P17-015; docs/security/code-transparency.md,
// "Built again elsewhere"). The deploy builds each Worker twice on one machine; that finds a build that is not
// deterministic, not a build machine that adds something. This takes the manifest the live site serves, checks its two
// signatures and its place in the public log, builds the commit it names from the public source on another machine, and
// compares every file by SHA-384 with what was signed.
//
// What it refuses before anything is built: a manifest that is not signed or not in the log, one of another site, a
// commit that is not on main, and a build input this repository does not know (a manifest must not steer a build).
import { BUILD_INPUTS, bundleAgainstManifest } from "./build.js";
import type { CodeLogRecord, ManifestFile } from "./manifest.js";
import { verifyRecord, type CodeTrust } from "./verify.js";

export interface RebuildPorts {
  /** Whether the commit is on origin's main branch. */
  onMain(commit: string): boolean;
  /** Builds the target at the commit with these public inputs, elsewhere, and answers with the bundle's files. */
  build(commit: string, inputs: Record<string, string>): ManifestFile[];
}

export interface RebuildResult { same: boolean; commit: string | null; files: number; problems: string[] }

export async function rebuildAndCompare(o: { record: CodeLogRecord; trust: CodeTrust; target: string; origin: string }, ports: RebuildPorts): Promise<RebuildResult> {
  const no = (commit: string | null, ...problems: string[]): RebuildResult => ({ same: false, commit, files: 0, problems });
  const v = await verifyRecord({ record: o.record, trust: o.trust });
  if (!v.ok) return no(null, `the manifest is refused (${v.reason}): ${v.details.join("; ")}`);
  const m = o.record.signed.manifest;
  if (m.target !== o.target || m.origin !== new URL(o.origin).origin) return no(m.git.commit, `the manifest is ${m.target}'s for ${m.origin}, not ${o.target}'s`);
  if (!ports.onMain(m.git.commit)) return no(m.git.commit, `commit ${m.git.commit.slice(0, 12)} is not on main: nothing is built from it`);
  const strange = Object.keys(m.build.inputs).filter((k) => !(BUILD_INPUTS as readonly string[]).includes(k));
  if (strange.length) return no(m.git.commit, `the manifest names build inputs this repository does not know: ${strange.join(", ")}`);
  const files = ports.build(m.git.commit, m.build.inputs);
  if (!files.length) return no(m.git.commit, "the build gave no files");
  const problems = bundleAgainstManifest(m, o.target, files, m.git.commit);
  return { same: problems.length === 0, commit: m.git.commit, files: files.length, problems };
}
