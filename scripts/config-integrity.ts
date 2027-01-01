// npm run config-integrity [-- --write | --at <git ref>]: the integrity of every security-relevant configuration
// (ASVS 4.0.3 V14.1.5, Level 3; 5 December 2026). A manifest, docs/security/config-integrity.json, holds the SHA-256 of
// each file that sets who may do what, what is trusted, what is deployed and how: the Workers' wrangler configs, the
// CI and release workflows, CODEOWNERS, the policy and the crypto-agility switch, the threat-model and change-ticket
// gates, the dependency pins, the code-scan baseline, and since 1 January 2027 every file that starts or steers an
// editor, an AI tool or npm (scripts/workshop-doors.ts, STEERS) with the AI review's rules. An administrator verifies them three ways:
//   - in a checkout:           npm run config-integrity          (every file against the manifest; exit 1 on a change)
//   - against a deployed build: npm run config-integrity -- --at <commit>
//                               (the manifest as it was at the commit the live /health and /v1/health report, the
//                               deploy's stamp, scripts/deploy.ts; any file changed since that commit is named)
//   - in review:               the manifest is in CODEOWNERS' security-sensitive block, so a change to any of these
//                               files changes the manifest in the same pull request, before a person's eyes.
// test/config-integrity.test.ts holds the manifest to the files.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { STEERS } from "./workshop-doors.js";

export const MANIFEST = "docs/security/config-integrity.json";

/** The security-relevant configuration, files and folders (a folder: every file directly in it). */
export const CONFIG_PATHS = [
  "cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc", "worker/wrangler.jsonc", "worker/wrangler.gateway.jsonc", "cloud/public/_headers",
  ".github/workflows/", ".github/CODEOWNERS", ".github/dependabot.yml", ".semgrep/purser.yml",
  "src/config/policy.ts", "src/config/cryptoAgility.ts", "src/config/agents.ts",
  "scripts/pr-threat-model.ts", "scripts/pr-change-ticket.ts", "scripts/deploy.ts", "docs/security/code-scan.json",
  // File by file, not by folder: a person's own .claude/settings.local.json is not a change of ours.
  ...Object.keys(STEERS), ".github/claude-security/", "scripts/workshop-doors.ts", "scripts/ai-review-comment.ts", "scripts/ai-refused.ts",
  "scripts/package-contents.ts", "scripts/sealed-reader.ts", ".github/sealed-reader/",
];
// Not here: package.json and the lockfiles, which Dependabot changes on its own; npm holds them by their integrity
// hashes and OSV-Scanner, npm audit and the SBOM check them. In a workflow, an action pinned by commit is hashed without
// its SHA and version comment, so Dependabot's pin bumps do not change the manifest (threat-model.yml's same exception);
// any other change to a workflow does.

export function configFiles(root = "."): string[] {
  const out: string[] = [];
  for (const p of CONFIG_PATHS) {
    if (p.endsWith("/")) { if (existsSync(`${root}/${p}`)) for (const f of readdirSync(`${root}/${p}`).sort()) out.push(`${p}${f}`); }
    else if (existsSync(`${root}/${p}`)) out.push(p);
  }
  return out;
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** A workflow's text with each `uses: owner/action@<sha> # <version>` pin reduced to `uses: owner/action@pinned`. */
export const withoutPins = (text: string) => text.replace(/(uses:\s*[\w./-]+)@[0-9a-f]{40}(\s*#[^\n]*)?/g, "$1@pinned");

export function manifestOf(root = "."): Record<string, string> {
  return Object.fromEntries(configFiles(root).map((f) => {
    const b = readFileSync(`${root}/${f}`);
    return [f, sha(f.startsWith(".github/workflows/") ? withoutPins(b.toString("utf8")) : b)];
  }));
}

/** Each difference between a manifest and the files: changed, added or missing. */
export function integrityProblems(want: Record<string, string>, have: Record<string, string>): string[] {
  const out: string[] = [];
  for (const f of [...new Set([...Object.keys(want), ...Object.keys(have)])].sort()) {
    if (!(f in have)) out.push(`${f}: missing`);
    else if (!(f in want)) out.push(`${f}: not in the manifest`);
    else if (want[f] !== have[f]) out.push(`${f}: changed (sha256 ${have[f]!.slice(0, 12)}, the manifest says ${want[f]!.slice(0, 12)})`);
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const have = manifestOf();
  const at = process.argv[process.argv.indexOf("--at") + 1];
  if (process.argv.includes("--write")) {
    writeFileSync(MANIFEST, `${JSON.stringify({ note: "npm run config-integrity -- --write (scripts/config-integrity.ts)", files: have }, null, 1)}\n`);
    console.log(`written: ${MANIFEST} (${Object.keys(have).length} files)`);
  } else {
    const ref = process.argv.includes("--at") && at && /^[0-9a-f]{7,40}$/.test(at) ? at : null;
    const text = ref ? execFileSync("git", ["show", `${ref}:${MANIFEST}`], { encoding: "utf8" }) : readFileSync(MANIFEST, "utf8");
    const problems = integrityProblems((JSON.parse(text) as { files: Record<string, string> }).files, have);
    for (const p of problems) console.log(p);
    if (problems.length) process.exit(1);
    console.log(`config-integrity: ${Object.keys(have).length} files match the manifest${ref ? ` of ${ref}` : ""}`);
  }
}
