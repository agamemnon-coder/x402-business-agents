// Making, signing and publishing the code manifests of a built bundle folder (Node): what the deploy runs at home and
// what CI's code-manifest job runs (npm run code-transparency -- publish). Also the committed trust a check reads.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadSigner, PURSER_KEY_FILE, rekorTrust } from "../transparency/transparency.js";
import type { RekorClient } from "../transparency/rekor.js";
import { bundleFiles, makeManifest, readBuildReport, toolchain, type BuildReport } from "./build.js";
import type { CodeLogRecord, CodeManifest } from "./manifest.js";
import { approvalPages } from "./pages.js";
import { committedTrust, loadCodeKey, publishToLog, signManifest } from "./sign.js";

/** The manifest of one target in a bundle folder, from its build report. */
export async function manifestFor(root: string, dir: string, report: BuildReport, t: { name: string; url: string }, provenance?: string): Promise<CodeManifest> {
  const rt = report.targets.find((x) => x.target === t.name);
  if (!rt) throw new Error(`the build report has no ${t.name}`);
  return makeManifest({
    target: t.name, origin: t.url, commit: report.commit, sourceDateEpoch: report.source_date_epoch,
    toolchain: report.toolchain, builds: report.builds, identical: rt.differences.length === 0, inputs: report.inputs,
    files: bundleFiles(dir, t.name), pages: await approvalPages(t.name, t.url), ...(provenance ? { provenance } : {}),
  });
}

/**
 * Signs each target's manifest with the code transparency key and publishes it in the log with Purser's transparency
 * key (both from the environment, never printed), returning the checked records. Refuses a toolchain other than the
 * report's (a manifest describes the build that was made).
 */
export async function publishManifests(root: string, dir: string, targets: { name: string; url: string }[], o: { client: RekorClient; provenance?: string; env?: Record<string, string | undefined> }): Promise<CodeLogRecord[]> {
  const env = o.env ?? process.env;
  const report = readBuildReport(dir);
  const now = toolchain(root);
  if (now.wrangler !== report.toolchain.wrangler || now.esbuild !== report.toolchain.esbuild) throw new Error(`this checkout's wrangler/esbuild (${now.wrangler}/${now.esbuild}) are not the build's (${report.toolchain.wrangler}/${report.toolchain.esbuild})`);
  const codeKey = await loadCodeKey(root, env);
  const submit = loadSigner(root, env);
  const trust = committedTrust(root);
  const out: CodeLogRecord[] = [];
  for (const t of targets) {
    const signed = await signManifest(await manifestFor(root, dir, report, t, o.provenance), codeKey);
    out.push(await publishToLog(signed, submit, readFileSync(join(root, PURSER_KEY_FILE), "utf8"), o.client, rekorTrust(root), trust));
  }
  return out;
}
