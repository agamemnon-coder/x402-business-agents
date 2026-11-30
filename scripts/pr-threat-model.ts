// The pull request threat-model gate (ASVS 4.0.3 V1.1.2; .github/workflows/threat-model.yml): every pull request's
// description has a "## Threat model" section that is filled in, and one that touches the security-sensitive code
// cannot answer "None". It reads the description from PR_BODY and the changed files from the file CHANGED_FILES names
// (one path per line), both untrusted text, never run. Run: PR_BODY=... CHANGED_FILES=files.txt npx tsx scripts/pr-threat-model.ts
import { readFileSync } from "node:fs";
import process from "node:process";

const BEGIN = "# BEGIN security-sensitive", END = "# END security-sensitive";

/**
 * The security-sensitive paths, read from .github/CODEOWNERS (its one list, between "# BEGIN security-sensitive" and
 * "# END security-sensitive"): where a change can alter who may do what, what is trusted, what moves money or what
 * leaves the system, so its threat model is never "None". Each is relative to the root; a directory ends with "/".
 * A line the gate cannot read exactly (no leading "/", a wildcard, no owner) is an error, never skipped.
 */
export function codeownersSensitivePaths(codeowners: string): string[] {
  const lines = codeowners.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim());
  const from = lines.indexOf(BEGIN), to = lines.indexOf(END);
  if (from < 0 || to < from) throw new Error(`CODEOWNERS has no "${BEGIN}" ... "${END}" block`);
  const paths: string[] = [];
  for (const line of lines.slice(from + 1, to)) {
    if (!line || line.startsWith("#")) continue;
    const m = /^\/([^\s*?[\]!\\]+)\s+@\S+/.exec(line);
    if (!m) throw new Error(`CODEOWNERS, security-sensitive block: cannot read "${line}" (a path from the root, no wildcards, then its owner)`);
    paths.push(m[1]!);
  }
  if (!paths.length) throw new Error("CODEOWNERS: the security-sensitive block lists no path");
  return paths;
}

/** The gate's list: every security-sensitive path CODEOWNERS names. */
export const SENSITIVE_PATHS: string[] = codeownersSensitivePaths(readFileSync(new URL("../.github/CODEOWNERS", import.meta.url), "utf8"));

/** Whether a changed file is one of the paths (a directory covers everything under it). */
export const isSensitive = (f: string, paths: string[] = SENSITIVE_PATHS) => paths.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));
const sensitive = (f: string) => isSensitive(f);

/** What is wrong with a pull request's threat model; empty when it passes. */
export function threatModelProblems(body: string, files: string[]): string[] {
  const text = body.replace(/\r\n/g, "\n");
  const m = /^## Threat model[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text);
  if (!m) return ['the description has no "## Threat model" section (.github/pull_request_template.md)'];
  let said = m[1]!;
  for (let prev = ""; prev !== said; ) { prev = said; said = said.replace(/<!--[\s\S]*?-->/g, ""); }
  said = said.replace(/<!--[\s\S]*$/, "").trim(); // an unclosed comment hides the rest, as it does on GitHub
  if (said.length < 4) return ['the "## Threat model" section is empty: say what this change could let someone do, and what stops it, or "None: <why>"'];
  const touched = files.filter(sensitive);
  if (/^none\b/i.test(said) && touched.length) return [`this change touches security-sensitive code (${touched.slice(0, 5).join(", ")}), so its threat model cannot be "None"`];
  return [];
}

if (process.argv[1]?.endsWith("pr-threat-model.ts")) {
  const files = readFileSync(process.env.CHANGED_FILES ?? "/dev/null", "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  const problems = threatModelProblems(process.env.PR_BODY ?? "", files);
  for (const p of problems) console.log(`::error title=Threat model::${p}`);
  if (problems.length) process.exit(1);
  console.log("threat model: present");
}
