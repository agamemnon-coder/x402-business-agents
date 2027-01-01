// npm run check-pack (in packages/pq-webauthn or packages/pq-scan): packs the package as npm would publish it and checks
// the tarball as a stranger gets it, outside this repository:
//   - it ships only dist/ (JavaScript and type declarations, no source maps, no tests, no TypeScript sources),
//     README.md, CHANGELOG.md, LICENSE and package.json, under its size budget, with nothing that looks like a secret;
//   - package.json has types, sideEffects false, engines, every dependency pinned to an exact version, and no install
//     script; every file its exports, types and bin name is in the tarball;
//   - unpacked into node_modules/ of an empty temporary folder, with its dependencies copied from this repository's
//     install at exactly the pinned versions (nothing is downloaded), the README's runnable example (the first ```js
//     block after "<!-- example: run by check-pack -->") runs under plain node and prints what the README says, and each
//     bin runs through the symbolic link npm makes for it in node_modules/.bin.
// Prints one JSON line; exits non-zero on any problem. Used by the packages' tests and .github/workflows/publish.yml.
import { execFileSync, spawnSync } from "node:child_process";
import console from "node:console";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import process from "node:process";
import { join } from "node:path";

// What each package's README example must print, and the most it may weigh (bytes, gzipped tarball and unpacked).
const EXPECT = {
  "purser-pq-webauthn": { output: [/algorithm: 'ML-DSA-65'/, /ok: true/, /code: 'challenge-mismatch'/], maxTarball: 30_000, maxUnpacked: 100_000 },
  "purser-pq-scan": { bin: { files: { "repo/src/sign.js": 'crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);\n' }, args: ["repo", "--out", "pq-scan-out", "--json"], output: /"score": \{\s*"score": 0,/ }, output: [/^Score 50\/100 \(grade C\)/m, /post-quantum ML-DSA-65/, /classical +ECDSA P-256/, /^2 CBOM components, 1 SARIF result/m], maxTarball: 45_000, maxUnpacked: 150_000 },
};
const SECRETS = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bAKIA[0-9A-Z]{16}\b/, /\bnpm_[A-Za-z0-9]{36}\b/, /\bgh[pousr]_[A-Za-z0-9]{36}\b/, /\bsk-ant-[A-Za-z0-9_-]{20,}/, /\bsk_live_[A-Za-z0-9]{16,}/];
const ALLOWED = /^(dist\/.+\.(js|d\.ts)|README\.md|CHANGELOG\.md|LICENSE|package\.json)$/;

