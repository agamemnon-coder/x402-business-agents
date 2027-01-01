// npm run check-pack: packs this package as npm would publish it, unpacks the tarball in an empty temporary folder (no
// n8n-workflow anywhere above it) and loads every file its "n8n" section names, as n8n does: the node and the credential
// must load with no dependency installed and describe Purser's read-and-propose operations, the icon must be in the
// package, and nothing outside dist/, README.md, LICENSE and package.json may ship. Prints one JSON line; exits non-zero
// on any problem. Used by test/n8n-node.test.ts and the publish workflow (.github/workflows/publish.yml).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "n8n-nodes-purser-"));
const problems = [];
try {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const out = execFileSync(npm, ["pack", "--ignore-scripts=false", "--json", "--pack-destination", work, "--no-audit", "--no-fund", "--no-update-notifier"], { cwd: here, encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "inherit"] });
  const [packed] = JSON.parse(out.slice(out.indexOf("[")));
  const files = packed.files.map((f) => f.path).sort();
  for (const f of files) if (!/^(dist\/|README\.md$|LICENSE$|package\.json$)/.test(f)) problems.push(`ships ${f}`);
  execFileSync("tar", ["-xzf", join(work, packed.filename), "-C", work]);
  const pkgDir = join(work, "package");
  const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
  const load = createRequire(join(pkgDir, "package.json"));
  const instances = (f) => Object.values(load(join(pkgDir, f))).filter((C) => typeof C === "function").map((C) => new C());
  const node = pkg.n8n.nodes.flatMap(instances).find((n) => n.description);
  const cred = pkg.n8n.credentials.flatMap(instances).find((c) => c.name);
  if (!node || node.description.name !== "purser") problems.push("the node does not load as purser");
  if (!cred || cred.name !== "purserApi") problems.push("the credential does not load as purserApi");
  const icon = node?.description.icon?.replace(/^file:/, "");
  if (!icon || !existsSync(join(pkgDir, dirname(pkg.n8n.nodes[0]), icon))) problems.push(`the icon ${icon} is not next to the node`);
  const ops = (node?.description.properties ?? []).filter((p) => p.name === "operation").flatMap((p) => p.options.map((o) => `${o.routing.request.method} ${o.routing.request.url}`));
  if (!ops.length) problems.push("the node has no operations");
  if (ops.some((o) => /approve/i.test(o))) problems.push("an operation approves");
  console.log(JSON.stringify({ name: pkg.name, version: pkg.version, files, node: node?.description.name, credential: cred?.name, operations: ops.length, problems }));
} finally {
  rmSync(work, { recursive: true, force: true });
}
if (problems.length) process.exit(1);
