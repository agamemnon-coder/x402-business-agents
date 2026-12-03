// What the SLSA provenance of a release says it was built from (.github/workflows/release-verify.yml, job slsa; 3 Dec).
// slsa-verifier checks the signature, the builder, this repository and the ref, and prints the provenance it verified
// (--print-provenance, one in-toto statement per file). This script reads those statements and checks what
// slsa-verifier does not: that the commit the provenance names is the tag's commit, that the build was release.yml, and
// for a release built by hand (workflow_dispatch) that the run was for this tag.
//
// A release is built from its tag: on a tag push, or since 3 December by a workflow_dispatch run started on the tag
// itself (release.yml's gate refuses a run by hand from a branch), so the provenance names refs/tags/<tag> and the
// tag's commit. v1.6.1 and v1.7.0 are the exceptions, and the only ones: on 2 December they were built by runs by hand
// started on main (commit 31244f5, which contains both tags' commits), so their provenance names refs/heads/main and
// main's commit, not the tag. They are verified for main, with that commit, the run's own input (inputs.tag) and the
// tag's commit pinned below; the tarball's bytes are tied to the tag by the reproduce job (a rebuild from the tag).
//
// Plain TypeScript with node: built-ins only, so Node runs it as it is (type stripping, Node 22.18 and later):
//   node scripts/release-provenance.ts source v1.7.0              # slsa-verifier's source flag for this release
//   TAG=v1.7.0 TAG_COMMIT=<sha> REPO=<owner/repo> node scripts/release-provenance.ts check verified.jsonl
// check exits 0 with a one-line summary, or 1 with the problems.
import { readFileSync } from "node:fs";
import process from "node:process";

/** The releases built by hand from main, before the gate refused that: the run's commit and the tag's commit. */
export const BUILT_BY_DISPATCH_FROM_MAIN: Readonly<Record<string, { workflowCommit: string; tagCommit: string }>> = {
  "v1.6.1": { workflowCommit: "31244f541d87217abb92e152c5ecc1bade1b60fe", tagCommit: "c1d52d7df59f6897320ae0d9ff4fd93b3e4750e2" },
  "v1.7.0": { workflowCommit: "31244f541d87217abb92e152c5ecc1bade1b60fe", tagCommit: "43a423c87acb009fc335b2c35c626cecdf0b639d" },
};
const ENTRY_POINT = ".github/workflows/release.yml";
const BUILDER = "https://github.com/slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@refs/tags/v";

/** slsa-verifier's source flag: the tag for every release but the two built from main. */
export function sourceFlag(tag: string): string {
  return Object.hasOwn(BUILT_BY_DISPATCH_FROM_MAIN, tag) ? "--source-branch=main" : `--source-tag=${tag}`;
}

/** The fields of a verified SLSA v0.2 statement this check reads. */
interface Statement {
  predicateType?: string;
  subject?: { name?: string }[];
  predicate?: {
    builder?: { id?: string };
    invocation?: {
      configSource?: { uri?: string; digest?: { sha1?: string }; entryPoint?: string };
      environment?: { github_event_name?: string; github_ref?: string; github_event_payload?: { inputs?: { tag?: unknown } | null } };
    };
  };
}

export interface ProvenanceResult { problems: string[]; summary: string }

/** What the verified statements say against the tag: problems (refuse) and a summary line for the job summary. */
export function checkProvenance(o: { tag: string; tagCommit: string; repo: string; statements: Statement[] }): ProvenanceResult {
  const { tag, tagCommit, repo } = o;
  const problems: string[] = [];
  const pinned = Object.hasOwn(BUILT_BY_DISPATCH_FROM_MAIN, tag) ? BUILT_BY_DISPATCH_FROM_MAIN[tag] : undefined;
  const ref = pinned ? "refs/heads/main" : `refs/tags/${tag}`;
  const commit = pinned ? pinned.workflowCommit : tagCommit;
  if (!/^[0-9a-f]{40}$/.test(tagCommit)) problems.push(`no commit for the tag ${tag}`);
  if (pinned && tagCommit !== pinned.tagCommit) problems.push(`${tag} is at ${tagCommit.slice(0, 12)}, not ${pinned.tagCommit.slice(0, 12)} as when it was built`);
  if (o.statements.length === 0) problems.push("slsa-verifier printed no provenance");
  const names = new Set<string>();
  for (const s of o.statements) {
    const inv = s.predicate?.invocation, env = inv?.environment, src = inv?.configSource;
    for (const sub of s.subject ?? []) if (sub.name) names.add(sub.name);
    const where = (s.subject ?? []).map((x) => x.name).join(", ") || "a statement";
    if (s.predicateType !== "https://slsa.dev/provenance/v0.2") problems.push(`${where}: predicate ${s.predicateType ?? "missing"}, not SLSA provenance v0.2`);
    if (!s.predicate?.builder?.id?.startsWith(BUILDER)) problems.push(`${where}: built by ${s.predicate?.builder?.id ?? "no builder"}, not the SLSA generic generator`);
    if (src?.entryPoint !== ENTRY_POINT) problems.push(`${where}: built by ${src?.entryPoint ?? "no workflow"}, not ${ENTRY_POINT}`);
    if (src?.uri !== `git+https://github.com/${repo}@${ref}`) problems.push(`${where}: source ${src?.uri ?? "missing"}, not ${repo}@${ref}`);
    if (src?.digest?.sha1 !== commit) problems.push(`${where}: built at ${src?.digest?.sha1 ?? "no commit"}, not ${pinned ? "the run's commit" : "the tag's commit"} ${commit}`);
    const event = env?.github_event_name, input = env?.github_event_payload?.inputs?.tag;
    if (pinned ? event !== "workflow_dispatch" : event !== "push" && event !== "workflow_dispatch") problems.push(`${where}: started by ${event ?? "no event"}`);
    if (event === "workflow_dispatch" && input !== tag) problems.push(`${where}: a run by hand for ${typeof input === "string" ? input : "no tag"}, not ${tag}`);
  }
  for (const f of [`x402-business-agents-${tag}.tar.gz`, `x402-business-agents-${tag}.sbom.cdx.json`]) {
    if (!names.has(f)) problems.push(`no verified provenance for ${f}`);
  }
  const summary = pinned
    ? `${tag}: PASSED, built by workflow_dispatch from refs/heads/main at ${commit.slice(0, 7)} for ${tag} (not from a tag push): the provenance names main's commit, which contains the tag's commit ${tagCommit.slice(0, 7)}; the tarball is tied to the tag by the reproducible build`
    : `${tag}: PASSED, built from refs/tags/${tag} at the tag's commit ${tagCommit.slice(0, 7)}`;
  return { problems: [...new Set(problems)], summary };
}

/** slsa-verifier's --print-provenance output: one JSON statement per line. */
export function parseStatements(text: string): Statement[] {
  return text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as Statement);
}

if (process.argv[1]?.endsWith("release-provenance.ts")) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "source" && arg) {
    console.log(sourceFlag(arg));
  } else if (cmd === "check" && arg) {
    const { problems, summary } = checkProvenance({
      tag: process.env.TAG ?? "", tagCommit: process.env.TAG_COMMIT ?? "", repo: process.env.REPO ?? "",
      statements: parseStatements(readFileSync(arg, "utf8")),
    });
    for (const p of problems) console.log(`::error title=SLSA provenance::${p}`);
    if (problems.length) process.exit(1);
    console.log(summary);
  } else {
    console.error("usage: release-provenance.ts source <tag> | check <verified.jsonl>");
    process.exit(2);
  }
}
