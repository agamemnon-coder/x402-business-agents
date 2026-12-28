// Reproducible builds of the two Workers and the manifest of what one built (docs/security/code-transparency.md,
// "Reproducible builds"). Node only: the deploy (scripts/deploy.ts) and npm run code-transparency use it.
//
// A build is scripts/deploy.ts buildSteps: the generators (npm run relay:pages, npm run cloud:pdfjs), then wrangler's
// dry run (esbuild) into <dir>/<target>/worker, and purser-try's static assets copied to <dir>/<target>/assets. What
// makes it deterministic, and what this file adds:
// - the toolchain is pinned: Node from .nvmrc (the build refuses another), wrangler and esbuild exactly in
//   worker/package-lock.json, every package from a lockfile (npm ci);
// - the environment is an allow-list (buildEnv): PATH and HOME for the tools, TZ=UTC, LC_ALL=C, SOURCE_DATE_EPOCH (the
//   commit's time; nothing in the build reads a clock today, and any tool that would stamps that time), and the one
//   switch the page build reads (TRY_SIGN_ENABLED, recorded); no secret reaches a build;
// - inputs are read in a sorted order (listFiles sorts every folder), and the bundle is named by sorted paths;
// - two files wrangler writes beside the bundle are not deterministic and are not uploaded, so they are removed
//   (normaliseBundle): README.md (it names the time of the build) and the source maps (*.map: their sourceRoot is the
//   absolute output folder). The script and modules wrangler uploads with --no-bundle carry no time and no absolute path
//   (esbuild writes module comments relative to the config's folder).
// Then the bundle is built twice, into two folders, and compared file by file (compareBuilds); the deploy refuses
// a difference.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { canonicalJson, CODE_SIG_SCHEME, MANIFEST_SCHEMA, SLSA_PROVENANCE, type CodeManifest, type ManifestFile, type ManifestPage } from "./manifest.js";

/** Files in a static assets folder that configure the edge and are not served. */
const NOT_SERVED = new Set(["_headers", "_redirects", ".assetsignore"]);
/**
 * Files the Worker reads for itself and answers 404 for (cloud/src/edgeAssets.ts WORKER_FIRST; the sanctions list of
 * cloud/src/sanctionsList.ts). Listed with their SHA-384 and size, without a route: the live check has nothing to fetch.
 */
export const WORKER_ONLY: ReadonlySet<string> = new Set(["assets/sanctions-list.json", "assets/demo-company.json"]);

/** Every file under dir, as posix paths relative to it, sorted (byte order). */
export function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) out.push(relative(dir, p).split(sep).join(posix.sep));
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * The only files two builds may differ in, and why. Neither is uploaded (--no-bundle sends the script and its modules), so
 * both are taken away before anything is compared, signed or deployed. Everything else must be the same byte for byte.
 */
export const MAY_DIFFER: readonly { file: RegExp; why: string }[] = [
  { file: /^README\.md$/, why: "wrangler writes the time of the build in it" },
  { file: /\.map$/, why: "a source map names the absolute folder it was built in" },
];

/** Takes away what MAY_DIFFER names from a bundle, and says which files that were. */
export function normaliseBundle(workerDir: string): string[] {
  const removed = listFiles(workerDir).filter((f) => MAY_DIFFER.some((d) => d.file.test(f)));
  for (const f of removed) rmSync(join(workerDir, f));
  return removed;
}

/** One target's bundle in <dir>/<target>/: every file with its route, SHA-384 and size, sorted by path. */
export function bundleFiles(dir: string, target: string): ManifestFile[] {
  const files: ManifestFile[] = [];
  for (const part of ["worker", "assets"] as const) {
    const base = join(dir, target, part);
    for (const f of listFiles(base)) {
      const bytes = readFileSync(join(base, f));
      const name = f.slice(f.lastIndexOf("/") + 1);
      const route = part === "assets" && !(f === name && NOT_SERVED.has(name)) && !WORKER_ONLY.has(f) ? `/${f}` : null;
      files.push({ path: `${part}/${f}`, route, sha384: createHash("sha384").update(bytes).digest("base64"), size: bytes.length });
    }
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** How two builds of the same target differ: one line per file added, missing or different; [] when identical. */
export function compareBuilds(a: ManifestFile[], b: ManifestFile[]): string[] {
  const out: string[] = [];
  const bm = new Map(b.map((f) => [f.path, f]));
  for (const f of a) {
    const g = bm.get(f.path);
    if (!g) out.push(`${f.path}: only in the first build`);
    else if (g.sha384 !== f.sha384 || g.size !== f.size) out.push(`${f.path}: differs (sha384-${f.sha384}, ${f.size} bytes; then sha384-${g.sha384}, ${g.size} bytes)`);
    bm.delete(f.path);
  }
  for (const p of bm.keys()) out.push(`${p}: only in the second build`);
  return out;
}

/** SHA-256 (hex) of the canonical JSON of a bundle's files: the bundle's one digest. */
export const bundleDigest = (files: ManifestFile[]): string => createHash("sha256").update(canonicalJson(files)).digest("hex");

/** Variables a build may see: what the tools need to run, and nothing secret. */
const PASS = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "ComSpec", "PATHEXT", "npm_config_cache", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "CI", "GITHUB_ACTIONS"];

/**
 * The variables the build itself reads (found by tracing every process.env read of the page build, 4 Dec): public
 * settings, never secrets, recorded in the manifest (build.inputs) so anyone can rebuild with the same ones.
 */
export const BUILD_INPUTS = ["TRY_SIGN_ENABLED", "KIT11_ORIGIN"] as const;

/** The build inputs set in an environment (only those set). */
export const buildInputs = (base: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(BUILD_INPUTS.filter((k) => base[k] !== undefined).map((k) => [k, base[k]!]));

/** The environment of a reproducible build: the allow-list, the pins, and the public inputs the build reads. */
export function buildEnv(base: Record<string, string | undefined>, sourceDateEpoch: number): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of PASS) if (base[k] !== undefined) env[k] = base[k]!;
  Object.assign(env, { TZ: "UTC", LC_ALL: "C", LANG: "C", SOURCE_DATE_EPOCH: String(sourceDateEpoch), WRANGLER_SEND_METRICS: "false", NO_COLOR: "1" }, buildInputs(base));
  return env;
}

