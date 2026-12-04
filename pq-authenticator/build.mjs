/* global process, console */
// Builds the unpacked extension into dist/ (or the directory given): every script bundled with its dependencies
// (@noble/post-quantum, @noble/hashes, zod: pinned exactly in package.json, from this folder's node_modules or else the
// repository's), no CDN, no remote code, no eval. Writes BUILD.json: each file's SHA-256 and the library versions, so a
// person can check that the extension they load is this build.
//   node pq-authenticator/build.mjs [out dir]
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, "dist"));
const pkg = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const require = createRequire(join(here, "src", "x.js"));
const versions = {};
for (const [name, want] of Object.entries(pkg.dependencies)) {
  const dir = (require.resolve.paths(name) ?? []).map((p) => join(p, name)).find((d) => existsSync(join(d, "package.json")));
  if (!dir) throw new Error(`${name} is not installed: run npm ci in pq-authenticator/`);
  const got = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
  if (got !== want) throw new Error(`${name} resolves to ${got}, not the pinned ${want}: run npm ci in pq-authenticator/`);
  versions[name] = got;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const common = { bundle: true, minify: false, sourcemap: false, target: "chrome116", legalComments: "inline", logLevel: "warning", absWorkingDir: here };
await build({ ...common, entryPoints: { background: "src/background.ts" }, format: "esm", outdir: out });
await build({ ...common, entryPoints: { "content-main": "src/content-main.ts", "content-isolated": "src/content-isolated.ts", confirm: "src/confirm.ts" }, format: "iife", outdir: out });
for (const f of readdirSync(join(here, "static"))) copyFileSync(join(here, "static", f), join(out, f));
const files = Object.fromEntries(readdirSync(out).sort().map((f) => [f, createHash("sha256").update(readFileSync(join(out, f))).digest("hex")]));
writeFileSync(join(out, "BUILD.json"), `${JSON.stringify({ name: pkg.name, version: pkg.version, libraries: versions, files }, null, 2)}\n`);
console.log(`built ${Object.keys(files).length} files into ${out}`);
