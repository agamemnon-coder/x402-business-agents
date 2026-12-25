// npm run code-transparency -- <command> (docs/security/code-transparency.md): the code manifests of a deploy.
//
//   keygen --out <file> [--replace]   a new code transparency key: the private key to <file> (outside the repo, 0600),
//                                     its public halves to docs/transparency/code/purser-code-transparency.pub.json
//   manifest --bundle <dir> [--only t] the unsigned manifest of each target of a bundle folder built by
//                                     npm run deploy -- --build-only <dir> (to compare with a published one)
//   publish --bundle <dir> --out <dir> [--only t] [--provenance sha256:<hex>]
//                                     signs each manifest (PURSER_CODE_TRANSPARENCY_KEY[_FILE]) and publishes it in Rekor
//                                     (PURSER_TRANSPARENCY_KEY[_FILE]); writes <out>/<target>.json. CI's code-manifest job.
//   verify <record.json> [--bundle <dir>]  checks a record offline: signatures, log inclusion, and the bundle's files
//   check-live [--only t]             fetches each site's served manifest, verifies it, and holds the live site to it
//
// Exits 0 when everything holds, 1 when a check fails, 2 on a usage or key error. Never prints a key.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { bundleAgainstManifest, bundleFiles, readBuildReport } from "../src/codeTransparency/build.js";
import { CODE_MANIFEST_PATH, type CodeLogRecord } from "../src/codeTransparency/manifest.js";
import { codeTransparencyMode, STAGED_WARNING } from "../src/codeTransparency/gate.js";
import { CODE_PUB_FILE, committedTrust, generateCodeKey } from "../src/codeTransparency/sign.js";
import { verifyRecord } from "../src/codeTransparency/verify.js";
import { flagValue, manifestTargets, TARGETS } from "./deploy.js";

const root = resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const cmd = argv[0];

const fail = (msg: string, code = 2): never => { console.error(msg); process.exit(code); };

async function main(): Promise<void> {
  const targets = (() => { try { return manifestTargets(argv); } catch (e) { return fail((e as Error).message); } })();
  if (cmd === "keygen") {
    const out = flagValue(argv, "--out") ?? fail("keygen --out <file outside the repo>");
    const pub = await generateCodeKey(root, out, { replace: argv.includes("--replace") });
    console.log(`code transparency key: Ed25519 ${pub.ed25519_key_id}, ML-DSA-65 ${pub.ml_dsa_65_key_id}; private key in ${resolve(out)} (0600), public halves in docs/transparency/code/purser-code-transparency.pub.json: commit that file`);
    return;
  }
  if (cmd === "manifest") {
    const dir = resolve(flagValue(argv, "--bundle") ?? fail("manifest --bundle <dir>"));
    const { manifestFor } = await import("../src/codeTransparency/publish.js");
    const report = readBuildReport(dir);
    for (const t of targets) console.log(JSON.stringify(await manifestFor(root, dir, report, t), null, 2));
    return;
  }
  if (cmd === "publish") {
    const dir = resolve(flagValue(argv, "--bundle") ?? fail("publish --bundle <dir> --out <dir>"));
    const out = resolve(flagValue(argv, "--out") ?? fail("publish --bundle <dir> --out <dir>"));
    const provenance = flagValue(argv, "--provenance");
    const { publishManifests } = await import("../src/codeTransparency/publish.js");
    const { httpRekor } = await import("../src/transparency/rekor.js");
    const records = await publishManifests(root, dir, targets, { client: httpRekor(), ...(provenance ? { provenance } : {}) });
    mkdirSync(out, { recursive: true });
    for (const r of records) {
      writeFileSync(join(out, `${r.signed.manifest.target}.json`), `${JSON.stringify(r, null, 2)}\n`);
      console.log(`published: ${r.signed.manifest.target} at ${r.signed.manifest.git.commit.slice(0, 12)}, sequence ${r.signed.manifest.sequence}, Rekor log index ${r.entry.logIndex} (${r.uuid})`);
    }
    return;
  }
  if (cmd === "verify") {
    const file = argv[1] && !argv[1].startsWith("--") ? argv[1] : fail("verify <record.json> [--bundle <dir>]");
    const record = JSON.parse(readFileSync(file, "utf8")) as CodeLogRecord;
    const v = await verifyRecord({ record, trust: committedTrust(root) });
    if (!v.ok) fail(`REFUSED ${file}: ${v.reason}\n  ${v.details.join("\n  ")}`, 1);
    else console.log(`ok    ${file}: ${v.target} at ${v.commit.slice(0, 12)}, sequence ${v.sequence}, signed (Ed25519 + ML-DSA-65) and in the log (index ${v.log_index})`);
    const bundle = flagValue(argv, "--bundle");
    if (bundle) {
      const m = record.signed.manifest;
      const p = bundleAgainstManifest(m, m.target, bundleFiles(resolve(bundle), m.target), m.git.commit);
      if (p.length) fail(`the bundle in ${bundle} is not the manifest's:\n  ${p.join("\n  ")}`, 1);
      console.log(`ok    the bundle in ${bundle} is the manifest's, file for file`);
    }
    return;
  }
  if (cmd === "check-live") {
    // Staged (src/codeTransparency/gate.ts): no public key committed yet, so no manifest is published: a warning, exit 0.
    if (codeTransparencyMode(existsSync(join(root, CODE_PUB_FILE))) === "staged") {
      console.error(`WARNING  ${STAGED_WARNING}`);
      console.error("WARNING  check-live: staged, no manifest published yet: nothing to check");
      return;
    }
    const trust = committedTrust(root);
    const { liveCodeCheck } = await import("../src/codeTransparency/live.js");
    let bad = false;
    for (const t of TARGETS.filter((x) => targets.some((y) => y.name === x.name))) {
      const res = await fetch(`${t.url}${CODE_MANIFEST_PATH}`, { headers: { "cache-control": "no-cache" } }).catch(() => null);
      if (!res?.ok) { console.error(`FAIL  ${t.name}: ${CODE_MANIFEST_PATH} answered ${res?.status ?? "nothing"}`); bad = true; continue; }
      const record = (await res.json()) as CodeLogRecord;
      const v = await verifyRecord({ record, trust });
      if (!v.ok) { console.error(`FAIL  ${t.name}: the served manifest is refused (${v.reason}: ${v.details.join("; ")})`); bad = true; continue; }
      const out = await liveCodeCheck(record, trust);
      for (const l of out.lines) console.log(`${t.name}: ${l}`);
      for (const p of out.problems) console.error(`FAIL  ${t.name}: ${p}`);
      if (out.problems.length) bad = true;
    }
    if (bad) process.exit(1);
    return;
  }
  fail("usage: npm run code-transparency -- keygen | manifest | publish | verify | check-live (scripts/code-transparency.ts)");
}

await main().catch((e: unknown) => fail(`code-transparency: ${e instanceof Error ? e.message : String(e)}`));
