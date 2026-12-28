// npm run secret-scan:artifacts -- [--allow <rules.json>] <file or directory>...
// Scans release archives, container images (docker save / OCI layout), logs and backups for credentials
// (src/ops/artifactSecrets.ts; master checklist P04-018). Directories are walked; archives are opened, nested ones
// too. Prints each finding redacted (never the value) and exits 1 on any that no allow rule accepts, or when nothing
// was given to scan. The release archive's accepted test values: security/policies/artifact-secrets-allow.json.
// A file over 512 MiB (the 8 GB workstation image, a disk image) is read as a stream (src/ops/streamSecrets.ts), a window
// at a time, instead of in memory; --stream reads every file that way.
//
// Before a container image is published (.github/workflows/workstation-image.yml; src/ops/imageSecrets.ts):
//   ... -- --image <oci-archive.tar> --base-layers <the base's diff ids, JSON> --rpm-digests <rpm's file hashes> --allow <rules.json>
// reads every layer of the archive; the base's own layers and files exactly as Fedora ships them are counted, anything
// else in our layers stops it.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { scanArtifact, unaccepted, type AllowRule, type ArtifactFinding } from "../src/ops/artifactSecrets.js";
import { imageLayers, judgeImage, rpmDigests } from "../src/ops/imageSecrets.js";
import { scanFileStream } from "../src/ops/streamSecrets.js";

const STREAM_OVER = 512 * 1024 * 1024;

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

/** --image: one OCI archive, judged by layer. Exit 0 only when nothing in our own layers is open. */
async function image(argv: string[]): Promise<number> {
  const opt = (n: string): string => { const v = argv[argv.indexOf(n) + 1]; if (!argv.includes(n) || !v) throw new Error(`${n} is missing`); return v; };
  const file = opt("--image");
  const member = (path: string) => execFileSync("tar", ["-xOf", file, "--occurrence=1", path], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const names = execFileSync("tar", ["-tf", file], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).split("\n");
  const layers = imageLayers(member, names, z.array(z.string()).parse(JSON.parse(readFileSync(opt("--base-layers"), "utf8"))));
  const rpm = rpmDigests(readFileSync(opt("--rpm-digests"), "utf8"));
  const imageRules = AllowFile.parse(JSON.parse(readFileSync(opt("--allow"), "utf8"))).rules;
  // An image holds a layer (gzip, tar) and what lies in it: two levels more than a release archive.
  const v = judgeImage(await scanFileStream(file, { hashes: true, maxDepth: 6 }), layers, rpm, imageRules);
  for (const f of v.open) console.log(`${f.where.split("!/").slice(1).join("!/")}: ${f.kind}: ${f.kind.startsWith("unscannable") ? f.excerpt : "[REDACTED]"}`);
  console.log(`${layers.own.size} layer(s) of ours and ${layers.base.size} of the base read; ${v.open.length} open, ${v.accepted} accepted by a rule, ${v.published} in files as Fedora ships them, ${v.base} in the base's layers`);
  return v.open.length ? 1 : 0;
}

if (process.argv.includes("--image")) {
  try { process.exit(await image(process.argv.slice(2))); } catch (e) { console.error(`the image was not scanned: ${(e as Error).message}`); process.exit(2); }
}

const streamAll = process.argv.includes("--stream");
const args = process.argv.slice(2).filter((a) => a !== "--" && a !== "--stream");
const at = args.indexOf("--allow");
const rules: AllowRule[] = at >= 0 ? AllowFile.parse(JSON.parse(readFileSync(args[at + 1] ?? "", "utf8"))).rules : [];
const paths = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
if (paths.length === 0) {
  console.error("usage: npm run secret-scan:artifacts -- [--stream] [--allow <rules.json>] <file or directory>...");
  process.exit(1);
}
const all = paths.flatMap(files);
const findings: ArtifactFinding[] = [];
for (const f of all) findings.push(...(streamAll || statSync(f).size > STREAM_OVER ? await scanFileStream(f) : scanArtifact(f, readFileSync(f))));
const open = unaccepted(findings, rules);
for (const f of open) console.log(`${f.where}: ${f.kind}: ${f.excerpt}`);
console.log(`${all.length} file(s) scanned, ${findings.length} finding(s), ${findings.length - open.length} accepted by ${rules.length} rule(s), ${open.length} open`);
process.exit(open.length ? 1 : 0);