/** The toolchain a build ran with: Node, and the wrangler and esbuild worker/ pins. */
export function toolchain(root: string, nodeVersion = process.version): { node: string; wrangler: string; esbuild: string } {
  const v = (p: string) => { try { return (JSON.parse(readFileSync(join(root, p), "utf8")) as { version: string }).version; } catch { return "missing"; } };
  return { node: nodeVersion.replace(/^v/, ""), wrangler: v("worker/node_modules/wrangler/package.json"), esbuild: v("worker/node_modules/esbuild/package.json") };
}

/** Why this toolchain may not make a release build: Node other than .nvmrc's, or a worker/ tool missing. Null when fine. */
export function toolchainRefusal(root: string, t: { node: string; wrangler: string; esbuild: string }): string | null {
  const pinned = readFileSync(join(root, ".nvmrc"), "utf8").trim();
  if (t.node !== pinned) return `Node ${t.node} is not the pinned ${pinned} (.nvmrc): a different Node may build different bytes`;
  if (t.wrangler === "missing" || t.esbuild === "missing") return "wrangler or esbuild is not installed in worker/ (cd worker && npm ci)";
  return null;
}

export interface ManifestInput {
  target: string;
  origin: string;
  commit: string;
  sourceDateEpoch: number;
  toolchain: { node: string; wrangler: string; esbuild: string };
  builds: number;
  identical: boolean;
  /** The public variables the build read (buildInputs). */
  inputs: Record<string, string>;
  files: ManifestFile[];
  pages: ManifestPage[];
  /** SHA-256 of CI's SLSA provenance bundle ("sha256:<hex>"), or none for a build made at home. */
  provenance?: string;
}

/** The manifest of one target's build. */
export function makeManifest(i: ManifestInput): CodeManifest {
  if (!/^[0-9a-f]{40}$/.test(i.commit)) throw new Error("a manifest names a full commit");
  if (!Number.isSafeInteger(i.sourceDateEpoch) || i.sourceDateEpoch <= 0) throw new Error("SOURCE_DATE_EPOCH is the commit's time, in seconds");
  if (i.provenance !== undefined && !/^sha256:[0-9a-f]{64}$/.test(i.provenance)) throw new Error("the provenance digest is sha256:<64 hex>");
  return {
    schema: MANIFEST_SCHEMA, sig_scheme: CODE_SIG_SCHEME, target: i.target, origin: new URL(i.origin).origin, sequence: i.sourceDateEpoch,
    git: { commit: i.commit, ref: "refs/heads/main" },
    build: { source_date_epoch: i.sourceDateEpoch, toolchain: i.toolchain, inputs: i.inputs, reproducible: { builds: i.builds, identical: i.identical }, bundle_sha256: bundleDigest(i.files) },
    provenance: i.provenance ? { predicate_type: SLSA_PROVENANCE, digest: i.provenance } : null,
    files: i.files, pages: i.pages,
  };
}

/** What differs between a manifest and the bundle about to be deployed at a commit; [] when they agree. */
export function bundleAgainstManifest(m: CodeManifest, target: string, files: ManifestFile[], commit: string): string[] {
  const p: string[] = [];
  if (m.target !== target) p.push(`the manifest is for ${m.target}, not ${target}`);
  if (m.git.commit !== commit) p.push(`the manifest is for commit ${m.git.commit.slice(0, 12)}, not ${commit.slice(0, 12)}`);
  if (!m.build.reproducible.identical || m.build.reproducible.builds < 2) p.push("the manifest does not record two identical builds");
  const diff = compareBuilds(m.files, files);
  if (diff.length) p.push(...diff.slice(0, 10).map((d) => `bundle vs manifest: ${d}`));
  if (bundleDigest(files) !== m.build.bundle_sha256) p.push("the bundle's digest is not the manifest's");
  return p;
}

/** What the double build writes beside the bundles (<dir>/build-report.json): the inputs, and each target's differences. */
export interface BuildReport {
  schema: "purser.build-report/v1";
  commit: string;
  source_date_epoch: number;
  builds: number;
  inputs: Record<string, string>;
  toolchain: { node: string; wrangler: string; esbuild: string };
  /** Per target: the files removed from wrangler's output (normaliseBundle) and the differences between the builds. */
  targets: { target: string; removed: string[]; differences: string[] }[];
}
export const BUILD_REPORT = "build-report.json";

export function readBuildReport(dir: string): BuildReport {
  const file = join(dir, BUILD_REPORT);
  if (!existsSync(file)) throw new Error(`no ${file}: the bundle was not built twice and compared (npm run deploy -- --build-only)`);
  const r = JSON.parse(readFileSync(file, "utf8")) as BuildReport;
  if (r.schema !== "purser.build-report/v1" || !Array.isArray(r.targets) || !/^[0-9a-f]{40}$/.test(String(r.commit))) throw new Error(`${file} is not a build report`);
  return r;
}
