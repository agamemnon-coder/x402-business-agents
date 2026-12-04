/* global process, console */
// Builds the unpacked extension into dist/ (or the directory given): every script bundled with its dependencies
// (@noble/post-quantum, @noble/hashes, zod: pinned exactly in package.json, from this folder's node_modules or else the
// repository's), no CDN, no remote code, no eval. Writes BUILD.json: each file's SHA-256, the library versions and the
// build's mode, so a person can check that the extension they load is this build.
//   node pq-authenticator/build.mjs [--dev] [out dir]
//
// Two modes, one build-time flag (__PURSER_DEV_BUILD__, read by src/core/purser.ts DEV_BUILD):
//   release (the default; npm run build): what is packed and force-installed. http://localhost is not a Purser origin:
//           the content scripts do not match it and the service worker refuses it.
//   dev     (--dev; npm run build:dev): for local tests only (test/browser/pq-authenticator.check.ts): localhost, any
//           port, is allowed as well.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The build-time flag for a mode, as esbuild's define. */
export function defineFor(mode) {
  if (mode !== "release" && mode !== "dev") throw new Error(`a build is release or dev, not ${mode}`);
  return { __PURSER_DEV_BUILD__: mode === "dev" ? "true" : "false" };
}

const LOCALHOST = "http://localhost/*";
/** The manifest for a mode: a release build's content scripts never match localhost; a dev build's do. */
export function manifestFor(mode, manifest) {
  defineFor(mode);
  const m = structuredClone(manifest);
  for (const cs of m.content_scripts ?? []) {
    const without = cs.matches.filter((u) => u !== LOCALHOST);
    cs.matches = mode === "dev" ? [...without, LOCALHOST] : without;
  }
  return m;
}

async function main(argv) {
  const mode = argv.includes("--dev") ? "dev" : "release";
  const rest = argv.filter((a) => a !== "--dev");
  const out = resolve(rest[0] ?? join(here, "dist"));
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
  const common = { bundle: true, minify: false, sourcemap: false, target: "chrome116", legalComments: "inline", logLevel: "warning", absWorkingDir: here, define: defineFor(mode) };
  await build({ ...common, entryPoints: { background: "src/background.ts" }, format: "esm", outdir: out });
  await build({ ...common, entryPoints: { "content-main": "src/content-main.ts", "content-isolated": "src/content-isolated.ts", confirm: "src/confirm.ts" }, format: "iife", outdir: out });
  for (const f of readdirSync(join(here, "static"))) {
    if (f === "manifest.json") writeFileSync(join(out, f), `${JSON.stringify(manifestFor(mode, JSON.parse(readFileSync(join(here, "static", f), "utf8"))), null, 2)}\n`);
    else copyFileSync(join(here, "static", f), join(out, f));
  }
  const files = Object.fromEntries(readdirSync(out).sort().map((f) => [f, createHash("sha256").update(readFileSync(join(out, f))).digest("hex")]));
  writeFileSync(join(out, "BUILD.json"), `${JSON.stringify({ name: pkg.name, version: pkg.version, mode, libraries: versions, files }, null, 2)}\n`);
  console.log(`built ${Object.keys(files).length} files (${mode}) into ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); } catch (e) { console.error(`build: ${e.message}`); process.exitCode = 1; }
}