const here = process.cwd();
const work = mkdtempSync(join(tmpdir(), "purser-check-pack-"));
const problems = [];
let summary = {};
try {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  // Its own build runs before it is packed, also where scripts are off for what is installed (.npmrc).
  const out = execFileSync(npm, ["pack", "--ignore-scripts=false", "--json", "--pack-destination", work, "--no-audit", "--no-fund", "--no-update-notifier"], { cwd: here, encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "inherit"] });
  const [packed] = JSON.parse(out.slice(out.indexOf("[")));
  const want = EXPECT[packed.name];
  if (!want) throw new Error(`check-pack does not know ${packed.name}`);
  const files = packed.files.map((f) => f.path).sort();
  for (const f of files) if (!ALLOWED.test(f) || /\.test\.|(^|\/)test\//.test(f)) problems.push(`ships ${f}`);
  for (const f of ["README.md", "CHANGELOG.md", "LICENSE", "package.json"]) if (!files.includes(f)) problems.push(`does not ship ${f}`);
  if (packed.size > want.maxTarball) problems.push(`the tarball is ${packed.size} bytes, over ${want.maxTarball}`);
  if (packed.unpackedSize > want.maxUnpacked) problems.push(`unpacked it is ${packed.unpackedSize} bytes, over ${want.maxUnpacked}`);

  // Unpacked where npm would put it, in a folder with nothing of this repository above it.
  const app = join(work, "app");
  const dir = join(app, "node_modules", packed.name);
  mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-xzf", join(work, packed.filename), "-C", dir, "--strip-components=1"]);
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "app", private: true, type: "module" }));
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  for (const f of files) if (SECRETS.some((re) => re.test(readFileSync(join(dir, f), "utf8")))) problems.push(`${f} holds something that looks like a secret`);
  if (pkg.sideEffects !== false) problems.push("sideEffects is not false");
  if (!pkg.engines?.node) problems.push("no engines.node");
  if (!pkg.types) problems.push("no types");
  for (const s of ["preinstall", "install", "postinstall", "prepare"]) if (pkg.scripts?.[s]) problems.push(`has a ${s} script`);
  const named = [pkg.main, pkg.types, ...Object.values(pkg.bin ?? {}), ...Object.values(pkg.exports ?? {}).flatMap((e) => (typeof e === "string" ? [e] : Object.values(e)))];
  for (const f of named) if (!existsSync(join(dir, f))) problems.push(`package.json names ${f}, which is not in the tarball`);
  for (const b of Object.values(pkg.bin ?? {})) if (!readFileSync(join(dir, b), "utf8").startsWith("#!/usr/bin/env node\n")) problems.push(`the bin ${b} has no node shebang`);

  // Its dependencies, copied from this repository's install at exactly the pinned versions (and theirs, transitively).
  const copy = (deps, from, seen) => {
    for (const [name, version] of Object.entries(deps ?? {})) {
      if (!/^\d+\.\d+\.\d+$/.test(version)) { problems.push(`${name}@${version} is not pinned to one version`); continue; }
      if (seen.has(name)) continue;
      seen.add(name);
      // Found as node finds it (the node_modules folders up from `from`), not through its exports map.
      const src = (createRequire(join(from, "package.json")).resolve.paths(name) ?? []).map((d) => join(d, name)).find((d) => existsSync(join(d, "package.json")));
      if (!src) { problems.push(`${name} is not installed here`); continue; }
      const dep = JSON.parse(readFileSync(join(src, "package.json"), "utf8"));
      if (dep.version !== version) { problems.push(`${name}: ${version} pinned, ${dep.version} installed here`); continue; }
      cpSync(src, join(app, "node_modules", name), { recursive: true, dereference: true, filter: (p) => !p.includes(`${name}/node_modules`) });
      copy(dep.dependencies, src, seen);
    }
  };
  copy(pkg.dependencies, here, new Set());

  // The README's example, as it is in the tarball.
  const readme = readFileSync(join(dir, "README.md"), "utf8");
  const example = /<!-- example: run by check-pack -->\s*```js\n([\s\S]*?)```/.exec(readme)?.[1];
  let printed = "";
  if (!example) problems.push("the README has no example marked for check-pack");
  else {
    writeFileSync(join(app, "example.mjs"), example);
    printed = execFileSync(process.execPath, ["example.mjs"], { cwd: app, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    for (const re of want.output) if (!re.test(printed)) problems.push(`the README example did not print ${re}`);
  }
  // The bin as npm installs it: a symbolic link in node_modules/.bin, run by its name.
  for (const [name, file] of Object.entries(pkg.bin ?? {})) {
    if (!want.bin) { problems.push(`no check for the bin ${name}`); continue; }
    mkdirSync(join(app, "node_modules", ".bin"), { recursive: true });
    for (const [f, text] of Object.entries(want.bin.files ?? {})) { mkdirSync(join(app, f, ".."), { recursive: true }); writeFileSync(join(app, f), text); }
    chmodSync(join(dir, file), 0o755); // as npm does when it installs a bin
    symlinkSync(join("..", packed.name, file), join(app, "node_modules", ".bin", name));
    const r = spawnSync(join(app, "node_modules", ".bin", name), want.bin.args, { cwd: app, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    if (r.status !== 0 || !want.bin.output.test(r.stdout)) problems.push(`the bin ${name}, run through node_modules/.bin, exited ${r.status} without printing ${want.bin.output}`);
  }
  summary = { name: pkg.name, version: pkg.version, tarball: packed.filename, size: packed.size, unpackedSize: packed.unpackedSize, files: files.length, dependencies: pkg.dependencies ?? {}, example: example ? `${example.trim().split("\n").length} lines, ran` : "missing" };
  if (statSync(join(work, packed.filename)).size !== packed.size) problems.push("npm's reported size is not the file's");
} catch (e) {
  problems.push(String(e instanceof Error ? e.message : e));
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(JSON.stringify({ ...summary, problems }));
if (problems.length) process.exit(1);
