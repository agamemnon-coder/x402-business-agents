// npm run secret-scan:artifacts -- [--allow <rules.json>] <file or directory>...
// Scans release archives, container images (docker save / OCI layout), logs and backups for credentials
// (src/ops/artifactSecrets.ts; master checklist P04-018). Directories are walked; archives are opened, nested ones
// too. Prints each finding redacted (never the value) and exits 1 on any that no allow rule accepts, or when nothing
// was given to scan. The release archive's accepted test values: security/policies/artifact-secrets-allow.json.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { scanArtifact, unaccepted, type AllowRule, type ArtifactFinding } from "../src/ops/artifactSecrets.js";

const AllowFile = z.object({
  format: z.literal("purser.artifact-secrets-allow/v1"),
  note: z.string().optional(),
  rules: z.array(z.object({ path: z.string().min(2), kind: z.string().min(1), reason: z.string().min(10) }).strict()),
}).strict();

function files(path: string): string[] {
  const s = statSync(path);
  if (s.isDirectory()) return readdirSync(path).sort().flatMap((n) => files(join(path, n)));
  return s.isFile() ? [path] : [];
}

const args = process.argv.slice(2).filter((a) => a !== "--");
const at = args.indexOf("--allow");
const rules: AllowRule[] = at >= 0 ? AllowFile.parse(JSON.parse(readFileSync(args[at + 1] ?? "", "utf8"))).rules : [];
const paths = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
if (paths.length === 0) {
  console.error("usage: npm run secret-scan:artifacts -- [--allow <rules.json>] <file or directory>...");
  process.exit(1);
}
const all = paths.flatMap(files);
const findings: ArtifactFinding[] = all.flatMap((f) => scanArtifact(f, readFileSync(f)));
const open = unaccepted(findings, rules);
for (const f of open) console.log(`${f.where}: ${f.kind}: ${f.excerpt}`);
console.log(`${all.length} file(s) scanned, ${findings.length} finding(s), ${findings.length - open.length} accepted by ${rules.length} rule(s), ${open.length} open`);
process.exit(open.length ? 1 : 0);
